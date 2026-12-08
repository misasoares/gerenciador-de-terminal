import { fileURLToPath } from 'node:url'
import { DEV_NAME_RE } from './config'

/** limite por arquivo enviado à máquina (colar imagem, arrastar arquivo) */
export const UPLOAD_MAX_BYTES = 50 * 1024 * 1024

/** envios mais velhos que isso são apagados a cada envio novo */
const UPLOAD_MAX_AGE_MIN = 7 * 24 * 60

const NAME_RE = /^[A-Za-z0-9._-]+$/
const pad = (n: number, w = 2) => String(n).padStart(w, '0')

/** "<aaaammdd-hhmmss-mmm>-<nome saneado>": só [A-Za-z0-9._-], o resto vira '-', no máximo 80 caracteres (a extensão fica) */
export function uploadName(original: string, now: Date): string {
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}-${pad(now.getMilliseconds(), 3)}`
  let clean = original.replace(/[^A-Za-z0-9._-]/g, '-').replace(/-+/g, '-').replace(/^[.-]+/, '')
  if (!clean) clean = 'arquivo'
  if (clean.length > 80) {
    const ext = /\.[A-Za-z0-9]{1,8}$/.exec(clean)?.[0] ?? ''
    clean = clean.slice(0, 80 - ext.length) + ext
  }
  return `${stamp}-${clean}`
}

/**
 * Comando na máquina: os bytes chegam pela entrada padrão, vão para um temporário e só ganham o nome final inteiros.
 * A pasta é a do dev (a mesma GT_HOME que a preparação usa); a saída é o caminho absoluto do arquivo.
 */
export function uploadCommand(dev: string, name: string): string {
  if (!DEV_NAME_RE.test(dev)) throw new Error(`apelido inválido: ${dev}`)
  if (!NAME_RE.test(name)) throw new Error(`nome de envio inválido: ${name}`)
  return [
    `D="$HOME/.gerenciador-terminal/devs/${dev}/uploads"`,
    `mkdir -p "$D" || exit 1`,
    `find "$D" -type f -mmin +${UPLOAD_MAX_AGE_MIN} -delete 2>/dev/null`,
    `T="$D/.${name}.part"`,
    `cat > "$T" && mv -f "$T" "$D/${name}" && printf '%s\\n' "$D/${name}"`,
  ].join('; ')
}

export type PastePlan = { kind: 'files'; paths: string[] } | { kind: 'image' } | { kind: 'text' }

/**
 * O que um colar na janela remota faz: arquivo copiado (Finder/gerenciador de arquivos) é enviado; imagem sem
 * texto (print, "copiar imagem" do navegador) é enviada como PNG; o resto é o colar de texto de sempre.
 */
export function pastePlan(c: { fileUrls: string[]; hasImage: boolean; text: string }): PastePlan {
  const paths = c.fileUrls
    .map((u) => u.trim())
    .filter((u) => u.startsWith('file://'))
    .map((u) => fileURLToPath(u))
  if (paths.length > 0) return { kind: 'files', paths }
  if (c.hasImage && c.text.trim() === '') return { kind: 'image' }
  return { kind: 'text' }
}
