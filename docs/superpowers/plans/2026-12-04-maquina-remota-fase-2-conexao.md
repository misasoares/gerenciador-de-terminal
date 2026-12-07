# Máquina remota, fase 2 (conexão) — plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Abrir no app uma janela ligada ao daemon do dev rodando na máquina Linux de um cliente, com tudo o que mora no daemon funcionando lá, reconexão sozinha e erros com texto e ação.

**Architecture:** O processo principal passa a ter um contexto por daemon (o local e um por conexão aberta), cada um com o próprio `WindowManager` e a própria conexão de serviço. Uma conexão remota (`RemoteConnection`) sobe o SSH mestre do sistema, roda um script de preparação idempotente na máquina (baixa e extrai o runtime da versão do app, sobe o daemon com `GT_HOME` do dev) e repassa o socket Unix do daemon para um socket local; o `DaemonLink` remoto conecta nesse socket e nunca sobe daemon local. A janela remota sabe que é remota (escolhe pasta da máquina, esconde o que só faz sentido no disco local) e mostra o estado da conexão.

**Tech Stack:** Electron 44, TypeScript, electron-vite, vitest, OpenSSH do sistema (`ssh -M/-S/-O`), `sh` POSIX na máquina, React.

**Spec:** `docs/superpowers/specs/2026-12-04-maquina-remota-design.md` (seções "Cadastro", "Conectar", "Versão do daemon remoto", "Reconexão", "Processo principal com vários daemons", "O que muda numa janela remota" nas linhas de escolher pasta, abrir no app padrão, mostrar no Finder e arrastar pasta, "Modo compartilhado" só o hook único, "Preparação da máquina"). Validação: `docs/superpowers/specs/2026-12-04-maquina-remota-validacao.md` (leia a seção "Achados na máquina real").

## Global Constraints

- Nenhuma regressão no uso local: `npm test` e `npm run typecheck` passam ao fim de cada tarefa, e o app sem conexões remotas se comporta como hoje (um contexto `local`, mesmo menu, mesma tela de reabrir).
- SSH só pelo `ssh` do sistema, com as chaves e o agente do dev. Nunca guardar senha nem chave. Opções fixas: `BatchMode=yes`, `StrictHostKeyChecking=accept-new`, `ServerAliveInterval=5`, `ServerAliveCountMax=2`.
- Arquivos locais da conexão em `~/.gerenciador-terminal/r/<id curto>.{sock,ctl}` (pasta 700); socket Unix tem limite de ~104 caracteres no macOS. Cadastro em `~/.gerenciador-terminal/remotos.json` (600).
- Na máquina, por cliente (= usuário Linux): `~/.gerenciador-terminal/runtime/<versão>/` (app extraído), `~/.gerenciador-terminal/devs/<apelido>/` (`GT_HOME` do daemon do dev), `~/devs/<apelido>/` (`GT_DEV_ROOT`). O daemon nasce por shell de login: `bash -lc 'cd …; GT_HOME=… GT_DEV=<apelido> GT_DEV_ROOT=… ELECTRON_RUN_AS_NODE=1 setsid nohup <runtime>/gerenciador-de-terminal <runtime>/resources/app.asar/out/main/daemon.js … &'` (com `;` antes do `&`, nunca `cd … && … &`: prende o SSH).
- Apelido do dev: `^[a-z0-9][a-z0-9-]{0,31}$`.
- Versão remota compatível = mesma versão do app (`package.json`) e mesmo `PROTOCOL_VERSION`. No local continua a regra do `buildId`.
- Variável `GT_REMOTE_RUNTIME=<pasta na máquina>`: usa esse runtime em vez de baixar a release e só avisa (não bloqueia) versão diferente. Uso do mantenedor, para builds sem release.
- O daemon de outra versão com sessões vivas nunca é reiniciado sozinho. Regra escolhida pelo usuário (opção 2): com versão diferente, o app só **pergunta** se pode reiniciar quando nenhuma sessão daquela conexão estiver trabalhando ou pedindo algo (`busySessions` de `src/main/workspaces-model.ts` = 0); enquanto houver alguma, a faixa diz que está esperando e o app confere de novo a cada 30 s. Reiniciar = `daemon.shutdown` + preparar de novo; as sessões voltam por "Retomar".
- Contrato estável entre versões: `hello` e `workspace.list` (`WorkspaceSummary` com `sessions` e o `status` dos painéis em `tabs`/`hidden`) não mudam de forma entre versões do protocolo, para o app novo conseguir ler o daemon antigo e decidir a hora de reiniciar.
- O atualizador do app só mexe no daemon local. "Encerrar tudo" encerra só o daemon local; as conexões remotas apenas desconectam (as sessões lá seguem).
- Testes com app aberto: `GT_HOME` curto (`~/.gtt`), não instalar hooks no Mac, guardar cópia de `~/.claude/settings.json` e conferir no fim, `pkill -f node_modules/electron/dist` + `pgrep` vazio. Na máquina `gt-x64` (`web01@weboption01`) há um app de desktop rodando: nunca encerre processo por nome lá, só por pid gravado; o `gt-hook` canônico de lá não pode ser regravado por versão mais nova sem a guarda da Tarefa 2.1.
- Textos de interface e commits em português, com acentos. `feat:`/`fix:` viram notas de versão; o resto, `refactor:`/`chore:`/`test:`/`docs:`.
- Não dê push, não abra PR e não rode `npm run release` sem o usuário pedir. Pergunte antes de usar subagentes.

## Decisões deste plano

(O desenho deixou para quem implementa; o usuário revisa aqui.)

- **Hook único = o caminho canônico que já existe.** O daemon já usa `~/.gerenciador-terminal/bin/gt-hook` no comando dos hooks, seja qual for o `GT_HOME` (é o `GT_SHARED/bin/gt-hook` do desenho, porque cada cliente é um usuário). O que falta é a guarda: só regravar o script se ele não existir ou for de versão menor (achado da validação).
- **O script de preparação vai dentro do app** (`resources/remote-prepare.sh`, importado como texto) e é enviado por `ssh … sh -s -- <args>` pela entrada padrão. Responde uma linha JSON.
- **Erros de chave recusada e de identidade da máquina não tentam de novo sozinhos** (só no "Tentar de novo"); queda de rede e daemon fora do ar tentam de 1 s até 15 s, sem desistir.
- **Conectar abre uma janela pequena de conexão** (`view=connect`), que mostra os passos e os erros; quando conecta, ela fecha e abrem os espaços que o daemon remoto marca como abertos (ou o `principal`).
- **A tela de reabrir continua só com os espaços locais**; os remotos aparecem agrupados no menu Janela e no Dock.
- O mestre SSH sobe com `-f` e `-E <ctl>.log` (o `-f` deixa a saída do processo presa; o erro é lido do log).

