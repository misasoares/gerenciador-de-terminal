import { afterEach, describe, expect, it } from 'vitest'
import type { DeliverResult, RecadoRecord, RecadoSession, RecadoWire } from '../../src/shared/recados'
import { bootTeamDaemon, type TestDaemon } from '../helpers/daemon'
import { waitFor } from '../helpers/wait'

let open: TestDaemon[] = []
afterEach(async () => {
  for (const t of open) await t.d.stop(true)
  open = []
})
async function boot(home?: string) {
  const t = await bootTeamDaemon(home)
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

  it('pedido malformado vira recusa, não erro', async () => {
    const t = await boot()
    await t.agent('AgenSuite')
    expect(await deliver(t, { id: 'r-1' } as never)).toEqual({ ok: false, motivo: 'recado inválido' })
    expect(await deliver(t, wire('r-1', { text: 'x'.repeat(8001) }))).toEqual({ ok: false, motivo: 'recado inválido' })
  })
})
