# Máquina remota, fases 0 e 1 — plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Validar as premissas da máquina remota (fase 0) e corrigir o travamento da fila do socket entre daemon e janela, com tempo limite nos pedidos e erro visível na tela (fase 1).

**Architecture:** A fase 0 não muda o produto: monta uma bancada (contêiner Linux com sshd) e mede se o daemon roda lá sem tela, se o socket Unix repassa pelo SSH e se as sessões sobrevivem à queda da conexão. A fase 1 põe uma fila de saída por conexão no daemon (`Outbox`), que pula dados de terminal quando a janela não acompanha e pede à janela que refaça o `pane.attach`; dá tempo limite aos pedidos do `RpcClient`; e troca o "Conectando ao daemon…" eterno por uma tela com erro e ações.

**Tech Stack:** Electron 44, TypeScript, electron-vite, vitest, node-pty, @xterm/headless, OpenSSH, Docker (Colima).

**Spec:** `docs/superpowers/specs/2026-12-04-maquina-remota-design.md` (leia inteiro antes de começar; este plano cobre só as fases 0 e 1 de "Entrega em fases").

## Global Constraints

- A fase 0 não altera nada em `src/`. Só cria arquivos em `scripts/remoto/rig/` e o relatório.
- Nenhuma regressão no uso local: `npm test` e `npm run typecheck` passam ao fim de cada tarefa da fase 1.
- Caminho de socket Unix tem limite de ~104 caracteres no macOS: todo `GT_HOME` de teste é curto (`~/.gtr`, `~/.gtt`). Nunca use o scratchpad nem `/tmp/...` longo para `GT_HOME`.
- Nunca rode binário Electron x64 em contêiner neste Mac (Apple Silicon): sob emulação ele morre. Contêiner aqui é sempre `--platform linux/arm64`.
- O Colima só compartilha a pasta pessoal com a VM do Docker: tudo que vai para dentro de contêiner fica em `~/.cache/...`.
- Textos de interface e mensagens de commit em português, com acentos. Commits semânticos: o assunto de `fix:` e `feat:` vira o texto que o usuário final lê em "Ver novidades"; `chore:` e `docs:` são ignorados.
- Não dê push, não abra PR e não rode `npm run release` sem o usuário pedir.
- Pergunte ao usuário antes de usar subagentes (regra global dele).
- No app de teste aberto com `GT_HOME` próprio no Mac (Tarefas 0.3 e 1.5), **não instale hooks**: nem pelo assistente de configuração, nem pela faixa de aviso. O `mergeHooks` troca qualquer hook `gt-hook` de `~/.claude/settings.json` pelo do app de teste, e o app do usuário fica sem estado depois que o `GT_HOME` de teste for apagado. Feche o assistente sem concluir. Antes de abrir o app de teste, guarde uma cópia de `~/.claude/settings.json` e, no fim, confira que o arquivo não mudou.
- Ao terminar qualquer teste com o app aberto: `pkill -f node_modules/electron/dist` e confirme com `pgrep -fl node_modules/electron/dist` (não pode sobrar nada). Não mate o app instalado em `/Applications`.

## Review Focus

1. **Janela que para de ler de vez** (o caso de 05/11): a memória do daemon tem que ficar limitada e o socket tem que cair sozinho em 30 s, para a janela reconectar. Teste: Tarefa 1.1, "sem progresso por 30 s derruba o socket".
2. **Rajada de respostas grandes** (reanexar vários painéis depois de reconectar): não pode calar um painel que está trabalhando. Teste: Tarefa 1.1, "respostas grandes não contam para o limite".
3. **Painel calado que nunca volta**: depois do `pane.resync` e do novo `pane.attach`, os dados têm que voltar a chegar. Testes: Tarefa 1.1, "painel calado só volta a receber dados depois do unmute"; Tarefa 1.2, "painel calado volta a receber dados depois de pane.resync e de um novo attach".
4. **Operação demorada de verdade** (`contratar_dev` roda `git worktree add` com até 60 s; análise de conflitos): o tempo limite não pode matar. Testes: Tarefa 1.3, tabela de `timeoutFor` (`mcp.call` sem limite) e "tempo limite 0 espera sem prazo".
5. **Resposta que chega depois do tempo limite**: tem que ser ignorada sem quebrar o cliente nem contaminar o pedido seguinte. Teste: Tarefa 1.3, "resposta atrasada é ignorada".

---

## Handoff para a sessão que vai executar

**Contexto em três linhas.** A WebOption vai usar uma máquina Linux onde ficam os ambientes dos clientes; três devs conectam nela pelo Gerenciador de Terminal. O desenho aprovado roda o daemon do app na máquina e liga a janela a ele por um socket repassado pelo SSH. Este plano é o começo: validar as premissas e corrigir um defeito do socket que pioraria por SSH.

**Leia antes de tudo, nesta ordem:**
1. `docs/superpowers/specs/2026-12-04-maquina-remota-design.md`
2. `CLAUDE.md` do repositório (regras de release e de teste)
3. As notas de memória `bug-janela-conectando-daemon`, `teste-e-instalacao-de-dentro-do-app` e `fechar-electrons-de-teste`

**Estado do repositório ao entregar este plano:** branch `main` em `b677426` (release 0.8.2). O desenho e este plano podem estar **sem commit** (arquivos não rastreados na `main`). A Tarefa P cuida disso e roda no checkout principal (`~/gerenciador-de-terminal`), **antes** de criar qualquer worktree: uma worktree criada a partir da `main` não teria os dois documentos. Se quiser trabalhar em worktree, crie-a depois, a partir de `feat/maquina-remota-base`.

**Como executar:** pergunte ao usuário se ele quer subagentes ou execução nesta sessão. Recomendação: nesta sessão. A fase 0 depende de infraestrutura real e de observar resultados, e as tarefas da fase 1 dividem as mesmas interfaces (`Outbox` → `server.ts` → `daemon.ts` → interface).

