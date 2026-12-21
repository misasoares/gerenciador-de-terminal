import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { PassThrough } from 'node:stream'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { startServer, type Conn, type RpcServer } from '../../src/daemon/server'
import { recordTo } from '../../src/mic/client'
import type { ClientRequest } from '../../src/shared/protocol'

describe('cliente do microfone', () => {
  let srv: RpcServer | null = null
  afterEach(async () => {
    vi.restoreAllMocks()
    await srv?.close()
    srv = null
  })
  const boot = async (onOpen: (c: Conn) => unknown) => {
    const sock = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'gt-c-')), 's')
    const reqs: ClientRequest[] = []
    srv = await startServer(sock, (req, conn) => {
      reqs.push(req)
      return onOpen(conn)
    })
    const out = new PassThrough()
    const chunks: Buffer[] = []
    out.on('data', (c: Buffer) => chunks.push(c))
    const err = vi.spyOn(process.stderr, 'write').mockReturnValue(true)
    return { env: { GT_PANE_ID: 'p1', GT_SOCKET: sock }, reqs, out, bytes: () => Buffer.concat(chunks), err: () => err.mock.calls.join('') }
  }

  it('pede o microfone do painel e escreve o PCM na ordem', async () => {
    const t = await boot((c) => {
      setTimeout(() => {
        c.send({ t: 'mic.audio', data: Buffer.from([1, 2]).toString('base64') })
        c.send({ t: 'mic.audio', data: Buffer.from([3, 4]).toString('base64') })
        c.send({ t: 'mic.end', reason: null })
      }, 10)
      return { micId: 'm' }
    })
    expect(await recordTo(t.out, t.env, 77)).toBe(0)
    expect(t.reqs).toEqual([{ t: 'mic.open', paneId: 'p1', pid: 77 }])
    expect([...t.bytes()]).toEqual([1, 2, 3, 4])
  })

  it('fim com motivo sai 1 e mostra o motivo', async () => {
    const t = await boot((c) => {
      setTimeout(() => c.send({ t: 'mic.end', reason: 'sem foco' }), 10)
      return { micId: 'm' }
    })
    expect(await recordTo(t.out, t.env, 1)).toBe(1)
    expect(t.err()).toContain('sem foco')
  })

  it('pedido recusado sai 1 com o erro do daemon', async () => {
    const t = await boot(() => {
      throw new Error('microfone: já há uma gravação em andamento')
    })
    expect(await recordTo(t.out, t.env, 1)).toBe(1)
    expect(t.err()).toContain('já há uma gravação')
  })

  it('conexão que cai no meio sai 1', async () => {
    const t = await boot((c) => {
      setTimeout(() => c.end(), 10)
      return { micId: 'm' }
    })
    expect(await recordTo(t.out, t.env, 1)).toBe(1)
  })

  it('fora do app (sem painel ou sem socket) sai 1', async () => {
    const t = await boot(() => null)
    expect(await recordTo(t.out, { GT_SOCKET: t.env.GT_SOCKET }, 1)).toBe(1)
    expect(await recordTo(t.out, { GT_PANE_ID: 'p1' }, 1)).toBe(1)
    expect(t.reqs).toEqual([])
  })
})
