/**
 * Pedidos de permissão do Chromium. Microfone só para a interface do app (quadro principal), nunca para páginas
 * HTML abertas nos painéis (iframe); câmera nunca. O resto segue liberado, como é o padrão do Electron.
 */
export function allowPermission(permission: string, d: { isMainFrame: boolean; mediaTypes?: string[]; mediaType?: string }): boolean {
  if (permission !== 'media') return true
  const kinds = d.mediaTypes ?? (d.mediaType ? [d.mediaType] : [])
  return d.isMainFrame && kinds.every((k) => k === 'audio')
}
