import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import { sshDest, type Conn } from './config'
import { parsePrepareReply, PREPARE_SCRIPT, prepareCommand } from './prepare'
import { UPLOAD_MAX_BYTES, uploadCommand, uploadName } from './upload'
import { limiter, parseRead, READ_CONCURRENCY, readCommand } from './read-file'
import { classifySshError, controlArgs, forwardArgs, masterArgs, runArgs, systemSshBytes, type SshBytes, type SshRunner } from './ssh'
import type { ConnErrorKind, ConnState } from '../../shared/remote'

export type { ConnErrorKind, ConnState }

/** espera antes da tentativa n (0 = a primeira depois da falha): 1 s, 2 s, 4 s, 8 s e depois 15 s */
export function backoffMs(attempt: number): number {
  return Math.min(15_000, 1000 * 2 ** attempt)
}

const NO_RETRY = new Set<ConnErrorKind>(['auth', 'hostkey-changed', 'arch', 'libs', 'disk', 'checksum'])

/** a preparação pode baixar e extrair o app (~130 MB) */
const PREPARE_TIMEOUT_MS = 10 * 60_000

/** 50 MB numa conexão lenta */
const UPLOAD_TIMEOUT_MS = 5 * 60_000

/** um pedaço de arquivo (2 MB) numa conexão lenta */
const READ_TIMEOUT_MS = 60_000

export class RemoteError extends Error {
  constructor(
    readonly kind: ConnErrorKind,
    readonly detail: string,
  ) {
    super(`${kind}: ${detail}`)
  }
}

export interface RemoteConnectionOptions {
  conn: Conn
  dev: string
  version: string
  runtime: string | null
  paths: { sock: string; ctl: string; log: string }
  ssh: SshRunner
  sshBytes?: SshBytes
}

/** mestre SSH + daemon do dev na máquina + socket repassado para um socket local */
export class RemoteConnection {
  readonly id: string
  state: ConnState = { s: 'idle' }
  private listeners = new Set<(s: ConnState) => void>()
  private inflight: Promise<string> | null = null
  private attempt = 0
  /** a última tentativa de falar com o daemon falhou: a próxima roda a preparação mesmo com o mestre vivo */
  private stale = false
  private readSlot = limiter(READ_CONCURRENCY)

  constructor(private o: RemoteConnectionOptions) {
    this.id = o.conn.id
  }

  onState(cb: (s: ConnState) => void): () => void {
    this.listeners.add(cb)
    return () => this.listeners.delete(cb)
  }

  /** garante mestre + daemon + repasse e devolve o socket local; chamadas simultâneas dividem a mesma sequência */
  ensure(): Promise<string> {
    if (!this.inflight) this.inflight = this.run().finally(() => (this.inflight = null))
    return this.inflight
  }

  /** o daemon não respondeu pelo socket repassado (morreu ou reiniciou): refaz a preparação na próxima vez */
  invalidate(): void {
    this.stale = true
  }

  /** o mestre responde? */
  async alive(): Promise<boolean> {
    const r = await this.o.ssh.exec(controlArgs(this.target, this.o.paths.ctl, 'check'), { timeoutMs: 5000 })
    return r.code === 0
  }

  async disconnect(): Promise<void> {
    await this.o.ssh.exec(controlArgs(this.target, this.o.paths.ctl, 'exit'), { timeoutMs: 5000 })
    fs.rmSync(this.o.paths.sock, { force: true })
    this.attempt = 0
    this.set({ s: 'idle' })
  }

  /** saída do app: encerra o mestre sem esperar o laço de eventos (as sessões seguem no daemon de lá) */
  closeMasterSync(): void {
    try {
      execFileSync('ssh', controlArgs(this.target, this.o.paths.ctl, 'exit'), { timeout: 3000, stdio: 'ignore' })
    } catch {
      // já tinha caído
    }
    fs.rmSync(this.o.paths.sock, { force: true })
  }

