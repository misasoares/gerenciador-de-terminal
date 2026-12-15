import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { remoteResponse, type RemoteRead } from '../../src/main/media-protocol'
import { limiter, parseRead, READ_CHUNK_BYTES, readCommand } from '../../src/main/remote/read-file'

const dir = fs.mkdtempSync('/tmp/gtm-')
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }))

// o comando de verdade, num sh de verdade (o ssh só o transporta)
const calls: { start: number; count: number }[] = []
const read: RemoteRead = async (p, start, count) => {
  calls.push({ start, count })
  return parseRead(execFileSync('/bin/sh', ['-c', readCommand(p, start, count)], { maxBuffer: 64 * 1024 * 1024 }))
}
const file = (name: string, data: Buffer) => {
  const p = path.join(dir, name)
  fs.writeFileSync(p, data)
  return p
}
const bytes = async (r: Response) => Buffer.from(await r.arrayBuffer())
const big = Buffer.from(Uint8Array.from({ length: READ_CHUNK_BYTES * 2 + 777 }, (_, i) => (i * 31 + (i >> 8)) & 255))

describe.skipIf(process.platform === 'win32')('arquivo da máquina remota pelo gt-file', () => {
  it('inteiro, em pedaços, byte a byte, com nome cheio de caracteres do shell', async () => {
    const p = file(`relatório d'água $(id) "1".pdf`, big)
    const r = await remoteResponse(p, null, read)
    expect(r.status).toBe(200)
    expect(r.headers.get('content-type')).toBe('application/pdf')
    expect(r.headers.get('content-length')).toBe(String(big.length))
    expect((await bytes(r)).equals(big)).toBe(true)
  })
  it('intervalos: meio, aberto e sufixo', async () => {
    const p = file('v.mp4', big)
    const mid = await remoteResponse(p, 'bytes=100-299', read)
    expect(mid.status).toBe(206)
    expect(mid.headers.get('content-range')).toBe(`bytes 100-299/${big.length}`)
    expect((await bytes(mid)).equals(big.subarray(100, 300))).toBe(true)
    const open = await remoteResponse(p, `bytes=${READ_CHUNK_BYTES - 5}-`, read)
    expect((await bytes(open)).equals(big.subarray(READ_CHUNK_BYTES - 5))).toBe(true)
    const tail = await remoteResponse(p, 'bytes=-50', read)
    expect((await bytes(tail)).equals(big.subarray(-50))).toBe(true)
  })
  it('só busca o próximo pedaço quando alguém lê', async () => {
    const p = file('p.mp4', big)
    calls.length = 0
    const r = await remoteResponse(p, 'bytes=0-', read)
    await new Promise((ok) => setTimeout(ok, 20))
    expect(calls).toHaveLength(1)
    await r.body!.cancel()
  })
  it('vazio, inexistente e conexão caída', async () => {
    expect((await bytes(await remoteResponse(file('v.txt', Buffer.alloc(0)), null, read))).length).toBe(0)
    expect((await remoteResponse(path.join(dir, 'nada.pdf'), null, read)).status).toBe(404)
    const r = await remoteResponse('/x.pdf', null, async () => { throw new Error('caiu') })
    expect(r.status).toBe(502)
    expect(await r.text()).toContain('caiu')
  })
  it('texto do shell antes do marcador é ignorado; resposta sem marcador é erro', () => {
    expect(parseRead(Buffer.from('oi do bashrc\nGT-SIZE:3\nabc'))).toEqual({ size: 3, bytes: Buffer.from('abc') })
    expect(() => parseRead(Buffer.from('lixo'))).toThrow()
    expect(() => readCommand('relativo.png', 0, 1)).toThrow()
  })
  it('limiter: nunca passa do limite e libera a vaga quando falha', async () => {
    const slot = limiter(2)
    let now = 0
    let max = 0
    const job = (fail: boolean) => slot(async () => {
      max = Math.max(max, ++now)
      await new Promise((ok) => setTimeout(ok, 5))
      now--
      if (fail) throw new Error('x')
    })
    await Promise.allSettled([true, false, true, false, false].map(job))
    expect(max).toBe(2)
  })
})
