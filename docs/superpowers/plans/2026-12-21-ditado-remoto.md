# Ditado do Claude nas sessões por SSH: plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** segurar espaço numa sessão remota do Claude grava pelo microfone do Mac e transcreve com o ditado do próprio Claude.

**Architecture:** o daemon remoto põe um substituto do `arecord` no `PATH` dos painéis e esconde a placa do servidor com `ALSA_CONFIG_PATH`. O substituto pede o som ao daemon, que pede à janela em foco no Mac; o PCM volta pela conexão que já existe.

**Tech Stack:** Electron 44, TypeScript, React 19, vitest 5, `sh`, Web Audio (AudioWorklet).

**Spec:** `docs/superpowers/specs/2026-12-21-ditado-remoto-design.md`

## Global Constraints

- Só em daemon Linux iniciado com `GT_DEV`; daemon local e Windows não mudam em nada.
- Origem do microfone: só app no Mac.
- Áudio: PCM S16LE, 16000 Hz, mono, pedaços de 100 ms (1600 amostras, 3200 bytes), base64 nas mensagens.
- Uma gravação por vez por daemon.
- O microfone abre só com janela em foco, painel em foco e tecla naquele painel nos últimos 2000 ms, conferidos na janela.
- Fecha ao perder foco, ao cair a conexão ou após 10 minutos.
- Áudio com mais de 2 s de atraso é descartado. Nada de áudio em disco nem em log.
- `PROTOCOL_VERSION` passa de 4 para 5.
- Nenhum pacote novo. Textos e commits em português; commits semânticos (viram as notas da versão).
- Trabalhar na branch `feat/ditado-remoto`. Push e release só com confirmação do usuário.

## Review Focus

1. Soltar o espaço antes de o microfone abrir: o microfone não pode ficar ligado (Tarefa 4).
2. `GT_PANE_ID` herdado de outro painel (Claude em segundo plano): não grava pelo painel errado (Tarefa 1).
3. A janela fecha ou a conexão cai no meio: o `arecord` termina e a próxima gravação funciona (Tarefa 1).
4. Segunda gravação logo depois da primeira: não responde "ocupado" (Tarefa 1).
5. Caminho com espaço ou aspas no `GT_HOME`: o substituto continua válido (Tarefa 2).

## Arquivos

| Arquivo | Papel |
|---|---|
| `src/shared/protocol.ts` | mensagens `mic.*` |
| `src/daemon/mic.ts` | `MicBroker`: quem grava, para qual janela, fim |
| `src/daemon/mic-shim.ts` | texto e gravação do substituto; ambiente do painel |
| `src/mic/client.ts` | cliente que o substituto executa no servidor |
| `src/main/mic-auth.ts` | permissão por conexão |
| `src/main/mic-permission.ts` | regra do pedido de microfone do Chromium |
| `src/renderer/src/mic.ts` | regras, captura e envio na janela |
| `src/renderer/public/mic-worklet.js` | junta 1600 amostras por mensagem |

---

### Tarefa 0: branch e commit dos documentos

- [ ] `git switch -c feat/ditado-remoto`
- [ ] `git add docs/superpowers/specs/2026-12-21-ditado-remoto-design.md docs/superpowers/plans/2026-12-21-ditado-remoto.md && git commit -m "docs: desenho e plano do ditado nas sessões por SSH"`
- [ ] `npm test` e `npm run typecheck`: anote o resultado de partida; falha preexistente é reportada antes de seguir.

---

### Tarefa 1: protocolo e corretor no daemon

**Files:** Create `src/daemon/mic.ts`, `tests/daemon/mic.test.ts`. Modify `src/shared/protocol.ts`, `src/daemon/daemon.ts` (tratador de pedidos).

**Interfaces (Produces):**

