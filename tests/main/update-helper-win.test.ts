import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const HELPER = path.resolve(__dirname, '../../resources/update-helper.ps1')

/** pasta com espaço, como %LOCALAPPDATA%\Programs\Gerenciador de Terminal */
function fixture(installerExit: number) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'gt helper win '))
  const dir = path.join(root, 'Programs', 'Gerenciador de Terminal')
  const upd = path.join(root, 'updates')
  fs.mkdirSync(dir, { recursive: true })
  fs.mkdirSync(upd, { recursive: true })
  const exe = path.join(dir, 'Gerenciador de Terminal.exe')
  fs.writeFileSync(exe, '')
  // instalador de mentira: anota os argumentos e sai com o código pedido
  const setup = path.join(upd, '0.2.0', 'setup falso.cmd')
  fs.mkdirSync(path.dirname(setup))
  fs.writeFileSync(setup, `@echo off\r\necho %*> "${path.join(upd, 'installer-args')}"\r\nexit /b ${installerExit}\r\n`)
  // abrir de mentira: anota o exe e confirma como o app novo faria (só se GT_TEST_GOOD)
  const launch = path.join(root, 'launch.ps1')
  fs.writeFileSync(
    launch,
    `param($exe)\r\nAdd-Content -LiteralPath '${path.join(upd, 'launched')}' -Value $exe\r\nif ($env:GT_TEST_GOOD) { Set-Content -LiteralPath (Join-Path '${upd}' ('ok-' + $env:GT_TEST_GOOD)) -Value x }\r\n`,
  )
  return { exe, dir, upd, setup, launch }
}

function run(f: ReturnType<typeof fixture>, appPid: number, env: Record<string, string>): Promise<number> {
  return new Promise((resolve) => {
    const p = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', HELPER, 'win-setup', String(appPid), f.exe, f.setup, f.upd, '0.2.0', '0.1.0'], {
      env: { ...process.env, GT_HELPER_LAUNCH: f.launch, GT_HELPER_WAIT_OK: '3', GT_HELPER_WAIT_EXIT: '3', ...env },
      stdio: 'ignore',
    })
    p.on('exit', (code) => resolve(code ?? -1))
  })
}

const deadPid = async (): Promise<number> => {
  const p = spawn(process.execPath, ['-e', ''])
  await new Promise((r) => p.on('exit', r))
  return p.pid!
}
const read = (f: string) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8').trim() : null)

describe.skipIf(process.platform !== 'win32')('update-helper.ps1 (Windows)', () => {
  it('espera o app sair, instala em silêncio na mesma pasta, reabre e confirma', async () => {
    const f = fixture(0)
    expect(await run(f, await deadPid(), { GT_TEST_GOOD: '0.2.0' })).toBe(0)
    expect(read(path.join(f.upd, 'installer-args'))).toBe(`--updated /S /D=${f.dir}`)
    expect(read(path.join(f.upd, 'launched'))).toBe(f.exe)
    expect(fs.existsSync(path.join(f.upd, 'failed.json'))).toBe(false)
    expect(fs.existsSync(path.join(f.upd, 'ok-0.2.0'))).toBe(false)
    expect(read(path.join(f.upd, 'helper.log'))).toMatch(/ok: 0\.2\.0$/)
  }, 30_000)

  it('instalador falha: marca failed.json e reabre a versão que está lá', async () => {
    const f = fixture(2)
    expect(await run(f, await deadPid(), {})).toBe(1)
    expect(JSON.parse(read(path.join(f.upd, 'failed.json'))!)).toMatchObject({ from: '0.1.0', to: '0.2.0' })
    expect(read(path.join(f.upd, 'launched'))).toBe(f.exe)
  }, 30_000)

  it('o app não fecha a tempo: desiste sem instalar', async () => {
    const f = fixture(0)
    const alive = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 20000)'])
    try {
      expect(await run(f, alive.pid!, {})).toBe(1)
    } finally {
      alive.kill()
    }
    expect(fs.existsSync(path.join(f.upd, 'installer-args'))).toBe(false)
    expect(fs.existsSync(path.join(f.upd, 'failed.json'))).toBe(true)
  }, 30_000)
})
