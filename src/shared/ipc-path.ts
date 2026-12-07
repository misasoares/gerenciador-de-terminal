import path from 'node:path'

export const PIPE_PREFIX = '\\\\.\\pipe\\'

/**
 * Endereço real de escuta/conexão do socket do daemon.
 * mac/linux: o próprio arquivo (unix domain socket).
 * Windows: não há unix socket no libuv; o caminho vira um named pipe com nome derivado dele
 * (\\.\pipe\gt-C--Users-x-.gerenciador-terminal-daemon.sock). A transformação é simples de propósito:
 * o hook em PowerShell (gt-hook.ps1) refaz a mesma conta a partir do GT_SOCKET.
 */
export function ipcPath(socketPath: string, platform: NodeJS.Platform = process.platform): string {
  if (platform !== 'win32' || socketPath.startsWith(PIPE_PREFIX)) return socketPath
  return PIPE_PREFIX + 'gt-' + path.win32.resolve(socketPath).replace(/[\\/:]/g, '-')
}

/** o socket é arquivo no disco (unix) e não named pipe */
export const socketIsFile = (platform: NodeJS.Platform = process.platform): boolean => platform !== 'win32'
