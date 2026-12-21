import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { GitMonitor } from '../../src/daemon/git/monitor'
import { makeRepo, type TestRepo } from '../helpers/repo'
import { waitFor } from '../helpers/wait'

let repo: TestRepo | null = null
let mon: GitMonitor | null = null
afterEach(() => { mon?.stop(); mon = null; repo?.cleanup(); repo = null })

describe('GitMonitor', () => {
  it('lê o status ao rastrear e atualiza quando arquivos mudam', async () => {
    repo = makeRepo()
    mon = new GitMonitor(() => {}, { pollMs: 200, debounceMs: 20 })
    mon.track([repo.dir])
    await waitFor(() => mon!.get(repo!.dir)?.branch === 'main')
    expect(mon.get(repo.dir)?.changed).toBe(0)
    repo.write('a.txt', 'x')
    await waitFor(() => mon!.get(repo!.dir)?.changed === 1)
  })

  it('deixar de rastrear apaga o status', async () => {
    repo = makeRepo()
    mon = new GitMonitor(() => {}, { pollMs: 200, debounceMs: 20 })
    mon.track([repo.dir])
    await waitFor(() => mon!.get(repo!.dir))
    mon.track([])
    expect(mon.get(repo.dir)).toBeNull()
  })

  it('worktree sem painel não faz polling; abrir painel nela atualiza; sem foco, pausa; foco atualiza só as abertas', async () => {
    repo = makeRepo()
    const other = makeRepo()
    try {
      mon = new GitMonitor(() => {}, { pollMs: 100, debounceMs: 10 })
      mon.track([repo.dir, other.dir])
      await waitFor(() => mon!.get(repo!.dir) && mon!.get(other.dir))
      mon.setPriority([repo.dir], true)
      repo.write('a.txt', 'x')
      other.write('a.txt', 'x')
      await waitFor(() => mon!.get(repo!.dir)?.changed === 1)
      await new Promise((r) => setTimeout(r, 400))
      expect(mon.get(other.dir)?.changed).toBe(0) // sem painel: nada de polling
      mon.setPriority([repo.dir], false)
      await new Promise((r) => setTimeout(r, 300)) // o git status em curso termina
      repo.write('b.txt', 'x')
      await new Promise((r) => setTimeout(r, 400))
      expect(mon.get(repo.dir)?.changed).toBe(1) // sem foco: parado
      mon.setPriority([repo.dir], true)
      await waitFor(() => mon!.get(repo!.dir)?.changed === 2)
      await new Promise((r) => setTimeout(r, 300))
      expect(mon.get(other.dir)?.changed).toBe(0) // voltar ao foco não varre as fechadas
      mon.setPriority([repo.dir, other.dir], true) // abriu um painel nela
      await waitFor(() => mon!.get(other.dir)?.changed === 1)
    } finally {
      other.cleanup()
    }
  })

  it('worktree sem painel atualiza quando o .git muda (git add, commit)', async () => {
    repo = makeRepo()
    const other = makeRepo()
    try {
      mon = new GitMonitor(() => {}, { pollMs: 100, debounceMs: 10 })
      mon.track([repo.dir, other.dir])
      await waitFor(() => mon!.get(other.dir))
      mon.setPriority([repo.dir], true)
      await new Promise((r) => setTimeout(r, 200)) // watcher do .git pronto
      other.write('a.txt', 'x')
      other.git('add', 'a.txt')
      await waitFor(() => mon!.get(other.dir)?.changed === 1)
    } finally {
      other.cleanup()
    }
  })

  it('erro de git vira campo error, sem exceção', async () => {
    repo = makeRepo()
    mon = new GitMonitor(() => {}, { pollMs: 200, debounceMs: 20 })
    const fake = path.join(repo.root, 'nao existe')
    mon.track([fake])
    await waitFor(() => mon!.get(fake)?.error)
  })

  it('fetch sem remoto não gera erro', async () => {
    repo = makeRepo()
    mon = new GitMonitor(() => {}, { pollMs: 200, debounceMs: 20 })
    let calls = 0
    mon.startFetch(() => { calls++; return [repo!.dir] }, 60_000)
    await waitFor(() => calls > 0)
    await new Promise((r) => setTimeout(r, 300))
    expect(mon.fetchError(repo.dir)).toBeNull()
  })
})
