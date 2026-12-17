import { describe, expect, it } from 'vitest'
import { Contexts, type DaemonContext } from '../../src/main/contexts'

// sem Electron: o dono da janela é decidido por manager.owns(e)
const ctx = (key: string, owns: (e: unknown) => boolean): DaemonContext =>
  ({ key, label: key === 'local' ? null : key, service: {} as never, manager: { owns } as never, remote: null, summary: [], recado: { name: key, aliases: [], label: key } }) as DaemonContext

describe('Contexts', () => {
  it('ofEvent acha o dono da janela e cai no local', () => {
    const local = ctx('local', () => false)
    const remote = ctx('abcd1234', (e) => e === 'da-remota')
    const c = new Contexts(local)
    c.add(remote)
    expect(c.ofEvent('da-remota' as never)).toBe(remote)
    expect(c.ofEvent('outra' as never)).toBe(local)
    expect(c.all().map((x) => x.key)).toEqual(['local', 'abcd1234'])
  })

  it('remove tira o contexto e o local não sai', () => {
    const c = new Contexts(ctx('local', () => false))
    c.add(ctx('abcd1234', () => false))
    c.remove('abcd1234')
    expect(c.get('abcd1234')).toBeUndefined()
    expect(() => c.remove('local')).toThrow()
  })
})
