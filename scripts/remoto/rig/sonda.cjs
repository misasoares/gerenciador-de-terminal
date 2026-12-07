#!/usr/bin/env node
// Sonda do protocolo do daemon (uma linha JSON por mensagem; ver src/shared/framing.ts e protocol.ts).
// Só módulos nativos do Node: roda também com o binário do Electron em modo Node (ELECTRON_RUN_AS_NODE=1).
//
//   node sonda.cjs --sock <caminho> hello
//   node sonda.cjs --sock <caminho> criar --cwd <pasta>
//   node sonda.cjs --sock <caminho> digitar --pane <id> --texto <t>
//   node sonda.cjs --sock <caminho> retrato --pane <id> [--contem <texto>]
//   node sonda.cjs --sock <caminho> latencia --pane <id> [--n 20]
//
// Imprime uma linha JSON por resultado. Sai com código 1 em erro.
'use strict'
const net = require('net')

const PROTOCOL_VERSION = 2

function args() {
  const a = process.argv.slice(2)
  const o = { _: [] }
  for (let i = 0; i < a.length; i++) {
    if (a[i].startsWith('--')) o[a[i].slice(2)] = a[++i]
    else o._.push(a[i])
  }
  return o
}

function connect(sockPath) {
  return new Promise((resolve, reject) => {
    const s = net.createConnection(sockPath)
    let buf = ''
    let next = 1
    const pending = new Map()
    const listeners = new Set()
    s.setEncoding('utf8')
    s.on('data', (chunk) => {
      buf += chunk
      let i
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i)
        buf = buf.slice(i + 1)
        if (!line.trim()) continue
        let m
        try { m = JSON.parse(line) } catch { continue }
        if (m.t === 'reply' && pending.has(m.id)) {
          const p = pending.get(m.id)
          pending.delete(m.id)
          if (m.ok) p.resolve(m.result)
          else p.reject(new Error(m.error))
        } else {
          for (const l of listeners) l(m)
        }
      }
    })
    s.once('error', reject)
    s.once('connect', () => {
      s.removeListener('error', reject)
      s.on('error', () => {})
      resolve({
        request(req, ms = 20000) {
          const id = next++
          return new Promise((res, rej) => {
            const t = setTimeout(() => { pending.delete(id); rej(new Error('tempo esgotado: ' + req.t)) }, ms)
            pending.set(id, { resolve: (v) => { clearTimeout(t); res(v) }, reject: (e) => { clearTimeout(t); rej(e) } })
            s.write(JSON.stringify({ id, req }) + '\n')
          })
        },
        on(fn) { listeners.add(fn); return () => listeners.delete(fn) },
        close() { s.destroy() },
      })
    })
  })
}

async function hello(c) {
  return c.request({ t: 'hello', role: 'app', version: PROTOCOL_VERSION })
}

function out(o) { process.stdout.write(JSON.stringify(o) + '\n') }

async function main() {
  const o = args()
  const cmd = o._[0]
  if (!o.sock || !cmd) throw new Error('uso: sonda.cjs --sock <caminho> <hello|criar|digitar|retrato|latencia> ...')
  const c = await connect(o.sock)
  try {
    const h = await hello(c)
    switch (cmd) {
      case 'hello':
        out({ ok: true, ...h })
        break
      case 'criar': {
        const r = await c.request({ t: 'pane.create', cwd: o.cwd || process.env.HOME || '/', accountId: null, cols: 120, rows: 40 })
        out({ paneId: r.paneId })
        break
      }
      case 'digitar':
        await c.request({ t: 'pane.input', paneId: o.pane, data: (o.texto || '') + '\r' })
        out({ ok: true })
        break
      case 'retrato': {
        const t0 = Date.now()
        const r = await c.request({ t: 'pane.attach', paneId: o.pane }, 120000)
        const ms = Date.now() - t0
        const snap = String(r.snapshot || '')
        const res = { bytes: Buffer.byteLength(snap), ms }
        if (o.contem !== undefined) res.contem = snap.includes(o.contem)
        out(res)
        break
      }
      case 'latencia': {
        const n = Number(o.n || 20)
        await c.request({ t: 'pane.attach', paneId: o.pane }, 120000)
        const tempos = []
        for (let i = 0; i < n; i++) {
          const marca = `gtlat${process.pid}x${i}y`
          const t0 = process.hrtime.bigint()
          await new Promise((resolve, reject) => {
            let visto = ''
            const t = setTimeout(() => { off(); reject(new Error('marca não voltou: ' + marca)) }, 10000)
            const off = c.on((m) => {
              if (m.t !== 'pane.data' || m.paneId !== o.pane) return
              visto = (visto + m.data).slice(-4096)
              if (visto.includes(marca)) { clearTimeout(t); off(); resolve() }
            })
            c.request({ t: 'pane.input', paneId: o.pane, data: `echo ${marca}\r` }).catch(reject)
          })
          tempos.push(Number(process.hrtime.bigint() - t0) / 1e6)
          await new Promise((r) => setTimeout(r, 50))
        }
        tempos.sort((a, b) => a - b)
        const q = (p) => tempos[Math.min(tempos.length - 1, Math.floor(p * tempos.length))]
        out({ n, medianaMs: +q(0.5).toFixed(2), p95Ms: +q(0.95).toFixed(2), minMs: +tempos[0].toFixed(2), maxMs: +tempos[tempos.length - 1].toFixed(2) })
        break
      }
      default:
        throw new Error('comando desconhecido: ' + cmd)
    }
  } finally {
    c.close()
  }
}

main().catch((e) => { out({ ok: false, erro: e.message }); process.exit(1) })
