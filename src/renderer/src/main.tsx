import { createRoot } from 'react-dom/client'
import type { AppState, PaneView } from '../../shared/types'
import { closeDeadPane, markSeenIfLooking, openFile, openFilePicker, revealPane, runMenuAction } from './actions'
import { App } from './App'
import { dockBadge, noticesFor, throttleNotices } from './attention'
import { panesToAutoClose } from './focus'
import { headerView } from './header'
import { leaves } from './layout'
import { getUi, setLayoutOwner, setUi } from './store'
import { errorMessage } from './api'
import { startFocusSync } from './focus-sync'
import { startMic } from './mic-capture'
import { syncKeybindings } from './shortcuts'
import { terminals } from './terminals'
import { emitFileChanged } from './file-events'
import { emitTeamChanged } from './team-events'
import { arrivedFromOutside, mergeIncomingLayout } from './workspaces-model'
import { ReopenWorkspaces } from './components/ReopenWorkspaces'
import { FloatView } from './components/FloatView'
import { FLOAT_PANE, REMOTE, UPDATED_TO } from './view'
import { resumeAll } from './flows'
import { updatedNotice } from './update-model'
import { applyAppearance, initAppearance } from './appearance'
import { ConnectWindow } from './components/ConnectWindow'
import { RecadosWindow } from './components/RecadosWindow'
import { trackPointer } from './pointer'
import { showIsland } from './island-queue'
import './styles.css'

// antes de tudo: pinta o último tema (sem piscar), inclusive na tela de reabrir
initAppearance()
trackPointer()

let seenFirstState = false
const sentNotices = new Map<string, number>()
const autoClosed = new Set<string>()

function visiblePaneIds(): Set<string> {
  const app = getUi().app
  const tab = app?.layout.tabs.find((t) => t.id === app.layout.activeTabId)
  return new Set(leaves(tab?.root ?? null))
}

function onStateArrived(prevPanes: PaneView[] | null): void {
  const app = getUi().app
  if (!app) return
  // terminou sem erro: o painel (e a aba, se ficar vazia) fecha sozinho
  for (const id of panesToAutoClose(app)) {
    if (autoClosed.has(id)) continue
    autoClosed.add(id)
    closeDeadPane(id)
  }
  window.gt.setBadge(dockBadge(app.panes))
  const notices = throttleNotices(
    noticesFor(seenFirstState ? prevPanes : null, app.panes, { windowFocused: document.hasFocus(), visible: visiblePaneIds() }),
    sentNotices,
    Date.now(),
  )
  seenFirstState = true
  for (const n of notices) {
    const p = app.panes.find((x) => x.id === n.paneId)
    if (!p) continue
    const h = headerView(p, app)
    const who = p.name ?? p.claude?.title ?? `sessão ${p.seq}`
    if (n.kind === 'needs-you') showIsland({ paneId: p.id, label: who })
    window.gt.notify({
      paneId: p.id,
      title: `${h.project.toUpperCase()} · ⎇ ${h.worktree}`,
      body: `${who} — ${n.kind === 'needs-you' ? 'pedindo permissão' : 'terminou, sua vez'}`,
    })
  }
  // olhando para o painel quando ele virou 🔵: já conta como visto
  markSeenIfLooking(getUi().focusedPaneId)
}

const view = new URLSearchParams(location.search).get('view')