```ts
// ClientRequest
| { t: 'mic.open'; paneId: string; pid: number }               // substituto → daemon; resposta { micId: string }
| { t: 'mic.audio'; micId: string; data: string }              // janela → daemon, com resposta (controle de atraso)
| { t: 'mic.end'; micId: string; reason: string | null }       // janela → daemon
// ServerMessage
| { t: 'mic.start'; paneId: string; micId: string }            // daemon → janela
| { t: 'mic.stop'; micId: string }                             // daemon → janela
| { t: 'mic.audio'; data: string }                             // daemon → substituto
| { t: 'mic.end'; reason: string | null }                      // daemon → substituto

// src/daemon/mic.ts
export type MicConn = Pick<Conn, 'role' | 'focusedPaneId' | 'windowFocused' | 'send' | 'onClose'>
export class MicBroker {
  constructor(conns: () => Iterable<MicConn>)
  open(recorder: MicConn, paneId: string): { micId: string }   // lança Error
  audio(from: MicConn, micId: string, data: string): void      // ignora micId velho ou de outra janela
  end(from: MicConn, micId: string, reason: string | null): void
}
```

Mensagens de erro exatas: `microfone: nenhuma janela em foco neste painel` e `microfone: já há uma gravação em andamento`.

- [ ] **Teste** `tests/daemon/mic.test.ts`, com um `fakeConn()` que guarda os `send` e dispara os `onClose`:
  - `manda mic.start só à janela app com windowFocused true e focusedPaneId igual`: três janelas (outro painel, sem foco, certa); só a certa recebe `{ t: 'mic.start', paneId: 'p1', micId }`.
  - `sem janela em foco`: `expect(() => b.open(rec, 'p1')).toThrow('microfone: nenhuma janela em foco neste painel')`; `windowFocused: null` também lança.
  - `repassa o áudio só da janela dona`: áudio de outra conexão ou com `micId` velho não chega ao substituto.
  - `segunda gravação simultânea` lança `microfone: já há uma gravação em andamento`.
  - `substituto fecha`: a janela recebe `mic.stop` com o `micId`, e um novo `open` na mesma hora funciona.
  - `janela fecha`: o substituto recebe `{ t: 'mic.end', reason: 'a janela fechou' }`, e um novo `open` funciona.
  - `end da janela` entrega o `reason`; repetir `end` não faz nada.
- [ ] Rode `npx vitest run tests/daemon/mic.test.ts`: falha por módulo ausente.
- [ ] **Implemente** o protocolo, `PROTOCOL_VERSION = 5` e o `MicBroker`. Cada `onClose` compara o `micId` que registrou com o atual, para um fechamento atrasado não derrubar a gravação seguinte.
- [ ] **Ligue no daemon:** `mic.open` resolve o painel com o mesmo método de `mcp.call` (`daemon.ts:860-869`), passando `req.pid`, e só então chama `open`. `mic.audio` e `mic.end` chamam o corretor e devolvem `null`.
- [ ] **Teste de integração** no mesmo arquivo, com `Daemon.start(opts(home))`, `connectApp` e `connectRaw`: painel criado, `pane.focus` com `windowFocused: true`, `mic.open` pela conexão crua, `mic.audio` com `data: 'AAAA'` chega à crua. Com `snapshotProcs` injetado que põe o `pid` no painel B e `paneId: A` no pedido, o `mic.start` sai com `paneId: B`.
- [ ] Rode o arquivo e `npx vitest run tests/daemon/server.test.ts tests/main/daemon-link.test.ts`: tudo passa.
- [ ] Commit: `chore: protocolo e corretor do microfone no daemon`

---

### Tarefa 2: substituto do `arecord` no servidor

**Files:** Create `src/daemon/mic-shim.ts`, `src/mic/client.ts`, `tests/daemon/mic-shim.test.ts`, `tests/mic/client.test.ts`. Modify `src/daemon/daemon.ts` (`DaemonOptions`, `baseEnv` na linha 308), `src/daemon/main.ts`, `electron.vite.config.ts`, `scripts/build-linux.sh`.

**Interfaces:**
- Consumes: `mic.open`, `mic.audio`, `mic.end` (Tarefa 1); `shq` de `src/daemon/shell-quote.ts`.
- Produces:

