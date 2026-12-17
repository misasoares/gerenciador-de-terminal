import fs from 'node:fs'
import path from 'node:path'
import plugin from '../../mods/imagens/.claude-plugin/plugin.json?raw'
import hooks from '../../mods/imagens/hooks/hooks.json?raw'
import cited from '../../mods/imagens/hooks/cited.ts?raw'
import register from '../../mods/imagens/hooks/register.tsx?raw'

const FILES: [string, string][] = [
  ['.claude-plugin/plugin.json', plugin],
  ['hooks/hooks.json', hooks],
  ['hooks/cited.ts', cited],
  ['hooks/register.tsx', register],
]

/** grava o mod que mostra as imagens na conversa; o Claude não lê de dentro do pacote do app */
export function writeImageMod(dir: string): void {
  for (const [name, text] of FILES) {
    const file = path.join(dir, name)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, text)
  }
}
