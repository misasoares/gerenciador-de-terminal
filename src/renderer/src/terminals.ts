import { Terminal } from '@xterm/xterm'
import { SizeTracker } from './size-tracker'
import { FitAddon } from '@xterm/addon-fit'
import { WebLinksAddon } from '@xterm/addon-web-links'
import { fileLinkProvider } from './file-link-provider'
import '@xterm/xterm/css/xterm.css'
import { decideKey, SHIFT_ENTER_SEQUENCE } from './keys'
import { getUi, setUi, showError } from './store'
import { DEFAULT_SETTINGS, type TerminalSettings, type ThemeId } from '../../shared/settings'
import { THEMES } from './themes'
import { GLASS, REMOTE } from './view'
import { isCtrlV, pathsToType } from './paste-model'
import { acceptData } from './seq'
import { osc52Text } from './osc52'
import { PendingFocus } from './pending-focus'
import { TerminalImages } from './terminal-images'
import { noteKey } from './mic-capture'
import type { TermImage } from '../../shared/term-images'

interface Entry {
  term: Terminal
  fit: FitAddon
  el: HTMLDivElement
  images: TerminalImages
  state: 'idle' | 'attaching' | 'live'
  pending: string[]
  /** último tamanho mandado ao terminal por esta janela */
  size: SizeTracker
  /** seq do attach em vigor; dados de attach antigo (ex.: depois de ⌘R) são descartados */
  seq: number
}

// começa num valor único por carga do renderer: depois de ⌘R não colide com assinaturas antigas
let nextSeq = Date.now()

const BASE_OPTIONS = {
  scrollback: 10_000,
  cursorBlink: true,
  macOptionIsMeta: false, // ⌥ digita caracteres do layout (teclas mortas, ç, etc.)
  allowProposedApi: true,
  macOptionClickForcesSelection: true, // ⌥ + arrastar seleciona mesmo com o programa capturando o mouse (Linux/Windows: Shift)
}
let current: TerminalSettings = DEFAULT_SETTINGS
/** tema de terminal efetivo (o par do tema do app ou o fixado), resolvido em appearance.ts */
let currentTerminal: ThemeId = 'vscode-dark'
/** terminais encaixados em vidro: o fundo vem do painel (translúcido), o xterm não pinta o dele */
let currentGlass = false

function optionsFor(s: TerminalSettings, terminal: ThemeId, glass: boolean) {
  const theme = THEMES[terminal].xterm
  // flutuante com vidro: o fundo vem do CSS (translúcido); o terminal não pinta o dele
  if (GLASS || glass) return { fontFamily: s.fontFamily, fontSize: s.fontSize, lineHeight: s.lineHeight, theme: { ...theme, background: '#00000000' }, allowTransparency: true }
  return { fontFamily: s.fontFamily, fontSize: s.fontSize, lineHeight: s.lineHeight, theme }
}

class TerminalRegistry {
  private entries = new Map<string, Entry>()
  private pendingFocus = new PendingFocus()
  private tryFocus = (paneId: string): boolean => {
    const e = this.entries.get(paneId)
    if (!e || !e.el.isConnected) return false
    e.term.focus()
    return true
  }

  applySettings(s: TerminalSettings, terminal: ThemeId, glass = false): void {
    current = s
    currentTerminal = terminal
    currentGlass = glass
    document.documentElement.style.setProperty('--term-bg', THEMES[terminal].xterm.background ?? '#1e1e1e')
    for (const [id, e] of this.entries) {
      Object.assign(e.term.options, optionsFor(s, terminal, glass))
      this.fit(id)
    }
  }

  mount(paneId: string, container: HTMLElement): void {
    const e = this.ensure(paneId)
    container.appendChild(e.el)
    // voltou para a tela (ex.: encaixado depois de flutuar): a outra janela pode ter mudado o tamanho do terminal
    e.size.reset()
    this.pendingFocus.ready(paneId, this.tryFocus)
    requestAnimationFrame(() => {
      if (e.state === 'idle') void this.attach(paneId)
      else this.fit(paneId)
    })
  }

