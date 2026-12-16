import fs from 'node:fs'
import path from 'node:path'
import { connId, DEV_NAME_RE, type RemoteClient, type RemoteMachine, type RemotesFile } from '../../shared/remote'

export type { RemoteClient, RemoteMachine, RemotesFile }
export { connId, DEV_NAME_RE }

export function emptyRemotes(): RemotesFile {
  return { version: 1, dev: null, machines: [], open: [] }
}

/** ausente ou corrompido → vazio; o corrompido fica guardado em remotos.json.ruim */
export function loadRemotes(file: string): RemotesFile {
  let raw: string
  try {
    raw = fs.readFileSync(file, 'utf8')
  } catch {
    return emptyRemotes()
  }
  try {
    const r = JSON.parse(raw) as Partial<RemotesFile>
    if (!r || typeof r !== 'object' || !Array.isArray(r.machines)) throw new Error('formato')
    return { version: 1, dev: typeof r.dev === 'string' ? r.dev : null, machines: r.machines, open: Array.isArray(r.open) ? r.open : [] }
  } catch {
    try {
      fs.renameSync(file, `${file}.ruim`)
    } catch {
      // sem permissão: segue com o vazio
    }
    return emptyRemotes()
  }
}

/** grava num temporário e renomeia (nunca fica pela metade); só o dono lê */
export function saveRemotes(file: string, r: RemotesFile): void {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
  const tmp = `${file}.${process.pid}.tmp`
  fs.writeFileSync(tmp, JSON.stringify(r, null, 2) + '\n', { mode: 0o600 })
  fs.renameSync(tmp, file)
  fs.chmodSync(file, 0o600)
}

/** arquivos locais da conexão: <home>/r/<id>.sock|.ctl|.log, numa pasta só do usuário */
export function connPaths(home: string, id: string): { dir: string; sock: string; ctl: string; log: string } {
  const dir = path.join(home, 'r')
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  fs.chmodSync(dir, 0o700)
  return { dir, sock: path.join(dir, `${id}.sock`), ctl: path.join(dir, `${id}.ctl`), log: path.join(dir, `${id}.log`) }
}

export interface Conn {
  id: string
  machine: RemoteMachine
  client: RemoteClient
}

/** todas as conexões cadastradas (uma por cliente de cada máquina), na ordem do cadastro */
export function allConns(r: RemotesFile): Conn[] {
  return r.machines.flatMap((machine) => machine.clients.map((client) => ({ id: connId(machine.id, client.id), machine, client })))
}

export function findConn(r: RemotesFile, id: string): Conn | null {
  for (const machine of r.machines) for (const client of machine.clients) if (connId(machine.id, client.id) === id) return { id, machine, client }
  return null
}

/** tira do cadastro uma máquina inteira (clientId null) ou só um cliente; removed = as conexões que deixaram de existir */
export function removeRemote(r: RemotesFile, machineId: string, clientId: string | null): { next: RemotesFile; removed: string[] } {
  const removed = allConns(r)
    .filter((c) => c.machine.id === machineId && (clientId === null || c.client.id === clientId))
    .map((c) => c.id)
  const machines =
    clientId === null
      ? r.machines.filter((m) => m.id !== machineId)
      : r.machines.map((m) => (m.id === machineId ? { ...m, clients: m.clients.filter((c) => c.id !== clientId) } : m))
  return { next: { ...r, machines, open: r.open.filter((id) => !removed.includes(id)) }, removed }
}

/** "Cliente A · servidor" */
export function connLabel(c: Conn): string {
  return `${c.client.name} · ${c.machine.name}`
}

/** o usuário é sempre o do cliente, mesmo que o Host do ssh_config tenha outro User */
export function sshDest(c: Conn): { dest: string; port?: number } {
  return { dest: `${c.client.user}@${c.machine.address}`, ...(c.machine.port ? { port: c.machine.port } : {}) }
}
