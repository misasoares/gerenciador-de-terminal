import type { RecadosView } from './recados-history'
import type { RemotesFile } from './remote'
import type { BridgeEvent, ClientRequest } from './protocol'
import type { UpdateStatus } from './update'

export interface ConfirmOptions {
  message: string
  detail?: string
  confirmLabel?: string
  checkboxLabel?: string
}

/** id "-" vira separador */
export interface MenuItemSpec {
  id: string
  label: string
  enabled?: boolean
}

/** pedido da janela flutuante para a janela do espaço dela */
export type WorkspaceCommand =
  | { t: 'menu'; action: string }
  | { t: 'open-file'; path: string; line: number | null }
  | { t: 'pick-file'; root: string }

/** 'asked' = a pergunta acabou de ser respondida com sim (o foco mudou): é preciso segurar o espaço de novo; 'ask' = falta perguntar */
export type MicAllow = 'ok' | 'ask' | 'asked' | 'denied' | 'os-denied' | 'unsupported'

export interface GtApi {
  request<T = unknown>(req: ClientRequest): Promise<T>
  send(req: ClientRequest): void
  onEvent(cb: (e: BridgeEvent) => void): () => void
  onMenu(cb: (action: string) => void): () => void
  pickFolder(): Promise<string | null>
  confirm(o: ConfirmOptions): Promise<{ ok: boolean; checked: boolean }>
  alert(message: string, detail?: string): Promise<void>
  contextMenu(items: MenuItemSpec[]): Promise<string | null>
  openPath(p: string): Promise<void>
  openExternal(url: string): Promise<void>
  restartDaemon(): Promise<void>
  /** derruba a conexão desta janela com o daemon e conecta de novo */
  reconnect(): Promise<void>
  /** máquinas remotas: cadastro, conectar e desconectar */
  /** recados entre conexões: histórico e autorizações */
  recados: {
    get(): Promise<RecadosView>
    cancel(key: string, id: string): Promise<boolean>
    revoke(de: string, para: string): Promise<void>
  }
  remotes: {
    get(): Promise<RemotesFile>
    save(r: RemotesFile): Promise<void>
    /** tira do cadastro a máquina (clientId null) ou só um cliente, desconectando o que estiver aberto; devolve o cadastro novo */
    remove(machineId: string, clientId: string | null): Promise<RemotesFile>
    /** resolve quando as janelas da conexão abriram; rejeita com o motivo */
    connect(connId: string): Promise<void>
    disconnect(connId: string): Promise<void>
    /** janela remota: reinicia o daemon de lá na versão deste app (faixa de versão) */
    restartDaemon(): Promise<void>
    /**
     * janela remota: colar. Arquivo copiado ou imagem sem texto → envia para a máquina e devolve os caminhos de lá;
     * 'text' = colar de texto de sempre
     */
    /** tela de reabrir: as conexões cadastradas ([] no Windows); open = estava aberta ao sair */
    list(): Promise<{ id: string; label: string; open: boolean }[]>
    /** abre a janela de conectar (cadastro de máquina e cliente) */
    openConnect(): Promise<void>
    paste(): Promise<{ kind: 'paths'; paths: string[] } | { kind: 'text' }>
    /** janela remota: envia estes arquivos do Mac para a máquina (arrastar) e devolve os caminhos de lá */
    upload(localPaths: string[]): Promise<string[]>
  }
  /** microfone deste computador para o ditado das sessões remotas */
  mic: {
    /** a conexão desta janela pode usar o microfone? Sem resposta salva: ask = false devolve 'ask'; true pergunta */
    allow(ask: boolean): Promise<MicAllow>
    /** resposta guardada de uma conexão; null = ainda não perguntou */
    get(connId: string): Promise<boolean | null>
    forget(connId: string): Promise<void>
  }
  notify(o: { paneId: string; title: string; body: string }): void
  setBadge(text: string): void
  /** põe um texto na área de transferência deste computador (nunca lê) */
  copyText(text: string): Promise<void>
  onReveal(cb: (paneId: string) => void): () => void
  pathForFile(file: File): string
  /** process.platform do Electron ('darwin', 'linux'…) */
  platform: string
  /** atalhos resolvidos: o processo principal reconstrói o menu */
  setKeybindings(b: Record<string, string | null>): void
  /** abre as janelas destes espaços (a tela de reabrir fecha em seguida) */
  openWorkspaces(ids: string[], remoteIds?: string[]): Promise<void>
  /** cria um espaço com este nome e abre a janela dele */
  createWorkspace(name: string): Promise<void>
  /** vai para a janela do espaço (trocando de mesa) e, com paneId, abre a aba e foca o terminal */
  revealIn(workspaceId: string, paneId: string | null): Promise<void>
  /** traz a janela flutuante do painel para a frente; false se ele não flutua */
  focusFloat(paneId: string): Promise<boolean>
  /** esquema claro/escuro do tema efetivo (follow = automático) e fundo para janelas novas */
  setAppearance(o: { scheme: 'light' | 'dark'; follow: boolean; bg: string; desktop: boolean }): void
  /** imagens de fundo do usuário (pasta e nomes) */
  backgrounds(): Promise<{ dir: string; list: string[] }>
  /** escolhe uma imagem no Finder e a importa como fundo; null = cancelou */
  importBackground(): Promise<string | null>
  removeBackground(name: string): Promise<void>
  /** reabre as janelas de espaço (aplica o fundo mesa do macOS / opaco) */
  reopenWindows(): Promise<void>
  /** (flutuante) manda o pedido para a janela do espaço, trazendo-a para a frente */
  toWorkspace(cmd: WorkspaceCommand): Promise<void>
  /** (janela do espaço) pedidos vindos das flutuantes */
  onWorkspaceCommand(cb: (cmd: WorkspaceCommand) => void): () => void
  /** estado do atualizador (pronta, só aviso, bloqueada, falhou) */
  updateStatus(): Promise<UpdateStatus>
  onUpdate(cb: (s: UpdateStatus) => void): () => void
  /** instala a versão baixada (confirma se há sessões trabalhando); false = cancelado ou nada pronto */
  installUpdate(): Promise<boolean>
  /** (janela de espaço) o estado chegou e a interface montou: a versão nova pode confirmar que abriu */
  rendererReady(): void
}