## Review Focus

1. **Notebook dormiu ou a rede caiu com janelas abertas:** o app refaz mestre, preparação e repasse com espera de 1 s até 15 s e nunca sobe um daemon local no lugar. Testes: Tarefa 2.5, "modo remoto nunca chama spawnDaemon" e "espera cresce até 15 s"; Tarefa 2.4, "backoffMs".
2. **Várias conexões pedindo o túnel ao mesmo tempo** (serviço + janelas + flutuantes depois de uma queda): uma sequência SSH só. Teste: Tarefa 2.4, "ensure concorrente faz uma sequência só".
3. **Identidade da máquina mudou ou chave recusada:** erro com texto, sem aceitar sozinho e sem laço de tentativas. Testes: Tarefa 2.3, `classifySshError`; Tarefa 2.4, "erro de chave não agenda nova tentativa".
4. **Socket local velho** (app caiu, mestre morreu): o repasse não falha por arquivo existente. Teste: Tarefa 2.4, "apaga o socket local antes do repasse".
5. **Daemon remoto de outra versão com sessões vivas:** nunca reinicia sozinho; só pergunta quando nenhuma está trabalhando. Testes: Tarefa 2.6, `versionAction`; Tarefa 2.8, "versão diferente com sessão trabalhando espera e pergunta depois".

---

### Tarefa 2.1: versão no `hello` e guarda do `gt-hook` canônico

**Files:**
- Modify: `electron.vite.config.ts` (`__APP_VERSION__` no `define` do `main`, lido do `package.json`)
- Modify: `src/shared/build.ts`, `src/daemon/daemon.ts` (caso `hello`; `init`), `src/daemon/hooks.ts`
- Create: `src/shared/version-rule.ts`
- Test: `tests/shared/version-rule.test.ts`, `tests/daemon/hooks.test.ts`, `tests/daemon/daemon.test.ts`

**Interfaces:**
- Produces:

```ts
// src/shared/build.ts
export const APP_VERSION: string // __APP_VERSION__ no bundle; '0.0.0-dev' fora dele

// src/shared/version-rule.ts
export interface HelloInfo { protocolVersion: number; buildId?: string; appVersion?: string }
export interface MyVersion { protocolVersion: number; buildId: string; appVersion: string }
export type LinkMode = 'local' | 'remote'
export function compatible(hello: HelloInfo, mine: MyVersion, mode: LinkMode): boolean
export function describeVersion(h: HelloInfo): string // "0.9.0 · v3 · <buildId>"

// src/daemon/hooks.ts
export const HOOK_SCRIPT_VERSION = 2 // o script ganha a linha "# gt-hook-versao: 2"
export function hookScriptVersion(content: string): number // sem a linha = 1
export function shouldWriteHookScript(existing: string | null): boolean
```

- `hello` passa a devolver `{ protocolVersion, buildId, appVersion: APP_VERSION }`.
- `init` grava sempre o script do próprio `GT_HOME` e o canônico só quando `shouldWriteHookScript(conteúdo atual ou null)`.

- [ ] **Passo 1: testes que falham.**

```ts
// tests/shared/version-rule.test.ts
it('local compara o buildId', () => {
  expect(compatible({ protocolVersion: 3, buildId: 'a' }, { protocolVersion: 3, buildId: 'a', appVersion: '0.9.0' }, 'local')).toBe(true)
  expect(compatible({ protocolVersion: 3, buildId: 'b' }, { protocolVersion: 3, buildId: 'a', appVersion: '0.9.0' }, 'local')).toBe(false)
})
it('remoto compara versão do app e protocolo, não o buildId', () => {
  const mine = { protocolVersion: 3, buildId: 'mac', appVersion: '0.9.0' }
  expect(compatible({ protocolVersion: 3, buildId: 'linux', appVersion: '0.9.0' }, mine, 'remote')).toBe(true)
  expect(compatible({ protocolVersion: 3, buildId: 'linux', appVersion: '0.8.9' }, mine, 'remote')).toBe(false)
  expect(compatible({ protocolVersion: 2, buildId: 'linux', appVersion: '0.9.0' }, mine, 'remote')).toBe(false)
  expect(compatible({ protocolVersion: 3, buildId: 'linux' }, mine, 'remote')).toBe(false) // daemon antigo sem appVersion
})

// tests/daemon/hooks.test.ts
it('o script traz a versão', () => expect(hookScriptVersion(GT_HOOK_SCRIPT)).toBe(HOOK_SCRIPT_VERSION))
it('script sem a linha de versão é a versão 1', () => expect(hookScriptVersion('#!/bin/sh\necho\n')).toBe(1))
it('grava quando falta ou é mais antigo; não toca no igual ou mais novo', () => {
  expect(shouldWriteHookScript(null)).toBe(true)
  expect(shouldWriteHookScript('#!/bin/sh\n')).toBe(true)
  expect(shouldWriteHookScript(GT_HOOK_SCRIPT)).toBe(false)
  expect(shouldWriteHookScript(GT_HOOK_SCRIPT.replace(`gt-hook-versao: ${HOOK_SCRIPT_VERSION}`, 'gt-hook-versao: 9'))).toBe(false)
})

// tests/daemon/daemon.test.ts (no describe do hello)
it('hello informa a versão do app', async () => {
  // boot(); RpcClient cru; hello → toMatchObject({ protocolVersion: PROTOCOL_VERSION, buildId: 'test', appVersion: APP_VERSION })
})
it('não regrava o gt-hook canônico mais novo', async () => {
  // userHome com ~/.gerenciador-terminal/bin/gt-hook contendo "# gt-hook-versao: 9"; boot(); o arquivo continua igual
})
```

- [ ] **Passo 2: rodar e ver falhar.** `npx vitest run tests/shared/version-rule.test.ts tests/daemon/hooks.test.ts tests/daemon/daemon.test.ts -t "versão|gt-hook|hello"` (rode pelo caminho real do repositório: `sh -c 'cd "/Volumes/SSD MISA/apps-misa/gerenciador-de-terminal" && …'`). Expected: FAIL (módulo e exports inexistentes).
- [ ] **Passo 3: implementar** o `define`, `APP_VERSION`, `compatible`/`describeVersion`, a linha `# gt-hook-versao: 2` no `GT_HOOK_SCRIPT` (logo abaixo do `#!/bin/sh`), `hookScriptVersion`, `shouldWriteHookScript`, o `appVersion` no `hello` e a guarda no `init`. O `DaemonLink` ainda não usa `compatible` (Tarefa 2.5).
- [ ] **Passo 4: suíte inteira e tipos.** `npm test && npm run typecheck` (pelo caminho real). Expected: tudo passa.
- [ ] **Passo 5: commit.** `fix(hooks): um daemon de versão mais antiga não regrava mais o script de hook de uma versão mais nova`

