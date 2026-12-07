import fs from 'node:fs'
import net from 'node:net'
import { LineDecoder } from '../shared/framing'
import { ipcPath, socketIsFile } from '../shared/ipc-path'
import type { ClientRequest, RequestEnvelope, ServerMessage } from '../shared/protocol'
import { Outbox, type OutboxOptions } from './outbox'

export interface Conn {
  role: 'app' | 'hook' | null
  /** espaço de trabalho da janela (padrão 'principal') */
  workspaceId: string
  /** paneId → seq do último attach desta conexão */
  subscriptions: Map<string, number>
  /** painel focado nesta janela (null = janela sem foco) */
  focusedPaneId: string | null
  /** janela em foco (null = ainda não informou; a conexão de serviço do app nunca informa) */
  windowFocused: boolean | null
  send(m: ServerMessage): void
  /** a janela refez o attach deste painel: volta a receber pane.data dele (ver Outbox) */
  unmute(paneId: string): void
  end(): void
  onClose(fn: () => void): void
}

export type Handler = (req: ClientRequest, conn: Conn) => unknown | Promise<unknown>

export interface RpcServer {
  conns: Set<Conn>
  close(): Promise<void>
}

export interface ServerOptions {
  /** estado novo da conexão, mandado quando a fila baixa depois de um `state` pulado */
  freshState?: (conn: Conn) => ServerMessage | null
  outbox?: Pick<OutboxOptions, 'highWater' | 'stallMs' | 'checkMs'>
}

export async function startServer(socketPath: string, handler: Handler, o?: ServerOptions): Promise<RpcServer> {
  if (socketIsFile()) {
    try {
      fs.unlinkSync(socketPath)
    } catch {
      // não existia
    }
  }
  const conns = new Set<Conn>()
  const sockets = new Set<net.Socket>()

  const server = net.createServer((sock) => {
    sockets.add(sock)
    sock.setEncoding('utf8')
    const dec = new LineDecoder()
    const closers: (() => void)[] = []
    const outbox = new Outbox(sock, { ...o?.outbox, freshState: () => o?.freshState?.(conn) ?? null })
    const conn: Conn = {
      role: null,
      workspaceId: 'principal',
      subscriptions: new Map(),
      focusedPaneId: null,
      windowFocused: null,
      send: (m) => outbox.send(m),
      unmute: (paneId) => outbox.unmute(paneId),
      end: () => sock.end(),
      onClose: (fn) => {
        closers.push(fn)
      },
    }
    conns.add(conn)

    const handle = async (env: RequestEnvelope): Promise<void> => {
      try {
        const result = await handler(env.req, conn)
        if (env.id) conn.send({ t: 'reply', id: env.id, ok: true, result: result ?? null })
      } catch (e) {
        if (env.id) conn.send({ t: 'reply', id: env.id, ok: false, error: e instanceof Error ? e.message : String(e) })
      }
    }

    sock.on('data', (chunk: string) => {
      for (const env of dec.push(chunk) as RequestEnvelope[]) void handle(env)
    })
    sock.on('error', () => {})
    sock.on('close', () => {
      conns.delete(conn)
      sockets.delete(sock)
      outbox.dispose()
      for (const fn of closers) fn()
    })
  })

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(ipcPath(socketPath), () => resolve())
  })
  // named pipe (Windows) não é arquivo: o acesso já é do usuário que o criou
  if (socketIsFile()) fs.chmodSync(socketPath, 0o600)

  return {
    conns,
    close: () =>
      new Promise<void>((resolve) => {
        for (const s of sockets) s.destroy()
        server.close(() => resolve())
      }),
  }
}
