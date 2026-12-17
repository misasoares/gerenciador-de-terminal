import type { IBufferCell, IDisposable, Terminal } from '@xterm/xterm'
import { mediaKind, mediaUrl } from '../../shared/media'
import { parsePlaceholder, PLACEHOLDER, type TermImage } from '../../shared/term-images'
import { neighbours, placementsOf, type ImageCell, type Placement } from './image-cells'
import { baseName } from './file-model'
import { setUi } from './store'
import { REMOTE } from './view'

/** o id é único por imagem desenhada: como versão, faz o mesmo caminho com conteúdo novo recarregar */
export function imageSrc(i: TermImage): string {
  return i.path === null ? `data:image/png;base64,${i.png}` : mediaUrl(i.path, i.id, REMOTE?.key ?? null)
}

/** desenha as imagens do terminal por cima das células que o programa reservou para elas */
export class TerminalImages {
  private images = new Map<number, TermImage>()
  private layer = document.createElement('div')
  private shown = new Map<string, HTMLDivElement>()
  private frame = 0
  private subs: IDisposable[]

  constructor(
    private term: Terminal,
    private paneId: string,
  ) {
    this.layer.className = 'term-images'
    term.element?.querySelector('.xterm-screen')?.appendChild(this.layer)
    this.subs = [term.onRender(() => this.schedule()), term.onScroll(() => this.schedule()), term.onResize(() => this.schedule())]
  }

  add(image: TermImage): void {
    this.images.set(image.id, image)
    this.schedule()
  }

  dispose(): void {
    cancelAnimationFrame(this.frame)
    for (const s of this.subs) s.dispose()
    this.layer.remove()
  }

  private schedule(): void {
    if (this.images.size === 0 || this.frame) return
    this.frame = requestAnimationFrame(() => {
      this.frame = 0
      this.draw()
    })
  }

  private cells(): ImageCell[] {
    const buf = this.term.buffer.active
    const out: ImageCell[] = []
    let cell: IBufferCell | undefined
    for (let y = 0; y < this.term.rows; y++) {
      const line = buf.getLine(buf.viewportY + y)
      if (!line?.translateToString(true).includes(PLACEHOLDER)) continue
      for (let x = 0; x < this.term.cols; x++) {
        cell = line.getCell(x, cell)
        const at = cell && parsePlaceholder(cell.getChars())
        if (at) out.push({ id: at.high * 0x1000000 + cell!.getFgColor(), x, y, row: at.row, col: at.col })
      }
    }
    return out
  }

  private draw(): void {
    const box = this.layer.parentElement
    if (!box || box.clientWidth === 0) return
    const w = box.clientWidth / this.term.cols
    const h = box.clientHeight / this.term.rows
    const all = placementsOf(this.cells()).filter((p) => this.images.has(p.id))
    const keep = new Set<string>()
    const nth = new Map<number, number>()
    for (const p of all) {
      // a chave não leva a posição: ao rolar, o mesmo elemento só muda de lugar, sem recarregar
      const n = nth.get(p.id) ?? 0
      nth.set(p.id, n + 1)
      const key = `${p.id}:${n}`
      keep.add(key)
      const image = this.images.get(p.id)!
      const cols = image.cols || p.right
      const rows = image.rows || p.bottom
      const el = this.shown.get(key) ?? this.create(key, image)
      el.onclick = (ev) => this.open(ev, p, all)
      el.style.transform = `translate(${p.x * w}px, ${p.y * h}px)`
      el.style.width = `${cols * w}px`
      el.style.height = `${rows * h}px`
      el.style.clipPath = p.left === 0 && p.top === 0 && p.right >= cols && p.bottom >= rows ? '' : `inset(${p.top * h}px ${(cols - p.right) * w}px ${(rows - p.bottom) * h}px ${p.left * w}px)`
    }
    for (const [key, el] of this.shown) {
      if (keep.has(key)) continue
      el.remove()
      this.shown.delete(key)
    }
  }

  private create(key: string, image: TermImage): HTMLDivElement {
    const el = document.createElement('div')
    el.className = 'term-image'
    if (image.path) el.title = `${baseName(image.path)} · clique: ampliar · ⌘/Ctrl + clique: abrir ao lado`
    if (image.path && mediaKind(image.path) === 'video') this.fillVideo(el, image)
    else this.fillImage(el, image)
    // o clique é da imagem: não chega ao programa que captura o mouse nem começa uma seleção
    for (const t of ['mousedown', 'mouseup'] as const) el.addEventListener(t, (ev) => ev.stopPropagation())
    this.layer.appendChild(el)
    this.shown.set(key, el)
    return el
  }

  private missing(el: HTMLElement, text: string): void {
    el.classList.add('missing')
    el.textContent = text
  }

  /** primeiro quadro parado com ▶; quem toca é o dialog */
  private fillVideo(el: HTMLElement, image: TermImage): void {
    const video = document.createElement('video')
    video.muted = true
    video.preload = 'metadata'
    video.onerror = () => this.missing(el, `${baseName(image.path!)}: não dá para mostrar o vídeo`)
    video.src = `${imageSrc(image)}#t=0.1`
    const frame = document.createElement('div')
    frame.className = 'term-video'
    const play = document.createElement('span')
    play.textContent = '▶'
    frame.append(video, play)
    el.title = el.title.replace('ampliar', 'tocar')
    el.appendChild(frame)
  }

  private fillImage(el: HTMLElement, image: TermImage): void {
    const img = document.createElement('img')
    img.decoding = 'async'
    img.draggable = false
    img.alt = image.path ? baseName(image.path) : ''
    img.onerror = () => this.missing(el, image.path ? `${baseName(image.path)} não encontrada` : 'imagem inválida')
    img.src = imageSrc(image)
    el.appendChild(img)
  }

  private open(ev: MouseEvent, p: Placement, all: Placement[]): void {
    const image = this.images.get(p.id)!
    if ((ev.metaKey || ev.ctrlKey) && image.path) {
      const path = image.path
      void import('./actions').then((a) => a.openFile(path, { besideId: this.paneId }))
      return
    }
    const group = neighbours(all, p)
    setUi({ lightbox: { paneId: this.paneId, images: group.map((g) => this.images.get(g.id)!), index: group.indexOf(p) } })
  }
}
