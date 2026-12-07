import type { AgentKind } from '../shared/types'
import fs from 'node:fs'
import path from 'node:path'

export const CLAUDE_HOOK_EVENTS = [
  'SessionStart',
  'UserPromptSubmit',
  'PreToolUse',
  'PermissionRequest',
  'PostToolUse',
  'PostToolUseFailure',
  'Notification',
  'Stop',
  'StopFailure',
  'CwdChanged',
  'SessionEnd',
] as const

export const HOOK_EVENTS = CLAUDE_HOOK_EVENTS

export const CODEX_HOOK_EVENTS = ['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PermissionRequest', 'PostToolUse', 'Stop', 'Interrupt', 'SessionEnd'] as const

export const HOOK_MARKER = 'gt-hook'

/** sobe quando o script muda; o daemon não regrava o canônico se o de lá for de versão igual ou maior */
export const HOOK_SCRIPT_VERSION = 2

export const GT_HOOK_SCRIPT = `#!/bin/sh
# gt-hook-versao: ${HOOK_SCRIPT_VERSION}
# gerenciador-terminal: repassa o evento do agente (Claude Code ou Codex) ao daemon do app.
# Uso: gt-hook [claude|codex]. Fora do app (sem GT_PANE_ID) ou sem daemon, não faz nada.
# $PPID é a CLI (o hookCommand faz exec): o daemon confere se ela está mesmo no painel do GT_PANE_ID.
# O Codex exige JSON no stdout do Stop: para ele, sempre responde {}.
agent="\${1:-claude}"
done_() { [ "$agent" = codex ] && printf '{}'; exit 0; }
if [ -z "$GT_PANE_ID" ] || [ ! -S "$GT_SOCKET" ]; then
  cat >/dev/null
  done_
fi
if [ "$agent" = codex ]; then dir="\${CODEX_HOME:-}"; else dir="\${CLAUDE_CONFIG_DIR:-}"; fi
cfg=$(printf '%s' "$dir" | sed 's/\\\\/\\\\\\\\/g; s/"/\\\\"/g')
{
  printf '{"id":0,"req":{"t":"hook","paneId":"%s","configDir":"%s","agent":"%s","pid":%s,"payload":' "$GT_PANE_ID" "$cfg" "$agent" "$PPID"
  tr -d '\\n\\r'
  printf '}}\\n'
} | nc -U -w 1 "$GT_SOCKET" >/dev/null 2>&1
done_
`