### Tarefa 2.2: cadastro `remotos.json` e caminhos da conexão

**Files:**
- Create: `src/main/remote/config.ts`
- Test: `tests/main/remote-config.test.ts`

**Interfaces:**
- Produces:

```ts
export interface RemoteClient { id: string; name: string; user: string }
export interface RemoteMachine { id: string; name: string; address: string; port?: number; clients: RemoteClient[] }
export interface RemotesFile { version: 1; dev: string | null; machines: RemoteMachine[]; open: string[] /* ids de conexão */ }
export const DEV_NAME_RE: RegExp // /^[a-z0-9][a-z0-9-]{0,31}$/
export function emptyRemotes(): RemotesFile
export function loadRemotes(file: string): RemotesFile // ausente ou corrompido → vazio (corrompido é renomeado para remotos.json.ruim)
export function saveRemotes(file: string, r: RemotesFile): void // grava em .tmp e renomeia; modo 600
export function connId(machineId: string, clientId: string): string // 8 caracteres hex (sha1 de "máquina/cliente")
export function connPaths(home: string, id: string): { dir: string; sock: string; ctl: string; log: string } // <home>/r/<id>.sock|.ctl|.log; cria dir 700
export interface Conn { id: string; machine: RemoteMachine; client: RemoteClient }
export function findConn(r: RemotesFile, id: string): Conn | null
export function connLabel(c: Conn): string // "Cliente A · servidor"
export function sshDest(c: Conn): { dest: string; port?: number } // dest = "<client.user>@<machine.address>"
```

- [ ] **Passo 1: testes que falham:** `'arquivo ausente vira cadastro vazio'`; `'corrompido vira vazio e o original é guardado como remotos.json.ruim'`; `'grava e lê de volta, com modo 600'` (`fs.statSync(f).mode & 0o777` = `0o600`); `'connId é estável e tem 8 caracteres hex'` (mesma entrada → mesmo id; `/^[0-9a-f]{8}$/`); `'caminhos cabem no limite do socket'` (`connPaths(path.join(os.homedir(), '.gerenciador-terminal'), 'abcd1234').sock.length < 104`); `'o usuário do cliente vale mesmo com Host do ssh_config'` (`sshDest` com `address: 'gt-x64'`, `user: 'web01'` → `'web01@gt-x64'`); `'apelido'` (`DEV_NAME_RE` aceita `misael`, `dev-2`; recusa `Misael`, `-x`, `a b`, 33 caracteres).
- [ ] **Passo 2: rodar e ver falhar.** `npx vitest run tests/main/remote-config.test.ts`. Expected: FAIL (módulo inexistente).
- [ ] **Passo 3: implementar** `src/main/remote/config.ts` (só `node:fs`, `node:path`, `node:crypto`).
- [ ] **Passo 4: rodar e ver passar.** Mesmo comando. Expected: PASS.
- [ ] **Passo 5: commit.** `refactor(remoto): cadastro de máquinas e clientes em remotos.json`

### Tarefa 2.3: SSH do sistema

**Files:**
- Create: `src/main/remote/ssh.ts`
- Test: `tests/main/remote-ssh.test.ts`

**Interfaces:**
- Consumes: `sshDest` (Tarefa 2.2).
- Produces:

```ts
export const SSH_OPTS: string[] // -o BatchMode=yes -o StrictHostKeyChecking=accept-new -o ServerAliveInterval=5
                                // -o ServerAliveCountMax=2 -o ConnectTimeout=10 -o StreamLocalBindUnlink=yes
export interface SshTarget { dest: string; port?: number }
export function masterArgs(t: SshTarget, ctl: string, log: string): string[] // -M -S ctl -N -f -E log + SSH_OPTS (+ -p) + dest
export function controlArgs(t: SshTarget, ctl: string, op: 'check' | 'exit'): string[]
export function forwardArgs(t: SshTarget, ctl: string, local: string, remote: string, op: 'forward' | 'cancel'): string[]
export function runArgs(t: SshTarget, ctl: string, command: string): string[] // -S ctl + SSH_OPTS + dest + command
export type SshErrorKind = 'auth' | 'unreachable' | 'hostkey-changed' | 'other'
export function classifySshError(stderr: string): SshErrorKind
export interface SshResult { code: number | null; stdout: string; stderr: string }
export interface SshRunner { exec(args: string[], o?: { stdin?: string; timeoutMs?: number }): Promise<SshResult> }
export const systemSsh: SshRunner // spawn('ssh', args); resolve no evento 'exit' (o -f deixa filho com a saída aberta)
```

- `classifySshError`: `Permission denied` → `auth`; `Could not resolve hostname`, `Connection refused`, `Connection timed out`, `Operation timed out`, `No route to host`, `Network is unreachable` → `unreachable`; `REMOTE HOST IDENTIFICATION HAS CHANGED`, `Host key verification failed` → `hostkey-changed`; o resto → `other`.

- [ ] **Passo 1: testes que falham:** `'mestre leva as opções fixas, o log e a porta'` (contém `'-M'`, `'-N'`, `'-f'`, `'-E'`, log, `'BatchMode=yes'`, `'StrictHostKeyChecking=accept-new'`, `'StreamLocalBindUnlink=yes'`; com `port: 2222` contém `'-p','2222'`; termina com o dest); `'repasse usa -O forward e -L local:remoto'` (`['-S', ctl, '-O', 'forward', '-L', `${local}:${remote}`, …dest]`); `'classifica os erros do ssh'` (uma linha por tipo, com as mensagens reais do OpenSSH, incluindo `web01@192.168.255.26: Permission denied (publickey,password).` e `Host key verification failed.`); `'systemSsh resolve mesmo com filho segurando a saída'` (com `PATH` apontando para um `ssh` falso em pasta temporária: `#!/bin/sh\n(sleep 5 &)\necho ok`; resolve em menos de 2 s com `stdout` `ok\n`).
- [ ] **Passo 2: rodar e ver falhar.** `npx vitest run tests/main/remote-ssh.test.ts`. Expected: FAIL.
- [ ] **Passo 3: implementar** `src/main/remote/ssh.ts`. `systemSsh.exec` usa `spawn('ssh', args, { stdio: ['pipe','pipe','pipe'] })`, escreve `stdin` e fecha, junta a saída até o `exit` e aplica `timeoutMs` (padrão 30 s) com `kill`.
- [ ] **Passo 4: rodar e ver passar.** Expected: PASS.
- [ ] **Passo 5: commit.** `refactor(remoto): comandos e erros do ssh do sistema`

