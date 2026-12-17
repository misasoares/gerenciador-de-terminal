import { expect, test } from 'claude-code/testing'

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

test('imagem enviada ao usuário aparece grande', async ($, on) => {
  on('ui.render', engine)
  const ui = await $.ui.mount({
    plugin: 'imagens', component: 'ToolUse', requestId: 't', surface: 'terminal', viewport: { columns: 100, rows: 40 },
    props: {
      tool_use_id: 't', tool: 'SendUserFile', input: { files: ['folha.png'], status: 'normal' }, isRunning: false, isErrored: false, isInterrupted: false,
      output: { attachments: [{ path: '/a/folha.png', size: 1, isImage: true, image_width: 1600, image_height: 900 }, { path: '/a/doc.pdf', size: 1, isImage: false }] },
    },
  } as any)
  const images = await ui.findAll({ type: 'Image' })
  expect(images).toHaveLength(1)
  expect((images[0] as any).props.rows).toBe(20)
  await ui.unmount()
})
