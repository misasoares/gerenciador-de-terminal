import { spawn } from 'node:child_process'
import { RpcClient } from '../shared/rpc-client'
import { APP_VERSION, BUILD_ID } from '../shared/build'
import { compatible, describeVersion, type HelloInfo, type LinkMode } from '../shared/version-rule'
import { PROTOCOL_VERSION, type BridgeEvent, type ClientRequest } from '../shared/protocol'

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

export async function ensureDaemon(socketPath: string, spawnDaemon: () => void, timeoutMs = 5000): Promise<RpcClient> {
  try {
    return await RpcClient.connect(socketPath)
  } catch {
    // não está rodando
  }
  spawnDaemon()
  const deadline = Date.now() + timeoutMs
  let lastErr: unknown = null
  while (Date.now() < deadline) {
    await sleep(100)
    try {
      return await RpcClient.connect(socketPath)
    } catch (e) {
      lastErr = e
    }
  }
  throw new Error(`não consegui iniciar o daemon: ${String(lastErr)}`)
}

export function spawnDetached(daemonScript: string, env: NodeJS.ProcessEnv): void {
  // o próprio binário do Electron roda como Node; o daemon não depende de Node instalado
  const child = spawn(process.execPath, [daemonScript], {
    detached: true,
    stdio: 'ignore',
    env: { ...env, ELECTRON_RUN_AS_NODE: '1' },
  })
  child.unref()
}

export class DaemonLink {
  private client: RpcClient | null = null
  private quitting = false
  private reconnecting = false
  /** quem chamou reconnect() espera o resultado da próxima tentativa de conexão */
  private attemptWaiters: { resolve: () => void; reject: (e: Error) => void }[] = []
  /** o hello mais recente bateu com a regra de versão? null antes do primeiro */
  versionOk: boolean | null = null
  /** o hello mais recente (versão do daemon) */
  hello: HelloInfo | null = null

  /** workspaceId: espaço da janela dona desta conexão (ausente = conexão de serviço / 'principal') */
  constructor(
    private o: {
      socketPath: string
      daemonScript: string
      workspaceId?: string
      /** conexão de serviço: leva os recados entre conexões */
      relay?: boolean
      onEvent(e: BridgeEvent): void
      spawnDaemon?: () => void
      /** tempo limite do hello (padrão: o de um pedido comum); os testes encurtam */
      helloTimeoutMs?: number
      /** como obter um cliente conectado; ausente = local (sobe o daemon se preciso, como sempre) */
      connect?: () => Promise<RpcClient>
      /** regra de versão do hello; padrão 'local' */
      mode?: LinkMode
      /** espera antes da tentativa n do laço de reconexão; padrão 1 s fixo (local) */
      retryDelay?: (attempt: number) => number
      /** cada tentativa de conexão que falha (a remota refaz a preparação na próxima) */
      onAttemptFailed?: () => void
    },
  ) {}

  async start(): Promise<void> {
    await this.connectOnce(false)
  }

  get connected(): boolean {
    return this.client !== null
  }

  /** timeoutMs: padrão pelo tipo do pedido (timeoutFor); 0 = sem limite */
  request<T = unknown>(req: ClientRequest, timeoutMs?: number): Promise<T> {
    if (!this.client) return Promise.reject(new Error('sem conexão com o daemon'))
    return this.client.request<T>(req, timeoutMs)
  }

  send(req: ClientRequest): void {
    this.client?.send(req)
  }

  /**
   * Derruba a conexão atual e conecta de novo ("Tentar de novo" da tela de conexão). Resolve quando o
   * hello novo respondeu e rejeita se a próxima tentativa falhar; o laço de reconexão continua tentando.
   * Recarregar a janela não basta: o socket com o daemon vive aqui, no processo principal.
   */
  reconnect(): Promise<void> {
    if (this.quitting) return Promise.reject(new Error('conexão fechada'))
    const done = new Promise<void>((resolve, reject) => this.attemptWaiters.push({ resolve, reject }))
    if (this.client) this.client.destroy() // o onClose avisa 'disconnected' e entra no laço de reconexão
    else void this.reconnectLoop()
    return done
  }

  /** a janela fechou: solta a conexão sem reconectar (o daemon segue vivo) */
  close(): void {
    this.quitting = true
    this.settleAttempt(new Error('conexão fechada'))
    this.client?.close()
    this.client = null
  }

  /** restart=false: o app vai sair e não deve reconectar */
  async shutdownDaemon(restart: boolean): Promise<void> {
    if (!restart) this.quitting = true
    await this.request({ t: 'daemon.shutdown' }, 5000).catch(() => {})
  }

  private async connectOnce(isReconnect: boolean): Promise<void> {
    try {
      await this.tryConnect(isReconnect)
    } catch (e) {
      this.o.onAttemptFailed?.()
      throw e
    }
  }

  private async tryConnect(isReconnect: boolean): Promise<void> {
    const client = this.o.connect
      ? await this.o.connect()
      : await ensureDaemon(this.o.socketPath, this.o.spawnDaemon ?? (() => spawnDetached(this.o.daemonScript, process.env)))
    let hello: HelloInfo
    try {
      hello = await client.request<HelloInfo>(
        { t: 'hello', role: 'app', version: PROTOCOL_VERSION, ...(this.o.workspaceId ? { workspaceId: this.o.workspaceId } : {}), ...(this.o.relay ? { relay: true } : {}) },
        this.o.helloTimeoutMs,
      )
    } catch (e) {
      client.destroy() // daemon que não respondeu o hello pode não ler mais nada: não espera o fim educado
      throw e
    }
    // só vira o cliente ativo depois do hello; um cliente antigo que feche não derruba o novo
    this.client = client
    client.onMessage((m) => {
      if (this.client === client) this.o.onEvent(m)
    })
    client.onClose(() => {
      if (this.client !== client) return
      this.client = null
      if (this.quitting) return
      this.o.onEvent({ t: 'disconnected' })
      void this.reconnectLoop()
    })
    const mine = { protocolVersion: PROTOCOL_VERSION, buildId: BUILD_ID, appVersion: APP_VERSION }
    this.hello = hello
    this.versionOk = compatible(hello, mine, this.o.mode ?? 'local')
    // reconnected primeiro: a janela limpa o aviso de versão antigo e recebe o novo, se ainda valer
    if (isReconnect) this.o.onEvent({ t: 'reconnected' })
    if (!this.versionOk) {
      this.o.onEvent({ t: 'version-mismatch', daemon: describeVersion(hello), app: describeVersion(mine) })
    }
  }

  private settleAttempt(err: Error | null): void {
    const waiters = this.attemptWaiters
    this.attemptWaiters = []
    for (const w of waiters) {
      if (err) w.reject(err)
      else w.resolve()
    }
  }

  private async reconnectLoop(): Promise<void> {
    if (this.reconnecting) return
    this.reconnecting = true
    try {
      let attempt = 0
      while (!this.quitting) {
        try {
          await this.connectOnce(true)
          this.settleAttempt(null)
          return
        } catch (e) {
          this.settleAttempt(e instanceof Error ? e : new Error(String(e)))
          await sleep(this.o.retryDelay ? this.o.retryDelay(attempt++) : 1000)
        }
      }
    } finally {
      this.reconnecting = false
    }
  }
}