### Tarefa 2.4: script de preparação e `RemoteConnection`

**Files:**
- Create: `resources/remote-prepare.sh`, `src/main/remote/prepare.ts`, `src/main/remote/connection.ts`
- Test: `tests/main/remote-prepare.test.ts`, `tests/main/remote-connection.test.ts`

**Interfaces:**
- Consumes: `Conn`, `connPaths`, `sshDest` (2.2); `SshRunner`, `masterArgs`, `controlArgs`, `forwardArgs`, `runArgs`, `classifySshError` (2.3).
- Produces:

```ts
// src/main/remote/prepare.ts
export type PrepareFailure = 'arch' | 'disk' | 'download' | 'checksum' | 'extract' | 'libs' | 'socket-timeout' | 'other'
export type PrepareReply =
  | { ok: true; socket: string; started: boolean; version: string; pid: number | null }
  | { ok: false; reason: PrepareFailure; detail: string }
export interface PrepareArgs { version: string; dev: string; runtime: string | null /* GT_REMOTE_RUNTIME */ }
export const PREPARE_SCRIPT: string // conteúdo de resources/remote-prepare.sh (import '?raw')
export function prepareCommand(a: PrepareArgs): string // "sh -s -- '<versão>' '<apelido>' '<runtime ou vazio>'" com aspas simples seguras
export function parsePrepareReply(stdout: string): PrepareReply // última linha que começa com '{'; inválida → { ok: false, reason: 'other', detail: <fim da saída> }

// src/main/remote/connection.ts
export type ConnState =
  | { s: 'idle' } | { s: 'connecting' } | { s: 'preparing' } | { s: 'forwarding' }
  | { s: 'connected'; socket: string }
  | { s: 'error'; kind: SshErrorKind | PrepareFailure; detail: string; retryInMs: number | null }
export function backoffMs(attempt: number): number // 1000, 2000, 4000, 8000, 15000, 15000…
export interface RemoteConnectionOptions {
  conn: Conn; dev: string; version: string; runtime: string | null
  paths: { sock: string; ctl: string; log: string }
  ssh: SshRunner
}
export class RemoteConnection {
  constructor(o: RemoteConnectionOptions)
  readonly id: string
  state: ConnState
  onState(cb: (s: ConnState) => void): () => void
  /** garante mestre + daemon + repasse e devolve o socket local; chamadas simultâneas dividem a mesma sequência */
  ensure(): Promise<string>
  /** -O check; false se o mestre morreu */
  alive(): Promise<boolean>
  /** -O exit e apaga o socket local */
  disconnect(): Promise<void>
}
```

Script (`resources/remote-prepare.sh`, `sh` POSIX, sem sudo), argumentos `versão apelido runtime`:
1. Recusa apelido fora de `DEV_NAME_RE` (`other`). `G=$HOME/.gerenciador-terminal`, `H=$G/devs/<apelido>`, socket `$H/daemon.sock`.
2. Se o socket responde a `{"id":1,"req":{"t":"hello","role":"hook","version":0}}` por `nc -U -w 2`: responde `ok` com `started:false` e o `appVersion` lido da resposta.
3. Runtime: `runtime` informado ou `$G/runtime/<versão>`. Se não existe: exige `x86_64` (`arch`), ≥ 1 GiB livre em `$G` (`df -Pk`, `disk`), baixa `gerenciador-de-terminal-<versão>-x86_64.AppImage` e `SHA256SUMS` da release `v<versão>` (`download`), `sha256sum -c --ignore-missing` (`checksum`), `--appimage-extract` numa pasta temporária em `$G/runtime/` e renomeia (`extract`), apaga a AppImage.
4. `ldd` do executável; com "not found", `libs` com a lista.
5. Apaga `$G/runtime/*` que não seja o atual e que nenhum processo use (`pgrep -f "<pasta>/"` vazio).
6. Sobe o daemon pela linha das Global Constraints, gravando `$!` em `$H/daemon.pid`; espera o socket até 20 s (`socket-timeout` com o fim do `daemon.log`).
7. Uma linha JSON por resposta, sempre a última da saída.

- [ ] **Passo 1: testes que falham.**

```ts
// tests/main/remote-prepare.test.ts — roda o script de verdade com sh, HOME temporário curto (fs.mkdtempSync('/tmp/gtp-'))
// e um runtime falso: <rt>/gerenciador-de-terminal = '#!/bin/sh\nexec node "$@"'
// e <rt>/resources/app.asar/out/main/daemon.js = servidor Unix em $GT_HOME/daemon.sock que responde hello
// com { protocolVersion: 3, buildId: 'falso', appVersion: '9.9.9' } e grava process.env em $GT_HOME/env.json
it('sobe o daemon pelo runtime indicado e devolve o socket', ...)
  // parsePrepareReply(stdout) toEqual({ ok: true, socket: `${home}/.gerenciador-terminal/devs/misael/daemon.sock`, started: true, version: '9.9.9', pid: expect.any(Number) })
  // env.json: GT_DEV === 'misael', GT_HOME termina em '/devs/misael', GT_DEV_ROOT === `${home}/devs/misael`
it('na segunda vez não sobe outro', ...) // started: false, mesmo socket
it('recusa apelido inválido', ...) // { ok: false, reason: 'other' }
it('sem runtime e fora do x86_64 recusa pela arquitetura', ...) // em máquina não x64 (pule com it.skipIf(process.arch === 'x64')): reason 'arch'
it('resposta sem JSON vira falha com o fim da saída', () => {
  expect(parsePrepareReply('lixo\n')).toEqual({ ok: false, reason: 'other', detail: 'lixo' })
})
it('aspas seguras', () => expect(prepareCommand({ version: '0.9.0', dev: 'mi', runtime: "/x/a'b" })).toBe("sh -s -- '0.9.0' 'mi' '/x/a'\\''b'"))

// tests/main/remote-connection.test.ts — SshRunner falso que registra os args e responde por regra
it('sequência na ordem: mestre, preparação, repasse', ...)
  // ensure() resolve paths.sock; ordem das chamadas: masterArgs, runArgs(prepareCommand…) com stdin PREPARE_SCRIPT,
  // forwardArgs(…, 'forward') com o socket remoto da resposta; estados: connecting → preparing → forwarding → connected
it('apaga o socket local antes do repasse', ...) // arquivo pré-existente em paths.sock some antes da chamada do forward
it('ensure concorrente faz uma sequência só', ...) // Promise.all([ensure(), ensure(), ensure()]) → 1 chamada de mestre
it('mestre vivo e socket presente: não refaz nada', ...) // check ok + arquivo existe → nenhuma chamada além do check
it('erro de chave não agenda nova tentativa', ...) // mestre sai 255 com 'Permission denied (publickey)' no log
  // → rejeita; state = { s: 'error', kind: 'auth', retryInMs: null }
it('queda de rede agenda nova tentativa', ...) // 'Connection refused' → kind 'unreachable', retryInMs: 1000
it('preparação com bibliotecas faltando vira erro com a lista', ...) // reply libs → { kind: 'libs', detail: 'libgtk-3.so.0' }
it('backoffMs', () => expect([0, 1, 2, 3, 4, 9].map(backoffMs)).toEqual([1000, 2000, 4000, 8000, 15000, 15000]))
```

