import { describe, expect, it } from 'vitest'
import { OSC52_MAX_BYTES, osc52Text } from '../../src/renderer/src/osc52'

const b64 = (s: string) => Buffer.from(s, 'utf8').toString('base64')

describe('osc52Text', () => {
  it('decodifica o texto copiado pelo programa, com acentos, emoji e quebras de linha', () => {
    expect(osc52Text(`c;${b64('olá, ação 🚀\nlinha 2')}`)).toBe('olá, ação 🚀\nlinha 2')
  })
  it('aceita destino vazio e vários destinos (tmux manda sem o c)', () => {
    expect(osc52Text(`;${b64('oi')}`)).toBe('oi')
    expect(osc52Text(`pc;${b64('oi')}`)).toBe('oi')
  })
  it('mão única: pedido de leitura (?) nunca vira nada', () => {
    expect(osc52Text('c;?')).toBeNull()
    expect(osc52Text(';?')).toBeNull()
  })
  it('vazio não apaga a área de transferência', () => {
    expect(osc52Text('c;')).toBeNull()
    expect(osc52Text('c')).toBeNull()
  })
  it('só a seleção primária do X11 não mexe na área de transferência', () => {
    expect(osc52Text(`p;${b64('oi')}`)).toBeNull()
  })
  it('recusa base64 inválido e texto grande demais', () => {
    expect(osc52Text('c;***')).toBeNull()
    expect(osc52Text(`c;${b64('a'.repeat(OSC52_MAX_BYTES + 1))}`)).toBeNull()
  })
})
