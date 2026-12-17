import { describe, expect, it } from 'vitest'
import { GraphicsFilter } from '../../src/daemon/graphics-filter'
import { MARK_COUNT, parsePlaceholder } from '../../src/shared/term-images'

const b64 = (s: string) => Buffer.from(s).toString('base64')
const make = (exists = true) => new GraphicsFilter(() => exists)
const P = '\u{10EEEE}'

describe('GraphicsFilter', () => {
  it('texto comum passa igual', () => {
    const s = 'olá \x1b[31mvermelho\x1b[0m ação\r\n'
    expect(make().push(s)).toEqual({ text: s, replies: '', images: [] })
  })

  it('responde a versão de um jeito que o Claude reconhece e tira a pergunta do fluxo', () => {
    const r = make().push('a\x1b[>0qb')
    expect(r.text).toBe('ab')
    expect(r.replies).toMatch(/^\x1bP>\|ghostty gerenciador-terminal.*\x1b\\$/)
  })

  it('responde à pergunta de suporte; arquivo que não existe é recusado', () => {
    expect(make().push('\x1b_Gi=31,s=1,v=1,a=q,t=d,f=24;AAAA\x1b\\').replies).toBe('\x1b_Gi=31;OK\x1b\\')
    const q = `\x1b_Gi=7,s=1,v=1,a=q,t=f,f=32;${b64('/tmp/x')}\x1b\\`
    expect(make(true).push(q).replies).toBe('\x1b_Gi=7;OK\x1b\\')
    expect(make(false).push(q).replies).toMatch(/^\x1b_Gi=7;ENOENT/)
  })

  it('imagem por arquivo, com a sequência partida em qualquer ponto', () => {
    const s = `antes\x1b_Ga=T,U=1,q=1,f=100,t=f,i=9,c=12,r=3,p=1;${b64('/tmp/foto á.jpg')}\x1b\\depois\x1b[>0q!`
    for (let i = 1; i < s.length; i++) {
      const f = make()
      const a = f.push(s.slice(0, i))
      const b = f.push(s.slice(i))
      expect(a.text + b.text).toBe('antesdepois!')
      expect([...a.images, ...b.images]).toEqual([{ id: 9, cols: 12, rows: 3, path: '/tmp/foto á.jpg', png: null }])
    }
  })

  it('PNG direto, em pedaços', () => {
    const f = make()
    const r = f.push('\x1b_Ga=T,U=1,f=100,i=5,c=4,r=2,m=1;QUJD\x1b\\\x1b_Gm=0;REVG\x1b\\')
    expect(r.images).toEqual([{ id: 5, cols: 4, rows: 2, path: null, png: 'QUJDREVG' }])
  })

  it('caminho relativo é ignorado', () => {
    expect(make().push(`\x1b_Ga=T,U=1,f=100,t=f,i=9,c=1,r=1;${b64('x.png')}\x1b\\`).images).toEqual([])
  })

  it('células reservadas saem invisíveis, mesmo partidas entre a base e a marca', () => {
    const f = make()
    const out = f.push(`x${P}\u0305`).text + f.push(`\u030d${P}\u0305\u030e y`).text
    expect(out).toBe(`x\x1b[8m${P}\u0305\u030d${P}\u0305\u030e\x1b[28m y`)
  })
})

describe('parsePlaceholder', () => {
  it('lê linha e coluna', () => {
    expect(parsePlaceholder(`${P}\u030d\u030e`)).toEqual({ row: 1, col: 2, high: 0 })
    expect(parsePlaceholder('a')).toBeNull()
    expect(MARK_COUNT).toBe(297)
  })
})
