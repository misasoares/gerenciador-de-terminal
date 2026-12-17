import { describe, expect, it } from 'vitest'
import { neighbours, placementsOf, type ImageCell } from '../../src/renderer/src/image-cells'

const block = (id: number, x: number, y: number, cols: number, rows: number, fromRow = 0): ImageCell[] => {
  const out: ImageCell[] = []
  for (let row = fromRow; row < rows; row++) for (let col = 0; col < cols; col++) out.push({ id, x: x + col, y: y + row, row, col })
  return out
}

describe('placementsOf', () => {
  it('imagem inteira', () => {
    expect(placementsOf(block(1, 5, 2, 4, 3))).toEqual([{ id: 1, x: 5, y: 2, left: 0, top: 0, right: 4, bottom: 3 }])
  })
  it('cortada em cima pela rolagem: a origem fica acima da tela', () => {
    expect(placementsOf(block(1, 0, -2, 4, 3, 2))).toEqual([{ id: 1, x: 0, y: -2, left: 0, top: 2, right: 4, bottom: 3 }])
  })
  it('a mesma imagem em dois lugares', () => {
    expect(placementsOf([...block(1, 0, 0, 2, 1), ...block(1, 0, 9, 2, 1)])).toHaveLength(2)
  })
})

describe('neighbours', () => {
  it('linhas que se tocam formam um grupo; texto no meio separa', () => {
    const ps = placementsOf([...block(2, 6, 0, 4, 3), ...block(1, 0, 0, 4, 3), ...block(3, 0, 3, 4, 3), ...block(4, 0, 8, 4, 3)])
    const first = ps.find((p) => p.id === 2)!
    expect(neighbours(ps, first).map((p) => p.id)).toEqual([1, 2, 3])
    expect(neighbours(ps, ps.find((p) => p.id === 4)!).map((p) => p.id)).toEqual([4])
  })
})
