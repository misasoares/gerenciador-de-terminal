import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { MicAuth } from '../../src/main/mic-auth'

const file = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'gt-a-')), 'sub', 'microfone.json')

describe('MicAuth', () => {
  it('guarda a resposta por conexão entre execuções, só para o dono', () => {
    const f = file()
    expect(new MicAuth(f).get('a')).toBeNull()
    new MicAuth(f).set('a', true)
    new MicAuth(f).set('b', false)
    expect(new MicAuth(f).get('a')).toBe(true)
    expect(new MicAuth(f).get('b')).toBe(false)
    expect(fs.statSync(f).mode & 0o777).toBe(0o600)
  })

  it('forget volta a perguntar só naquela conexão', () => {
    const a = new MicAuth(file())
    a.set('a', true)
    a.set('b', true)
    a.forget('a')
    expect(a.get('a')).toBeNull()
    expect(a.get('b')).toBe(true)
  })

  it('arquivo estragado ou valor estranho conta como sem resposta', () => {
    const f = file()
    fs.mkdirSync(path.dirname(f))
    fs.writeFileSync(f, '{oops')
    expect(new MicAuth(f).get('a')).toBeNull()
    fs.writeFileSync(f, JSON.stringify({ conexoes: { a: 'sim' } }))
    expect(new MicAuth(f).get('a')).toBeNull()
    expect(new MicAuth(f).get('constructor')).toBeNull()
  })
})
