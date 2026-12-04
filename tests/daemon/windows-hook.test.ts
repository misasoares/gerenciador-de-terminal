import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { hookCommand, hookScriptName, writeHookScript } from '../../src/daemon/hooks'
import { startServer, type RpcServer } from '../../src/daemon/server'
import type { AgentKind } from '../../src/shared/types'
import type { ClientRequest } from '../../src/shared/protocol'
import { runWithInput } from '../helpers/run'
import { waitFor } from '../helpers/wait'

const tmp = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'gt-wh-')))

/** roda o comando do settings.json como a CLI faria: o powershell.exe com o -Command de dentro das aspas */
function runHook(script: string, agent: AgentKind, input: string, extra: Record<string, string>) {
  const inner = /-Command "(.*)"$/.exec(hookCommand(script, agent, 'win32'))![1]
  const { GT_PANE_ID: _p, GT_SOCKET: _s, CLAUDE_CONFIG_DIR: _c, CODEX_HOME: _x, ...env } = process.env as Record<string, string>
  return runWithInput('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', inner], input, { ...env, ...extra })
}

describe.skipIf(process.platform !== 'win32')('gt-hook.ps1 (Windows)', () => {
  let server: RpcServer | null = null
  afterEach(async () => {
    await server?.close()
    server = null
  })

  it('nome do script', () => {
    expect(hookScriptName('win32')).toBe('gt-hook.ps1')
    expect(hookScriptName('darwin')).toBe('gt-hook')
  })

  it('entrega pelo named pipe: JSON em várias linhas, acento e config dir com aspas e barra; sem pid', async () => {
    const dir = tmp()
    const script = path.join(dir, 'bin', 'gt-hook.ps1')
    writeHookScript(script, 'win32')
    const sock = path.join(dir, 'd.sock')
    const got: ClientRequest[] = []
    server = await startServer(sock, (req, conn) => {
      got.push(req)
      conn.end()
      return null
    })
    const payload = JSON.stringify({ hook_event_name: 'SessionStart', session_id: 's1', cwd: 'D:\\Documentos\\Ação x' }, null, 2)
    const r = await runHook(script, 'claude', payload, { GT_PANE_ID: 'p1', GT_SOCKET: sock, CLAUDE_CONFIG_DIR: 'C:\\perfil "estranho"' })
    expect(r).toMatchObject({ code: 0, stdout: '' })
    await waitFor(() => got.length === 1)
    expect(got[0]).toEqual({
      t: 'hook', paneId: 'p1', configDir: 'C:\\perfil "estranho"', agent: 'claude',
      payload: { hook_event_name: 'SessionStart', session_id: 's1', cwd: 'D:\\Documentos\\Ação x' },
    })
  }, 30_000)

  it('Codex: entrega com agent=codex e o CODEX_HOME, e responde {}', async () => {
    const dir = tmp()
    const script = path.join(dir, 'bin', 'gt-hook.ps1')
    writeHookScript(script, 'win32')
    const sock = path.join(dir, 'd.sock')
    const got: ClientRequest[] = []
    server = await startServer(sock, (req, conn) => {
      got.push(req)
      conn.end()
      return null
    })
    const r = await runHook(script, 'codex', '{"hook_event_name":"Stop","session_id":"s"}', { GT_PANE_ID: 'p1', GT_SOCKET: sock, CODEX_HOME: 'C:\\u\\.codex', CLAUDE_CONFIG_DIR: 'C:\\nao\\usar' })
    expect(r).toMatchObject({ code: 0, stdout: '{}' })
    await waitFor(() => got.length === 1)
    expect(got[0]).toMatchObject({ agent: 'codex', configDir: 'C:\\u\\.codex', payload: { hook_event_name: 'Stop', session_id: 's' } })
  }, 30_000)

  it('daemon ausente: sai 0, sem stdout e sem esperar', async () => {
    const dir = tmp()
    const script = path.join(dir, 'bin', 'gt-hook.ps1')
    writeHookScript(script, 'win32')
    const r = await runHook(script, 'claude', '{}', { GT_PANE_ID: 'p1', GT_SOCKET: path.join(dir, 'nada.sock') })
    expect(r).toMatchObject({ code: 0, stdout: '' })
    expect(r.ms).toBeLessThan(5000)
  }, 30_000)
})
