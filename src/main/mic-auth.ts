import fs from 'node:fs'
import path from 'node:path'

/** resposta do usuário, por conexão remota, a "as sessões de lá podem usar o microfone?"; fica só neste computador */
export class MicAuth {
  constructor(private file: string) {}

  /** null = ainda não respondeu */
  get(id: string): boolean | null {
    return this.load().get(id) ?? null
  }

  set(id: string, ok: boolean): void {
    this.save(this.load().set(id, ok))
  }

  /** volta a perguntar (ou a conexão saiu do cadastro) */
  forget(id: string): void {
    const all = this.load()
    if (all.delete(id)) this.save(all)
  }

  private load(): Map<string, boolean> {
    try {
      const r = JSON.parse(fs.readFileSync(this.file, 'utf8')) as { conexoes?: Record<string, unknown> }
      return new Map(Object.entries(r.conexoes ?? {}).filter((e): e is [string, boolean] => typeof e[1] === 'boolean'))
    } catch {
      return new Map() // ausente ou estragado: o app pergunta de novo
    }
  }

  private save(all: Map<string, boolean>): void {
    fs.mkdirSync(path.dirname(this.file), { recursive: true, mode: 0o700 })
    const tmp = `${this.file}.${process.pid}.tmp`
    fs.writeFileSync(tmp, JSON.stringify({ version: 1, conexoes: Object.fromEntries(all) }, null, 2) + '\n', { mode: 0o600 })
    fs.renameSync(tmp, this.file)
  }
}
