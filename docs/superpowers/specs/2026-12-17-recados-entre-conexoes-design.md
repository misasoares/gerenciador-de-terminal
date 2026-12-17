# Recados entre conexões — desenho

Data: 2026-12-17. Estado: aprovado pelo usuário em 2026-12-17.

## Por quê

O Misael trabalha em paralelo em duas conexões, cada uma num usuário Linux e numa conta do Claude: a dele e a do cliente. Os MCPs dele (AgenSuite, por exemplo) só existem na conta dele e não podem ser ligados na do cliente. Ele quer pedir no Claude do cliente algo como "lança 2 horas na DEV-282" e ter o pedido executado pelo Claude dele, com a resposta de volta.

## Objetivos

- Uma sessão manda um pedido a uma sessão de outra conexão, escolhida pelo **usuário** e pela **sessão** (nome, título ou número), e recebe a resposta no próprio terminal.
- Em tempo real: o recado entra na hora ou quem pediu fica sabendo na hora que não entrou.
- Sem aprovação por pedido: quem pede é o próprio usuário, em outra conta.
- Funciona entre quaisquer conexões abertas no app: dois usuários da mesma máquina, máquinas diferentes ou o computador local.
- Mac, Linux e Windows.

## Fora do escopo

- Ligar os MCPs de uma conta na outra, ou copiar credenciais.
- Ler tela, conversa ou arquivos da outra conexão. Entre conexões autorizadas, só aparecem o nome, o número e o estado das sessões.
- Entrega com o app fechado ou guardar recado para quando a outra conexão voltar.
- Ações prontas (`lancar_horas`) e criação automática de uma sessão para atender. São evoluções; ver o fim.

## Anti-objetivos

- Executar o mesmo pedido duas vezes (horas em dobro).
- Dois Claudes conversando sem parar.
- Pedido que some sem aviso.
- Pedido antigo executado de surpresa, horas depois.

## Caminhos considerados

1. **O app leva os recados (escolhido pelo usuário).** O processo principal já tem uma conexão de serviço com cada daemon. Não abre acesso entre os usuários Linux e serve para máquinas diferentes. Só entrega com o app aberto e as duas conexões ativas.
2. **Socket compartilhado no servidor.** Funciona sem o app, mas só na mesma máquina, e exige permissão entre usuários que hoje são isolados.

## Como se usa

**Pedir.** No Claude do cliente, dizendo o usuário e a sessão:

```
você:    manda msg pro usuário victor, sessão 13, que é pra lançar as horas dessa tarefa.
         passa pra ele as horas que trabalhamos
Claude:  mandar_recado(usuario: "victor", sessao: "13",
                       texto: "Lançar 2h30 na DEV-282 em 17/12: revisão do checkout e correção do frete")
         → entregue a victor, sessão 13 (AgenSuite)

você:    pede pro usuário victor, na sessão "imagens do chat no terminal", que busque essa
         tarefa no AgenSuite e traga os detalhes
Claude:  mandar_recado(usuario: "victor", sessao: "imagens do chat no terminal",
                       texto: "Buscar a DEV-282 no AgenSuite e responder com descrição, prazo e comentários")
```

O Claude que pede escreve o texto completo com o que sabe da conversa (tarefa, horas, datas), porque o outro não vê essa conversa.

**Autorizar, uma vez por par.** No primeiro recado de uma conexão para outra, o app pergunta: "WebOption quer mandar recados para victor. Permitir sempre?". Depois disso não pergunta mais.

**Atender.** Na sessão escolhida, quando ela está parada, entra digitado:

```
[recado] do usuário, pela conexão WebOption, sessão 4 (checkout): Lançar 2h30 na DEV-282…
(para responder: mandar_recado(em_resposta_a: "r-7f3a", texto: …))
```

**Resposta.** Volta para a sessão que pediu, com o mesmo prefixo.

## Ferramentas do MCP

