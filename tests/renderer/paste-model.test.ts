import { describe, expect, it } from 'vitest'
import { isCtrlV, pathsToType } from '../../src/renderer/src/paste-model'

const k = (o: Partial<{ key: string; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; altKey: boolean }>) => ({
  key: 'v',
  ctrlKey: false,
  metaKey: false,
  shiftKey: false,
  altKey: false,
  ...o,
})

describe('isCtrlV', () => {
  it('Ctrl+V (o atalho de colar imagem do Claude Code) conta', () => {
    expect(isCtrlV(k({ ctrlKey: true }))).toBe(true)
    expect(isCtrlV(k({ ctrlKey: true, key: 'V' }))).toBe(true)
  })
  it('⌘V, Ctrl+Shift+V e teclas comuns ficam com o colar nativo', () => {
    expect(isCtrlV(k({ metaKey: true }))).toBe(false)
    expect(isCtrlV(k({ ctrlKey: true, shiftKey: true }))).toBe(false)
    expect(isCtrlV(k({ ctrlKey: true, altKey: true }))).toBe(false)
    expect(isCtrlV(k({}))).toBe(false)
    expect(isCtrlV(k({ ctrlKey: true, key: 'a' }))).toBe(false)
  })
})

describe('pathsToType', () => {
  it('caminhos com aspas simples seguras, separados por espaço e com espaço no fim', () => {
    expect(pathsToType(['/u/a b.png', '/u/c.png'])).toBe("'/u/a b.png' '/u/c.png' ")
    expect(pathsToType(["/u/it's.png"])).toBe("'/u/it'\\''s.png' ")
  })
})
