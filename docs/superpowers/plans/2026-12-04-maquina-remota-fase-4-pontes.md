# Máquina remota, fase 4 (pontes local ↔ remoto) — plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Na janela remota, ver mídia e PDF da máquina no painel, baixar e abrir arquivos no Mac, colar e arrastar imagens para o Claude de lá, abrir no navegador local os serviços que rodam na máquina e manter aparência, fonte e atalhos iguais aos do app local.

**Architecture:** Tudo passa pelo SSH mestre da conexão (fase 2), e não pelo socket do protocolo, para não disputar a fila com os terminais. O processo principal ganha, na `RemoteConnection`, leitura de trecho de arquivo, envio de arquivo e repasse de portas; o protocolo `gt-file` passa a ter o host da conexão; a janela remota intercepta o colar de imagem e os links `localhost`.

**Tech Stack:** Electron (`protocol`, `clipboard`, `shell`), OpenSSH (`-O forward`), `sh` POSIX na máquina, TypeScript, vitest, React.

**Spec:** `docs/superpowers/specs/2026-12-04-maquina-remota-design.md`, seção "O que muda numa janela remota" (tabela, "Colar imagem", "Portas", "Preferências") e o parágrafo sobre leitura de mídia e envio de arquivos. Depende da fase 2 (`RemoteConnection`, `SshRunner`, `runArgs`, `forwardArgs`, `connPaths`, `REMOTE`, contextos) e da fase 3 (pasta `devs/<apelido>/` do dev).

## Global Constraints

- Leitura de mídia e envio de arquivos pelo SSH mestre, nunca pelo socket do protocolo.
- Envio limitado a 50 MB por arquivo; destino `~/.gerenciador-terminal/devs/<apelido>/uploads/` na máquina; o daemon apaga envios com mais de 7 dias.
- Leituras de mídia simultâneas por conexão: no máximo 4 (o sshd limita sessões por conexão, 10 por padrão); o resto espera na fila.
- Caminhos remotos sempre com aspas simples seguras na linha de comando (`'` vira `'\''`).
- Fundos do tema continuam locais (`gt-file://local/...`) também na janela remota.
- Porta repassada: a mesma porta local se estiver livre, senão a próxima livre; repasses refeitos depois da reconexão.
- Preferências espelhadas: `appearance`, `terminalTheme`, `fontFamily`, `fontSize`, `lineHeight`, `showGitStatus`, `keybindings`. Ficam próprias de cada conexão: `maxHiredPerLeader`, `machine`, `hibernate`.
- Regras de teste das fases 2 e 3; textos e commits em português; sem push, PR ou release sem o usuário pedir; perguntar antes de usar subagentes.

## Decisões deste plano

- Leitura de trecho: `stat -c %s` para o tamanho e `tail -c +<início+1> <arq> | head -c <tamanho>` para o intervalo (POSIX, sem `dd`).
- Envio: `ssh … "mkdir -p <pasta> && cat > <tmp> && mv <tmp> <destino>"` com os bytes pela entrada padrão; o nome final é `<aaaammdd-hhmmss>-<nome original saneado>`.
- Colar imagem na janela remota: Ctrl+V (e ⌘V no Mac, Ctrl+Shift+V no Linux) com imagem na área de transferência e **sem texto** → envia a imagem (PNG) e digita o caminho entre aspas simples no terminal; com texto, o colar de hoje.
- Baixar e abrir: copia para `<tmp do sistema>/gt-remoto/<id da conexão>/<nome>` e abre com o app padrão; o arquivo é substituído a cada download.
- Antes de lançar, conferir na prática que o Claude Code anexa a imagem a partir do caminho colado (passo da Tarefa 4.7); se não anexar, a fase sai sem o colar de imagem e o achado volta para o desenho.

## Review Focus

1. **Vídeo grande da máquina no painel:** toca e avança sem baixar tudo (Range), sem travar os terminais. Teste: Tarefa 4.1, "intervalo vira o comando certo" e "fila limita a 4 leituras".
2. **Nome de arquivo com espaço, aspas ou acento** (mídia, download, envio): funciona. Teste: Tarefa 4.1, "aspas seguras"; Tarefa 4.3, "nome saneado".
3. **Imagem de 60 MB colada:** recusada com texto, sem travar. Teste: Tarefa 4.3, "acima de 50 MB recusa".
4. **Porta local ocupada** (o dev roda o mesmo serviço no Mac): usa a próxima livre e o link abre nela. Teste: Tarefa 4.5, `pickLocalPort`.
5. **A conexão caiu e voltou:** as portas repassadas voltam sozinhas. Teste: Tarefa 4.5, "reconectar refaz os repasses".

