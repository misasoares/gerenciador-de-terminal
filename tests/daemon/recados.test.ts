import { afterEach, describe, expect, it } from 'vitest'
import type { DaemonOptions } from '../../src/daemon/daemon'
import { RpcClient } from '../../src/shared/rpc-client'
import type { DeliverResult, RecadoRecord, RecadoSession, RecadoWire, RelayOp, RelayReply } from '../../src/shared/recados'
import type { TerminalSettings } from '../../src/shared/settings'
import { bootTeamDaemon, hook, type TestDaemon } from '../helpers/daemon'
import { waitFor } from '../helpers/wait'

let open: TestDaemon[] = []
afterEach(async () => {
  for (const t of open) await t.d.stop(true)
  open = []
})
async function boot(home?: string, extra: Partial<DaemonOptions> = {}) {
  const t = await bootTeamDaemon(home, extra)
  open.push(t)
  return t
}

const wire = (id: string, extra: Partial<RecadoWire> = {}): RecadoWire => ({
  id, conversa: id, kind: 'pedido', from: { daemonId: 'A', name: 'WebOption', sessao: 'sessão 4 (checkout)' }, sessao: 'agensuite', text: `texto-${id}`, ...extra,
})
const deliver = (t: TestDaemon, w: RecadoWire) => t.app.client.request<DeliverResult>({ t: 'recado.deliver', wire: w })
const list = (t: TestDaemon) => t.app.client.request<RecadoRecord[]>({ t: 'recado.list' })
const times = (t: TestDaemon, pane: string, s: string) => t.app.output(pane).split(s).length - 1

