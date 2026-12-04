# Máquina remota — resultado da validação (fase 0)

Data: 2026-12-04. Desenho: `2026-12-04-maquina-remota-design.md`. Bancada e roteiro: `scripts/remoto/rig/README.md`.

Bancada: contêiner `node:22-bookworm` arm64 (Colima, Mac Apple Silicon) com sshd, usuário `gt`, só as
bibliotecas do `.deb` do app; daemon do código desta branch (`out/` gerado no Mac, Electron 44.4.5 arm64).
A máquina x64 de verdade (`weboption01`, Ubuntu 24.04.5 LTS, x86_64, rede local da WebOption) rodou
`scripts/remoto/rig/validar-runtime-x64.sh` com a AppImage da release 0.8.2.

## Premissas

| | Premissa | Resultado | Evidência | Reproduzir |
|---|---|---|---|---|
| P1 | Daemon sobe sem tela, como Electron em modo Node, e abre terminal | **confirmada** | `daemon iniciado pid=210` sem `DISPLAY` nem Xvfb; `pane.create` + `pane.input 'echo GT_OK_$((6*7))'` → retrato com `GT_OK_42` (121 bytes, 3 ms) | README, passos 2 e 4 |
| P2 | Socket Unix repassado pelo mestre (`-O forward`) a partir do macOS | **confirmada** | `ssh -S ~/.gtr/c.ctl -O forward -L ~/.gtr/daemon.sock:/home/gt/.gt-misael/daemon.sock` → `hello` = `{"ok":true,"protocolVersion":2,…}` | README, passo 3 |
| P3 | Sessão e daemon sobrevivem à queda do SSH; o `attach` devolve o que aconteceu no intervalo | **confirmada** | laço `tique-1…30`; túnel caído aos ~5 s; daemon e `sleep` do painel vivos; túnel de volta aos ~20 s → retrato contém `tique-20` | README, passo 6 |
| P4 | Números do retrato e da digitação | **confirmada** | tabela abaixo | README, passo 8 |
| P5 | Daemon roda da AppImage x64 extraída, só com as bibliotecas | **confirmada** | máquina `weboption01` (Ubuntu 24.04.5, x86_64): AppImage 0.8.2 baixada da release, SHA-256 OK, `ldd` sem ausentes, daemon `pid=3766297` subiu sem tela, `hello` = `{"ok":true,"protocolVersion":2,"buildId":"8aa7b33-202611161721"}`, terminal com `GT_OK_42` (280 bytes, 4 ms) | `validar-runtime-x64.sh` |
| P6 | Daemon iniciado por SSH com shell de login enxerga `claude` e `gh` | **confirmada** | contêiner: com `bash -lc` o PATH tem `~/.local/bin`; por `ssh host 'sh -c …'` sem login fica `/usr/local/bin:/usr/bin:/bin:/usr/games`. Máquina real: `claude` e `gh` em `/home/web01/.local/bin`, achados no painel (`RESULTADO P6 ok`) e no PATH do próprio daemon (`RESULTADO P6-daemon ok`) | README, passo 5; `validar-runtime-x64.sh` |
| P7 | Daemon continua vivo depois que a última sessão SSH do usuário fecha | **confirmada, com ressalva** | o daemon nasceu numa sessão SSH já fechada (`session-1566.scope`) e seguiu vivo e respondendo (`RESULTADO P7 ok`). `Linger=yes` e `KillUserProcesses` no padrão (não). Ressalva: o `web01` tem sessão gráfica sempre aberta (`seat0`/`tty2`) e outros SSHs, então "a última sessão fechar" não foi exercitado; num usuário de cliente sem `linger` isso precisa do `novo-cliente.sh` ligando o `linger` | `validar-runtime-x64.sh --depois` |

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
Nenhuma também no x64 (Ubuntu 24.04.5 com desktop): `RESULTADO P5-libs ok`. Numa máquina sem desktop a lista do `.deb` continua sendo a referência do `preparar-maquina.sh`.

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

## Achados na máquina real

