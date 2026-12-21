import type { ConnState, RemoteInfo } from '../../shared/remote'
import type { TermImage } from '../../shared/term-images'
import { useSyncExternalStore } from 'react'
import type { AppState, Layout, MachineDetail, MachineView, RemoveCheck } from '../../shared/types'
import { errorMessage } from './api'
import type { MicView } from './mic'
import type { MotionPersonality } from './motion-presets'
import type { UpdateStatus } from '../../shared/update'

export interface UiState {
  app: AppState | null
  connected: boolean
  versionMismatch: { daemon: string; app: string } | null
  focusedPaneId: string | null
  newSession: { projectPath: string | null; worktreePath: string | null } | null
  error: string | null
  sidebarCollapsed: boolean
  /** painel cujo contorno pisca (foi revelado por clique na sidebar) */
  flashPaneId: string | null
  modal: Modal | null
  renamingPaneId: string | null
  /** painéis cuja conversa salva não foi encontrada ao retomar */
  missingResume: string[]
  /** o fundo efetivo pede outro tipo de janela (mesa do macOS ↔ opaca): reabrir aplica */
  desktopMismatch: boolean
  /** personalidade de movimento do tema efetivo */
  motion: MotionPersonality
  /** atualizador (processo principal) */
  update: UpdateStatus
  /** "Atualizado para X · N sessões retomadas" na primeira abertura da versão nova */
  updateNotice: string | null
  /** leitura da máquina (mensagem 'machine' do daemon, fora do AppState) */
  machine: MachineView | null
  /** consumidores: só chega com o painel do chip aberto */
  machineDetail: MachineDetail | null
  /** o primeiro pedido de estado ao daemon falhou: a tela de conexão mostra o motivo */
  bootError: string | null
  /** janela remota: o estado mais recente da conexão com a máquina */
  remoteState: { state: ConnState; info: RemoteInfo } | null
  /** janela remota: painéis enviando arquivo colado ou arrastado para a máquina (cabeçalho mostra "Enviando…") */
  uploadingPanes: string[]
  /** painel cujo programa acabou de copiar um texto (OSC 52) */
  copiedPaneId: string | null
  /** imagem do terminal aberta em tamanho grande, com as vizinhas dela */
  lightbox: Lightbox | null
  /** janela remota: microfone aberto para o ditado, ou por que não abriu */
  mic: MicView | null
}

export interface Lightbox {
  paneId: string
  images: TermImage[]
  index: number
}

export type Modal =
  | { kind: 'kill'; paneId: string }
  | { kind: 'remove'; check: RemoveCheck }
  | { kind: 'blocked'; check: RemoveCheck }
  | { kind: 'conflicts'; projectPath: string }
  | { kind: 'preferences' }
  | { kind: 'palette' }
  | { kind: 'setup' }
  | { kind: 'file-picker'; root: string }
  /** janela remota: seletor de pasta da máquina para cadastrar projeto */
  | { kind: 'remote-folder' }
  | { kind: 'workspace-name'; mode: 'create' | 'rename' }
  | { kind: 'conversations'; paths: string[]; title: string; accountId?: string | null; replacePaneId?: string; projectPaths?: string[] }
  | { kind: 'release-notes'; version: string; notes: string }

let state: UiState = { app: null, connected: false, versionMismatch: null, focusedPaneId: null, newSession: null, error: null, sidebarCollapsed: false, flashPaneId: null, modal: null, renamingPaneId: null, missingResume: [], desktopMismatch: false, motion: 'subtle', update: { kind: 'idle' }, updateNotice: null, machine: null, machineDetail: null, bootError: null, remoteState: null, uploadingPanes: [], copiedPaneId: null, lightbox: null, mic: null }
const subs = new Set<() => void>()

const subscribe = (cb: () => void) => {
  subs.add(cb)
  return () => subs.delete(cb)
}

/** escuta toda mudança do estado da interface (fora do React) */
export const subscribeUi = subscribe

export function getUi(): UiState {
  return state
}

export function setUi(patch: Partial<UiState> | ((s: UiState) => Partial<UiState>)): void {
  state = { ...state, ...(typeof patch === 'function' ? patch(state) : patch) }
  for (const s of subs) s()
}

export function useUi<T>(sel: (s: UiState) => T): T {
  return useSyncExternalStore(subscribe, () => sel(state))
}

let layoutOwner = true
/** a janela flutuante não é dona do layout do espaço: nunca grava (só a janela do espaço grava) */
export function setLayoutOwner(v: boolean): void {
  layoutOwner = v
}

/** o renderer é a fonte do layout: aplica local e salva no daemon */
export function updateLayout(fn: (l: Layout) => Layout): void {
  const app = state.app
  if (!app || !layoutOwner) return
  const layout = fn(app.layout)
  if (layout === app.layout) return
  setUi({ app: { ...app, layout } })
  window.gt.send({ t: 'layout.save', layout })
}

export function showError(e: unknown): void {
  setUi({ error: errorMessage(e) })
}
