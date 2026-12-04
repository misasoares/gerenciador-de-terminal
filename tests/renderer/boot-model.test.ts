import { describe, expect, it } from 'vitest'
import { bootView } from '../../src/renderer/src/boot-model'

describe('bootView', () => {
  it('pronto mostra o app, mesmo com erro antigo', () => {
    expect(bootView({ ready: true, bootError: 'x', waitedMs: 0 })).toEqual({ kind: 'app' })
  })
  it('carregando vira "demorando" aos 5 s', () => {
    expect(bootView({ ready: false, bootError: null, waitedMs: 4999 })).toEqual({ kind: 'loading', slow: false })
    expect(bootView({ ready: false, bootError: null, waitedMs: 5000 })).toEqual({ kind: 'loading', slow: true })
  })
  it('erro ganha de carregando', () => {
    expect(bootView({ ready: false, bootError: 'tempo esgotado esperando o daemon', waitedMs: 100 }))
      .toEqual({ kind: 'error', message: 'tempo esgotado esperando o daemon' })
  })
})
