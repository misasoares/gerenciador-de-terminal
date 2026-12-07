import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { listDirs } from '../../src/daemon/dirs'

const tmp = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'gt-dir-')))

describe('listDirs', () => {
  it('lista só pastas, sem ocultas, em ordem, marcando git', async () => {
    const d = tmp()
    fs.mkdirSync(path.join(d, 'b'))
    fs.mkdirSync(path.join(d, 'a', '.git'), { recursive: true })
    fs.mkdirSync(path.join(d, '.oculta'))
    fs.writeFileSync(path.join(d, 'arquivo.txt'), '')
    const r = await listDirs(d, '/nao')
    expect(r).toEqual({ path: d, parent: path.dirname(d), entries: [{ name: 'a', git: true }, { name: 'b', git: false }] })
  })

  it('til expande para a pasta pessoal', async () => {
    const home = tmp()
    fs.mkdirSync(path.join(home, 'repos'))
    expect((await listDirs('~', home)).path).toBe(home)
    expect((await listDirs('~/repos', home)).path).toBe(path.join(home, 'repos'))
  })

  it('raiz não tem pai', async () => {
    expect((await listDirs('/', '/nao')).parent).toBeNull()
  })

  it('arquivo dá erro', async () => {
    const d = tmp()
    fs.writeFileSync(path.join(d, 'x'), '')
    await expect(listDirs(path.join(d, 'x'), '/nao')).rejects.toThrow(`não é uma pasta: ${path.join(d, 'x')}`)
  })
})