describe('recados: receber', () => {
  it('lista só sessões de agente abertas, com número e nome', async () => {
    const t = await boot()
    await t.app.client.request({ t: 'pane.create', cwd: t.home, accountId: null, cols: 80, rows: 24 })
    const a = await t.agent('AgenSuite')
    expect(await t.app.client.request<RecadoSession[]>({ t: 'recado.sessions' })).toEqual([{ paneId: a, numero: 2, nome: 'AgenSuite', titulo: null, status: 'your-turn' }])
  })

  it('sessão parada: digita na hora; repetido não digita de novo', async () => {
    const t = await boot()
    const a = await t.agent('AgenSuite')
    const r = await deliver(t, wire('r-1'))
    expect(r).toEqual({ ok: true, state: 'entregue', sessao: 'sessão 1 (AgenSuite)' })
    await waitFor(() => t.app.output(a).includes('[recado] do usuário, pela conexão WebOption, sessão 4 (checkout): texto-r-1'))
    expect(await deliver(t, wire('r-1'))).toEqual(r)
    await t.working(a)
    await t.stop(a)
    await new Promise((x) => setTimeout(x, 2500))
    expect(times(t, a, 'texto-r-1')).toBe(1)
  })

  it('sessão ocupada: fica na fila, pode ser repetido, e entra quando ela para', async () => {
    const t = await boot()
    const a = await t.agent('AgenSuite')
    await t.working(a)
    expect(await deliver(t, wire('r-1'))).toMatchObject({ ok: true, state: 'na-fila' })
    expect(await deliver(t, wire('r-1'))).toMatchObject({ ok: true, state: 'na-fila' })
    expect(times(t, a, 'texto-r-1')).toBe(0)
    await t.stop(a)
    await waitFor(() => times(t, a, 'texto-r-1') === 1)
    await waitFor(async () => (await list(t))[0].state === 'entregue')
  })

  it('sessão inexistente: recusa com a lista e não registra', async () => {
    const t = await boot()
    await t.agent('AgenSuite')
    expect(await deliver(t, wire('r-1', { sessao: '13' }))).toEqual({ ok: false, motivo: 'nenhuma sessão "13". Sessões abertas: sessão 1 (AgenSuite)' })
    expect(await list(t)).toEqual([])
  })

  it('resposta só entra em conversa conhecida e vinda do mesmo daemon', async () => {
    const t = await boot()
    await t.agent('AgenSuite')
    const no = { ok: false, motivo: 'conversa desconhecida' }
    expect(await deliver(t, wire('r-2', { kind: 'resposta', conversa: 'r-1', sessao: null }))).toEqual(no)
    await deliver(t, wire('r-1'))
    expect(await deliver(t, wire('r-3', { kind: 'resposta', conversa: 'r-1', sessao: null, from: { daemonId: 'INTRUSO', name: 'x', sessao: 'sessão 1' } }))).toEqual(no)
    expect(await deliver(t, wire('r-4', { kind: 'resposta', conversa: 'r-1', sessao: null }))).toMatchObject({ ok: true })
  })

  it('cancelar tira da fila e registra; encerrar a sessão falha o recado', async () => {
    const t = await boot()
    const a = await t.agent('AgenSuite')
    await t.working(a)
    await deliver(t, wire('r-1'))
    await deliver(t, wire('r-2'))
    expect(await t.app.client.request({ t: 'recado.cancel', id: 'r-1' })).toBe(true)
    expect(await t.app.client.request({ t: 'recado.cancel', id: 'r-9' })).toBe(false)
    await t.app.client.request({ t: 'pane.kill', paneId: a })
    const rs = await waitFor(async () => { const l = await list(t); return l.every((r) => r.state === 'falhou') && l })
    expect(rs.map((r) => [r.id, r.error, r.noticePending])).toEqual([['r-1', 'cancelado por você', true], ['r-2', 'sessão encerrada', true]])
  })

  it('reinício do daemon: mesma identidade e ainda não duplica', async () => {
    const t = await boot()
    await t.agent('AgenSuite')
    await deliver(t, wire('r-1'))
    const h1 = await t.app.client.request<{ daemonId: string }>({ t: 'hello', role: 'app', version: 4 })
    await new Promise((x) => setTimeout(x, 600)) // o estado é salvo 300 ms depois da mudança
    t.app.client.close()
    await t.d.stop(true)
    open = []
    const u = await boot(t.home)
    const h2 = await u.app.client.request<{ daemonId: string }>({ t: 'hello', role: 'app', version: 4 })
    expect(h1.daemonId).toMatch(/^[0-9a-f-]{36}$/)
    expect(h2.daemonId).toBe(h1.daemonId)
    expect(await deliver(u, wire('r-1'))).toMatchObject({ ok: true, state: 'entregue' })
  })

  it('sessão hibernada: aparece na lista, acorda e recebe', async () => {
    const t = await boot(undefined, { pollMs: 200, hibernateCheckMs: 100, hibernateThresholdMs: 300 })
    const a = await t.agent('AgenSuite')
    const { settings } = await t.app.client.request<{ settings: TerminalSettings }>({ t: 'state.get' })
    await t.app.client.request({ t: 'settings.save', settings: { ...settings, hibernate: { ...settings.hibernate, enabled: true } } })
    await t.app.waitState((s) => !!s.panes[0]?.hibernated && s.panes[0].claude === null)
    // acordada, ela pode hibernar de novo antes de o teste olhar
    await t.app.client.request({ t: 'settings.save', settings })
    expect(await t.app.client.request<RecadoSession[]>({ t: 'recado.sessions' })).toMatchObject([{ paneId: a, nome: 'AgenSuite' }])
    expect(await deliver(t, wire('r-1'))).toMatchObject({ ok: true, state: 'na-fila' })
    await waitFor(() => times(t, a, 'fake-pronto') === 2)
    await hook(t.o, a, { hook_event_name: 'SessionStart', session_id: a, cwd: t.home, source: 'resume' })
    await waitFor(() => times(t, a, 'texto-r-1') === 1)
  }, 20_000)

  it('pedido malformado vira recusa, não erro', async () => {
    const t = await boot()
    await t.agent('AgenSuite')
    expect(await deliver(t, { id: 'r-1' } as never)).toEqual({ ok: false, motivo: 'recado inválido' })
    expect(await deliver(t, wire('r-1', { text: 'x'.repeat(8001) }))).toEqual({ ok: false, motivo: 'recado inválido' })
  })
})

/** app falso na conexão de serviço: responde cada relay.request com o que `answer` mandar */
async function relayApp(t: TestDaemon, answer: (r: RelayOp) => RelayReply | null) {
  const client = await RpcClient.connect(t.o.socketPath)
  const asked: RelayOp[] = []
  client.onMessage((m) => {
    if (m.t !== 'relay.request') return
    asked.push(m.req)
    const reply = answer(m.req)
    if (reply) client.send({ t: 'relay.result', id: m.id, reply })
  })
  await client.request({ t: 'hello', role: 'app', version: 4, relay: true })
  return { client, asked }
}
const ok: RelayReply = { ok: true, peer: { daemonId: 'B', name: 'victor' }, state: 'entregue', sessao: 'sessão 13 (AgenSuite)' }

