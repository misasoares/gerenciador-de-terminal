import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { classifySshError, controlArgs, forwardArgs, masterArgs, runArgs, systemSsh } from '../../src/main/remote/ssh'

const t = { dest: 'web01@gt-x64' }

describe('argumentos do ssh', () => {
  it('mestre leva as opções fixas, o log e a porta', () => {
    const a = masterArgs(t, '/r/x.ctl', '/r/x.log')
    for (const x of ['-M', '-N', '-f', '-E', '/r/x.log', '-S', '/r/x.ctl', 'BatchMode=yes', 'StrictHostKeyChecking=accept-new', 'ServerAliveInterval=5', 'ServerAliveCountMax=2', 'StreamLocalBindUnlink=yes'])
      expect(a).toContain(x)
    expect(a.at(-1)).toBe('web01@gt-x64')
    expect(a).not.toContain('-p')
    const p = masterArgs({ ...t, port: 2222 }, '/r/x.ctl', '/r/x.log')
    expect(p.slice(p.indexOf('-p'), p.indexOf('-p') + 2)).toEqual(['-p', '2222'])
  })

  it('controle e repasse usam o socket de controle', () => {
    expect(controlArgs(t, '/r/x.ctl', 'check')).toEqual(['-S', '/r/x.ctl', '-O', 'check', 'web01@gt-x64'])
    expect(controlArgs(t, '/r/x.ctl', 'exit')).toEqual(['-S', '/r/x.ctl', '-O', 'exit', 'web01@gt-x64'])
    expect(forwardArgs(t, '/r/x.ctl', '/r/x.sock', '/home/web01/d.sock', 'forward')).toEqual(['-S', '/r/x.ctl', '-O', 'forward', '-L', '/r/x.sock:/home/web01/d.sock', 'web01@gt-x64'])
    expect(forwardArgs(t, '/r/x.ctl', '/r/x.sock', '/home/web01/d.sock', 'cancel')[3]).toBe('cancel')
  })

  it('comando pelo mestre', () => {
    const a = runArgs(t, '/r/x.ctl', 'sh -s -- a')
    expect(a.slice(0, 2)).toEqual(['-S', '/r/x.ctl'])
    expect(a).toContain('BatchMode=yes')
    expect(a.slice(-2)).toEqual(['web01@gt-x64', 'sh -s -- a'])
  })
})

describe('classifySshError', () => {
  it('classifica os erros do ssh', () => {
    expect(classifySshError('web01@192.168.255.26: Permission denied (publickey,password).')).toBe('auth')
    expect(classifySshError('Received disconnect from 192.168.255.26 port 22:2: Too many authentication failures\nDisconnected from 192.168.255.26 port 22')).toBe('auth')
    expect(classifySshError('ssh: Could not resolve hostname x: nodename nor servname provided, or not known')).toBe('unreachable')
    expect(classifySshError('ssh: connect to host 10.0.0.1 port 22: Connection refused')).toBe('unreachable')
    expect(classifySshError('ssh: connect to host 10.0.0.1 port 22: Operation timed out')).toBe('unreachable')
    expect(classifySshError('ssh: connect to host 10.0.0.1 port 22: Connection timed out')).toBe('unreachable')
    expect(classifySshError('ssh: connect to host 10.0.0.1 port 22: No route to host')).toBe('unreachable')
    expect(classifySshError('ssh: connect to host 10.0.0.1 port 22: Network is unreachable')).toBe('unreachable')
    expect(classifySshError('@@@ WARNING: REMOTE HOST IDENTIFICATION HAS CHANGED! @@@')).toBe('hostkey-changed')
    expect(classifySshError('Host key verification failed.')).toBe('hostkey-changed')
    expect(classifySshError('qualquer outra coisa')).toBe('other')
  })
})

describe('systemSsh', () => {
  const oldPath = process.env.PATH
  afterEach(() => {
    process.env.PATH = oldPath
  })

  it('resolve mesmo com filho segurando a saída', async () => {
    const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'gt-ssh-')))
    fs.writeFileSync(path.join(dir, 'ssh'), '#!/bin/sh\n(sleep 5 &)\ncat\necho ok\n', { mode: 0o755 })
    process.env.PATH = `${dir}:${oldPath}`
    const t0 = Date.now()
    const r = await systemSsh.exec(['qualquer'], { stdin: 'entrada\n' })
    expect(Date.now() - t0).toBeLessThan(2000)
    expect(r).toEqual({ code: 0, stdout: 'entrada\nok\n', stderr: '' })
  })

  it('tempo esgotado mata o ssh', async () => {
    const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'gt-ssh-')))
    fs.writeFileSync(path.join(dir, 'ssh'), '#!/bin/sh\nexec sleep 30\n', { mode: 0o755 })
    process.env.PATH = `${dir}:${oldPath}`
    const r = await systemSsh.exec([], { timeoutMs: 200 })
    expect(r.code).toBeNull()
  })
})
