import { expect, test } from 'claude-code/testing'

import { citedPaths } from '../hooks/cited'

const read = (path: string, width: number, height: number) => ({
  tool: 'Read', input: { file_path: path }, isRunning: false, isErrored: false, isInterrupted: false,
  output: { type: 'image', file: { base64: '', type: 'image/png', originalSize: 1, dimensions: { originalWidth: width, originalHeight: height } } },
})
const engine = ($: any, e: any) => {
  const { Text } = $.ui.resolve(e)
  return <Text>linha original</Text>
}
const group = (calls: unknown[], isExpanded = false) =>
  ({ plugin: 'imagens', component: 'ToolGroup', requestId: 'g', surface: 'terminal', viewport: { columns: 100, rows: 40 }, props: { calls, isActive: false, isExpanded } }) as any

test('miniaturas embaixo da linha do grupo; texto lido não vira imagem', async ($, on) => {
  on('ui.render', engine)
  const ui = await $.ui.mount(group([read('/a/larga.png', 1600, 900), read('/a/alta.jpg', 500, 900), { ...read('/a/x.ts', 1, 1), output: { type: 'text' } }]))
  const images = await ui.findAll({ type: 'Image' })
  expect(images.map((i: any) => i.props.source.file)).toEqual(['/a/larga.png', '/a/alta.jpg'])
  expect(images.every((i: any) => i.props.rows <= 4 && i.props.columns <= 18)).toBe(true)
  expect((await ui.find({ type: 'Text' }))?.text).toBe('linha original')
  await ui.unmount()
})

test('grupo aberto não repete: cada ferramenta desenha a sua', async ($, on) => {
  on('ui.render', engine)
  const ui = await $.ui.mount(group([read('/a/larga.png', 1600, 900)], true))
  expect(await ui.findAll({ type: 'Image' })).toHaveLength(0)
  await ui.unmount()
})

const sent = (component: 'ToolUse' | 'ToolResult', names: string[]) => ({
  plugin: 'imagens', component, requestId: 't', surface: 'terminal', viewport: { columns: 100, rows: 40 },
  props: {
    tool_use_id: 't', tool: 'SendUserFile', isErrored: false,
    ...(component === 'ToolUse' ? { input: { files: names, status: 'normal' }, isRunning: false, isInterrupted: false } : {}),
    output: { attachments: [...names.map(n => ({ path: `/a/${n}`, size: 1, isImage: true, image_width: 1600, image_height: 900 })), { path: '/a/doc.pdf', size: 1, isImage: false }] },
  },
}) as any

test('imagem enviada ao usuário aparece grande, embaixo da legenda', async ($, on) => {
  on('ui.render', engine)
  const ui = await $.ui.mount(sent('ToolResult', ['folha.png']))
  const images = await ui.findAll({ type: 'Image' })
  expect(images).toHaveLength(1)
  expect((images[0] as any).props.rows).toBe(20)
  await ui.unmount()
})

test('a linha da chamada, que fica acima da legenda, não repete as enviadas', async ($, on) => {
  on('ui.render', engine)
  const ui = await $.ui.mount(sent('ToolUse', ['folha.png']))
  expect(await ui.findAll({ type: 'Image' })).toHaveLength(0)
  await ui.unmount()
})

test('várias enviadas ficam menores, para caberem na tela', async ($, on) => {
  on('ui.render', engine)
  const ui = await $.ui.mount(sent('ToolResult', ['1.jpg', '2.jpg', '3.jpg', '4.jpg', '5.jpg']))
  const images = await ui.findAll({ type: 'Image' })
  expect(images).toHaveLength(5)
  expect(images.every((i: any) => i.props.rows <= 12 && i.props.columns <= 44)).toBe(true)
  await ui.unmount()
})

test('acha os caminhos citados', async () => {
  expect(citedPaths('Salvei em `/Volumes/SSD MISA/a b.mp4` e out/foto.png.')).toEqual(['/Volumes/SSD MISA/a b.mp4', 'out/foto.png'])
  expect(citedPaths('Pronto: /Volumes/SSD MISA/x/final.webm\nVeja ![capa](img/capa%201.jpg)')).toEqual(expect.arrayContaining(['/Volumes/SSD MISA/x/final.webm', 'img/capa 1.jpg']))
  expect(citedPaths('https://site.com/a.png e nada.txt')).toEqual([])
})

test('mostra o vídeo citado que existe, não o que falta nem a imagem já lida', async ($, on) => {
  on('ui.render', engine)
  on('session.cwd', () => ({ value: '/proj' }))
  on('fs.stat', (_, e: any) => {
    if (/falta/.test(e.path)) throw new Error('ENOENT')
    return { value: { kind: 'file', size: 1, mtimeMs: 1, isLink: false, version: '1' } } as any
  })
  on('tool.call', () => ({ result: {} }) as any)
  await $.tool.call({ tool: 'Read', file_path: '/proj/lida.png' } as any)
  const ui = await $.ui.mount({
    plugin: 'imagens', component: 'AssistantMessage', requestId: 'm', surface: 'terminal', viewport: { columns: 100, rows: 40 },
    props: { text: 'Feito: `promo.mp4`, `falta.mp4` e /proj/lida.png', isFirstOfReply: true },
  } as any)
  const images = await ui.findAll({ type: 'Image' })
  expect(images.map((i: any) => i.props.source.file)).toEqual(['/proj/promo.mp4'])
  await ui.unmount()
})