```ts
// src/daemon/mic-shim.ts
export interface MicShim { command: string; script: string }
export function shimScript(m: MicShim): string
/** grava <home>/mic/bin/arecord (0755) e <home>/mic/asound.conf; devolve o ambiente com os dois */
export function installMicShim(home: string, m: MicShim, env: Record<string, string>): Record<string, string>
// DaemonOptions: mic?: MicShim   (ausente = nada muda)

// src/mic/client.ts
export function recordTo(out: NodeJS.WritableStream, env: NodeJS.ProcessEnv, pid: number): Promise<number> // código de saída
```

Conteúdo exato de `asound.conf` (validado no teste de 21/12):

```
pcm.!default { type hw card 99 }
ctl.!default { type hw card 99 }
```

Comportamento do script `sh`:

| Chamada | Ação |
|---|---|
| contém `--version` | imprime `arecord: version 1.2.9 (gerenciador-terminal)`, sai 0 |
| termina em `/dev/null` | `exec sleep 5` (o Claude só vê se o gravador fica vivo) |
| termina em `-` e contém `-r 16000` e `-t raw` | `ELECTRON_RUN_AS_NODE=1 exec <command> <script>` |
| qualquer outra | remove a própria pasta do `PATH` e o `ALSA_CONFIG_PATH`; `exec arecord "$@"`; sem outro `arecord`, sai 127 |

- [ ] **Testes do substituto**, executando o arquivo com `/bin/sh`:
  - as três chamadas exatas do desenho, com um `command` falso que imprime `CLIENTE`: a terceira imprime `CLIENTE`; a segunda segue viva após 300 ms.
  - `arecord -l` com um `arecord` falso mais adiante no `PATH`: executa o falso com `-l` e sem `ALSA_CONFIG_PATH`. Sem outro: código 127, sem recursão.
  - `home` com espaço e aspas simples (`it's dir`): as três chamadas funcionam.
  - `installMicShim` põe `<home>/mic/bin` no início do `PATH`, define `ALSA_CONFIG_PATH` e não altera o objeto recebido.
  - daemon sem `mic`: painel com `echo "[$ALSA_CONFIG_PATH]"` mostra `[]`; com `mic`, mostra o caminho.
- [ ] **Testes do cliente**, com um servidor falso (`startServer` com tratador próprio):
  - `mic.open` leva `GT_PANE_ID` e o `pid`; dois `mic.audio` em base64 saem como bytes, na ordem; `mic.end` com `reason: null` resolve 0.
  - `mic.end` com motivo, erro no `mic.open`, conexão fechada ou falta de `GT_PANE_ID`/`GT_SOCKET`: resolve 1 e escreve o motivo no stderr.
- [ ] Rode os dois arquivos: falham por módulo ausente.
- [ ] **Implemente.** O cliente usa `RpcClient.connect`, sem `hello`. `SIGTERM` e `EPIPE` na saída encerram o processo; fechar o socket basta para o daemon mandar `mic.stop`.
- [ ] **Ligue:** `main.ts` passa `mic: { command: process.execPath, script: path.join(__dirname, 'gt-mic.js') }` só com `process.platform === 'linux' && process.env.GT_DEV`. O daemon aplica `installMicShim` ao `baseEnv` dos painéis; falha de disco registra no log e segue sem ditado.
- [ ] **Build:** entrada `'gt-mic': src/mic/client.ts` no `electron.vite.config.ts` e a mesma conferência do `gt-mcp.js` em `build-linux.sh:23`.
- [ ] Rode os testes, `npm run typecheck`, `npm run build` e `ls out/main/gt-mic.js`: tudo passa e o arquivo existe.
- [ ] Commit: `chore: substituto do arecord nas sessões remotas`

---

### Tarefa 3: permissões no processo principal

**Files:** Create `src/main/mic-auth.ts`, `src/main/mic-permission.ts`, `tests/main/mic-auth.test.ts`, `tests/main/mic-permission.test.ts`. Modify `src/main/index.ts`, `src/preload/index.ts`, `src/shared/bridge.ts`.

**Interfaces (Produces):**

