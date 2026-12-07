import net from 'node:net'
import type { ClientRequest } from '../../src/shared/protocol'
import { waitFor } from './wait'

/**
 * Cliente cru do protocolo (uma linha JSON por mensagem) que pode parar de ler, coisa que o
 * RpcClient não faz: serve para simular uma janela que não acompanha o daemon.
 */
export async function connectRaw(socketPath: string): Promise<{
  send(req: ClientRequest, id?: number): void
  pause(): void
  resume(): void
  bytes(): number
  lines(): unknown[]
  waitLine<T>(pred: (m: unknown) => T | null | undefined | false, ms?: number): Promise<T>
  close(): void
}> {
  const sock = net.createConnection(socketPath)
  await new Promise<void>((resolve, reject) => {
    sock.once('connect', resolve)
    sock.once('error', reject)
  })
  sock.on('error', () => {})
  let buf = ''
  let bytes = 0
  const lines: unknown[] = []
  sock.on('data', (chunk: Buffer) => {
    bytes += chunk.length
    buf += chunk.toString('utf8')
    let i: number
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i)
      buf = buf.slice(i + 1)
      if (!line.trim()) continue
      try {
        lines.push(JSON.parse(line))
      } catch {
        // linha cortada: ignora
      }
    }
  })
  return {
    send: (req, id = 0) => void sock.write(JSON.stringify({ id, req }) + '\n'),
    pause: () => void sock.pause(),
    resume: () => void sock.resume(),
    bytes: () => bytes,
    lines: () => lines,
    waitLine: <T>(pred: (m: unknown) => T | null | undefined | false, ms = 8000) =>
      waitFor(() => {
        for (const m of lines) {
          const v = pred(m)
          if (v) return v
        }
        return null
      }, ms),
    close: () => void sock.destroy(),
  }
}