**Armadilhas do ambiente:**
- O caminho do repositório tem espaço (`/Volumes/SSD MISA/...`). Existe o atalho `~/gerenciador-de-terminal`. Sempre use aspas.
- Neste shell, `cd "<caminho>" && comando` falhou com "bad math expression" (o hook do RTK reescreve comandos). Prefira caminhos absolutos, `git -C`, `npm --prefix`.
- `git diff` passa por um filtro que resume a saída. Para o patch real: `rtk proxy git diff`.
- A sessão provavelmente roda dentro do próprio Gerenciador (há `GT_PANE_ID` e `GT_SOCKET` no ambiente). O app de teste só lê `GT_HOME`, então defina-o sempre, e curto.
- Docker roda pelo Colima, que já estava ligado em 2026-12-04. Disco cheio trava o Colima: confira `df -h /` antes de baixar imagens.

**Ponto que depende do usuário:** a Tarefa 0.4 precisa de uma máquina Linux x64 de verdade (a do cliente ou o PC do Victor). Peça o acesso logo no começo, para não parar no meio. Sem ela, entregue o resto e marque P5 e P7 como pendentes.

**Ao terminar:** relate ao usuário o resultado de cada premissa (P1 a P7), o que mudou na fase 1 e os testes que rodou. Pergunte se ele quer lançar a fase 1 sozinha (seria uma versão de correção). O plano das fases 2 a 4 só é escrito depois do relatório da fase 0.

---

### Tarefa P: branch e documentos

**Files:**
- Commit: `docs/superpowers/specs/2026-12-04-maquina-remota-design.md`, `docs/superpowers/plans/2026-12-04-maquina-remota-fases-0-e-1.md`

- [ ] **Passo 1:** Veja se a branch `feat/maquina-remota-base` já existe com os dois documentos (o usuário pode ter pedido o commit antes). Se existir, use-a e pule o passo 2. Senão, confirme árvore limpa fora desses dois arquivos (`git -C ~/gerenciador-de-terminal status --short`) e crie a branch a partir da `main`.
- [ ] **Passo 2:** Commit dos dois documentos: `docs(remoto): desenho da máquina remota e plano das fases 0 e 1`.

---

## Parte A — Fase 0: validação

As premissas a testar. O relatório final responde cada uma com "confirmada", "falhou" ou "pendente", mais a evidência.

| | Premissa | Onde se testa |
|---|---|---|
| P1 | O daemon sobe num Linux sem tela, como Electron em modo Node, e abre terminal (node-pty) | contêiner arm64 |
| P2 | O socket Unix do daemon repassa pelo SSH a partir do macOS, pelo mestre (`-O forward`) | contêiner arm64 |
| P3 | Sessão e daemon sobrevivem à queda do SSH, e o `pane.attach` devolve a tela com o que aconteceu no intervalo | contêiner arm64 |
| P4 | Números: tamanho do retrato do `attach` e atraso de digitação pelo túnel | contêiner arm64 |
| P5 | O daemon roda a partir da AppImage x64 extraída de uma release, só com as bibliotecas instaladas | máquina x64 real |
| P6 | Daemon iniciado por SSH com shell de login enxerga `claude` e `gh` no PATH | contêiner + máquina real |
| P7 | O daemon continua vivo depois que a última sessão SSH do usuário fecha | máquina x64 real |

### Tarefa 0.1: bancada (contêiner Linux com sshd)

**Files:**
- Create: `scripts/remoto/rig/Dockerfile`
- Create: `scripts/remoto/rig/subir.sh`
- Create: `scripts/remoto/rig/derrubar.sh`
- Create: `scripts/remoto/rig/README.md`

**Interfaces:**
- Produces: contêiner `gt-rig` (arm64) com usuário `gt`, sshd em `127.0.0.1:2222`, repositório montado em `/work` com `node_modules` do Linux e o `out/` gerado no Mac. Arquivo `~/.cache/gt-rig/ssh_config` com o host `gt-rig` (usuário `gt`, porta 2222, chave `~/.cache/gt-rig/key`, `UserKnownHostsFile ~/.cache/gt-rig/known_hosts`, `StrictHostKeyChecking accept-new`). As tarefas seguintes usam sempre `ssh -F ~/.cache/gt-rig/ssh_config gt-rig`.

- [ ] **Passo 1: `Dockerfile`.** Base `node:22-bookworm`. Instala `openssh-server python3 make g++ rsync` e as dependências do `.deb` do app, copiadas de `package.json` (`build.deb.depends`): `libgtk-3-0 libnotify4 libnss3 libxss1 libxtst6 xdg-utils libatspi2.0-0 libuuid1 libsecret-1-0 libasound2 git netcat-openbsd procps`. Cria o usuário `gt` com `/bin/bash`. sshd só com chave (`PasswordAuthentication no`). Não instale nada além disso: o que faltar é resultado da validação.
- [ ] **Passo 2: `subir.sh`.** Segue o padrão de `scripts/build-linux.sh`: `rsync` do repositório para `~/.cache/gt-rig/work` (mesmos `--exclude`), `npx electron-vite build` no Mac e `rsync` do `out/` para lá, gera a chave ed25519 sem senha em `~/.cache/gt-rig/key` se não existir, escreve o `ssh_config`, sobe o contêiner com `--platform linux/arm64 -p 127.0.0.1:2222:22`, o work em `/work` e a chave pública em `authorized_keys` do `gt`, e roda `npm ci` dentro dele, deixando `/work` legível e gravável pelo `gt`. Roda de novo sem erro (recria o contêiner).
- [ ] **Passo 3: `derrubar.sh`.** Remove o contêiner e, com `--tudo`, apaga `~/.cache/gt-rig`.
- [ ] **Passo 4: verificar.**

Run: `sh ~/gerenciador-de-terminal/scripts/remoto/rig/subir.sh && ssh -F ~/.cache/gt-rig/ssh_config gt-rig 'uname -sm; ls /work/out/main/daemon.js; ldd /work/node_modules/electron/dist/electron | grep "not found" || echo LIBS-OK'`
Expected: `Linux aarch64`, o caminho do `daemon.js` e `LIBS-OK`. Se aparecer biblioteca "not found", anote a lista no relatório (ela vai para o `preparar-maquina.sh` da fase 2), acrescente só as que faltam ao `Dockerfile` e repita.

- [ ] **Passo 5: commit.** `chore(remoto): bancada de testes com contêiner Linux e sshd`

### Tarefa 0.2: daemon sem tela, socket repassado e sonda (P1, P2, P6)