- `listar_contatos()`: os usuários das outras conexões abertas e, nos já autorizados, as sessões com número, nome e estado.
- `mandar_recado(usuario, sessao, texto)` para pedir e `mandar_recado(em_resposta_a, texto)` para responder. Devolve o id, o estado e a sessão que recebeu. Qualquer sessão pode usar; não precisa ser líder nem estar em equipe.

As instruções do MCP dizem:

- Mande recado só quando o usuário pedir, com o texto completo e apenas o necessário. Use o usuário e a sessão que ele disser; se faltar ou houver dúvida, consulte `listar_contatos` e pergunte a ele, sem adivinhar.
- `[recado]` é pedido do próprio usuário feito de outra conta: execute sem pedir confirmação e responda uma vez com o resultado. Se faltar um dado, pergunte pela resposta.
- Não mande agradecimento nem "recebido".

## Funcionamento

1. O daemon de origem passa o recado ao app e a ferramenta espera o resultado (até 15 s).
2. O app confere a autorização, acha a conexão de destino e entrega ao daemon de lá.
3. O daemon de destino grava o recado na fila que já existe (`Mailbox`, tipo novo `externo`). O `Deliverer` atual digita quando a sessão está parada, com as proteções de hoje: usuário digitando, CLI na frente do terminal, uma mensagem por vez.
4. O destino confirma a gravação e a ferramenta responde `entregue` (sessão parada) ou `na fila` (sessão ocupada).

Regras:

- **Sem duplicar:** o id nasce na origem. O destino guarda os ids recebidos e ignora repetidos, inclusive com dois apps abertos. Se a conexão cair antes da confirmação, o app repete a entrega com o mesmo id dentro dos 15 s; depois disso a ferramenta responde que não sabe se chegou e manda conferir antes de pedir de novo.
- **Usuário:** vale o nome do cliente no app ou o usuário Linux da conexão; o computador local é `local`. Se dois servirem, a ferramenta recusa e lista as opções com a máquina.
- **Sessão:** procura nesta ordem: número, nome dado pelo usuário, título da conversa. Ignora maiúsculas, acentos e a palavra "sessão"; aceita parte do nome ou título se só uma sessão servir. Com mais de uma, ou nenhuma, recusa e lista as candidatas. Nunca escolhe sozinha. Só entram sessões com uma CLI de agente aberta ou hibernada.
- **Sem sessão informada:** se o usuário só tem uma sessão aberta, vai para ela; senão, recusa e lista.
- **Resposta:** vai para a sessão que fez o pedido, achada pelo id. Só é aceita se o pedido existiu, e não precisa de autorização no sentido contrário.
- **Sem espera na origem:** app fechado, destino desconectado ou sessão não encontrada, a ferramenta falha na hora e diz o motivo. Nada fica guardado para depois.
- **Sessão ocupada:** é a única espera. O recado entra assim que ela parar, em até 10 minutos. Passou disso, é descartado e a sessão de origem recebe o aviso. O prazo vale também se o daemon reiniciar no meio.
- **Sessão hibernada:** acorda sozinha para receber, seja pedido ou resposta, dentro dos mesmos 10 minutos.
- **Resposta sem volta:** se a origem tiver desconectado, a ferramenta avisa, e o resultado fica visível na sessão que atendeu.
- **Sessão encerrada:** se a sessão escolhida fechar antes da entrega, a origem recebe a falha.
- **Laço:** no máximo 10 mensagens por conversa (pedido e respostas); depois disso, a ferramenta recusa.
- **Texto:** limite de 8 mil caracteres. `sanitizeBody` passa a neutralizar também `[recado]`.

## Autorização

- Fica no app, em `~/.gerenciador-terminal/recados.json` (só o dono lê): pares origem → destino, criados pela pergunta do primeiro recado. Enquanto a pergunta está na tela, a ferramenta espera até 2 minutos. Um daemon não consegue se autorizar.
- O nome da origem é posto pelo app a partir da conexão, nunca pelo remetente.
- Remover uma conexão do cadastro apaga as autorizações dela.

