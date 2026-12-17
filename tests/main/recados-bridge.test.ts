import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { RecadoAuth } from '../../src/main/recados/auth'
import { RecadoBridge, type BridgePeer } from '../../src/main/recados/bridge'
import type { ClientRequest } from '../../src/shared/protocol'
import type { RecadoWire, RelayOp } from '../../src/shared/recados'

type Answer = (r: ClientRequest) => unknown
function peer(key: string, name: string, aliases: string[] = [], answer: Answer = () => ({ ok: true, state: 'entregue', sessao: 'sessão 13 (AgenSuite)' })) {
  const got: ClientRequest[] = []
  const link = {
    connected: true,
    versionOk: true as boolean | null,
    hello: { protocolVersion: 4, daemonId: `d-${key}` },
    request: async (r: ClientRequest) => {
      got.push(r)
      return answer(r)
    },
  }
  return { key, name, aliases, label: key === 'local' ? 'este computador' : `${name} · m-${key}`, link: link as never, raw: link, got }
}

function setup(peers: ReturnType<typeof peer>[], o: { confirm?: (signal: AbortSignal) => Promise<boolean>; known?: Omit<BridgePeer, 'key' | 'link'>[]; askMs?: number } = {}) {
  const auth = new RecadoAuth(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'gt-rb-')), 'recados.json'))
  const asked: { de: string; para: string; sessao: string | null; texto: string }[] = []
  const bridge = new RecadoBridge({
    peers: () => peers,
    known: () => o.known ?? [],
    auth,
    confirm: ({ signal, ...x }) => {
      asked.push(x)
      return o.confirm ? o.confirm(signal) : Promise.resolve(true)
    },
    askMs: o.askMs ?? 1000,
    confirmMs: 200,
    retryMs: 10,
  })
  return { auth, asked, bridge }
}

const pedido = (usuario: string, sessao: string | null = '13', id = 'r-1'): RelayOp => ({ op: 'pedido', usuario, sessao, fromSessao: 'sessão 4 (checkout)', wire: { id, conversa: id, kind: 'pedido', sessao, text: 'Lançar 2h' } })
const devolver = (daemonId: string): RelayOp => ({ op: 'devolver', daemonId, fromSessao: 'sessão 13', wire: { id: 'r-2', conversa: 'r-1', kind: 'resposta', sessao: null, text: 'feito' } })
const web = () => peer('w', 'WebOption', ['web01'])
const delivered = (p: ReturnType<typeof peer>) => p.got.filter((r) => r.t === 'recado.deliver').map((r) => (r as { wire: RecadoWire }).wire)

describe('achar o usuário', () => {
  it('nome do cliente, usuário Linux e local, sem ligar para maiúsculas e acentos', async () => {
    const v = peer('v', 'Víctor', ['victor-linux'])
    const l = peer('local', 'local')
    const { bridge } = setup([l, web(), v])
    for (const u of ['victor', 'VÍCTOR', 'victor-linux', 'Víctor · m-v', 'Local']) expect(await bridge.handle('w', pedido(u))).toMatchObject({ ok: true })
    expect(delivered(v)).toHaveLength(4)
    expect(delivered(l)).toHaveLength(1)
  })

  it('dois com o mesmo nome: recusa e lista', async () => {
    const { bridge } = setup([web(), peer('1', 'A', ['dev']), peer('2', 'B', ['dev'])])
    expect(await bridge.handle('w', pedido('dev'))).toEqual({ ok: false, code: 'recusado', motivo: '"dev" serve para mais de uma conexão: A · m-1, B · m-2' })
  })

  it('cadastrada e fechada, desconhecida, a própria, caída e versão antiga', async () => {
    const v = peer('v', 'victor')
    const { bridge } = setup([web(), v], { known: [{ name: 'dani', aliases: [], label: 'dani · m' }] })
    expect(await bridge.handle('w', pedido('dani'))).toEqual({ ok: false, code: 'sem-destino', motivo: 'a conexão com dani não está aberta no app' })
    expect(await bridge.handle('w', pedido('zé'))).toEqual({ ok: false, code: 'sem-destino', motivo: 'não conheço o usuário "zé". Conexões abertas: victor' })
    expect(await bridge.handle('w', pedido('web01'))).toEqual({ ok: false, code: 'recusado', motivo: 'web01 é a conexão desta própria sessão' })
    v.raw.versionOk = false
    expect(await bridge.handle('w', pedido('victor'))).toEqual({ ok: false, code: 'recusado', motivo: 'a máquina de victor está numa versão antiga do app; reconecte para atualizar' })
    v.raw.versionOk = true
    v.raw.connected = false
    expect(await bridge.handle('w', pedido('victor'))).toEqual({ ok: false, code: 'sem-destino', motivo: 'a conexão com victor caiu; tente de novo quando ela voltar' })
    expect(v.got).toEqual([])
  })
})

