import { BUSY_TTL_MS, findSession, MAX_TEXT, sessionText, type DeliverResult, type RecadoRecord, type RecadoSession, type RecadoWire } from '../../shared/recados'
import type { Mailbox, TeamMessage } from '../team/mailbox'
import type { RecadoBook } from './book'
import { avisoText, recadoHeader } from './text'

/** quanto a entrega espera a digitação antes de responder "na fila" */
const TYPED_WAIT_MS = 3000
const TYPED_STEP_MS = 50

export interface RecadosDeps {
  mailbox: Mailbox
  book: RecadoBook
  /** sessões de agente abertas, de todos os espaços */
  sessions(): RecadoSession[]
  /** painel vivo, com ou sem agente na frente */
  session(paneId: string): RecadoSession | null
  /** tenta digitar já */
  deliverNow(): void
}

const isId = (v: unknown): v is string => typeof v === 'string' && /^r-[\w-]{1,40}$/.test(v)

function validWire(w: RecadoWire): boolean {
  return (
    isId(w?.id) &&
    isId(w.conversa) &&
    ['pedido', 'resposta', 'aviso'].includes(w.kind) &&
    (w.sessao === null || typeof w.sessao === 'string') &&
    typeof w.text === 'string' &&
    w.text.length > 0 &&
    w.text.length <= MAX_TEXT &&
    typeof w.from?.daemonId === 'string' &&
    typeof w.from.name === 'string' &&
    typeof w.from.sessao === 'string'
  )
}

/** recados entre conexões neste daemon */
export class Recados {
  constructor(private d: RecadosDeps) {}

  /** entrega vinda de outra conexão; nunca lança: para a ponte, erro é só queda de conexão */
  async deliver(w: RecadoWire): Promise<DeliverResult> {
    if (!validWire(w)) return { ok: false, motivo: 'recado inválido' }
    // a ponte repete a entrega quando a conexão cai antes da confirmação
    if (!this.d.book.get(w.id)) {
      const target = this.targetOf(w)
      if (!target.ok) return target
      this.receive(w, target.session)
    }
    return this.outcome(w.id)
  }

  sessions(): RecadoSession[] {
    return this.d.sessions()
  }

  list(): RecadoRecord[] {
    return this.d.book.all()
  }

  cancel(id: string): boolean {
    return this.d.mailbox.cancel(id, 'cancelado por você')
  }

  /** a fila digitou: o registro acompanha */
  delivered(m: TeamMessage): void {
    if (m.kind === 'externo') this.d.book.update(m.id, { state: 'entregue' })
  }

  /** a fila desistiu: a origem precisa saber (aviso perdido não gera outro aviso) */
  failed(m: TeamMessage): void {
    if (m.kind !== 'externo') return
    const r = this.d.book.get(m.id)
    if (r) this.d.book.update(m.id, { state: 'falhou', error: m.error, ...(r.kind === 'aviso' ? {} : { noticePending: true }) })
  }

  private targetOf(w: RecadoWire): { ok: true; session: RecadoSession } | { ok: false; motivo: string } {
    if (w.kind === 'pedido') return findSession(this.d.sessions(), w.sessao)
    const first = this.d.book.conversation(w.conversa)[0]
    if (!first || first.peer.daemonId !== w.from.daemonId) return { ok: false, motivo: 'conversa desconhecida' }
    const session = this.d.session(first.paneId)
    return session ? { ok: true, session } : { ok: false, motivo: `a sessão da conversa foi encerrada: ${first.sessao}` }
  }

  private receive(w: RecadoWire, to: RecadoSession): void {
    const aviso = w.kind === 'aviso'
    if (aviso && w.sobre) this.d.book.update(w.sobre, { state: 'falhou', error: w.text })
    const sessao = sessionText(to)
    // o registro vem antes: a fila pode digitar (ou falhar) assim que a mensagem entra
    this.d.book.add({ id: w.id, conversa: w.conversa, kind: w.kind, direction: 'recebido', paneId: to.paneId, sessao, peer: { ...w.from }, text: w.text, state: 'na-fila', error: null, createdAt: Date.now() })
    this.d.mailbox.enqueue({
      id: w.id,
      from: null,
      to: to.paneId,
      fromName: w.from.name,
      toName: sessao,
      fromAgent: null,
      kind: 'externo',
      team: null,
      body: w.text,
      text: aviso ? avisoText(`${w.from.name}, ${w.from.sessao}`, w.text) : recadoHeader(w),
      interrupt: false,
      expiresAt: Date.now() + BUSY_TTL_MS,
    })
    this.d.deliverNow()
  }

  /** espera um pouco pela digitação; sessão ocupada responde "na fila" */
  private async outcome(id: string): Promise<DeliverResult> {
    const end = Date.now() + TYPED_WAIT_MS
    for (;;) {
      const r = this.d.book.get(id)
      if (!r) return { ok: false, motivo: 'recado inválido' }
      if (r.state === 'falhou') return { ok: false, motivo: r.error ?? 'não entregue' }
      if (r.state === 'entregue') return { ok: true, state: 'entregue', sessao: r.sessao }
      if (Date.now() >= end) return { ok: true, state: 'na-fila', sessao: r.sessao }
      await new Promise((x) => setTimeout(x, TYPED_STEP_MS))
    }
  }
}
