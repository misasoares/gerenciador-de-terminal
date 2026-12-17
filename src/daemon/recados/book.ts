import type { RecadoRecord } from '../../shared/recados'

/** registros guardados por daemon; os mais antigos saem */
export const BOOK_KEEP = 500

/** recados que passaram por este daemon, dos dois sentidos: responde, evita repetir e monta o histórico */
export class RecadoBook {
  constructor(private items: RecadoRecord[], private onChange: () => void) {}

  add(r: RecadoRecord): void {
    this.items.push(r)
    if (this.items.length > BOOK_KEEP) this.items = this.items.slice(-BOOK_KEEP)
    this.onChange()
  }

  get(id: string): RecadoRecord | null {
    return this.items.find((r) => r.id === id) ?? null
  }

  update(id: string, patch: Partial<Omit<RecadoRecord, 'id'>>): void {
    const r = this.get(id)
    if (!r) return
    Object.assign(r, patch)
    this.onChange()
  }

  /** pedido e respostas da conversa, por hora; avisos não contam */
  conversation(conversa: string): RecadoRecord[] {
    return this.items.filter((r) => r.conversa === conversa && r.kind !== 'aviso').sort((a, b) => a.createdAt - b.createdAt)
  }

  /** para persistir */
  all(): RecadoRecord[] {
    return this.items
  }
}