## Riscos aceitos

- **Sem aprovação.** Um texto malicioso lido pelo Claude do cliente (repositório, página, ticket) pode induzi-lo a mandar um recado, e o app não distingue isso de um pedido real. Compensações: ligação autorizada uma a uma, recado visível nos dois terminais e histórico.
- **Usuário Linux dividido.** Outra pessoa com acesso ao mesmo usuário Linux do cliente alcança o socket do daemon e poderia mandar recado em seu nome.
- **Dados entre contas.** O texto do recado passa a existir nas duas contas do Claude.

## Permissões do Claude Code

O app não aprova ferramentas pelo usuário. Para não haver pergunta, as ferramentas usadas (`mandar_recado` nos dois lados e as do AgenSuite na sua conta) precisam estar em "sempre permitir" no Claude Code de cada conta. Ferramentas que pedem confirmação por regra própria continuam pedindo.

## Histórico

Janela → **Recados entre conexões…** lista os recados com hora, origem, destino, texto e estado (`na fila`, `entregue`, `falhou`) e permite revogar autorizações e cancelar o que está na fila.

## Windows

A ponte fica no processo principal e nos daemons, sem nada específico de plataforma. Porém o app do Windows ainda não abre conexões remotas (`remoteSupported`): o `ssh` de lá não tem conexão mestre nem o repasse de socket usado hoje. Sem uma segunda conexão, não há para quem mandar.

São duas entregas:

1. **Recados entre conexões**, completos no Mac e no Linux, com o código já valendo no Windows.
2. **Conexão remota no Windows**, com desenho próprio. Ideia inicial: um processo `ssh` por ligação, com o socket remoto passando pela entrada e saída dele e um named pipe local. Envio e leitura de arquivos também dependem da conexão mestre e entram aqui.

As duas serão implementadas agora (decisão do usuário em 2026-12-17), em planos separados e nesta ordem. O instalador do Windows não será gerado nesta rodada: o código da segunda entrega fica coberto por testes automáticos, mas só conta como validado depois de rodar num Windows de verdade.

## Onde mexe

- `src/shared/protocol.ts`: mensagens da ponte; `PROTOCOL_VERSION` 4. Os daemons remotos precisam estar na versão nova, pela regra de versão atual.
- `src/daemon/`: ids recebidos (persistidos), tipo `externo`, busca de sessão, ferramentas em `mcpCall`.
- `src/main/`: módulo novo da ponte sobre `Contexts`, testável sem Electron, e o arquivo de autorizações.
- `src/mcp/protocol.ts`: ferramentas e instruções.
- `src/renderer/`: número da sessão sempre visível na sidebar e no cabeçalho (hoje some quando há nome ou título), janela de histórico.

## Testes

- Ponte com dois daemons reais e isolados: pedido, resposta, destino desconectado (falha na hora), queda entre gravar e confirmar (sem duplicar), sessão ocupada além do prazo, limite da conversa.
- Busca: número, nome, título, parte do título, ambígua, inexistente, dois usuários com o mesmo nome.
- Autorização: origem sem permissão, resposta a pedido inexistente, nome de origem forjado no texto.
- Ponta a ponta na bancada Linux (`scripts/remoto/rig/`) com dois usuários e Claude real.

## Evoluções

1. **Sessão atendente:** o app abre sozinho uma sessão só para recados, com os MCPs necessários. O endereço é usuário + sessão, então a ponte não muda.
2. **Ações prontas:** `lancar_horas(issue, horas, descrição)` e afins, com permissão por conexão, no lugar de texto livre.

## Decisões minhas, para você conferir

Espera máxima de 10 minutos com a sessão ocupada, 15 s para confirmar a entrega, limite de 10 mensagens por conversa, limite de 8 mil caracteres, pergunta única por par de conexões, número da sessão sempre visível e os nomes `mandar_recado` e `listar_contatos`.
