import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { RpcClient } from '../../src/shared/rpc-client'
import { PROTOCOL_VERSION } from '../../src/shared/protocol'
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
})
