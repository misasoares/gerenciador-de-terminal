/** Ctrl+V puro: no Claude Code é o atalho de colar imagem; ⌘V e Ctrl+Shift+V seguem pelo colar nativo (evento paste) */
export function isCtrlV(e: { key: string; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; altKey: boolean }): boolean {
  return e.ctrlKey && !e.metaKey && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'v'
}

/** caminhos para digitar no terminal: aspas simples seguras, separados por espaço, com espaço no fim */
export function pathsToType(paths: string[]): string {
  return paths.map((p) => `'${p.replace(/'/g, `'\\''`)}' `).join('')
}
