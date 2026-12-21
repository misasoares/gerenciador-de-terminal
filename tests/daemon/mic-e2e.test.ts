import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { build } from 'vite'
import { expect, it } from 'vitest'
import { Daemon } from '../../src/daemon/daemon'
import type { ServerMessage } from '../../src/shared/protocol'
import { connectApp } from '../helpers/app-client'
import { opts } from '../helpers/daemon'
import { waitFor } from '../helpers/wait'

it.skipIf(process.platform === 'win32')('arecord digitado no painel grava o som que a janela manda e solta o microfone ao ser morto', async () => {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'gt-e-')))
  await build({ configFile: false, logLevel: 'error', build: { ssr: path.resolve('src/mic/main.ts'), outDir: home, emptyOutDir: false, rollupOptions: { output: { entryFileNames: 'gt-mic.mjs' } } } })
  // snapshotProcs undefined: o painel é achado pela árvore de processos de verdade, como no servidor
  const d = await Daemon.start(opts(home, { mic: { command: process.execPath, script: path.join(home, 'gt-mic.mjs') }, snapshotProcs: undefined }))
  try {
    const app = await connectApp(path.join(home, 'd.sock'))
    const got: ServerMessage[] = []
    app.client.onMessage((m) => void got.push(m))
    const { paneId } = await app.client.request<{ paneId: string }>({ t: 'pane.create', cwd: home, accountId: null, cols: 200, rows: 24 })
    await app.client.request({ t: 'pane.focus', paneId, windowFocused: true })
    const start = () => waitFor(() => got.find((m) => m.t === 'mic.start') as { micId: string; paneId: string } | undefined, 10_000)
    const type = (cmd: string) => app.client.send({ t: 'pane.input', paneId, data: `${cmd}\r` })

    type('GT_PANE_ID=herdado arecord -f S16_LE -r 16000 -c 1 -t raw -q - > a.raw; echo $? > a.fim')
    const first = await start()
    expect(first.paneId).toBe(paneId)
    const chunks = Array.from({ length: 10 }, (_, i) => Buffer.alloc(3200, i + 1))
    for (const b of chunks) await app.client.request({ t: 'mic.audio', micId: first.micId, data: b.toString('base64') })
    await app.client.request({ t: 'mic.end', micId: first.micId, reason: null })
    expect(await waitFor(() => fs.existsSync(path.join(home, 'a.fim')) && fs.readFileSync(path.join(home, 'a.fim'), 'utf8').trim())).toBe('0')
    expect(fs.readFileSync(path.join(home, 'a.raw')).equals(Buffer.concat(chunks))).toBe(true)

    // o Claude mata o gravador quando o espaço é solto
    got.length = 0
    type('arecord -f S16_LE -r 16000 -c 1 -t raw -q - > b.raw & echo $! > b.pid')
    const second = await start()
    process.kill(Number(fs.readFileSync(path.join(home, 'b.pid'), 'utf8')), 'SIGTERM')
    expect(await waitFor(() => got.find((m) => m.t === 'mic.stop'))).toEqual({ t: 'mic.stop', micId: second.micId })
    app.client.close()
  } finally {
    await d.stop(true)
  }
}, 30_000)
