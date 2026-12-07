/**
 * O que fazer quando o daemon remoto roda outra versão (regra escolhida pelo usuário, "opção 2"):
 * sem sessões, reinicia sozinho; com sessões paradas, pergunta; com alguma trabalhando, espera e confere de novo.
 */
export function versionAction(o: { compatible: boolean; liveSessions: number; workingSessions: number }): 'ok' | 'restart' | 'ask' | 'wait' {
  if (o.compatible) return 'ok'
  if (o.liveSessions === 0) return 'restart'
  return o.workingSessions > 0 ? 'wait' : 'ask'
}
