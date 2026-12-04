import { formatAccel, platformOf, resolveBindings, type Bindings, type KeyOverrides } from '../../shared/keybindings'
import { setKeyContext } from './keys'

export const platform = platformOf(window.gt.platform)

let active: Bindings = resolveBindings(platform, {})
let suspended = false

function push(): void {
  const b: Bindings = suspended ? Object.fromEntries(Object.keys(active).map((k) => [k, null])) : active
  window.gt.setKeybindings(b)
  setKeyContext({ platform, bound: new Set(Object.values(b).filter((v): v is string => !!v)) })
}

/** preferências mudaram: resolve, reconstrói o menu e atualiza o que o xterm deixa passar */
export function syncKeybindings(overrides: KeyOverrides): void {
  active = resolveBindings(platform, overrides)
  push()
}

/** atalho de uma ação como o usuário vê nesta plataforma ("⌘T" no Mac, "Ctrl+Shift+T" no Windows/Linux); '' se não tiver */
export function keyLabel(id: string): string {
  const a = active[id]
  return a ? formatAccel(platform, a) : ''
}

/** a mesma ação com outra tecla final: "⌘1…9", "Alt+1…9", "⌥⌘←→" */
export function keyRangeLabel(id: string, key: string): string {
  const a = active[id]
  if (!a) return ''
  const parts = a.split('+')
  parts.pop()
  return formatAccel(platform, [...parts, 'X'].join('+')).replace(/X$/, key)
}

/** tecla modificadora de clique/roda/Enter: ⌘ no Mac, Ctrl no resto */
export const MOD_KEY = platform === 'mac' ? '⌘' : 'Ctrl'
export const isModKey = (e: { metaKey: boolean; ctrlKey: boolean }) => (platform === 'mac' ? e.metaKey : e.ctrlKey)

/** gravando um atalho na tela de Preferências: desliga os atalhos para a combinação não disparar a ação */
export function suspendShortcuts(on: boolean): void {
  if (suspended === on) return
  suspended = on
  push()
}
