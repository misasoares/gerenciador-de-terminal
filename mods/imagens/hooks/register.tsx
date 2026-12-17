import type { Register } from 'claude-code'

import { citedPaths } from './cited'

/** imagem a mostrar: caminho absoluto e, quando se sabe, o tamanho em pixels */
type Picture = { path: string; width?: number; height?: number }
type Call = { tool: string; input: unknown; output?: unknown; isRunning: boolean; isErrored: boolean }

const IMAGE = /\.(png|jpe?g|gif|webp|avif|bmp)$/i
const isAbsolute = (p: unknown): p is string => typeof p === 'string' && /^(\/|[A-Za-z]:[\\/])/.test(p)
const MAX_THUMBS = 12
const MAX_CITED = 6
/** uma célula do terminal tem cerca do dobro da altura em relação à largura */
const CELL_RATIO = 2

function picturesOf(c: Call): Picture[] {
  if (c.isRunning || c.isErrored) return []
  const output = c.output as any
  if (c.tool === 'Read') {
    const path = (c.input as any)?.file_path
    if (!isAbsolute(path) || !IMAGE.test(path)) return []
    const d = output?.file?.dimensions
    return [{ path, width: d?.originalWidth, height: d?.originalHeight }]
  }
  if (c.tool === 'SendUserFile') {
    const sent: any[] = Array.isArray(output?.attachments) ? output.attachments : []
    return sent.filter(a => isAbsolute(a?.path) && IMAGE.test(a.path)).map(a => ({ path: a.path, width: a.image_width, height: a.image_height }))
  }
  return []
}

/** maior caixa na proporção da imagem, dentro do limite */
function sizeOf(p: Picture, maxColumns: number, maxRows: number): { columns: number; rows: number } {
  const aspect = p.width && p.height ? p.width / p.height : 16 / 9
  const columns = Math.min(maxColumns, Math.max(4, Math.round(maxRows * CELL_RATIO * aspect)))
  const rows = Math.min(maxRows, Math.max(1, Math.round(columns / CELL_RATIO / aspect)))
  return { columns, rows }
}

const nameOf = (p: string) => p.split(/[\\/]/).pop() ?? p

/** a linha original com as imagens embaixo */
async function draw($: any, e: any, next: any, calls: Call[]) {
  const row = await next(e)
  if (e.surface !== 'terminal') return row
  const thumbs = calls.filter(c => c.tool === 'Read').flatMap(picturesOf)
  const sent = calls.filter(c => c.tool === 'SendUserFile').flatMap(picturesOf)
  if (thumbs.length + sent.length === 0) return row
  const { Box, Image, Text } = $.ui.resolve(e)
  const width = Math.max(10, (e.viewport?.columns ?? 80) - 4)
  const picture = (p: Picture, i: number, maxColumns: number, maxRows: number) => (
    <Image key={`${i}:${p.path}`} source={{ file: p.path, format: 'png' }} {...sizeOf(p, Math.min(width, maxColumns), maxRows)} alt={nameOf(p.path)} />
  )
  return (
    <Box flexDirection="column">
      {row}
      {thumbs.length > 0 && (
        <Box flexWrap="wrap" columnGap={1} paddingLeft={2}>
          {thumbs.slice(0, MAX_THUMBS).map((p, i) => picture(p, i, 18, 4))}
          {thumbs.length > MAX_THUMBS && <Text dimColor>+{thumbs.length - MAX_THUMBS}</Text>}
        </Box>
      )}
      {sent.length > 0 && (
        <Box flexWrap="wrap" columnGap={1} paddingLeft={2}>
          {sent.map((p, i) => (sent.length === 1 ? picture(p, 100 + i, 72, 20) : picture(p, 100 + i, 44, 12)))}
        </Box>
      )}
    </Box>
  )
}

/** imagens que o Claude leu desde o último pedido: já têm miniatura, citar de novo não repete */
const readNow = new Set<string>()
/** decisão por mensagem e caminho: um redesenho depois não muda o que a mensagem mostra */
const shows = new Map<string, boolean>()

/** a resposta com as imagens e os vídeos que ela cita e que existem */
async function drawCited($: any, e: any, next: any) {
  const row = await next(e)
  if (e.surface !== 'terminal') return row
  const names = citedPaths(e.props.text)
  if (names.length === 0) return row
  const cwd: string = await $.session.cwd()
  const paths: string[] = []
  for (const name of names) {
    const path = isAbsolute(name) ? name : `${cwd}/${name.replace(/^\.\//, '')}`
    if (paths.includes(path)) continue
    const key = `${e.requestId}|${path}`
    if (!shows.has(key)) {
      const stat = await $.fs.stat(path).catch(() => undefined)
      // ainda não existe: pergunta de novo no próximo desenho
      if (stat?.kind !== 'file') continue
      shows.set(key, !readNow.has(path))
    }
    if (shows.get(key)) paths.push(path)
  }
  if (paths.length === 0) return row
  const { Box, Image, Text } = $.ui.resolve(e)
  const width = Math.max(10, (e.viewport?.columns ?? 80) - 4)
  return (
    <Box flexDirection="column">
      {row}
      <Box flexWrap="wrap" columnGap={1} paddingLeft={2}>
        {paths.slice(0, MAX_CITED).map((path, i) => (
          <Image key={`c${i}:${path}`} source={{ file: path, format: 'png' }} {...sizeOf({ path }, Math.min(width, 44), 12)} alt={nameOf(path)} />
        ))}
        {paths.length > MAX_CITED && <Text dimColor>+{paths.length - MAX_CITED}</Text>}
      </Box>
    </Box>
  )
}

export const register: Register = on => {
  on('prompt.submit', ($, e, next) => {
    readNow.clear()
    return next(e)
  })
  on('tool.call', { tool: 'Read' }, async ($, e, next) => {
    const result = await next(e)
    if (IMAGE.test(e.file_path) && !('deny' in (result as object))) readNow.add(e.file_path)
    return result
  })
  on('ui.render', { component: 'AssistantMessage' }, ($, e, next) => drawCited($, e, next))

  // várias ferramentas resumidas numa linha; aberta, cada uma vira um ToolUse e desenha a sua
  on('ui.render', { component: 'ToolGroup' }, ($, e, next) => (e.props.isExpanded ? next(e) : draw($, e, next, e.props.calls as any)))
  // as enviadas ao usuário saem no resultado: a linha da chamada fica acima da legenda e da lista de arquivos
  on('ui.render', { component: 'ToolUse' }, ($, e, next) => (e.props.tool === 'SendUserFile' ? next(e) : draw($, e, next, [e.props as any])))
  on('ui.render', { component: 'ToolResult' }, ($, e, next) =>
    e.props.tool === 'SendUserFile' ? draw($, e, next, [{ ...(e.props as any), input: undefined, isRunning: false }]) : next(e))
}
