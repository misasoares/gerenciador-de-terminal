import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'

/**
 * Windows não tem ps/lsof. Um PowerShell fica aberto em segundo plano e responde consultas CIM:
 * abrir um PowerShell por consulta custaria ~250 ms de CPU a cada 2 s (o poller dos painéis).
 * As consultas são serializadas; a que passa de 10 s derruba o processo e a próxima sobe outro.
 */
class PsWorker {
  private child: ChildProcessWithoutNullStreams | null = null
  private buf = ''
  private seq = 0
  private queue: Promise<unknown> = Promise.resolve()
  private waiter: { marker: string; resolve: (s: string) => void } | null = null

  private start(): ChildProcessWithoutNullStreams {
    if (this.child) return this.child
    const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-NoLogo', '-ExecutionPolicy', 'Bypass', '-Command', '-'], { windowsHide: true })
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (d: string) => {
      this.buf += d
      const w = this.waiter
      if (!w) return
      const at = this.buf.indexOf(w.marker)
      if (at < 0) return
      const out = this.buf.slice(0, at)
      this.buf = this.buf.slice(at + w.marker.length)
      this.waiter = null
      w.resolve(out)
    })
    child.stderr.on('data', () => {})
    child.on('exit', () => {
      if (this.child === child) this.child = null
      this.waiter?.resolve('')
      this.waiter = null
    })
    child.on('error', () => {})
    // o daemon (e os testes) podem sair com o worker parado
    child.unref()
    ;(child.stdin as unknown as { unref?: () => void }).unref?.()
    ;(child.stdout as unknown as { unref?: () => void }).unref?.()
    ;(child.stderr as unknown as { unref?: () => void }).unref?.()
    child.stdin.write('[Console]::OutputEncoding = [Text.Encoding]::UTF8; $ProgressPreference = "SilentlyContinue"\n')
    this.child = child
    return child
  }

  /** roda um comando de uma linha e devolve o stdout dele ('' em falha) */
  query(command: string, timeoutMs = 10_000): Promise<string> {
    const run = (): Promise<string> =>
      new Promise<string>((resolve) => {
        let child: ChildProcessWithoutNullStreams
        try {
          child = this.start()
        } catch {
          resolve('')
          return
        }
        const marker = `<<gt-end-${++this.seq}>>`
        this.buf = ''
        const timer = setTimeout(() => {
          this.waiter = null
          child.kill()
          resolve('')
        }, timeoutMs)
        timer.unref?.()
        this.waiter = {
          marker,
          resolve: (s) => {
            clearTimeout(timer)
            resolve(s)
          },
        }
        child.stdin.write(`try { ${command} } catch { }; '${marker}'\n`)
      })
    const p = this.queue.then(run, run)
    this.queue = p.catch(() => {})
    return p
  }
}

const worker = new PsWorker()

/** pid, ppid, memória (bytes), tempo de CPU (s), segundos de vida e linha de comando */
export interface WinProc {
  pid: number
  ppid: number
  rss: number
  cpuSec: number
  ageSec: number
  args: string
}

const PROC_QUERY =
  "$now = Get-Date; Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,Name,CommandLine,WorkingSetSize,KernelModeTime,UserModeTime,CreationDate | ForEach-Object { $c = if ($_.CommandLine) { $_.CommandLine } else { $_.Name }; $age = if ($_.CreationDate) { [int]($now - $_.CreationDate).TotalSeconds } else { 0 }; \"$($_.ProcessId)`t$($_.ParentProcessId)`t$($_.WorkingSetSize)`t$([math]::Round(($_.KernelModeTime + $_.UserModeTime) / 1e7, 1))`t$age`t\" + ($c -replace \"[`r`n`t]\", ' ') }"

/**
 * Linha de comando do Windows no formato que os regex dos painéis esperam (pensados para o ps):
 * o executável vira só o nome sem .exe ("C:\x\claude.exe" --resume → claude --resume) e as barras
 * do resto viram "/" (node C:\…\@openai\codex\bin\codex.js → node C:/…/@openai/codex/bin/codex.js).
 */
export function normalizeWinArgs(cmd: string): string {
  const s = cmd.trim()
  let exe: string
  let rest: string
  if (s.startsWith('"')) {
    const end = s.indexOf('"', 1)
    exe = end < 0 ? s.slice(1) : s.slice(1, end)
    rest = end < 0 ? '' : s.slice(end + 1)
  } else {
    const m = /^(\S+)(.*)$/s.exec(s)
    exe = m?.[1] ?? s
    rest = m?.[2] ?? ''
  }
  const base = exe.slice(Math.max(exe.lastIndexOf('\\'), exe.lastIndexOf('/')) + 1).replace(/\.exe$/i, '')
  const tail = rest.trim().replace(/\\/g, '/')
  return tail ? `${base} ${tail}` : base
}

export function parseWinProcs(out: string): WinProc[] {
  const procs: WinProc[] = []
  for (const line of out.split(/\r?\n/)) {
    const f = line.split('\t')
    if (f.length < 6 || !/^\d+$/.test(f[0])) continue
    procs.push({
      pid: Number(f[0]),
      ppid: Number(f[1]),
      rss: Number(f[2]) || 0,
      cpuSec: Number(f[3].replace(',', '.')) || 0,
      ageSec: Number(f[4]) || 0,
      args: normalizeWinArgs(f.slice(5).join('\t')),
    })
  }
  return procs
}

export async function snapshotWinProcs(): Promise<WinProc[]> {
  return parseWinProcs(await worker.query(PROC_QUERY))
}

/** swap = arquivo de paginação (MB no CIM) */
export async function winPageFile(): Promise<{ used: number; total: number } | null> {
  const out = await worker.query('Get-CimInstance Win32_PageFileUsage | ForEach-Object { "$($_.CurrentUsage)`t$($_.AllocatedBaseSize)" }')
  let used = 0
  let total = 0
  let any = false
  for (const line of out.split(/\r?\n/)) {
    const m = /^(\d+)\t(\d+)$/.exec(line.trim())
    if (!m) continue
    any = true
    used += Number(m[1]) * 1024 * 1024
    total += Number(m[2]) * 1024 * 1024
  }
  return any ? { used, total } : null
}

/** segundos no formato do etime do ps: [[dd-]hh:]mm:ss */
export function etimeOf(sec: number): string {
  const s = Math.max(0, Math.floor(sec))
  const d = Math.floor(s / 86400)
  const h = Math.floor((s % 86400) / 3600)
  const m = Math.floor((s % 3600) / 60)
  const pad = (n: number) => String(n).padStart(2, '0')
  const tail = `${pad(m)}:${pad(s % 60)}`
  if (d) return `${d}-${pad(h)}:${tail}`
  return h ? `${pad(h)}:${tail}` : tail
}