- [ ] **Passo 2: rodar e ver falhar.** `npx vitest run tests/main/remote-prepare.test.ts tests/main/remote-connection.test.ts`. Expected: FAIL.
- [ ] **Passo 3: implementar** o script, `prepare.ts` (o `?raw` funciona no vitest e no electron-vite) e `connection.ts`. O erro do mestre vem do `paths.log` (o `-E`). `retryInMs` é `null` para `auth`, `hostkey-changed`, `arch`, `libs`, `disk`, `checksum`; nos outros, `backoffMs` da tentativa (a contagem zera ao conectar). A `RemoteConnection` só calcula o `retryInMs`; quem espera e tenta de novo é o `DaemonLink` (Tarefa 2.5).
- [ ] **Passo 4: rodar e ver passar**, e `sh -n resources/remote-prepare.sh`. Expected: PASS e sintaxe ok.
- [ ] **Passo 5: no contêiner da bancada.** Monte um runtime de desenvolvimento lá (mesmo formato do extraído da AppImage): `ssh -F ~/.cache/gt-rig/ssh_config gt-rig 'R=~/.gerenciador-terminal/runtime/dev; mkdir -p $R/resources && ln -sfn /work/node_modules/electron/dist/electron $R/gerenciador-de-terminal && ln -sfn /work $R/resources/app.asar'`. Com um script avulso `scripts/remoto/rig/conectar.mjs` (importa o `connection.ts` compilado pelo `electron-vite build` ou roda via `npx tsx`), conecte ao `gt-rig` com `systemSsh`, `runtime: '/home/gt/.gerenciador-terminal/runtime/dev'`, apelido `teste`, e rode `node scripts/remoto/rig/sonda.cjs --sock <socket local> hello`. Expected: `{"ok":true,…}`. Registre os dois comandos no `README.md` da bancada.
- [ ] **Passo 6: commit.** `refactor(remoto): conexão por ssh mestre, preparação da máquina e repasse do socket`

### Tarefa 2.5: `DaemonLink` com estratégia de conexão

**Files:**
- Modify: `src/main/daemon-link.ts`
- Test: `tests/main/daemon-link.test.ts`

**Interfaces:**
- Consumes: `compatible`, `describeVersion`, `APP_VERSION` (2.1); `backoffMs` (2.4).
- Produces: opções novas do `DaemonLink`:

```ts
/** como obter um cliente conectado; ausente = local (ensureDaemon + spawnDetached, como hoje) */
connect?: () => Promise<RpcClient>
/** regra de versão do hello; padrão 'local' */
mode?: LinkMode
/** espera antes da tentativa n do laço de reconexão; padrão () => 1000 (local, como hoje) */
retryDelay?: (attempt: number) => number
```

- O `version-mismatch` passa a usar `compatible(hello, { protocolVersion: PROTOCOL_VERSION, buildId: BUILD_ID, appVersion: APP_VERSION }, mode)` e `describeVersion` nos textos.

- [ ] **Passo 1: testes que falham:** `'modo remoto nunca chama spawnDaemon'` (servidor sobe só depois de 2 tentativas; `connect` próprio; `spawnDaemon` espião não é chamado; conecta na terceira); `'modo remoto: buildId diferente com mesma versão não avisa'`; `'modo remoto: versão do app diferente avisa version-mismatch'`; `'espera cresce até 15 s'` (`vi.useFakeTimers()`, `retryDelay: backoffMs`, `connect` que falha sempre: intervalos 1000, 2000, 4000, 8000, 15000, 15000).
- [ ] **Passo 2: rodar e ver falhar.** `npx vitest run tests/main/daemon-link.test.ts`. Expected: FAIL nos novos.
- [ ] **Passo 3: implementar.** `connectOnce` usa `this.o.connect ?? (() => ensureDaemon(…))`; o laço usa `retryDelay(attempt)` e zera `attempt` ao conectar.
- [ ] **Passo 4: suíte inteira e tipos.** Expected: tudo passa (os testes antigos do local não mudam).
- [ ] **Passo 5: commit.** `refactor(app): a conexão com o daemon recebe a forma de conectar e a regra de versão`

### Tarefa 2.6: contextos por daemon no processo principal

**Files:**
- Create: `src/main/contexts.ts`, `src/main/remote/version-action.ts`
- Modify: `src/main/index.ts`, `src/main/windows.ts`, `src/main/menu-template.ts`, `src/main/workspaces-model.ts` (`badgeTotal` de vários resumos)
- Test: `tests/main/contexts.test.ts`, `tests/main/menu-template.test.ts`, `tests/main/workspaces-model.test.ts`, `tests/main/remote-version-action.test.ts`

**Interfaces:**
- Consumes: `RemoteConnection`, `ConnState` (2.4); opções do `DaemonLink` (2.5); `Conn`, `connLabel` (2.2).
- Produces:

