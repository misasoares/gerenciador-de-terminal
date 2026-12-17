/** o que o hello do daemon informa sobre a versão dele */
export interface HelloInfo {
  protocolVersion: number
  buildId?: string
  appVersion?: string
  /** identidade do daemon nos recados entre conexões */
  daemonId?: string
}

export interface MyVersion {
  protocolVersion: number
  buildId: string
  appVersion: string
}

/** local: o daemon é deste mesmo build. remote: o daemon roda o runtime da release, com outro build da mesma versão */
export type LinkMode = 'local' | 'remote'

/**
 * Local compara o buildId (commit + hora do build), como sempre. Remoto compara a versão do app e o protocolo:
 * o build do Mac e o do Linux nunca têm o mesmo buildId.
 */
export function compatible(hello: HelloInfo, mine: MyVersion, mode: LinkMode): boolean {
  if (hello.protocolVersion !== mine.protocolVersion) return false
  if (mode === 'local') return hello.buildId === mine.buildId
  return hello.appVersion === mine.appVersion
}

/** "0.9.0 · v3 · <buildId>" para os avisos de versão */
export function describeVersion(h: HelloInfo): string {
  return `${h.appVersion ?? '?'} · v${h.protocolVersion} · ${h.buildId ?? '?'}`
}
