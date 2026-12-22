# Ditado do Claude nas sessões por SSH: desenho

Data: 2026-12-21. Estado: aprovado; validado pelo usuário no servidor em 2026-12-22.

## Por quê

O Misael quer falar com o Claude em vez de digitar, também nas sessões das conexões remotas. O ditado do Claude Code (segurar espaço) procura o microfone na máquina onde o Claude roda, e o microfone está no Mac.

## Objetivos

- Segurar espaço numa sessão remota funciona como na local: o Claude ouve, transcreve e escreve no prompt.
- Usa o ditado do próprio Claude (conta, idioma, modos `hold` e `tap`). O app só leva o som.
- Nada a instalar nem configurar no servidor.

## Fora do escopo

- Transcrição feita pelo app.
- App no Linux ou no Windows como origem do microfone. Primeira versão: app no Mac, servidor Linux.
- `/voice call` (conversa falada, que também precisa de alto-falante).
- As falhas do ditado local no Mac: investigação à parte, falta a mensagem de erro.

## Anti-objetivos

- O servidor conseguir gravar o usuário sem ele perceber.
- Quebrar ou travar o terminal por causa do áudio.
- Mudar o som ou os programas do servidor para quem não usa o app.

## O que o teste mostrou (2026-12-21, usuário `misael`, Claude 2.1.354)

- Só pôr outro `arecord` no PATH não basta: o Claude usa antes o módulo nativo, que abriu a placa do servidor e gravou silêncio.
- Com `ALSA_CONFIG_PATH` apontando para um dispositivo padrão inexistente, o nativo falha e o Claude chama o `arecord` do PATH. A frase gravada apareceu inteira no prompt.
- São três chamadas, nesta ordem:
  1. `arecord --version`
  2. `arecord -f S16_LE -r 16000 -c 1 -t raw /dev/null` (sonda)
  3. `arecord -f S16_LE -r 16000 -c 1 -t raw -q -` (gravação: PCM 16 kHz, 16 bits, mono, na saída padrão)
- Não testado: microfone ao vivo, passagem pelo app, usuário `web01`.

## Caminhos considerados

1. **Substituto do `arecord` só nas sessões do app (escolhido pelo usuário).** Não altera o sistema. Depende da ordem em que o Claude escolhe o gravador.
2. **Microfone virtual no servidor (PulseAudio/PipeWire).** Independe do `arecord`, mas exige mexer no som do servidor e separar o áudio de cada usuário e dev.
3. **Ditar numa sessão local e mandar o texto.** Simples, mas não é o ditado na própria sessão.

## Como funciona

```
espaço → Claude (servidor) → arecord do app → daemon remoto
                                                  │ mic.start
prompt ← transcrição ← Claude ← PCM ← daemon ← janela no Mac (microfone)
```

1. **Ambiente do painel** (`src/daemon/panes.ts`). Só no daemon remoto Linux (o que sobe com `GT_DEV`), cada painel recebe a pasta do substituto no início do `PATH` e o `ALSA_CONFIG_PATH`. O daemon grava os dois arquivos dentro do `GT_HOME` dele.
2. **Substituto.** Script `sh` que responde na hora a `--version` e à sonda. Só na gravação ele roda um cliente pequeno com o runtime do app, que já está no servidor (sem Python nem `nc`). O cliente pede o microfone pelo `GT_SOCKET` com o `GT_PANE_ID` e escreve o PCM na saída. Qualquer outro uso de `arecord` vai para o do sistema, sem o nosso `ALSA_CONFIG_PATH`.
3. **Daemon.** Escolhe a janela que está em foco com aquele painel em foco (`focusedPaneId` e `windowFocused` já existem em cada conexão) e manda `mic.start`. Repassa os pedaços de áudio ao cliente. Uma gravação por vez.
4. **Janela no Mac.** Abre o microfone com `getUserMedia`, converte para PCM 16 kHz mono num AudioWorklet e manda pedaços de cerca de 100 ms pela conexão existente (cerca de 43 KB/s em base64).
5. **Fim.** O Claude encerra o `arecord`; a conexão do cliente fecha, o daemon manda `mic.stop` e a janela solta o microfone.

O protocolo ganha mensagens novas, então `PROTOCOL_VERSION` sobe. O fluxo atual de versão já cuida de reiniciar o daemon remoto.

## Segurança

- O microfone só abre se a janela e o painel estiverem em foco **e** o usuário tiver teclado naquele painel nos últimos 2 segundos. A conferência é feita no Mac, não no servidor.
- No primeiro uso de cada conexão, o app pergunta: "Permitir que as sessões de web01 usem o microfone deste Mac?". A resposta fica salva e pode ser desfeita na janela de conectar.
- Enquanto grava, o painel mostra "● microfone", além do indicador do macOS.
- Fecha sozinho quando o painel ou a janela perde o foco, a conexão cai ou a gravação passa de 10 minutos.
- O áudio não é gravado em disco nem em log. Vai do Mac ao servidor pelo SSH e de lá à transcrição da Anthropic, como no ditado local.
- A janela passa a aceitar pedido de microfone só da própria interface, nunca de páginas HTML abertas nos painéis.

## Quando dá errado

| Situação | O que o usuário vê |
|---|---|
| macOS negou o microfone | aviso no painel com o caminho em Ajustes |
| conexão sem permissão ou painel fora de foco | o substituto sai com erro; aviso curto no painel |
| conexão lenta | áudio atrasado além de 2 s é descartado; o terminal tem prioridade |
| Claude muda a escolha do gravador | o ditado remoto para; as sessões continuam normais |
| conta sem login claude.ai | a mensagem é a do próprio Claude |

## Limitações

- Só vale para sessões abertas depois da atualização.
- Outros programas dessas sessões ficam sem o som do servidor via ALSA.
- O ditado precisa estar ligado em cada usuário (`/voice`); hoje falta no `web01`.

## Como validar

- **Primeiro de tudo:** confirmar que o shell de login do servidor mantém a nossa pasta à frente de `/usr/bin` no `PATH`. Se não mantiver, este desenho precisa de ajuste.
- **Automático:** ambiente do painel (remoto e local, que não muda), respostas do substituto, escolha da janela, regras de segurança, fim por queda, conversão para 16 kHz.
- **Bancada `gt-rig`:** gravação de ponta a ponta com áudio de teste e conexão cortada no meio.
- **Real:** falar numa sessão do `misael` e numa do `web01`, nos modos `hold` e `tap`, e conferir que o ditado local do Mac segue igual.

## Decisões minhas, para conferir

- Regra dos 2 segundos de teclado, limite de 10 minutos e pergunta uma vez por conexão.
- Servidor sem `arecord` instalado também funciona, porque o substituto responde por ele.
- Lançamento como versão menor (funcionalidade nova), só com confirmação à parte.
