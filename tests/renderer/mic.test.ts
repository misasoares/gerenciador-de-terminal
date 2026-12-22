import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MicAllow } from '../../src/shared/bridge'
import type { ClientRequest } from '../../src/shared/protocol'
import { KeyHold, KEY_WINDOW_MS, MAX_IN_FLIGHT, MAX_MS, MicSession, pcm16Base64, type MicDeps, type MicView } from '../../src/renderer/src/mic'

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

const flush = () => vi.advanceTimersByTimeAsync(0)
const CHUNK = new Float32Array([0])

function rig(o: Partial<MicDeps> = {}) {
  const sent: ClientRequest[] = []
  const views: (MicView | null)[] = []
  const replies: (() => void)[] = []
  const t = { looking: true, keyAt: 0, emit: (_s: Float32Array) => {}, stops: 0, captures: 0 }
  const s = new MicSession({
    looking: () => t.looking,
    lastKeyAt: () => t.keyAt,
    now: () => Date.now(),
    allow: async () => 'ok',
    released: async () => {},
    capture: async (cb) => {
      t.captures++
      t.emit = cb
      return () => void t.stops++
    },
    request: (r) => {
      sent.push(r)
      return r.t === 'mic.audio' ? new Promise<void>((ok) => void replies.push(ok)) : Promise.resolve()
    },
    show: (v) => void views.push(v),
    ...o,
  })
  t.keyAt = Date.now()
  return { s, t, sent, views, replies, audio: () => sent.filter((r) => r.t === 'mic.audio').length, ends: () => sent.filter((r) => r.t === 'mic.end') }
}

describe('pcm16Base64', () => {
  it('converte para S16LE e limita o volume', () => {
    const b = Buffer.from(pcm16Base64(new Float32Array([0, 1, -1, 2])), 'base64')
    expect([0, 2, 4, 6].map((i) => b.readInt16LE(i))).toEqual([0, 32767, -32768, 32767])
  })
})

describe('KeyHold', () => {
  it('espera a tecla pressionada subir; sem tecla, responde na hora', async () => {
    const k = new KeyHold()
    await k.released()
    k.down('Space')
    k.down('Space') // repetição de quem está segurando
    const done = vi.fn()
    void k.released().then(done)
    k.up('KeyA')
    await flush()
    expect(done).not.toHaveBeenCalled()
    k.up('Space')
    await flush()
    expect(done).toHaveBeenCalledOnce()
  })

  it('perder o foco conta como soltar: o keyup não chega mais', async () => {
    const k = new KeyHold()
    k.down('Space')
    const done = vi.fn()
    void k.released().then(done)
    k.clear()
    await flush()
    expect(done).toHaveBeenCalledOnce()
  })
})

