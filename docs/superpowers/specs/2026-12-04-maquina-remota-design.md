# Máquina remota (sessões na máquina do cliente) — desenho

Data: 2026-12-04.

## Por quê

Na WebOption, o ambiente de cada cliente (conta do Claude, GitHub, Jira, Linear, Slack, `gh`, AWS, Cloudflare, controle de horas) é configurado uma vez só, numa máquina Linux da empresa. Os computadores dos devs são pessoais e não recebem essas credenciais. Três devs (Misael e Dani no Mac, Victor no Linux) precisam trabalhar ao mesmo tempo nessa máquina, cada um do próprio Gerenciador de Terminal, com tudo o que o app faz hoje localmente.

Hoje o app só fala com um daemon no próprio computador. Este desenho faz a janela do app se ligar a um daemon que roda na máquina remota.

## Termos

- **Máquina**: o computador Linux acessado por SSH.
- **Cliente**: um usuário Linux naquela máquina. Tudo que é autenticado por cliente mora na pasta pessoal dele. Em todos os clientes os devs agem como "Daniel".
- **Dev**: quem está conectando, identificado por um apelido (`misael`, `dani`, `victor`). Só letras minúsculas, números e hífen, porque vira pasta e prefixo de branch. Tem que ser único no time: dois devs com o mesmo apelido cairiam no mesmo daemon.
- **Conexão**: máquina + cliente + dev. É o que o app abre.

## Objetivos

- Abrir no app uma janela ligada a uma conexão, com todos os recursos de hoje funcionando na máquina remota: sessões, estado na sidebar, notificações, git e worktrees, conflitos, conversas e retomar, contratar devs e equipe, hibernação, uso do plano, monitor da máquina, leitor de arquivos e mídia no painel.
- Se o computador do dev dormir, perder a rede ou fechar o app, as sessões continuam rodando lá. Ao voltar, o app reconecta sozinho e a tela volta como estava.
- Três devs usam o mesmo cliente ao mesmo tempo sem um atrapalhar o outro.
- Escolher o cliente é escolher o usuário Linux: as credenciais de um cliente nunca ficam ao alcance de uma sessão de outro.
- Projetos do cliente cadastrados uma vez valem para os três devs. Cada dev abre as sessões na própria worktree base.
- Sessões locais continuam funcionando exatamente como hoje, ao lado das remotas.

## Não-objetivos

- Windows (nem no computador do dev, nem na máquina).
- Sessões locais e remotas misturadas na mesma janela.
- Ver ou digitar no terminal de outro dev.
- Instalar Claude Code, `gh` e os logins do cliente pelo app: isso é preparação da máquina, feita à mão com os scripts deste desenho.
- Gerenciar portas, contêineres ou serviços da máquina. O app só repassa portas para o computador do dev.
- Sincronizar arquivos entre o computador do dev e a máquina.
- SSH com senha digitada no app.
- Subir o daemon sozinho depois de um reboot da máquina (as sessões voltam por "Retomar", como hoje).

## Anti-objetivos

- O dev perder uma sessão porque o notebook dormiu.
- Commit, comentário em ticket ou deploy feito com a credencial do cliente errado.
- A ação de um dev quebrar o trabalho de outro (trocar a branch da pasta comum, remover a worktree alheia).
- O app travar ou ficar mudo com rede ruim: toda espera tem limite e todo erro aparece na tela.
- Versões diferentes do app e do daemon conversando sem ninguém saber.
- Regressão no uso local.

## Abordagens

**A. Daemon do app rodando na máquina (escolhida).** O app já é dividido em janela e daemon, ligados por um socket Unix com protocolo próprio (`src/shared/protocol.ts`). Git, worktrees, conversas, contratar, hibernação, hooks e MCP moram no daemon. O daemon roda na máquina e a janela se liga a ele por um socket repassado pelo SSH. Todos os recursos vêm juntos, quem mantém os terminais vivos é o daemon (sem tmux), e o `DaemonLink` já reconecta. Custos: instalar o daemon na máquina e manter a versão em dia, ensinar o processo principal a falar com mais de um daemon, e refazer o que a janela lê direto do disco local.

