import { useEffect, useState } from 'react'
import type { DirListing } from '../../../shared/types'
import { addProjectFlow } from '../flows'
import { errorMessage } from '../api'
import { setUi } from '../store'
import { ModalFrame } from './ModalFrame'

/** janela remota: escolhe a pasta do projeto na máquina (o diálogo nativo só vê o disco do Mac) */
export function RemoteFolderPicker() {
  const [dir, setDir] = useState<DirListing | null>(null)
  const [error, setError] = useState<string | null>(null)

  const go = (p: string, fallback?: string) => {
    window.gt
      .request<DirListing>({ t: 'dir.list', path: p })
      .then((d) => {
        setDir(d)
        setError(null)
      })
      .catch((e) => (fallback ? go(fallback) : setError(errorMessage(e))))
  }
  useEffect(() => go('~/repos', '~'), [])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setUi({ modal: null })
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const close = () => setUi({ modal: null })
  const use = () => {
    if (!dir) return
    close()
    void addProjectFlow(dir.path)
  }

  return (
    <ModalFrame onClose={close} className="palette remote-folder" backdropClassName="palette-backdrop">
      <div className="remote-folder-head">
        <div className="remote-folder-title">Escolher pasta na máquina</div>
        <div className="remote-folder-path">{dir?.path ?? '…'}</div>
      </div>
      {error && <div className="palette-empty">{error}</div>}
      <div className="palette-list">
        {dir?.parent && (
          <div className="palette-item" onMouseDown={() => go(dir.parent!)}>
            ..
          </div>
        )}
        {dir?.entries.map((e) => (
          <div key={e.name} className="palette-item" onMouseDown={() => go(`${dir.path === '/' ? '' : dir.path}/${e.name}`)}>
            {e.name}
            {e.git && <span className="sb-tag">git</span>}
          </div>
        ))}
        {dir && dir.entries.length === 0 && <div className="palette-empty">nenhuma pasta aqui</div>}
      </div>
      <div className="modal-actions">
        <button onClick={close}>Cancelar</button>
        <button className="primary" disabled={!dir} onClick={use}>
          Usar esta pasta
        </button>
      </div>
    </ModalFrame>
  )
}
