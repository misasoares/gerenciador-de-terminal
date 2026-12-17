import { afterEach, describe, expect, it } from 'vitest'
import { PtyHost } from '../../src/daemon/pty-host'
import { encodeMark } from '../../src/shared/term-images'
import { waitFor } from '../helpers/wait'

const env = { PATH: '/usr/bin:/bin', LANG: 'en_US.UTF-8' }
let host: PtyHost | null = null
afterEach(() => { host?.killAll(); host = null })

function make() {
  const out = new Map<string, string>()
  const exits = new Map<string, number>()
  host = new PtyHost({
    data: (id, d) => out.set(id, (out.get(id) ?? '') + d),
    exit: (id, code) => exits.set(id, code),
  })
  return { host, out, exits }
}

describe('PtyHost', () => {
  it('emite saída e a tela serializada contém o texto com acento', async () => {
    const { host, out } = make()
    host.spawn({ id: 'a', shell: '/bin/sh', args: ['-c', "printf 'ação ok\\n'; sleep 30"], cwd: '/', cols: 80, rows: 24, env })
    await waitFor(() => out.get('a')?.includes('ação ok'))
    expect(host.serialize('a')).toContain('ação ok')
  })

  it('escreve no processo', async () => {
    const { host, out } = make()
    host.spawn({ id: 'b', shell: '/bin/cat', args: [], cwd: '/', cols: 80, rows: 24, env })
    host.write('b', 'olá\r')
    await waitFor(() => out.get('b')?.includes('olá'))
  })

  it('avisa a saída com o código e esquece o terminal', async () => {
    const { host, exits } = make()
    host.spawn({ id: 'c', shell: '/bin/sh', args: ['-c', 'exit 3'], cwd: '/', cols: 80, rows: 24, env })
    await waitFor(() => exits.has('c'))
    expect(exits.get('c')).toBe(3)
    expect(host.has('c')).toBe(false)
  })

  it('redimensiona, informa pid e recusa id duplicado', () => {
    const { host } = make()
    const pid = host.spawn({ id: 'd', shell: '/bin/cat', args: [], cwd: '/', cols: 80, rows: 24, env })
    expect(host.pid('d')).toBe(pid)
    expect(() => host.resize('d', 120, 40)).not.toThrow()
    expect(() => host.spawn({ id: 'd', shell: '/bin/cat', args: [], cwd: '/', cols: 80, rows: 24, env })).toThrow('já existe')
  })

  it('sem janela o espelho responde às perguntas do programa; com janela fica calado', async () => {
    const ask = "stty raw -echo; printf '\\033[c'; dd bs=1 count=5 2>/dev/null | od -An -c; sleep 30"
    for (const watched of [false, true]) {
      let out = ''
      const h = new PtyHost({ data: (_id, d) => (out += d), exit: () => {}, watched: () => watched })
      host = h
      h.spawn({ id: 'q', shell: '/bin/sh', args: ['-c', ask], cwd: '/', cols: 80, rows: 24, env })
      if (watched) {
        await new Promise((r) => setTimeout(r, 400))
        expect(out).not.toContain('?')
      } else await waitFor(() => out.includes('?'))
      h.killAll()
    }
  })

  it('guarda as imagens do painel e o retrato mantém as células delas', async () => {
    const { host, out } = make()
    const path = Buffer.from('/tmp/a b.png').toString('base64')
    const cell = '\u{10EEEE}\u0305\u030d'
    host.spawn({ id: 'i', shell: '/bin/sh', args: ['-c', `printf '\\033_Ga=T,U=1,f=100,t=f,i=77,c=2,r=1;${path}\\033\\\\\\033[38;2;0;0;77m${cell}\\033[39mfim'; sleep 30`], cwd: '/', cols: 80, rows: 24, env })
    await waitFor(() => out.get('i')?.includes('fim'))
    expect(host.images('i')).toEqual([{ id: 77, cols: 2, rows: 1, path: '/tmp/a b.png', png: null }])
    expect(host.serialize('i')).toContain('\u{10EEEE}' + encodeMark(0) + encodeMark(1))
    expect(out.get('i')).not.toContain('\x1b_G')
  })

  it('o retrato leva o formato do mouse que o programa ligou', async () => {
    const { host, out } = make()
    host.spawn({ id: 'm', shell: '/bin/sh', args: ['-c', "printf '\\033[?1003h\\033[?1006hligado'; read x; printf '\\033[?1006ldesligado'; sleep 30"], cwd: '/', cols: 80, rows: 24, env })
    await waitFor(() => out.get('m')?.includes('ligado'))
    expect(host.serialize('m')).toContain('\x1b[?1006h')
    host.write('m', '\r')
    await waitFor(() => out.get('m')?.includes('desligado'))
    expect(host.serialize('m')).not.toContain('\x1b[?1006h')
  })
})
