import { randomUUID } from 'node:crypto'
import type { RelayOp, RelayReply } from '../../shared/recados'
import type { Conn } from '../server'

type RelayConn = Pick<Conn, 'send' | 'onClose'>

/** pedidos deste daemon ao app, que leva os recados às outras conexões */
export class Relay {
  /** do mais antigo ao mais novo */
  private conns: RelayConn[] = []
  private waiting = new Map<string, { conn: RelayConn; done(r: RelayReply): void }>()

  constructor(private o: { timeoutMs: number }) {}

  /** conexão de serviço de um app (hello com relay: true) */
  attach(conn: RelayConn): void {
    this.conns.push(conn)
    conn.onClose(() => {
      this.conns = this.conns.filter((c) => c !== conn)
      for (const w of [...this.waiting.values()]) if (w.conn === conn) w.done(uncertain('o app fechou no meio da entrega'))
    })
  }

  get attached(): boolean {
    return this.conns.length > 0
  }

  /** do app mais novo ao mais antigo: só "sem-destino" passa ao próximo (nos outros casos o recado pode ter chegado) */
  async ask(req: RelayOp): Promise<RelayReply> {
    let first: RelayReply | null = null
    for (const conn of [...this.conns].reverse()) {
      const r = await this.askOne(conn, req)
      if (r.ok || r.code !== 'sem-destino') return r
      first ??= r
    }
    return first ?? { ok: false, code: 'sem-destino', motivo: 'o Gerenciador de Terminal não está aberto' }
  }

  settle(id: string, reply: RelayReply): void {
    this.waiting.get(id)?.done(reply)
  }

  private askOne(conn: RelayConn, req: RelayOp): Promise<RelayReply> {
    return new Promise((resolve) => {
      const id = randomUUID()
      const timer = setTimeout(() => done(uncertain('o app não respondeu a tempo')), this.o.timeoutMs)
      const done = (r: RelayReply): void => {
        clearTimeout(timer)
        this.waiting.delete(id)
        resolve(r)
      }
      this.waiting.set(id, { conn, done })
      conn.send({ t: 'relay.request', id, req })
    })
  }
}

const uncertain = (motivo: string): RelayReply => ({ ok: false, code: 'incerto', motivo })
