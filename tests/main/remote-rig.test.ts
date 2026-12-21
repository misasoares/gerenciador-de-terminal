import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { RpcClient } from '../../src/shared/rpc-client'
import { PROTOCOL_VERSION, type ServerMessage } from '../../src/shared/protocol'
import { waitFor } from '../helpers/wait'
import { RemoteConnection } from '../../src/main/remote/connection'
import { systemSsh } from '../../src/main/remote/ssh'
import type { Conn } from '../../src/main/remote/config'

/**
 * Integração com a bancada (scripts/remoto/rig): só roda com GT_RIG=1 e o contêiner gt-rig de pé, com o runtime
 * de desenvolvimento montado em /home/gt/.gerenciador-terminal/runtime/dev (ver o README da bancada).
 * Um "ssh" intermediário acrescenta o -F da bancada, sem tocar no ~/.ssh/config de quem roda.
 */
const RIG = process.env.GT_RIG === '1'
const CFG = path.join(os.homedir(), '.cache', 'gt-rig', 'ssh_config')

describe.skipIf(!RIG)('bancada gt-rig', () => {
  const dir = fs.mkdtempSync('/tmp/gtr-')
  const oldPath = process.env.PATH
  fs.writeFileSync(path.join(dir, 'ssh'), `#!/bin/sh\nexec /usr/bin/ssh -F '${CFG}' "$@"\n`, { mode: 0o755 })
  process.env.PATH = `${dir}:${oldPath}`
  const conn: Conn = { id: 'rig00001', machine: { id: 'm', name: 'gt-rig', address: 'gt-rig', clients: [] }, client: { id: 'c', name: 'gt', user: 'gt' } }
  const c = new RemoteConnection({
    conn,
    dev: 'teste',
    version: '0.0.0',
    runtime: '/home/gt/.gerenciador-terminal/runtime/dev',
    paths: { sock: path.join(dir, 'x.sock'), ctl: path.join(dir, 'x.ctl'), log: path.join(dir, 'x.log') },
    ssh: systemSsh,
  })

  afterAll(async () => {
    await c.disconnect().catch(() => {})
    process.env.PATH = oldPath
    fs.rmSync(dir, { recursive: true, force: true })
  })

  it('conecta, fala com o daemon pelo socket repassado e reconecta depois de o mestre cair', async () => {
    const sock = await c.ensure()
    const cli = await RpcClient.connect(sock)
    await expect(cli.request({ t: 'hello', role: 'app', version: PROTOCOL_VERSION })).resolves.toMatchObject({ protocolVersion: PROTOCOL_VERSION })
    cli.close()

    await c.disconnect()
    expect(await c.alive()).toBe(false)
    const again = await c.ensure()
    const cli2 = await RpcClient.connect(again)
    await expect(cli2.request({ t: 'hello', role: 'app', version: PROTOCOL_VERSION })).resolves.toMatchObject({ protocolVersion: PROTOCOL_VERSION })
    cli2.close()
  }, 60_000)

  it('leva o microfone da janela ao arecord do painel remoto e encerra quando a conexão cai', async () => {
    const boot = async () => {
      const cli = await RpcClient.connect(await c.ensure())
      const got: ServerMessage[] = []
      cli.onMessage((m) => void got.push(m))
      await cli.request({ t: 'hello', role: 'app', version: PROTOCOL_VERSION })
      return { cli, got }
    }
    const { cli, got } = await boot()
    const { paneId } = await cli.request<{ paneId: string }>({ t: 'pane.create', cwd: '/tmp', accountId: null, cols: 200, rows: 24 })
    await cli.request({ t: 'pane.focus', paneId, windowFocused: true })
    const rec = (n: number) => `rm -f /tmp/mic${n}.*; arecord -f S16_LE -r 16000 -c 1 -t raw -q - > /tmp/mic${n}.raw 2> /tmp/mic${n}.err; echo $? > /tmp/mic${n}.fim\r`
    const remote = async (cmd: string) => (await systemSsh.exec(['gt-rig', cmd])).stdout.trim()
    const startOf = (list: ServerMessage[]) => waitFor(() => list.find((m) => m.t === 'mic.start') as { micId: string } | undefined, 10_000)

    cli.send({ t: 'pane.input', paneId, data: rec(1) })
    const { micId } = await startOf(got)
    const chunks = Array.from({ length: 10 }, (_, i) => Buffer.alloc(3200, i + 1))
    for (const b of chunks) await cli.request({ t: 'mic.audio', micId, data: b.toString('base64') })
    await cli.request({ t: 'mic.end', micId, reason: null })
    expect(await waitFor(() => remote('cat /tmp/mic1.fim 2>/dev/null'), 10_000, 200)).toBe('0')
    expect(await remote('sha256sum < /tmp/mic1.raw | cut -d" " -f1')).toBe(createHash('sha256').update(Buffer.concat(chunks)).digest('hex'))

    got.length = 0
    cli.send({ t: 'pane.input', paneId, data: rec(2) })
    await startOf(got)
    await c.disconnect()
    expect(await waitFor(() => remote('cat /tmp/mic2.fim 2>/dev/null'), 30_000, 300)).toBe('1')
    expect(await remote('cat /tmp/mic2.err')).toContain('a janela fechou')

    // o daemon ficou livre: a próxima gravação começa
    const again = await boot()
    await again.cli.request({ t: 'pane.focus', paneId, windowFocused: true })
    again.cli.send({ t: 'pane.input', paneId, data: rec(3) })
    await startOf(again.got)
    await again.cli.request({ t: 'pane.kill', paneId })
    again.cli.close()
  }, 90_000)
})