```ts
// src/main/contexts.ts
export interface DaemonContext {
  key: string                 // 'local' ou o id da conexão
  label: string | null        // null no local; "Cliente A · servidor" no remoto
  service: DaemonLink
  manager: WindowManager
  remote: RemoteConnection | null
  summary: WorkspaceSummary[]
}
export class Contexts {
  constructor(local: DaemonContext)
  readonly local: DaemonContext
  get(key: string): DaemonContext | undefined
  all(): DaemonContext[]           // local primeiro, remotos na ordem de abertura
  add(c: DaemonContext): void
  remove(key: string): void
  /** dono da janela do IPC; a tela de reabrir e janelas desconhecidas caem no local */
  ofEvent(e: IpcMainEvent | IpcMainInvokeEvent): DaemonContext
}

// src/main/windows.ts (opções novas do WindowManager; socketPath e daemonScript saem)
linkFor(wsId: string, onEvent: (e: BridgeEvent) => void): DaemonLink  // fábrica de conexão do contexto
remote: { key: string; label: string } | null    // vai na query das janelas: remote=<key>&rlabel=<label>
owns(e: IpcMainEvent | IpcMainInvokeEvent): boolean
// título remoto: "<label> — <espaço>"; no remoto, falha do link.start() não destrói a janela (o laço segue e a tela mostra o estado)

// src/main/menu-template.ts
export interface MenuGroup { key: string; label: string | null; workspaces: WorkspaceSummary[] }
// MenuOptions: workspaces/openWorkspace(id) viram groups?: MenuGroup[] e openWorkspace?(key, id); connectRemote?(); disconnect?(key)
// Arquivo ganha "Conectar a uma máquina remota…"; Janela lista o local e, abaixo, um cabeçalho por conexão com os espaços e "Desconectar"

// src/main/workspaces-model.ts
export function badgeTotal(lists: WorkspaceSummary[][]): string

// src/main/remote/version-action.ts
export function versionAction(o: { compatible: boolean; liveSessions: number; workingSessions: number }): 'ok' | 'restart' | 'ask' | 'wait'
// ok: compatível; restart: sem sessões vivas (reinicia sozinho); ask: vivas mas nenhuma trabalhando (pergunta); wait: alguma trabalhando (faixa e confere a cada 30 s)
```

- O `index.ts` monta `contexts` com o local (mesma `home`, mesmo `socketPath`) e troca cada `manager.`/`service.` dos handlers por `contexts.ofEvent(e).manager`/`.service`; `onSummary` vira por contexto; o atualizador e o `quitAll` usam só `contexts.local` (os remotos recebem `manager.quitting = true` e `detachAll()`, sem `shutdownDaemon`).
- Notificação (`gt:notify`) de janela remota: título `"<cliente> · <título>"`.

- [ ] **Passo 1: testes que falham:** `'ofEvent acha o dono da janela e cai no local'` (dois contextos com `manager.owns` falsos); `'remove tira o contexto e o local não sai'` (`remove('local')` lança); menu: `'Arquivo tem Conectar a uma máquina remota…'`, `'Janela agrupa por conexão com o nome do cliente'` (cabeçalho desabilitado com o `label`, itens do grupo chamam `openWorkspace('abcd1234', 'principal')`, item `Desconectar` chama `disconnect('abcd1234')`), `'sem remotos o menu Janela é o de hoje'` (mesmo template que antes para um grupo local); `badgeTotal([[…], […]])` soma; `versionAction`: compatível → `ok`; incompatível sem sessões → `restart`; incompatível com 2 vivas e 0 trabalhando → `ask`; incompatível com 2 vivas e 1 trabalhando → `wait`.
- [ ] **Passo 2: rodar e ver falhar.** `npx vitest run tests/main`. Expected: FAIL nos novos.
- [ ] **Passo 3: implementar** `contexts.ts`, `version-action.ts`, as mudanças do `WindowManager` (inclui `owns`), do menu e do `index.ts`. Ainda sem criar contexto remoto (Tarefa 2.8).
- [ ] **Passo 4: suíte inteira, tipos e o app local.** `npm test && npm run typecheck`; depois `npx electron-vite build` e o app de teste (`GT_HOME=~/.gtt …`): abre, cria e reabre espaço, menu Janela igual ao de hoje, flutuar e encaixar. Expected: tudo como antes. Limpeza das Global Constraints.
- [ ] **Passo 5: commit.** `refactor(app): um contexto por daemon no processo principal`

### Tarefa 2.7: pasta da máquina e janela que sabe que é remota

**Files:**
- Create: `src/daemon/dirs.ts`, `src/renderer/src/components/RemoteFolderPicker.tsx`
- Modify: `src/shared/protocol.ts` (`dir.list`), `src/daemon/daemon.ts` (caso `dir.list`), `src/shared/rpc-timeouts.ts` (`dir.list` é comum: 20 s), `src/renderer/src/view.ts` (`REMOTE`), `src/renderer/src/flows.ts` (`addProjectFlow`, menu da worktree), `src/renderer/src/App.tsx` (arrastar pasta), `src/renderer/src/components/FilePane.tsx` (botões locais), `src/renderer/src/components/Sidebar.tsx` (marca "remoto"), `src/renderer/src/store.ts` (`Modal` `remote-folder`), `src/renderer/src/components/Modals.tsx`, `src/renderer/src/styles.css`
- Test: `tests/daemon/dirs.test.ts`, `tests/renderer/remote-view.test.ts`

**Interfaces:**
- Produces:

```ts
// protocolo
| { t: 'dir.list'; path: string } // '~' ou '~/x' expandem para a pasta pessoal do daemon
// resposta: DirListing
export interface DirListing { path: string; parent: string | null; entries: { name: string; git: boolean }[] } // só pastas, sem ocultas, em ordem alfabética

// src/daemon/dirs.ts
export async function listDirs(p: string, userHome: string): Promise<DirListing> // erro 'não é uma pasta: <p>'

// src/renderer/src/view.ts
export const REMOTE: { key: string; label: string } | null // da query remote/rlabel
export function remoteFromQuery(q: URLSearchParams): { key: string; label: string } | null
```

- Na janela remota: `addProjectFlow` sem `dir` abre o `RemoteFolderPicker` (começa em `~/repos`; se não existir, `~`), que devolve o caminho escolhido; arrastar pasta não cadastra; "Abrir no app padrão" e "Mostrar no Finder" não aparecem (painel de arquivo e menu da worktree); o cabeçalho da sidebar mostra `remoto · <label>`.
- Textos do seletor: título `Escolher pasta na máquina`, botão `Usar esta pasta`, `Cancelar`, marca `git` nas pastas com `.git`.

- [ ] **Passo 1: testes que falham:** `dirs`: `'lista só pastas, sem ocultas, em ordem, marcando git'` (pasta temporária com `b/`, `a/.git/`, `.oculta/`, `arquivo.txt` → `entries` = `[{ name: 'a', git: true }, { name: 'b', git: false }]`); `'til expande para a pasta pessoal'` (`listDirs('~', home).path === home`); `'raiz não tem pai'` (`parent` null em `/`); `'arquivo dá erro'`. `remote-view`: `remoteFromQuery(new URLSearchParams('remote=abcd1234&rlabel=Cliente%20A'))` → `{ key: 'abcd1234', label: 'Cliente A' }`; sem `remote` → `null`.
- [ ] **Passo 2: rodar e ver falhar.** `npx vitest run tests/daemon/dirs.test.ts tests/renderer/remote-view.test.ts`. Expected: FAIL.
- [ ] **Passo 3: implementar** `dirs.ts`, o caso `dir.list`, `REMOTE`/`remoteFromQuery` e as mudanças de interface (o seletor segue o `ModalFrame` e os tokens de tema existentes).
- [ ] **Passo 4: suíte inteira e tipos.** Expected: tudo passa.
- [ ] **Passo 5: commit.** `feat(remoto): a janela remota escolhe pasta da máquina e esconde o que só funciona no disco local`

