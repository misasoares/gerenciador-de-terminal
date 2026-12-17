import { useCallback, useEffect, useState } from 'react'
import type { RecadoState } from '../../../shared/recados'
import type { RecadoRow, RecadosView } from '../../../shared/recados-history'
import { errorMessage } from '../api'

const STATE_TEXT: Record<RecadoState, string> = { 'na-fila': 'na fila', entregue: 'entregue', falhou: 'falhou', incerto: 'sem confirmação' }
const REFRESH_MS = 2000

const when = (at: number): string => new Date(at).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })

/** janela "Recados entre conexões": o que passou de uma conexão a outra e quem pode mandar */
export function RecadosWindow() {
  const [view, setView] = useState<RecadosView | null>(null)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(() => {
    window.gt.recados
      .get()
      .then((v) => {
        setView(v)
        setError(null)
      })
      .catch((e) => setError(errorMessage(e)))
  }, [])

  useEffect(() => {
    load()
    const t = setInterval(() => {
      if (!document.hidden) load()
    }, REFRESH_MS)
    return () => clearInterval(t)
  }, [load])

  const run = (p: Promise<unknown>) => void p.then(load, (e) => setError(errorMessage(e)))

  return (
    <div className="reopen recados-window">
      <h3>Recados entre conexões</h3>
      {error && <p className="modal-warn">{error}</p>}
      <div className="rw-list">
        {view?.rows.length === 0 && <p className="sb-dim">Nenhum recado ainda. Peça a um Claude: “manda pro usuário victor, sessão 13, …”</p>}
        {view?.rows.map((r) => (
          <Row key={r.id} r={r} onCancel={(key) => run(window.gt.recados.cancel(key, r.id))} />
        ))}
      </div>
      {!!view?.pares.length && (
        <div className="rw-pares">
          <h4>Quem pode mandar</h4>
          {view.pares.map((p) => (
            <div key={`${p.de}>${p.para}`} className="rw-par">
              <span>
                {p.deNome} → {p.paraNome}
              </span>
              <button onClick={() => run(window.gt.recados.revoke(p.de, p.para))}>Revogar</button>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

function Row({ r, onCancel }: { r: RecadoRow; onCancel(key: string): void }) {
  return (
    <div className="rw-row">
      <div className="rw-head">
        <span className="rw-who">
          {r.de} → {r.para}
        </span>
        <span className={`rw-state ${r.state}`}>{STATE_TEXT[r.state]}</span>
        <span className="sb-dim">{when(r.at)}</span>
        {r.cancel && <button onClick={() => onCancel(r.cancel!.key)}>Cancelar</button>}
      </div>
      <div className="rw-text">{r.text}</div>
      {r.error && <div className="rw-error">{r.error}</div>}
    </div>
  )
}
