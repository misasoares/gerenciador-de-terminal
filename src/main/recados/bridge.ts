import { ASK_MS, CONFIRM_MS, normalizeText, type Contato, type DeliverResult, type RecadoSession, type RecadoWire, type RelayOp, type RelayReply } from '../../shared/recados'
import type { DaemonLink } from '../daemon-link'
import type { RecadoAuth } from './auth'

/** como o usuário pode chamar uma conexão */
export interface RecadoNames {
  /** nome do cliente; 'local' neste computador */
  name: string
  /** usuário Linux */
  aliases: string[]
  /** "victor · servidor" */
  label: string
}

/** uma conexão aberta, com a ligação de serviço dela */
export interface BridgePeer extends RecadoNames {
  key: string
  link: Pick<DaemonLink, 'request' | 'connected' | 'versionOk' | 'hello'>
}

export interface BridgeOptions {
  peers(): BridgePeer[]
  /** cadastradas e fechadas */
  known(): RecadoNames[]
  auth: RecadoAuth
  confirm(o: { de: string; para: string; sessao: string | null; texto: string; signal: AbortSignal }): Promise<boolean>
  askMs?: number
  confirmMs?: number
  retryMs?: number
}

/** cada tentativa; o daemon responde em ~3 s mesmo com a sessão ocupada */
const TRY_MS = 5000

const refuse = (motivo: string): RelayReply => ({ ok: false, code: 'recusado', motivo })
const missing = (motivo: string): RelayReply => ({ ok: false, code: 'sem-destino', motivo })

/** leva recados de uma conexão aberta a outra; sem Electron (a pergunta vem de fora) */
export class RecadoBridge {
  /** perguntas na tela, por par: pedidos juntos dividem a mesma */
  private asking = new Map<string, Promise<'sim' | 'nao' | 'calado'>>()

  constructor(private o: BridgeOptions) {}

  /** originKey é a conexão por onde o pedido chegou, não algo que o remetente diz */
  async handle(originKey: string, req: RelayOp): Promise<RelayReply> {
    const origin = this.o.peers().find((p) => p.key === originKey)
    if (!origin?.link.hello?.daemonId) return refuse('a conexão de origem não está pronta')
    if (req.op === 'contatos') return { ok: true, contatos: await this.contacts(origin) }
    if (req.op === 'devolver') {
      // sem autorização própria: o destino só aceita em conversa que ele mesmo abriu
      if (req.wire.kind === 'pedido') return refuse('recado inválido')
      const to = this.o.peers().find((p) => p.link.hello?.daemonId === req.daemonId)
      return to ? this.deliver(origin, to, req) : missing('a conexão que fez o pedido não está aberta no app')
    }
    const found = this.find(origin, req.usuario)
    if (!('key' in found)) return found
    const blocked = this.blocked(found)
    if (blocked) return blocked
    // antes de consultar o destino: a recusa não pode contar nada das sessões de lá
    if (!this.o.auth.allowed(origin.key, found.key)) {
      const answer = await this.ask(origin, found, req.sessao, req.wire.text)
      if (answer === 'calado') return refuse(`ninguém respondeu à pergunta de autorização no app (${origin.name} para ${found.name})`)
      if (answer === 'nao') return refuse(`você não autorizou recados de ${origin.name} para ${found.name}`)
    }
    return this.deliver(origin, found, req)
  }

  private find(origin: BridgePeer, usuario: string): BridgePeer | RelayReply {
    const said = normalizeText(usuario)
    const matches = (p: RecadoNames): boolean => [p.name, p.label, ...p.aliases].some((n) => normalizeText(n) === said)
    const others = this.o.peers().filter((p) => p.key !== origin.key)
    const hits = others.filter(matches)
    if (hits.length === 1) return hits[0]
    if (hits.length > 1) return refuse(`"${usuario}" serve para mais de uma conexão: ${hits.map((p) => p.label).join(', ')}`)
    if (matches(origin)) return refuse(`${usuario} é a conexão desta própria sessão`)
    if (this.o.known().some(matches)) return missing(`a conexão com ${usuario} não está aberta no app`)
    return missing(`não conheço o usuário "${usuario}". Conexões abertas: ${others.map((p) => p.name).join(', ') || 'nenhuma outra'}`)
  }

  private blocked(p: BridgePeer): RelayReply | null {
    if (!p.link.connected) return missing(`a conexão com ${p.name} caiu; tente de novo quando ela voltar`)
    if (p.link.versionOk === false) return refuse(`a máquina de ${p.name} está numa versão antiga do app; reconecte para atualizar`)
    return null
  }

  private ask(de: BridgePeer, para: BridgePeer, sessao: string | null, texto: string): Promise<'sim' | 'nao' | 'calado'> {
    const pair = `${de.key}>${para.key}`
    const open = this.asking.get(pair)
    if (open) return open
    const ctl = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    const late = new Promise<'calado'>((r) => {
      timer = setTimeout(() => {
        r('calado')
        ctl.abort()
      }, this.o.askMs ?? ASK_MS)
    })
    const said = this.o.confirm({ de: de.name, para: para.name, sessao, texto, signal: ctl.signal }).then(
      (yes) => (yes ? ('sim' as const) : ('nao' as const)),
      () => 'nao' as const,
    )
    const p = Promise.race([said, late])
      .then((r) => {
        if (r === 'sim') this.o.auth.allow(de.key, para.key)
        return r
      })
      .finally(() => {
        clearTimeout(timer)
        this.asking.delete(pair)
      })
    this.asking.set(pair, p)
    return p
  }

  private async deliver(from: BridgePeer, to: BridgePeer, req: Extract<RelayOp, { op: 'pedido' | 'devolver' }>): Promise<RelayReply> {
    const blocked = this.blocked(to)
    if (blocked) return blocked
    const wire: RecadoWire = { ...req.wire, from: { daemonId: from.link.hello!.daemonId!, name: from.name, sessao: req.fromSessao } }
    const end = Date.now() + (this.o.confirmMs ?? CONFIRM_MS)
    do {
      try {
        const r = await to.link.request<DeliverResult>({ t: 'recado.deliver', wire }, TRY_MS)
        if (!r.ok) return refuse(r.motivo)
        return { ok: true, peer: { daemonId: to.link.hello?.daemonId ?? '', name: to.name }, state: r.state, sessao: r.sessao }
      } catch {
        // recado.deliver não lança por regra de negócio: foi a conexão. O mesmo id não é digitado duas vezes
        await new Promise((x) => setTimeout(x, this.o.retryMs ?? 500))
      }
    } while (Date.now() < end)
    return { ok: false, code: 'incerto', motivo: 'a conexão caiu antes da confirmação' }
  }

  private async contacts(origin: BridgePeer): Promise<Contato[]> {
    const open = await Promise.all(
      this.o.peers().filter((p) => p.key !== origin.key).map(async (p): Promise<Contato> => {
        const autorizado = this.o.auth.allowed(origin.key, p.key)
        const list = autorizado && !this.blocked(p) ? await p.link.request<RecadoSession[]>({ t: 'recado.sessions' }, TRY_MS).catch(() => []) : []
        return { usuario: p.name, conexao: p.label, estado: p.link.connected ? 'conectado' : 'desconectado', autorizado, sessoes: list.map(({ paneId: _, ...s }) => s) }
      }),
    )
    return [...open, ...this.o.known().map((k): Contato => ({ usuario: k.name, conexao: k.label, estado: 'desconectado', autorizado: false, sessoes: [] }))]
  }
}
