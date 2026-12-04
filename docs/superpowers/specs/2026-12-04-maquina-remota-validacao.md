# Máquina remota — resultado da validação (fase 0)

Data: 2026-12-04. Desenho: `2026-12-04-maquina-remota-design.md`. Bancada e roteiro: `scripts/remoto/rig/README.md`.

Bancada: contêiner `node:22-bookworm` arm64 (Colima, Mac Apple Silicon) com sshd, usuário `gt`, só as
bibliotecas do `.deb` do app; daemon do código desta branch (`out/` gerado no Mac, Electron 44.4.5 arm64).
A máquina x64 de verdade roda `scripts/remoto/rig/validar-runtime-x64.sh` (AppImage da release 0.8.2).

## Premissas

| | Premissa | Resultado | Evidência | Reproduzir |
|---|---|---|---|---|
| P1 | Daemon sobe sem tela, como Electron em modo Node, e abre terminal | **confirmada** | `daemon iniciado pid=210` sem `DISPLAY` nem Xvfb; `pane.create` + `pane.input 'echo GT_OK_$((6*7))'` → retrato com `GT_OK_42` (121 bytes, 3 ms) | README, passos 2 e 4 |
| P2 | Socket Unix repassado pelo mestre (`-O forward`) a partir do macOS | **confirmada** | `ssh -S ~/.gtr/c.ctl -O forward -L ~/.gtr/daemon.sock:/home/gt/.gt-misael/daemon.sock` → `hello` = `{"ok":true,"protocolVersion":2,…}` | README, passo 3 |
| P3 | Sessão e daemon sobrevivem à queda do SSH; o `attach` devolve o que aconteceu no intervalo | **confirmada** | laço `tique-1…30`; túnel caído aos ~5 s; daemon e `sleep` do painel vivos; túnel de volta aos ~20 s → retrato contém `tique-20` | README, passo 6 |
| P4 | Números do retrato e da digitação | **confirmada** | tabela abaixo | README, passo 8 |
| P5 | Daemon roda da AppImage x64 extraída, só com as bibliotecas | **pendente** | depende da máquina x64; o script foi ensaiado de ponta a ponta no contêiner com o runtime local | `validar-runtime-x64.sh` |
| P6 | Daemon iniciado por SSH com shell de login enxerga `claude` e `gh` | **confirmada no contêiner** (falta a máquina real, com `claude` e `gh` instalados) | com `bash -lc`: `PATH=/home/gt/.local/bin:/usr/local/bin:/usr/bin:/bin:…`; por `ssh host 'sh -c …'` sem login: `PATH=/usr/local/bin:/usr/bin:/bin:/usr/games` (o padrão do sshd). O painel achou `~/.local/bin/claude-falso` nos dois casos, porque o terminal abre shell de login: o que importa é o PATH do próprio daemon (git, `gh` e o que mais ele rodar direto). O script x64 mede os dois (`P6` no painel, `P6-daemon` no PATH do daemon) | README, passo 5 |
| P7 | Daemon continua vivo depois que a última sessão SSH do usuário fecha | **pendente** | depende de systemd-logind (o contêiner não tem) | `validar-runtime-x64.sh --depois` |

### Números (P4)

| Medida | Pelo túnel | Direto no contêiner |
|---|---|---|
| Retrato depois de `seq 1 20000` | 70 284 bytes, 20–25 ms | 73 942 bytes, 22 ms |
| Retrato com o histórico cheio (200 000 linhas largas) | 1 024 027 bytes, 53 ms | — |
| Digitação (eco da marca, n = 20), mediana | 2,5–2,7 ms | 1,8 ms |
| Digitação, p95 / máximo | 42–44 ms (um pico por rodada) | 2,0–2,2 ms |

