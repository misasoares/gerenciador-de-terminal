import { describe, expect, it } from 'vitest'
import { allowPermission } from '../../src/main/mic-permission'

describe('allowPermission', () => {
  it('o que não é mídia segue liberado, como antes', () => {
    expect(allowPermission('fullscreen', { isMainFrame: false })).toBe(true)
    expect(allowPermission('clipboard-read', { isMainFrame: true })).toBe(true)
  })
  it('microfone só para a interface do app', () => {
    expect(allowPermission('media', { isMainFrame: true, mediaTypes: ['audio'] })).toBe(true)
    expect(allowPermission('media', { isMainFrame: true, mediaType: 'audio' })).toBe(true)
    expect(allowPermission('media', { isMainFrame: false, mediaTypes: ['audio'] })).toBe(false)
    expect(allowPermission('media', { isMainFrame: false, mediaType: 'audio' })).toBe(false)
  })
  it('câmera nunca', () => {
    expect(allowPermission('media', { isMainFrame: true, mediaTypes: ['audio', 'video'] })).toBe(false)
    expect(allowPermission('media', { isMainFrame: true, mediaType: 'video' })).toBe(false)
  })
})
