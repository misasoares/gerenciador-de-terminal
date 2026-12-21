import { randomUUID } from 'node:crypto'
import type { Conn } from './server'

export type MicConn = Pick<Conn, 'role' | 'focusedPaneId' | 'windowFocused' | 'send' | 'onClose'>

interface Recording {
  micId: string
  recorder: MicConn
  window: MicConn
}

/**
 * Leva o microfone da janela do usuário ao substituto do arecord de uma sessão remota. Uma gravação por vez.
 * Aqui só se escolhe a janela; quem decide se o microfone abre é a janela, no computador do usuário.
 */
export class MicBroker {
  private current: Recording | null = null

  constructor(private readonly conns: () => Iterable<MicConn>) {}

  open(recorder: MicConn, paneId: string): { micId: string } {
    if (this.current) throw new Error('microfone: já há uma gravação em andamento')
    const window = [...this.conns()].find((c) => c.role === 'app' && c.windowFocused === true && c.focusedPaneId === paneId)
    if (!window) throw new Error('microfone: nenhuma janela em foco neste painel')
    const micId = randomUUID()
    this.current = { micId, recorder, window }
    // os fechamentos conferem o micId: um atrasado não derruba a gravação seguinte
    recorder.onClose(() => {
      if (this.finish(micId)) window.send({ t: 'mic.stop', micId })
    })
    window.onClose(() => {
      if (this.finish(micId)) recorder.send({ t: 'mic.end', reason: 'a janela fechou' })
    })
    window.send({ t: 'mic.start', paneId, micId })
    return { micId }
  }

  audio(from: MicConn, micId: string, data: string): void {
    const r = this.current
    if (r?.micId === micId && r.window === from) r.recorder.send({ t: 'mic.audio', data })
  }

  end(from: MicConn, micId: string, reason: string | null): void {
    const r = this.current
    if (r?.micId === micId && r.window === from && this.finish(micId)) r.recorder.send({ t: 'mic.end', reason })
  }

  private finish(micId: string): boolean {
    if (this.current?.micId !== micId) return false
    this.current = null
    return true
  }
}
