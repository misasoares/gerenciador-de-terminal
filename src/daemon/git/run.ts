import { execFile } from 'node:child_process'

export interface GitResult {
  ok: boolean
  /** código de saída; null se o processo não terminou normalmente (timeout, sinal) */
  code: number | null
  stdout: string
  stderr: string
}

const GIT_ENV = {
  GIT_TERMINAL_PROMPT: '0',
  // status em segundo plano não pode segurar o index.lock enquanto o Claude usa git
  GIT_OPTIONAL_LOCKS: '0',
  LC_ALL: 'C',
}

export function git(cwd: string, args: string[], timeoutMs = 5000, extraEnv: Record<string, string> = {}): Promise<GitResult> {
  return new Promise((resolve) => {
    execFile(
      'git',
      args,
      { cwd, timeout: timeoutMs, maxBuffer: 16 * 1024 * 1024, env: { ...process.env, ...GIT_ENV, ...extraEnv } },
      (err, stdout, stderr) => {
        const errText = String(stderr) || (err ? err.message : '')
        const code = !err ? 0 : typeof (err as { code?: unknown }).code === 'number' ? ((err as { code: number }).code) : null
        resolve({ ok: !err, code, stdout: String(stdout), stderr: errText })
      },
    )
  })
}

/** fila com no máximo n tarefas rodando ao mesmo tempo, na ordem de chegada */
export function createLimiter(n: number): <T>(task: () => Promise<T>) => Promise<T> {
  let running = 0
  const waiting: (() => void)[] = []
  return async (task) => {
    // a vaga passa direto de quem termina para o próximo da fila: ninguém que chega depois fura
    if (running >= n) await new Promise<void>((r) => waiting.push(r))
    else running++
    try {
      return await task()
    } finally {
      const next = waiting.shift()
      if (next) next()
      else running--
    }
  }
}

// git de segundo plano (status, worktree list, fetch): com dezenas de worktrees não sai uma rajada de processos de uma vez
const background = createLimiter(4)

export function gitBackground(cwd: string, args: string[], timeoutMs = 5000): Promise<GitResult> {
  return background(() => git(cwd, args, timeoutMs))
}