**Files:**
- Create: `scripts/remoto/rig/sonda.cjs`
- Create: `scripts/remoto/rig/daemon-remoto.sh`
- Create: `scripts/remoto/rig/tunel.sh`

**Interfaces:**
- Consumes: host `gt-rig` da Tarefa 0.1.
- Produces:
  - `daemon-remoto.sh subir|parar|estado`: no contêiner, daemon com `GT_HOME=/home/gt/.gt-misael`.
  - `tunel.sh subir|cair|estado`: mestre em `~/.gtr/c.ctl` e socket local `~/.gtr/daemon.sock`.
  - `node sonda.cjs --sock <caminho> <comando>`, que fala o protocolo do daemon (uma linha JSON por mensagem, `{"id":n,"req":{...}}`; ver `src/shared/framing.ts` e `src/shared/protocol.ts`) e imprime uma linha JSON por resultado. Comandos:
    - `hello` → `{"ok":true,"protocolVersion":…,"buildId":"…"}`
    - `criar --cwd <pasta>` → `{"paneId":"…"}` (`pane.create` com `accountId: null`, 120×40)
    - `digitar --pane <id> --texto <t>` → `pane.input` com `<t>\r`
    - `retrato --pane <id>` → `{"bytes":n,"ms":n,"contem":bool}`; com `--contem <texto>`, `contem` diz se o texto está no retrato do `pane.attach`
    - `latencia --pane <id> --n 20` → `{"medianaMs":n,"p95Ms":n}`: manda `echo <marca>` e mede até a marca voltar em `pane.data`
  - Só usa módulos nativos do Node: tem que rodar também com o binário do Electron em modo Node (Tarefa 0.4).

- [ ] **Passo 1: `daemon-remoto.sh subir`.** Pelo SSH, com shell de login e solto da sessão:
  `bash -lc 'cd /work && GT_HOME=/home/gt/.gt-misael ELECTRON_RUN_AS_NODE=1 setsid nohup node_modules/electron/dist/electron out/main/daemon.js >/dev/null 2>&1 &'`
  `estado` mostra o pid e o fim de `/home/gt/.gt-misael/daemon.log`.

Run: `sh scripts/remoto/rig/daemon-remoto.sh subir && sh scripts/remoto/rig/daemon-remoto.sh estado`
Expected: linha `daemon iniciado pid=…` no log. **Isso é P1 (primeira metade).** Se falhar por biblioteca ou por exigir tela, registre o erro exato: é o gatilho do plano B do desenho (daemon com Node do sistema).

- [ ] **Passo 2: `tunel.sh subir`.** Na ordem do desenho: apaga `~/.gtr/daemon.sock` velho; sobe o mestre (`ssh -M -S ~/.gtr/c.ctl -N -f -o ServerAliveInterval=5 -o ServerAliveCountMax=2`); pede o repasse com caminho remoto absoluto (`ssh -S ~/.gtr/c.ctl -O forward -L ~/.gtr/daemon.sock:/home/gt/.gt-misael/daemon.sock`). `cair` = `-O exit`. `~/.gtr` com modo 700.

Run: `sh scripts/remoto/rig/tunel.sh subir && node scripts/remoto/rig/sonda.cjs --sock ~/.gtr/daemon.sock hello`
Expected: `{"ok":true,"protocolVersion":2,…}`. **Isso é P2.** Se o `-O forward` recusar socket Unix, teste a alternativa (o `-L` na linha do mestre) e registre qual funciona: muda o passo "Repassando" do desenho.

- [ ] **Passo 3: terminal de verdade (P1, segunda metade).**

Run (com `S="node $HOME/gerenciador-de-terminal/scripts/remoto/rig/sonda.cjs --sock $HOME/.gtr/daemon.sock"`): `P=$($S criar --cwd /home/gt | jq -r .paneId); $S digitar --pane $P --texto 'echo GT_OK_$((6*7))'; sleep 1; $S retrato --pane $P --contem GT_OK_42`
Expected: `"contem":true`. (Sem `jq`, extraia o id com `node -p`.)

- [ ] **Passo 4: PATH do daemon (P6).** No contêiner, crie `~/.local/bin/claude-falso` (script que imprime `ok`) e ponha `~/.local/bin` no PATH pelo `~/.profile` do `gt`. Reinicie o daemon e, num painel, rode `command -v claude-falso`. Depois repita iniciando o daemon **sem** `bash -lc` e compare o PATH que o daemon recebeu (`tr '\0' '\n' < /proc/<pid>/environ | grep ^PATH`).
Expected: com shell de login o daemon tem `~/.local/bin` no PATH; sem, não. Registre os dois.

- [ ] **Passo 5: commit.** `chore(remoto): sonda do protocolo e scripts de daemon e túnel da bancada`

### Tarefa 0.3: queda do SSH, números e o app de verdade (P3, P4)

**Files:**
- Modify: `scripts/remoto/rig/README.md` (roteiro reproduzível destes passos)

**Interfaces:**
- Consumes: `sonda.cjs`, `daemon-remoto.sh`, `tunel.sh` da Tarefa 0.2.

- [ ] **Passo 1: sessão sobrevive (P3).** Crie um painel e digite `for i in $(seq 1 30); do echo tique-$i; sleep 1; done`. Depois de ~5 s rode `tunel.sh cair`. Confirme no contêiner (por um `ssh` avulso) que o daemon e o shell do painel continuam vivos (`pgrep -fa daemon.js`). Espere ~15 s, rode `tunel.sh subir` e peça `retrato --pane $P --contem tique-20`.
Expected: `"contem":true`, ou seja, o retrato traz o que saiu enquanto o túnel estava caído.

- [ ] **Passo 2: queda sem aviso.** Com o túnel de pé, congele o contêiner (`docker pause gt-rig`) e cronometre até `ssh -S ~/.gtr/c.ctl -O check` falhar. Depois `docker unpause gt-rig`, `tunel.sh subir` e `hello`.
Expected: o mestre percebe em cerca de 10 s (`ServerAliveInterval=5` × `ServerAliveCountMax=2`) e o `hello` responde depois de refazer o túnel. Registre o tempo medido.