/** janela normal de um espaço: estado, eventos e menus */
function bootWorkspace(): void {
  window.gt.onEvent((e) => {
    switch (e.t) {
      case 'state': {
        const prev = getUi().app
        // depois do primeiro carregamento o layout é do renderer (evita "voltar" com broadcast atrasado);
        // exceção: sessão movida de outro espaço para cá traz o layout do daemon
        setUi((s) => ({
          app: s.app
            ? {
                ...e.state,
                layout: mergeIncomingLayout(
                  s.app.layout,
                  e.state.layout,
                  new Set(s.app.panes.map((p) => p.id)),
                  new Set(e.state.panes.map((p) => p.id)),
                  // encaixe de flutuante ou painel de arquivo aberto pelo daemon (abrir_midia): a folha veio do daemon
                  arrivedFromOutside(s.app, e.state),
                ),
              }
            : e.state,
          connected: true,
        }))
        if (JSON.stringify(e.state.settings) !== JSON.stringify(prev?.settings)) applyAppearance(e.state.settings)
        if (JSON.stringify(e.state.settings.keybindings) !== JSON.stringify(prev?.settings.keybindings)) syncKeybindings(e.state.settings.keybindings)
        onStateArrived(prev?.panes ?? null)
        break
      }
      case 'pane.data':
        terminals.onData(e.paneId, e.data, e.seq)
        break
      case 'pane.image':
        terminals.onImage(e.paneId, e.image)
        break
      case 'pane.resync':
        terminals.resync(e.paneId)
        break
      case 'disconnected':
        setUi({ connected: false })
        break
      case 'reconnected':
        // daemon reiniciado (versão nova): o aviso antigo sai; se ainda valer, o hello manda de novo em seguida
        setUi({ connected: true, versionMismatch: null })
        terminals.reattachAll()
        break
      case 'version-mismatch':
        setUi({ versionMismatch: { daemon: e.daemon, app: e.app } })
        break
      case 'remote.state':
        setUi({ remoteState: { state: e.state, info: e.info } })
        break
      case 'file.changed':
        emitFileChanged(e.path, e.mtimeMs)
        break
      case 'team.changed':
        emitTeamChanged()
        break
      case 'machine':
        setUi(e.detail ? { machine: e.machine, machineDetail: e.detail } : { machine: e.machine })
        break
    }
  })
  window.gt.onMenu(runMenuAction)
  window.gt.onWorkspaceCommand((cmd) => {
    if (cmd.t === 'menu') runMenuAction(cmd.action)
    else if (cmd.t === 'open-file') void openFile(cmd.path, { line: cmd.line })
    else openFilePicker(cmd.root)
  })
  window.addEventListener('focus', () => markSeenIfLooking(getUi().focusedPaneId))
  startFocusSync()
  if (REMOTE) startMic()
  window.gt.onReveal((paneId) => revealPane(paneId))
  window.gt.onUpdate((s) => setUi({ update: s }))
  window.gt.updateStatus().then((s) => setUi({ update: s })).catch(() => {})
  window.gt
    .request<AppState>({ t: 'state.get' })
    .then((app) => {
      setUi((s) => ({ app: s.app ?? app, connected: true }))
      applyAppearance(getUi().app?.settings ?? app.settings)
      syncKeybindings((getUi().app?.settings ?? app.settings).keybindings)
      // instalação nova: sem agentes, abre o assistente
      if ((getUi().app?.accounts ?? app.accounts).length === 0) setUi({ modal: { kind: 'setup' } })
      window.gt.rendererReady()
      // primeira abertura na versão nova: retoma tudo e avisa
      if (UPDATED_TO) {
        const v = UPDATED_TO
        void resumeAll().then((n) => setUi({ updateNotice: updatedNotice(v, n) }))
      }
    })
    // o app ainda não montou: um erro comum não apareceria; a tela de conexão mostra o motivo
    .catch((e) => setUi({ bootError: errorMessage(e) }))
}

/** janela flutuante: um painel só; não grava layout nem dispara notificações/badge (a janela do espaço cuida) */
function bootFloat(paneId: string): void {
  setLayoutOwner(false)
  setUi({ focusedPaneId: paneId })
  startFocusSync()
  if (REMOTE) startMic()
  window.gt.onEvent((e) => {
    switch (e.t) {
      case 'state': {
        const prev = getUi().app
        setUi({ app: e.state, connected: true })
        if (JSON.stringify(e.state.settings) !== JSON.stringify(prev?.settings)) applyAppearance(e.state.settings)
        break
      }
      case 'pane.data':
        terminals.onData(e.paneId, e.data, e.seq)
        break
      case 'pane.image':
        terminals.onImage(e.paneId, e.image)
        break
      case 'pane.resync':
        terminals.resync(e.paneId)
        break
      case 'disconnected':
        setUi({ connected: false })
        break
      case 'reconnected':
        setUi({ connected: true })
        terminals.reattachAll()
        break
      case 'remote.state':
        setUi({ remoteState: { state: e.state, info: e.info } })
        break
      case 'file.changed':
        emitFileChanged(e.path, e.mtimeMs)
        break
      case 'team.changed':
        emitTeamChanged()
        break
    }
  })
  window.gt.onMenu(runMenuAction)
  window.addEventListener('focus', () => terminals.focus(paneId))
  window.gt
    .request<AppState>({ t: 'state.get' })
    .then((app) => {
      setUi((s) => ({ app: s.app ?? app, connected: true }))
      applyAppearance(getUi().app?.settings ?? app.settings)
    })
    // o app ainda não montou: um erro comum não apareceria; a tela de conexão mostra o motivo
    .catch((e) => setUi({ bootError: errorMessage(e) }))
}

if (view === 'reopen') {
  createRoot(document.getElementById('root')!).render(<ReopenWorkspaces />)
} else if (view === 'connect') {
  createRoot(document.getElementById('root')!).render(<ConnectWindow />)
} else if (view === 'recados') {
  createRoot(document.getElementById('root')!).render(<RecadosWindow />)
} else if (FLOAT_PANE) {
  bootFloat(FLOAT_PANE)
  createRoot(document.getElementById('root')!).render(<FloatView paneId={FLOAT_PANE} />)
} else {
  bootWorkspace()
  createRoot(document.getElementById('root')!).render(<App />)
}
