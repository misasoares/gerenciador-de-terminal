import { useEffect, useState } from 'react'
import { bootView } from '../boot-model'
import { restartDaemonFlow } from '../flows'
import { useUi } from '../store'

/**
 * Tela enquanto o primeiro estado do daemon não chega. Depois de 5 s, ou com erro, mostra as ações:
 * tentar de novo derruba a conexão no processo principal (recarregar só a janela não destrava um socket preso).
 */
export function ConnectScreen() {
  const bootError = useUi((s) => s.bootError)
  const [since] = useState(() => Date.now())
  const [now, setNow] = useState(() => Date.now())
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 500)
    return () => clearInterval(t)
  }, [])
  const v = bootView({ ready: false, bootError, waitedMs: now - since })
  if (v.kind === 'app') return null

  const retry = async () => {
    setBusy(true)
    await window.gt.reconnect().catch(() => {})
    window.location.reload()
  }
  const restart = async () => {
    setBusy(true)
    const restarted = await restartDaemonFlow().catch(() => true)
    if (restarted) window.location.reload()
    else setBusy(false)
  }
  const showActions = v.kind === 'error' || v.slow

  return (
    <div className="connect-screen" role="status" aria-live="polite">
      {v.kind === 'error' ? (
        <>
          <div className="connect-title">Não consegui falar com o daemon</div>
          <div className="connect-detail">{v.message}</div>
        </>
      ) : (
        <div className="connect-title">{v.slow ? 'Ainda conectando ao daemon…' : 'Conectando ao daemon…'}</div>
      )}
      {showActions && (
        <div className="connect-actions">
          <button className="primary" disabled={busy} onClick={() => void retry()}>
            Tentar de novo
          </button>
          <button disabled={busy} onClick={() => void restart()}>
            Reiniciar daemon
          </button>
          <button onClick={() => window.close()}>Fechar janela</button>
        </div>
      )}
    </div>
  )
}