- [ ] **Passo 3: números (P4).** Num painel, `seq 1 20000`; depois `retrato` (anote `bytes` e `ms`). Rode `latencia --n 20` pelo túnel e, para comparar, de dentro do contêiner direto no socket (`ssh … 'cd /work && node scripts/remoto/rig/sonda.cjs --sock /home/gt/.gt-misael/daemon.sock latencia …'`).
Expected: os quatro números no relatório. Eles calibram `OUTBOX_HIGH_WATER` da Tarefa 1.1: se o retrato de um painel cheio passar de 4 MB, registre como alerta.

- [ ] **Passo 4: o app pelo túnel.** Com o túnel de pé, abra o app de desenvolvimento apontado para o socket repassado:
  `GT_HOME="$HOME/.gtr" ~/gerenciador-de-terminal/node_modules/.bin/electron ~/gerenciador-de-terminal --user-data-dir="$HOME/.gtr/ud"`
  O `out/` é o mesmo dos dois lados, então não deve aparecer aviso de versão. Dirija pela nota de memória `teste-e-instalacao-de-dentro-do-app` (Playwright `_electron`) ou peça ao usuário para olhar. Registre o que funciona e o que quebra em: cadastrar projeto (o diálogo de pasta é local), abrir sessão, digitar, painel de arquivo, link de arquivo de mídia, colar imagem. **Não corrija nada**: a lista alimenta o plano das fases 2 e 4.
- [ ] **Passo 5: o que o app faz hoje quando o túnel cai.** Com a janela aberta, `tunel.sh cair`. Registre o comportamento. O esperado hoje é o app subir um daemon local em `~/.gtr` (`ensureDaemon` em `src/main/daemon-link.ts`), que é exatamente o que a fase 2 precisa mudar.
- [ ] **Passo 6: limpeza.** Feche o app de teste, `pkill -f node_modules/electron/dist`, confirme com `pgrep`, `tunel.sh cair`, e apague `~/.gtr`.
- [ ] **Passo 7: commit.** `docs(remoto): roteiro da bancada de validação`

### Tarefa 0.4: runtime x64 numa máquina de verdade (P5, P7)

**Files:**
- Create: `scripts/remoto/rig/validar-runtime-x64.sh`

**Interfaces:**
- Consumes: `sonda.cjs` (copiada para a máquina junto com o script).
- Produces: script POSIX `sh`, sem depender de Node nem de sudo, com dois modos. Imprime uma linha `RESULTADO <premissa> <ok|falhou> <detalhe>` por verificação.

- [ ] **Passo 1: escrever o script.**
  - **Modo padrão:** recusa se `uname -m` não for `x86_64`. Numa pasta temporária curta em `$HOME` (`~/.gtv`): baixa `gerenciador-de-terminal-0.8.2-x86_64.AppImage` e `SHA256SUMS` de `https://github.com/misasoares/gerenciador-de-terminal/releases/download/v0.8.2/`, confere com `sha256sum -c --ignore-missing`, extrai com `--appimage-extract`, lista bibliotecas ausentes (`ldd squashfs-root/gerenciador-de-terminal | grep "not found"`), sobe o daemon com `GT_HOME=~/.gtv/h ELECTRON_RUN_AS_NODE=1 setsid nohup squashfs-root/gerenciador-de-terminal squashfs-root/resources/app.asar/out/main/daemon.js` por um `bash -lc`, espera o socket e roda a sonda com o próprio runtime (`ELECTRON_RUN_AS_NODE=1 squashfs-root/gerenciador-de-terminal sonda.cjs --sock ~/.gtv/h/daemon.sock hello`, depois `criar`, `digitar` e `retrato --contem`). Imprime também `command -v claude gh` vistos de dentro de um painel, `loginctl show-user "$USER" -p Linger` e o valor de `KillUserProcesses` em `/etc/systemd/logind.conf*`. Termina avisando: "saia de todas as sessões SSH deste usuário, entre de novo e rode com --depois".
  - **Modo `--depois`:** verifica se o pid do daemon continua vivo e se `hello` responde (P7). Depois encerra o daemon e apaga `~/.gtv`.
  - Se os caminhos dentro de `squashfs-root` forem outros, o script lista o conteúdo e falha com mensagem clara: o caminho real vai para o relatório.
- [ ] **Passo 2: conferir a sintaxe no contêiner.** `ssh -F ~/.cache/gt-rig/ssh_config gt-rig 'sh -n /work/scripts/remoto/rig/validar-runtime-x64.sh && echo SINTAXE-OK'`. Rodar o script ali deve recusar pela arquitetura (`aarch64`).
- [ ] **Passo 3: rodar na máquina x64.** Peça ao usuário o endereço SSH de uma máquina Linux x64 (a do cliente ou a do Victor). Com acesso, copie os dois arquivos (`scp`) e rode os dois modos, saindo do SSH entre eles. Sem acesso, entregue ao usuário os dois comandos prontos para ele ou o Victor rodarem e colarem a saída.
Expected: `RESULTADO P5 ok`, `RESULTADO P6 ok`, `RESULTADO P7 ok`. Se P7 falhar, registre os valores de `Linger` e `KillUserProcesses`: confirma que o `novo-cliente.sh` da fase 2 precisa ligar o `linger`.
- [ ] **Passo 4: commit.** `chore(remoto): script de validação do runtime x64 numa máquina de verdade`

### Tarefa 0.5: relatório e decisão

**Files:**
- Create: `docs/superpowers/specs/2026-12-04-maquina-remota-validacao.md`
- Modify: `docs/superpowers/specs/2026-12-04-maquina-remota-design.md` (só onde a validação contradisse o desenho)

- [ ] **Passo 1: relatório.** Uma tabela com P1 a P7 (resultado, evidência, comando que reproduz), os números de P4, a lista de bibliotecas que faltaram, o que quebrou no app pelo túnel (Tarefa 0.3, passos 4 e 5) e uma seção "O que muda no desenho" (vazia se nada mudou).
- [ ] **Passo 2: ajustar o desenho** nos pontos que a validação contradisse (forma do repasse, plano B do runtime, `linger`), citando o relatório.
- [ ] **Passo 3: `derrubar.sh`** e conferir que não sobrou contêiner (`docker ps -a | grep gt-rig`) nem Electron de teste.
- [ ] **Passo 4: commit.** `docs(remoto): resultado da validação da máquina remota`
- [ ] **Passo 5: avisar o usuário** do resultado antes de seguir. Se P1 ou P2 falharem sem alternativa, pare: a fase 1 continua valendo sozinha, mas o desenho precisa voltar para a mesa.

