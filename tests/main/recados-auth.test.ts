import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { RecadoAuth } from '../../src/main/recados/auth'

const tmp = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'gt-ra-')), 'sub', 'recados.json')

describe('RecadoAuth', () => {
  it('vale só no sentido autorizado, sobrevive a reabrir e não repete o par', () => {
    const f = tmp()
    const a = new RecadoAuth(f)
    expect(a.allowed('A', 'B')).toBe(false)
    a.allow('A', 'B')
    a.allow('A', 'B')
    expect(new RecadoAuth(f).list()).toEqual([{ de: 'A', para: 'B' }])
    expect(new RecadoAuth(f).allowed('A', 'B')).toBe(true)
    expect(new RecadoAuth(f).allowed('B', 'A')).toBe(false)
    if (process.platform !== 'win32') expect(fs.statSync(f).mode & 0o777).toBe(0o600)
  })

  it('revogar tira o par; esquecer tira a conexão dos dois lados', () => {
    const a = new RecadoAuth(tmp())
    a.allow('A', 'B')
    a.allow('B', 'C')
    a.allow('C', 'A')
    a.revoke('A', 'B')
    expect(a.allowed('A', 'B')).toBe(false)
    a.forget('C')
    expect(a.list()).toEqual([])
  })

  it('arquivo estragado não autoriza ninguém', () => {
    const f = tmp()
    fs.mkdirSync(path.dirname(f), { recursive: true })
    fs.writeFileSync(f, '{"pares":[{"de":1},"x",null')
    expect(new RecadoAuth(f).list()).toEqual([])
    fs.writeFileSync(f, '{"pares":[{"de":1},"x",null,{"de":"A","para":"B"}]}')
    expect(new RecadoAuth(f).list()).toEqual([{ de: 'A', para: 'B' }])
  })
})
