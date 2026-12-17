import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DEFAULT_ACCOUNTS } from '../../src/daemon/accounts'
import { Daemon, type DaemonOptions } from '../../src/daemon/daemon'
import { connectApp } from './app-client'
import { runWithInput } from './run'

export function opts(home: string, extra: Partial<DaemonOptions> = {}): DaemonOptions {
  const userHome = path.join(home, 'user')
  fs.mkdirSync(userHome, { recursive: true })
  return {
    home,
    socketPath: path.join(home, 'd.sock'),
    stateFile: path.join(home, 'state.json'),
    hookScriptPath: path.join(home, 'bin', 'gt-hook'),
    userHome,
    shell: '/bin/sh',
    shellArgs: [],
    env: { PATH: process.env.PATH, HOME: userHome, ELECTRON_RUN_AS_NODE: '1', CLAUDECODE: '1', CLAUDE_CONFIG_DIR: '/x', GT_PANE_ID: 'herdado' },
    pollMs: 60_000,
    gitPollMs: 500,
    fetchIntervalMs: 3_600_000,
    conflictsDebounceMs: 5000,
    // o hook() dos testes roda o gt-hook fora de qualquer painel
    snapshotProcs: null,
    ...extra,
  }
}

export function hook(o: DaemonOptions, paneId: string, payload: Record<string, unknown>, configDir?: string) {
  return runWithInput('/bin/sh', [o.hookScriptPath], JSON.stringify(payload), {
    PATH: '/usr/bin:/bin', GT_PANE_ID: paneId, GT_SOCKET: o.socketPath, ...(configDir ? { CLAUDE_CONFIG_DIR: configDir } : {}),
  })
}

/** `claude` falso no PATH: imprime os argumentos e espera; sai com SIGTERM */
export function fakeAgentEnv(home: string): Record<string, string> {
  const bin = path.join(home, 'fakebin')
  fs.mkdirSync(bin, { recursive: true })
  fs.writeFileSync(path.join(bin, 'claude'), "#!/bin/sh\necho \"fake-claude $*\"\ntrap 'exit 143' TERM\nwhile :; do sleep 0.2; done\n", { mode: 0o755 })
  return { PATH: `${bin}:${process.env.PATH}`, HOME: path.join(home, 'user') }
}

/** agentes falsos de verdade no painel (claude-mslabs e codex): a entrega só digita com a CLI na frente do shell */
export function fakeTeamEnv(): Record<string, string> {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'gt-f-')))
  const env = fakeAgentEnv(home)
  const bin = path.join(home, 'fakebin')
  // lê a entrada em modo raw, como uma CLI de verdade, e ecoa: no modo canônico do tty a colagem longa se perde
  // no SIGTERM devolve o terminal ao modo normal, como as CLIs de verdade: em modo raw o dash não aceita o Enter seguinte
  const reader = [
    '#!/bin/sh',
    'exec 3<&0',
    'stty raw -echo 2>/dev/null',
    "trap 'kill $c 2>/dev/null; stty sane <&3 2>/dev/null; exit 143' TERM",
    'echo fake-pronto',
    'while :; do cat <&3 & c=$!; wait $c; sleep 0.2; done',
    '',
  ].join('\n')
  const team = path.join(home, 'teambin')
  fs.mkdirSync(team)
  fs.writeFileSync(path.join(team, 'claude'), reader, { mode: 0o755 })
  fs.writeFileSync(path.join(bin, 'claude-mslabs'), `#!/bin/sh\nexec "${path.join(team, 'claude')}" "$@"\n`, { mode: 0o755 })
  fs.writeFileSync(path.join(bin, 'codex'), reader, { mode: 0o755 })
  return env
}

export interface TestDaemon {
  o: DaemonOptions
  d: Daemon
  home: string
  app: Awaited<ReturnType<typeof connectApp>>
  /** painel com o agente falso aberto, parado em 'your-turn' e com a saída acompanhada */
  agent(name?: string | null): Promise<string>
  working(paneId: string): Promise<void>
  stop(paneId: string): Promise<void>
}

/** daemon de verdade com agentes falsos nos painéis; quem chama encerra com d.stop(true) */
export async function bootTeamDaemon(home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'gt-r-'))), extra: Partial<DaemonOptions> = {}): Promise<TestDaemon> {
  const o = opts(home, { env: fakeTeamEnv(), ...extra })
  const d = await Daemon.start(o)
  const app = await connectApp(o.socketPath)
  await app.client.request({ t: 'accounts.save', accounts: DEFAULT_ACCOUNTS })
  const ev = (paneId: string, hook_event_name: string) => hook(o, paneId, { hook_event_name, session_id: paneId, cwd: home, ...(hook_event_name === 'SessionStart' ? { source: 'startup' } : {}) })
  const status = (paneId: string, s: string) => app.waitState((x) => x.panes.find((p) => p.id === paneId)?.claude?.status === s)
  return {
    o, d, home, app,
    async agent(name = null) {
      const { paneId } = await app.client.request<{ paneId: string }>({ t: 'pane.create', cwd: home, accountId: 'mslabs', cols: 200, rows: 24 })
      if (name) await app.client.request({ t: 'pane.meta', paneId, name })
      await app.client.request({ t: 'pane.attach', paneId })
      await app.waitState(() => app.output(paneId).includes('fake-pronto'))
      await ev(paneId, 'SessionStart')
      await ev(paneId, 'Stop')
      await status(paneId, 'your-turn')
      return paneId
    },
    async working(paneId) {
      await ev(paneId, 'UserPromptSubmit')
      await status(paneId, 'working')
    },
    async stop(paneId) {
      await ev(paneId, 'Stop')
      await status(paneId, 'your-turn')
    },
  }
}