  unmount(paneId: string, container: HTMLElement): void {
    const e = this.entries.get(paneId)
    if (e && e.el.parentElement === container) container.removeChild(e.el)
  }

  fit(paneId: string): void {
    const e = this.entries.get(paneId)
    if (!e || e.state !== 'live' || !e.el.isConnected || e.el.clientWidth === 0) return
    e.fit.fit()
    if (!e.size.changed(e.term.cols, e.term.rows)) return
    window.gt.send({ t: 'pane.resize', paneId, cols: e.term.cols, rows: e.term.rows })
  }

  dispose(paneId: string): void {
    this.pendingFocus.clear(paneId)
    const e = this.entries.get(paneId)
    if (!e) return
    this.entries.delete(paneId)
    window.gt.send({ t: 'pane.detach', paneId })
    e.images.dispose()
    e.term.dispose()
    e.el.remove()
  }

  focus(paneId: string): void {
    this.pendingFocus.request(paneId, this.tryFocus)
  }

  onData(paneId: string, data: string, seq?: number): void {
    const e = this.entries.get(paneId)
    if (!e || !acceptData(e.seq, seq)) return
    if (e.state === 'live') e.term.write(data)
    else if (e.state === 'attaching') e.pending.push(data)
  }

  onImage(paneId: string, image: TermImage): void {
    this.entries.get(paneId)?.images.add(image)
  }

  reattachAll(): void {
    for (const id of this.entries.keys()) void this.attach(id)
  }

  /** o daemon pulou dados deste painel (pane.resync): refaz o attach para receber o retrato atual */
  resync(paneId: string): void {
    if (this.entries.has(paneId)) void this.attach(paneId)
  }

  private ensure(paneId: string): Entry {
    const found = this.entries.get(paneId)
    if (found) return found
    const el = document.createElement('div')
    el.className = 'term-host'
    const term = new Terminal({ ...BASE_OPTIONS, ...optionsFor(current, currentTerminal, currentGlass) })
    const fit = new FitAddon()
    term.loadAddon(fit)
    term.loadAddon(new WebLinksAddon((_ev, uri) => void window.gt.openExternal(uri)))
    term.registerLinkProvider(fileLinkProvider(term, paneId))
    term.open(el)
    term.attachCustomKeyEventHandler((ev) => {
      if (REMOTE && ev.type === 'keydown') noteKey(paneId)
      const d = decideKey(ev)
      if (d === 'send-shift-enter') window.gt.send({ t: 'pane.input', paneId, data: SHIFT_ENTER_SEQUENCE })
      // janela remota: o Claude de lá leria a área de transferência da máquina, não a do Mac
      if (REMOTE && d === 'xterm' && isCtrlV(ev)) {
        // sem isso o Chromium do Linux também cola pelo evento nativo: dois envios
        ev.preventDefault()
        if (ev.type === 'keydown') void remotePaste(term, paneId, () => window.gt.send({ t: 'pane.input', paneId, data: '\x16' }))
        return false
      }
      return d === 'xterm'
    })
    if (REMOTE) wireRemoteTransfer(term, el, paneId)
    term.parser.registerOscHandler(52, (data) => {
      const text = osc52Text(data)
      // só o terminal em uso copia: um programa em segundo plano não troca o que o usuário copiou
      if (text !== null && document.hasFocus() && getUi().focusedPaneId === paneId) window.gt.copyText(text).then(() => flashCopied(paneId), showError)
      return true
    })
    term.onData((data) => window.gt.send({ t: 'pane.input', paneId, data }))
    term.textarea?.addEventListener('focus', () => {
      setUi({ focusedPaneId: paneId })
      void import('./actions').then((a) => a.markSeenIfLooking(paneId))
    })
    const entry: Entry = { term, fit, el, images: new TerminalImages(term, paneId), state: 'idle', pending: [], size: new SizeTracker(), seq: 0 }
    this.entries.set(paneId, entry)
    return entry
  }

