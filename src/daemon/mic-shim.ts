import fs from 'node:fs'
import path from 'node:path'
import { shq } from './shell-quote'

/** o que roda a gravação: o binário do app (como Node) e o gt-mic.js */
export interface MicShim {
  command: string
  script: string
}

/**
 * Sem placa padrão, o módulo nativo do Claude Code falha e ele grava pelo `arecord` do PATH. Com a placa à vista,
 * ele abre a do servidor e grava silêncio.
 */
const ASOUND_CONF = 'pcm.!default { type hw card 99 }\nctl.!default { type hw card 99 }\n'

/** arecord das sessões remotas: a gravação do Claude vem do microfone do usuário; o resto vai para o do sistema */
export function shimScript(binDir: string, m: MicShim): string {
  return `#!/bin/sh
# gerenciador-terminal: leva o microfone do computador do usuário ao ditado do Claude Code (/voice).
own=${shq(binDir)}
last=
for a in "$@"; do last=$a; done
case " $* " in
  *" --version "*) echo 'arecord: version 1.2.9 (gerenciador-terminal)'; exit 0 ;;
  *" -r 16000 "*" -t raw "*)
    # sonda do Claude: ele só confere se o gravador continua vivo
    [ "$last" = /dev/null ] && exec sleep 5
    if [ "$last" = - ]; then
      export ELECTRON_RUN_AS_NODE=1
      exec ${shq(m.command)} ${shq(m.script)}
    fi
    ;;
esac
unset ALSA_CONFIG_PATH
rest=
IFS=:
for p in $PATH; do [ "$p" = "$own" ] || rest="$rest\${rest:+:}$p"; done
unset IFS
PATH=$rest
command -v arecord >/dev/null 2>&1 || { echo 'arecord: não instalado nesta máquina' >&2; exit 127; }
exec arecord "$@"
`
}

/**
 * O /etc/profile de algumas distribuições (Debian) redefine o PATH do zero. No primeiro prompt do bash, a pasta volta
 * se tiver sumido, e o PROMPT_COMMAND volta a ser o que era.
 */
function keepOnPath(bin: string, original: string | undefined): string {
  const restore = original ? `PROMPT_COMMAND=${shq(original)}; eval "$PROMPT_COMMAND"` : 'unset PROMPT_COMMAND'
  return `case ":$PATH:" in *:${shq(bin)}:*) ;; *) PATH=${shq(bin)}:"$PATH" ;; esac; ${restore}`
}

/** grava o substituto e a configuração de som em <home>/mic e devolve o ambiente dos painéis com os dois */
export function installMicShim(home: string, m: MicShim, env: Record<string, string>): Record<string, string> {
  const dir = path.join(home, 'mic')
  const bin = path.join(dir, 'bin')
  const conf = path.join(dir, 'asound.conf')
  const shim = path.join(bin, 'arecord')
  fs.mkdirSync(bin, { recursive: true, mode: 0o700 })
  fs.writeFileSync(conf, ASOUND_CONF)
  fs.writeFileSync(shim, shimScript(bin, m), { mode: 0o755 })
  fs.chmodSync(shim, 0o755)
  return {
    ...env,
    PATH: `${bin}:${env.PATH ?? '/usr/local/bin:/usr/bin:/bin'}`,
    ALSA_CONFIG_PATH: conf,
    PROMPT_COMMAND: keepOnPath(bin, env.PROMPT_COMMAND),
  }
}