---

## Parte B — Fase 1: fila do socket, tempo limite e erro na tela

O defeito, pela nota de memória: em 05/11 a janela travou com 21 MB na fila de escrita do daemon. `conn.send` em `src/daemon/server.ts` escreve sem olhar a fila; os pedidos do `RpcClient` esperam para sempre (o X da janela não fechava); `App.tsx` mostra "Conectando ao daemon…" em vez do erro.

### Tarefa 1.1: `Outbox`, a fila de saída de uma conexão

**Files:**
- Create: `src/daemon/outbox.ts`
- Test: `tests/daemon/outbox.test.ts`

**Interfaces:**
- Consumes: `ServerMessage` de `src/shared/protocol.ts`. Use desde já a mensagem `{ t: 'pane.resync'; paneId: string }`, que a Tarefa 1.2 acrescenta ao tipo (nesta tarefa, acrescente-a ao tipo para compilar; a 1.2 faz o resto).
- Produces:

```ts
export const OUTBOX_HIGH_WATER = 1024 * 1024 // bytes descartáveis ainda não entregues ao kernel
export const OUTBOX_STALL_MS = 30_000
export const OUTBOX_CHECK_MS = 5_000

export interface OutboxSocket {
  write(data: string, cb?: (err?: Error | null) => void): boolean
  readonly writableLength: number
  readonly bytesWritten: number
  readonly destroyed: boolean
  destroy(): void
}

export interface OutboxOptions {
  highWater?: number
  stallMs?: number
  checkMs?: number
  /** estado novo para mandar quando a fila baixar depois de um `state` pulado; null = nada */
  freshState?: () => ServerMessage | null
}

export class Outbox {
  constructor(sock: OutboxSocket, o?: OutboxOptions)
  send(m: ServerMessage): void
  /** a janela refez o attach deste painel: volta a mandar pane.data dele */
  unmute(paneId: string): void
  mutedPanes(): string[]
  dispose(): void
}
```

Regras (são as decisões; o corpo é de quem implementa):

- **Descartáveis:** `pane.data`, `state` e `machine`. Todo o resto (`reply`, `file.changed`, `team.changed`, `usage.alert`, `pane.resync`) é sempre escrito.
- **Pendente** = soma dos bytes (`Buffer.byteLength`) das linhas descartáveis já escritas cujo callback de `write` ainda não chamou. Respostas não entram na conta.
- Ao mandar um descartável com pendente **acima** de `highWater`: `pane.data` não é escrito e o painel entra nos calados; `state` não é escrito e marca "estado atrasado"; `machine` só é descartado.
- `pane.data` de painel calado nunca é escrito, mesmo com a fila baixa, até o `unmute`.
- Num callback de `write`, quando o pendente cai para `highWater / 4` ou menos: escreve um `pane.resync` para cada painel calado ainda não avisado (um aviso por vez que o painel é calado) e, se há estado atrasado, escreve `freshState()` e limpa a marca.
- **Travamento:** a cada `checkMs`, calcula `entregue = bytesWritten - writableLength`. Se `writableLength > 0` e `entregue` não muda há `stallMs` ou mais, chama `sock.destroy()`. O temporizador usa `unref()`.
- Com o socket destruído, `send` não faz nada. `dispose` para o temporizador.

- [ ] **Passo 1: testes que falham.** Em `tests/daemon/outbox.test.ts`, com um socket falso que guarda as linhas escritas e os callbacks, e tem `entregar(n?)` para chamar os `n` primeiros callbacks pendentes (ajustando `writableLength` e `bytesWritten`). Use `vi.useFakeTimers()` nos testes de tempo. Um `dado(paneId, bytes)` monta `{ t: 'pane.data', paneId, data: 'x'.repeat(bytes), seq: 1 }`.

```ts
it('escreve tudo enquanto a fila está baixa', () => {
  // 3 pane.data pequenos → 3 linhas escritas, mutedPanes() vazio
})
it('acima do limite pula pane.data e cala o painel; reply e file.changed continuam passando', () => {
  // highWater: 1000; dado('a', 1500) sem entregar; dado('a', 10) → não escrito, mutedPanes() = ['a']
  // { t: 'reply', id: 1, ok: true, result: null } e { t: 'file.changed', ... } → escritos
})
it('respostas grandes não contam para o limite', () => {
  // highWater: 1000; reply com 5000 bytes sem entregar; dado('a', 10) → escrito, mutedPanes() vazio
})
it('quando a fila baixa manda um pane.resync por painel calado e o estado novo', () => {
  // cala 'a' e 'b', pula um state; entregar() tudo →
  // escritas incluem { t: 'pane.resync', paneId: 'a' }, { t: 'pane.resync', paneId: 'b' } (uma vez cada)
  // e a mensagem devolvida por freshState; freshState foi chamado 1 vez
})
it('painel calado só volta a receber dados depois do unmute', () => {
  // depois do resync, dado('a', 10) continua não escrito; unmute('a'); dado('a', 10) → escrito
})
it('sem progresso por 30 s derruba o socket; com progresso não derruba', () => {
  // writableLength > 0 e bytesWritten parado: avançar 30_000 + 5_000 ms → destroyed === true
  // outro socket em que entregar(1) acontece a cada 10 s → continua vivo depois de 60 s
})
it('dispose para o temporizador e send em socket destruído não escreve', () => {})
```

- [ ] **Passo 2: rodar e ver falhar.**

Run: `npm --prefix ~/gerenciador-de-terminal test -- tests/daemon/outbox.test.ts`
Expected: FAIL (módulo `outbox` não existe).

- [ ] **Passo 3: implementar `Outbox`** em `src/daemon/outbox.ts` seguindo as regras acima. A linha escrita é `encode(m)` de `src/shared/framing.ts`.
- [ ] **Passo 4: rodar e ver passar.** Mesmo comando. Expected: PASS nos 7.
- [ ] **Passo 5: commit.** `refactor(daemon): fila de saída por conexão, com limite e detecção de travamento` (prefixo que as notas de versão ignoram: a fila ainda não está ligada).

### Tarefa 1.2: ligar a fila ao servidor, ao daemon e à interface