---

### Tarefa 4.1: mídia da máquina no painel (`gt-file://<conexão>/...`)

**Files:**
- Modify: `src/shared/media.ts` (`mediaUrl` com host; `hostFromMediaUrl`), `src/main/media-protocol.ts` (host remoto), `src/main/remote/connection.ts` (`statSize`, `readRange`), `src/renderer/src/components/MediaView.tsx` e `src/renderer/src/components/GalleryPane.tsx` (host da janela)
- Create: `src/main/remote/read-queue.ts`
- Test: `tests/shared/media.test.ts`, `tests/main/remote-read.test.ts`

**Interfaces:**
- Produces:

```ts
// src/shared/media.ts
export function mediaUrl(p: string, version: number, host?: string /* padrão 'local' */): string
export function hostFromMediaUrl(url: string): string | null
// pathFromMediaUrl aceita qualquer host (hoje só 'local')

// src/main/remote/connection.ts
statSize(path: string): Promise<number>                                   // 'stat -c %s <arq>'; erro → lança 'arquivo não encontrado'
readRange(path: string, start: number, end: number): Promise<Buffer>      // inclusive; 'tail -c +<start+1> <arq> | head -c <end-start+1>'
export function quoteSh(s: string): string                                // aspas simples seguras
export function rangeCommand(path: string, start: number, end: number): string

// src/main/remote/read-queue.ts
export class ReadQueue { constructor(limit: number); run<T>(fn: () => Promise<T>): Promise<T> } // limite 4 por conexão
```

- `handleMediaProtocol` recebe `remoteFor(host: string): RemoteConnection | null`; host `local` lê do disco como hoje; host de conexão usa `statSize` + `readRange` pela fila, com o mesmo `parseRange`; sem `Range`, o arquivo inteiro em blocos de 4 MB.
- Na janela remota, o painel de arquivo e a galeria usam `mediaUrl(path, v, REMOTE.key)`; `backdrop.ts` e `BackgroundRow.tsx` continuam com `local`.

- [ ] **Passo 1: testes que falham:** `media`: `mediaUrl('/a b/ç.png', 3, 'abcd1234')` → `'gt-file://abcd1234/a%20b/%C3%A7.png?v=3'`, `hostFromMediaUrl` desse endereço → `'abcd1234'`, `pathFromMediaUrl` → `'/a b/ç.png'`; endereço `local` continua igual ao de hoje. `remote-read`: `'aspas seguras'` (`quoteSh("/x/it's.png")` → `"'/x/it'\\''s.png'"`); `'intervalo vira o comando certo'` (`rangeCommand('/v.mp4', 100, 199)` → `"tail -c +101 '/v.mp4' | head -c 100"`); `'fila limita a 4 leituras'` (10 tarefas com promessas controladas: no máximo 4 em andamento; todas terminam); `readRange` com `SshRunner` falso devolve o `stdout` em bytes sem converter para texto (`SshResult` ganha `stdoutBytes: Buffer`).
- [ ] **Passo 2: rodar e ver falhar.** `npx vitest run tests/shared/media.test.ts tests/main/remote-read.test.ts` (pelo caminho real). Expected: FAIL.
- [ ] **Passo 3: implementar** (inclui `stdoutBytes` no `systemSsh`).
- [ ] **Passo 4: suíte inteira e tipos.** Expected: tudo passa.
- [ ] **Passo 5: commit.** `feat(remoto): imagens, vídeos, áudios e PDFs da máquina abrem no painel da janela remota`

### Tarefa 4.2: baixar e abrir

**Files:**
- Modify: `src/main/index.ts` (IPC `gt:downloadOpen`), `src/shared/bridge.ts`, `src/preload/index.ts`, `src/renderer/src/components/FilePane.tsx` (botão na janela remota), `src/renderer/src/flows.ts`
- Create: `src/main/remote/download.ts`
- Test: `tests/main/remote-download.test.ts`

