import { describe, expect, it } from 'vitest'
import { remoteFromQuery } from '../../src/renderer/src/view'

describe('janela remota', () => {
  it('lê a conexão da query', () => {
    expect(remoteFromQuery(new URLSearchParams('ws=principal&remote=abcd1234&rlabel=Cliente%20A%20%C2%B7%20servidor'))).toEqual({ key: 'abcd1234', label: 'Cliente A · servidor' })
    expect(remoteFromQuery(new URLSearchParams('ws=principal'))).toBeNull()
  })
})