**B. SSH por painel + tmux.** O daemon local abre `ssh -t … tmux …` em cada painel e recebe os hooks por um socket repassado ao contrário. Entrega terminal e estado rápido, mas cada recurso restante (git, worktrees, conversas, contratar, arquivos) teria que ser reescrito para rodar por SSH. Descartada pelo requisito de ter tudo funcionando.

**C. Conta com comando `ssh`.** Sem código: uma conta do app cujo comando é `ssh -t usuario@maquina tmux new -A -s nome claude`. Só o terminal funciona. Serve de quebra-galho até a A ficar pronta.

Escolhida: a A, confirmada pelo usuário na aprovação deste desenho (2026-12-04).

## Decisões e propostas

Dito pelo usuário:

- Máquina Linux; três devs ao mesmo tempo, cada um do próprio app (dois Macs e um Linux).
- Todos agem como "Daniel": commits, Jira e Slack saem no nome dele.
- Um perfil por cliente, com todos os clientes na mesma máquina. Há ferramentas de terminal logadas por cliente (`gh`, depois AWS e Cloudflare).
- A sessão não pode se perder se o computador do dev dormir ou cair.
- Todos os recursos do app têm que funcionar na máquina.
- Preferência por worktrees em vez de um clone por dev.

Propostas deste desenho, aprovadas pelo usuário em 2026-12-04:

- Abordagem A (daemon na máquina).
- Um usuário Linux por cliente como forma do "perfil".
- Um daemon por dev dentro de cada cliente.
- Clone compartilhado, com worktree base por dev e pasta comum protegida.
- Projetos e contas num arquivo compartilhado por cliente.
- Colar imagem e repasse de portas dentro do escopo.
- As demais escolhas técnicas descritas abaixo.

## Como funciona

### Visão geral

```
computador do dev                              máquina (usuário do cliente)
┌──────────────────────────┐                  ┌──────────────────────────────────┐
│ janela "Cliente A"       │                  │ daemon do dev (Electron em modo  │
│   ⇅ gt:request           │   ssh (mestre)   │ Node), GT_HOME do dev            │
│ processo principal       │ ───────────────▶ │   ├ terminais (node-pty)         │
│   ⇅ socket local         │  socket Unix     │   ├ git, worktrees, conversas    │
│   ~/.gerenciador-…/r/x   │  repassado (-L)  │   ├ hooks, MCP, equipe           │
└──────────────────────────┘                  │   └ compartilhado.json           │
                                              └──────────────────────────────────┘
```

Cada dev tem o próprio daemon dentro de cada cliente. O app do dev mantém uma conexão SSH mestre por conexão aberta e passa tudo por ela: o socket do protocolo, a preparação do daemon, arquivos de mídia, envio de imagens e portas.

### Pastas na máquina, por cliente

```
/home/<cliente>/
  .gerenciador-terminal/           compartilhado pelos devs do cliente
    bin/gt-hook                    script de hook único
    compartilhado.json             projetos e contas do cliente, iguais para os três devs
    runtime/<versão>/              app extraído da AppImage daquela versão
    devs/<apelido>/                GT_HOME do daemon do dev
      state.json  daemon.sock  daemon.log  uploads/
  repos/<repo>/                    clone compartilhado (pasta comum)
  devs/<apelido>/<repo>/           worktree base do dev
  devs/<apelido>/<repo>.wt/<nome>/ worktrees dos devs contratados por ele
```

### Cadastro no computador do dev

Arquivo `~/.gerenciador-terminal/remotos.json`: o apelido do dev, as máquinas (nome, endereço SSH, porta opcional), os clientes de cada máquina (nome de exibição e usuário Linux) e quais conexões estavam abertas. O endereço aceita o que o `ssh` aceita, inclusive um `Host` do `~/.ssh/config`.

O app usa o `ssh` do sistema, com as chaves e o agente do dev. Não guarda senha nem chave. Opções fixas: `BatchMode=yes` (nunca pede nada no terminal) e `StrictHostKeyChecking=accept-new` (aceita a máquina na primeira vez e recusa se a identidade dela mudar).

### Conectar

Menu Arquivo → "Conectar a uma máquina remota…":

```
Conectar a uma máquina remota
  Máquina:  [ servidor-weboption ▾ ]   + nova
  Cliente:  [ Cliente A ▾ ]            + novo   → cliente-a@servidor
  Você:     misael
  [ Cancelar ]  [ Conectar ]
```