**Files:**
- Modify: `src/shared/protocol.ts` (`PROTOCOL_VERSION` e `ServerMessage`)
- Modify: `src/daemon/server.ts` (`Conn`, `startServer`)
- Modify: `src/daemon/daemon.ts:335` (chamada de `startServer`) e os casos `pane.attach` e `pane.detach` de `handle`
- Modify: `src/renderer/src/terminals.ts` (método novo)
- Modify: `src/renderer/src/main.tsx` (os dois `switch` de eventos: `boot` e `bootFloat`)
- Create: `tests/helpers/raw-client.ts`
- Test: `tests/daemon/server.test.ts`, `tests/daemon/daemon.test.ts`

**Interfaces:**
- Consumes: `Outbox` e `OutboxOptions` da Tarefa 1.1.
- Produces:
  - `PROTOCOL_VERSION = 3`.
  - `ServerMessage` ganha `| { t: 'pane.resync'; paneId: string }` (o daemon pulou dados deste painel; a janela deve refazer o `pane.attach`).
  - `Conn` ganha `unmute(paneId: string): void`.
  - `startServer(socketPath: string, handler: Handler, o?: { freshState?: (conn: Conn) => ServerMessage | null; outbox?: Pick<OutboxOptions, 'highWater' | 'stallMs' | 'checkMs'> }): Promise<RpcServer>`.
  - As opções do `Daemon` (`Daemon.start`) ganham `outbox?: Pick<OutboxOptions, 'highWater' | 'stallMs' | 'checkMs'>`, repassado ao `startServer`. Só os testes usam.
  - `TerminalRegistry.resync(paneId: string): void`: refaz o attach só se existir entrada para o painel.
  - `tests/helpers/raw-client.ts`: `connectRaw(socketPath: string): Promise<{ send(req: ClientRequest, id?: number): void; pause(): void; resume(): void; bytes(): number; lines(): unknown[]; waitLine<T>(pred: (m: unknown) => T | null | undefined | false, ms?: number): Promise<T>; close(): void }>`. Um `net.Socket` cru que fala o protocolo linha a linha e pode parar de ler, coisa que o `RpcClient` não faz.

- [ ] **Passo 1: testes que falham** em `tests/daemon/server.test.ts`, com o `connectRaw` novo (escreva o helper junto).

```ts
it('cliente lento: o servidor pula dados do terminal e pede resync quando a fila baixa', async () => {
  // startServer com outbox: { highWater: 64 * 1024 }
  // handler: no 'hello', manda 400 × pane.data de 64 KiB para o painel 'p' (≈ 25 MB) e devolve 'ok'
  // cliente cru: conecta, pause(), manda o hello com id 1, espera 300 ms, resume()
  // espera: chega { t: 'pane.resync', paneId: 'p' } e a resposta do id 1; bytes() < 2 MB
})
it('unmute libera o painel calado', async () => {
  // mesmo cenário; quando o cliente manda { t: 'pane.attach', paneId: 'p' } o handler chama conn.unmute('p')
  // e manda mais um pane.data pequeno com data 'depois' → o cliente recebe 'depois'
})
```

E em `tests/daemon/daemon.test.ts`, seguindo o jeito do arquivo de subir um daemon de teste e usando `connectApp` de `tests/helpers/app-client.ts`:

```ts
it('painel calado volta a receber dados depois de pane.resync e de um novo attach', async () => {
  // daemon de teste com outbox: { highWater: 4096 }
  // cliente cru: hello (role 'app'), pane.create (terminal sem conta), pane.attach; depois pause()
  // segundo cliente (connectApp), também com attach no painel:
  //   pane.input 'yes gt-enxurrada | head -c 4000000; echo fim-enxurrada\r'
  //   espera a saída dele conter 'fim-enxurrada' (4 MB passam do buffer do socket no macOS e no Linux)
  // cliente cru: resume() → recebe { t: 'pane.resync', paneId }
  // cliente cru manda pane.attach de novo → o snapshot da resposta contém 'fim-enxurrada'
  // pane.input 'echo depois\r' → o cliente cru recebe pane.data contendo 'depois'
})
```

- [ ] **Passo 2: rodar e ver falhar.**

Run: `npm --prefix ~/gerenciador-de-terminal test -- tests/daemon/server.test.ts`
Expected: FAIL nos novos (`startServer` não aceita o terceiro argumento, `conn.unmute` não existe).

- [ ] **Passo 3: protocolo.** `PROTOCOL_VERSION = 3` e a mensagem nova em `ServerMessage`. Onde um teste trouxer `protocolVersion: 2` fixo e quebrar por isso, troque pelo `PROTOCOL_VERSION` importado.
- [ ] **Passo 4: `server.ts`.** Cada conexão cria um `Outbox` sobre o socket, com `freshState: () => o?.freshState?.(conn) ?? null`. `conn.send` passa a ser `outbox.send`, `conn.unmute` é `outbox.unmute`, e o `close` do socket chama `outbox.dispose()`.
- [ ] **Passo 5: `daemon.ts`.** Na chamada de `startServer`, passe a opção `outbox` recebida e `freshState: (c) => (c.role === 'app' ? { t: 'state', state: this.buildState(c.workspaceId) } : null)`. No caso `pane.attach`, chame `conn.unmute(req.paneId)` antes do `serialize` (tudo síncrono, na ordem: unmute, serialize, `subscriptions.set`). No caso `pane.detach`, chame `conn.unmute(req.paneId)` também.
- [ ] **Passo 6: interface.** `resync` em `terminals.ts`; nos dois `switch` de `main.tsx`, `case 'pane.resync': terminals.resync(e.paneId); break`. Os dados que ainda chegarem com o `seq` antigo já são descartados por `acceptData` (`src/renderer/src/seq.ts`).
- [ ] **Passo 7: suíte inteira e tipos.**

Run: `npm --prefix ~/gerenciador-de-terminal test && npm --prefix ~/gerenciador-de-terminal run typecheck`
Expected: tudo passa, sem erro de tipo.

- [ ] **Passo 8: commit.** `fix(daemon): a janela não trava mais quando um terminal produz saída mais rápido do que ela consegue receber`

### Tarefa 1.3: tempo limite nos pedidos

