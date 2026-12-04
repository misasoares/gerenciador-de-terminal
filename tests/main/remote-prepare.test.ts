import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { parsePrepareReply, PREPARE_SCRIPT, prepareCommand } from '../../src/main/remote/prepare'

const FAKE_DAEMON = `
const fs = require('fs'), net = require('net'), path = require('path')
const home = process.env.GT_HOME
fs.writeFileSync(path.join(home, 'env.json'), JSON.stringify(process.env))
const sock = path.join(home, 'daemon.sock')
try { fs.unlinkSync(sock) } catch {}
net.createServer((s) => s.on('data', () => s.write(JSON.stringify({ t: 'reply', id: 1, ok: true, result: { protocolVersion: 3, buildId: 'falso', appVersion: '9.9.9' } }) + '\\n'))).listen(sock, () => {
  fs.writeFileSync(path.join(home, 'daemon.lock'), String(process.pid))
})
setInterval(() => {}, 1000)
`

const homes: string[] = []
afterEach(() => {
  for (const h of homes.splice(0)) {
    for (const dev of ['misael']) {
      const lock = path.join(h, '.gerenciador-terminal', 'devs', dev, 'daemon.lock')
      try {
        process.kill(Number(fs.readFileSync(lock, 'utf8')), 'SIGKILL')
      } catch {
        // não subiu
      }
    }
    fs.rmSync(h, { recursive: true, force: true })
  }
})

/** HOME curto (o socket tem limite de ~104 caracteres) e um runtime falso que é o node deste processo */
function setup(): { home: string; rt: string } {
  const home = fs.mkdtempSync('/tmp/gtp-')
  homes.push(home)
  const rt = path.join(home, 'rt')
  fs.mkdirSync(path.join(rt, 'resources', 'app.asar', 'out', 'main'), { recursive: true })
  fs.writeFileSync(path.join(rt, 'gerenciador-de-terminal'), `#!/bin/sh\nexec '${process.execPath}' "$@"\n`, { mode: 0o755 })
  fs.writeFileSync(path.join(rt, 'resources', 'app.asar', 'out', 'main', 'daemon.js'), FAKE_DAEMON)
  return { home, rt }
}

function run(home: string, args: string[]): string {
  const r = spawnSync('sh', ['-s', '--', ...args], { input: PREPARE_SCRIPT, env: { HOME: home, PATH: '/usr/bin:/bin:/usr/sbin:/sbin' }, encoding: 'utf8', timeout: 30_000 })
  return r.stdout
}

describe('script de preparação', () => {
  it('sobe o daemon pelo runtime indicado e devolve o socket', () => {
    const { home, rt } = setup()
    const reply = parsePrepareReply(run(home, ['0.9.0', 'misael', rt]))
    expect(reply).toEqual({ ok: true, socket: `${home}/.gerenciador-terminal/devs/misael/daemon.sock`, started: true, version: `dev:${rt}`, pid: expect.any(Number) })
    const env = JSON.parse(fs.readFileSync(`${home}/.gerenciador-terminal/devs/misael/env.json`, 'utf8')) as Record<string, string>
    expect(env.GT_DEV).toBe('misael')
    expect(env.GT_HOME).toBe(`${home}/.gerenciador-terminal/devs/misael`)
    expect(env.GT_DEV_ROOT).toBe(`${home}/devs/misael`)
    expect(env.ELECTRON_RUN_AS_NODE).toBe('1')
  })

  it('na segunda vez não sobe outro', () => {
    const { home, rt } = setup()
    const first = parsePrepareReply(run(home, ['0.9.0', 'misael', rt]))
    const second = parsePrepareReply(run(home, ['0.9.0', 'misael', rt]))
    expect(second).toMatchObject({ ok: true, started: false, socket: (first as { socket: string }).socket, version: `dev:${rt}` })
  })

  it('recusa apelido inválido', () => {
    const { home } = setup()
    expect(parsePrepareReply(run(home, ['0.9.0', 'Misael']))).toMatchObject({ ok: false, reason: 'other' })
  })

  it.skipIf(process.arch === 'x64')('sem runtime e fora do x86_64 recusa pela arquitetura', () => {
    const { home } = setup()
    expect(parsePrepareReply(run(home, ['0.9.0', 'misael']))).toMatchObject({ ok: false, reason: 'arch' })
  })

  it('resposta sem JSON vira falha com o fim da saída', () => {
    expect(parsePrepareReply('lixo\n')).toEqual({ ok: false, reason: 'other', detail: 'lixo' })
    expect(parsePrepareReply('aviso do bash\n{"ok":false,"reason":"libs","detail":"libgtk-3.so.0 "}\n')).toEqual({ ok: false, reason: 'libs', detail: 'libgtk-3.so.0' })
  })

  it('aspas seguras', () => {
    expect(prepareCommand({ version: '0.9.0', dev: 'mi', runtime: "/x/a'b" })).toBe("sh -s -- '0.9.0' 'mi' '/x/a'\\''b'")
    expect(prepareCommand({ version: '0.9.0', dev: 'mi', runtime: null })).toBe("sh -s -- '0.9.0' 'mi' ''")
  })
})
