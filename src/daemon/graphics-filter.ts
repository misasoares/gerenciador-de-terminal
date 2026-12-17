import { encodeMark, markIndex, PLACEHOLDER, type TermImage } from '../shared/term-images'

/** o Claude só manda imagens se a versão do terminal começar com um nome que ele conhece */
export const TERMINAL_VERSION = 'ghostty gerenciador-terminal'
/** comando de imagem sem fim: larga em vez de guardar para sempre */
const MAX_HELD = 4 * 1024 * 1024
/** PNG recebido pela saída, em base64 */
const MAX_PNG = 16 * 1024 * 1024

const APC = '\x1b_G'
const ST = '\x1b\\'
const VERSION_QUERY = /^\x1b\[>0?q/
/** começos que ainda podem virar uma das sequências acima */
const PREFIXES = ['\x1b', '\x1b_', '\x1b[', '\x1b[>', '\x1b[>0']

export interface FilterResult {
  /** o que segue para o terminal */
  text: string
  /** o que o programa deve receber de volta */
  replies: string
  images: TermImage[]
}

/**
 * Lado "terminal" do protocolo gráfico do kitty, na saída de um painel: responde às perguntas, separa as imagens
 * e deixa as células reservadas invisíveis (a janela desenha a imagem por cima delas).
 */
export class GraphicsFilter {
  private held = ''
  private inCells = false
  private chunk: { keys: Map<string, string>; data: string } | null = null

  constructor(private fileExists: (p: string) => boolean) {}

  push(data: string): FilterResult {
    const r: FilterResult = { text: '', replies: '', images: [] }
    const s = this.held + data
    this.held = ''
    let from = 0
    for (;;) {
      const esc = s.indexOf('\x1b', from)
      if (esc < 0) {
        r.text += this.cells(s.slice(from))
        return r
      }
      r.text += this.cells(s.slice(from, esc))
      const rest = s.slice(esc, esc + 8)
      const q = rest.match(VERSION_QUERY)
      if (q) {
        r.replies += `\x1bP>|${TERMINAL_VERSION}${ST}`
        from = esc + q[0].length
      } else if (rest.startsWith(APC)) {
        const end = s.indexOf(ST, esc + APC.length)
        if (end < 0) {
          if (s.length - esc <= MAX_HELD) this.held = s.slice(esc)
          return r
        }
        this.command(s.slice(esc + APC.length, end), r)
        from = end + ST.length
      } else if (PREFIXES.includes(s.slice(esc))) {
        this.held = s.slice(esc)
        return r
      } else {
        r.text += this.cells('\x1b')
        from = esc + 1
      }
    }
  }

  /** liga o invisível ao entrar numa sequência de células e desliga ao sair, mesmo entre dois pedaços */
  private cells(s: string): string {
    if (!s || (!this.inCells && !s.includes(PLACEHOLDER))) return s
    let out = ''
    for (const ch of s) {
      const mark = this.inCells ? markIndex(ch.codePointAt(0)!) : undefined
      const cell = ch === PLACEHOLDER || (mark !== undefined && mark < 256)
      if (cell !== this.inCells) out += cell ? '\x1b[8m' : '\x1b[28m'
      this.inCells = cell
      out += cell && mark !== undefined ? encodeMark(mark) : ch
    }
    return out
  }

  private command(body: string, r: FilterResult): void {
    const semi = body.indexOf(';')
    const payload = semi < 0 ? '' : body.slice(semi + 1)
    const own = new Map((semi < 0 ? body : body.slice(0, semi)).split(',').map((kv) => [kv.slice(0, 1), kv.slice(2)] as const))
    const keys = this.chunk?.keys ?? own
    const data = (this.chunk?.data ?? '') + payload
    if (own.get('m') === '1') {
      // grande demais: segue lendo os pedaços, mas sem guardar (f=0 não vira imagem)
      this.chunk = data.length <= MAX_PNG ? { keys, data } : { keys: new Map(keys).set('f', '0'), data: '' }
      return
    }
    this.chunk = null
    const id = Number(keys.get('i') ?? 0)
    const action = keys.get('a') ?? 't'
    const byFile = keys.get('t') === 'f'
    const path = byFile ? Buffer.from(data, 'base64').toString('utf8') : null
    if (action === 'q') {
      const ok = path === null ? (keys.get('t') ?? 'd') === 'd' : this.fileExists(path)
      r.replies += `${APC}i=${id};${ok ? 'OK' : 'ENOENT:arquivo'}${ST}`
      return
    }
    // só o que o Claude usa: PNG (ou qualquer arquivo de imagem) em células reservadas
    if (action !== 'T' || keys.get('U') !== '1' || keys.get('f') !== '100' || !id) return
    if (path !== null && !/^(\/|[A-Za-z]:[\\/])/.test(path)) return
    if (path === null && ((keys.get('t') ?? 'd') !== 'd' || !data)) return
    r.images.push({ id, cols: Number(keys.get('c') ?? 0), rows: Number(keys.get('r') ?? 0), path, png: path === null ? data : null })
  }
}
