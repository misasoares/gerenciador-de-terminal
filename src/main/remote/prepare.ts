import script from '../../../resources/remote-prepare.sh?raw'

export type PrepareFailure = 'arch' | 'disk' | 'download' | 'checksum' | 'extract' | 'libs' | 'socket-timeout' | 'other'

export type PrepareReply =
  /** version: a do runtime em uso ("0.9.0", ou "dev:<pasta>" com GT_REMOTE_RUNTIME) */
  | { ok: true; socket: string; started: boolean; version: string; pid: number | null }
  | { ok: false; reason: PrepareFailure; detail: string }

export interface PrepareArgs {
  /** versão do app no Mac: a release que a máquina baixa */
  version: string
  dev: string
  /** GT_REMOTE_RUNTIME: pasta de um runtime já extraído na máquina (build sem release) */
  runtime: string | null
}

/** resources/remote-prepare.sh, mandado pela entrada padrão do ssh */
export const PREPARE_SCRIPT: string = script

const REASONS = new Set<PrepareFailure>(['arch', 'disk', 'download', 'checksum', 'extract', 'libs', 'socket-timeout', 'other'])

/** aspas simples seguras para o shell da máquina */
export function quoteSh(s: string): string {
  return `'${s.replace(/'/g, `'\\''`)}'`
}

export function prepareCommand(a: PrepareArgs): string {
  return `sh -s -- ${quoteSh(a.version)} ${quoteSh(a.dev)} ${quoteSh(a.runtime ?? '')}`
}

/** a última linha JSON da saída; qualquer outra coisa é falha com o fim da saída como detalhe */
export function parsePrepareReply(stdout: string): PrepareReply {
  const lines = stdout.split('\n').map((l) => l.trim()).filter(Boolean)
  const last = [...lines].reverse().find((l) => l.startsWith('{'))
  const fallback: PrepareReply = { ok: false, reason: 'other', detail: lines.slice(-5).join(' ').slice(0, 500) }
  if (!last) return fallback
  let r: Record<string, unknown>
  try {
    r = JSON.parse(last) as Record<string, unknown>
  } catch {
    return fallback
  }
  if (r.ok === true && typeof r.socket === 'string') {
    return { ok: true, socket: r.socket, started: r.started === true, version: typeof r.version === 'string' ? r.version : '', pid: typeof r.pid === 'number' ? r.pid : null }
  }
  if (r.ok === false) {
    const reason = REASONS.has(r.reason as PrepareFailure) ? (r.reason as PrepareFailure) : 'other'
    return { ok: false, reason, detail: String(r.detail ?? '').trim() }
  }
  return fallback
}
