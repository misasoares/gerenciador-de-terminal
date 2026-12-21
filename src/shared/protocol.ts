import type { RecadoWire, RelayOp, RelayReply } from './recados'
import type { TermImage } from './term-images'
import type { ConnState, RemoteInfo } from './remote'
import type { Account, AgentKind, AppState, Bounds, HookPayload, Layout, FilePaneMeta, MachineDetail, MachineView } from './types'
import type { TerminalSettings } from './settings'

export const PROTOCOL_VERSION = 5

export type ClientRequest =
  | { t: 'hello'; role: 'app' | 'hook'; version: number; workspaceId?: string; /** conexão de serviço do app: leva recados entre daemons */ relay?: boolean }
  | { t: 'state.get' }
  | { t: 'machine.watch' }
  | { t: 'machine.unwatch' }
  | { t: 'hook'; paneId: string; configDir: string; agent?: AgentKind; payload: HookPayload; /** processo da CLI que disparou o hook */ pid?: number }
  | { t: 'pane.create'; paneId?: string; cwd: string; accountId: string | null; resumeSessionId?: string; resumeAgent?: AgentKind; transcriptPath?: string | null; cols: number; rows: number }
  | { t: 'pane.attach'; paneId: string; cols?: number; rows?: number; seq?: number }
  | { t: 'pane.detach'; paneId: string }
  | { t: 'pane.input'; paneId: string; data: string }
  | { t: 'pane.resize'; paneId: string; cols: number; rows: number }
  | { t: 'pane.kill'; paneId: string }
  | { t: 'pane.forget'; paneId: string }
  | { t: 'pane.seen'; paneId: string }
  | { t: 'pane.focus'; paneId: string | null; windowFocused?: boolean }
  | { t: 'conflicts.analyze'; projectPath: string }
  | { t: 'pane.meta'; paneId: string; name?: string | null; color?: string | null }
  | { t: 'settings.save'; settings: TerminalSettings }
  | { t: 'accounts.save'; accounts: Account[] }
  | { t: 'agents.detect' }
  | { t: 'conversations.list'; paths: string[] }
  | { t: 'file.read'; path: string }
  | { t: 'file.write'; path: string; content: string; expectedMtimeMs: number | null }
  | { t: 'file.list'; root: string }
  /** pastas de um diretório da máquina do daemon ('~' = pasta pessoal) */
  | { t: 'dir.list'; path: string }
  | { t: 'file.exists'; cwd: string; paths: string[]; bases?: string[] }
  | { t: 'file.watch'; path: string }
  | { t: 'file.unwatch'; path: string }
  | { t: 'filepane.set'; id: string; path: string; mode: FilePaneMeta['mode'] }
  | { t: 'project.add'; path: string }
  | { t: 'project.remove'; path: string }
  | { t: 'project.setAccount'; path: string; accountId: string | null }
  | { t: 'project.setColor'; path: string; color: string | null }
  | { t: 'layout.save'; layout: Layout }
  | { t: 'worktree.checkRemove'; path: string }
  | { t: 'worktree.remove'; path: string; force: boolean; deleteBranch: boolean }
  | { t: 'hooks.install' }
  | { t: 'resume.dismiss'; paneId: string }
  | { t: 'daemon.shutdown' }
  | { t: 'float.set'; paneId: string; mode: 'float' | 'dock' | 'hide' }
  | { t: 'float.prefs'; paneId: string; bounds?: Bounds | null; onTop?: boolean; allDesks?: boolean; opacity?: number }
  | { t: 'pane.setLeader'; paneId: string; leader: boolean }
  /** grupo da equipe de um líder → TeamFeedView */
  | { t: 'team.feed'; leaderId: string }
  /** você escreve no grupo; to null = líder → { nome, fila } */
  | { t: 'team.say'; leaderId: string; to: string | null; text: string; interrupt: boolean }
  | { t: 'mcp.call'; callerPaneId: string; /** processo da CLI que abriu o MCP (o GT_PANE_ID pode ser herdado de outro painel) */ callerPid?: number; tool: string; args: Record<string, unknown> }
  | { t: 'workspace.create'; name: string }
  | { t: 'workspace.rename'; id: string; name: string }
  | { t: 'workspace.setOpen'; id: string; open: boolean }
  | { t: 'workspace.end'; id: string }
  | { t: 'workspace.list' }
  | { t: 'workspace.setAskOnClose'; ask: boolean }
  | { t: 'pane.moveWorkspace'; paneId: string; to: string }
  /** resposta do app a um relay.request */
  | { t: 'relay.result'; id: string; reply: RelayReply }
  /** sessões de agente abertas → RecadoSession[] */
  | { t: 'recado.sessions' }
  /** entrega vinda de outra conexão → DeliverResult (recusa de negócio não vira erro) */
  | { t: 'recado.deliver'; wire: RecadoWire }
  | { t: 'recado.list' }
  | { t: 'recado.cancel'; id: string }
  /** substituto do arecord (sessão remota) pede o microfone da janela em foco → { micId } */
  | { t: 'mic.open'; paneId: string; pid: number }
  /** janela → daemon: PCM S16LE 16 kHz mono em base64; tem resposta, para a janela medir o atraso */
  | { t: 'mic.audio'; micId: string; data: string }
  /** janela → daemon: parou por conta própria (sem foco, sem permissão, tempo máximo) */
  | { t: 'mic.end'; micId: string; reason: string | null }

/** id 0 = sem resposta (fire-and-forget) */
export interface RequestEnvelope {
  id: number
  req: ClientRequest
}

export type ServerMessage =
  | { t: 'reply'; id: number; ok: true; result: unknown }
  | { t: 'reply'; id: number; ok: false; error: string }
  | { t: 'state'; state: AppState }
  | { t: 'pane.data'; paneId: string; data: string; seq: number }
  /** imagem que as próximas células do painel citam */
  | { t: 'pane.image'; paneId: string; image: TermImage }
  | { t: 'usage.alert'; text: string }
  | { t: 'machine'; machine: MachineView; detail?: MachineDetail }
  | { t: 'file.changed'; path: string; mtimeMs: number | null }
  /** mensagens, eventos ou membros de alguma equipe mudaram: os grupos abertos recarregam */
  | { t: 'team.changed' }
  /** o daemon pulou dados deste painel (a janela não acompanhava): a janela deve refazer o pane.attach */
  | { t: 'pane.resync'; paneId: string }
  /** o daemon pede ao app que leve um recado a outra conexão; a resposta vem em relay.result */
  | { t: 'relay.request'; id: string; req: RelayOp }
  /** daemon → janela: abrir e soltar o microfone */
  | { t: 'mic.start'; paneId: string; micId: string }
  | { t: 'mic.stop'; micId: string }
  /** daemon → substituto do arecord */
  | { t: 'mic.audio'; data: string }
  | { t: 'mic.end'; reason: string | null }

/** eventos que o processo principal do Electron entrega ao renderer */
export type BridgeEvent =
  | ServerMessage
  | { t: 'disconnected' }
  | { t: 'reconnected' }
  | { t: 'version-mismatch'; daemon: string; app: string }
  /** janela de uma conexão remota (ou a janela de conectar): passo ou erro da conexão */
  | { t: 'remote.state'; state: ConnState; info: RemoteInfo }
