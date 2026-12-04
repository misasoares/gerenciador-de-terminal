import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

/** cliente = um usuário Linux na máquina (o "perfil" do desenho) */
export interface RemoteClient {
  id: string
  /** nome de exibição ("Cliente A") */
  name: string
  /** usuário Linux */
  user: string
}

export interface RemoteMachine {
  id: string
  name: string
  /** o que o ssh aceita: IP, domínio ou um Host do ~/.ssh/config */
  address: string
  port?: number
  clients: RemoteClient[]
}

/** ~/.gerenciador-terminal/remotos.json */
export interface RemotesFile {
  version: 1
  /** apelido do dev (vira pasta e prefixo de branch na máquina) */
  dev: string | null
  machines: RemoteMachine[]
  /** conexões abertas quando o app fechou: reabrem na próxima vez */
  open: string[]
}

/** só minúsculas, números e hífen; começa com letra ou número; até 32 */
export const DEV_NAME_RE = /^[a-z0-9][a-z0-9-]{0,31}$/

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

/** id curto e estável de máquina + cliente: nome dos arquivos locais (o socket tem limite de ~104 caracteres) */
export function connId(machineId: string, clientId: string): string {
  return createHash('sha1').update(`${machineId}/${clientId}`).digest('hex').slice(0, 8)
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

export function findConn(r: RemotesFile, id: string): Conn | null {
  for (const machine of r.machines) for (const client of machine.clients) if (connId(machine.id, client.id) === id) return { id, machine, client }
  return null
}

/** "Cliente A · servidor" */
export function connLabel(c: Conn): string {
  return `${c.client.name} · ${c.machine.name}`
}

/** o usuário é sempre o do cliente, mesmo que o Host do ssh_config tenha outro User */
export function sshDest(c: Conn): { dest: string; port?: number } {
  return { dest: `${c.client.user}@${c.machine.address}`, ...(c.machine.port ? { port: c.machine.port } : {}) }
}