**Interfaces:**
- Produces:

```ts
// src/main/remote/download.ts
export function downloadTarget(tmpRoot: string, connId: string, remotePath: string): string // <tmpRoot>/gt-remoto/<connId>/<basename>
export async function download(conn: RemoteConnection, remotePath: string, dest: string): Promise<void> // statSize + readRange em blocos de 4 MB, grava em dest.part e renomeia

// GtApi
downloadOpen(remotePath: string): Promise<void> // só na janela remota; baixa e abre no app padrão
```

- Texto do botão na janela remota: `Baixar e abrir`; enquanto baixa, `Baixando… <n>%`; erro com `showError`.

- [ ] **Passo 1: testes que falham:** `'destino fica na pasta da conexão com o nome do arquivo'`; `'baixa em blocos e junta na ordem'` (conexão falsa com arquivo de 9 MB em memória → arquivo local idêntico, 3 chamadas de `readRange`); `'falha no meio não deixa arquivo pela metade'` (segunda leitura lança → `dest` não existe, `dest.part` apagado).
- [ ] **Passo 2: rodar e ver falhar.** Expected: FAIL.
- [ ] **Passo 3: implementar.**
- [ ] **Passo 4: suíte inteira e tipos.** Expected: tudo passa.
- [ ] **Passo 5: commit.** `feat(remoto): baixar e abrir no Mac um arquivo da máquina`

### Tarefa 4.3: envio de arquivos para a máquina

**Files:**
- Create: `src/main/remote/upload.ts`, `src/daemon/uploads.ts`
- Modify: `src/main/remote/connection.ts` (`upload`), `src/main/remote/prepare.ts` e `resources/remote-prepare.sh` (a resposta traz `uploads`), `src/daemon/daemon.ts` (limpeza ao iniciar e a cada 24 h), `src/daemon/main.ts`
- Test: `tests/main/remote-upload.test.ts`, `tests/daemon/uploads.test.ts`

**Interfaces:**
- Produces:

```ts
// src/main/remote/upload.ts
export const UPLOAD_MAX_BYTES = 50 * 1024 * 1024
export function uploadName(original: string, now: Date): string // "<aaaammdd-hhmmss>-<nome saneado>"; saneado: só [A-Za-z0-9._-], resto vira '-', máx. 80
export function uploadCommand(dir: string, name: string): string // mkdir -p, cat > tmp, mv (com quoteSh)

// RemoteConnection
upload(bytes: Buffer, originalName: string): Promise<string> // caminho remoto absoluto; > 50 MB lança 'arquivo maior que 50 MB'
// a pasta vem da resposta da preparação: <GT_HOME do dev>/uploads (PrepareReply ganha uploads: string)

// src/daemon/uploads.ts
export function cleanUploads(dir: string, now: number, maxAgeMs = 7 * 24 * 3600_000): number // apaga e devolve quantos
```

- [ ] **Passo 1: testes que falham:** `'nome saneado'` (`uploadName('print da tela (1).png', new Date(2026, 11, 4, 9, 5, 7))` → `'20261204-090507-print-da-tela-1-.png'`); `'acima de 50 MB recusa'` (sem chamar o SSH); `'envia pela entrada padrão e devolve o caminho'` (SSH falso recebe `stdin` igual aos bytes e o comando com `mkdir -p`, `cat >`, `mv`); `cleanUploads`: apaga só os com `mtime` acima de 7 dias.
- [ ] **Passo 2: rodar e ver falhar.** Expected: FAIL.
- [ ] **Passo 3: implementar** (`SshRunner.exec` aceita `stdin` como `Buffer`).
- [ ] **Passo 4: suíte inteira e tipos.** Expected: tudo passa.
- [ ] **Passo 5: commit.** `refactor(remoto): envio de arquivos para a máquina pelo ssh`

### Tarefa 4.4: colar e arrastar imagem na janela remota

**Files:**
- Create: `src/renderer/src/paste-model.ts`
- Modify: `src/renderer/src/terminals.ts` (teclas de colar e soltar arquivo no terminal remoto), `src/main/index.ts` (IPC `gt:pasteImage`, `gt:uploadFiles`), `src/shared/bridge.ts`, `src/preload/index.ts`
- Test: `tests/renderer/paste-model.test.ts`

