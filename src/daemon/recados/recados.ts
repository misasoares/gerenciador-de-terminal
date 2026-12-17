import { randomUUID } from 'node:crypto'
import { BUSY_TTL_MS, findSession, MAX_PER_CONVERSATION, MAX_TEXT, sessionText, type Contato, type DeliverResult, type RecadoRecord, type RecadoSession, type RecadoWire, type RelayOp } from '../../shared/recados'
import type { Mailbox, TeamMessage } from '../team/mailbox'
import type { RecadoBook } from './book'
import type { Relay } from './relay'
import { avisoText, recadoHeader } from './text'

/** quanto a entrega espera a digitação antes de responder "na fila" */
const TYPED_WAIT_MS = 3000
const TYPED_STEP_MS = 50

export interface RecadosDeps {
  mailbox: Mailbox
  book: RecadoBook
  relay: Relay
  /** sessões de agente abertas (hibernadas também: acordam para receber), de todos os espaços */
  sessions(): RecadoSession[]
  /** painel vivo, com ou sem agente na frente */
  session(paneId: string): RecadoSession | null
  /** tenta digitar já */
  deliverNow(): void
}

const str = (v: unknown): string => (typeof v === 'string' || typeof v === 'number' ? String(v).trim() : '')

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
  /** avisos a caminho da origem */
  private noticing = new Set<string>()

  constructor(private d: RecadosDeps) {}

  /** mandar_recado: pedido a outra conexão, ou resposta numa conversa desta sessão */
  async send(caller: RecadoSession, args: Record<string, unknown>): Promise<{ id: string; estado: 'entregue' | 'na-fila'; para: string; aviso?: string }> {
    const text = str(args.texto)
    if (!text) throw new Error('texto vazio')
    if (text.length > MAX_TEXT) throw new Error(`texto com mais de ${MAX_TEXT} caracteres`)
    const id = `r-${randomUUID().slice(0, 8)}`
    const fromSessao = sessionText(caller)
    const conversa = str(args.em_resposta_a)
    let req: RelayOp
    let peer: RecadoRecord['peer']
    if (conversa) {
      peer = this.replyPeer(conversa, caller.paneId)
      req = { op: 'devolver', daemonId: peer.daemonId, fromSessao, wire: { id, conversa, kind: 'resposta', sessao: null, text } }
    } else {
      const usuario = str(args.usuario)
      if (!usuario) throw new Error('diga o usuário de destino')
      const sessao = str(args.sessao) || null
      peer = { daemonId: '', name: usuario, sessao: sessao ?? '' }
      req = { op: 'pedido', usuario, sessao, fromSessao, wire: { id, conversa: id, kind: 'pedido', sessao, text } }
    }
    // registrado antes de sair: a resposta pode chegar antes da confirmação
    this.d.book.add({ id, conversa: req.wire.conversa, kind: req.wire.kind, direction: 'enviado', paneId: caller.paneId, sessao: fromSessao, peer, text, state: 'incerto', error: null, createdAt: Date.now() })
    const r = await this.d.relay.ask(req)
    if (!r.ok) {
      if (r.code === 'incerto') throw new Error(`não sei se o recado chegou a ${peer.name}; confira na sessão antes de pedir de novo`)
      this.d.book.update(id, { state: 'falhou', error: r.motivo })
      throw new Error(r.motivo)
    }
    if (!('peer' in r)) throw new Error('resposta inesperada do app')
    const to = { ...r.peer, sessao: r.sessao }
    // um aviso de falha pode ter chegado antes
    this.d.book.update(id, { peer: to, ...(this.d.book.get(id)?.state === 'incerto' ? { state: r.state } : {}) })
    const busy = r.state === 'na-fila' ? { aviso: 'a sessão está ocupada ou acordando; o recado entra quando ela parar, em até 10 minutos' } : {}
    return { id, estado: r.state, para: `${to.name}, ${to.sessao}`, ...busy }
  }

  async contacts(): Promise<Contato[]> {
    const r = await this.d.relay.ask({ op: 'contatos' })
    if (!r.ok) throw new Error(r.motivo)
    return 'contatos' in r ? r.contatos : []
  }

  /** manda à origem os avisos de falha pendentes; sem app ou sem a origem aberta, ficam para a próxima ligação do app */
  async flushNotices(): Promise<void> {
    if (!this.d.relay.attached) return
    const pending = this.d.book.all().filter((r) => r.noticePending && !this.noticing.has(r.id))
    await Promise.all(
      pending.map(async (r) => {
        this.noticing.add(r.id)
        // id fixo: repetir o aviso não o mostra duas vezes
        const wire = { id: r.id.replace(/^r-/, 'r-aviso-'), conversa: r.conversa, kind: 'aviso' as const, sessao: null, text: r.error ?? 'não entregue', sobre: r.id }
        const reply = await this.d.relay.ask({ op: 'devolver', daemonId: r.peer.daemonId, fromSessao: r.sessao, wire })
        this.noticing.delete(r.id)
        if (reply.ok || reply.code === 'recusado') this.d.book.update(r.id, { noticePending: false })
      }),
    )
  }

  private replyPeer(conversa: string, paneId: string): RecadoRecord['peer'] {
    const all = this.d.book.conversation(conversa)
    if (all.length === 0) throw new Error(`conversa não encontrada: ${conversa}`)
    if (all[0].paneId !== paneId) throw new Error('esta conversa é de outra sessão')
    if (all.filter((r) => r.state !== 'falhou').length >= MAX_PER_CONVERSATION) throw new Error(`esta conversa já tem ${MAX_PER_CONVERSATION} mensagens; peça ao usuário para seguir`)
    if (!all[0].peer.daemonId) throw new Error('o pedido desta conversa não foi confirmado; mande um recado novo')
    return all[0].peer
  }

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
    void this.flushNotices()
  }

  private targetOf(w: RecadoWire): { ok: true; session: RecadoSession } | { ok: false; motivo: string } {
    if (w.kind === 'pedido') return findSession(this.d.sessions(), w.sessao)
    const first = this.d.book.conversation(w.conversa)[0]
    // sem daemonId: pedido deste daemon ainda sem confirmação; quem conhece o id da conversa é quem o recebeu
    if (!first || (first.peer.daemonId && first.peer.daemonId !== w.from.daemonId)) return { ok: false, motivo: 'conversa desconhecida' }
    if (!first.peer.daemonId) this.d.book.update(first.id, { peer: { ...w.from }, state: 'entregue' })
    const session = this.d.session(first.paneId)
    return session ? { ok: true, session } : { ok: false, motivo: `a sessão da conversa foi encerrada: ${first.sessao}` }
  }

  private receive(w: RecadoWire, to: RecadoSession): void {
    const aviso = w.kind === 'aviso'
    const about = aviso && w.sobre ? this.d.book.get(w.sobre) : null
    if (about?.direction === 'enviado' && about.conversa === w.conversa) this.d.book.update(about.id, { state: 'falhou', error: w.text })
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
