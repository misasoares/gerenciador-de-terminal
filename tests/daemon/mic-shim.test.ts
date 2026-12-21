import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { Daemon } from '../../src/daemon/daemon'
import { installMicShim } from '../../src/daemon/mic-shim'
import { connectApp } from '../helpers/app-client'
import { opts } from '../helpers/daemon'
import { waitFor } from '../helpers/wait'

const FORMAT = ['-f', 'S16_LE', '-r', '16000', '-c', '1', '-t', 'raw']

function setup(name = 'home') {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'gt-s-')))
  const home = path.join(root, name)
  fs.mkdirSync(home)
  const command = path.join(home, 'node falso')
  fs.writeFileSync(command, '#!/bin/sh\necho "CLIENTE $ELECTRON_RUN_AS_NODE $1"\n', { mode: 0o755 })
  const base = { PATH: '/usr/bin:/bin', HOME: root }
  const env = installMicShim(home, { command, script: path.join(home, 'gt-mic.js') }, base)
  return { root, home, base, env, shim: path.join(home, 'mic', 'bin', 'arecord') }
}
const run = (s: ReturnType<typeof setup>, args: string[], env: Record<string, string> = s.env) => spawnSync(s.shim, args, { env, encoding: 'utf8', timeout: 4000 })

describe('substituto do arecord', () => {
  it('põe a pasta dele no início do PATH e esconde a placa, sem mexer no ambiente recebido', () => {
    const s = setup()
    expect(s.env.PATH).toBe(`${path.join(s.home, 'mic', 'bin')}:/usr/bin:/bin`)
    expect(fs.readFileSync(s.env.ALSA_CONFIG_PATH, 'utf8')).toBe('pcm.!default { type hw card 99 }\nctl.!default { type hw card 99 }\n')
    expect(s.base).toEqual({ PATH: '/usr/bin:/bin', HOME: s.root })
  })

  // a segunda pasta tem espaço e aspas: o caminho vai dentro do script
  it.each(['home', "it's dir"])('responde às três chamadas do Claude (%s)', async (name) => {
    const s = setup(name)
    expect(run(s, ['--version'])).toMatchObject({ status: 0, stdout: 'arecord: version 1.2.9 (gerenciador-terminal)\n' })
    expect(run(s, [...FORMAT, '-q', '-'])).toMatchObject({ status: 0, stdout: `CLIENTE 1 ${path.join(s.home, 'gt-mic.js')}\n` })
    const probe = spawn(s.shim, [...FORMAT, '/dev/null'], { env: s.env })
    await new Promise((r) => setTimeout(r, 300))
    expect(probe.exitCode).toBeNull()
    probe.kill()
  })

  // o /etc/profile do Debian faz PATH="/usr/local/bin:/usr/bin:…", sem aproveitar o herdado
  it.each([undefined, 'echo "do usuário"'])('sobrevive a um perfil que redefine o PATH (PROMPT_COMMAND herdado: %s)', (own) => {
    const s = setup("it's dir")
    fs.writeFileSync(path.join(s.root, '.bash_profile'), 'PATH=/usr/bin:/bin\n')
    const env = installMicShim(s.home, { command: '/x', script: '/y' }, { ...s.base, ...(own ? { PROMPT_COMMAND: own } : {}) })
    const r = spawnSync('/bin/bash', ['-il'], { env, encoding: 'utf8', timeout: 5000, input: 'command -v arecord\necho "PC=[$PROMPT_COMMAND]"\necho "P=$PATH"\n' })
    const lines = r.stdout.split('\n')
    expect(lines).toContain(s.shim)
    expect(lines).toContain(`PC=[${own ?? ''}]`)
    expect(lines).toContain(`P=${path.dirname(s.shim)}:/usr/bin:/bin`)
    if (own) expect(lines.filter((l) => l === 'do usuário').length).toBeGreaterThan(1)
  })

  it('outro uso vai para o arecord do sistema, com o som do sistema', () => {
    const s = setup()
    const sys = path.join(s.root, 'sys')
    fs.mkdirSync(sys)
    fs.writeFileSync(path.join(sys, 'arecord'), '#!/bin/sh\necho "SISTEMA $* [$ALSA_CONFIG_PATH]"\n', { mode: 0o755 })
    expect(run(s, ['-l'], { ...s.env, PATH: `${s.env.PATH}:${sys}` }).stdout).toBe('SISTEMA -l []\n')
  })

  it('sem arecord no sistema sai 127, sem se chamar de novo', () => {
    const s = setup()
    // pasta repetida no PATH, como o shell de login faz com ~/.local/bin
    const own = path.dirname(s.shim)
    expect(run(s, ['-l'], { ...s.env, PATH: `${own}:/bin:${own}` }).status).toBe(127)
  })
})

describe('ambiente dos painéis', () => {
  const alsaIn = async (extra: Parameters<typeof opts>[1]) => {
    const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'gt-s-')))
    const d = await Daemon.start(opts(home, extra))
    try {
      const app = await connectApp(path.join(home, 'd.sock'))
      const { paneId } = await app.client.request<{ paneId: string }>({ t: 'pane.create', cwd: home, accountId: null, cols: 80, rows: 24 })
      app.client.send({ t: 'pane.input', paneId, data: 'printf "[%s]\\n" "$ALSA_CONFIG_PATH" > alsa.tmp; mv alsa.tmp alsa\r' })
      const f = path.join(home, 'alsa')
      const v = await waitFor(() => fs.existsSync(f) && fs.readFileSync(f, 'utf8').trim())
      app.client.close()
      return { home, v }
    } finally {
      await d.stop(true)
    }
  }
  it('sem a opção mic (daemon local) nada muda', async () => {
    const { home, v } = await alsaIn({})
    expect(v).toBe('[]')
    expect(fs.existsSync(path.join(home, 'mic'))).toBe(false)
  })
  it('com a opção mic (daemon remoto) o painel recebe a configuração', async () => {
    const { home, v } = await alsaIn({ mic: { command: '/x', script: '/y' } })
    expect(v).toBe(`[${path.join(home, 'mic', 'asound.conf')}]`)
  })
})