**Interfaces:**
- Consumes: `upload` (4.3), `quoteSh` (4.1).
- Produces:

```ts
// src/renderer/src/paste-model.ts
export type PasteAction = 'image' | 'default'
export function pasteAction(o: {
  remote: boolean; platform: 'mac' | 'linux'; hasImage: boolean; hasText: boolean
  key: { key: string; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }
}): PasteAction
export function pathsToType(paths: string[]): string // caminhos com quoteSh separados por espaço, com espaço no fim

// GtApi
clipboardKinds(): Promise<{ image: boolean; text: boolean }>
pasteImage(): Promise<string>             // lê a imagem da área de transferência (PNG), envia, devolve o caminho remoto
uploadFiles(localPaths: string[]): Promise<string[]> // arrastar: envia cada arquivo, devolve os caminhos remotos
```

- `pasteAction` = `'image'` só com `remote`, `hasImage`, `!hasText` e a tecla de colar da plataforma (Ctrl+V nas duas; ⌘V no Mac; Ctrl+Shift+V no Linux). Nesse caso o terminal não manda a tecla e escreve `pathsToType([caminho])` no painel (`pane.input`). Soltar arquivos sobre o terminal remoto faz o mesmo com `uploadFiles` (usando `window.gt.pathForFile`).
- Enquanto envia, o cabeçalho do painel mostra `Enviando imagem…`; erro com `showError`.

- [ ] **Passo 1: testes que falham:** uma linha por combinação: remoto + imagem sem texto + Ctrl+V → `image`; mesma coisa com texto → `default`; local → `default`; Mac ⌘V → `image`; Linux Ctrl+Shift+V → `image`; Linux Ctrl+V → `image`; tecla `a` → `default`. `pathsToType(["/u/a b.png", "/u/c.png"])` → `"'/u/a b.png' '/u/c.png' "`.
- [ ] **Passo 2: rodar e ver falhar.** Expected: FAIL.
- [ ] **Passo 3: implementar.**
- [ ] **Passo 4: suíte inteira e tipos.** Expected: tudo passa.
- [ ] **Passo 5: commit.** `feat(remoto): colar ou arrastar uma imagem no terminal remoto envia o arquivo para a máquina e escreve o caminho`

### Tarefa 4.5: portas

**Files:**
- Create: `src/main/remote/ports.ts`
- Modify: `src/main/remote/connection.ts` (repasses refeitos ao reconectar), `src/main/index.ts` (IPC `gt:openRemoteUrl`, menu da conexão), `src/main/menu-template.ts` (submenu `Portas` por conexão), `src/renderer/src/terminals.ts` (links `localhost` na janela remota), `src/shared/bridge.ts`, `src/preload/index.ts`
- Test: `tests/main/remote-ports.test.ts`, `tests/main/menu-template.test.ts`

**Interfaces:**
- Produces:

```ts
// src/main/remote/ports.ts
export function localhostPort(url: string): number | null // http(s)://localhost:<p> ou 127.0.0.1:<p>; senão null
export function rewriteUrl(url: string, localPort: number): string
export async function pickLocalPort(want: number, isFree: (p: number) => Promise<boolean>): Promise<number> // want, want+1, … até 20 tentativas
export function isPortFree(p: number): Promise<boolean> // net.createServer().listen(p, '127.0.0.1')
export interface Forward { remote: number; local: number }
export class PortForwards {
  constructor(conn: RemoteConnection)
  list(): Forward[]
  open(remote: number): Promise<number>    // devolve a porta local (reaproveita se já existe)
  cancel(remote: number): Promise<void>
  restore(): Promise<void>                  // depois da reconexão
}
// RemoteConnection: forwardPort(local: number, remote: number) / cancelPort(local, remote) com -O forward|cancel -L <local>:localhost:<remote>

// GtApi
openRemoteUrl(url: string): Promise<void> // janela remota: link de terminal com localhost → repassa e abre o navegador
```

- Menu Janela, grupo da conexão: `Portas` → uma linha por repasse (`3100 → localhost:3100` com `Cancelar`) e `Repassar uma porta…` (diálogo com o número).

