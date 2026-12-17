import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { RpcClient } from '../../src/shared/rpc-client'
import { backoffMs } from '../../src/main/remote/connection'
import { ensureDaemon } from '../../src/main/daemon-link'
import { startServer, type RpcServer } from '../../src/daemon/server'
import { PROTOCOL_VERSION } from '../../src/shared/protocol'
import { waitFor } from '../helpers/wait'

let server: RpcServer | null = null
afterEach(async () => { await server?.close(); server = null })
const sock = () => path.join(fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'gt-m-'))), 'd.sock')

describe('ensureDaemon', () => {
  it('conecta direto quando o daemon já existe, sem iniciar outro', async () => {
    const p = sock()
    server = await startServer(p, () => 'ok')
    let spawned = 0
    const c = await ensureDaemon(p, () => { spawned++ })
    expect(spawned).toBe(0)
    await expect(c.request({ t: 'state.get' })).resolves.toBe('ok')
    c.close()
  })

  it('inicia o daemon e espera o socket aparecer', async () => {
    const p = sock()
    let spawned = 0
    const c = await ensureDaemon(p, () => {
      spawned++
      setTimeout(() => { void startServer(p, () => 'novo').then((s) => { server = s }) }, 300)
    })
    expect(spawned).toBe(1)
    await expect(c.request({ t: 'state.get' })).resolves.toBe('novo')
    c.close()
  })

  it('desiste depois do tempo limite', async () => {
    await expect(ensureDaemon(sock(), () => {}, 400)).rejects.toThrow('não consegui iniciar o daemon')
  })
})

describe('recados', () => {
  it('só a conexão de serviço pede relay no hello', async () => {
    const { DaemonLink } = await import('../../src/main/daemon-link')
    const p = sock()
    const hellos: unknown[] = []
    server = await startServer(p, (req) => {
      if (req.t === 'hello') hellos.push(req.relay)
      return { protocolVersion: PROTOCOL_VERSION, buildId: 'test', daemonId: 'd-1' }
    })
    const a = new DaemonLink({ socketPath: p, daemonScript: '', onEvent: () => {}, relay: true })
    const b = new DaemonLink({ socketPath: p, daemonScript: '', onEvent: () => {} })
    await a.start()
    await b.start()
    expect(hellos).toEqual([true, undefined])
    expect(a.hello?.daemonId).toBe('d-1')
    a.close()
    b.close()
  })
})

describe('I5: DaemonLink reconecta com um cliente só', () => {
  it('conexão que cai durante o hello não cria dois loops nem dois clientes', async () => {
    const { DaemonLink } = await import('../../src/main/daemon-link')
    const p = sock()
    server = await startServer(p, (req, conn) => {
      if (req.t === 'hello') conn.role = 'app'
      return { protocolVersion: PROTOCOL_VERSION, buildId: 'test' }
    })
    const events: string[] = []
    const link = new DaemonLink({ socketPath: p, daemonScript: '/nao/usado', onEvent: (e) => events.push(e.t), spawnDaemon: () => {} })
    await link.start()

    // "daemon reinicia": o novo derruba a primeira tentativa de hello
    await server.close()
    let first = true
    server = await startServer(p, (req, conn) => {
      if (req.t === 'hello') {
        if (first) {
          first = false
          conn.end()
          return new Promise(() => {})
        }
        conn.role = 'app'
      }
      return { protocolVersion: PROTOCOL_VERSION, buildId: 'test' }
    })
    await new Promise((r) => setTimeout(r, 3500))
    const apps = [...server.conns].filter((c) => c.role === 'app')
    expect(apps).toHaveLength(1)
    expect(events.filter((e) => e === 'reconnected')).toHaveLength(1)
    await expect(link.request({ t: 'state.get' })).resolves.toEqual({ protocolVersion: PROTOCOL_VERSION, buildId: 'test' })
    await link.shutdownDaemon(false)
  })
})

