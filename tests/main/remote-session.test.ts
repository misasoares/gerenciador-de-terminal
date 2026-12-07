import { describe, expect, it } from 'vitest'
import { openRemote, type RemoteSessionDeps } from '../../src/main/remote/session'
import type { WorkspaceSummary } from '../../src/shared/types'

const ws = (id: string, open: boolean, statuses: ('working' | 'idle' | 'your-turn')[] = []): WorkspaceSummary => ({
  id,
  name: id,
  open,
  sessions: statuses.length,
  attention: 0,
  tabs: [{ id: 't', name: 't', panes: statuses.map((status, i) => ({ id: `${id}-${i}`, label: 'x', status })) }],
  hidden: [],
  floating: [],
})

function deps(o: { ok: boolean; lists: WorkspaceSummary[][]; answer?: boolean }) {
  const log: string[] = []
  let ok = o.ok
  let timer: (() => void) | null = null
  const lists = [...o.lists]
  const d: RemoteSessionDeps = {
    start: async () => void log.push('start'),
    versionOk: () => ok,
    versions: () => ({ remote: '0.8.9', mine: '0.9.0' }),
    listWorkspaces: async () => (lists.length > 1 ? lists.shift()! : lists[0]),
    restartDaemon: async () => {
      log.push('restart')
      ok = true
    },
    openWindow: async (id) => void log.push(`open ${id}`),
    confirmRestart: async () => (log.push('ask'), o.answer ?? false),
    setTimer: (fn, ms) => {
      log.push(`timer ${ms}`)
      timer = fn
      return () => (timer = null)
    },
  }
  return { d, log, fire: async () => { const t = timer; timer = null; t?.(); await new Promise((r) => setTimeout(r, 0)) } }
}

describe('openRemote', () => {
  it('abre os espaços marcados como abertos', async () => {
    const { d, log } = deps({ ok: true, lists: [[ws('a', true), ws('b', false), ws('c', true)]] })
    await openRemote(d)
    expect(log).toEqual(['start', 'open a', 'open c'])
  })

  it('sem espaço aberto abre o principal', async () => {
    const { d, log } = deps({ ok: true, lists: [[ws('x', false)]] })
    await openRemote(d)
    expect(log).toEqual(['start', 'open principal'])
  })

  it('versão diferente sem sessões reinicia o daemon antes de abrir', async () => {
    const { d, log } = deps({ ok: false, lists: [[ws('principal', true)]] })
    await openRemote(d)
    expect(log).toEqual(['start', 'restart', 'open principal'])
  })

  it('versão diferente com sessões paradas pergunta e só reinicia com sim', async () => {
    const yes = deps({ ok: false, lists: [[ws('principal', true, ['idle'])]], answer: true })
    await openRemote(yes.d)
    expect(yes.log).toEqual(['start', 'ask', 'restart', 'open principal'])
  })

  it('responder agora não mantém o daemon antigo', async () => {
    const no = deps({ ok: false, lists: [[ws('principal', true, ['your-turn'])]], answer: false })
    await openRemote(no.d)
    expect(no.log).toEqual(['start', 'ask', 'open principal'])
  })

  it('versão diferente com sessão trabalhando espera e pergunta depois', async () => {
    const w = deps({ ok: false, lists: [[ws('principal', true, ['working'])], [ws('principal', true, ['working'])], [ws('principal', true, ['idle'])]], answer: true })
    await openRemote(w.d)
    expect(w.log).toEqual(['start', 'timer 30000', 'open principal'])
    await w.fire()
    expect(w.log.slice(3)).toEqual(['timer 30000'])
    await w.fire()
    expect(w.log.slice(4)).toEqual(['ask', 'restart'])
  })
})