```ts
// src/shared/bridge.ts, em GtApi
mic: {
  /** 'asked' = a pergunta acabou de aparecer (o foco mudou): segurar o espaço de novo */
  allow(): Promise<'ok' | 'asked' | 'denied' | 'os-denied' | 'unsupported'>
  get(connId: string): Promise<boolean | null>
  forget(connId: string): Promise<void>
}
// src/main/mic-auth.ts: ~/.gerenciador-terminal/microfone.json, gravação atômica e 0600, no padrão de recados/auth.ts
export class MicAuth { constructor(file: string); get(id: string): boolean | null; set(id: string, ok: boolean): void; forget(id: string): void }
// src/main/mic-permission.ts
export function allowPermission(permission: string, d: { isMainFrame: boolean; mediaTypes?: string[]; mediaType?: string }): boolean
```

- [ ] **Testes:** `MicAuth` persiste entre instâncias, arquivo corrompido vira vazio, `forget` volta a `null`. `allowPermission`: permissão que não é `media` → `true` (como hoje); `media` no quadro principal só com áudio → `true`; em `iframe` → `false`; com vídeo → `false`.
- [ ] Rode: falham por módulo ausente. Implemente os dois módulos.
- [ ] **Ligue no `whenReady`** `setPermissionRequestHandler` e `setPermissionCheckHandler` da sessão padrão com `allowPermission`.
- [ ] **IPC `gt:mic:allow`:** fora do Mac ou em janela local → `unsupported`. Sem resposta salva, abre o diálogo, salva e devolve `asked` ou `denied`. Salvo `false` → `denied`. Salvo `true` → `systemPreferences.askForMediaAccess('microphone')`: `ok` ou `os-denied`. Texto do diálogo: `Permitir que as sessões de <rótulo da conexão> usem o microfone deste Mac?`, detalhe `Só enquanto você dita no painel em foco. Dá para desfazer em Conectar a uma máquina remota.`, botões `Permitir` e `Não permitir`.
- [ ] `gt:remotes:remove` também chama `micAuth.forget(id)`, ao lado de `recadoAuth.forget(id)`.
- [ ] Rode os testes e `npm run typecheck`: passam. Commit: `chore: permissão de microfone por conexão remota`

---

### Tarefa 4: captura na janela

**Files:** Create `src/renderer/src/mic.ts`, `src/renderer/public/mic-worklet.js`, `tests/renderer/mic.test.ts`. Modify `src/renderer/src/main.tsx` (os dois `onEvent`: espaço e flutuante), `terminals.ts` (tratador de teclas), `store.ts`, `components/PaneFrame.tsx`, `styles.css`.

**Interfaces:**
- Consumes: `window.gt.mic.allow()` (Tarefa 3); mensagens `mic.*` (Tarefa 1).
- Produces:

```ts
export const KEY_WINDOW_MS = 2000, MAX_MS = 600_000, MAX_IN_FLIGHT = 20
export function pcm16Base64(s: Float32Array): string           // limita a [-1, 1], little-endian
export interface MicDeps {
  looking(paneId: string): boolean                             // document.hasFocus() e painel em foco
  lastKeyAt(paneId: string): number
  now(): number
  allow(): Promise<'ok' | 'asked' | 'denied' | 'os-denied' | 'unsupported'>
  capture(onChunk: (s: Float32Array) => void): Promise<() => void>   // devolve como parar
  request(r: ClientRequest): Promise<unknown>
  show(v: { paneId: string; recording: boolean; text: string } | null): void
}
export class MicSession { constructor(d: MicDeps); start(paneId: string, micId: string): Promise<void>; stop(micId: string): void; checkFocus(): void; disconnected(): void }
// UiState: mic: { paneId: string; recording: boolean; text: string } | null
```

Textos do painel: gravando `● microfone`; `asked` → `Microfone permitido: segure o espaço de novo`; `denied` → `Microfone não permitido para esta conexão`; `os-denied` → `O macOS bloqueou o microfone: Ajustes › Privacidade e Segurança › Microfone`; falha na captura → `Não consegui abrir o microfone`. Os avisos somem após 5 s.