O retrato tem teto de ~1 MB (o scrollback do `@xterm/headless`): abaixo do alerta de 4 MB, e compatível com
`OUTBOX_HIGH_WATER = 1 MB` da fase 1, já que respostas não contam para o limite. A medida é num contêiner
local: numa rede real cada digitação soma o RTT até a máquina.

### Queda sem aviso

`docker pause gt-rig` com o túnel de pé: o mestre percebeu em **11 s** (`ServerAliveInterval=5` ×
`ServerAliveCountMax=2`). Depois do `unpause`, `tunel.sh subir` e `hello` responderam.

## Bibliotecas que faltaram

Nenhuma no arm64: `ldd` do Electron sem "not found" com só as dependências do `.deb`
(`libgtk-3-0 libnotify4 libnss3 libxss1 libxtst6 xdg-utils libatspi2.0-0 libuuid1 libsecret-1-0 libasound2`).
O resultado x64 vem do `validar-runtime-x64.sh` (`RESULTADO P5-libs`).

## O app de verdade pelo túnel

App de desenvolvimento com `GT_HOME=~/.gtr` (o socket repassado), mesmo `out/` dos dois lados.

Funciona:
- Abre sem aviso de versão. O aviso de hooks aponta `/home/gt/.claude/settings.json` (o da máquina).
- Terminal: o retrato volta com o histórico e a digitação passa.
- `project.add` com caminho da máquina (`/home/gt/repos/site`); a sidebar mostra branch `main` e "1 alterado".
  Uma pasta sem git (`/work`) é recusada, como no local.
- O painel muda sozinho para o projeto pelo `cwd`.
- ⌘clique num `.md` no terminal abre o painel de arquivo (lido pelo daemon).
- O chip de CPU e RAM mostra a máquina do daemon.

Quebra (entra nas fases 2 e 4):
- ⌘clique num `.png` abre o painel de mídia com "Não dá para abrir este arquivo aqui": `gt-file://local` lê o
  disco do Mac (`fetch` → `Failed to fetch`).
- "Abrir no app padrão" e "Mostrar no Finder" agem sobre o caminho local.
- Escolher pasta (`gt:pickFolder`, `src/main/index.ts:205`) abre o diálogo nativo do Mac: pela interface não
  dá para cadastrar projeto da máquina.
- Colar imagem: não testado (não há Claude no contêiner); quebra pelo desenho, porque a área de
  transferência da máquina está vazia.

### Quando o túnel cai com a janela aberta

O app sobe um daemon **local** em `~/.gtr` (`ensureDaemon`, `src/main/daemon-link.ts`) no lugar do socket
repassado, e a janela passa a mostrar o estado vazio desse daemon novo ("terminal … não existe" no log).
É o comportamento que a fase 2 troca por "refazer mestre, preparação e repasse".

## Armadilhas encontradas

- `bash -lc 'cd /pasta && … setsid nohup … &'` prende o SSH: o subshell do `&` herda a saída da sessão.
  Usar `cd /pasta; … &` (ou redirecionar o grupo todo). Vale para o script de preparação da fase 2.
- O Electron 44 não baixa o binário no `npm ci`; baixa no primeiro uso (`node node_modules/electron/install.js`).
  Só afeta builds de desenvolvimento; a AppImage já traz o binário.
- `pgrep -f <caminho do daemon.js>` casa também com o shell da sessão SSH que lançou o comando (a linha de
  comando dele traz o caminho). Pegar o pid por `$!` no mesmo shell que lança o daemon.
- `~/.local/bin` entra no PATH pelo `~/.profile` do Debian só se a pasta já existir quando o shell de login abre.

## O que muda no desenho

Nada até aqui: o repasse por `-O forward` funciona como desenhado, o Electron em modo Node sobe sem tela (o
plano B com Node do sistema não é necessário no arm64) e o daemon nasce por shell de login como proposto.
Falta confirmar P5 e P7 na máquina x64; se P7 falhar, o `linger` do `novo-cliente.sh` vira obrigatório
(já está no desenho).
