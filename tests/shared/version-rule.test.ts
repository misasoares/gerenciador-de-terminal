import { describe, expect, it } from 'vitest'
import { compatible, describeVersion } from '../../src/shared/version-rule'

describe('compatible', () => {
  it('local compara o buildId', () => {
    expect(compatible({ protocolVersion: 3, buildId: 'a' }, { protocolVersion: 3, buildId: 'a', appVersion: '0.9.0' }, 'local')).toBe(true)
    expect(compatible({ protocolVersion: 3, buildId: 'b' }, { protocolVersion: 3, buildId: 'a', appVersion: '0.9.0' }, 'local')).toBe(false)
    expect(compatible({ protocolVersion: 2, buildId: 'a' }, { protocolVersion: 3, buildId: 'a', appVersion: '0.9.0' }, 'local')).toBe(false)
  })
  it('remoto compara versão do app e protocolo, não o buildId', () => {
    const mine = { protocolVersion: 3, buildId: 'mac', appVersion: '0.9.0' }
    expect(compatible({ protocolVersion: 3, buildId: 'linux', appVersion: '0.9.0' }, mine, 'remote')).toBe(true)
    expect(compatible({ protocolVersion: 3, buildId: 'linux', appVersion: '0.8.9' }, mine, 'remote')).toBe(false)
    expect(compatible({ protocolVersion: 2, buildId: 'linux', appVersion: '0.9.0' }, mine, 'remote')).toBe(false)
    expect(compatible({ protocolVersion: 3, buildId: 'linux' }, mine, 'remote')).toBe(false) // daemon antigo sem appVersion
  })
  it('descreve a versão', () => {
    expect(describeVersion({ protocolVersion: 3, buildId: 'abc', appVersion: '0.9.0' })).toBe('0.9.0 · v3 · abc')
    expect(describeVersion({ protocolVersion: 2, buildId: 'abc' })).toBe('? · v2 · abc')
  })
})