describe('recados: mandar', () => {
  const mcp = (t: TestDaemon, pane: string) => (args: Record<string, unknown>, tool = 'mandar_recado') =>
    t.app.client.request<Record<string, unknown>>({ t: 'mcp.call', callerPaneId: pane, tool, args })

  it('pedido: devolve para quem foi e registra; a resposta volta à sessão que pediu', async () => {
    const t = await boot()
    const a = await t.agent('checkout')
    const app = await relayApp(t, () => ok)
    const r = await mcp(t, a)({ usuario: 'victor', sessao: 13, texto: 'Lançar 2h' })
    expect(r).toEqual({ id: expect.stringMatching(/^r-[0-9a-f]{8}$/), estado: 'entregue', para: 'victor, sessão 13 (AgenSuite)' })
    expect(app.asked).toEqual([{ op: 'pedido', usuario: 'victor', sessao: '13', fromSessao: 'sessão 1 (checkout)', wire: { id: r.id, conversa: r.id, kind: 'pedido', sessao: '13', text: 'Lançar 2h' } }])
    expect((await list(t))[0]).toMatchObject({ id: r.id, direction: 'enviado', state: 'entregue', peer: { daemonId: 'B', name: 'victor', sessao: 'sessão 13 (AgenSuite)' } })

    expect(await deliver(t, wire('r-resp', { kind: 'resposta', conversa: String(r.id), sessao: null, from: { daemonId: 'B', name: 'victor', sessao: 'sessão 13 (AgenSuite)' }, text: 'horas lançadas' }))).toMatchObject({ ok: true })
    await waitFor(() => t.app.output(a).includes('[recado] resposta de victor, sessão 13 (AgenSuite): horas lançadas'))
  })

  it('responder usa a conversa, sem usuário nem sessão', async () => {
    const t = await boot()
    const a = await t.agent('AgenSuite')
    const app = await relayApp(t, () => ({ ...ok, peer: { daemonId: 'A', name: 'WebOption' } }) as RelayReply)
    await deliver(t, wire('r-1'))
    await mcp(t, a)({ em_resposta_a: 'r-1', texto: 'feito' })
    expect(app.asked).toEqual([{ op: 'devolver', daemonId: 'A', fromSessao: 'sessão 1 (AgenSuite)', wire: { id: expect.any(String), conversa: 'r-1', kind: 'resposta', sessao: null, text: 'feito' } }])
  })

  it('recusas: motivo da ponte, incerto, campos e limites', async () => {
    const t = await boot()
    const a = await t.agent('checkout')
    const b = await t.agent('outra')
    let reply: RelayReply = { ok: false, code: 'recusado', motivo: 'nenhuma sessão "13"' }
    const app = await relayApp(t, () => reply)
    const send = mcp(t, a)
    const base = { usuario: 'victor', sessao: '13', texto: 'x' }
    await expect(send(base)).rejects.toThrow('nenhuma sessão "13"')
    reply = { ok: false, code: 'incerto', motivo: '' }
    await expect(send(base)).rejects.toThrow('não sei se o recado chegou a victor; confira na sessão antes de pedir de novo')
    expect((await list(t)).map((r) => r.state)).toEqual(['falhou', 'incerto'])
    const n = app.asked.length
    await expect(send({ ...base, texto: '  ' })).rejects.toThrow('texto vazio')
    await expect(send({ ...base, texto: 'x'.repeat(8001) })).rejects.toThrow('texto com mais de 8000 caracteres')
    await expect(send({ texto: 'x' })).rejects.toThrow('diga o usuário de destino')
    await expect(send({ em_resposta_a: 'r-x', texto: 'x' })).rejects.toThrow('conversa não encontrada: r-x')
    expect(app.asked).toHaveLength(n)

    reply = ok
    const first = await send(base)
    await expect(mcp(t, b)({ em_resposta_a: first.id, texto: 'x' })).rejects.toThrow('esta conversa é de outra sessão')
    for (let i = 0; i < 9; i++) await send({ em_resposta_a: first.id, texto: `m${i}` })
    await expect(send({ em_resposta_a: first.id, texto: 'x' })).rejects.toThrow('esta conversa já tem 10 mensagens; peça ao usuário para seguir')
  })

  it('sem app aberto falha na hora', async () => {
    const t = await boot()
    const a = await t.agent('checkout')
    await expect(mcp(t, a)({ usuario: 'victor', sessao: '1', texto: 'x' })).rejects.toThrow('o Gerenciador de Terminal não está aberto')
  })

  it('a resposta que chega antes da confirmação do pedido é aceita', async () => {
    const t = await boot()
    const a = await t.agent('checkout')
    await relayApp(t, (r) => {
      if (r.op !== 'pedido') return null
      deliver(t, wire('r-resp', { kind: 'resposta', conversa: r.wire.id, sessao: null, from: { daemonId: 'B', name: 'victor', sessao: 'sessão 13' }, text: 'rapidinho' })).catch(() => {})
      return { ok: false, code: 'incerto', motivo: '' }
    })
    await expect(mcp(t, a)({ usuario: 'victor', sessao: '13', texto: 'x' })).rejects.toThrow('não sei se')
    await waitFor(() => t.app.output(a).includes('rapidinho'))
  })

  it('listar_contatos repassa os contatos', async () => {
    const t = await boot()
    const a = await t.agent('checkout')
    const contatos = [{ usuario: 'victor', conexao: 'victor · web01', estado: 'conectado' as const, autorizado: false, sessoes: [] }]
    await relayApp(t, () => ({ ok: true, contatos }))
    expect(await mcp(t, a)({}, 'listar_contatos')).toEqual(contatos)
  })
})

