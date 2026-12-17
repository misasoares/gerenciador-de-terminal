import { describe, expect, it } from 'vitest'
import type { RecadoRecord } from '../../src/shared/recados'
import { mergeHistory } from '../../src/shared/recados-history'

const base = { conversa: 'r-1', kind: 'pedido' as const, text: 'Lançar 2h', error: null }
const sent = (id: string, at: number, over: Partial<RecadoRecord> = {}): RecadoRecord => ({ ...base, id, direction: 'enviado', paneId: 'pa', sessao: 'sessão 4 (checkout)', peer: { daemonId: 'B', name: 'victor', sessao: 'sessão 13 (AgenSuite)' }, state: 'na-fila', createdAt: at, ...over })
const got = (id: string, at: number, over: Partial<RecadoRecord> = {}): RecadoRecord => ({ ...base, id, direction: 'recebido', paneId: 'pb', sessao: 'sessão 13 (AgenSuite)', peer: { daemonId: 'A', name: 'WebOption', sessao: 'sessão 4 (checkout)' }, state: 'entregue', createdAt: at, ...over })
const merge = (a: RecadoRecord[], b: RecadoRecord[]) => mergeHistory([{ key: 'a', name: 'WebOption', records: a }, { key: 'b', name: 'victor', records: b }])

describe('mergeHistory', () => {
  it('os dois lados viram uma linha e vale o estado de quem recebeu', () => {
    expect(merge([sent('r-1', 10)], [got('r-1', 11)])).toEqual([
      { id: 'r-1', at: 10, de: 'WebOption, sessão 4 (checkout)', para: 'victor, sessão 13 (AgenSuite)', text: 'Lançar 2h', state: 'entregue', error: null, cancel: null },
    ])
  })

  it('mais novo primeiro; um lado só também aparece; avisos não', () => {
    const rows = merge([sent('r-1', 10), sent('r-3', 30, { state: 'falhou', error: 'nenhuma sessão "9"', peer: { daemonId: '', name: 'victor', sessao: '' } })], [got('r-2', 20), got('r-av', 40, { kind: 'aviso' })])
    expect(rows.map((r) => [r.id, r.state, r.para])).toEqual([
      ['r-3', 'falhou', 'victor'],
      ['r-2', 'entregue', 'victor, sessão 13 (AgenSuite)'],
      // quem recebeu está desconectado: pode já ter entrado
      ['r-1', 'incerto', 'victor, sessão 13 (AgenSuite)'],
    ])
  })

  it('cancelar só na fila, e na conexão que recebeu', () => {
    expect(merge([sent('r-1', 10)], [got('r-1', 11, { state: 'na-fila' })])[0].cancel).toEqual({ key: 'b' })
    // o destino está desconectado: não há onde cancelar
    expect(merge([sent('r-1', 10)], [])[0].cancel).toBeNull()
  })
})
