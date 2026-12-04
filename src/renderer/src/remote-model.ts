import type { ConnState, RemoteInfo } from '../../shared/remote'

/** título e detalhe do estado da conexão remota (tela de conexão, janela de conectar e faixa) */
export function remoteStateText(s: ConnState, o: RemoteInfo): { title: string; detail: string | null } {
  const t = (title: string, detail: string | null = null) => ({ title, detail })
  switch (s.s) {
    case 'idle':
      return t(`Desconectado de ${o.machine}.`)
    case 'connecting':
      return t(`Conectando a ${o.machine}…`)
    case 'preparing':
      return t(`Preparando o daemon em ${o.machine}…`)
    case 'forwarding':
      return t('Ligando a janela ao daemon…')
    case 'connected':
      return t(`Conectado a ${o.machine}.`)
    case 'error':
      switch (s.kind) {
        case 'auth':
          return t(`A máquina recusou sua chave SSH (usuário ${o.user}).`)
        case 'unreachable':
          return t(`Não consegui alcançar ${o.machine}.`)
        case 'hostkey-changed':
          return t(`A identidade de ${o.machine} mudou. Confira com quem administra a máquina antes de continuar.`)
        case 'libs':
          return t(`Faltam bibliotecas na máquina: ${s.detail}. Rode scripts/remoto/preparar-maquina.sh nela.`)
        case 'download':
        case 'checksum':
          return t(`Não consegui baixar o app ${o.version} do GitHub na máquina.`, s.detail || null)
        case 'extract':
          return t(`Não consegui extrair o app ${o.version} na máquina.`, s.detail || null)
        case 'disk':
          return t(`Pouco espaço em disco na máquina (${s.detail}).`)
        case 'arch':
          return t('A máquina não é x86_64: as versões do app só existem para x86_64.')
        default:
          return t('O daemon não respondeu na máquina.', s.detail || null)
      }
  }
}

/** faixa da janela remota quando o daemon de lá roda outra versão (working = sessões trabalhando agora) */
export function versionBannerText(remote: string, mine: string, working = 0): string {
  return working > 0
    ? `Esta conexão roda a versão ${remote}. Vou pedir para reiniciar quando nenhuma sessão estiver trabalhando (${working} agora).`
    : `Esta conexão roda a versão ${remote}. Reiniciar para a ${mine} (as sessões fecham e voltam em Retomar)`
}
