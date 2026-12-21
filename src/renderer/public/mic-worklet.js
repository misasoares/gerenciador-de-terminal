// microfone do ditado remoto: junta 1600 amostras (100 ms a 16 kHz) por mensagem. Fica em public/ porque a CSP
// não aceita data:, que é como o Vite embutiria um arquivo pequeno
class Collect extends AudioWorkletProcessor {
  constructor() {
    super()
    this.buf = new Float32Array(1600)
    this.n = 0
  }
  process(inputs) {
    const ch = inputs[0][0]
    if (!ch) return true
    for (let i = 0; i < ch.length; i++) {
      this.buf[this.n++] = ch[i]
      if (this.n === this.buf.length) {
        this.port.postMessage(this.buf.slice())
        this.n = 0
      }
    }
    return true
  }
}
registerProcessor('gt-mic', Collect)
