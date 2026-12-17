import { useEffect, useRef, useState } from 'react'
import { AnimatePresence } from 'motion/react'
import { openFile } from '../actions'
import { mediaKind } from '../../../shared/media'
import { baseName } from '../file-model'
import { setUi, useUi, type Lightbox } from '../store'
import { imageSrc } from '../terminal-images'
import { terminals } from '../terminals'
import { ImageView } from './MediaView'
import { ModalFrame } from './ModalFrame'

/** imagem do terminal em tamanho grande; ← → passam pelas do mesmo bloco, Esc volta ao terminal */
export function ImageLightbox() {
  const lightbox = useUi((s) => s.lightbox)
  return <AnimatePresence>{lightbox && <Box key="lightbox" {...lightbox} />}</AnimatePresence>
}

function Box({ paneId, images, index }: Lightbox) {
  const root = useRef<HTMLDivElement>(null)
  const [i, setI] = useState(index)
  const [fit, setFit] = useState(true)
  const [broken, setBroken] = useState(false)
  const image = images[i]
  useEffect(() => root.current?.focus(), [])
  const close = () => {
    setUi({ lightbox: null })
    terminals.focus(paneId)
  }
  const go = (d: 1 | -1) => {
    const next = i + d
    if (next < 0 || next >= images.length) return
    setI(next)
    setFit(true)
    setBroken(false)
  }
  return (
    <ModalFrame className="lightbox" onClose={close}>
      <div
        ref={root}
        tabIndex={-1}
        className="lightbox-body"
        onKeyDown={(e) => {
          // no vídeo, as setas avançam e voltam o tempo
          if (e.key !== 'Escape' && e.target instanceof HTMLVideoElement) return
          if (e.key === 'Escape') close()
          else if (e.key === 'ArrowLeft') go(-1)
          else if (e.key === 'ArrowRight') go(1)
          else return
          e.preventDefault()
          e.stopPropagation()
        }}
      >
        <div className="lightbox-bar">
          <span className="file-name" title={image.path ?? undefined}>{image.path ? baseName(image.path) : 'Imagem'}</span>
          {images.length > 1 && (
            <span className="gallery-nav">
              <button className="st-btn" title="Anterior · ←" disabled={i === 0} onClick={() => go(-1)}>‹</button>
              <span className="file-path">{i + 1} / {images.length}</span>
              <button className="st-btn" title="Próxima · →" disabled={i === images.length - 1} onClick={() => go(1)}>›</button>
            </span>
          )}
          <span className="ph-spacer" />
          {image.path && (
            <button
              className="st-btn"
              onClick={() => {
                close()
                void openFile(image.path!, { besideId: paneId })
              }}
            >
              Abrir ao lado
            </button>
          )}
          <button className="ph-close" title="Fechar · Esc" onClick={close}>✕</button>
        </div>
        {broken ? (
          <div className="pane-dead"><div className="pane-dead-title">Não dá para mostrar este arquivo</div></div>
        ) : image.path && mediaKind(image.path) === 'video' ? (
          <div key={image.id} className="media-box media-video">
            <video src={imageSrc(image)} controls autoPlay onError={() => setBroken(true)} />
          </div>
        ) : (
          <ImageView key={image.id} src={imageSrc(image)} fit={fit} onFitChange={setFit} alignTop={false} onError={() => setBroken(true)} />
        )}
      </div>
    </ModalFrame>
  )
}
