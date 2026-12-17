import fs from 'node:fs'
import path from 'node:path'

/** conexão `de` pode mandar recados a `para` (chaves de conexão: 'local' ou o id) */
export interface RecadoPar {
  de: string
  para: string
}

/** quem pode mandar recado a quem; fica só neste computador, então nenhum daemon se autoriza sozinho */
export class RecadoAuth {
  constructor(private file: string) {}

  list(): RecadoPar[] {
    try {
      const r = JSON.parse(fs.readFileSync(this.file, 'utf8')) as { pares?: unknown }
      if (!Array.isArray(r.pares)) return []
      return r.pares.filter((p): p is RecadoPar => typeof p?.de === 'string' && typeof p?.para === 'string').map(({ de, para }) => ({ de, para }))
    } catch {
      return [] // ausente ou estragado: ninguém autorizado, o app pergunta de novo
    }
  }

  allowed(de: string, para: string): boolean {
    return this.list().some((p) => p.de === de && p.para === para)
  }

  allow(de: string, para: string): void {
    if (!this.allowed(de, para)) this.save([...this.list(), { de, para }])
  }

  revoke(de: string, para: string): void {
    this.save(this.list().filter((p) => p.de !== de || p.para !== para))
  }

  /** a conexão saiu do cadastro */
  forget(key: string): void {
    this.save(this.list().filter((p) => p.de !== key && p.para !== key))
  }

  private save(pares: RecadoPar[]): void {
    fs.mkdirSync(path.dirname(this.file), { recursive: true, mode: 0o700 })
    const tmp = `${this.file}.${process.pid}.tmp`
    fs.writeFileSync(tmp, JSON.stringify({ version: 1, pares }, null, 2) + '\n', { mode: 0o600 })
    fs.renameSync(tmp, this.file)
  }
}