/** versão do script pela linha "# gt-hook-versao: N"; sem ela (scripts antigos) é 1 */
export function hookScriptVersion(content: string): number {
  const m = content.match(/^# gt-hook-versao: (\d+)$/m)
  return m ? Number(m[1]) : 1
}

/** grava quando o script falta ou é de versão menor que a deste daemon */
export function shouldWriteHookScript(existing: string | null): boolean {
  return existing === null || hookScriptVersion(existing) < HOOK_SCRIPT_VERSION
}

/**
 * Windows: não há `nc` para o named pipe; o hookCommand chama o powershell.exe, que carrega este script. O script lê o stdin em bytes (acentos intactos), monta o mesmo envelope do gt-hook POSIX e
 * escreve no pipe derivado do GT_SOCKET (mesma conta de ipcPath). Sem pid: no Windows o pai do
 * PowerShell só sai por CIM (lento demais para cada ferramenta); o daemon pula a conferência.
 * Só ASCII aqui: o carregador lê com ReadAllText.
 */
export const GT_HOOK_PS1 = `# gerenciador-terminal: repassa o evento do agente (Claude Code ou Codex) ao daemon do app.
# Carregado pelo comando do settings.json via ScriptBlock (nao depende da ExecutionPolicy).
$agent = if ($args.Count -gt 0) { [string]$args[0] } else { 'claude' }
$ms = New-Object IO.MemoryStream
try { [Console]::OpenStandardInput().CopyTo($ms) } catch { }
$sock = $env:GT_SOCKET
if ($env:GT_PANE_ID -and $sock) {
  try {
    if ($sock.StartsWith('\\\\.\\pipe\\')) { $pipe = $sock.Substring(9) }
    else { $pipe = 'gt-' + ([IO.Path]::GetFullPath($sock) -replace '[\\\\/:]', '-') }
    if (Test-Path -LiteralPath ('\\\\.\\pipe\\' + $pipe)) {
      $q = { param($s) '"' + ([string]$s -replace '\\\\', '\\\\' -replace '"', '\\"') + '"' }
      $dir = if ($agent -eq 'codex') { $env:CODEX_HOME } else { $env:CLAUDE_CONFIG_DIR }
      $payload = [Text.Encoding]::UTF8.GetString($ms.ToArray()) -replace "[\`r\`n]", ''
      if (-not $payload.Trim()) { $payload = '{}' }
      $line = '{"id":0,"req":{"t":"hook","paneId":' + (& $q $env:GT_PANE_ID) + ',"configDir":' + (& $q $dir) + ',"agent":' + (& $q $agent) + ',"payload":' + $payload + '}}' + "\`n"
      $c = New-Object IO.Pipes.NamedPipeClientStream('.', $pipe, [IO.Pipes.PipeDirection]::InOut)
      $c.Connect(1000)
      $b = [Text.Encoding]::UTF8.GetBytes($line)
      $c.Write($b, 0, $b.Length)
      $c.Flush()
      # espera o daemon fechar a conexao (ele responde ao hook com end) para nao perder o envio
      $null = $c.ReadAsync((New-Object byte[] 1), 0, 1).Wait(1000)
      $c.Dispose()
    }
  } catch { }
}
if ($agent -eq 'codex') { [Console]::Out.Write('{}') }
`

/** nome do script do hook dentro de <home>/bin */
export const hookScriptName = (platform: NodeJS.Platform = process.platform): string => (platform === 'win32' ? 'gt-hook.ps1' : 'gt-hook')

const psq = (s: string): string => `'${s.replace(/'/g, "''")}'`

/** tolera o script ausente (app desinstalado, GT_HOME temporário apagado): sai 0 sem quebrar o Claude */
export function hookCommand(scriptPath: string, agent: AgentKind = 'claude', platform: NodeJS.Platform = process.platform): string {
  if (platform === 'win32') {
    // powershell.exe explícito: o mesmo comando funciona se a CLI rodar o hook pelo Git Bash, cmd ou PowerShell
    const missing = agent === 'codex' ? "[Console]::Out.Write('{}')" : ''
    // exit 0: sem ele o powershell.exe sai 1 quando o script não existe (app desinstalado) e o Claude mostra erro de hook
    const inner = `try { & ([ScriptBlock]::Create([IO.File]::ReadAllText(${psq(scriptPath)}))) ${agent} } catch { ${missing} }; exit 0`.replace('{  }', '{ }')
    return `powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "${inner}"`
  }
  if (agent === 'codex') return `sh -c '[ -x "$0" ] && exec "$0" codex; cat >/dev/null; printf "{}"' "${scriptPath}"`
  return `sh -c '[ -x "$0" ] && exec "$0"; cat >/dev/null' "${scriptPath}"`
}

export function writeHookScript(scriptPath: string, platform: NodeJS.Platform = process.platform): void {
  fs.mkdirSync(path.dirname(scriptPath), { recursive: true })
  if (platform === 'win32') {
    fs.writeFileSync(scriptPath, GT_HOOK_PS1)
    return
  }
  fs.writeFileSync(scriptPath, GT_HOOK_SCRIPT, { mode: 0o755 })
  fs.chmodSync(scriptPath, 0o755)
}

interface HookHandler {
  type?: string
  command?: string
}
interface HookGroup {
  matcher?: string
  hooks?: HookHandler[]
}

const isOurs = (g: HookGroup): boolean =>
  Array.isArray(g.hooks) && g.hooks.length > 0 && g.hooks.every((h) => typeof h.command === 'string' && h.command.includes(HOOK_MARKER))

export function mergeHooks(settings: Record<string, unknown>, command: string, events: readonly string[] = CLAUDE_HOOK_EVENTS): Record<string, unknown> {
  const hooks = { ...((settings.hooks as Record<string, HookGroup[]> | undefined) ?? {}) }
  for (const ev of events) {
    const groups = (hooks[ev] ?? []).filter((g) => !isOurs(g))
    groups.push({ hooks: [{ type: 'command', command, timeout: 5 } as HookHandler] })
    hooks[ev] = groups
  }
  return { ...settings, hooks }
}

export function hasHooks(settings: unknown, command: string, events: readonly string[] = CLAUDE_HOOK_EVENTS): boolean {
  const hooks = ((settings as { hooks?: Record<string, HookGroup[]> } | null)?.hooks ?? {}) as Record<string, HookGroup[]>
  return events.every((ev) => (hooks[ev] ?? []).some((g) => g.hooks?.some((h) => h.command === command)))
}

export function installHooks(settingsPath: string, command: string, events: readonly string[] = CLAUDE_HOOK_EVENTS): { backup: string | null } {
  // escreve no alvo real: trocar o symlink por arquivo desligaria os perfis do cswap
  const real = fs.existsSync(settingsPath) ? fs.realpathSync(settingsPath) : settingsPath
  let current: Record<string, unknown> = {}
  let backup: string | null = null
  if (fs.existsSync(real)) {
    const raw = fs.readFileSync(real, 'utf8')
    try {
      current = raw.trim() ? (JSON.parse(raw) as Record<string, unknown>) : {}
    } catch {
      throw new Error(`${settingsPath} não é um JSON válido; corrija o arquivo antes de instalar os hooks`)
    }
    backup = `${real}.bak-gt-${Date.now()}`
    fs.copyFileSync(real, backup)
  } else {
    fs.mkdirSync(path.dirname(real), { recursive: true })
  }
  const next = mergeHooks(current, command, events)
  const tmp = `${real}.tmp-gt-${process.pid}`
  fs.writeFileSync(tmp, JSON.stringify(next, null, 2) + '\n')
  fs.renameSync(tmp, real)
  return { backup }
}

export function settingsFiles(userHome: string): string[] {
  const files = [path.join(userHome, '.claude', 'settings.json')]
  const sessions = path.join(userHome, '.claude-swap-backup', 'sessions')
  try {
    for (const d of fs.readdirSync(sessions, { withFileTypes: true })) {
      if (d.isDirectory()) files.push(path.join(sessions, d.name, 'settings.json'))
    }
  } catch {
    // sem cswap
  }
  return files
}

export function checkProfiles(userHome: string, command: string): string[] {
  return checkTargets(hookTargets(userHome, new Set<AgentKind>(['claude'])), () => command)
}

export function codexHooksFile(userHome: string, env: NodeJS.ProcessEnv = process.env): string {
  return path.join(env.CODEX_HOME || path.join(userHome, '.codex'), 'hooks.json')
}

export interface HookTarget {
  file: string
  agent: AgentKind
}

export function hookTargets(userHome: string, agents: Set<AgentKind>, env: NodeJS.ProcessEnv = process.env): HookTarget[] {
  const out: HookTarget[] = []
  if (agents.has('claude')) for (const f of settingsFiles(userHome)) out.push({ file: f, agent: 'claude' })
  if (agents.has('codex')) out.push({ file: codexHooksFile(userHome, env), agent: 'codex' })
  return out
}

/** arquivos (reais, sem duplicar symlinks) que ainda não têm o hook do app */
export function checkTargets(targets: HookTarget[], commandFor: (a: AgentKind) => string): string[] {
  const seen = new Set<string>()
  const missing: string[] = []
  for (const t of targets) {
    let real = t.file
    try {
      real = fs.realpathSync(t.file)
    } catch {
      // ainda não existe
    }
    if (seen.has(real)) continue
    seen.add(real)
    const events = t.agent === 'codex' ? CODEX_HOOK_EVENTS : CLAUDE_HOOK_EVENTS
    let ok = false
    try {
      ok = hasHooks(JSON.parse(fs.readFileSync(real, 'utf8')), commandFor(t.agent), events)
    } catch {
      ok = false
    }
    if (!ok) missing.push(t.file)
  }
  return missing
}
