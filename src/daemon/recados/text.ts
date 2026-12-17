import type { RecadoWire } from '../../shared/recados'
import { sanitizeBody } from '../team/team'

/** nomes vêm de fora (título da conversa, cadastro): numa linha só e sem marcadores do app */
const name = (s: string): string => sanitizeBody(s.replace(/\s+/g, ' ')).trim()

/** texto digitado na sessão; o remetente nunca escreve o próprio cabeçalho */
export function recadoHeader(w: RecadoWire): string {
  const who = `${name(w.from.name)}, ${name(w.from.sessao)}`
  const open = w.kind === 'pedido' ? `do usuário, pela conexão ${who}` : `resposta de ${who}`
  const next = w.kind === 'pedido' ? 'para responder' : 'para continuar'
  return `[recado] ${open}: ${sanitizeBody(w.text)} (${next}: mandar_recado(em_resposta_a: "${w.conversa}", texto: …))`
}

export function avisoText(destino: string, motivo: string): string {
  return `[recado] não entregue a ${name(destino)}: ${name(motivo)}`
}