### Tarefa 2.8: conectar, estado da conexão e versão

**Files:**
- Create: `src/renderer/src/remote-model.ts`, `src/renderer/src/components/ConnectWindow.tsx`, `src/renderer/src/components/RemoteBanner.tsx`, `src/main/remote/session.ts`
- Modify: `src/shared/protocol.ts` (`BridgeEvent` `remote.state`), `src/shared/bridge.ts` e `src/preload/index.ts` (`remotes`), `src/main/index.ts` (IPC `gt:remotes:*`, abertura no início, `powerMonitor` `resume`), `src/renderer/src/main.tsx` (`view=connect`; `remote.state` nos dois `switch`), `src/renderer/src/boot-model.ts` e `src/renderer/src/components/ConnectScreen.tsx` (estado remoto antes do primeiro estado), `src/renderer/src/App.tsx`, `src/renderer/src/store.ts` (`remoteState`), `src/renderer/src/styles.css`
- Test: `tests/renderer/remote-model.test.ts`, `tests/main/remote-session.test.ts`, `tests/renderer/boot-model.test.ts`

**Interfaces:**
- Consumes: tudo das Tarefas 2.2 a 2.7.
- Produces:

```ts
// BridgeEvent
| { t: 'remote.state'; state: ConnState }

// GtApi (preload)
remotes: {
  get(): Promise<RemotesFile>
  save(r: RemotesFile): Promise<void>
  connect(connId: string): Promise<void> // resolve quando as janelas abriram; rejeita com o texto do erro
  disconnect(connId: string): Promise<void>
  restartDaemon(): Promise<void>         // janela remota: daemon.shutdown + preparar de novo (faixa de versão)
}

// src/main/remote/session.ts — o fluxo de uma conexão, sem Electron (testável)
export interface RemoteSessionDeps {
  connection: RemoteConnection
  service: DaemonLink               // mode 'remote', connect: () => RpcClient.connect(await connection.ensure())
  listWorkspaces(): Promise<WorkspaceSummary[]>
  openWindow(wsId: string): Promise<void>
  confirmRestart(remote: string, mine: string): Promise<boolean>
  setTimer(fn: () => void, ms: number): () => void
}
export async function openRemote(d: RemoteSessionDeps): Promise<void>
// service.start(); se o hello for incompatível: versionAction com a soma de sessions e busySessions(list) de workspace.list →
// 'restart': service.shutdownDaemon(true) e start de novo; 'ask': pergunta (confirm injetado) e reinicia se sim;
// 'wait': repete workspace.list a cada 30 s (timer injetado) até virar 'ask'; nos dois, as janelas abrem com a faixa;
// abre os espaços com open = true, ou 'principal' se nenhum

// src/renderer/src/remote-model.ts
export function remoteStateText(s: ConnState, o: { machine: string; user: string; version: string }): { title: string; detail: string | null }
export function versionBannerText(remote: string, mine: string): string
```

Textos (fixos):
- `connecting`: `Conectando a <máquina>…`; `preparing`: `Preparando o daemon em <máquina>…`; `forwarding`: `Ligando a janela ao daemon…`; reconexão com janela aberta: faixa `Reconectando a <máquina>…`.
- `auth`: `A máquina recusou sua chave SSH (usuário <usuário>).`
- `unreachable`: `Não consegui alcançar <máquina>.`
- `hostkey-changed`: `A identidade de <máquina> mudou. Confira com quem administra a máquina antes de continuar.`
- `libs`: `Faltam bibliotecas na máquina: <detalhe>. Rode scripts/remoto/preparar-maquina.sh nela.`
- `download` e `checksum`: `Não consegui baixar o app <versão> do GitHub na máquina.`
- `disk`: `Pouco espaço em disco na máquina (<detalhe>).`
- `arch`: `A máquina não é x86_64: as versões do app só existem para x86_64.`
- `socket-timeout` e `other`: `O daemon não respondeu na máquina.` com o detalhe abaixo.
- Faixa de versão: `Esta conexão roda a versão <X>. Reiniciar para a <Y> (as sessões fecham e voltam em Retomar)` com o botão `Reiniciar`; com sessão trabalhando: `Esta conexão roda a versão <X>. Vou pedir para reiniciar quando nenhuma sessão estiver trabalhando (<N> agora).`
- Pergunta (`ask`): `Reiniciar <cliente> na versão <Y>?` / `Nenhuma sessão está trabalhando. As sessões fecham e voltam em Retomar.` / `Reiniciar` · `Agora não`.
- Janela de conexão: título `Conectar a uma máquina remota`; campos `Máquina`, `Cliente` (com `→ <usuário>@<máquina>`), `Você` (apelido, editável só enquanto `dev` for null); botões `+ nova`, `+ novo`, `Cancelar`, `Conectar`.

- No início do app, cada id em `remotos.open` conecta em segundo plano; erro abre a janela de conexão daquela conexão com o erro. Fechar a última janela de uma conexão (sem estar saindo do app) tira o id de `open` e chama `disconnect`. `powerMonitor` `resume`: `alive()` de cada conexão; morta → o laço do `DaemonLink` refaz.