Passos, com o estado mostrado na janela:

1. **Conectando**: sobe o SSH mestre, ainda sem repasse.
   `ssh -M -S <ctl> -N -o ServerAliveInterval=5 -o ServerAliveCountMax=2 <cliente>@<máquina>`
   Os arquivos locais ficam em `~/.gerenciador-terminal/r/<id curto>.{sock,ctl}` (socket Unix tem limite de ~104 caracteres no macOS), numa pasta só do usuário (700).
2. **Preparando**: roda pelo mestre um script idempotente na máquina. Se o socket do daemon do dev responde, termina. Senão, garante o runtime da versão do app (baixa a AppImage daquela versão da release do GitHub, pelo mesmo nome de arquivo que o atualizador já procura, confere o SHA-256 com o `SHA256SUMS` e extrai com `--appimage-extract`) e sobe o daemon solto do SSH:
   `GT_HOME=… GT_SHARED=… GT_DEV=<apelido> GT_DEV_ROOT=~/devs/<apelido> ELECTRON_RUN_AS_NODE=1 setsid nohup <runtime>/gerenciador-de-terminal <runtime>/resources/app.asar/out/main/daemon.js`
   O daemon nasce por um shell de login, para ter o mesmo PATH das sessões (`claude`, `gh`). O script responde uma linha JSON com o resultado, incluindo o caminho absoluto do socket do daemon, ou o motivo da falha.
3. **Repassando**: apaga o socket local que tiver sobrado de uma conexão anterior e pede o repasse ao mestre, com o caminho remoto absoluto (o `~` não expande no `-L`):
   `ssh -S <ctl> -O forward -L <sock local>:<sock remoto absoluto> <cliente>@<máquina>`
4. **Conectada**: o `DaemonLink` conecta no socket local e manda o `hello`.

Erros têm texto próprio e ação: chave recusada, máquina inalcançável, identidade da máquina mudou, bibliotecas faltando na máquina, sem acesso ao GitHub para baixar o runtime, versão incompatível.

Cada daemon remoto tem os próprios espaços. Conectar abre os espaços que estavam abertos naquela conexão, ou o `principal` na primeira vez. A janela remota tem título `Cliente A · servidor — <espaço>` e uma marca visível de "remoto" no cabeçalho da sidebar. As notificações de sessões remotas levam o nome do cliente. Ao abrir o app, as conexões que estavam abertas reabrem.

### Versão do daemon remoto

- O `hello` passa a devolver também a versão do app (`package.json`). Hoje ele compara o `buildId`, que leva a hora do build e por isso nunca bate entre o build do Mac e o do Linux. Regra nova: no remoto, compatível = mesma versão do app e mesmo `PROTOCOL_VERSION`. No local a regra do `buildId` continua.
- Cada dev roda o daemon da versão do próprio app. Devs em versões diferentes convivem, porque cada um tem o seu daemon e o runtime fica separado por versão.
- Depois que o dev atualiza o app, a versão do daemon remoto deixa de bater. Se não há sessão viva naquela conexão, o app reinicia o daemon sozinho ao conectar. Se há, o daemon antigo continua rodando e a janela mostra uma faixa: "Esta conexão roda a versão X. Reiniciar para a Y (as sessões fecham e voltam em Retomar)". O dev escolhe a hora. Reiniciar = `daemon.shutdown` naquela conexão + preparar de novo.
- Builds de desenvolvimento (sem release publicada): uma variável de ambiente aponta qual runtime da máquina usar e relaxa a checagem de versão. Uso só do mantenedor.
- Runtimes antigos são apagados na preparação quando nenhum processo os usa.

### Reconexão

- O mestre cai sozinho em ~10 s sem resposta (`ServerAlive*`). Ao acordar do repouso (`powerMonitor` `resume`), o app testa a conexão na hora.
- Queda de rede não é daemon morto. No remoto, o `DaemonLink` nunca sobe daemon local: ele pede ao gerente da conexão para refazer a sequência inteira (mestre, preparação, repasse), com espera crescente de 1 s até 15 s e sem desistir enquanto a janela estiver aberta. A preparação é barata quando o daemon já está de pé.
- Enquanto reconecta, a janela mantém os terminais na tela, congelados, com a faixa "Reconectando a <máquina>…". Ao voltar, a interface refaz o `pane.attach` de cada painel, como já faz hoje em `reconnected`.
- Portas repassadas são refeitas depois da reconexão.

