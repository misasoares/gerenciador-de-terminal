import { shq } from '../../daemon/shell-quote'

/** quanto vem por leitura: a conexão só fica ocupada durante o pedaço (vídeo pausado não segura um canal do ssh) */
export const READ_CHUNK_BYTES = 2 * 1024 * 1024
/** leituras ao mesmo tempo por conexão: o sshd aceita 10 canais por padrão e o terminal também usa a conexão */
export const READ_CONCURRENCY = 4

const SIZE = Buffer.from('GT-SIZE:')
const MISSING = Buffer.from('GT-MISSING\n')

/** comando na máquina: uma linha com o tamanho do arquivo e, depois dela, até `count` bytes a partir de `start` */
export function readCommand(p: string, start: number, count: number): string {
  if (!p.startsWith('/') || p.includes('\0')) throw new Error(`caminho inválido: ${p}`)
  const f = shq(p)
  return [
    `if [ -f ${f} ] && [ -r ${f} ]`,
    `then printf 'GT-SIZE:%s\\n' $(wc -c < ${f})`,
    ...(count > 0 ? [`tail -c +${start + 1} ${f} | head -c ${count}`] : []),
    `else printf 'GT-MISSING\\n'`,
    'fi',
  ].join('; ')
}

/** null = o arquivo não existe (ou não dá para ler); o que o shell de lá escrever antes do marcador é ignorado */
export function parseRead(out: Buffer): { size: number; bytes: Buffer } | null {
  const at = out.indexOf(SIZE)
  if (at < 0) {
    if (out.includes(MISSING)) return null
    throw new Error('a máquina não respondeu à leitura do arquivo')
  }
  const nl = out.indexOf(10, at)
  const size = nl < 0 ? NaN : Number(out.subarray(at + SIZE.length, nl).toString('latin1').trim() || NaN)
  if (!Number.isInteger(size)) throw new Error('resposta inválida da máquina na leitura do arquivo')
  return { size, bytes: out.subarray(nl + 1) }
}

/** no máximo n tarefas ao mesmo tempo; as outras esperam a vez */
export function limiter(n: number): <T>(fn: () => Promise<T>) => Promise<T> {
  let running = 0
  const queue: (() => void)[] = []
  return async (fn) => {
    if (running >= n) await new Promise<void>((go) => queue.push(go))
    else running++
    try {
      return await fn()
    } finally {
      // passa a vaga direto para o próximo da fila
      const next = queue.shift()
      if (next) next()
      else running--
    }
  }
}
