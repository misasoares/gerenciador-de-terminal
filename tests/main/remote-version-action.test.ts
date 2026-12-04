import { describe, expect, it } from 'vitest'
import { versionAction } from '../../src/main/remote/version-action'

describe('versionAction', () => {
  it('decide pelo estado das sessões (opção 2: só pergunta sem sessão trabalhando)', () => {
    expect(versionAction({ compatible: true, liveSessions: 3, workingSessions: 1 })).toBe('ok')
    expect(versionAction({ compatible: false, liveSessions: 0, workingSessions: 0 })).toBe('restart')
    expect(versionAction({ compatible: false, liveSessions: 2, workingSessions: 0 })).toBe('ask')
    expect(versionAction({ compatible: false, liveSessions: 2, workingSessions: 1 })).toBe('wait')
  })
})
