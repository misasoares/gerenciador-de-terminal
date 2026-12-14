/** teto do texto que um programa pode pôr na área de transferência */
export const OSC52_MAX_BYTES = 1024 * 1024

/**
 * OSC 52 (`destinos;base64`): o programa do terminal, inclusive numa máquina remota, copia um texto.
 * Só escrita: o pedido de leitura (`?`) é ignorado, então a área de transferência do computador nunca vai para o programa.
 */
export function osc52Text(data: string): string | null {
  const sep = data.indexOf(';')
  if (sep < 0) return null
  const targets = data.slice(0, sep)
  const payload = data.slice(sep + 1)
  if (targets && !/[cs]/.test(targets)) return null // só a seleção primária do X11
  if (!payload || payload === '?' || payload.length > Math.ceil(OSC52_MAX_BYTES / 3) * 4) return null
  try {
    const bytes = Uint8Array.from(atob(payload), (ch) => ch.charCodeAt(0))
    if (bytes.length > OSC52_MAX_BYTES) return null
    return new TextDecoder().decode(bytes) || null
  } catch {
    return null
  }
}
