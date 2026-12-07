import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { buildPaneEnv } from '../../src/daemon/panes'
import { PtyHost } from '../../src/daemon/pty-host'
import { OSC7_PROMPT_COMMAND, osc7ToWinPath, paneShell, withOsc7 } from '../../src/daemon/platform/shell'
import { waitFor } from '../helpers/wait'

const BASH = 'D:\\Arquivos de Programas\\Git\\usr\\bin\\bash.exe'

describe('Windows: pasta do shell pelo OSC 7', () => {
  it('converte o $PWD do Git Bash em caminho do Windows', () => {
    expect(osc7ToWinPath('file://Misa/d/Documentos/MS Labs/microfone-externo', BASH, 'C:\\T')).toBe('D:\\Documentos\\MS Labs\\microfone-externo')
    expect(osc7ToWinPath('file://Misa/c', BASH, 'C:\\T')).toBe('C:\\')
    expect(osc7ToWinPath('file://Misa/d/Ação x', BASH, 'C:\\T')).toBe('D:\\Ação x')
    expect(osc7ToWinPath('file://Misa/tmp/a', BASH, 'C:\\T')).toBe('C:\\T\\a')
    expect(osc7ToWinPath('file://Misa/usr/share', BASH, 'C:\\T')).toBe('D:\\Arquivos de Programas\\Git\\usr\\share')
    expect(osc7ToWinPath('file://Misa/etc', 'C:\\Git\\bin\\bash.exe', 'C:\\T')).toBe('C:\\Git\\etc')
    expect(osc7ToWinPath('file://h/d/100%', BASH, 'C:\\T')).toBe('D:\\100%')
    expect(osc7ToWinPath('lixo', BASH, 'C:\\T')).toBeNull()
  })

  it('PROMPT_COMMAND: põe o OSC 7 antes do que já existia, sem repetir', () => {
    expect(withOsc7(undefined)).toBe(OSC7_PROMPT_COMMAND)
    expect(withOsc7('history -a')).toBe(`${OSC7_PROMPT_COMMAND}; history -a`)
    expect(withOsc7(withOsc7('history -a'))).toBe(`${OSC7_PROMPT_COMMAND}; history -a`)
  })

  it.runIf(process.platform === 'win32')('Git Bash de verdade: o cd chega ao daemon', async () => {
    const { shell, args } = paneShell()
    expect(shell).toMatch(/bash\.exe$/i)
    const a = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'gt cwd ')))
    const b = path.join(a, 'outra pasta ç')
    fs.mkdirSync(b)
    const seen: string[] = []
    const host = new PtyHost({ data: () => {}, exit: () => {}, cwd: (_id, uri) => seen.push(osc7ToWinPath(uri, shell, os.tmpdir()) ?? 'null') })
    host.spawn({ id: 'p', shell, args, cwd: a, cols: 80, rows: 24, env: buildPaneEnv(process.env) })
    try {
      await waitFor(() => seen.length > 0, 15_000)
      expect(seen.at(-1)!.toLowerCase()).toBe(a.toLowerCase())
      host.write('p', "cd 'outra pasta ç'\r")
      await waitFor(() => seen.at(-1)!.toLowerCase() === b.toLowerCase(), 15_000)
    } finally {
      host.killAll()
    }
  }, 40_000)
})
