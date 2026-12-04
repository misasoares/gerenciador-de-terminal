import { useState } from 'react'
import { remoteStateText, versionBannerText } from '../remote-model'
import { useUi } from '../store'
import { REMOTE } from '../view'

/** "0.9.0 · v3 · build" → "0.9.0" */
const appVersionOf = (described: string) => described.split(' · ')[0]

/** faixa da janela remota: reconectando (ou o erro da conexão) e o aviso de versão do daemon de lá */
export function RemoteBanner() {
  const rs = useUi((s) => s.remoteState)
  const vm = useUi((s) => s.versionMismatch)
  const panes = useUi((s) => s.app?.panes)
  const [busy, setBusy] = useState(false)
  if (!REMOTE) return null

  if (rs && rs.state.s !== 'connected' && rs.state.s !== 'idle') {
    const t = remoteStateText(rs.state, rs.info)
    const title = rs.state.s === 'error' ? t.title : `Reconectando a ${rs.info.machine}…`
    return (
      <div className={`remote-banner${rs.state.s === 'error' ? ' error' : ''}`} role="status">
        {title}
        {rs.state.s === 'error' && (
          <button className="st-btn" onClick={() => void window.gt.reconnect().catch(() => {})}>
            Tentar de novo
          </button>
        )}
      </div>
    )
  }

  if (vm) {
    const working = (panes ?? []).filter((p) => p.claude?.status === 'working' || p.claude?.status === 'needs-you').length
    const restart = async () => {
      setBusy(true)
      await window.gt.remotes.restartDaemon().catch(() => {})
      setBusy(false)
    }
    return (
      <div className="remote-banner" role="status">
        {versionBannerText(appVersionOf(vm.daemon), appVersionOf(vm.app), working)}
        {working === 0 && (
          <button className="st-btn" disabled={busy} onClick={() => void restart()}>
            {busy ? 'Reiniciando…' : 'Reiniciar'}
          </button>
        )}
      </div>
    )
  }
  return null
}
