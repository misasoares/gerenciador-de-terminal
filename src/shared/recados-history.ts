import type { RecadoRecord, RecadoState } from './recados'

/** uma linha da janela "Recados entre conexões" */
export interface RecadoRow {
  id: string
  at: number
  de: string
  para: string
  text: string
  state: RecadoState
  error: string | null
  /** conexão onde dá para cancelar; null = já saiu da fila ou o destino está desconectado */
  cancel: { key: string } | null
}

/** autorização de envio, com os nomes para mostrar */
export interface RecadoParView {
  de: string
  para: string
  deNome: string
  paraNome: string
}

export interface RecadosView {
  rows: RecadoRow[]
  pares: RecadoParView[]
}

const who = (name: string, sessao: string): string => (sessao ? `${name}, ${sessao}` : name)

/** junta os registros das conexões abertas: cada recado está nos dois lados, e quem recebeu sabe o estado certo */
export function mergeHistory(lists: { key: string; name: string; records: RecadoRecord[] }[]): RecadoRow[] {
  const rows = new Map<string, RecadoRow>()
  const add = (direction: RecadoRecord['direction']): void => {
    for (const l of lists) {
      for (const r of l.records) {
        // a falha que o aviso conta já está na linha do recado
        if (r.direction !== direction || r.kind === 'aviso') continue
        const here = who(l.name, r.sessao)
        const there = who(r.peer.name, r.peer.sessao)
        const sent = direction === 'enviado'
        rows.set(r.id, {
          id: r.id,
          at: rows.get(r.id)?.at ?? r.createdAt,
          de: sent ? here : there,
          para: sent ? there : here,
          text: r.text,
          // só quem recebeu sabe se a fila já andou; sem ele, "na fila" pode estar velho
          state: sent && r.state === 'na-fila' ? 'incerto' : r.state,
          error: r.error,
          cancel: !sent && r.state === 'na-fila' ? { key: l.key } : null,
        })
      }
    }
  }
  add('enviado')
  add('recebido')
  return [...rows.values()].sort((a, b) => b.at - a.at)
}
