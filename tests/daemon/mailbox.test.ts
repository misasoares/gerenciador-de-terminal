import { describe, expect, it, vi } from 'vitest'
import { Mailbox, MAILBOX_KEEP, type TeamMessage } from '../../src/daemon/team/mailbox'

const base = { from: 'p1', to: 'p2', fromName: 'lider', toName: 'dev-1', fromAgent: 'claude' as const, kind: 'equipe' as const, team: 'p1', body: 'oi', text: 'oi', interrupt: false }

function box(items: TeamMessage[] = []) {
  let t = 1000
  const onChange = vi.fn()
  const mb = new Mailbox(items, onChange, () => t++)
  return { mb, onChange }
}

describe('Mailbox', () => {
  it('enqueue grava na fila com id, createdAt e estado', () => {
    const { mb, onChange } = box()
    const m = mb.enqueue(base)
    expect(m).toMatchObject({ state: 'na-fila', deliveredAt: null, error: null, createdAt: 1000 })
    expect(m.id).toBeTruthy()
    expect(mb.queued('p2')).toEqual([m])
    expect(onChange).toHaveBeenCalledTimes(1)
  })

  it('enqueue guarda a equipe e o corpo como vieram', () => {
    const { mb } = box()
    expect(mb.enqueue({ ...base, team: 'L1', body: 'só o corpo' })).toMatchObject({ team: 'L1', body: 'só o corpo' })
  })

  it('next devolve a interrupção antes de uma mensagem comum mais antiga', () => {
    const { mb } = box()
    mb.enqueue({ ...base, text: 'comum' })
    const urgente = mb.enqueue({ ...base, text: 'urgente', interrupt: true })
    expect(mb.next('p2')?.id).toBe(urgente.id)
    expect(mb.next('p9')).toBeNull()
  })

  it('markDelivered tira da fila e grava deliveredAt', () => {
    const { mb, onChange } = box()
    const a = mb.enqueue(base)
    const b = mb.enqueue({ ...base, text: 'segunda' })
    onChange.mockClear()
    mb.markDelivered(a.id)
    expect(mb.queued('p2').map((m) => m.id)).toEqual([b.id])
    expect(mb.all().find((m) => m.id === a.id)).toMatchObject({ state: 'entregue', deliveredAt: 1002 })
    expect(mb.next('p2')?.id).toBe(b.id)
    expect(onChange).toHaveBeenCalledTimes(1)
  })

  it("failAll marca só as na-fila do destinatário com o motivo", () => {
    const { mb } = box()
    const a = mb.enqueue(base)
    const outro = mb.enqueue({ ...base, to: 'p3' })
    const feita = mb.enqueue(base)
    mb.markDelivered(feita.id)
    mb.failAll('p2', 'demitido')
    expect(mb.all().find((m) => m.id === a.id)).toMatchObject({ state: 'falhou', error: 'demitido' })
    expect(mb.all().find((m) => m.id === outro.id)?.state).toBe('na-fila')
    expect(mb.all().find((m) => m.id === feita.id)?.state).toBe('entregue')
    expect(mb.queued('p2')).toEqual([])
  })

  it('com 600 entregues guarda 500 e nunca descarta uma na-fila', () => {
    const { mb } = box()
    const fila = mb.enqueue({ ...base, to: 'p9' })
    for (let i = 0; i < 600; i++) mb.markDelivered(mb.enqueue(base).id)
    const entregues = mb.all().filter((m) => m.state === 'entregue')
    expect(entregues).toHaveLength(MAILBOX_KEEP)
    expect(mb.queued('p9').map((m) => m.id)).toEqual([fila.id])
  })

  describe('recado de outra conexão (externo)', () => {
    const ext = { ...base, from: null, kind: 'externo' as const, team: null }
    function clock() {
      const c = { t: 0, failed: [] as string[] }
      const mb = new Mailbox([], () => {}, () => c.t)
      mb.onFail = (m) => c.failed.push(`${m.id}: ${m.error}`)
      return { c, mb }
    }

    it('enqueue respeita o id dado', () => {
      expect(clock().mb.enqueue({ ...ext, id: 'r-1' }).id).toBe('r-1')
    })

    it('vence na hora certa e avisa uma vez', () => {
      const { c, mb } = clock()
      mb.enqueue({ ...ext, id: 'r-1', expiresAt: 600_000 })
      c.t = 599_999
      mb.expire()
      expect(mb.queued('p2')).toHaveLength(1)
      c.t = 600_000
      mb.expire()
      mb.expire()
      expect(c.failed).toEqual(['r-1: a sessão ficou ocupada por mais de 10 minutos'])
      expect(mb.queued('p2')).toEqual([])
    })

    it('next ignora vencida mesmo sem expire (o computador dormiu); sem validade nunca vence', () => {
      const { c, mb } = clock()
      mb.enqueue({ ...ext, id: 'r-1', expiresAt: 10 })
      c.t = 11
      expect(mb.next('p2')).toBeNull()
      mb.enqueue({ ...ext, id: 'r-2' })
      c.t = 1e12
      expect(mb.next('p2')?.id).toBe('r-2')
    })

    it('cancel só tira da fila', () => {
      const { c, mb } = clock()
      mb.enqueue({ ...ext, id: 'r-1' })
      mb.enqueue({ ...ext, id: 'r-2' })
      mb.markDelivered('r-2')
      expect(mb.cancel('r-1', 'cancelado por você')).toBe(true)
      expect(mb.cancel('r-2', 'cancelado por você')).toBe(false)
      expect(mb.cancel('r-9', 'cancelado por você')).toBe(false)
      expect(c.failed).toEqual(['r-1: cancelado por você'])
    })

    it('durante a colagem não vence nem é cancelado: já está sendo digitado', () => {
      const { c, mb } = clock()
      mb.enqueue({ ...ext, id: 'r-1', expiresAt: 10 })
      mb.hold('r-1')
      c.t = 11
      mb.expire()
      expect(mb.cancel('r-1', 'x')).toBe(false)
      expect(c.failed).toEqual([])
      mb.release('r-1')
      mb.expire()
      expect(c.failed).toHaveLength(1)
    })

    it('failAll também avisa', () => {
      const { c, mb } = clock()
      mb.enqueue({ ...ext, id: 'r-1' })
      mb.failAll('p2', 'sessão encerrada')
      expect(c.failed).toEqual(['r-1: sessão encerrada'])
    })
  })
})
