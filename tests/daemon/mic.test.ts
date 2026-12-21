import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { MicBroker, type MicConn } from '../../src/daemon/mic'
import { Daemon } from '../../src/daemon/daemon'
import type { ServerMessage } from '../../src/shared/protocol'
import type { Proc } from '../../src/daemon/platform/procs'
import { connectApp } from '../helpers/app-client'
import { opts } from '../helpers/daemon'
import { connectRaw } from '../helpers/raw-client'
import { waitFor } from '../helpers/wait'

function fakeConn(o: Partial<MicConn> = {}) {
  const sent: ServerMessage[] = []
  const closers: (() => void)[] = []
  return { role: 'app' as const, focusedPaneId: 'p1', windowFocused: true, ...o, send: (m: ServerMessage) => void sent.push(m), onClose: (f: () => void) => void closers.push(f), sent, close: () => closers.forEach((f) => f()) }
}
const recorder = () => fakeConn({ role: null, focusedPaneId: null, windowFocused: null })

describe('MicBroker', () => {
  it('manda mic.start só à janela em foco com o painel em foco', () => {
    const other = fakeConn({ focusedPaneId: 'p2' })
    const blurred = fakeConn({ windowFocused: false })
    const right = fakeConn()
    const { micId } = new MicBroker(() => [other, blurred, right]).open(recorder(), 'p1')
    expect(right.sent).toEqual([{ t: 'mic.start', paneId: 'p1', micId }])
    expect(other.sent).toEqual([])
    expect(blurred.sent).toEqual([])
  })

  it('recusa sem janela em foco (inclusive a que nunca informou o foco)', () => {
    for (const windowFocused of [false, null]) {
      expect(() => new MicBroker(() => [fakeConn({ windowFocused })]).open(recorder(), 'p1')).toThrow('microfone: nenhuma janela em foco neste painel')
    }
  })

  it('repassa o áudio só da janela dona e da gravação atual', () => {
    const win = fakeConn()
    const rec = recorder()
    const b = new MicBroker(() => [win])
    const { micId } = b.open(rec, 'p1')
    b.audio(fakeConn(), micId, 'X')
    b.audio(win, 'velho', 'X')
    b.audio(win, micId, 'AAAA')
    expect(rec.sent).toEqual([{ t: 'mic.audio', data: 'AAAA' }])
  })

  it('uma gravação por vez', () => {
    const b = new MicBroker(() => [fakeConn()])
    b.open(recorder(), 'p1')
    expect(() => b.open(recorder(), 'p1')).toThrow('microfone: já há uma gravação em andamento')
  })

  it('o substituto fecha: a janela para e outra gravação começa na hora, sem ser derrubada pela antiga', () => {
    const win = fakeConn()
    const rec = recorder()
    const b = new MicBroker(() => [win])
    const { micId } = b.open(rec, 'p1')
    rec.close()
    expect(win.sent.at(-1)).toEqual({ t: 'mic.stop', micId })
    const rec2 = recorder()
    const second = b.open(rec2, 'p1')
    rec.close()
    b.audio(win, second.micId, 'BBBB')
    expect(rec2.sent).toEqual([{ t: 'mic.audio', data: 'BBBB' }])
  })

  it('a janela fecha: o substituto termina e outra janela pode gravar', () => {
    const wins = [fakeConn()]
    const rec = recorder()
    const b = new MicBroker(() => wins)
    b.open(rec, 'p1')
    wins[0].close()
    expect(rec.sent).toEqual([{ t: 'mic.end', reason: 'a janela fechou' }])
    wins[0] = fakeConn()
    expect(b.open(recorder(), 'p1').micId).toBeTruthy()
  })

  it('end da janela entrega o motivo uma vez só', () => {
    const win = fakeConn()
    const rec = recorder()
    const b = new MicBroker(() => [win])
    const { micId } = b.open(rec, 'p1')
    b.end(fakeConn(), micId, 'intruso')
    b.end(win, micId, 'sem foco')
    b.end(win, micId, 'de novo')
    expect(rec.sent).toEqual([{ t: 'mic.end', reason: 'sem foco' }])
  })
})

describe('microfone no daemon', () => {
  let d: Daemon | null = null
  afterEach(async () => {
    await d?.stop(true)
    d = null
  })

  it('leva o som da janela ao substituto e usa o painel do processo, não o GT_PANE_ID herdado', async () => {
    const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'gt-m-')))
    let procs: Proc[] = []
    const o = opts(home, { snapshotProcs: async () => procs })
    d = await Daemon.start(o)
    const app = await connectApp(o.socketPath)
    const mk = async () => (await app.client.request<{ paneId: string }>({ t: 'pane.create', cwd: home, accountId: null, cols: 80, rows: 24 })).paneId
    const a = await mk()
    const b = await mk()
    const pidFile = path.join(home, 'pid')
    app.client.send({ t: 'pane.input', paneId: b, data: `echo $$ > '${pidFile}'\r` })
    const pidB = Number(await waitFor(() => fs.existsSync(pidFile) && fs.readFileSync(pidFile, 'utf8').trim()))
    procs = [
      { pid: pidB, ppid: 1, stat: 'Ss', args: 'sh' },
      { pid: 424242, ppid: pidB, stat: 'S+', args: 'arecord' },
    ]
    const got: ServerMessage[] = []
    app.client.onMessage((m) => void got.push(m))
    await app.client.request({ t: 'pane.focus', paneId: b, windowFocused: true })
    const raw = await connectRaw(o.socketPath)
    raw.send({ t: 'mic.open', paneId: a, pid: 424242 }, 1)
    const start = await waitFor(() => got.find((m) => m.t === 'mic.start') ?? null)
    expect(start).toMatchObject({ t: 'mic.start', paneId: b })
    await app.client.request({ t: 'mic.audio', micId: (start as { micId: string }).micId, data: 'AAAA' })
    expect(await raw.waitLine((m) => (m as ServerMessage).t === 'mic.audio' && m)).toEqual({ t: 'mic.audio', data: 'AAAA' })
    raw.close()
    await waitFor(() => got.find((m) => m.t === 'mic.stop') ?? null)
    app.client.close()
  })

  it('arecord que morre enquanto o painel é procurado não deixa gravação presa', async () => {
    const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'gt-m-')))
    let release = () => {}
    let asked = 0
    const o = opts(home, { snapshotProcs: () => (++asked === 1 ? new Promise<Proc[]>((r) => (release = () => r([]))) : Promise.resolve([])) })
    d = await Daemon.start(o)
    const app = await connectApp(o.socketPath)
    const { paneId } = await app.client.request<{ paneId: string }>({ t: 'pane.create', cwd: home, accountId: null, cols: 80, rows: 24 })
    const got: ServerMessage[] = []
    app.client.onMessage((m) => void got.push(m))
    await app.client.request({ t: 'pane.focus', paneId, windowFocused: true })
    const dead = await connectRaw(o.socketPath)
    dead.send({ t: 'mic.open', paneId, pid: 1111111 }, 1)
    await waitFor(() => asked > 0)
    dead.close()
    await new Promise((r) => setTimeout(r, 100))
    release()
    await new Promise((r) => setTimeout(r, 50))
    expect(got.some((m) => m.t === 'mic.start')).toBe(false)
    const raw = await connectRaw(o.socketPath)
    raw.send({ t: 'mic.open', paneId, pid: 2222222 }, 1)
    expect(await raw.waitLine((m) => (m as ServerMessage).t === 'reply' && m)).toMatchObject({ ok: true })
    raw.close()
    app.client.close()
  })
})