- [ ] **Testes** com dependências falsas:
  - `pcm16Base64(new Float32Array([0, 1, -1, 2]))` decodifica para `[0, 32767, -32768, 32767]`.
  - sem foco, ou com a última tecla há 2001 ms: `capture` não é chamado e sai `mic.end` com motivo; com 2000 ms, captura.
  - `stop` enquanto `allow()` ou `capture()` ainda não resolveu: ao resolver, a captura é parada e nenhum áudio sai.
  - 20 pedidos `mic.audio` sem resposta: o 21º pedaço é descartado; respondido um, o próximo vai.
  - `checkFocus` sem foco, 10 minutos (relógio falso) e `disconnected`: param a captura uma vez só e limpam o indicador.
  - cada resposta de `allow` diferente de `ok` mostra o texto acima e manda `mic.end`.
- [ ] Rode: falha por módulo ausente. Implemente `mic.ts`.
- [ ] **Captura real:** `getUserMedia({ audio: { channelCount: 1, echoCancellation: false, noiseSuppression: true } })`, `new AudioContext({ sampleRate: 16000 })` (o Chromium já converte a taxa) e `audioWorklet.addModule('./mic-worklet.js')`. O worklet fica em `public/` porque a CSP não aceita `data:`. Parar = `track.stop()` em todas as faixas e `ctx.close()`.
- [ ] **Ligue:** `keydown` no `attachCustomKeyEventHandler` grava a hora por painel (repetição conta; `onData` não serve, porque inclui respostas automáticas do terminal). `main.tsx` trata `mic.start`, `mic.stop` e `disconnected` nos dois tipos de janela; `blur` e troca de painel chamam `checkFocus`. `PaneFrame` mostra `.pane-mic` no canto, com `role="status"`, usando as cores do tema.
- [ ] Rode os testes, `npm run typecheck` e `npm test`: passam.
- [ ] Commit: `feat: ditado do Claude também nas sessões por SSH, com o microfone do Mac`

---

### Tarefa 5: desfazer a permissão e guia

**Files:** Modify `src/renderer/src/components/ConnectWindow.tsx`, `docs/maquina-remota.md`.

- [ ] Abaixo do cliente escolhido, quando `mic.get(id)` não é `null`, mostre `Microfone: permitido` ou `Microfone: não permitido` com o botão `Perguntar de novo`, que chama `mic.forget(id)` e some.
- [ ] No guia, seção "Ditado por voz": ligar com `/voice` em cada usuário, sessões abertas antes da atualização não têm ditado, e os avisos da Tarefa 4.
- [ ] `npm run typecheck` e `npm test` passam. Commit: `feat: rever a permissão de microfone na janela de conectar`

---

### Tarefa 6: validação de ponta a ponta

- [ ] **Bancada:** com `gt-rig` de pé e o runtime de desenvolvimento (README da bancada), acrescente a `tests/main/remote-rig.test.ts` um teste que cria um painel, dá foco, roda `arecord -f S16_LE -r 16000 -c 1 -t raw -q - > /tmp/mic.raw`, responde ao `mic.start` com dez pedaços conhecidos e compara os bytes. Repita derrubando o mestre no meio: o `arecord` termina. Rode com `GT_RIG=1`.
- [ ] **App de teste** com `GT_HOME` separado: microfone ao vivo contra a bancada, indicador aparece e some, bolinha laranja do macOS apaga ao soltar. Encerre só os Electrons iniciados pelo teste.
- [ ] **Regressão local:** no app de teste, um painel local não tem `ALSA_CONFIG_PATH` nem `mic/bin` no `PATH`, e o ditado local funciona.
- [ ] **Servidor real, com o usuário:** exige o runtime novo no servidor; combine antes, porque reinicia o daemon dele. Uma frase no `misael` e outra no `web01`, em `hold` e `tap`.
- [ ] Rode `npm test` inteiro e registre o que passou e o que não foi testado.
- [ ] Revisão final da branch e, depois, a decisão do usuário sobre merge e versão.
