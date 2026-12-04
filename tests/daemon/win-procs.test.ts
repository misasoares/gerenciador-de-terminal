import { describe, expect, it } from 'vitest'
import { etimeOf, normalizeWinArgs, parseWinProcs, snapshotWinProcs } from '../../src/daemon/platform/win-procs'
import { findAgent } from '../../src/daemon/platform/procs'
import { ipcPath } from '../../src/shared/ipc-path'
import { findGitBash } from '../../src/daemon/platform/shell'

describe('Windows: processos', () => {
  it('normaliza a linha de comando para os regex do ps', () => {
    expect(normalizeWinArgs('"C:\\Users\\x\\.local\\bin\\claude.exe" --resume abc')).toBe('claude --resume abc')
    expect(normalizeWinArgs('C:\\Windows\\System32\\cmd.exe')).toBe('cmd')
    expect(normalizeWinArgs('"C:\\Program Files\\nodejs\\node.exe" C:\\Users\\x\\AppData\\Roaming\\npm\\node_modules\\@openai\\codex\\bin\\codex.js --yolo')).toBe(
      'node C:/Users/x/AppData/Roaming/npm/node_modules/@openai/codex/bin/codex.js --yolo',
    )
    expect(normalizeWinArgs('"C:\\Program Files\\Git\\usr\\bin\\bash.exe" -il')).toBe('bash -il')
  })

  it('acha o claude e o codex na árvore com a linha normalizada', () => {
    const out = ['10\t1\t0\t0\t5\t"C:\\Program Files\\Git\\usr\\bin\\bash.exe" -il', '11\t10\t0\t0\t5\t"C:\\Users\\x\\.local\\bin\\claude.exe" --resume 1', ''].join('\r\n')
    const procs = parseWinProcs(out).map((p) => ({ pid: p.pid, ppid: p.ppid, stat: '+', args: p.args }))
    expect(findAgent(procs, 10)).toMatchObject({ agent: 'claude', proc: { pid: 11 } })
    const codex = parseWinProcs('20\t1\t0\t0\t1\tbash\n21\t20\t0\t0\t1\tnode C:\\npm\\node_modules\\@openai\\codex\\bin\\codex.js').map((p) => ({ ...p, stat: '+' }))
    expect(findAgent(codex, 20)?.agent).toBe('codex')
  })

  it('etime no formato do ps', () => {
    expect(etimeOf(5)).toBe('00:05')
    expect(etimeOf(3725)).toBe('01:02:05')
    expect(etimeOf(90061)).toBe('1-01:01:01')
  })

  it('named pipe derivado do caminho; idempotente; nada muda fora do Windows', () => {
    expect(ipcPath('C:\\Users\\x\\.gt\\daemon.sock', 'win32')).toBe('\\\\.\\pipe\\gt-C--Users-x-.gt-daemon.sock')
    expect(ipcPath('\\\\.\\pipe\\gt-abc', 'win32')).toBe('\\\\.\\pipe\\gt-abc')
    expect(ipcPath('/home/x/.gt/daemon.sock', 'linux')).toBe('/home/x/.gt/daemon.sock')
  })

  it('acha o Git Bash pelo git do PATH e ignora o bash do WSL', () => {
    const files = new Set(['D:\\Git\\cmd\\git.exe', 'D:\\Git\\bin\\bash.exe', 'C:\\Windows\\System32\\bash.exe'])
    expect(findGitBash({ PATH: 'C:\\Windows\\System32;D:\\Git\\cmd' }, (p) => files.has(p))).toBe('D:\\Git\\bin\\bash.exe')
    expect(findGitBash({ PATH: 'C:\\Windows\\System32' }, (p) => files.has(p))).toBeNull()
  })

  it.runIf(process.platform === 'win32')('snapshot real encontra o próprio processo', async () => {
    const procs = await snapshotWinProcs()
    const me = procs.find((p) => p.pid === process.pid)
    expect(me?.ppid).toBe(process.ppid)
    expect(me?.args).toMatch(/^node|^electron/)
  }, 20_000)
})
