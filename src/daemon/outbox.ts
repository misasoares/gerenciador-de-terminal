import { encode } from '../shared/framing'
import type { ServerMessage } from '../shared/protocol'

/** bytes descartáveis (pane.data, state, machine) escritos e ainda não entregues ao kernel */
export const OUTBOX_HIGH_WATER = 1024 * 1024
/** escrita sem progresso por esse tempo derruba o socket (a janela reconecta) */
export const OUTBOX_STALL_MS = 30_000
export const OUTBOX_CHECK_MS = 5_000

export interface OutboxSocket {
  write(data: string, cb?: (err?: Error | null) => void): boolean
  readonly writableLength: number
  readonly bytesWritten: number
  readonly destroyed: boolean
  destroy(): void
}

export interface OutboxOptions {
  highWater?: number
  stallMs?: number
  checkMs?: number
  /** estado novo para mandar quando a fila baixar depois de um `state` pulado; null = nada */
  freshState?: () => ServerMessage | null
}

const DISPOSABLE = new Set<ServerMessage['t']>(['pane.data', 'state', 'machine'])

/**
 * Fila de saída de uma conexão do daemon. Quando a janela não acompanha, pula dados de terminal
 * (o painel fica "calado" até a janela refazer o attach), troca `state` atrasados por um novo e
 * derruba o socket se a escrita parar de vez. Respostas e avisos sempre passam.
 */
export class Outbox {
  private readonly highWater: number
  private readonly stallMs: number
  private pending = 0
  private readonly muted = new Set<string>()
  /** calados que ainda não receberam o pane.resync */
  private readonly toResync = new Set<string>()
  private stateLate = false
  private timer: ReturnType<typeof setInterval> | null
  private lastDelivered = 0
  private lastProgressAt = Date.now()

  constructor(
    private readonly sock: OutboxSocket,
    private readonly o: OutboxOptions = {},
  ) {
    this.highWater = o.highWater ?? OUTBOX_HIGH_WATER
    this.stallMs = o.stallMs ?? OUTBOX_STALL_MS
    this.timer = setInterval(() => this.checkStall(), o.checkMs ?? OUTBOX_CHECK_MS)
    this.timer.unref?.()
  }

  send(m: ServerMessage): void {
    if (this.sock.destroyed) return
    if (!DISPOSABLE.has(m.t)) {
      this.sock.write(encode(m))
      return
    }
    if (m.t === 'pane.data' && this.muted.has(m.paneId)) return
    if (this.pending > this.highWater) {
      if (m.t === 'pane.data') {
        this.muted.add(m.paneId)
        this.toResync.add(m.paneId)
      } else if (m.t === 'state') {
        this.stateLate = true
      }
      return
    }
    this.writeDisposable(m)
  }

  /** a janela refez o attach deste painel: volta a mandar pane.data dele */
  unmute(paneId: string): void {
    this.muted.delete(paneId)
    this.toResync.delete(paneId)
  }

  mutedPanes(): string[] {
    return [...this.muted]
  }

  dispose(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }

  private writeDisposable(m: ServerMessage): void {
    const line = encode(m)
    const bytes = Buffer.byteLength(line)
    this.pending += bytes
    this.sock.write(line, () => {
      this.pending -= bytes
      this.drained()
    })
  }

  private drained(): void {
    if (this.pending > this.highWater / 4 || this.sock.destroyed) return
    for (const paneId of this.toResync) this.sock.write(encode({ t: 'pane.resync', paneId }))
    this.toResync.clear()
    if (this.stateLate) {
      this.stateLate = false
      const fresh = this.o.freshState?.()
      if (fresh) this.writeDisposable(fresh)
    }
  }

  private checkStall(): void {
    if (this.sock.destroyed) return this.dispose()
    const delivered = this.sock.bytesWritten - this.sock.writableLength
    const now = Date.now()
    if (this.sock.writableLength === 0 || delivered !== this.lastDelivered) {
      this.lastDelivered = delivered
      this.lastProgressAt = now
      return
    }
    if (now - this.lastProgressAt >= this.stallMs) {
      this.dispose()
      this.sock.destroy()
    }
  }
}
