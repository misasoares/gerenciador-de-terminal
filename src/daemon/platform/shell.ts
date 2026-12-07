import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const isFile = (p: string): boolean => {
  try {
    return fs.statSync(p).isFile()
  } catch {
    return false
  }
}

/**
 * bash do Git for Windows. Os comandos que o app digita nos painéis (aspas simples, "$(cat …)",
 * command -v) são POSIX, e o próprio Claude Code no Windows exige o Git Bash, então ele está lá.
 * Ordem: o caminho que o Claude Code usa (CLAUDE_CODE_GIT_BASH_PATH), instalações padrão e o git do PATH.
 * Nunca o System32\bash.exe: é o do WSL.
 */
export function findGitBash(env: NodeJS.ProcessEnv = process.env, exists: (p: string) => boolean = isFile): string | null {
  const candidates: string[] = []
  if (env.CLAUDE_CODE_GIT_BASH_PATH) candidates.push(env.CLAUDE_CODE_GIT_BASH_PATH)
  for (const base of [env.ProgramFiles, env['ProgramFiles(x86)'], env.ProgramW6432, env.LOCALAPPDATA && path.win32.join(env.LOCALAPPDATA, 'Programs')]) {
    if (base) candidates.push(path.win32.join(base, 'Git', 'bin', 'bash.exe'))
  }
  // git.exe no PATH: <Git>\cmd\git.exe ou <Git>\bin\git.exe ou <Git>\mingw64\bin\git.exe
  for (const dir of (env.Path ?? env.PATH ?? '').split(';')) {
    if (!dir || !exists(path.win32.join(dir, 'git.exe'))) continue
    let root = dir
    for (let i = 0; i < 3; i++) {
      const bash = path.win32.join(root, 'bin', 'bash.exe')
      if (exists(bash)) {
        candidates.push(bash)
        break
      }
      root = path.win32.dirname(root)
    }
  }
  return candidates.find((c) => exists(c)) ?? null
}

/** shell dos painéis e argumentos (login + interativo, como o zsh -il do mac) */
export function paneShell(platform: NodeJS.Platform = process.platform, env: NodeJS.ProcessEnv = process.env): { shell: string; args: string[] } {
  if (platform === 'win32') {
    const bash = findGitBash(env)
    if (bash) {
      // <Git>\bin\bash.exe é só um lançador do <Git>\usr\bin\bash.exe: o bash real fica como o processo do painel
      // (árvore de processos igual à do mac; o MSYSTEM que o lançador poria vem do buildPaneEnv)
      const real = path.win32.join(path.win32.dirname(path.win32.dirname(bash)), 'usr', 'bin', 'bash.exe')
      return { shell: /\\bin\\bash\.exe$/i.test(bash) && !/\\usr\\bin\\/i.test(bash) && isFile(real) ? real : bash, args: ['-il'] }
    }
    // sem Git Bash: o terminal ainda abre, mas os comandos dos agentes (POSIX) não vão funcionar
    return { shell: 'powershell.exe', args: ['-NoLogo'] }
  }
  return { shell: os.userInfo().shell || env.SHELL || '/bin/zsh', args: ['-il'] }
}

export const isPosixShell = (shell: string): boolean => !/powershell|pwsh|cmd\.exe$/i.test(shell)
