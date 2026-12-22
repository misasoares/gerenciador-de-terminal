import type { MicAllow } from '../../shared/bridge'
import type { ClientRequest } from '../../shared/protocol'

/** o microfone só abre se o usuário teclou no painel há no máximo esse tempo */
export const KEY_WINDOW_MS = 2000
export const MAX_MS = 600_000
/** pedaços de 100 ms sem resposta do daemon: 2 s de atraso; além disso o áudio é descartado */
export const MAX_IN_FLIGHT = 20
const NOTICE_MS = 5000

export interface MicView {
  paneId: string
  recording: boolean
  text: string
}

const NOTICES: Record<Exclude<MicAllow, 'ok' | 'ask'>, string> = {
  asked: 'Microfone permitido: segure o espaço de novo',
  denied: 'Microfone não permitido para esta conexão',
  'os-denied': 'O macOS bloqueou o microfone: Ajustes › Privacidade e Segurança › Microfone',
  unsupported: 'O ditado remoto só funciona com o app no Mac',
}

/** tecla pressionada agora nesta janela */
export class KeyHold {
  private code: string | null = null
  private waiting: (() => void)[] = []

  down(code: string): void {
    this.code = code
  }

  up(code: string): void {
    if (code === this.code) this.clear()
  }

  clear(): void {
    this.code = null
    for (const ok of this.waiting.splice(0)) ok()
  }

  released(): Promise<void> {
    return this.code === null ? Promise.resolve() : new Promise((ok) => void this.waiting.push(ok))
  }
}

/** amostras de -1 a 1 → PCM de 16 bits little-endian, em base64 */
export function pcm16Base64(s: Float32Array): string {
  const v = new DataView(new ArrayBuffer(s.length * 2))
  for (let i = 0; i < s.length; i++) {
    const x = Math.max(-1, Math.min(1, s[i]))
    v.setInt16(i * 2, x < 0 ? x * 32768 : x * 32767, true)
  }
  let bin = ''
  for (let i = 0; i < v.byteLength; i++) bin += String.fromCharCode(v.getUint8(i))
  return btoa(bin)
}

export interface MicDeps {
  /** janela em foco com este painel em foco */
  looking(paneId: string): boolean
  lastKeyAt(paneId: string): number
  now(): number
  /** ask = false só consulta a resposta salva ('ask' = ainda não respondeu); true faz a pergunta */
  allow(ask: boolean): Promise<MicAllow>
  /** a tecla que o usuário segura subiu */
  released(): Promise<void>
  /** abre o microfone e entrega pedaços de 100 ms; devolve como soltar */
  capture(onChunk: (s: Float32Array) => void): Promise<() => void>
  request(r: ClientRequest): Promise<unknown>
  show(v: MicView | null): void
}

interface Active {
  paneId: string
  micId: string
  release: (() => void) | null
  timer: ReturnType<typeof setTimeout> | null
}

/**
 * Microfone desta janela para o ditado de uma sessão remota. O pedido vem do servidor, então todas as regras que
 * protegem o usuário (foco, tecla recente, permissão, tempo máximo) são conferidas aqui.
 */
export class MicSession {
  private active: Active | null = null
  private notice: ReturnType<typeof setTimeout> | undefined

  constructor(private readonly d: MicDeps) {}

  async start(paneId: string, micId: string): Promise<void> {
    this.close()
    if (!this.d.looking(paneId) || this.d.now() - this.d.lastKeyAt(paneId) > KEY_WINDOW_MS) {
      this.sendEnd(micId, 'o painel não está em uso')
      return
    }
    const a: Active = { paneId, micId, release: null, timer: null }
    this.active = a
    let answer = await this.d.allow(false).catch((): MicAllow => 'denied')
    if (answer === 'ask') {
      // no macOS o espaço aciona o botão em foco: com a tecla pressionada, a pergunta se responderia sozinha
      if (this.active === a) this.show({ paneId, recording: false, text: 'Solte o espaço para permitir o microfone' })
      await this.d.released()
      if (this.active && this.active !== a) return
      answer = await this.d.allow(true).catch((): MicAllow => 'denied')
    }
    if (answer === 'ask') answer = 'denied'
    if (answer !== 'ok') return this.refuse(a, NOTICES[answer])
    if (this.active !== a) return
    let inFlight = 0
    let release: () => void
    try {
      release = await this.d.capture((s) => {
        if (this.active !== a || inFlight >= MAX_IN_FLIGHT) return
        inFlight++
        const done = () => void inFlight--
        this.d.request({ t: 'mic.audio', micId, data: pcm16Base64(s) }).then(done, done)
      })
    } catch {
      return this.refuse(a, 'Não consegui abrir o microfone')
    }
    // soltou o espaço enquanto o microfone abria
    if (this.active !== a) return release()
    a.release = release
    a.timer = setTimeout(() => this.endHere(a), MAX_MS)
    this.show({ paneId, recording: true, text: '● microfone' })
  }

  /** o Claude encerrou a gravação */
  stop(micId: string): void {
    if (this.active?.micId === micId) this.close()
  }

  /** a janela ou o painel pode ter perdido o foco */
  checkFocus(): void {
    if (this.active && !this.d.looking(this.active.paneId)) this.endHere(this.active)
  }

  disconnected(): void {
    this.close()
  }

  private endHere(a: Active): void {
    if (this.active !== a) return
    this.close()
    this.sendEnd(a.micId, null)
  }

  /** a pergunta de permissão tira o foco e já encerra a gravação; o aviso aparece mesmo assim */
  private refuse(a: Active, text: string): void {
    if (this.active === a) {
      this.close()
      this.sendEnd(a.micId, text)
    } else if (this.active) return
    this.show({ paneId: a.paneId, recording: false, text })
    this.notice = setTimeout(() => this.show(null), NOTICE_MS)
  }

  private close(): void {
    const a = this.active
    if (!a) return
    this.active = null
    if (a.timer) clearTimeout(a.timer)
    a.release?.()
    if (a.release) this.show(null)
  }

  private show(v: MicView | null): void {
    clearTimeout(this.notice)
    this.d.show(v)
  }

  private sendEnd(micId: string, reason: string | null): void {
    this.d.request({ t: 'mic.end', micId, reason }).catch(() => {}) // conexão caiu: o daemon encerra sozinho
  }
}
