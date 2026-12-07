# Handoff: máquina remota, segunda 07/12

Estado em 04/12 (sexta) ao fim do dia. Branch `feat/maquina-remota-base`, sem push e sem release.

## Onde paramos

- Fases 0, 1 e 2 feitas. A fase 2 vai de `85cc7ca` a `c6edb17`; a suíte tem 820 testes passando.
  Plano: `2026-12-04-maquina-remota-fase-2-conexao.md`. Resultado: seção "Fase 2 na prática" de
  `docs/superpowers/specs/2026-12-04-maquina-remota-validacao.md`. Guia: `docs/maquina-remota.md`.
- Testada de ponta a ponta na bancada e, no fim do dia, também na máquina real. O Misael conectou como
  `web01` em `192.168.255.26`, cadastrou o projeto `weboption-site` e usou o terminal e o Claude de lá.
- Próximo passo pedido pelo Misael: **cliente azds**, abrindo em `/media/web01/DATA2/server/azds`.

## Retomar o cliente azds

O usuário Linux `user-azds` já existe na máquina (uid 1003). Faltam dois passos, que o Misael roda pelo
terminal com `!`. O comando do passo 2 foi barrado pelo sistema de permissões quando o Claude tentou rodar:

1. Autorizar a chave do Mac no `user-azds` (pede a senha dele uma vez):
   ```
   ssh-copy-id -i ~/.ssh/id_ed25519.pub -o IdentitiesOnly=yes user-azds@192.168.255.26
   ```
2. Liberar a pasta. A DATA2 é do `web01` com permissão 710; o `web01` dá a ACL sem sudo e o `setfacl` já está
   instalado:
   ```
   ssh gt-x64 'setfacl -m u:user-azds:x /media/web01/DATA2 && setfacl -R -m u:user-azds:rwX -m d:u:user-azds:rwX /media/web01/DATA2/server/azds'
   ```
   Para desfazer: `setfacl -x u:user-azds /media/web01/DATA2` e
   `setfacl -R -x u:user-azds -x d:u:user-azds /media/web01/DATA2/server/azds`.
3. Os arquivos são do `web01`, então o git do `user-azds` vai reclamar de "dubious ownership". Rode como `user-azds`:
   `git config --global --add safe.directory /media/web01/DATA2/server/azds`
4. Abrir o app de teste (abaixo), ir em **Janela → Conectar…**, escolher a máquina **web01** e o cliente **azds**.
   Em **+ Adicionar projeto**, navegar até `/media/web01/DATA2/server/azds` e clicar em **Usar esta pasta**.

## App de teste no Mac

A configuração fica em `~/.gtt`. Em `~/.gtt/remotos.json`: apelido `misael`; máquina **bancada** (`gt-rig`, cliente
`gt`); máquina **web01** (`192.168.255.26`) com os clientes `cliente-teste` → `web01` e `azds` → `user-azds`.

```
GT_HOME="$HOME/.gtt" GT_REMOTE_RUNTIME=/media/web01/DATA2/gerenciador-terminal/dev-bbe482a15581 \
  ~/gerenciador-de-terminal/node_modules/.bin/electron ~/gerenciador-de-terminal --user-data-dir="$HOME/.gtt/ud"
```

- Depois de mexer no código: `npx electron-vite build` antes de abrir.
- Se o código do daemon mudar, a máquina precisa de outro build: `npm run pack:linux` e
  `sh scripts/remoto/runtime-dev.sh gt-x64 dist/*.AppImage /media/web01/DATA2/gerenciador-terminal`.
  Troque o `GT_REMOTE_RUNTIME` pela pasta que o script imprimir. O daemon que já está rodando lá continua no
  build velho até ser encerrado.
- Para a bancada: `sh scripts/remoto/rig/subir.sh`, montar o runtime de desenvolvimento como no README da
  bancada e abrir o app com `PATH="$HOME/.gtt/bin:$PATH"` e `GT_REMOTE_RUNTIME=/home/gt/.gerenciador-terminal/runtime/dev`.
  O `~/.gtt/bin/ssh` acrescenta o `-F` da bancada, por isso não serve para a máquina real.
- Ao terminar: `pkill -f node_modules/electron/dist` e conferir que `pgrep` volta vazio.

## Estado do web01 (gt-x64)

- **Disco:** a partição `/`, onde fica o home, tem 183 GB e está a 100% (~1,2 GB livres). A **DATA2**
  (`/media/web01/DATA2`, no fstab) tem 712 GB livres.
- **Build de teste:** está em `/media/web01/DATA2/gerenciador-terminal/dev-bbe482a15581` (310 MB).
- **Daemon de teste:** `~/.gerenciador-terminal/devs/misael`, com o pid em `daemon.lock` (1034115 na sexta).
  Ficou rodando com o terminal do teste.
- **App de desktop do Victor:** intacto, com o daemon no pid 2145124.
- **`gt-hook` canônico:** restaurado ao original (sha `83c51219…`). A cópia está em `~/.gerenciador-terminal/bin/gt-hook.antes-do-teste`.
  **Atenção:** sempre que o daemon de teste subir de novo, ele regrava o script na versão 2. Restaurar no fim:
  `install -m 755 ~/.gerenciador-terminal/bin/gt-hook.antes-do-teste ~/.gerenciador-terminal/bin/gt-hook`.
- **Permissões:** `~/.gerenciador-terminal` ficou com 700 (mesmo dono; não afeta o app de desktop).

## Achados para decidir

1. **Onde fica o app na máquina.** A release baixa para `~/.gerenciador-terminal/runtime`, que fica na partição
   cheia. Precisa de um lugar configurável por máquina (campo "pasta do app" no cadastro, apontando para a DATA2)
   ou de um link simbólico feito no `preparar-maquina.sh`. Hoje só o `GT_REMOTE_RUNTIME` de desenvolvimento
   resolve isso.
2. **`gt-hook` numa máquina com o app de desktop mais velho.** A regra "a versão mais nova ganha" troca o script
   do app de desktop. A única diferença é o campo `pid` a mais, mas não testamos se o daemon do desktop 0.8.2
   aceita esse campo. Confirmar antes de usar a sério, ou atualizar o app de desktop do Victor junto.
3. **Pastas do cliente fora do home.** Repositórios na DATA2 são do `web01`; cada cliente precisa de ACL (como
   acima) ou de virar dono da pasta (`chown`). Decidir o padrão e pôr no `novo-cliente.sh`.
4. **`GT_DEV`** não chega ao ambiente das sessões (o daemon filtra). A fase 3 precisa dele.
5. Uma janela remota que abre com a conexão já caída só mostra o motivo na próxima tentativa (até 15 s).

## Decisões pendentes do Misael

- Destino da branch: merge local, PR ou manter.
- Lançar como 0.9.0 (funcionalidade nova). Esperar os achados 1 e 2.
- Revisão dos planos das fases 3 (`...-fase-3-compartilhado.md`) e 4 (`...-fase-4-pontes.md`).

## Limpeza quando o teste acabar

No web01, como `web01`:
- encerrar o daemon de teste: `kill $(cat ~/.gerenciador-terminal/devs/misael/daemon.lock)`;
- apagar `~/.gerenciador-terminal/devs/misael`, `/media/web01/DATA2/gerenciador-terminal` e o `gt-hook.antes-do-teste`,
  depois de restaurar o `gt-hook`.

No Mac: `rm -rf ~/.gtt`.

Regras que continuam valendo:
- na máquina, nunca encerrar processo por nome, só pelo pid;
- não regravar o `gt-hook` de lá sem restaurar depois;
- mexer na máquina só com autorização do Misael na hora.
