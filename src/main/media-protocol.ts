import fs from 'node:fs'
import { Readable } from 'node:stream'
import { protocol } from 'electron'
import { MEDIA_SCHEME, mediaTarget } from '../shared/media'
import { READ_CHUNK_BYTES } from './remote/read-file'

const TYPES: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml',
  avif: 'image/avif', bmp: 'image/bmp', ico: 'image/x-icon',
  mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm',
  mp3: 'audio/mpeg', wav: 'audio/wav', m4a: 'audio/mp4', aac: 'audio/aac', ogg: 'audio/ogg', oga: 'audio/ogg', opus: 'audio/ogg', flac: 'audio/flac',
  pdf: 'application/pdf',
  // visualização de HTML: a página e o que ela carrega por caminho relativo
  html: 'text/html; charset=utf-8', htm: 'text/html; charset=utf-8', css: 'text/css; charset=utf-8',
  js: 'text/javascript; charset=utf-8', mjs: 'text/javascript; charset=utf-8', json: 'application/json',
  woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf', txt: 'text/plain; charset=utf-8',
}

export function contentType(p: string): string {
  return TYPES[p.slice(p.lastIndexOf('.') + 1).toLowerCase()] ?? 'application/octet-stream'
}

/** "bytes=a-b" | "bytes=a-" | "bytes=-n" → intervalo dentro do arquivo; null = arquivo inteiro / inválido */
export function parseRange(h: string | null, size: number): { start: number; end: number } | null {
  const m = h?.match(/^bytes=(\d*)-(\d*)$/)
  if (!m || (!m[1] && !m[2])) return null
  const start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]))
  const end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1
  return start <= end && start < size ? { start, end } : null
}

/** antes do app ficar pronto: esquema padrão e seguro, com streaming (vídeo/áudio) e fetch */
export function registerMediaScheme(): void {
  protocol.registerSchemesAsPrivileged([{ scheme: MEDIA_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }])
}

/** lê um pedaço de um arquivo da máquina remota; null = não existe */
export type RemoteRead = (p: string, start: number, count: number) => Promise<{ size: number; bytes: Buffer } | null>

/** o PDF e o HTML aparecem num iframe, que não avisa erro: o motivo vai escrito na própria página */
function failure(status: number, text: string): Response {
  return new Response(text, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } })
}

/** resposta com o arquivo inteiro ou o intervalo pedido; body recebe início e fim (inclusivo) */
function fileResponse(p: string, size: number, range: string | null, body: (start: number, end: number) => ReadableStream): Response {
  const r = parseRange(range, size)
  const headers = { 'Content-Type': contentType(p), 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store' }
  if (!r) return new Response(size ? body(0, size - 1) : null, { status: 200, headers: { ...headers, 'Content-Length': String(size) } })
  return new Response(body(r.start, r.end), {
    status: 206,
    headers: { ...headers, 'Content-Length': String(r.end - r.start + 1), 'Content-Range': `bytes ${r.start}-${r.end}/${size}` },
  })
}

async function localResponse(p: string, range: string | null): Promise<Response> {
  const st = await fs.promises.stat(p).catch(() => null)
  if (!st?.isFile()) return failure(404, 'Arquivo não encontrado')
  return fileResponse(p, st.size, range, (start, end) => Readable.toWeb(fs.createReadStream(p, { start, end })) as ReadableStream)
}

/** arquivo da máquina: vem em pedaços, cada um só quando o visualizador pede mais */
export async function remoteResponse(p: string, range: string | null, read: RemoteRead): Promise<Response> {
  // o primeiro pedaço já vem com o tamanho (sufixo "bytes=-n" depende dele: começa do 0 e descarta)
  const guess = Number(range?.match(/^bytes=(\d+)-/)?.[1] ?? 0)
  let first: Awaited<ReturnType<RemoteRead>>
  try {
    first = await read(p, guess, READ_CHUNK_BYTES)
  } catch (e) {
    return failure(502, `Não consegui ler o arquivo na máquina: ${e instanceof Error ? e.message : String(e)}`)
  }
  if (!first) return failure(404, 'Arquivo não encontrado na máquina')
  const { size, bytes } = first
  return fileResponse(p, size, range, (start, end) => {
    let at = start
    let ready: Buffer | null = start === guess ? bytes : null
    return new ReadableStream<Uint8Array>(
      {
        async pull(c) {
          const want = Math.min(READ_CHUNK_BYTES, end - at + 1)
          let chunk = ready
          ready = null
          if (!chunk) {
            const r = await read(p, at, want)
            if (!r || r.size !== size) throw new Error('o arquivo mudou durante a leitura')
            chunk = r.bytes
          }
          if (chunk.length < want) throw new Error('a leitura do arquivo veio incompleta')
          c.enqueue(new Uint8Array(chunk.subarray(0, want)))
          at += want
          if (at > end) c.close()
        },
      },
      { highWaterMark: 0 },
    )
  })
}

/**
 * gt-file://local/<caminho>: arquivo deste computador; gt-file://r-<conexão>/<caminho>: arquivo da máquina remota,
 * lido pela conexão ssh. Os dois com Range (o vídeo avança sem baixar tudo).
 */
export function handleMediaProtocol(remoteRead: (conn: string) => RemoteRead | null): void {
  protocol.handle(MEDIA_SCHEME, async (req) => {
    const t = mediaTarget(req.url)
    if (!t) return failure(404, 'Arquivo não encontrado')
    const range = req.headers.get('range')
    if (t.remote === null) return localResponse(t.path, range)
    const read = remoteRead(t.remote)
    return read ? remoteResponse(t.path, range, read) : failure(502, 'Sem conexão com a máquina')
  })
}
