import fs from 'node:fs'
import path from 'node:path'
import type { DirListing } from '../shared/types'

/** '~' e '~/x' expandem para a pasta pessoal do daemon (na máquina remota, a do usuário do cliente) */
function expand(p: string, userHome: string): string {
  if (p === '~' || p === '') return userHome
  if (p.startsWith('~/')) return path.join(userHome, p.slice(2))
  return path.resolve(p)
}

/** pastas de um diretório (sem ocultas, em ordem), marcando as que são repositório git: o seletor de pasta da máquina */
export async function listDirs(p: string, userHome: string): Promise<DirListing> {
  const dir = expand(p, userHome)
  let st: fs.Stats
  try {
    st = await fs.promises.stat(dir)
  } catch {
    throw new Error(`não é uma pasta: ${dir}`)
  }
  if (!st.isDirectory()) throw new Error(`não é uma pasta: ${dir}`)
  const all = await fs.promises.readdir(dir, { withFileTypes: true })
  const names = all.filter((d) => !d.name.startsWith('.') && (d.isDirectory() || (d.isSymbolicLink() && isDir(path.join(dir, d.name))))).map((d) => d.name)
  names.sort((a, b) => a.localeCompare(b))
  const entries = names.map((name) => ({ name, git: fs.existsSync(path.join(dir, name, '.git')) }))
  const parent = path.dirname(dir)
  return { path: dir, parent: parent === dir ? null : parent, entries }
}

function isDir(p: string): boolean {
  try {
    return fs.statSync(p).isDirectory()
  } catch {
    return false
  }
}