**Files:**
- Create: `src/shared/rpc-timeouts.ts`
- Modify: `src/shared/rpc-client.ts` (`request`)
- Modify: `src/main/daemon-link.ts` (`request`, `shutdownDaemon`)
- Modify: `src/main/windows.ts:236-262` (`requestClose`)
- Test: `tests/shared/rpc-timeouts.test.ts`, `tests/daemon/server.test.ts`, `tests/main/daemon-link.test.ts`

**Interfaces:**
- Produces:

```ts
// src/shared/rpc-timeouts.ts
export const REQUEST_TIMEOUT_MS = 20_000
export const SLOW_REQUEST_TIMEOUT_MS = 120_000
export function timeoutFor(t: ClientRequest['t']): number

// src/shared/rpc-client.ts
request<T = unknown>(req: ClientRequest, timeoutMs?: number): Promise<T> // padrão: timeoutFor(req.t)

// src/main/daemon-link.ts
request<T = unknown>(req: ClientRequest, timeoutMs?: number): Promise<T>
```

- Pedidos lentos (120 s): `conflicts.analyze`, `worktree.checkRemove`, `worktree.remove`, `pane.attach`, `file.list`, `conversations.list`, `agents.detect`.
- Sem limite (`timeoutFor` devolve `0`, e `request` com `0` não arma temporizador): `mcp.call`. Ele sai do MCP das sessões, não da janela, e pode esperar `git worktree add` ou a fila da equipe; o defeito a corrigir era da janela.
- Todos os outros: 20 s.
- Erro do tempo limite: `new Error('tempo esgotado esperando o daemon')`.

- [ ] **Passo 1: testes que falham.**

```ts
// tests/shared/rpc-timeouts.test.ts
it('pedidos comuns têm 20 s e os demorados têm 120 s', () => {
  expect(timeoutFor('state.get')).toBe(20_000)
  expect(timeoutFor('pane.input')).toBe(20_000)
  for (const t of ['conflicts.analyze', 'worktree.checkRemove', 'worktree.remove', 'pane.attach', 'file.list', 'conversations.list', 'agents.detect'] as const)
    expect(timeoutFor(t)).toBe(120_000)
  expect(timeoutFor('mcp.call')).toBe(0)
})

// tests/daemon/server.test.ts
it('pedido sem resposta falha por tempo limite e a resposta atrasada é ignorada', async () => {
  // handler: 'state.get' responde 'tarde' depois de 300 ms; 'workspace.list' responde 'na hora'
  // c.request({ t: 'state.get' }, 100) rejeita com 'tempo esgotado esperando o daemon'
  // espera 400 ms; c.request({ t: 'workspace.list' }) resolve 'na hora' (a resposta atrasada não foi entregue a ele)
})
it('tempo limite 0 espera sem prazo', async () => {
  // handler responde 'ok' depois de 300 ms; c.request({ t: 'state.get' }, 0) resolve 'ok'
})

// tests/main/daemon-link.test.ts
it('request repassa o tempo limite para o cliente', async () => {
  // servidor que nunca responde 'workspace.list'; link.request({ t: 'workspace.list' }, 100) rejeita em menos de 1 s
})
```

- [ ] **Passo 2: rodar e ver falhar.**

Run: `npm --prefix ~/gerenciador-de-terminal test -- tests/shared/rpc-timeouts.test.ts tests/daemon/server.test.ts tests/main/daemon-link.test.ts`
Expected: FAIL nos três novos.

- [ ] **Passo 3: implementar.** `timeoutFor`; em `RpcClient.request`, um temporizador por pedido, limpo na resposta e no fechamento, que ao vencer tira o pedido de `pending` e rejeita. `DaemonLink.request` repassa `timeoutMs`. `DaemonLink.shutdownDaemon` usa 5000 ms.
- [ ] **Passo 4: fechamento da janela.** Em `requestClose` (`src/main/windows.ts`), os quatro pedidos do caminho de fechar passam a usar 2000 ms: `workspace.list` (já cai em `this.summary` no erro), `workspace.setAskOnClose`, `workspace.end` e `workspace.setOpen`. Os dois últimos hoje não têm `catch`: se falharem, a janela fecha mesmo assim (o espaço fica marcado aberto no daemon, que é o estado seguro). Os demais pedidos de `src/main/index.ts` ficam com o padrão.
- [ ] **Passo 5: suíte inteira e tipos.**

Run: `npm --prefix ~/gerenciador-de-terminal test && npm --prefix ~/gerenciador-de-terminal run typecheck`
Expected: tudo passa.

- [ ] **Passo 6: commit.** `fix(app): pedidos ao daemon têm tempo limite e a janela fecha mesmo com o daemon travado`

### Tarefa 1.4: tela de conexão com erro e ações

**Files:**
- Create: `src/renderer/src/boot-model.ts`
- Create: `src/renderer/src/components/ConnectScreen.tsx`
- Modify: `src/renderer/src/store.ts` (`UiState.bootError: string | null`, inicial `null`)
- Modify: `src/renderer/src/main.tsx` (o `.catch(showError)` do `state.get` inicial)
- Modify: `src/renderer/src/App.tsx:17`, `src/renderer/src/components/FloatView.tsx:28`
- Modify: `src/renderer/src/styles.css` (estilo da tela, com os tokens de tema existentes)
- Modify: `src/shared/rpc-client.ts` (`destroy`), `src/main/daemon-link.ts` (`reconnect`), `src/main/index.ts` (`gt:reconnect`), `src/shared/bridge.ts` e `src/preload/index.ts` (`reconnect`)
- Test: `tests/renderer/boot-model.test.ts`, `tests/main/daemon-link.test.ts`

**Interfaces:**
- Produces:

```ts
// src/renderer/src/boot-model.ts
export const SLOW_BOOT_MS = 5_000
export type BootView =
  | { kind: 'app' }
  | { kind: 'loading'; slow: boolean }
  | { kind: 'error'; message: string }
export function bootView(o: { ready: boolean; bootError: string | null; waitedMs: number }): BootView
```

```ts
// src/shared/rpc-client.ts
destroy(): void // derruba o socket na hora (sock.destroy()); pendentes falham e o onClose dispara

// src/main/daemon-link.ts
/** derruba a conexão atual e conecta de novo; resolve quando o hello novo respondeu */
reconnect(): Promise<void>

// GtApi (src/shared/bridge.ts) e preload
reconnect(): Promise<void> // ipcRenderer.invoke('gt:reconnect') → manager.linkFor(e).reconnect()
```

