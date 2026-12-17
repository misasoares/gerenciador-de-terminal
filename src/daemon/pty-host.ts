import fs from 'node:fs'
import * as pty from 'node-pty'
import { Terminal } from '@xterm/headless'
import { SerializeAddon } from '@xterm/addon-serialize'
import type { TermImage } from '../shared/term-images'
import { GraphicsFilter } from './graphics-filter'

export interface SpawnOptions {
  id: string
  shell: string
  args: string[]
  cwd: string
  cols: number
  rows: number
  env: Record<string, string>
}

export interface PtyHostEvents {
  data(id: string, data: string): void
  exit(id: string, code: number): void
  /** OSC 7 do shell (pasta atual, file://host/caminho) */
  cwd?(id: string, uri: string): void
  /** alguma janela mostra este painel? é ela quem responde às perguntas do programa (cor, recursos) */
  watched?(id: string): boolean
  /** o programa pôs uma imagem no terminal: chega antes do texto com as células dela */
  image?(id: string, image: TermImage): void
}

interface Entry {
  proc: pty.IPty
  term: Terminal
  ser: SerializeAddon
  /** mouse no formato SGR (?1006), que o SerializeAddon não põe no retrato */
  sgrMouse: boolean
  /** imagens que as células do painel podem citar; a janela as recebe de volta ao reconectar */
  images: Map<number, TermImage>
}

const SCROLLBACK = 10_000
const MAX_IMAGES = 1_000
/** PNGs guardados na memória por painel (imagens de arquivo só guardam o caminho) */
const MAX_PNG_IMAGES = 20

/** guarda as mais novas; as antigas já saíram do histórico do terminal */
function remember(images: Map<number, TermImage>, image: TermImage): void {
  images.delete(image.id)
  images.set(image.id, image)
  const pngs = [...images.values()].filter((i) => i.png !== null)
  for (const old of pngs.slice(0, Math.max(0, pngs.length - MAX_PNG_IMAGES))) images.delete(old.id)
  for (const id of images.keys()) {
    if (images.size <= MAX_IMAGES) break
    images.delete(id)
  }
}

export class PtyHost {
  private entries = new Map<string, Entry>()

  constructor(private events: PtyHostEvents) {}

  spawn(o: SpawnOptions): number {
    if (this.entries.has(o.id)) throw new Error(`terminal ${o.id} já existe`)
    const proc = pty.spawn(o.shell, o.args, { name: 'xterm-256color', cols: o.cols, rows: o.rows, cwd: o.cwd, env: o.env })
    const term = new Terminal({ cols: o.cols, rows: o.rows, scrollback: SCROLLBACK, allowProposedApi: true })
    const ser = new SerializeAddon()
    term.loadAddon(ser)
    const images = new Map<number, TermImage>()
    const entry: Entry = { proc, term, ser, images, sgrMouse: false }
    this.entries.set(o.id, entry)
    const graphics = new GraphicsFilter((p) => fs.existsSync(p))
    for (const final of ['h', 'l']) {
      term.parser.registerCsiHandler({ prefix: '?', final }, (params) => {
        if (params.includes(1006)) entry.sgrMouse = final === 'h'
        return false // o xterm também trata
      })
    }
    // o parser do espelho junta a sequência mesmo quando ela chega partida entre dois pedaços de saída
    term.parser.registerOscHandler(7, (uri) => {
      this.events.cwd?.(o.id, uri)
      return true
    })

    // só repassa depois que o espelho processou: serialize() == tudo que já foi emitido
    // sem janela, responde o espelho: senão o programa conclui que o terminal não tem os recursos
    term.onData((reply) => {
      if (this.events.watched && !this.events.watched(o.id)) proc.write(reply)
    })
    proc.onData((raw) => {
      const { text, replies, images: added } = graphics.push(raw)
      if (replies) proc.write(replies)
      for (const image of added) {
        remember(images, image)
        this.events.image?.(o.id, image)
      }
      if (text) term.write(text, () => this.events.data(o.id, text))
    })
    proc.onExit(({ exitCode }) => {
      term.write('', () => {
        this.entries.delete(o.id)
        term.dispose()
        this.events.exit(o.id, exitCode)
      })
    })
    return proc.pid
  }

  has(id: string): boolean {
    return this.entries.has(id)
  }

  pid(id: string): number | undefined {
    return this.entries.get(id)?.proc.pid
  }

  write(id: string, data: string): void {
    this.entries.get(id)?.proc.write(data)
  }

  resize(id: string, cols: number, rows: number): void {
    const e = this.entries.get(id)
    if (!e) return
    const c = Math.max(2, Math.floor(cols))
    const r = Math.max(1, Math.floor(rows))
    if (c === e.term.cols && r === e.term.rows) return
    e.proc.resize(c, r)
    e.term.resize(c, r)
  }

  serialize(id: string): string {
    const e = this.entries.get(id)
    if (!e) throw new Error(`terminal ${id} não existe`)
    // sem o formato, depois de reconectar a janela mandaria o mouse de um jeito que o programa não entende
    return e.ser.serialize({ scrollback: SCROLLBACK }) + (e.sgrMouse ? '\x1b[?1006h' : '')
  }

  images(id: string): TermImage[] {
    return [...(this.entries.get(id)?.images.values() ?? [])]
  }

  kill(id: string): void {
    try {
      this.entries.get(id)?.proc.kill()
    } catch {
      // já morreu
    }
  }

  killAll(): void {
    for (const id of [...this.entries.keys()]) this.kill(id)
  }
}