  private async attach(paneId: string): Promise<void> {
    const e = this.entries.get(paneId)
    if (!e) return
    e.state = 'attaching'
    e.pending = []
    const seq = ++nextSeq
    e.seq = seq
    const dims = e.el.isConnected && e.el.clientWidth > 0 ? e.fit.proposeDimensions() : undefined
    try {
      const { snapshot, images } = await window.gt.request<{ snapshot: string; images?: TermImage[] }>({ t: 'pane.attach', paneId, cols: dims?.cols, rows: dims?.rows, seq })
      if (e.seq !== seq) return // outro attach começou depois deste
      e.term.reset()
      if (dims?.cols && dims?.rows) e.term.resize(dims.cols, dims.rows)
      for (const i of images ?? []) e.images.add(i)
      e.term.write(snapshot)
      for (const d of e.pending) e.term.write(d)
      e.pending = []
      e.state = 'live'
      this.pendingFocus.ready(paneId, this.tryFocus)
      e.size.changed(e.term.cols, e.term.rows) // o attach já mandou este tamanho
      this.fit(paneId)
    } catch {
      if (e.seq === seq) e.state = 'idle' // painel morreu ou daemon caiu; tenta de novo no próximo mount/reconnect
    }
  }
}

export const terminals = new TerminalRegistry()

let copiedTimer: ReturnType<typeof setTimeout> | undefined
/** "copiado" no cabeçalho por um instante, para o usuário saber que o texto chegou ao computador dele */
function flashCopied(paneId: string): void {
  clearTimeout(copiedTimer)
  setUi({ copiedPaneId: paneId })
  copiedTimer = setTimeout(() => setUi({ copiedPaneId: null }), 1500)
}

/** "enviando…" no cabeçalho só se demorar: o colar de texto responde em milissegundos e não pisca */
function markUploading(paneId: string): () => void {
  const t = setTimeout(() => setUi({ uploadingPanes: [...getUi().uploadingPanes, paneId] }), 200)
  return () => {
    clearTimeout(t)
    setUi({ uploadingPanes: getUi().uploadingPanes.filter((p) => p !== paneId) })
  }
}

/** colar na janela remota: arquivo ou imagem vão para a máquina e o caminho de lá é colado; texto segue onText */
async function remotePaste(term: Terminal, paneId: string, onText: () => void): Promise<void> {
  const done = markUploading(paneId)
  try {
    const r = await window.gt.remotes.paste()
    if (r.kind === 'paths') term.paste(pathsToType(r.paths))
    else onText()
  } catch (e) {
    showError(e)
  } finally {
    done()
  }
}

/** janela remota: colar nativo (⌘V, Ctrl+Shift+V) e arquivos soltos sobre o terminal passam pelo envio à máquina */
function wireRemoteTransfer(term: Terminal, el: HTMLElement, paneId: string): void {
  // captura: chega antes do colar do xterm (na textarea, dentro de el)
  el.addEventListener(
    'paste',
    (ev) => {
      ev.preventDefault()
      ev.stopPropagation()
      const text = ev.clipboardData?.getData('text/plain') ?? ''
      void remotePaste(term, paneId, () => {
        if (text) term.paste(text)
      })
    },
    true,
  )
  el.addEventListener('dragover', (ev) => {
    if (ev.dataTransfer?.types.includes('Files')) ev.preventDefault()
  })
  el.addEventListener('drop', (ev) => {
    const files = [...(ev.dataTransfer?.files ?? [])]
    if (files.length === 0) return
    ev.preventDefault()
    ev.stopPropagation()
    const paths = files.map((f) => window.gt.pathForFile(f)).filter(Boolean)
    const done = markUploading(paneId)
    window.gt.remotes
      .upload(paths)
      .then((remote) => {
        term.paste(pathsToType(remote))
        term.focus()
      })
      .catch(showError)
      .finally(done)
  })
}