describe('tempo limite', () => {
  it('request repassa o tempo limite para o cliente', async () => {
    const { DaemonLink } = await import('../../src/main/daemon-link')
    const p = sock()
    server = await startServer(p, (req) => (req.t === 'workspace.list' ? new Promise(() => {}) : { protocolVersion: PROTOCOL_VERSION, buildId: 'test' }))
    const link = new DaemonLink({ socketPath: p, daemonScript: '/nao/usado', onEvent: () => {}, spawnDaemon: () => {} })
    await link.start()
    const t0 = Date.now()
    await expect(link.request({ t: 'workspace.list' }, 100)).rejects.toThrow('tempo esgotado esperando o daemon')
    expect(Date.now() - t0).toBeLessThan(1000)
    link.close()
  })
})

describe('reconectar à mão', () => {
  it('reconnect derruba o cliente atual e conecta de novo', async () => {
    const { DaemonLink } = await import('../../src/main/daemon-link')
    const p = sock()
    let hellos = 0
    server = await startServer(p, (req) => {
      if (req.t === 'hello') hellos++
      return req.t === 'state.get' ? 'estado' : { protocolVersion: PROTOCOL_VERSION, buildId: 'test' }
    })
    const events: string[] = []
    const link = new DaemonLink({ socketPath: p, daemonScript: '/nao/usado', onEvent: (e) => events.push(e.t), spawnDaemon: () => {} })
    await link.start()
    await link.reconnect()
    expect(events.indexOf('disconnected')).toBeGreaterThanOrEqual(0)
    expect(events.indexOf('reconnected')).toBeGreaterThan(events.indexOf('disconnected'))
    expect(hellos).toBe(2)
    await expect(link.request({ t: 'state.get' })).resolves.toBe('estado')
    link.close()
  })

  it('reconnect falha quando o daemon aceita a conexão mas não responde o hello', async () => {
    const { DaemonLink } = await import('../../src/main/daemon-link')
    const p = sock()
    let hellos = 0
    server = await startServer(p, (req) => {
      if (req.t !== 'hello') return null
      hellos++
      return hellos === 1 ? { protocolVersion: PROTOCOL_VERSION, buildId: 'test' } : new Promise(() => {})
    })
    const link = new DaemonLink({ socketPath: p, daemonScript: '/nao/usado', onEvent: () => {}, spawnDaemon: () => {}, helloTimeoutMs: 200 })
    await link.start()
    const t0 = Date.now()
    await expect(link.reconnect()).rejects.toThrow('tempo esgotado esperando o daemon')
    expect(Date.now() - t0).toBeLessThan(2000)
    link.close()
  })
})

describe('aviso de versão', () => {
  it('buildId diferente dispara version-mismatch', async () => {
    const { DaemonLink } = await import('../../src/main/daemon-link')
    const p = sock()
    server = await startServer(p, () => ({ protocolVersion: PROTOCOL_VERSION, buildId: 'outro-build' }))
    const events: { t: string }[] = []
    const link = new DaemonLink({ socketPath: p, daemonScript: '/nao/usado', onEvent: (e) => events.push(e), spawnDaemon: () => {} })
    await link.start()
    expect(events).toContainEqual({ t: 'version-mismatch', daemon: `? · v${PROTOCOL_VERSION} · outro-build`, app: `0.0.0-teste · v${PROTOCOL_VERSION} · test` })
    await link.shutdownDaemon(false)
  })
})

describe('espaços: uma DaemonLink por janela', () => {
  it('manda o workspaceId no hello e close() fecha sem reconectar', async () => {
    const { DaemonLink } = await import('../../src/main/daemon-link')
    const p = sock()
    const hellos: unknown[] = []
    server = await startServer(p, (req) => {
      if (req.t === 'hello') hellos.push(req.workspaceId)
      return { protocolVersion: PROTOCOL_VERSION, buildId: 'test' }
    })
    const events: string[] = []
    const link = new DaemonLink({ socketPath: p, daemonScript: '/nao/usado', workspaceId: 'ws-1', onEvent: (e) => events.push(e.t), spawnDaemon: () => {} })
    await link.start()
    expect(hellos).toEqual(['ws-1'])
    link.close()
    await new Promise((r) => setTimeout(r, 1500))
    expect(server.conns.size).toBe(0)
    expect(events).not.toContain('disconnected')
  })
})