- **Disco a 99%** (`/`: 183 GB, 3,3 GB livres). Cada runtime extraído ocupa ~400 MB e a AppImage ~130 MB: o
  script de preparação da fase 2 precisa checar espaço antes de baixar e apagar a AppImage depois de extrair.
- O `web01` já roda o app de desktop instalado (`~/.local/share/gerenciador-de-terminal.app`), com o próprio
  daemon e hooks. Um daemon remoto com outro `GT_HOME` convive com ele (o teste rodou ao lado sem conflito),
  mas os hooks do `~/.claude/settings.json` são disputados: é o caso que o "hook único" da fase 3 resolve.
- **O daemon de teste regravou o `gt-hook` do app de lá.** Todo daemon, ao subir, escreve o script no caminho
  fixo `~/.gerenciador-terminal/bin/gt-hook` (`canonicalHookScript` em `src/daemon/daemon.ts`), seja qual for
  o `GT_HOME`, e é esse caminho que vai no comando dos hooks. O app de lá é de 14/10 (build `e2bca47`) e o
  script da 0.8.2 só acrescenta o campo `pid`, que o daemon antigo ignora: nada quebrou. O script original foi
  restaurado (gerado do git em `e2bca47`). Consequência para a fase 2: o "hook único" já existe na prática,
  mas daemons de versões diferentes no mesmo usuário regravam o script um do outro; o script precisa ser
  compatível entre versões, ou o daemon remoto não pode regravá-lo quando ele já existe e é mais novo.
- O usuário tem sessão gráfica permanente: lá o `linger` não é o que segura o daemon, mas numa máquina só de
  servidor é.

## O que muda no desenho

Nada: o repasse por `-O forward` funciona como desenhado, o Electron em modo Node sobe sem tela no arm64 e no
x64 (o plano B com Node do sistema não é necessário), o daemon nasce por shell de login e enxerga `claude` e
`gh`, e sobrevive à sessão SSH que o criou. Para a fase 2, entram como requisitos do script de preparação:
checar espaço em disco e ligar o `linger` (já previsto no `novo-cliente.sh`).

## Fase 2 na prática (2026-12-04)

Bancada `gt-rig` (contêiner arm64, Debian 12), app de desenvolvimento com `GT_REMOTE_RUNTIME`:

| teste | resultado |
|---|---|
| conectar (mestre + preparação + repasse) | ~1 s; janela "Cliente Teste · bancada — Principal" com a marca remoto |
| terminal | roda no Linux como o usuário do cliente; CPU/RAM da máquina na barra |
| cadastrar projeto | seletor abre em `~/repos` (cai em `~` sem ela), marca pastas git; projeto `/home/gt/repos/demo` |
| mestre derrubado (`-O exit`) | faixa "Reconectando a bancada…", volta em 0,25 s no mesmo painel, histórico intacto |
| `docker pause` 20 s | faixa aos 11 s (ServerAlive 5×2), volta 0,3 s depois do `unpause`, mesmo painel |
| sair e abrir o app | mestre encerrado ao sair; a conexão reabre sozinha no mesmo painel, sem duplicar |
| fechar a última janela remota / Desconectar | mestre sai, conexão sai de `open`; o daemon segue na máquina com as sessões |
| erro de chave | janela de conectar: "A máquina recusou sua chave SSH (usuário ninguem)." |
| dois devs no mesmo cliente | `devs/misael` e `devs/outro` em pé, cada um com as próprias sessões e projetos |
| hooks instalados pelos dois | `~/.claude/settings.json` do cliente: 11 eventos, uma entrada cada, `gt-hook` canônico |
| `preparar-maquina.sh` / `novo-cliente.sh` como root | instalam e resumem; o segundo avisa quando `AllowUsers` do sshd não inclui o usuário (achado na bancada) |

Máquina real (`gt-x64`): **não testada**. O disco do `web01` estava a 100% (1,3 GB livres) e o teste ocupa ~530 MB
durante a extração; parei antes de copiar. Nada foi alterado lá (app de desktop com o mesmo pid 2145124).

Não coberto de ponta a ponta: o fluxo de versão diferente (a bancada roda a mesma versão do app); está nos testes de
unidade (`versionAction`, `openRemote`).
