/** mídia que o painel de arquivo mostra no lugar do editor */
export type MediaKind = 'image' | 'video' | 'audio' | 'pdf'

const KINDS: [RegExp, MediaKind][] = [
  [/\.(png|jpe?g|gif|webp|svg|avif|bmp|ico)$/i, 'image'],
  [/\.(mp4|mov|webm|m4v)$/i, 'video'],
  [/\.(mp3|wav|m4a|ogg|oga|flac|aac|opus)$/i, 'audio'],
  [/\.pdf$/i, 'pdf'],
]

/** extensões de mídia (os links de caminho no terminal também as reconhecem) */
export const MEDIA_EXT = 'png|jpe?g|gif|webp|svg|avif|bmp|ico|mp4|mov|webm|m4v|mp3|wav|m4a|ogg|oga|flac|aac|opus|pdf'

export function mediaKind(p: string): MediaKind | null {
  return KINDS.find(([re]) => re.test(p))?.[1] ?? null
}

/** página que o painel mostra renderizada */
export const isHtml = (p: string): boolean => /\.html?$/i.test(p)

/** esquema servido pelo processo principal (streaming, com Range para o vídeo avançar) */
export const MEDIA_SCHEME = 'gt-file'
const LOCAL_HOST = 'local'
const REMOTE_HOST = /^r-([a-z0-9-]+)$/

/**
 * endereço do arquivo no protocolo; a versão (mtime) força recarregar quando o arquivo muda.
 * remote = id da conexão quando o arquivo está numa máquina remota; null = neste computador
 */
export function mediaUrl(p: string, version: number, remote: string | null): string {
  return `${MEDIA_SCHEME}://${remote === null ? LOCAL_HOST : `r-${remote}`}${p.split('/').map(encodeURIComponent).join('/')}?v=${version}`
}

/** de onde é o arquivo de um endereço do protocolo e o caminho absoluto; null se não for nosso */
export function mediaTarget(url: string): { remote: string | null; path: string } | null {
  let u: URL
  try {
    u = new URL(url)
  } catch {
    return null
  }
  if (u.protocol !== `${MEDIA_SCHEME}:`) return null
  const remote = u.host === LOCAL_HOST ? null : REMOTE_HOST.exec(u.host)?.[1]
  if (remote === undefined) return null
  try {
    return { remote, path: decodeURIComponent(u.pathname) }
  } catch {
    return null
  }
}
