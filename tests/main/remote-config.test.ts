import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { connId, connLabel, connPaths, DEV_NAME_RE, emptyRemotes, findConn, loadRemotes, saveRemotes, sshDest, type RemotesFile } from '../../src/main/remote/config'

const tmp = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'gt-rc-')))

const sample = (): RemotesFile => ({
  version: 1,
  dev: 'misael',
  machines: [{ id: 'm1', name: 'servidor', address: 'gt-x64', clients: [{ id: 'c1', name: 'Cliente A', user: 'web01' }] }],
  open: [],
})

describe('remotos.json', () => {
  it('arquivo ausente vira cadastro vazio', () => {
    expect(loadRemotes(path.join(tmp(), 'remotos.json'))).toEqual(emptyRemotes())
  })

  it('corrompido vira vazio e o original é guardado como remotos.json.ruim', () => {
    const f = path.join(tmp(), 'remotos.json')
    fs.writeFileSync(f, '{ isso não é json')
    expect(loadRemotes(f)).toEqual(emptyRemotes())
    expect(fs.readFileSync(`${f}.ruim`, 'utf8')).toBe('{ isso não é json')
  })

  it('grava e lê de volta, com modo 600', () => {
    const f = path.join(tmp(), 'remotos.json')
    saveRemotes(f, sample())
    expect(loadRemotes(f)).toEqual(sample())
    expect(fs.statSync(f).mode & 0o777).toBe(0o600)
  })

  it('connId é estável e tem 8 caracteres hex', () => {
    expect(connId('m1', 'c1')).toBe(connId('m1', 'c1'))
    expect(connId('m1', 'c1')).toMatch(/^[0-9a-f]{8}$/)
    expect(connId('m1', 'c2')).not.toBe(connId('m1', 'c1'))
  })

  it('caminhos cabem no limite do socket', () => {
    const home = tmp()
    const p = connPaths(home, 'abcd1234')
    expect(p.sock).toBe(path.join(home, 'r', 'abcd1234.sock'))
    expect(p.ctl).toBe(path.join(home, 'r', 'abcd1234.ctl'))
    expect(fs.statSync(p.dir).mode & 0o777).toBe(0o700)
    expect(connPaths(path.join(os.homedir(), '.gerenciador-terminal'), 'abcd1234').sock.length).toBeLessThan(104)
  })

  it('o usuário do cliente vale mesmo com Host do ssh_config', () => {
    const c = findConn(sample(), connId('m1', 'c1'))!
    expect(sshDest(c)).toEqual({ dest: 'web01@gt-x64' })
    expect(connLabel(c)).toBe('Cliente A · servidor')
    const withPort = sample()
    withPort.machines[0].port = 2222
    expect(sshDest(findConn(withPort, connId('m1', 'c1'))!)).toEqual({ dest: 'web01@gt-x64', port: 2222 })
    expect(findConn(sample(), 'nenhuma')).toBeNull()
  })

  it('apelido', () => {
    for (const ok of ['misael', 'dev-2', 'a']) expect(DEV_NAME_RE.test(ok)).toBe(true)
    for (const bad of ['Misael', '-x', 'a b', 'a'.repeat(33), '']) expect(DEV_NAME_RE.test(bad)).toBe(false)
  })
})
