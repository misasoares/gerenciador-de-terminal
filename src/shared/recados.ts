import type { SessionStatus } from './types'

/** recados entre conexões: tipos e regras que o daemon, o processo principal e a interface dividem */

/** quanto um recado espera a sessão de destino parar */
export const BUSY_TTL_MS = 600_000
/** quanto a ponte insiste em confirmar a entrega quando a conexão cai no meio */
export const CONFIRM_MS = 15_000
/** quanto a pergunta de autorização fica na tela */
export const ASK_MS = 120_000
export const MAX_PER_CONVERSATION = 10
export const MAX_TEXT = 8000

/** sessão de agente aberta, como a outra conexão a enxerga */
export interface RecadoSession {
  paneId: string
  numero: number
  nome: string | null
  titulo: string | null
  status: SessionStatus | null
}

export type RecadoKind = 'pedido' | 'resposta' | 'aviso'
export type RecadoState = 'na-fila' | 'entregue' | 'falhou' | 'incerto'

/** o que viaja entre os daemons; `from` é preenchido pelo app, nunca pelo remetente */
export interface RecadoWire {
  id: string
  /** id do pedido que abriu a conversa */
  conversa: string
  kind: RecadoKind
  /** sessao: já escrita, "sessão 4 (checkout)" */
  from: { daemonId: string; name: string; sessao: string }
  /** só em pedido: a sessão como o usuário disse; null = a única aberta */
  sessao: string | null
  text: string
  /** só em aviso: id do recado que não foi entregue */
  sobre?: string
}

export type DeliverResult = { ok: true; state: 'entregue' | 'na-fila'; sessao: string } | { ok: false; motivo: string }

/** registro de um recado em cada um dos dois daemons */
export interface RecadoRecord {
  id: string
  conversa: string
  kind: RecadoKind
  direction: 'enviado' | 'recebido'
  /** painel deste daemon */
  paneId: string
  /** o painel deste daemon, já escrito: "sessão 13 (AgenSuite)" */
  sessao: string
  /** o outro lado */
  peer: { daemonId: string; name: string; sessao: string }
  text: string
  state: RecadoState
  error: string | null
  createdAt: number
  /** aviso de falha que ainda não saiu para a origem */
  noticePending?: boolean
}

/** pedido do daemon de origem ao app */
export type RelayOp =
  | { op: 'contatos' }
  | { op: 'pedido'; usuario: string; sessao: string | null; wire: Omit<RecadoWire, 'from'>; fromSessao: string }
  /** resposta ou aviso, para quem já participa da conversa */
  | { op: 'devolver'; daemonId: string; wire: Omit<RecadoWire, 'from'>; fromSessao: string }

export interface Contato {
  usuario: string
  conexao: string
  estado: 'conectado' | 'desconectado'
  autorizado: boolean
  sessoes: Omit<RecadoSession, 'paneId'>[]
}

export type RelayReply =
  | { ok: true; peer: { daemonId: string; name: string }; state: 'entregue' | 'na-fila'; sessao: string }
  | { ok: true; contatos: Contato[] }
  /** sem-destino: este app não tem a conexão (outro pode ter); incerto: pode ter chegado */
  | { ok: false; code: 'sem-destino' | 'recusado' | 'incerto'; motivo: string }

/** sem acentos, maiúsculas nem espaços repetidos */
export function normalizeText(s: string): string {
  return s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim()
}

export function sessionText(s: Pick<RecadoSession, 'numero' | 'nome' | 'titulo'>): string {
  const label = s.nome ?? s.titulo
  return label ? `sessão ${s.numero} (${label})` : `sessão ${s.numero}`
}

const listText = (l: RecadoSession[]): string => l.map(sessionText).join(', ')

/**
 * A sessão que o usuário disse: número, nome, título ou parte de um deles, nesta ordem. Nunca escolhe entre duas.
 * Só dígitos não valem como parte: "13" sem a sessão 13 aberta não pode cair em "lote 13".
 */
export function findSession(list: RecadoSession[], query: string | null): { ok: true; session: RecadoSession } | { ok: false; motivo: string } {
  if (list.length === 0) return { ok: false, motivo: 'nenhuma sessão de agente aberta' }
  const said = (query ?? '').trim()
  const q = normalizeText(said).replace(/^sessao /, '').replace(/^#(?=\d+$)/, '')
  if (!q) {
    if (list.length === 1) return { ok: true, session: list[0] }
    return { ok: false, motivo: `diga a sessão. Sessões abertas: ${listText(list)}` }
  }
  const digits = /^\d+$/.test(q)
  const norm = (s: string | null): string => (s === null ? '' : normalizeText(s))
  const steps: ((s: RecadoSession) => boolean)[] = [
    (s) => digits && s.numero === Number(q),
    (s) => norm(s.nome) === q,
    (s) => norm(s.titulo) === q,
    (s) => !digits && (norm(s.nome).includes(q) || norm(s.titulo).includes(q)),
  ]
  for (const step of steps) {
    const hits = list.filter(step)
    if (hits.length === 1) return { ok: true, session: hits[0] }
    if (hits.length > 1) return { ok: false, motivo: `"${said}" serve para mais de uma sessão: ${listText(hits)}` }
  }
  return { ok: false, motivo: `nenhuma sessão "${said}". Sessões abertas: ${listText(list)}` }
}
