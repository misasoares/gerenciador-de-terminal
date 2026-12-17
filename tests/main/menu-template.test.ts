import type { MenuItemConstructorOptions } from 'electron'
import { describe, expect, it } from 'vitest'
import { dockTemplate, menuTemplate } from '../../src/main/menu-template'
import { resolveBindings } from '../../src/shared/keybindings'

function flat(items: MenuItemConstructorOptions[]): MenuItemConstructorOptions[] {
  return items.flatMap((i) => [i, ...(Array.isArray(i.submenu) ? flat(i.submenu) : [])])
}
const build = (platform: 'mac' | 'linux', overrides = {}) =>
  flat(menuTemplate({ send: () => {}, quitAll: () => {}, platform, bindings: resolveBindings(platform, overrides) }))
const accelOf = (items: MenuItemConstructorOptions[], label: string) => items.find((i) => i.label === label)?.accelerator

describe('menuTemplate', () => {
  it('Mac: atalhos de hoje e editMenu padrão', () => {
    const m = build('mac')
    expect(accelOf(m, 'Dividir à direita')).toBe('Cmd+D')
    expect(accelOf(m, 'Aba 3')).toBe('Cmd+3')
    expect(m.some((i) => i.role === 'editMenu')).toBe(true)
  })
  it('Linux: nenhum Ctrl puro, editar em Ctrl+Shift', () => {
    const m = build('linux')
    const accels = m.map((i) => i.accelerator).filter(Boolean)
    for (const bad of ['Ctrl+C', 'Ctrl+V', 'Ctrl+D', 'Ctrl+W', 'Ctrl+T', 'Ctrl+K', 'Ctrl+B', 'Ctrl+J']) expect(accels).not.toContain(bad)
    expect(m.some((i) => i.role === 'editMenu')).toBe(false)
    expect(m.find((i) => i.role === 'copy')?.accelerator).toBe('Ctrl+Shift+C')
    expect(m.find((i) => i.role === 'paste')?.accelerator).toBe('Ctrl+Shift+V')
  })
  it('usa as alterações e deixa sem atalho quando null', () => {
    const m = build('linux', { 'split-right': 'Ctrl+Shift+R', palette: null })
    expect(accelOf(m, 'Dividir à direita')).toBe('Ctrl+Shift+R')
    expect(accelOf(m, 'Buscar…')).toBeUndefined()
  })
  it('clique manda o id da ação', () => {
    const sent: string[] = []
    const m = flat(menuTemplate({ send: (a) => sent.push(a), quitAll: () => {}, platform: 'linux', bindings: resolveBindings('linux', {}) }))
    ;(m.find((i) => i.label === 'Nova aba')?.click as () => void)()
    expect(sent).toEqual(['new-tab'])
  })
  it('menu Janela: novo, renomear, encerrar e a lista de espaços com ✓ nos abertos', () => {
    const opened: string[] = []
    const sent: string[] = []
    const workspaces = [{ id: 'a', name: 'TCHEERP', open: true, sessions: 2, attention: 0, tabs: [], hidden: [], floating: [] }, { id: 'b', name: 'Pessoal', open: false, sessions: 0, attention: 0, tabs: [], hidden: [], floating: [] }]
    const m = flat(menuTemplate({ send: (a) => sent.push(a), quitAll: () => {}, platform: 'mac', bindings: resolveBindings('mac', {}), workspaces, openWorkspace: (id) => opened.push(id) }))
    expect(accelOf(m, 'Novo espaço de trabalho…')).toBe('Cmd+Shift+N')
    expect(m.some((i) => i.label === 'Renomear espaço…')).toBe(true)
    expect(m.some((i) => i.label === 'Encerrar espaço de trabalho…')).toBe(true)
    const a = m.find((i) => i.label === 'TCHEERP')!
    const b = m.find((i) => i.label === 'Pessoal')!
    expect([a.type, a.checked, b.checked]).toEqual(['checkbox', true, false])
    ;(b.click as () => void)()
    expect(opened).toEqual(['b'])
    expect(accelOf(build('linux'), 'Novo espaço de trabalho…')).toBe('Ctrl+Alt+N')
    const dock = dockTemplate({ workspaces, openWorkspace: (id) => opened.push(id), newWorkspace: () => sent.push('new-workspace') })
    expect(dock.map((i) => i.label)).toEqual(['TCHEERP', 'Pessoal', undefined, 'Novo espaço de trabalho…'])
  })
  it('Flutuar / encaixar no menu Sessão: ⇧⌘F no mac, Ctrl+Shift+F no Linux', () => {
    expect(accelOf(build('mac'), 'Flutuar / encaixar painel')).toBe('Cmd+Shift+F')
    expect(accelOf(build('linux'), 'Flutuar / encaixar painel')).toBe('Ctrl+Shift+F')
    const sessao = menuTemplate({ send: () => {}, quitAll: () => {}, platform: 'mac', bindings: resolveBindings('mac', {}) }).find((m) => m.label === 'Sessão')!
    expect((sessao.submenu as MenuItemConstructorOptions[]).some((i) => i.label === 'Flutuar / encaixar painel')).toBe(true)
  })

  it('menu Janela: conectar a uma máquina remota e um grupo por conexão', () => {
    const calls: string[] = []
    const remote = [{ key: 'abcd1234', label: 'Cliente A · servidor', workspaces: [{ id: 'principal', name: 'Principal', open: true, sessions: 1, attention: 0, tabs: [], hidden: [], floating: [] }] }]
    const m = flat(
      menuTemplate({
        send: () => {},
        quitAll: () => {},
        platform: 'mac',
        bindings: resolveBindings('mac', {}),
        workspaces: [],
        remoteGroups: remote,
        connectRemote: () => calls.push('conectar'),
        openRemoteWorkspace: (key, id) => calls.push(`abrir ${key} ${id}`),
        disconnect: (key) => calls.push(`desconectar ${key}`),
      }),
    )
    const byLabel = (l: string) => m.find((i) => i.label === l)!
    ;(byLabel('Conectar a uma máquina remota…').click as () => void)()
    expect(byLabel('Cliente A · servidor').enabled).toBe(false)
    ;(m.find((i) => i.label === 'Principal' && i.type === 'checkbox')!.click as () => void)()
    ;(byLabel('Desconectar').click as () => void)()
    expect(calls).toEqual(['conectar', 'abrir abcd1234 principal', 'desconectar abcd1234'])
  })

  it('menu Janela: recados entre conexões', () => {
    let n = 0
    const m = flat(menuTemplate({ send: () => {}, quitAll: () => {}, platform: 'mac', bindings: resolveBindings('mac', {}), openRecados: () => n++ }))
    ;(m.find((i) => i.label === 'Recados entre conexões…')!.click as () => void)()
    expect(n).toBe(1)
  })

  it('menu Janela: sem connectRemote (Windows) não oferece conectar a uma máquina remota', () => {
    const m = flat(menuTemplate({ send: () => {}, quitAll: () => {}, platform: 'linux', bindings: resolveBindings('linux', {}), workspaces: [] }))
    expect(m.some((i) => i.label === 'Conectar a uma máquina remota…')).toBe(false)
  })
})
