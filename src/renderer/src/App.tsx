import { AnimatePresence } from 'motion/react'
import { AttentionIsland } from './components/AttentionIsland'
import { ConnectScreen } from './components/ConnectScreen'
import { RemoteBanner } from './components/RemoteBanner'
import { ImageLightbox } from './components/ImageLightbox'
import { EmptyState } from './components/EmptyState'
import { HooksBanner } from './components/HooksBanner'
import { Modals } from './components/Modals'
import { NewSessionDialog } from './components/NewSessionDialog'
import { Sidebar } from './components/Sidebar'
import { StatusBar } from './components/StatusBar'
import { Workspace } from './components/Workspace'
import { addProjectFlow } from './flows'
import { useUi } from './store'
import { REMOTE } from './view'

export function App() {
  const ready = useUi((s) => s.app !== null)
  const hasProjects = useUi((s) => (s.app?.projects.length ?? 0) > 0)
  const newSession = useUi((s) => s.newSession)
  if (!ready) return <ConnectScreen />
  return (
    <div
      className="app"
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) e.preventDefault()
      }}
      onDrop={(e) => {
        const file = e.dataTransfer.files[0]
        // janela remota: a pasta arrastada é do Mac, não da máquina
        if (!file || REMOTE) return
        e.preventDefault()
        void addProjectFlow(window.gt.pathForFile(file))
      }}
    >
      <Sidebar />
      <main className="main">
        <RemoteBanner />
        <HooksBanner />
        <Workspace empty={<EmptyState hasProjects={hasProjects} />} onAddProject={(dir) => void addProjectFlow(dir)} />
        <StatusBar />
      </main>
      <AnimatePresence>{newSession && <NewSessionDialog key="new-session" req={newSession} />}</AnimatePresence>
      <Modals />
      <ImageLightbox />
      <AttentionIsland />
    </div>
  )
}
