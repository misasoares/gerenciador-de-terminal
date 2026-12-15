import { spawn } from 'node:child_process'

/**
 * Opções fixas de toda chamada: nunca pergunta nada no terminal (BatchMode), aceita a máquina na primeira vez e
 * recusa se a identidade mudar, derruba a conexão em ~10 s sem resposta, e apaga o socket local velho no repasse.
 */
export const SSH_OPTS: string[] = [
  '-o', 'BatchMode=yes',
  '-o', 'StrictHostKeyChecking=accept-new',
  '-o', 'ServerAliveInterval=5',
  '-o', 'ServerAliveCountMax=2',
  '-o', 'ConnectTimeout=10',
  '-o', 'StreamLocalBindUnlink=yes',
]

export interface SshTarget {
  dest: string
  port?: number
}

const portArgs = (t: SshTarget): string[] => (t.port ? ['-p', String(t.port)] : [])

/** sobe o mestre em segundo plano (-f) sem repasse; o erro vai para o log (-E), porque o -f prende a saída */
export function masterArgs(t: SshTarget, ctl: string, log: string): string[] {
  return ['-M', '-S', ctl, '-N', '-f', '-E', log, ...SSH_OPTS, ...portArgs(t), t.dest]
}

export function controlArgs(t: SshTarget, ctl: string, op: 'check' | 'exit'): string[] {
  return ['-S', ctl, '-O', op, t.dest]
}

/** repasse de socket Unix pelo mestre; o caminho remoto tem de ser absoluto (o ~ não expande no -L) */
export function forwardArgs(t: SshTarget, ctl: string, local: string, remote: string, op: 'forward' | 'cancel'): string[] {
  return ['-S', ctl, '-O', op, '-L', `${local}:${remote}`, t.dest]
}

/** comando na máquina pela conexão do mestre */
export function runArgs(t: SshTarget, ctl: string, command: string): string[] {
  return ['-S', ctl, ...SSH_OPTS, ...portArgs(t), t.dest, command]
}

export type SshErrorKind = 'auth' | 'unreachable' | 'hostkey-changed' | 'other'

export function classifySshError(stderr: string): SshErrorKind {
  if (/REMOTE HOST IDENTIFICATION HAS CHANGED|Host key verification failed/i.test(stderr)) return 'hostkey-changed'
  if (/Permission denied|Too many authentication failures/i.test(stderr)) return 'auth'
  if (/Could not resolve hostname|Connection refused|Connection timed out|Operation timed out|No route to host|Network is unreachable/i.test(stderr)) return 'unreachable'
  return 'other'
}

export interface SshResult {
  /** null = morto pelo tempo limite ou por sinal */
  code: number | null
  stdout: string
  stderr: string
}

export interface SshRunner {
  exec(args: string[], o?: { stdin?: string | Buffer; timeoutMs?: number }): Promise<SshResult>
}

/** como o exec, mas com a saída em bytes (conteúdo de arquivo) e só termina depois de ler tudo */
export type SshBytes = (args: string[], o: { timeoutMs: number }) => Promise<{ code: number | null; stdout: Buffer; stderr: string }>

export const systemSshBytes: SshBytes = (args, o) =>
  new Promise((resolve) => {
    const child = spawn('ssh', args, { stdio: ['ignore', 'pipe', 'pipe'] })
    const out: Buffer[] = []
    let stderr = ''
    const timer = setTimeout(() => child.kill('SIGKILL'), o.timeoutMs)
    child.stdout.on('data', (d: Buffer) => out.push(d))
    child.stderr.setEncoding('utf8').on('data', (d: string) => (stderr += d))
    child.on('error', (e) => (stderr += String(e)))
    child.on('close', (code) => {
      clearTimeout(timer)
      resolve({ code, stdout: Buffer.concat(out), stderr })
    })
  })

/** quanto esperar a saída terminar depois que o processo saiu (um filho do -f pode segurá-la aberta) */
const DRAIN_MS = 200

export const systemSsh: SshRunner = {
  exec(args, o = {}) {
    return new Promise((resolve) => {
      const child = spawn('ssh', args, { stdio: ['pipe', 'pipe', 'pipe'] })
      let stdout = ''
      let stderr = ''
      let code: number | null = null
      let exited = false
      let outEnded = false
      let settled = false
      const finish = () => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        resolve({ code, stdout, stderr })
      }
      child.stdout.setEncoding('utf8').on('data', (d: string) => (stdout += d))
      child.stderr.setEncoding('utf8').on('data', (d: string) => (stderr += d))
      child.stdout.on('end', () => {
        outEnded = true
        if (exited) finish()
      })
      child.on('error', (e) => {
        stderr += String(e)
        exited = true
        finish()
      })
      // 'exit', e não 'close': o mestre com -f deixa um filho segurando a saída
      child.on('exit', (c) => {
        code = c
        exited = true
        if (outEnded) finish()
        else setTimeout(finish, DRAIN_MS)
      })
      const timer = setTimeout(() => {
        child.kill('SIGKILL')
        code = null
        exited = true
        finish()
      }, o.timeoutMs ?? 30_000)
      child.stdin.on('error', () => {})
      child.stdin.end(o.stdin ?? '')
    })
  },
}