- [ ] **Passo 1: testes que falham:** `localhostPort` (`'http://localhost:3100/x'` → 3100; `'http://127.0.0.1:8080'` → 8080; `'https://site.com'` → null); `rewriteUrl('http://localhost:3100/a?b=1', 3101)` → `'http://localhost:3101/a?b=1'`; `pickLocalPort(3100, p => p !== 3100)` → 3101; `'abrir duas vezes a mesma porta repassa uma vez'`; `'reconectar refaz os repasses'` (conexão falsa: `restore()` chama `forwardPort` para cada um); menu: `'grupo remoto tem Portas com os repasses e Repassar uma porta…'`.
- [ ] **Passo 2: rodar e ver falhar.** Expected: FAIL.
- [ ] **Passo 3: implementar** (`RemoteConnection` chama `restore` ao voltar a `connected` depois de uma queda).
- [ ] **Passo 4: suíte inteira e tipos.** Expected: tudo passa.
- [ ] **Passo 5: commit.** `feat(remoto): link localhost num terminal remoto repassa a porta e abre no navegador do Mac`

### Tarefa 4.6: espelho das preferências

**Files:**
- Create: `src/main/remote/mirror-settings.ts`
- Modify: `src/main/index.ts` (ao conectar e quando uma janela salva preferências), `src/main/contexts.ts`
- Test: `tests/main/remote-mirror.test.ts`

**Interfaces:**
- Produces:

```ts
export const MIRRORED_KEYS: readonly (keyof TerminalSettings)[] // appearance, terminalTheme, fontFamily, fontSize, lineHeight, showGitStatus, keybindings
export function mirrorInto(target: TerminalSettings, source: TerminalSettings): TerminalSettings // copia só as chaves espelhadas
export function mirroredChanged(a: TerminalSettings, b: TerminalSettings): boolean
```

- Ao conectar: `settings.save` no remoto com `mirrorInto(remoto, local)`. Quando chega `state` de qualquer contexto com `mirroredChanged` em relação ao último visto, grava nos outros (o local é a referência; uma mudança feita na janela remota também vai para o local e dali para as outras conexões). Uma marca de "eu que gravei" evita laço.

- [ ] **Passo 1: testes que falham:** `'copia só as chaves espelhadas'` (hibernação, máquina e teto de contratados do alvo não mudam); `'mudança só em hibernação não conta'`; `'mudança de fonte conta'`.
- [ ] **Passo 2: rodar e ver falhar.** Expected: FAIL.
- [ ] **Passo 3: implementar** (com o laço evitado como acima).
- [ ] **Passo 4: suíte inteira e tipos.** Expected: tudo passa.
- [ ] **Passo 5: commit.** `feat(remoto): a janela remota usa a mesma aparência, fonte e atalhos do app`

### Tarefa 4.7: de ponta a ponta

**Files:** nenhum novo (resultado em `docs/superpowers/specs/2026-12-04-maquina-remota-validacao.md`, seção "Fase 4 na prática").

- [ ] **Passo 1: bancada.** Na janela remota: abrir imagem, vídeo (avançar no meio) e PDF da máquina no painel; `Baixar e abrir` um PDF; colar uma imagem num terminal com `cat > /dev/null` rodando e ver o caminho digitado; arrastar dois arquivos; subir `python3 -m http.server 3100` na máquina e clicar no link → abre no navegador do Mac; derrubar e religar o túnel e o link continua abrindo; trocar o tema e a fonte numa janela local e ver mudar na remota.
- [ ] **Passo 2: o Claude anexa a imagem pelo caminho?** Numa máquina com Claude logado (a `gt-x64`, só com autorização do usuário, apelido de teste), colar uma imagem num `claude` e perguntar o que há nela. Registre o resultado. Se não anexar, avise o usuário antes de lançar (Decisões deste plano).
- [ ] **Passo 3: limpeza** (Global Constraints; na `gt-x64`, apagar `devs/<apelido de teste>`, os envios e o runtime de desenvolvimento), `derrubar.sh`.
- [ ] **Passo 4: commit.** `docs(remoto): fase 4 testada na bancada e na máquina`
- [ ] **Passo 5: relatar** ao usuário e perguntar sobre o lançamento.
