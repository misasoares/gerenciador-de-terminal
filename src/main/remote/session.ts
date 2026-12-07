import type { WorkspaceSummary } from '../../shared/types'
import { busySessions } from '../workspaces-model'
import { versionAction } from './version-action'

/** espera entre as conferências quando há sessão trabalhando e a versão do daemon remoto é outra */
export const VERSION_RECHECK_MS = 30_000

/** o fluxo de abrir uma conexão remota, sem Electron (as dependências vêm do index) */
export interface RemoteSessionDeps {
  /** conexão de serviço do contexto: start() faz o hello */
  start(): Promise<void>
  /** o hello bateu com a versão deste app? */
  versionOk(): boolean
  versions(): { remote: string; mine: string }
  listWorkspaces(): Promise<WorkspaceSummary[]>
  /** daemon.shutdown e espera o daemon novo responder */
  restartDaemon(): Promise<void>
  openWindow(wsId: string): Promise<void>
  confirmRestart(remote: string, mine: string): Promise<boolean>
  setTimer(fn: () => void, ms: number): () => void
}

const live = (list: WorkspaceSummary[]) => list.reduce((n, w) => n + w.sessions, 0)

/**
 * Liga o serviço, resolve a versão (regra escolhida pelo usuário: sem sessões reinicia; com sessões paradas pergunta;
 * com alguma trabalhando espera e confere a cada 30 s) e abre os espaços que estavam abertos, ou o principal.
 * Devolve como parar a espera.
 */
export async function openRemote(d: RemoteSessionDeps): Promise<{ stop(): void }> {
  await d.start()
  let list = await d.listWorkspaces()
  let cancel: (() => void) | null = null

  const decide = async (l: WorkspaceSummary[]): Promise<boolean> => {
    const act = versionAction({ compatible: d.versionOk(), liveSessions: live(l), workingSessions: busySessions(l) })
    if (act === 'restart') {
      await d.restartDaemon()
      return true
    }
    if (act === 'ask') {
      const v = d.versions()
      if (await d.confirmRestart(v.remote, v.mine)) {
        await d.restartDaemon()
        return true
      }
      return false
    }
    if (act === 'wait') cancel = d.setTimer(() => void recheck(), VERSION_RECHECK_MS)
    return false
  }
  const recheck = async () => {
    cancel = null
    const l = await d.listWorkspaces().catch(() => null)
    if (l) await decide(l).catch(() => {})
  }

  if (await decide(list)) list = await d.listWorkspaces()
  const open = list.filter((w) => w.open).map((w) => w.id)
  for (const id of open.length ? open : ['principal']) await d.openWindow(id)
  return { stop: () => (cancel as (() => void) | null)?.() }
}