describe('conexão remota', () => {
  it('modo remoto nunca chama spawnDaemon', async () => {
    const { DaemonLink } = await import('../../src/main/daemon-link')
    const p = sock()
    let tries = 0
    const spawnDaemon = vi.fn()
    const connect = async () => {
      tries++
      if (tries === 3) server = await startServer(p, () => ({ protocolVersion: PROTOCOL_VERSION, buildId: 'linux', appVersion: '0.0.0-teste' }))
      return RpcClient.connect(p)
    }
    const link = new DaemonLink({ socketPath: p, daemonScript: '/nao/usado', onEvent: () => {}, spawnDaemon, connect, mode: 'remote', retryDelay: () => 10 })
    await expect(link.start()).rejects.toThrow()
    await link.reconnect().catch(() => {})
    await waitFor(() => tries >= 3)
    await waitFor(async () => (await link.request({ t: 'state.get' }).then(() => true, () => false)))
    expect(spawnDaemon).not.toHaveBeenCalled()
    link.close()
  })

  it('modo remoto: buildId diferente com mesma versão não avisa', async () => {
    const { DaemonLink } = await import('../../src/main/daemon-link')
    const p = sock()
    server = await startServer(p, () => ({ protocolVersion: PROTOCOL_VERSION, buildId: 'linux', appVersion: '0.0.0-teste' }))
    const events: string[] = []
    const link = new DaemonLink({ socketPath: p, daemonScript: '/nao/usado', onEvent: (e) => events.push(e.t), connect: () => RpcClient.connect(p), mode: 'remote' })
    await link.start()
    expect(events).not.toContain('version-mismatch')
    link.close()
  })

  it('modo remoto: versão do app diferente avisa version-mismatch', async () => {
    const { DaemonLink } = await import('../../src/main/daemon-link')
    const p = sock()
    server = await startServer(p, () => ({ protocolVersion: PROTOCOL_VERSION, buildId: 'linux', appVersion: '0.8.2' }))
    const events: { t: string; daemon?: string }[] = []
    const link = new DaemonLink({ socketPath: p, daemonScript: '/nao/usado', onEvent: (e) => events.push(e), connect: () => RpcClient.connect(p), mode: 'remote' })
    await link.start()
    expect(events).toContainEqual(expect.objectContaining({ t: 'version-mismatch', daemon: `0.8.2 · v${PROTOCOL_VERSION} · linux` }))
    link.close()
  })

  it('espera cresce até 15 s', async () => {
    vi.useFakeTimers()
    try {
      const { DaemonLink } = await import('../../src/main/daemon-link')
      const at: number[] = []
      const connect = async () => {
        at.push(Date.now())
        throw new Error('fora do ar')
      }
      const link = new DaemonLink({ socketPath: '/nao', daemonScript: '/nao', onEvent: () => {}, connect, mode: 'remote', retryDelay: backoffMs })
      void link.reconnect().catch(() => {})
      for (let i = 0; i < 7; i++) await vi.advanceTimersByTimeAsync(15_000)
      const gaps = at.slice(1).map((t, i) => t - at[i])
      expect(gaps.slice(0, 6)).toEqual([1000, 2000, 4000, 8000, 15000, 15000])
      link.close()
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('ganchos da conexão remota', () => {
  it('onAttemptFailed a cada tentativa que falha e versionOk segue o hello', async () => {
    const { DaemonLink } = await import('../../src/main/daemon-link')
    const p = sock()
    let fails = 0
    const link = new DaemonLink({ socketPath: p, daemonScript: '/nao', onEvent: () => {}, connect: () => RpcClient.connect(p), mode: 'remote', onAttemptFailed: () => fails++ })
    await expect(link.start()).rejects.toThrow()
    expect(fails).toBe(1)
    expect(link.versionOk).toBeNull()
    server = await startServer(p, () => ({ protocolVersion: PROTOCOL_VERSION, buildId: 'linux', appVersion: '0.8.2' }))
    await link.start()
    expect(link.versionOk).toBe(false)
    expect(link.connected).toBe(true)
    link.close()
  })
})