describe('recados: avisar a origem', () => {
  it('aviso só mexe em recado enviado na própria conversa', async () => {
    const t = await boot()
    const a = await t.agent('checkout')
    await relayApp(t, () => ok)
    const send = () => t.app.client.request<{ id: string }>({ t: 'mcp.call', callerPaneId: a, tool: 'mandar_recado', args: { usuario: 'victor', sessao: '13', texto: 'x' } })
    const one = await send()
    const two = await send()
    await deliver(t, wire('r-av', { kind: 'aviso', conversa: one.id, sobre: two.id, sessao: null, from: { daemonId: 'B', name: 'victor', sessao: 'sessão 13' }, text: 'x' }))
    expect((await list(t)).find((r) => r.id === two.id)?.state).toBe('entregue')
  })

  it('recado que falhou vira aviso, uma vez; sem app ligado, sai quando ele ligar', async () => {
    const t = await boot()
    const a = await t.agent('AgenSuite')
    await t.working(a)
    await deliver(t, wire('r-1'))
    await t.app.client.request({ t: 'recado.cancel', id: 'r-1' })
    const app = await relayApp(t, () => ({ ...ok, peer: { daemonId: 'A', name: 'WebOption' } }) as RelayReply)
    await waitFor(() => app.asked.length > 0)
    expect(app.asked).toEqual([{ op: 'devolver', daemonId: 'A', fromSessao: 'sessão 1 (AgenSuite)', wire: { id: 'r-aviso-1', conversa: 'r-1', kind: 'aviso', sessao: null, text: 'cancelado por você', sobre: 'r-1' } }])
    await waitFor(async () => !(await list(t))[0].noticePending)
    await deliver(t, wire('r-2'))
    await t.app.client.request({ t: 'recado.cancel', id: 'r-2' })
    await waitFor(() => app.asked.length === 2)
    await new Promise((x) => setTimeout(x, 1500))
    expect(app.asked).toHaveLength(2)
  })

  it('aviso recebido derruba o pedido no registro e aparece na sessão', async () => {
    const t = await boot()
    const a = await t.agent('checkout')
    await relayApp(t, () => ok)
    const r = await t.app.client.request<{ id: string }>({ t: 'mcp.call', callerPaneId: a, tool: 'mandar_recado', args: { usuario: 'victor', sessao: '13', texto: 'x' } })
    await deliver(t, wire('r-av', { kind: 'aviso', conversa: r.id, sobre: r.id, sessao: null, from: { daemonId: 'B', name: 'victor', sessao: 'sessão 13 (AgenSuite)' }, text: 'sessão encerrada' }))
    await waitFor(() => t.app.output(a).includes('[recado] não entregue a victor, sessão 13 (AgenSuite): sessão encerrada'))
    expect((await list(t))[0]).toMatchObject({ id: r.id, state: 'falhou', error: 'sessão encerrada' })
  })
})
