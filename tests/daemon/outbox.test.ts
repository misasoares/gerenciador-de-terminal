import { afterEach, describe, expect, it, vi } from 'vitest'
import { Outbox, type OutboxSocket } from '../../src/daemon/outbox'
import type { ServerMessage } from '../../src/shared/protocol'

/** socket falso: guarda as linhas escritas e só "entrega ao kernel" quando o teste manda */
class FakeSock implements OutboxSocket {
  lines: string[] = []
  private queue: { bytes: number; cb?: (err?: Error | null) => void }[] = []
  bytesWritten = 0
  writableLength = 0
  destroyed = false
  write(data: string, cb?: (err?: Error | null) => void): boolean {
    const bytes = Buffer.byteLength(data)
    this.lines.push(data)
    this.bytesWritten += bytes
    this.writableLength += bytes
    this.queue.push({ bytes, cb })
    return true
  }
  destroy(): void {
    this.destroyed = true
  }
  /** entrega as n primeiras escritas pendentes (todas sem n) */
  entregar(n = Infinity): void {
    while (n-- > 0 && this.queue.length) {
      const w = this.queue.shift()!
      this.writableLength -= w.bytes
      w.cb?.(null)
    }
  }
  msgs(): ServerMessage[] {
    return this.lines.map((l) => JSON.parse(l))
  }
}

const dado = (paneId: string, bytes: number): ServerMessage => ({ t: 'pane.data', paneId, data: 'x'.repeat(bytes), seq: 1 })
const dadosDe = (s: FakeSock, paneId: string) => s.msgs().filter((m) => m.t === 'pane.data' && m.paneId === paneId)

describe('Outbox', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('escreve tudo enquanto a fila está baixa', () => {
    const s = new FakeSock()
    const o = new Outbox(s)
    o.send(dado('a', 10))
    o.send(dado('a', 10))
    o.send(dado('b', 10))
    expect(s.lines).toHaveLength(3)
    expect(o.mutedPanes()).toEqual([])
    o.dispose()
  })

  it('acima do limite pula pane.data e cala o painel; reply e file.changed continuam passando', () => {
    const s = new FakeSock()
    const o = new Outbox(s, { highWater: 1000 })
    o.send(dado('a', 1500))
    o.send(dado('a', 10))
    expect(dadosDe(s, 'a')).toHaveLength(1)
    expect(o.mutedPanes()).toEqual(['a'])
    o.send({ t: 'reply', id: 1, ok: true, result: null })
    o.send({ t: 'file.changed', path: '/x', mtimeMs: 1 })
    expect(s.msgs().map((m) => m.t)).toEqual(['pane.data', 'reply', 'file.changed'])
    o.dispose()
  })

  it('respostas grandes não contam para o limite', () => {
    const s = new FakeSock()
    const o = new Outbox(s, { highWater: 1000 })
    o.send({ t: 'reply', id: 1, ok: true, result: 'r'.repeat(5000) })
    o.send(dado('a', 10))
    expect(dadosDe(s, 'a')).toHaveLength(1)
    expect(o.mutedPanes()).toEqual([])
    o.dispose()
  })

  it('quando a fila baixa manda um pane.resync por painel calado e o estado novo', () => {
    const s = new FakeSock()
    const fresh: ServerMessage = { t: 'usage.alert', text: 'estado-novo' }
    const freshState = vi.fn(() => fresh)
    const o = new Outbox(s, { highWater: 1000, freshState })
    o.send(dado('a', 1500))
    o.send(dado('a', 10))
    o.send(dado('b', 10))
    o.send(dado('b', 10))
    o.send({ t: 'state', state: {} as never })
    expect(o.mutedPanes().sort()).toEqual(['a', 'b'])
    s.entregar()
    const ms = s.msgs()
    expect(ms.filter((m) => m.t === 'pane.resync' && m.paneId === 'a')).toHaveLength(1)
    expect(ms.filter((m) => m.t === 'pane.resync' && m.paneId === 'b')).toHaveLength(1)
    expect(ms.filter((m) => m.t === 'state')).toHaveLength(0)
    expect(ms).toContainEqual(fresh)
    expect(freshState).toHaveBeenCalledTimes(1)
    // entregar de novo não repete os avisos
    s.entregar()
    expect(s.msgs().filter((m) => m.t === 'pane.resync')).toHaveLength(2)
    expect(freshState).toHaveBeenCalledTimes(1)
    o.dispose()
  })

  it('painel calado só volta a receber dados depois do unmute', () => {
    const s = new FakeSock()
    const o = new Outbox(s, { highWater: 1000 })
    o.send(dado('a', 1500))
    o.send(dado('a', 10))
    s.entregar()
    expect(s.msgs().some((m) => m.t === 'pane.resync')).toBe(true)
    o.send(dado('a', 10))
    expect(dadosDe(s, 'a')).toHaveLength(1)
    o.unmute('a')
    expect(o.mutedPanes()).toEqual([])
    o.send(dado('a', 10))
    expect(dadosDe(s, 'a')).toHaveLength(2)
    o.dispose()
  })

  it('machine acima do limite só é descartado', () => {
    const s = new FakeSock()
    const o = new Outbox(s, { highWater: 1000 })
    o.send(dado('a', 1500))
    o.send({ t: 'machine', machine: {} as never })
    expect(s.msgs().filter((m) => m.t === 'machine')).toHaveLength(0)
    s.entregar()
    expect(s.msgs().filter((m) => m.t === 'machine')).toHaveLength(0)
    o.dispose()
  })

  it('sem progresso por 30 s derruba o socket; com progresso não derruba', () => {
    vi.useFakeTimers()
    const parado = new FakeSock()
    const o1 = new Outbox(parado)
    o1.send(dado('a', 10))
    vi.advanceTimersByTime(30_000 + 5_000)
    expect(parado.destroyed).toBe(true)

    const andando = new FakeSock()
    const o2 = new Outbox(andando)
    for (let i = 0; i < 10; i++) o2.send(dado('a', 10))
    for (let t = 0; t < 6; t++) {
      vi.advanceTimersByTime(10_000)
      andando.entregar(1)
    }
    expect(andando.destroyed).toBe(false)
    o1.dispose()
    o2.dispose()
  })

  it('fila vazia parada não derruba', () => {
    vi.useFakeTimers()
    const s = new FakeSock()
    const o = new Outbox(s)
    o.send(dado('a', 10))
    s.entregar()
    vi.advanceTimersByTime(120_000)
    expect(s.destroyed).toBe(false)
    o.dispose()
  })

  it('dispose para o temporizador e send em socket destruído não escreve', () => {
    vi.useFakeTimers()
    const s = new FakeSock()
    const o = new Outbox(s)
    o.send(dado('a', 10))
    o.dispose()
    vi.advanceTimersByTime(60_000)
    expect(s.destroyed).toBe(false)

    const s2 = new FakeSock()
    const o2 = new Outbox(s2)
    s2.destroyed = true
    o2.send(dado('a', 10))
    o2.send({ t: 'reply', id: 1, ok: true, result: null })
    expect(s2.lines).toHaveLength(0)
    o2.dispose()
  })
})
