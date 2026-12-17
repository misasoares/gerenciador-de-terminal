import { randomUUID } from 'node:crypto'
import type { AgentKind } from '../../shared/types'

/** usuario: escrita por você no grupo da equipe; externo: recado de outra conexão */
export type MessageKind = 'equipe' | 'gerenciador' | 'usuario' | 'externo'

export interface TeamMessage {
  id: string
  /** paneId do remetente; null = o app */
  from: string | null
  /** paneId do destinatário */
  to: string
  fromName: string
  toName: string
  fromAgent: AgentKind | null
  kind: MessageKind
  /** paneId do líder da equipe; null = mensagem antiga, de antes do grupo */
  team: string | null
  /** texto do remetente, sem cabeçalho (é o que o grupo mostra) */
  body: string
  /** texto já com cabeçalho, pronto para digitar */
  text: string
  interrupt: boolean
  createdAt: number
  state: 'na-fila' | 'entregue' | 'falhou'
  deliveredAt: number | null
  error: string | null
  /** só externo: passou desta hora na fila, falha em vez de ser digitada; ausente = não vence */
  expiresAt?: number
}

/** entregues/falhas mais antigas saem; na fila nunca saem */
export const MAILBOX_KEEP = 500

type NewMessage = Omit<TeamMessage, 'id' | 'createdAt' | 'state' | 'deliveredAt' | 'error'> & { id?: string }

export const EXPIRED_REASON = 'a sessão ficou ocupada por mais de 10 minutos'

export class Mailbox {
  private items: TeamMessage[]
  /** sendo digitadas agora: não vencem nem são canceladas */
  private held = new Set<string>()
  onDelivered: ((m: TeamMessage) => void) | null = null
  /** toda passagem para 'falhou' */
  onFail: ((m: TeamMessage) => void) | null = null

  constructor(items: TeamMessage[], private onChange: () => void, private now: () => number = Date.now) {
    this.items = items
  }

  enqueue(m: NewMessage): TeamMessage {
    const msg: TeamMessage = { ...m, id: m.id ?? randomUUID(), createdAt: this.now(), state: 'na-fila', deliveredAt: null, error: null }
    this.items.push(msg)
    this.trim()
    this.onChange()
    return msg
  }

  /** próxima da fila do destinatário: interrupções primeiro, depois por createdAt */
  next(to: string): TeamMessage | null {
    const now = this.now()
    // vencida não sai nem antes do próximo expire(): o computador pode ter dormido com ela na fila
    const q = this.queued(to).filter((m) => m.expiresAt === undefined || now < m.expiresAt)
    return q.find((m) => m.interrupt) ?? q[0] ?? null
  }

  queued(to: string): TeamMessage[] {
    return this.items.filter((m) => m.to === to && m.state === 'na-fila').sort((a, b) => a.createdAt - b.createdAt)
  }

  markDelivered(id: string): void {
    const m = this.items.find((x) => x.id === id)
    if (!m) return
    m.state = 'entregue'
    m.deliveredAt = this.now()
    this.trim()
    this.onChange()
    this.onDelivered?.(m)
  }

  hold(id: string): void {
    this.held.add(id)
  }

  release(id: string): void {
    this.held.delete(id)
  }

  failAll(to: string, reason: string): void {
    this.fail(this.items.filter((m) => m.to === to && m.state === 'na-fila'), reason)
  }

  /** false = já entregue, já falhou, sendo digitada ou desconhecida */
  cancel(id: string, reason: string): boolean {
    const m = this.items.find((x) => x.id === id && x.state === 'na-fila' && !this.held.has(id))
    if (!m) return false
    this.fail([m], reason)
    return true
  }

  /** falha as que passaram da validade */
  expire(): void {
    const now = this.now()
    this.fail(this.items.filter((m) => m.state === 'na-fila' && m.expiresAt !== undefined && now >= m.expiresAt && !this.held.has(m.id)), EXPIRED_REASON)
  }

  private fail(list: TeamMessage[], reason: string): void {
    if (list.length === 0) return
    for (const m of list) {
      m.state = 'falhou'
      m.error = reason
    }
    this.trim()
    this.onChange()
    for (const m of list) this.onFail?.(m)
  }

  /** para persistir */
  all(): TeamMessage[] {
    return this.items
  }

  private trim(): void {
    const done = this.items.filter((m) => m.state !== 'na-fila')
    if (done.length <= MAILBOX_KEEP) return
    const drop = new Set(done.slice(0, done.length - MAILBOX_KEEP))
    this.items = this.items.filter((m) => !drop.has(m))
  }
}