describe('MicSession', () => {
  it('só faz a pergunta depois que a tecla sobe, mesmo com a gravação já encerrada', async () => {
    let release = () => {}
    const allow = vi.fn(async (ask: boolean): Promise<MicAllow> => (ask ? 'asked' : 'ask'))
    const r = rig({ allow, released: () => new Promise<void>((ok) => void (release = ok)) })
    void r.s.start('p1', 'm1')
    await flush()
    expect(allow.mock.calls).toEqual([[false]])
    expect(r.views.at(-1)?.text).toBe('Solte o espaço para permitir o microfone')
    r.s.stop('m1')
    release()
    await flush()
    expect(allow.mock.calls).toEqual([[false], [true]])
    expect(r.views.at(-1)?.text).toBe('Microfone permitido: segure o espaço de novo')
    expect(r.t.captures).toBe(0)
  })

  it('segurar de novo antes de soltar a primeira não faz duas perguntas', async () => {
    const waits: (() => void)[] = []
    const allow = vi.fn(async (ask: boolean): Promise<MicAllow> => (ask ? 'asked' : 'ask'))
    const r = rig({ allow, released: () => new Promise<void>((ok) => void waits.push(ok)) })
    void r.s.start('p1', 'm1')
    await flush()
    void r.s.start('p1', 'm2')
    await flush()
    waits.forEach((w) => w())
    await flush()
    expect(allow.mock.calls.filter(([ask]) => ask)).toHaveLength(1)
  })

  it('grava, mostra o indicador e manda os pedaços', async () => {
    const r = rig()
    await r.s.start('p1', 'm1')
    expect(r.views.at(-1)).toEqual({ paneId: 'p1', recording: true, text: '● microfone' })
    r.t.emit(CHUNK)
    expect(r.sent).toEqual([{ t: 'mic.audio', micId: 'm1', data: 'AAA=' }])
    r.s.stop('m1')
    expect(r.t.stops).toBe(1)
    expect(r.views.at(-1)).toBeNull()
    r.t.emit(CHUNK)
    expect(r.audio()).toBe(1)
    expect(r.ends()).toEqual([])
  })

  it('não abre o microfone sem foco', async () => {
    const r = rig()
    r.t.looking = false
    await r.s.start('p1', 'm1')
    expect(r.t.captures).toBe(0)
    expect(r.ends()).toEqual([{ t: 'mic.end', micId: 'm1', reason: 'o painel não está em uso' }])
  })

  it('exige tecla no painel nos últimos 2 segundos', async () => {
    const late = rig()
    late.t.keyAt = Date.now() - KEY_WINDOW_MS - 1
    await late.s.start('p1', 'm1')
    expect(late.t.captures).toBe(0)
    expect(late.ends()).toHaveLength(1)
    const edge = rig()
    edge.t.keyAt = Date.now() - KEY_WINDOW_MS
    await edge.s.start('p1', 'm1')
    expect(edge.t.captures).toBe(1)
  })

  it('soltar antes da permissão responder não abre o microfone', async () => {
    let answer = (_: MicAllow) => {}
    const r = rig({ allow: () => new Promise((ok) => (answer = ok)) })
    const p = r.s.start('p1', 'm1')
    r.s.stop('m1')
    answer('ok')
    await p
    expect(r.t.captures).toBe(0)
    expect(r.views.some((v) => v?.recording)).toBe(false)
  })

  it('soltar enquanto o microfone abre o desliga assim que abrir', async () => {
    let opened = (_: () => void) => {}
    let stops = 0
    const r = rig({ capture: () => new Promise((ok) => (opened = ok)) })
    const p = r.s.start('p1', 'm1')
    await flush()
    r.s.stop('m1')
    opened(() => void stops++)
    await p
    expect(stops).toBe(1)
    expect(r.audio()).toBe(0)
    expect(r.views.at(-1) ?? null).toBeNull()
  })

  it('o fim atrasado de uma gravação não derruba a seguinte', async () => {
    const r = rig()
    await r.s.start('p1', 'm1')
    await r.s.start('p1', 'm2')
    expect(r.t.stops).toBe(1)
    r.s.stop('m1')
    r.t.emit(CHUNK)
    expect(r.sent.at(-1)).toMatchObject({ t: 'mic.audio', micId: 'm2' })
  })

  it('descarta o áudio com 2 s de atraso e volta quando a conexão responde', async () => {
    const r = rig()
    await r.s.start('p1', 'm1')
    for (let i = 0; i < MAX_IN_FLIGHT + 5; i++) r.t.emit(CHUNK)
    expect(r.audio()).toBe(20)
    r.replies[0]()
    await flush()
    r.t.emit(CHUNK)
    expect(r.audio()).toBe(21)
  })

  it('perder o foco, passar de 10 minutos ou cair a conexão fecha uma vez só', async () => {
    const blur = rig()
    await blur.s.start('p1', 'm1')
    blur.s.checkFocus()
    expect(blur.t.stops).toBe(0)
    blur.t.looking = false
    blur.s.checkFocus()
    blur.s.checkFocus()
    expect(blur.t.stops).toBe(1)
    expect(blur.ends()).toEqual([{ t: 'mic.end', micId: 'm1', reason: null }])

    const long = rig()
    await long.s.start('p1', 'm1')
    await vi.advanceTimersByTimeAsync(MAX_MS)
    expect(long.t.stops).toBe(1)
    expect(long.ends()).toHaveLength(1)

    const down = rig()
    await down.s.start('p1', 'm1')
    down.s.disconnected()
    expect(down.t.stops).toBe(1)
    expect(down.views.at(-1)).toBeNull()
    expect(down.ends()).toEqual([])
  })

  it.each([
    ['asked', 'Microfone permitido: segure o espaço de novo'],
    ['denied', 'Microfone não permitido para esta conexão'],
    ['os-denied', 'O macOS bloqueou o microfone: Ajustes › Privacidade e Segurança › Microfone'],
    ['unsupported', 'O ditado remoto só funciona com o app no Mac'],
  ] as [MicAllow, string][])('permissão %s: avisa, encerra e o aviso some em 5 s', async (answer, text) => {
    const r = rig({ allow: async () => answer })
    await r.s.start('p1', 'm1')
    expect(r.t.captures).toBe(0)
    expect(r.ends()).toEqual([{ t: 'mic.end', micId: 'm1', reason: text }])
    expect(r.views.at(-1)).toEqual({ paneId: 'p1', recording: false, text })
    await vi.advanceTimersByTimeAsync(5000)
    expect(r.views.at(-1)).toBeNull()
  })

  it('a pergunta tira o foco da janela: a resposta ainda aparece, sem encerrar duas vezes', async () => {
    let answer = (_: MicAllow) => {}
    const r = rig({ allow: () => new Promise((ok) => (answer = ok)) })
    const p = r.s.start('p1', 'm1')
    r.t.looking = false
    r.s.checkFocus()
    answer('asked')
    await p
    expect(r.ends()).toHaveLength(1)
    expect(r.views.at(-1)?.text).toBe('Microfone permitido: segure o espaço de novo')
  })

  it('microfone que não abre avisa', async () => {
    const r = rig({ capture: async () => Promise.reject(new Error('NotFoundError')) })
    await r.s.start('p1', 'm1')
    expect(r.views.at(-1)?.text).toBe('Não consegui abrir o microfone')
    expect(r.ends()).toHaveLength(1)
  })
})