- [ ] **Passo 1: testes que falham:** `remote-model`: um caso por texto acima (`remoteStateText({ s: 'error', kind: 'auth', detail: '', retryInMs: null }, { machine: 'servidor', user: 'web01', version: '0.9.0' }).title` = `'A máquina recusou sua chave SSH (usuário web01).'`, etc.), e `versionBannerText('0.8.9', '0.9.0')`. `remote-session` (dependências falsas): `'abre os espaços marcados como abertos'`; `'sem espaço aberto abre o principal'`; `'versão diferente sem sessões reinicia o daemon antes de abrir'` (`shutdownDaemon(true)` chamado, depois `openWindow`); `'versão diferente com sessões paradas pergunta e só reinicia com sim'`; `'versão diferente com sessão trabalhando espera e pergunta depois'` (primeiro `workspace.list` com um painel `status: 'working'` → nenhuma pergunta; o timer de 30 s dispara com todos `idle` → `confirmRestart` chamado); `'responder agora não mantém o daemon antigo'`. `boot-model`: `bootView` ganha `remote?: ConnState | null`; `'remoto conectando mostra o passo'` (`{ kind: 'remote', state }`) e `'erro remoto ganha de carregando'`.
- [ ] **Passo 2: rodar e ver falhar.** `npx vitest run tests/renderer/remote-model.test.ts tests/main/remote-session.test.ts tests/renderer/boot-model.test.ts`. Expected: FAIL.
- [ ] **Passo 3: implementar.** `index.ts` cria o contexto remoto com `RemoteConnection` (`systemSsh`, `connPaths(home, id)`, `version: app.getVersion()`, `runtime: process.env.GT_REMOTE_RUNTIME ?? null`), um `WindowManager` com `remote` e `linkFor` remoto (`mode: 'remote'`, `retryDelay: backoffMs`), e repassa `remote.state` às janelas daquele contexto. A janela de conexão é uma `BrowserWindow` 520×440 com `view=connect` (e `conn=<id>` quando abre por erro).
- [ ] **Passo 4: suíte inteira e tipos.** Expected: tudo passa.
- [ ] **Passo 5: commit.** `feat(remoto): conectar a uma máquina remota, com o estado da conexão e o aviso de versão na janela`

### Tarefa 2.9: scripts da máquina e guia

**Files:**
- Create: `scripts/remoto/preparar-maquina.sh`, `scripts/remoto/novo-cliente.sh`, `scripts/remoto/runtime-dev.sh`, `docs/maquina-remota.md`
- Test: `tests/main/release-scripts.test.ts` (sintaxe dos três)

**Interfaces:**
- `preparar-maquina.sh` (com sudo, Debian/Ubuntu): instala as dependências do `.deb` (`package.json` `build.deb.depends`) mais `git netcat-openbsd procps curl`; confere `sshd -T | grep -i allowstreamlocalforwarding` (≠ `no`); imprime um resumo.
- `novo-cliente.sh <usuário> <arquivo de chaves>` (com sudo, idempotente): cria o usuário com `/bin/bash`, pasta pessoal 700, `~/repos`, `~/devs`, grava `~/.ssh/authorized_keys` (600), `loginctl enable-linger <usuário>`, e imprime a lista do que logar dentro dele (`claude` → `/login`, `gh auth login`, MCPs, AWS, Cloudflare) e como clonar em `~/repos`.
- `runtime-dev.sh <host ssh> <AppImage>`: copia a AppImage (de `npm run pack:linux`) e extrai em `~/.gerenciador-terminal/runtime/dev-<buildId>` no usuário do host; imprime a linha `GT_REMOTE_RUNTIME=…` para abrir o app de desenvolvimento.
- `docs/maquina-remota.md`: requisitos (x86_64, OpenSSH ≥ 6.7, acesso ao GitHub, espaço em disco), os dois scripts, como cadastrar no app, faixas de portas por dev (misael 3100–3199, dani 3200–3299, victor 3300–3399), limites do git (a mesma branch não abre em duas worktrees; `git stash` é do repositório inteiro) e o que acontece num reboot da máquina (sessões voltam por "Retomar").

- [ ] **Passo 1: teste que falha:** em `tests/main/release-scripts.test.ts`, `'scripts da máquina remota têm sintaxe válida'` (`sh -n` em cada um, código 0).
- [ ] **Passo 2: rodar e ver falhar.** Expected: FAIL (arquivos inexistentes).
- [ ] **Passo 3: escrever os scripts e o guia.**
- [ ] **Passo 4: rodar e ver passar**; depois, no contêiner da bancada (que roda como root via `docker exec`), `novo-cliente.sh cliente-teste <chave pública da bancada>` e `ssh` com a chave como `cliente-teste`. Expected: entra; `loginctl` pode falhar no contêiner sem systemd: o script avisa e segue.
- [ ] **Passo 5: commit.** `docs(remoto): scripts de preparação da máquina e guia`

### Tarefa 2.10: de ponta a ponta

**Files:** nenhum novo (resultado na mensagem ao usuário e em `docs/superpowers/specs/2026-12-04-maquina-remota-validacao.md`, seção nova "Fase 2 na prática").

- [ ] **Passo 1: bancada.** `subir.sh`; runtime de desenvolvimento montado como na Tarefa 2.4; app de teste com `GT_HOME=~/.gtt GT_REMOTE_RUNTIME=/home/gt/.gerenciador-terminal/runtime/dev`; cadastrar `gt-rig` (máquina `127.0.0.1`, porta 2222, cliente `gt`), apelido `teste`, conectar. Conferir: janela com título `gt · gt-rig — Principal` e marca remoto; cadastrar projeto pelo seletor de pasta da máquina; abrir terminal e digitar; `tunel` morto à mão (`ssh -S ~/.gtt/r/<id>.ctl -O exit gt-rig`): faixa "Reconectando…" e volta com a tela intacta; `docker pause` 20 s e `unpause`: volta sozinho; fechar a última janela remota desconecta.
- [ ] **Passo 2: dois devs no mesmo cliente.** Um segundo app de teste (`GT_HOME=~/.gtu`, apelido `outro`) no mesmo cliente: os dois daemons sobem (`devs/teste`, `devs/outro`), cada um vê só as próprias sessões, e o `~/.claude/settings.json` do `gt` tem um hook só (`grep -c gt-hook` igual antes e depois de instalar hooks pelos dois).
- [ ] **Passo 3: máquina real** (`gt-x64`), só com a autorização do usuário na hora: `npm run pack:linux`, `runtime-dev.sh gt-x64 dist/*.AppImage`, conectar como `web01` com apelido `misael`, abrir um terminal, digitar, desconectar. Antes e depois, conferir que o app de desktop de lá segue com o mesmo pid (`pgrep -f "\.local/share/gerenciador-de-terminal.app/.*daemon.js"`) e que o `~/.gerenciador-terminal/bin/gt-hook` de lá não mudou (`sha256sum`). Ao fim, encerrar o daemon de teste pelo `devs/misael/daemon.pid` e apagar `~/.gerenciador-terminal/devs/misael` e `runtime/dev-*`.
- [ ] **Passo 4: limpeza** das Global Constraints e `derrubar.sh`.
- [ ] **Passo 5: commit** do relatório. `docs(remoto): fase 2 testada na bancada e na máquina`
- [ ] **Passo 6: relatar** ao usuário e perguntar sobre o lançamento (versão menor, por ser funcionalidade nova).
