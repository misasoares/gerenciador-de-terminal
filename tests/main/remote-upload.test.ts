import fs from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { RemoteConnection } from '../../src/main/remote/connection'
import { pastePlan, UPLOAD_MAX_BYTES, uploadCommand, uploadName } from '../../src/main/remote/upload'
import type { SshRunner } from '../../src/main/remote/ssh'
import type { Conn } from '../../src/main/remote/config'

const conn: Conn = { id: 'abcd1234', machine: { id: 'm', name: 'servidor', address: 'gt-x64', clients: [] }, client: { id: 'c', name: 'Cliente A', user: 'web01' } }

const dirs: string[] = []
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true })
})

describe('uploadName', () => {
  it('nome saneado', () => {
    expect(uploadName('print da tela (1).png', new Date(2026, 11, 4, 9, 5, 7, 12))).toBe('20261204-090507-012-print-da-tela-1-.png')
  })
  it('acento, aspas e barra viram traço; nome vazio vira "arquivo"', () => {
    const d = new Date(2026, 0, 2, 3, 4, 5, 6)
    expect(uploadName("ação d'água/x.png", d)).toBe('20260102-030405-006-a-o-d-gua-x.png')
    expect(uploadName('', d)).toBe('20260102-030405-006-arquivo')
  })
  it('nome longo fica em 80 caracteres e mantém a extensão', () => {
    const n = uploadName(`${'a'.repeat(200)}.png`, new Date(2026, 0, 1))
    expect(n.length).toBeLessThanOrEqual(20 + 80)
    expect(n.endsWith('.png')).toBe(true)
  })
})

describe('uploadCommand', () => {
  it('cria a pasta do dev, limpa envios velhos, grava por arquivo temporário e devolve o caminho', () => {
    const c = uploadCommand('misael', '20261204-090507-012-x.png')
    expect(c).toContain('D="$HOME/.gerenciador-terminal/devs/misael/uploads"')
    expect(c).toContain('mkdir -p "$D"')
    expect(c).toContain('-mmin +10080 -delete')
    expect(c).toContain('cat > "$T"')
    expect(c).toContain('mv -f "$T" "$D/20261204-090507-012-x.png"')
    expect(c).toContain(`printf '%s\\n' "$D/20261204-090507-012-x.png"`)
  })
  it('recusa apelido ou nome fora do formato (nada de injeção no shell)', () => {
    expect(() => uploadCommand('a"; rm -rf ~; "', 'x.png')).toThrow()
    expect(() => uploadCommand('misael', 'x$(id).png')).toThrow()
  })
})

describe('pastePlan', () => {
  it('arquivo copiado no Finder: envia o arquivo, mesmo com o nome como texto', () => {
    expect(pastePlan({ fileUrls: ['file:///Users/m/Desktop/a%20b.png'], hasImage: true, text: 'a b.png' })).toEqual({ kind: 'files', paths: ['/Users/m/Desktop/a b.png'] })
  })
  it('imagem sem texto: envia a imagem', () => {
    expect(pastePlan({ fileUrls: [], hasImage: true, text: '' })).toEqual({ kind: 'image' })
  })
  it('imagem com texto: colar normal', () => {
    expect(pastePlan({ fileUrls: [], hasImage: true, text: 'oi' })).toEqual({ kind: 'text' })
  })
  it('só texto ou vazio: colar normal', () => {
    expect(pastePlan({ fileUrls: [], hasImage: false, text: 'oi' })).toEqual({ kind: 'text' })
    expect(pastePlan({ fileUrls: [], hasImage: false, text: '' })).toEqual({ kind: 'text' })
  })
  it('endereços que não são file:// são ignorados', () => {
    expect(pastePlan({ fileUrls: ['https://x.com/a.png'], hasImage: false, text: '' })).toEqual({ kind: 'text' })
  })
})

describe('RemoteConnection.upload', () => {
  function make(reply: { code: number; stdout: string; stderr?: string }) {
    const calls: { args: string[]; stdin?: string | Buffer }[] = []
    const ssh: SshRunner = {
      async exec(args, o) {
        calls.push({ args, stdin: o?.stdin })
        if (args.includes('check')) return { code: 0, stdout: '', stderr: '' }
        return { code: reply.code, stdout: reply.stdout, stderr: reply.stderr ?? '' }
      },
    }
    const dir = fs.mkdtempSync('/tmp/gtu-')
    dirs.push(dir)
    const paths = { sock: path.join(dir, 'x.sock'), ctl: path.join(dir, 'x.ctl'), log: path.join(dir, 'x.log') }
    fs.writeFileSync(paths.sock, '') // repasse "vivo": ensure() não refaz a conexão
    return { c: new RemoteConnection({ conn, dev: 'misael', version: '0.9.0', runtime: null, paths, ssh }), calls }
  }

  it('envia pela entrada padrão e devolve o caminho', async () => {
    const dest = '/home/web01/.gerenciador-terminal/devs/misael/uploads/20261204-090507-012-imagem.png'
    const { c, calls } = make({ code: 0, stdout: `${dest}\n` })
    const bytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 255])
    const p = await c.upload(bytes, 'imagem.png', new Date(2026, 11, 4, 9, 5, 7, 12))
    expect(p).toBe(dest)
    const run = calls.find((x) => !x.args.includes('check'))!
    expect(run.stdin).toEqual(bytes)
    expect(run.args.at(-1)).toContain('20261204-090507-012-imagem.png')
    expect(run.args.some((a) => a.endsWith('gt-x64'))).toBe(true)
  })

  it('acima de 50 MB recusa sem chamar o ssh', async () => {
    const { c, calls } = make({ code: 0, stdout: '' })
    await expect(c.upload(Buffer.alloc(UPLOAD_MAX_BYTES + 1), 'grande.png')).rejects.toThrow('maior que 50 MB')
    expect(calls).toHaveLength(0)
  })

  it('falha do ssh vira erro com a última linha do stderr', async () => {
    const { c } = make({ code: 1, stdout: '', stderr: 'algo\nNo space left on device' })
    await expect(c.upload(Buffer.from('x'), 'a.png')).rejects.toThrow('No space left on device')
  })
})
