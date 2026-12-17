/** célula do terminal que mostra um pedaço de imagem */
export interface ImageCell {
  id: number
  /** posição na tela */
  x: number
  y: number
  /** pedaço da imagem */
  row: number
  col: number
}

/** uma imagem na tela: canto de origem (pode estar fora dela) e a parte visível, em células */
export interface Placement {
  id: number
  x: number
  y: number
  /** limites visíveis, relativos à origem; direita e baixo exclusivos */
  left: number
  top: number
  right: number
  bottom: number
}

/** junta as células de cada imagem; a rolagem pode ter cortado linhas, e o que falta fica fora dos limites */
export function placementsOf(cells: ImageCell[]): Placement[] {
  const out = new Map<string, Placement>()
  for (const c of cells) {
    const x = c.x - c.col
    const y = c.y - c.row
    const key = `${c.id}:${x}:${y}`
    const p = out.get(key)
    if (!p) out.set(key, { id: c.id, x, y, left: c.col, top: c.row, right: c.col + 1, bottom: c.row + 1 })
    else {
      p.left = Math.min(p.left, c.col)
      p.top = Math.min(p.top, c.row)
      p.right = Math.max(p.right, c.col + 1)
      p.bottom = Math.max(p.bottom, c.row + 1)
    }
  }
  return [...out.values()]
}

/** imagens do mesmo bloco: as linhas delas se tocam, sem texto no meio; na ordem de leitura */
export function neighbours(all: Placement[], of: Placement): Placement[] {
  const sorted = [...all].sort((a, b) => a.y - b.y || a.x - b.x)
  const groups: Placement[][] = []
  let end = -Infinity
  for (const p of sorted) {
    if (p.y + p.top > end) groups.push([])
    groups[groups.length - 1].push(p)
    end = Math.max(end, p.y + p.bottom)
  }
  return groups.find((g) => g.includes(of)) ?? [of]
}
