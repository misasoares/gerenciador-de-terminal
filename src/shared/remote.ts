/** tipos da conexão remota que o processo principal e a interface dividem */

export type ConnErrorKind =
  | 'auth'
  | 'unreachable'
  | 'hostkey-changed'
  | 'other'
  | 'arch'
  | 'disk'
  | 'download'
  | 'checksum'
  | 'extract'
  | 'libs'
  | 'socket-timeout'

export type ConnState =
  | { s: 'idle' }
  | { s: 'connecting' }
  | { s: 'preparing' }
  | { s: 'forwarding' }
  | { s: 'connected'; socket: string }
  /** retryInMs null: não adianta tentar sozinho (chave, identidade, máquina sem requisitos); só no "Tentar de novo" */
  | { s: 'error'; kind: ConnErrorKind; detail: string; retryInMs: number | null }

/** o que os textos de estado precisam saber da conexão */
export interface RemoteInfo {
  machine: string
  user: string
  /** versão do app que a máquina vai rodar */
  version: string
}

/** cliente = um usuário Linux na máquina (o "perfil" do desenho) */
export interface RemoteClient {
  id: string
  /** nome de exibição ("Cliente A") */
  name: string
  /** usuário Linux */
  user: string
}

export interface RemoteMachine {
  id: string
  name: string
  /** o que o ssh aceita: IP, domínio ou um Host do ~/.ssh/config */
  address: string
  port?: number
  clients: RemoteClient[]
}

/** ~/.gerenciador-terminal/remotos.json */
export interface RemotesFile {
  version: 1
  /** apelido do dev (vira pasta e prefixo de branch na máquina) */
  dev: string | null
  machines: RemoteMachine[]
  /** conexões abertas quando o app fechou: reabrem na próxima vez */
  open: string[]
}

/** só minúsculas, números e hífen; começa com letra ou número; até 32 */
/** Windows ainda não conecta: o ssh de lá não tem conexão mestre (-M/-S) nem repasse de socket Unix */
export const remoteSupported = (platform: NodeJS.Platform): boolean => platform !== 'win32'

export const DEV_NAME_RE = /^[a-z0-9][a-z0-9-]{0,31}$/

/**
 * id curto e estável de máquina + cliente: nome dos arquivos locais (o socket tem limite de ~104 caracteres).
 * FNV-1a de 32 bits: igual no processo principal e na interface, sem crypto do Node.
 */
export function connId(machineId: string, clientId: string): string {
  let h = 0x811c9dc5
  for (const ch of `${machineId}/${clientId}`) {
    h ^= ch.codePointAt(0)!
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return h.toString(16).padStart(8, '0')
}