### Rede lenta: fila do socket e esperas (pré-requisito)

Corrige o travamento de 05/11 (socket daemon→janela com 21 MB na fila), que por SSH aconteceria mais:

- **Fila de saída por conexão no daemon** (`src/daemon/server.ts`). Acima de um limite de bytes pendentes, o daemon para de enfileirar `pane.data` daquela conexão e marca os painéis como atrasados. Quando a fila baixa, avisa a janela (`pane.resync`), que refaz o `pane.attach` e recebe o retrato atual em vez do acumulado. Mensagens `state` puladas são trocadas por uma só, a mais recente. Respostas a pedidos não contam para o limite. Se a escrita fica sem progresso por tempo demais, o daemon derruba o socket e a janela reconecta.
- **Tempo limite nos pedidos** (`src/shared/rpc-client.ts`): pedido sem resposta falha com erro em vez de esperar para sempre.
- **Erro na tela**: a janela mostra o motivo e as ações (tentar de novo, fechar) no lugar de "Conectando ao daemon…" eterno.

Vale para local e remoto e pode ser lançado antes do resto.

### Processo principal com vários daemons

Hoje `src/main/index.ts` tem um `socketPath`, uma conexão de serviço e um `WindowManager`. Passa a existir um contexto por daemon (o local e um por conexão aberta), cada um com: caminho do socket, forma de garantir o daemon (subir o local ou refazer o túnel), conexão de serviço, resumo dos espaços e janelas.

- Janelas e flutuantes passam a ser identificadas por conexão + espaço (o id `principal` existe em todo daemon).
- Menu, lista de espaços e tela de reabrir agrupam por conexão. O badge do Dock soma todas.
- "Reiniciar daemon" vale para o daemon da janela. O atualizador do app só mexe no daemon local.
- Fechar o app ou a janela remota segue a regra de hoje (manter ou encerrar sessões); o daemon remoto continua rodando.

### O que muda numa janela remota

A interface sabe se a janela é local ou remota (dado novo exposto pelo preload).

| Recurso | Local (hoje) | Remota |
|---|---|---|
| Escolher pasta (cadastrar projeto) | diálogo nativo | seletor do app listando pastas da máquina (pedido novo ao daemon), abrindo em `~/repos` |
| Mídia e PDF no painel, `abrir_midia` | `gt-file://local/<caminho>` lê o disco | `gt-file://<conexão>/<caminho>`: o processo principal busca o trecho pelo SSH mestre, com `Range` |
| "Abrir no app padrão" | abre o arquivo | "Baixar e abrir": copia para uma pasta temporária local |
| "Mostrar no Finder" | abre a pasta | não aparece |
| Colar imagem | o Claude lê a área de transferência | o app envia a imagem para `devs/<apelido>/uploads/` e cola o caminho no terminal |
| Arrastar arquivo sobre o terminal | — | envia e cola o caminho, igual a colar |
| Arrastar pasta para criar projeto | cadastra | desativado |
| Link `localhost:<porta>` no terminal | abre no navegador | repassa a porta e abre no navegador local |
| Fundos do tema | arquivos locais em `gt-file://local` | continuam locais, no mesmo endereço |
| Aparência, fonte e atalhos | preferências do daemon local | espelham as locais |
| Limites da máquina, hibernação, teto de contratados | preferências | próprias de cada conexão |

Leitura de mídia e envio de arquivos passam pelo SSH mestre, e não pelo socket do protocolo, para não disputar a fila com os terminais. Envio limitado a 50 MB; o daemon apaga envios com mais de 7 dias. As leituras de mídia simultâneas têm teto (o sshd limita sessões por conexão, 10 por padrão), com fila para o resto. Na fase 4, confirmar que o Claude Code anexa a imagem a partir do caminho colado.

**Colar imagem.** O Claude Code cola imagem com Ctrl+V, lendo a área de transferência do computador onde ele roda, e na máquina ela está vazia. Na janela remota, quando a área de transferência local tem imagem, o app intercepta o Ctrl+V e o colar comum (⌘V ou Ctrl+Shift+V, se só houver imagem), envia o arquivo e escreve o caminho no terminal em vez de mandar a tecla.

