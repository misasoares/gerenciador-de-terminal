import { describe, expect, it } from 'vitest'
import { createLimiter } from '../../src/daemon/git/run'

describe('createLimiter', () => {
  it('roda no máximo n tarefas ao mesmo tempo e todas terminam, na ordem de chegada', async () => {
    const limit = createLimiter(4)
    let running = 0
    let peak = 0
    const started: number[] = []
    const tasks = Array.from({ length: 20 }, (_, i) =>
      limit(async () => {
        started.push(i)
        running++
        peak = Math.max(peak, running)
        await new Promise((r) => setTimeout(r, 5))
        running--
        return i
      }),
    )
    expect(await Promise.all(tasks)).toEqual(Array.from({ length: 20 }, (_, i) => i))
    expect(peak).toBe(4)
    expect(started).toEqual(Array.from({ length: 20 }, (_, i) => i))
  })

  it('tarefa que falha libera a vaga', async () => {
    const limit = createLimiter(1)
    await expect(limit(async () => { throw new Error('x') })).rejects.toThrow('x')
    expect(await limit(async () => 7)).toBe(7)
  })
})