describe('autorização', () => {
  it('pergunta uma vez por par, mesmo com dois pedidos juntos, e grava', async () => {
    const v = peer('v', 'victor')
    const { bridge, asked, auth } = setup([web(), v], { confirm: () => new Promise((r) => setTimeout(() => r(true), 20)) })
    const rs = await Promise.all([bridge.handle('w', pedido('victor', '13', 'r-1')), bridge.handle('w', pedido('victor', '13', 'r-2'))])
    expect(rs.every((r) => r.ok)).toBe(true)
    await bridge.handle('w', pedido('victor', '13', 'r-3'))
    expect(asked).toEqual([{ de: 'WebOption', para: 'victor', sessao: '13', texto: 'Lançar 2h' }])
    expect(auth.list()).toEqual([{ de: 'w', para: 'v' }])
  })

  it('negada: recusa, não grava e não consulta o destino', async () => {
    const v = peer('v', 'victor')
    const { bridge, auth } = setup([web(), v], { confirm: async () => false })
    expect(await bridge.handle('w', pedido('victor'))).toEqual({ ok: false, code: 'recusado', motivo: 'você não autorizou recados de WebOption para victor' })
    expect(auth.list()).toEqual([])
    expect(v.got).toEqual([])
  })

  it('sem resposta no prazo: recusa e fecha a pergunta', async () => {
    let signal: AbortSignal | null = null
    const { bridge } = setup([web(), peer('v', 'victor')], { askMs: 20, confirm: (s) => { signal = s; return new Promise(() => {}) } })
    expect(await bridge.handle('w', pedido('victor'))).toEqual({ ok: false, code: 'recusado', motivo: 'ninguém respondeu à pergunta de autorização no app (WebOption para victor)' })
    expect(signal!.aborted).toBe(true)
  })

  it('contatos: sessões só de quem está autorizado, sem paneId', async () => {
    const sessoes = () => [{ paneId: 'p', numero: 13, nome: 'AgenSuite', titulo: null, status: 'idle' }]
    const { bridge, auth } = setup([peer('local', 'local', [], sessoes), web(), peer('v', 'victor', [], sessoes)], { known: [{ name: 'dani', aliases: [], label: 'dani · m' }] })
    auth.allow('w', 'v')
    expect(await bridge.handle('w', { op: 'contatos' })).toEqual({
      ok: true,
      contatos: [
        { usuario: 'local', conexao: 'este computador', estado: 'conectado', autorizado: false, sessoes: [] },
        { usuario: 'victor', conexao: 'victor · m-v', estado: 'conectado', autorizado: true, sessoes: [{ numero: 13, nome: 'AgenSuite', titulo: null, status: 'idle' }] },
        { usuario: 'dani', conexao: 'dani · m', estado: 'desconectado', autorizado: false, sessoes: [] },
      ],
    })
  })
})

describe('entrega', () => {
  it('a origem é a conexão, não o que o remetente disser', async () => {
    const v = peer('v', 'victor')
    const { bridge } = setup([web(), v])
    const op = pedido('victor') as Extract<RelayOp, { op: 'pedido' }>
    const forged = { ...op, wire: { ...op.wire, from: { daemonId: 'X', name: 'X', sessao: 'X' } } } as RelayOp
    expect(await bridge.handle('w', forged)).toEqual({ ok: true, peer: { daemonId: 'd-v', name: 'victor' }, state: 'entregue', sessao: 'sessão 13 (AgenSuite)' })
    expect(delivered(v)[0].from).toEqual({ daemonId: 'd-w', name: 'WebOption', sessao: 'sessão 4 (checkout)' })
  })

  it('motivo do destino vira recusa', async () => {
    const { bridge } = setup([web(), peer('v', 'victor', [], () => ({ ok: false, motivo: 'nenhuma sessão "13"' }))])
    expect(await bridge.handle('w', pedido('victor'))).toEqual({ ok: false, code: 'recusado', motivo: 'nenhuma sessão "13"' })
  })

  it('queda no meio: repete com o mesmo id', async () => {
    let n = 0
    const v = peer('v', 'victor', [], () => {
      if (n++ < 2) throw new Error('conexão com o daemon encerrada')
      return { ok: true, state: 'entregue', sessao: 'sessão 13' }
    })
    const { bridge } = setup([web(), v])
    expect(await bridge.handle('w', pedido('victor'))).toMatchObject({ ok: true })
    expect(delivered(v).map((w) => w.id)).toEqual(['r-1', 'r-1', 'r-1'])
  })

  it('não confirma no prazo: incerto', async () => {
    const { bridge } = setup([web(), peer('v', 'victor', [], () => { throw new Error('tempo esgotado') })])
    expect(await bridge.handle('w', pedido('victor'))).toMatchObject({ ok: false, code: 'incerto' })
  })

  it('devolver acha pelo daemonId, sem autorização; fechado é sem-destino', async () => {
    const w = web()
    const { bridge, asked } = setup([w, peer('v', 'victor')])
    expect(await bridge.handle('v', devolver('d-w'))).toMatchObject({ ok: true, peer: { daemonId: 'd-w', name: 'WebOption' } })
    expect(asked).toEqual([])
    expect(delivered(w)[0]).toMatchObject({ kind: 'resposta', from: { daemonId: 'd-v', name: 'victor' } })
    expect(await bridge.handle('v', devolver('d-z'))).toEqual({ ok: false, code: 'sem-destino', motivo: 'a conexão que fez o pedido não está aberta no app' })
  })

  it('devolver não serve para abrir conversa sem autorização', async () => {
    const w = web()
    const { bridge } = setup([w, peer('v', 'victor')])
    const op = devolver('d-w') as Extract<RelayOp, { op: 'devolver' }>
    expect(await bridge.handle('v', { ...op, wire: { ...op.wire, kind: 'pedido' } })).toMatchObject({ ok: false, code: 'recusado' })
    expect(w.got).toEqual([])
  })
})
