import { describe, expect, it } from 'vitest'
import { remoteSupported } from '../../src/shared/remote'

describe('remoteSupported', () => {
  it('Mac e Linux conectam a máquinas remotas; Windows ainda não (o ssh de lá não tem mestre nem repasse de socket Unix)', () => {
    expect(remoteSupported('darwin')).toBe(true)
    expect(remoteSupported('linux')).toBe(true)
    expect(remoteSupported('win32')).toBe(false)
  })
})