**Portas.** Ao clicar num link `http://localhost:<p>` ou `127.0.0.1:<p>` de um terminal remoto, o app repassa a porta (`ssh -S <ctl> -O forward -L`), usando a mesma porta local se estiver livre ou a próxima livre, e abre o navegador. O menu da conexão lista as portas repassadas, permite cancelar e repassar uma à mão (necessário, por exemplo, em login OAuth que volta para `localhost` na máquina).

**Preferências.** Ao conectar, o app copia aparência, tema do terminal, fonte e atalhos do daemon local para o remoto. Mudança feita numa janela remota também é gravada no local.

### Modo compartilhado do daemon

Ligado quando o daemon nasce com `GT_SHARED` e `GT_DEV`. Sem elas, o daemon se comporta como hoje.

**Hook único.** Hoje o comando do hook leva o caminho `GT_HOME/bin/gt-hook`, e `mergeHooks` troca qualquer hook "nosso" pelo próprio (`src/daemon/hooks.ts`). Três daemons no mesmo `~/.claude/settings.json` ficariam se sobrescrevendo e acusando hook ausente. No modo compartilhado o script fica em `GT_SHARED/bin/gt-hook` e os três instalam o mesmo comando. O script já serve a qualquer daemon, porque usa `GT_SOCKET` e `GT_PANE_ID` do painel.

**Projetos e contas compartilhados.** O cadastro de projetos (caminho, nome, cor, conta padrão) e a lista de contas vêm de `GT_SHARED/compartilhado.json` em vez do `state.json` do dev. As contas entram junto porque a conta padrão do projeto aponta para uma conta pelo id, e o login do Claude é o mesmo para os três. O daemon observa o arquivo e grava de forma atômica, relendo antes de gravar. Remover um projeto ou uma conta remove para os três, e a confirmação avisa isso.

**Worktree base.** Cada dev guarda no próprio `state.json` qual é a sua worktree base em cada projeto.
- Projeto sem base para o dev mostra "Criar minha worktree base": `git worktree add -b <apelido>/base ~/devs/<apelido>/<repo> <branch padrão do origin>`.
- Sessão nova abre na base por padrão. A pasta principal do clone aparece marcada como "comum" e abrir sessão nela pede confirmação.
- `contratar_dev` cria as worktrees em `~/devs/<apelido>/<repo>.wt/<nome>`, e não em `<projeto>/.claude/worktrees` (que ficaria dentro da pasta comum).

**Dono da worktree.** É do dev a worktree que fica dentro de `GT_DEV_ROOT` ou que apareceu pela primeira vez numa sessão dele (o daemon anota no `state.json` do dev). A segunda regra cobre as worktrees que o próprio Claude cria, que podem cair dentro da pasta do clone. Na fase 3, conferir onde elas caem quando a sessão está na base.

```
▾ site-cliente-a
    ⌂ pasta comum (main)                 ← confirmação para abrir
  ▾ Minhas
      misael/base            ● 3   ↑1
      misael/base-dev-1      ● 12
  ▸ De outros devs (4)                   ← recolhido; não dá para remover
```

`worktree.remove` recusa worktree de outro dev. A análise de conflitos continua comparando todas, o que passa a antecipar conflito entre o trabalho dos três.

Limites do git que continuam valendo e entram na documentação: a mesma branch não abre em duas worktrees, e o `git stash` é do repositório inteiro.

### Preparação da máquina

Scripts em `scripts/remoto/`, com guia em `docs/maquina-remota.md`:

- `preparar-maquina.sh` (uma vez, com sudo): instala as bibliotecas que o Electron exige (as mesmas do `.deb`), `git`, `netcat-openbsd`, `procps` e `curl`, e confere se o sshd permite repasse de socket.
- `novo-cliente.sh <usuário> <arquivo de chaves>` (com sudo, pode rodar de novo): cria o usuário com pasta pessoal fechada (700), `~/repos` e `~/devs`, grava as chaves públicas dos devs, liga o `linger` do usuário (para o daemon não morrer quando a última sessão SSH dele fecha) e imprime a lista do que logar dentro dele (`claude` → `/login`, `gh auth login`, MCPs, AWS, Cloudflare) e como clonar os repositórios em `~/repos`.

