import { describe, expect, it } from 'vitest'
import { Relay } from '../../src/daemon/recados/relay'
import type { ServerMessage } from '../../src/shared/protocol'
import type { RelayOp, RelayReply } from '../../src/shared/recados'

const req: RelayOp = { op: 'contatos' }
const done: RelayReply = { ok: true, peer: { daemonId: 'B', name: 'victor' }, state: 'entregue', sessao: 'sessão 1' }
const no = (code: 'sem-destino' | 'recusado', motivo = code as string): RelayReply => ({ ok: false, code, motivo })

/** conexão falsa: responde na hora com `reply`, ou fica calada */
function conn(relay: Relay, reply: RelayReply | null) {
  const asked: string[] = []
  let close = () => {}
  relay.attach({
    send: (m: ServerMessage) => {
      if (m.t !== 'relay.request') return
      asked.push(m.id)
      if (reply) relay.settle(m.id, reply)
    },
    onClose: (fn) => { close = fn },
  })
  return { asked, close: () => close() }
}

describe('Relay', () => {
  it('sem app: responde na hora', async () => {
    expect(await new Relay({ timeoutMs: 1000 }).ask(req)).toEqual({ ok: false, code: 'sem-destino', motivo: 'o Gerenciador de Terminal não está aberto' })
  })

  it('o app mais novo não tem a conexão: passa ao outro', async () => {
    const r = new Relay({ timeoutMs: 1000 })
    const old = conn(r, done)
    const recent = conn(r, no('sem-destino'))
    expect(await r.ask(req)).toEqual(done)
    expect([recent.asked.length, old.asked.length]).toEqual([1, 1])
  })

  it('nenhum tem a conexão: vale o motivo do mais novo', async () => {
    const r = new Relay({ timeoutMs: 1000 })
    conn(r, no('sem-destino', 'velho'))
    conn(r, no('sem-destino', 'novo'))
    expect(await r.ask(req)).toMatchObject({ motivo: 'novo' })
  })

  it('recusado não passa ao próximo', async () => {
    const r = new Relay({ timeoutMs: 1000 })
    const old = conn(r, done)
    conn(r, no('recusado'))
    expect(await r.ask(req)).toMatchObject({ code: 'recusado' })
    expect(old.asked).toEqual([])
  })

  it('a conexão fecha ou o tempo passa: incerto, sem tentar outro app (pode ter chegado)', async () => {
    const r = new Relay({ timeoutMs: 30 })
    const old = conn(r, done)
    const recent = conn(r, null)
    const p = r.ask(req)
    recent.close()
    expect(await p).toMatchObject({ ok: false, code: 'incerto' })
    expect(old.asked).toEqual([])
    const r2 = new Relay({ timeoutMs: 30 })
    conn(r2, null)
    expect(await r2.ask(req)).toMatchObject({ ok: false, code: 'incerto' })
  })

  it('app que fechou sai da lista; resposta atrasada é ignorada', async () => {
    const r = new Relay({ timeoutMs: 1000 })
    const c = conn(r, done)
    expect(r.attached).toBe(true)
    c.close()
    expect(r.attached).toBe(false)
    expect(() => r.settle('nada', done)).not.toThrow()
  })
})
