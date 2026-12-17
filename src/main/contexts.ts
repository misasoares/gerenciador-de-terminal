import type { BrowserWindow, IpcMainEvent, IpcMainInvokeEvent } from 'electron'
import type { WorkspaceSummary } from '../shared/types'
import type { DaemonLink } from './daemon-link'
import type { RemoteConnection } from './remote/connection'
import type { RecadoNames } from './recados/bridge'
import type { WindowManager } from './windows'

/** um daemon com que o app fala: o local ou o de uma conexão remota aberta */
export interface DaemonContext {
  /** 'local' ou o id da conexão */
  key: string
  /** null no local; "Cliente A · servidor" no remoto */
  label: string | null
  service: DaemonLink
  manager: WindowManager
  remote: RemoteConnection | null
  summary: WorkspaceSummary[]
  /** como o usuário chama esta conexão nos recados */
  recado: RecadoNames
}

export class Contexts {
  private map = new Map<string, DaemonContext>()

  constructor(readonly local: DaemonContext) {
    this.map.set(local.key, local)
  }

  get(key: string): DaemonContext | undefined {
    return this.map.get(key)
  }

  /** o local primeiro, os remotos na ordem em que abriram */
  all(): DaemonContext[] {
    return [...this.map.values()]
  }

  remotes(): DaemonContext[] {
    return this.all().filter((c) => c !== this.local)
  }

  add(c: DaemonContext): void {
    this.map.set(c.key, c)
  }

  remove(key: string): void {
    if (key === this.local.key) throw new Error('o contexto local não sai')
    this.map.delete(key)
  }

  /** dono da janela que mandou o IPC; a tela de reabrir e janelas desconhecidas caem no local */
  ofEvent(e: IpcMainEvent | IpcMainInvokeEvent): DaemonContext {
    for (const c of this.map.values()) if (c !== this.local && c.manager.owns(e)) return c
    return this.local
  }

  /** dono de uma janela (para menus e notificações) */
  ofWindow(win: BrowserWindow | null): DaemonContext {
    if (!win) return this.local
    for (const c of this.map.values()) if (c !== this.local && c.manager.windows().includes(win)) return c
    return this.local
  }
}
