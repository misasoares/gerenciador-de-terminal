import fs from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { backoffMs, RemoteConnection, type ConnState } from '../../src/main/remote/connection'
import { PREPARE_SCRIPT } from '../../src/main/remote/prepare'
import type { SshResult, SshRunner } from '../../src/main/remote/ssh'
import type { Conn } from '../../src/main/remote/config'

const conn: Conn = { id: 'abcd1234', machine: { id: 'm', name: 'servidor', address: 'gt-x64', clients: [] }, client: { id: 'c', name: 'Cliente A', user: 'web01' } }
const REMOTE_SOCK = '/home/web01/.gerenciador-terminal/devs/misael/daemon.sock'
const okReply = JSON.stringify({ ok: true, socket: REMOTE_SOCK, started: true, version: '0.9.0', pid: 42 })

const dirs: string[] = []
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true })
})

type Rule = (args: string[], o?: { stdin?: string | Buffer }) => Partial<SshResult> | Promise<Partial<SshResult>>

/** ssh falso: registra cada chamada; o mestre "sobe" ao ser chamado e o -O check responde conforme ele */
function fake(over: { master?: Rule; prepare?: Rule; forward?: Rule } = {}) {
  const calls: { kind: string; args: string[]; stdin?: string | Buffer }[] = []
  let masterUp = false
  const kindOf = (a: string[]) => (a.includes('-M') ? 'master' : a.includes('check') ? 'check' : a.includes('exit') ? 'exit' : a.includes('forward') ? 'forward' : 'run')
  const ssh: SshRunner = {
    async exec(args, o) {
      const kind = kindOf(args)
      calls.push({ kind, args, stdin: o?.stdin })
      const done = (r: Partial<SshResult>): SshResult => ({ code: 0, stdout: '', stderr: '', ...r })
      if (kind === 'check') return done({ code: masterUp ? 0 : 255 })
      if (kind === 'exit') {
        masterUp = false
        return done({})
      }
      if (kind === 'master') {
        const r = done((await over.master?.(args, o)) ?? {})
        if (r.code === 0) masterUp = true
        return r
      }
      if (kind === 'forward') return done((await over.forward?.(args, o)) ?? {})
      return done((await over.prepare?.(args, o)) ?? { stdout: okReply + '\n' })
    },
  }
  return { ssh, calls, setMaster: (v: boolean) => (masterUp = v) }
}

function make(ssh: SshRunner) {
  const dir = fs.mkdtempSync('/tmp/gtc-')
  dirs.push(dir)
  const paths = { sock: path.join(dir, 'x.sock'), ctl: path.join(dir, 'x.ctl'), log: path.join(dir, 'x.log') }
  const c = new RemoteConnection({ conn, dev: 'misael', version: '0.9.0', runtime: null, paths, ssh })
  const states: ConnState['s'][] = []
  c.onState((s) => states.push(s.s))
  return { c, paths, states }
}

describe('RemoteConnection', () => {
  it('sequência na ordem: mestre, preparação, repasse', async () => {
    const f = fake()
    const { c, paths, states } = make(f.ssh)
    await expect(c.ensure()).resolves.toBe(paths.sock)
    expect(f.calls.map((x) => x.kind)).toEqual(['check', 'master', 'run', 'forward'])
    const run = f.calls.find((x) => x.kind === 'run')!
    expect(run.stdin).toBe(PREPARE_SCRIPT)
    expect(run.args.at(-1)).toBe("sh -s -- '0.9.0' 'misael' ''")
    expect(f.calls.find((x) => x.kind === 'forward')!.args).toContain(`${paths.sock}:${REMOTE_SOCK}`)
    expect(states).toEqual(['connecting', 'preparing', 'forwarding', 'connected'])
    expect(c.state).toEqual({ s: 'connected', socket: paths.sock })
  })

  it('apaga o socket local antes do repasse', async () => {
    let existed: boolean | null = null
    const f = fake({ forward: () => ((existed = fs.existsSync(paths.sock)), {}) })
    const { c, paths } = make(f.ssh)
    fs.writeFileSync(paths.sock, 'velho')
    await c.ensure()
    expect(existed).toBe(false)
  })

  it('ensure concorrente faz uma sequência só', async () => {
    const f = fake({ prepare: () => new Promise((r) => setTimeout(() => r({ stdout: okReply }), 50)) })
    const { c, paths } = make(f.ssh)
    const r = await Promise.all([c.ensure(), c.ensure(), c.ensure()])
    expect(r).toEqual([paths.sock, paths.sock, paths.sock])
    expect(f.calls.filter((x) => x.kind === 'master')).toHaveLength(1)
  })

  it('mestre vivo e socket presente: não refaz nada', async () => {
    const f = fake()
    const { c, paths } = make(f.ssh)
    await c.ensure()
    fs.writeFileSync(paths.sock, '') // o repasse de verdade cria o socket local
    f.calls.length = 0
    await expect(c.ensure()).resolves.toBe(paths.sock)
    expect(f.calls.map((x) => x.kind)).toEqual(['check'])
  })

  it('erro de chave não agenda nova tentativa', async () => {
    const f = fake({ master: () => (fs.writeFileSync(paths.log, 'web01@gt-x64: Permission denied (publickey).\n'), { code: 255 }) })
    const { c, paths } = make(f.ssh)
    await expect(c.ensure()).rejects.toThrow()
    expect(c.state).toMatchObject({ s: 'error', kind: 'auth', retryInMs: null })
  })

  it('queda de rede agenda nova tentativa', async () => {
    const f = fake({ master: () => ({ code: 255, stderr: 'ssh: connect to host gt-x64 port 22: Connection refused' }) })
    const { c } = make(f.ssh)
    await expect(c.ensure()).rejects.toThrow()
    expect(c.state).toMatchObject({ s: 'error', kind: 'unreachable', retryInMs: 1000 })
    await expect(c.ensure()).rejects.toThrow()
    expect(c.state).toMatchObject({ retryInMs: 2000 })
  })

  it('preparação com bibliotecas faltando vira erro com a lista', async () => {
    const f = fake({ prepare: () => ({ stdout: JSON.stringify({ ok: false, reason: 'libs', detail: 'libgtk-3.so.0 ' }) }) })
    const { c } = make(f.ssh)
    await expect(c.ensure()).rejects.toThrow()
    expect(c.state).toEqual({ s: 'error', kind: 'libs', detail: 'libgtk-3.so.0', retryInMs: null })
  })

  it('disconnect encerra o mestre e apaga o socket local', async () => {
    const f = fake()
    const { c, paths } = make(f.ssh)
    await c.ensure()
    fs.writeFileSync(paths.sock, '')
    await c.disconnect()
    expect(f.calls.at(-1)!.kind).toBe('exit')
    expect(fs.existsSync(paths.sock)).toBe(false)
    expect(c.state).toEqual({ s: 'idle' })
  })

  it('backoffMs', () => expect([0, 1, 2, 3, 4, 9].map(backoffMs)).toEqual([1000, 2000, 4000, 8000, 15000, 15000]))

  it('depois de invalidate, com o mestre vivo, só roda a preparação de novo', async () => {
    const f = fake()
    const { c, paths } = make(f.ssh)
    await c.ensure()
    fs.writeFileSync(paths.sock, '')
    f.calls.length = 0
    c.invalidate()
    await expect(c.ensure()).resolves.toBe(paths.sock)
    expect(f.calls.map((x) => x.kind)).toEqual(['check', 'run'])
    f.calls.length = 0
    await c.ensure()
    expect(f.calls.map((x) => x.kind)).toEqual(['check'])
  })
})
