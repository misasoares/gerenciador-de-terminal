import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { DaemonLink } from '../../src/main/daemon-link'
import { RecadoAuth } from '../../src/main/recados/auth'
import { RecadoBridge, type BridgePeer } from '../../src/main/recados/bridge'
import { relayHandler } from '../../src/main/recados/wire-up'
import { bootTeamDaemon, type TestDaemon } from '../helpers/daemon'
import { waitFor } from '../helpers/wait'

let closers: (() => void | Promise<void>)[] = []
afterEach(async () => {
  for (const c of closers.reverse()) await c()
  closers = []
})

/** dois daemons de verdade (dois usuários) e a ponte do app no meio */
async function two() {
  const a = await bootTeamDaemon()
  const b = await bootTeamDaemon()
  const peers: BridgePeer[] = []
  const bridge = new RecadoBridge({
    peers: () => peers,
    known: () => [],
    auth: new RecadoAuth(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'gt-r2-')), 'recados.json')),
    confirm: async () => true,
  })
  const connect = async (t: TestDaemon, key: string, name: string) => {
    const onRelay = relayHandler(key, () => bridge, () => link)
    const link: DaemonLink = new DaemonLink({ socketPath: t.o.socketPath, daemonScript: '', relay: true, spawnDaemon: () => {}, onEvent: (e) => void onRelay(e) })
    await link.start()
    peers.push({ key, name, aliases: [], label: name, link })
    closers.push(() => link.close())
  }
  closers.push(() => a.d.stop(true), () => b.d.stop(true))
  await connect(a, 'a', 'WebOption')
  await connect(b, 'b', 'victor')
  const mcp = (t: TestDaemon, pane: string, args: Record<string, unknown>) => t.app.client.request<Record<string, unknown>>({ t: 'mcp.call', callerPaneId: pane, tool: 'mandar_recado', args })
  return { a, b, mcp }
}

it('pedido de A chega em B, e a resposta de B chega em A', async () => {
  const { a, b, mcp } = await two()
  const pa = await a.agent('checkout')
  const pb = await b.agent('AgenSuite')
  const r = await mcp(a, pa, { usuario: 'victor', sessao: 'agensuite', texto: 'Lançar 2h na DEV-282' })
  expect(r).toMatchObject({ estado: 'entregue', para: 'victor, sessão 1 (AgenSuite)' })
  await waitFor(() => b.app.output(pb).includes('Lançar 2h na DEV-282'))
  const conversa = /em_resposta_a: "(r-[0-9a-f]{8})"/.exec(b.app.output(pb).replace(/[\r\n]/g, ''))?.[1]
  expect(conversa).toBe(r.id)
  await mcp(b, pb, { em_resposta_a: conversa, texto: 'horas lançadas' })
  await waitFor(() => a.app.output(pa).includes('[recado] resposta de victor, sessão 1 (AgenSuite): horas lançadas'))
}, 30_000)

it('a sessão de destino fecha com o recado na fila: A fica sabendo', async () => {
  const { a, b, mcp } = await two()
  const pa = await a.agent('checkout')
  const pb = await b.agent('AgenSuite')
  await b.working(pb)
  expect(await mcp(a, pa, { usuario: 'victor', sessao: '1', texto: 'x' })).toMatchObject({ estado: 'na-fila', aviso: expect.stringContaining('ocupada') })
  await b.app.client.request({ t: 'pane.kill', paneId: pb })
  await waitFor(() => a.app.output(pa).includes('[recado] não entregue a victor, sessão 1 (AgenSuite): sessão encerrada'))
}, 30_000)