- Por que existe: o socket com o daemon vive no processo principal. Em 05/11, recarregar a janela não resolveu; o que destravou foi derrubar o socket. "Tentar de novo" tem que fazer isso.
- Textos fixos:
  - carregando: `Conectando ao daemon…`
  - demorando (5 s ou mais): `Ainda conectando ao daemon…`
  - erro: título `Não consegui falar com o daemon`, e abaixo a mensagem do erro
  - botões (aparecem em "demorando" e em "erro"): `Tentar de novo`, `Reiniciar daemon`, `Fechar janela`

- [ ] **Passo 1: testes que falham.**

```ts
// tests/main/daemon-link.test.ts
it('reconnect derruba o cliente atual e conecta de novo', async () => {
  // servidor que responde o hello; link.start(); await link.reconnect()
  // eventos em ordem contêm 'disconnected' e depois 'reconnected'
  // o servidor viu 2 conexões; link.request({ t: 'state.get' }) funciona depois
})

// tests/renderer/boot-model.test.ts
it('pronto mostra o app, mesmo com erro antigo', () => {
  expect(bootView({ ready: true, bootError: 'x', waitedMs: 0 })).toEqual({ kind: 'app' })
})
it('carregando vira "demorando" aos 5 s', () => {
  expect(bootView({ ready: false, bootError: null, waitedMs: 4999 })).toEqual({ kind: 'loading', slow: false })
  expect(bootView({ ready: false, bootError: null, waitedMs: 5000 })).toEqual({ kind: 'loading', slow: true })
})
it('erro ganha de carregando', () => {
  expect(bootView({ ready: false, bootError: 'tempo esgotado esperando o daemon', waitedMs: 100 }))
    .toEqual({ kind: 'error', message: 'tempo esgotado esperando o daemon' })
})
```

- [ ] **Passo 2: rodar e ver falhar.**

Run: `npm --prefix ~/gerenciador-de-terminal test -- tests/renderer/boot-model.test.ts tests/main/daemon-link.test.ts`
Expected: FAIL (o módulo `boot-model` e `reconnect` não existem).

- [ ] **Passo 3: `bootView`** e `bootError` no store. Em `main.tsx`, a falha do `state.get` inicial grava `bootError` (com `errorMessage`, de `store.ts`) em vez de chamar `showError`, que não aparece enquanto o app não montou.
- [ ] **Passo 4: reconectar.** `RpcClient.destroy`, `DaemonLink.reconnect` (sem cliente ativo, só entra no laço de reconexão que já existe), o `ipcMain.handle('gt:reconnect')` ao lado de `gt:restartDaemon` em `src/main/index.ts`, e `reconnect` no `GtApi` e no preload.
- [ ] **Passo 5: `ConnectScreen`.** Conta o tempo desde que montou e desenha conforme `bootView`. `Tentar de novo` = `await window.gt.reconnect()` (ignorando erro) e depois `window.location.reload()`. `Reiniciar daemon` = `restartDaemonFlow()` de `flows.ts` (já pede confirmação e funciona com o estado do app ainda nulo) e depois recarrega. `Fechar janela` = `window.close()`. `App.tsx` e `FloatView.tsx` usam o componente no lugar do `<div className="loading">`.
- [ ] **Passo 6: rodar e ver passar**, depois a suíte inteira e os tipos.

Run: `npm --prefix ~/gerenciador-de-terminal test && npm --prefix ~/gerenciador-de-terminal run typecheck`
Expected: tudo passa.

- [ ] **Passo 7: commit.** `fix(app): a tela de conexão mostra o erro e deixa tentar de novo, reiniciar o daemon ou fechar a janela`

### Tarefa 1.5: conferir no app de verdade

**Files:** nenhum (só verificação; o resultado vai para a mensagem final ao usuário).

- [ ] **Passo 1: abrir o app de teste.** `npx electron-vite build` (com `--prefix`/caminho absoluto do repositório) e depois
  `GT_HOME="$HOME/.gtt" ~/gerenciador-de-terminal/node_modules/.bin/electron ~/gerenciador-de-terminal --user-data-dir="$HOME/.gtt/ud"`.
  Dirija pela nota `teste-e-instalacao-de-dentro-do-app` ou peça ao usuário para olhar.
- [ ] **Passo 2: enxurrada.** Abra um painel de terminal (sem Claude) e rode `yes | head -c 300000000`. Enquanto roda, meça a memória do daemon (`ps -o rss= -p <pid do daemon de ~/.gtt>`) três vezes.
Expected: a janela continua respondendo, o terminal termina mostrando o fim da saída, e a memória do daemon não cresce na casa das centenas de MB.
- [ ] **Passo 3: daemon congelado.** Com a janela aberta, `kill -STOP <pid do daemon>` e recarregue a janela (`page.reload()` pelo Playwright).
Expected: aos 5 s a tela mostra "Ainda conectando ao daemon…" com os três botões, e aos 20 s mostra o erro. Clique no X: em até ~2 s a janela fecha ou mostra a pergunta de fechar e, respondida, fecha em até ~2 s. Depois `kill -CONT <pid>`, abra o app de novo: abre normalmente. Se sobrar tempo, abra o app do zero com o daemon parado e só registre o que acontece (o `hello` agora falha em 20 s); não corrija aqui.
- [ ] **Passo 4: uso normal.** Com o daemon solto e sem instalar hooks: abrir um terminal, digitar, fechar e reabrir a janela (o retrato volta), flutuar um painel e encaixar de volta. No erro da tela de conexão do passo 3, conferir também que "Tentar de novo" reconecta (o daemon registra uma conexão nova em `~/.gtt/daemon.log` ou o `lsof` do socket muda).
- [ ] **Passo 5: limpeza.** Fechar o app de teste, encerrar o daemon de `~/.gtt` (SIGTERM), `pkill -f node_modules/electron/dist`, conferir com `pgrep`, apagar `~/.gtt` e comparar `~/.claude/settings.json` com a cópia guardada (tem que estar igual).
- [ ] **Passo 6: relatar ao usuário** conforme "Ao terminar" do handoff.