  /** envia bytes para a pasta de envios do dev na máquina, pelo mestre; devolve o caminho absoluto de lá */
  async upload(bytes: Buffer, originalName: string, now = new Date()): Promise<string> {
    if (bytes.length > UPLOAD_MAX_BYTES) throw new Error(`${originalName}: arquivo maior que 50 MB`)
    await this.ensure()
    const cmd = uploadCommand(this.o.dev, uploadName(originalName, now))
    const r = await this.o.ssh.exec(runArgs(this.target, this.o.paths.ctl, cmd), { stdin: bytes, timeoutMs: UPLOAD_TIMEOUT_MS })
    const dest = lastLine(r.stdout)
    if (r.code !== 0 || !dest.startsWith('/')) throw new Error(`não consegui enviar ${originalName}: ${lastLine(r.stderr) || 'a máquina não respondeu'}`)
    return dest
  }

  /** pedaço de um arquivo da máquina, pelo mestre, com o tamanho total; null se o arquivo não existe */
  readFile(p: string, start: number, count: number): Promise<{ size: number; bytes: Buffer } | null> {
    return this.readSlot(async () => {
      const run = this.o.sshBytes ?? systemSshBytes
      const r = await run(runArgs(this.target, this.o.paths.ctl, readCommand(p, start, count)), { timeoutMs: READ_TIMEOUT_MS })
      if (r.code !== 0) throw new Error(lastLine(r.stderr) || 'a máquina não respondeu')
      return parseRead(r.stdout)
    })
  }

  private get target() {
    return sshDest(this.o.conn)
  }

  private set(s: ConnState): void {
    this.state = s
    for (const l of this.listeners) l(s)
  }

  private fail(kind: ConnErrorKind, detail: string): never {
    const retryInMs = NO_RETRY.has(kind) ? null : backoffMs(this.attempt++)
    this.set({ s: 'error', kind, detail, retryInMs })
    throw new RemoteError(kind, detail)
  }

  private async run(): Promise<string> {
    const { paths, ssh } = this.o
    const t = this.target
    const masterAlive = await this.alive()
    const forwarded = masterAlive && fs.existsSync(paths.sock)
    if (forwarded && !this.stale) {
      if (this.state.s !== 'connected') this.set({ s: 'connected', socket: paths.sock })
      return paths.sock
    }

    if (!masterAlive) {
      this.set({ s: 'connecting' })
      // mestre morto: o socket de controle velho impediria o novo
      fs.rmSync(paths.ctl, { force: true })
      fs.rmSync(paths.log, { force: true })
      const m = await ssh.exec(masterArgs(t, paths.ctl, paths.log), { timeoutMs: 30_000 })
      if (m.code !== 0) {
        const err = `${readOr(paths.log)}\n${m.stderr}`.trim()
        this.fail(classifySshError(err), lastLine(err))
      }
    }

    this.set({ s: 'preparing' })
    const p = await ssh.exec(runArgs(t, paths.ctl, prepareCommand({ version: this.o.version, dev: this.o.dev, runtime: this.o.runtime })), {
      stdin: PREPARE_SCRIPT,
      timeoutMs: PREPARE_TIMEOUT_MS,
    })
    const reply = parsePrepareReply(p.stdout)
    if (!reply.ok) {
      // sem resposta do script: o problema foi o ssh (a conexão caiu no meio)
      const sshKind = p.code !== 0 && reply.reason === 'other' ? classifySshError(p.stderr) : 'other'
      if (sshKind !== 'other') this.fail(sshKind, lastLine(p.stderr))
      this.fail(reply.reason, reply.detail || lastLine(p.stderr))
    }

    // repasse vivo (só o daemon tinha caído): o socket local segue valendo, o daemon novo usa o mesmo caminho
    if (!forwarded) {
      this.set({ s: 'forwarding' })
      fs.rmSync(paths.sock, { force: true })
      const f = await ssh.exec(forwardArgs(t, paths.ctl, paths.sock, reply.socket, 'forward'), { timeoutMs: 10_000 })
      if (f.code !== 0) this.fail(classifySshError(f.stderr), lastLine(f.stderr))
    }

    this.stale = false
    this.attempt = 0
    this.set({ s: 'connected', socket: paths.sock })
    return paths.sock
  }
}

function readOr(file: string): string {
  try {
    return fs.readFileSync(file, 'utf8')
  } catch {
    return ''
  }
}

const lastLine = (s: string): string => s.trim().split('\n').filter(Boolean).at(-1) ?? ''
