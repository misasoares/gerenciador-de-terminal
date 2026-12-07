import type { ClientRequest } from './protocol'

/** pedido comum ao daemon sem resposta nesse tempo falha (a janela não fica esperando para sempre) */
export const REQUEST_TIMEOUT_MS = 20_000
/** pedidos que rodam git pesado, varrem pastas ou devolvem retratos grandes */
export const SLOW_REQUEST_TIMEOUT_MS = 120_000

const SLOW = new Set<ClientRequest['t']>([
  'conflicts.analyze',
  'worktree.checkRemove',
  'worktree.remove',
  'pane.attach',
  'file.list',
  'conversations.list',
  'agents.detect',
  // encadeiam várias chamadas de git e de processos (5 s cada) ou procuram a conversa no disco
  'project.add',
  'pane.create',
])

/**
 * Tempo limite de um pedido, em ms; 0 = sem limite. O mcp.call sai do MCP das sessões (não da janela)
 * e pode esperar `git worktree add` ou a fila da equipe.
 */
export function timeoutFor(t: ClientRequest['t']): number {
  if (t === 'mcp.call') return 0
  return SLOW.has(t) ? SLOW_REQUEST_TIMEOUT_MS : REQUEST_TIMEOUT_MS
}
