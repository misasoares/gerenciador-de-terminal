const MEDIA = 'png|jpe?g|gif|webp|avif|bmp|mp4|mov|webm|m4v'
const ENDS = new RegExp(`\\.(?:${MEDIA})$`, 'i')
const MAX = 20

function decoded(s: string): string {
  try {
    return decodeURIComponent(s)
  } catch {
    return s
  }
}

/** caminhos de imagem ou vídeo que o texto cita, na ordem; podem não existir */
export function citedPaths(text: string): string[] {
  const found: { at: number; path: string }[] = []
  const add = (at: number, raw: string): boolean => {
    const path = raw.trim().replace(/^file:\/\//, '')
    if (!ENDS.test(path) || /^\w+:\/\//.test(path)) return false
    found.push({ at, path })
    return true
  }
  // o que já foi reconhecido sai do texto (mesmo tamanho), para um pedaço dele não virar outro caminho
  let rest = text
  const take = (re: RegExp, pathOf: (m: RegExpMatchArray) => string) => {
    for (const m of rest.matchAll(re)) {
      if (!add(m.index!, pathOf(m))) continue
      rest = rest.slice(0, m.index!) + ' '.repeat(m[0].length) + rest.slice(m.index! + m[0].length)
    }
  }
  // `entre crases`, "entre aspas" e [link](caminho) podem ter espaço
  take(/`([^`\n]+)`|"([^"\n]+)"/g, m => m[1] ?? m[2])
  take(/\]\(<?([^)>\n]+)>?\)/g, m => decoded(m[1]))
  // solto no texto: absoluto até a extensão (pasta com espaço), ou uma palavra só
  take(new RegExp(`(?<=^|\\s)(/[^\\n\`"]*?\\.(?:${MEDIA}))(?![\\w/])`, 'gim'), m => m[1])
  take(/[^\s`"'()<>[\]]+/g, m => m[0].replace(/[.,:;!?*]+$/, ''))
  found.sort((a, b) => a.at - b.at)
  return [...new Set(found.map(f => f.path))].slice(0, MAX)
}
