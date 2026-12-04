# Máquina remota

O app pode abrir sessões que rodam numa máquina Linux da empresa em vez do seu Mac. As janelas, a sidebar, as
notificações e os atalhos são os mesmos; os terminais, o Claude, o git e os arquivos ficam na máquina. Se a conexão
cair (rede, almoço, Mac dormindo), as sessões continuam lá e a janela volta para elas sozinha, sem `--resume`.

## Como fica organizado

- **Um usuário Linux por cliente.** Cada cliente tem os logins dele (Claude, GitHub, AWS, MCPs) dentro do próprio
  usuário. Os devs entram nesse usuário pela chave SSH de cada um.
- **Um daemon por dev dentro do cliente.** O app sobe `~/.gerenciador-terminal/devs/<apelido>` na primeira conexão
  de cada dev; dois devs no mesmo cliente não veem as sessões um do outro.
- **O app baixa a si mesmo.** Na primeira conexão de uma versão, a máquina baixa a AppImage da release no GitHub,
  confere o SHA-256 e extrai em `~/.gerenciador-terminal/runtime/<versão>`. Sem sudo.

## Requisitos da máquina

- Linux x86_64 (as releases só existem para x86_64), com Debian ou Ubuntu para os scripts abaixo.
- OpenSSH 6.7 ou mais novo, com `AllowStreamLocalForwarding` diferente de `no` (o padrão serve).
- Acesso ao `github.com` (para baixar o app e para o git dos clientes).
- Espaço: ~400 MB por versão do app em cada usuário, mais os repositórios.

## Preparar a máquina (uma vez, com sudo)

```
sudo sh scripts/remoto/preparar-maquina.sh
```

Instala as bibliotecas do app, `git`, `netcat-openbsd`, `procps` e `curl`, confere o sshd e imprime um resumo.

## Um usuário por cliente (com sudo)

```
sudo sh scripts/remoto/novo-cliente.sh cliente-a chaves-dos-devs.pub
```

Cria o usuário com `/bin/bash`, pasta pessoal fechada (700), `~/repos` e `~/devs`, grava as chaves em
`~/.ssh/authorized_keys` e liga o *linger* (as sessões seguem sem ninguém logado). Rodar de novo só troca as chaves.

Depois entre como o usuário e faça os logins do cliente uma vez: `claude` → `/login`, `gh auth login`, MCPs,
`aws configure`, `wrangler login`. Clone os repositórios em `~/repos`.

## No app

**Janela → Conectar a uma máquina remota…**

- **Máquina:** nome e endereço (IP, domínio ou um `Host` do seu `~/.ssh/config`), porta se não for 22.
- **Cliente:** nome e usuário Linux. O app usa sempre esse usuário, mesmo que o `Host` diga outro `User`.
- **Você:** seu apelido (minúsculas, números e hífen). Vira a pasta do seu daemon e o prefixo das suas branches.
  Não muda depois.

A chave SSH é a do seu Mac (o mesmo `ssh` do terminal). O app nunca pede senha: chave com senha precisa estar
carregada no agente (`ssh-add --apple-use-keychain ~/.ssh/id_ed25519`). Se a máquina recusar, a janela diz qual usuário
recusou. Na primeira conexão o app aceita a identidade da máquina; se ela mudar depois, ele recusa e avisa.

As janelas remotas têm a marca **remoto · Cliente · Máquina** na sidebar. "Adicionar projeto" abre um seletor das
pastas da máquina. Fechar a última janela de uma conexão desconecta; as sessões seguem rodando lá e voltam na
próxima conexão. Conexões abertas quando você sai do app reabrem sozinhas no próximo início.

### Versão do app

O daemon da máquina roda a mesma versão do seu app. Depois de atualizar o Mac:

- sem sessões abertas lá, o app reinicia o daemon sozinho na versão nova;
- com sessões paradas, pergunta antes ("as sessões fecham e voltam em Retomar");
- com alguma sessão trabalhando, não interrompe: mostra uma faixa e pergunta quando todas pararem.

## Portas por dev

Para servidores de desenvolvimento não brigarem no mesmo cliente, cada dev usa a sua faixa:

| dev    | portas    |
|--------|-----------|
| misael | 3100–3199 |
| dani   | 3200–3299 |
| victor | 3300–3399 |

## Limites do git com vários devs no mesmo repositório

- A mesma branch não abre em duas worktrees ao mesmo tempo: cada dev trabalha na própria branch.
- `git stash` é do repositório inteiro, não da worktree: o stash de um aparece para o outro.

## Reinício da máquina

Num reboot os daemons e as sessões param. Na próxima conexão o app sobe o daemon de novo e as sessões que estavam
abertas aparecem em **Retomar**, como no Mac depois de reiniciar.

## Build sem release (desenvolvimento)

```
npm run pack:linux
sh scripts/remoto/runtime-dev.sh <host ssh> dist/*.AppImage [pasta na máquina]
```

O script extrai o build na máquina e imprime a linha `GT_REMOTE_RUNTIME=…`; abra o app de desenvolvimento com ela
para a máquina usar esse build em vez de baixar a release.
