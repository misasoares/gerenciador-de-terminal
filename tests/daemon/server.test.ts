import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { RpcClient } from '../../src/shared/rpc-client'
import { startServer, type RpcServer } from '../../src/daemon/server'
import { waitFor } from '../helpers/wait'
import { connectRaw } from '../helpers/raw-client'

let server: RpcServer | null = null
const sock = () => path.join(fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'gt-s-'))), 's.sock')

afterEach(async () => { await server?.close(); server = null })

describe('rpc', () => {
  it('responde requisições e propaga erros', async () => {
    const p = sock()
    server = await startServer(p, (req) => {
      if (req.t === 'project.add') throw new Error('falhou: ' + req.path)
      return { eco: req.t }
    })
    const c = await RpcClient.connect(p)
    await expect(c.request({ t: 'state.get' })).resolves.toEqual({ eco: 'state.get' })
    await expect(c.request({ t: 'project.add', path: '/x' })).rejects.toThrow('falhou: /x')
    c.close()
  })

  it('send não recebe resposta e servidor pode empurrar mensagens', async () => {
    const p = sock()
    const seen: string[] = []
    server = await startServer(p, (req, conn) => {
      seen.push(req.t)
      if (req.t === 'hello') conn.send({ t: 'pane.data', paneId: 'x', data: 'oi', seq: 0 })
      return null
    })
    const c = await RpcClient.connect(p)
    const got: string[] = []
    c.onMessage((m) => { if (m.t === 'pane.data') got.push(m.data) })
    c.send({ t: 'hello', role: 'app', version: 1 })
    await waitFor(() => got.length === 1)
    expect(seen).toEqual(['hello'])
    c.close()
  })

  it('requisições pendentes falham quando a conexão cai', async () => {
    const p = sock()
    server = await startServer(p, () => new Promise(() => {}))
    const c = await RpcClient.connect(p)
    const pending = c.request({ t: 'state.get' })
    await server.close(); server = null
    await expect(pending).rejects.toThrow('conexão com o daemon encerrada')
  })

  it('pedido sem resposta falha por tempo limite e a resposta atrasada é ignorada', async () => {
    const p = sock()
    server = await startServer(p, async (req) => {
      if (req.t === 'state.get') {
        await new Promise((r) => setTimeout(r, 300))
        return 'tarde'
      }
      return 'na hora'
    })
    const c = await RpcClient.connect(p)
    await expect(c.request({ t: 'state.get' }, 100)).rejects.toThrow('tempo esgotado esperando o daemon')
    await new Promise((r) => setTimeout(r, 400))
    await expect(c.request({ t: 'workspace.list' })).resolves.toBe('na hora')
    c.close()
  })

  it('tempo limite 0 espera sem prazo', async () => {
    const p = sock()
    server = await startServer(p, async () => {
      await new Promise((r) => setTimeout(r, 300))
      return 'ok'
    })
    const c = await RpcClient.connect(p)
    await expect(c.request({ t: 'state.get' }, 0)).resolves.toBe('ok')
    c.close()
  })

  it('connect falha rápido quando não há servidor', async () => {
    await expect(RpcClient.connect(sock())).rejects.toThrow()
  })
})

describe('fila de saída', () => {
  const grande = 'x'.repeat(64 * 1024)
  type M = { t: string; id?: number; paneId?: string; data?: string; result?: unknown }

  it('cliente lento: o servidor pula dados do terminal e pede resync quando a fila baixa', async () => {
    const p = sock()
    server = await startServer(p, (req, conn) => {
      if (req.t === 'hello') {
        for (let i = 0; i < 400; i++) conn.send({ t: 'pane.data', paneId: 'p', data: grande, seq: 1 })
        return 'ok'
      }
      return null
    }, { outbox: { highWater: 64 * 1024 } })
    const c = await connectRaw(p)
    c.pause()
    c.send({ t: 'hello', role: 'app', version: 1 }, 1)
    await new Promise((r) => setTimeout(r, 300))
    c.resume()
    await c.waitLine((m) => (m as M).t === 'pane.resync' && (m as M).paneId === 'p')
    await c.waitLine((m) => (m as M).t === 'reply' && (m as M).id === 1)
    expect(c.bytes()).toBeLessThan(2 * 1024 * 1024)
    c.close()
  })

  it('unmute libera o painel calado', async () => {
    const p = sock()
    server = await startServer(p, (req, conn) => {
      if (req.t === 'hello') {
        for (let i = 0; i < 400; i++) conn.send({ t: 'pane.data', paneId: 'p', data: grande, seq: 1 })
        return 'ok'
      }
      if (req.t === 'pane.attach') {
        conn.unmute('p')
        conn.send({ t: 'pane.data', paneId: 'p', data: 'depois', seq: 2 })
        return { snapshot: '' }
      }
      return null
    }, { outbox: { highWater: 64 * 1024 } })
    const c = await connectRaw(p)
    c.pause()
    c.send({ t: 'hello', role: 'app', version: 1 }, 1)
    await new Promise((r) => setTimeout(r, 300))
    c.resume()
    await c.waitLine((m) => (m as M).t === 'pane.resync')
    c.send({ t: 'pane.attach', paneId: 'p' }, 2)
    await c.waitLine((m) => (m as M).t === 'pane.data' && (m as M).data === 'depois')
    c.close()
  })
})
