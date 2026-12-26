import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = path.resolve(__dirname, '../..')

describe('notas da release', () => {
  it('feat vira Novo, fix vira Corrigido (Novo primeiro); o resto some', () => {
    const r = spawnSync('node', ['scripts/release-notes.mjs'], {
      cwd: ROOT,
      input: 'fix(abas): contorno da aba ativa\nfeat(atualizacao): atualização pelo app\ndocs: spec\nchore(release): 0.1.0\nfeat: tela nova\n',
      encoding: 'utf8',
    })
    expect(r.status).toBe(0)
    expect(r.stdout).toBe('- Novo: Atualização pelo app\n- Novo: Tela nova\n- Corrigido: Contorno da aba ativa\n')
  })
  it('sem feat/fix → Melhorias internas', () => {
    const r = spawnSync('node', ['scripts/release-notes.mjs'], { cwd: ROOT, input: 'docs: x\n', encoding: 'utf8' })
    expect(r.stdout).toBe('- Melhorias internas\n')
  })
})

describe('release.sh: guardas antes de mexer em qualquer coisa', () => {
  const pkg = () => fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')
  it('versão inválida ou não maior que a atual → erro, package.json intacto', () => {
    const before = pkg()
    for (const v of ['abc', '0.0.1', JSON.parse(before).version]) {
      const r = spawnSync('sh', ['scripts/release.sh', v], { cwd: ROOT, encoding: 'utf8' })
      expect(r.status).not.toBe(0)
      expect(r.stderr).toMatch(/versão/)
    }
    expect(pkg()).toBe(before)
  })
})

describe('limpeza das releases locais', () => {
  const run = (dist: string, v: string) => spawnSync('sh', ['scripts/limpar-releases.sh', dist, v], { cwd: ROOT, encoding: 'utf8' })
  const withDist = (fn: (dist: string) => void) => {
    const dist = fs.mkdtempSync(path.join(os.tmpdir(), 'gt dist-'))
    try {
      for (const d of ['release-0.9.0', 'release-0.16.2', 'release-0.17.0', 'mac-arm64']) {
        fs.mkdirSync(path.join(dist, d))
        fs.writeFileSync(path.join(dist, d, 'x'), '')
      }
      fn(dist)
    } finally {
      fs.rmSync(dist, { recursive: true, force: true })
    }
  }
  it('mantém só a versão informada e o resto do dist', () => {
    withDist((dist) => {
      expect(run(dist, '0.17.0').status).toBe(0)
      expect(fs.readdirSync(dist).sort()).toEqual(['mac-arm64', 'release-0.17.0'])
    })
  })
  it('versão a manter não existe → erro e nada apagado', () => {
    withDist((dist) => {
      expect(run(dist, '0.18.0').status).not.toBe(0)
      expect(fs.readdirSync(dist)).toHaveLength(4)
    })
  })
})

describe('máquina remota', () => {
  it('scripts da máquina remota têm sintaxe válida', () => {
    for (const f of ['preparar-maquina.sh', 'novo-cliente.sh', 'runtime-dev.sh']) {
      const r = spawnSync('sh', ['-n', path.join(ROOT, 'scripts/remoto', f)], { encoding: 'utf8' })
      expect({ f, status: r.status, err: r.stderr }).toEqual({ f, status: 0, err: '' })
    }
  })
})
