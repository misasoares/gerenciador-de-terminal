# Bancada da máquina remota

Contêiner Linux arm64 com sshd que faz o papel da máquina do cliente na fase 0 (validação) do desenho
`docs/superpowers/specs/2026-12-04-maquina-remota-design.md`. Descartável: nada aqui entra no produto.

- `subir.sh`: copia o repositório para `~/.cache/gt-rig/work` (o Colima só compartilha o HOME com a VM),
  gera o bundle no Mac, sobe o contêiner `gt-rig` (sshd em `127.0.0.1:2222`, usuário `gt`, código em `/work`)
  e roda `npm ci` lá dentro. Pode rodar de novo: recria tudo com o código atual.
- `derrubar.sh [--tudo]`: remove o contêiner; com `--tudo`, apaga `~/.cache/gt-rig`.

Entrar: `ssh -F ~/.cache/gt-rig/ssh_config gt-rig`.

Por que arm64: o Electron x64 morre sob emulação no Apple Silicon. A validação do runtime x64 da release
é feita numa máquina de verdade (`validar-runtime-x64.sh`).

## Roteiro da validação (fase 0)

Tudo a partir do Mac. `S` abrevia a sonda pelo túnel:
`S() { node ~/gerenciador-de-terminal/scripts/remoto/rig/sonda.cjs --sock ~/.gtr/daemon.sock "$@"; }`

1. Bancada: `sh subir.sh` e `ssh -F ~/.cache/gt-rig/ssh_config gt-rig 'ldd /work/node_modules/electron/dist/electron | grep "not found" || echo LIBS-OK'`.
2. Daemon sem tela (P1): `sh daemon-remoto.sh subir && sh daemon-remoto.sh estado` → `daemon iniciado pid=…`.
   O daemon sobe por `bash -lc 'cd /work; … setsid nohup … &'`. Com `cd … && … &` o SSH não volta:
   o subshell do `&` herda a saída do SSH.
3. Socket repassado (P2): `sh tunel.sh subir && S hello`.
4. Terminal (P1): `P=$(S criar --cwd /home/gt | node -pe 'JSON.parse(require("fs").readFileSync(0)).paneId')`,
   `S digitar --pane $P --texto 'echo GT_OK_$((6*7))'`, `S retrato --pane $P --contem GT_OK_42`.
5. PATH (P6): `sh daemon-remoto.sh parar`, depois `subir` ou `subir --sem-login`, e compare
   `tr '\0' '\n' < /proc/<pid>/environ | grep ^PATH` no contêiner.
6. Queda do SSH (P3): no painel, `for i in $(seq 1 30); do echo tique-$i; sleep 1; done`; `sh tunel.sh cair`;
   ~15 s; `sh tunel.sh subir`; `S retrato --pane $P --contem tique-20`.
7. Queda sem aviso: `docker pause gt-rig` e cronometre até `ssh -F … -S ~/.gtr/c.ctl -O check gt-rig` falhar;
   `docker unpause gt-rig`, `sh tunel.sh subir`, `S hello`.
8. Números (P4): `S retrato --pane $P` depois de `seq 1 20000`; `S latencia --pane $P --n 20` pelo túnel e,
   para comparar, a mesma sonda dentro do contêiner em `/home/gt/.gt-misael/daemon.sock`
   (copie a sonda nova com `rsync -a scripts/remoto/rig/ ~/.cache/gt-rig/work/scripts/remoto/rig/`).
9. App pelo túnel: guarde uma cópia de `~/.claude/settings.json`, e com o túnel de pé
   `GT_HOME=~/.gtr ~/gerenciador-de-terminal/node_modules/.bin/electron ~/gerenciador-de-terminal --user-data-dir=~/.gtr/ud --remote-debugging-port=9333`.
   Não instale hooks. O app precisa do binário do Electron: `node node_modules/electron/install.js` uma vez.
10. Limpeza: `pkill -f node_modules/electron/dist`, `pgrep -fl node_modules/electron/dist` vazio,
    `sh tunel.sh cair`, `rm -rf ~/.gtr`, compare o `settings.json` com a cópia, `sh derrubar.sh`.

## Fase 2: conexão do app (runtime de desenvolvimento)

Sem release com o código desta branch, a máquina usa um runtime montado à mão, no mesmo formato do extraído da
AppImage. O executável é um script (com link simbólico o `ldd` acusa `libffmpeg.so`: o `$ORIGIN` vira a pasta do link):

```
ssh -F ~/.cache/gt-rig/ssh_config gt-rig 'R=~/.gerenciador-terminal/runtime/dev; mkdir -p $R/resources \
  && printf "#!/bin/sh\nexec /work/node_modules/electron/dist/electron \"\$@\"\n" > $R/gerenciador-de-terminal \
  && chmod +x $R/gerenciador-de-terminal && ln -sfn /work $R/resources/app.asar'
```

Integração da `RemoteConnection` com a bancada (mestre, preparação, repasse, queda e volta):

```
GT_RIG=1 npx vitest run tests/main/remote-rig.test.ts
```

O app de desenvolvimento conecta com `GT_REMOTE_RUNTIME=/home/gt/.gerenciador-terminal/runtime/dev`.

## Recados entre conexões (dois usuários)

A imagem tem dois usuários, `gt` e `gt2`, com a mesma chave. Para os dois usarem o mesmo runtime, monte-o fora das
pastas pessoais (`/opt/rt`, no formato da seção anterior, com permissão de leitura para todos) e abra o app com
`GT_REMOTE_RUNTIME=/opt/rt`. No `remotos.json` do app de teste, cadastre dois clientes da mesma máquina, um por usuário.
Para a queda no meio da entrega, `docker pause gt-rig` e mande o recado de uma sessão local: até ~15 s de pausa ele
entra uma vez só; acima disso a ferramenta responde que não sabe se chegou.
