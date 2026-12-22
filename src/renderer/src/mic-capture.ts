import type { BridgeEvent } from '../../shared/protocol'
import { KeyHold, MicSession } from './mic'
import { getUi, setUi, subscribeUi } from './store'

/** microfone do computador em pedaços de 100 ms, mono a 16 kHz (o Chromium converte a taxa) */
async function capture(onChunk: (s: Float32Array) => void): Promise<() => void> {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: false, noiseSuppression: true } })
  // sem saída de som: preso ao alto-falante, o contexto para calado quando a saída falha ou some
  const ctx = new AudioContext({ sampleRate: 16000, sinkId: { type: 'none' } } as AudioContextOptions)
  const release = () => {
    for (const t of stream.getTracks()) t.stop()
    void ctx.close().catch(() => {})
  }
  try {
    await ctx.audioWorklet.addModule('./mic-worklet.js')
    const node = new AudioWorkletNode(ctx, 'gt-mic', { numberOfOutputs: 0, channelCount: 1, channelCountMode: 'explicit' })
    node.port.onmessage = (e: MessageEvent<Float32Array>) => onChunk(e.data)
    ctx.createMediaStreamSource(stream).connect(node)
    return release
  } catch (e) {
    release()
    throw e
  }
}

const keys = new Map<string, number>()
/** tecla de verdade no terminal; a saída do xterm não serve, porque inclui respostas automáticas a programas */
export function noteKey(paneId: string): void {
  keys.set(paneId, Date.now())
}

const hold = new KeyHold()

const session = new MicSession({
  looking: (paneId) => document.hasFocus() && getUi().focusedPaneId === paneId,
  lastKeyAt: (paneId) => keys.get(paneId) ?? 0,
  now: () => Date.now(),
  allow: (ask) => window.gt.mic.allow(ask),
  released: () => hold.released(),
  capture,
  request: (r) => window.gt.request(r),
  show: (mic) => setUi({ mic }),
})

/** janela remota (espaço ou flutuante): atende os pedidos de microfone do daemon */
export function startMic(): void {
  window.gt.onEvent((e: BridgeEvent) => {
    if (e.t === 'mic.start') void session.start(e.paneId, e.micId)
    else if (e.t === 'mic.stop') session.stop(e.micId)
    else if (e.t === 'disconnected') session.disconnected()
  })
  // na captura: o xterm não deixa todas as teclas chegarem ao fim
  window.addEventListener('keydown', (e) => hold.down(e.code), true)
  window.addEventListener('keyup', (e) => hold.up(e.code), true)
  window.addEventListener('blur', () => {
    hold.clear()
    session.checkFocus()
  })
  subscribeUi(() => session.checkFocus())
}
