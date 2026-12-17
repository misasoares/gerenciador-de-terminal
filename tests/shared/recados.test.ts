import { describe, expect, it } from 'vitest'
import { findSession, normalizeText, sessionText, type RecadoSession } from '../../src/shared/recados'

const s = (numero: number, nome: string | null, titulo: string | null = null): RecadoSession => ({ paneId: `p${numero}`, numero, nome, titulo, status: 'your-turn' })
const L = [s(4, 'checkout'), s(7, 'lote 13'), s(9, null, 'Imagens do chat no terminal'), s(10, 'Imagens do site')]
const id = (q: string | null, l = L) => {
  const r = findSession(l, q)
  return r.ok ? r.session.numero : r.motivo
}

describe('findSession', () => {
  it('número, nome, título e parte', () => {
    expect(id('4')).toBe(4)
    expect(id('sessão 4')).toBe(4)
    expect(id('#4')).toBe(4)
    expect(id('sessão #4')).toBe(4)
    expect(id('CHECKOUT')).toBe(4)
    expect(id('sessao imagens do chat no terminal')).toBe(9)
    expect(id('chat no term')).toBe(9)
  })

  it('número inexistente não cai em nome parecido', () => {
    expect(id('13')).toBe(
      'nenhuma sessão "13". Sessões abertas: sessão 4 (checkout), sessão 7 (lote 13), sessão 9 (Imagens do chat no terminal), sessão 10 (Imagens do site)',
    )
  })

  it('número vale antes de nome igual; sem o número, vale o nome exato', () => {
    expect(id('4', [s(4, 'a'), s(5, '4')])).toBe(4)
    expect(id('4', [s(5, '4')])).toBe(5)
  })

  it('ambígua recusa e lista só as candidatas', () => {
    expect(id('imagens')).toBe('"imagens" serve para mais de uma sessão: sessão 9 (Imagens do chat no terminal), sessão 10 (Imagens do site)')
  })

  it('nome exato vence parcial', () => {
    expect(id('site', [s(1, 'site'), s(2, 'site novo')])).toBe(1)
  })

  it('sem sessão informada (ou em branco)', () => {
    expect(id(null, [s(4, 'checkout')])).toBe(4)
    expect(id(null)).toContain('diga a sessão')
    expect(id('  ')).toContain('diga a sessão')
    expect(id(null, [])).toBe('nenhuma sessão de agente aberta')
  })
})

it('normalizeText tira acentos, maiúsculas e espaços repetidos', () => {
  expect(normalizeText('  Revisão   do ÍCONE ')).toBe('revisao do icone')
})

it('sessionText usa nome, senão título, senão só o número', () => {
  expect(sessionText({ numero: 4, nome: 'checkout', titulo: 'x' })).toBe('sessão 4 (checkout)')
  expect(sessionText({ numero: 4, nome: null, titulo: 'x' })).toBe('sessão 4 (x)')
  expect(sessionText({ numero: 4, nome: null, titulo: null })).toBe('sessão 4')
})
