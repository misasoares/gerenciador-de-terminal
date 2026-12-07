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
  it('remoto conectando mostra o passo', () => {
    expect(bootView({ ready: false, bootError: null, waitedMs: 9000, remote: { s: 'preparing' } })).toEqual({ kind: 'remote', state: { s: 'preparing' } })
  })
  it('erro remoto ganha de carregando', () => {
    const state = { s: 'error' as const, kind: 'unreachable' as const, detail: '', retryInMs: 2000 }
    expect(bootView({ ready: false, bootError: 'tempo esgotado', waitedMs: 100, remote: state })).toEqual({ kind: 'remote', state })
  })
  it('remoto conectado segue o caminho normal', () => {
    expect(bootView({ ready: false, bootError: null, waitedMs: 0, remote: { s: 'connected', socket: '/x' } })).toEqual({ kind: 'loading', slow: false })
  })
})
