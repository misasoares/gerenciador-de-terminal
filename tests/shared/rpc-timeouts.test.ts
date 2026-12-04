import { describe, expect, it } from 'vitest'
import { REQUEST_TIMEOUT_MS, SLOW_REQUEST_TIMEOUT_MS, timeoutFor } from '../../src/shared/rpc-timeouts'

describe('timeoutFor', () => {
  it('pedidos comuns têm 20 s e os demorados têm 120 s', () => {
    expect(REQUEST_TIMEOUT_MS).toBe(20_000)
    expect(SLOW_REQUEST_TIMEOUT_MS).toBe(120_000)
    expect(timeoutFor('state.get')).toBe(20_000)
    expect(timeoutFor('pane.input')).toBe(20_000)
    for (const t of ['conflicts.analyze', 'worktree.checkRemove', 'worktree.remove', 'pane.attach', 'file.list', 'conversations.list', 'agents.detect'] as const)
      expect(timeoutFor(t)).toBe(120_000)
    // encadeiam várias chamadas de git e de processos (5 s cada) ou procuram a conversa no disco
    expect(timeoutFor('project.add')).toBe(120_000)
    expect(timeoutFor('pane.create')).toBe(120_000)
    expect(timeoutFor('mcp.call')).toBe(0)
  })
})