## Restrições

- Máquina Linux x64 (as releases só têm build x64), com OpenSSH que repassa socket Unix (6.7 ou mais novo) e acesso às releases públicas no GitHub.
- Caminho de socket Unix curto nos dois lados.
- Reiniciar o daemon remoto ou a máquina encerra as sessões vivas; elas voltam por "Retomar".
- Todos os devs de um cliente são o mesmo usuário Linux: um consegue, tecnicamente, alcançar o daemon do outro. Aceito num time pequeno.
- O mesmo dev abrindo a mesma conexão em dois computadores funciona, sem tratamento especial: as duas janelas veem as mesmas sessões e o tamanho do terminal segue a última que redimensionou.
- Dois devs subindo serviço na mesma porta da máquina colidem. O app não resolve: o guia traz uma faixa de portas por dev (ex.: misael 3100–3199, dani 3200–3299, victor 3300–3399). Se incomodar na prática, o app pode depois exportar a faixa do dev como variável em cada sessão.

## Entrega em fases

O plano detalhado das fases 0 e 1 é escrito primeiro. O das fases 2 a 4 espera o resultado da fase 0, que testa as premissas em que elas se apoiam.

0. **Validação** (descartável, sem código do produto): contêiner Linux arm64 com sshd e o daemon compilado do código rodando em modo Node sem tela, socket repassado, app local apontado para ele; e, numa máquina x64 de verdade, o daemon da AppImage de uma release (o Electron x64 não roda em contêiner emulado no Apple Silicon). Confirma: o daemon sobe só com a AppImage extraída e as bibliotecas; o repasse de socket funciona do macOS; as sessões sobrevivem à queda do SSH e a tela volta no `attach`; tamanho do retrato e atraso de digitação pelo túnel; o daemon iniciado por SSH enxerga `claude` e `gh` no PATH; o daemon continua vivo depois que a última sessão SSH do usuário fecha. Se o Electron em modo Node não subir sem tela, o plano B é rodar o daemon com Node do sistema e o `node-pty` da própria AppImage; decide-se aqui.
1. **Fila do socket, tempo limite e erro na tela.** Lançável sozinha.
2. **Conexão**: `remotos.json`, SSH mestre, preparação, regra de versão, `GT_HOME` por dev e hook único, processo principal com vários daemons, janela remota, seletor de pasta da máquina (sem ele não dá para cadastrar projeto), reconexão, scripts de preparação. Já entrega tudo que mora no daemon.
3. **Modo compartilhado**: `compartilhado.json`, worktree base, donos na sidebar, worktrees dos contratados.
4. **Pontes local ↔ remoto**: mídia, baixar e abrir, colar e arrastar imagem, portas, espelho de preferências.

## Testes

- Unidade (vitest): estados da conexão com um `ssh` falso; leitura da resposta da preparação; regra de versão; fila de saída do daemon (pular e mandar retrato, trocar `state`, derrubar); tempo limite do cliente; cadastro compartilhado (gravações concorrentes, observar); dono da worktree e modelo da sidebar; endereço de mídia com conexão; escolha de porta local.
- Integração manual com o contêiner da fase 0, guardado em `scripts/remoto/rig/`: conectar, abrir sessão, matar o mestre, ver reconectar com a tela intacta; dois "devs" (dois `GT_HOME`) no mesmo usuário sem brigar pelo hook nem pelo `compartilhado.json`.
- Regressão local: a suíte atual e o roteiro de teste com `GT_HOME` do `CLAUDE.md`.

## O que fica para quem implementa

- Nome e forma do contexto por daemon no processo principal, e como o `DaemonLink` recebe a estratégia de conexão.
- Limites exatos da fila (bytes e tempo) e dos tempos limite, medidos na fase 0.
- Formato do `remotos.json` e do `compartilhado.json`.
- Como o script de preparação é enviado e como responde.
- Comandos exatos de leitura por trecho e de envio pelo SSH mestre, com aspas seguras nos caminhos.
- Desenho do seletor de pasta, das faixas de estado e do menu de portas, seguindo os componentes e temas existentes.
- Limpeza de runtimes e de envios antigos.
