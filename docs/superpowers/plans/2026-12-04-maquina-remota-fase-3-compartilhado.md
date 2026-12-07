# Máquina remota, fase 3 (modo compartilhado) — plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Três devs no mesmo cliente trabalham ao mesmo tempo sem atrapalhar um ao outro: projetos e contas cadastrados uma vez valem para todos, cada dev abre sessões na própria worktree base, e ninguém remove a worktree de outro.

**Architecture:** O daemon ganha um modo compartilhado, ligado quando nasce com `GT_SHARED` e `GT_DEV`. Nele, projetos e contas vêm de `GT_SHARED/compartilhado.json` (observado e gravado de forma atômica, relendo antes de gravar); a worktree base e as worktrees de cada dev ficam no `state.json` do dev; a sidebar separa a pasta comum, as minhas e as de outros devs. Sem as variáveis, nada muda.

**Tech Stack:** TypeScript, Node (`fs.watch`, renomeação atômica), git, vitest, React.

**Spec:** `docs/superpowers/specs/2026-12-04-maquina-remota-design.md`, seção "Modo compartilhado do daemon" (projetos e contas, worktree base, dono da worktree) e "Restrições". Depende da fase 2 (`docs/superpowers/plans/2026-12-04-maquina-remota-fase-2-conexao.md`): `resources/remote-prepare.sh`, `DEV_NAME_RE`, a bancada e a conexão.

## Global Constraints

- Sem `GT_SHARED` e `GT_DEV` no ambiente, o daemon se comporta exatamente como hoje (testes atuais intactos).
- Na máquina: `GT_SHARED` = `~/.gerenciador-terminal` do cliente; `GT_HOME` = `$GT_SHARED/devs/<apelido>`; `GT_DEV_ROOT` = `~/devs/<apelido>`. Worktree base do dev: `~/devs/<apelido>/<repo>`, branch `<apelido>/base`. Worktrees dos contratados: `~/devs/<apelido>/<repo>.wt/<nome>`.
- `compartilhado.json`: projetos (caminho, nome, cor, conta padrão) e contas. Gravação atômica (arquivo temporário + `rename`), relendo antes de gravar; modo 600.
- Remover projeto ou conta remove para todos os devs do cliente, e a confirmação diz isso.
- `worktree.remove` recusa worktree de outro dev. A pasta comum (worktree principal do clone) abre sessão só com confirmação.
- Limites do git que continuam: a mesma branch não abre em duas worktrees; `git stash` é do repositório inteiro.
- Regras de teste da fase 2 (GT_HOME curto, sem hooks no Mac, limpeza de Electrons; na `gt-x64` só com autorização e sem encerrar nada por nome).
- Textos e commits em português; sem push, PR ou release sem o usuário pedir; perguntar antes de usar subagentes.

## Decisões deste plano

- O arquivo compartilhado é lido com `fs.watch` na pasta (o `rename` atômico troca o inode e um `watch` no arquivo perderia o evento), com releitura de segurança a cada 10 s.
- Concorrência: cada gravação é "ler, aplicar a mudança, gravar"; duas gravações quase simultâneas podem perder a mais antiga só se caírem no mesmo milissegundo entre a leitura e o `rename`. Aceito num time de três; a alternativa (trava de arquivo) fica para se aparecer na prática.
- Dono de uma worktree: está dentro de `GT_DEV_ROOT`, ou apareceu primeiro numa sessão deste dev (o daemon anota em `ownedWorktrees`). Cada daemon só sabe o que é dele; o que não é dele nem a pasta comum aparece como "de outros devs".
- Branch padrão do `origin`: `git symbolic-ref --short refs/remotes/origin/HEAD` (ex.: `origin/main`); sem ela, a branch atual da pasta comum.

## Review Focus

1. **Dois devs cadastram ou removem ao mesmo tempo:** as duas mudanças sobrevivem. Teste: Tarefa 3.1, "duas lojas gravando em sequência rápida não perdem mudança".
2. **`compartilhado.json` corrompido ou apagado à mão:** o daemon não cai; segue com o último conteúdo bom e avisa no log. Teste: Tarefa 3.1, "arquivo corrompido mantém o último bom".
3. **Worktree que o Claude cria dentro da pasta comum** (fora de `GT_DEV_ROOT`): fica do dev cuja sessão a mostrou primeiro. Teste: Tarefa 3.4, "worktree vista primeiro numa sessão minha é minha".
4. **Branch `<apelido>/base` já existe** (dev apagou a pasta da base): criar a base reaproveita a branch em vez de falhar. Teste: Tarefa 3.3, "branch da base já existe".
5. **Remover a worktree de outro dev pelo menu ou pelo MCP:** recusado com texto claro. Teste: Tarefa 3.4, "worktree.remove recusa a de outro dev".

---

### Tarefa 3.1: `SharedStore` (compartilhado.json)

**Files:**
- Create: `src/daemon/shared-store.ts`
- Test: `tests/daemon/shared-store.test.ts`

**Interfaces:**
- Produces:

```ts
export interface SharedData { version: 1; projects: ProjectConfig[]; accounts: Account[] }
export class SharedStore {
  constructor(file: string, o?: { pollMs?: number /* padrão 10_000 */ })
  read(): SharedData                                   // último conteúdo bom (vazio se nunca houve)
  update(fn: (d: SharedData) => SharedData): SharedData // relê do disco, aplica, grava atômico; devolve o novo
  onChange(cb: (d: SharedData) => void): () => void    // mudança vinda de fora (outro dev) ou desta loja
  close(): void
}
```

- [ ] **Passo 1: testes que falham:** `'arquivo ausente lê vazio e a primeira gravação cria com modo 600'`; `'update relê antes de gravar'` (outra loja grava um projeto; esta faz `update` adicionando outro → os dois no arquivo); `'duas lojas gravando em sequência rápida não perdem mudança'` (10 `update` alternados entre duas lojas → 10 projetos); `'mudança de outra loja chega pelo onChange'` (espera até 2 s); `'arquivo corrompido mantém o último bom'` (grava lixo no arquivo → `read()` igual ao anterior, `onChange` não dispara com lixo); `'close para de observar'`.
- [ ] **Passo 2: rodar e ver falhar.** `npx vitest run tests/daemon/shared-store.test.ts` (pelo caminho real do repositório). Expected: FAIL.
- [ ] **Passo 3: implementar** (`fs.watch` na pasta filtrando o nome do arquivo, mais o `setInterval` de segurança com `unref`; gravação em `<arquivo>.<pid>.tmp` + `rename`).
- [ ] **Passo 4: rodar e ver passar.** Expected: PASS.
- [ ] **Passo 5: commit.** `refactor(daemon): arquivo compartilhado de projetos e contas`

### Tarefa 3.2: modo compartilhado no daemon

**Files:**
- Modify: `src/daemon/main.ts` (lê `GT_SHARED`, `GT_DEV`, `GT_DEV_ROOT`), `src/daemon/daemon.ts` (opção `shared`; projetos e contas pela loja), `src/daemon/projects.ts` (recarregar a lista), `resources/remote-prepare.sh` (passa `GT_SHARED=$G`), `src/shared/types.ts` (`AppState.shared`), `src/renderer/src/flows.ts` e `src/renderer/src/components/AgentsPanel.tsx` (textos de remoção)
- Test: `tests/daemon/daemon.test.ts`, `tests/renderer/shared-texts.test.ts`, `tests/main/remote-prepare.test.ts`

**Interfaces:**
- Consumes: `SharedStore` (3.1).
- Produces:

```ts
// DaemonOptions
shared?: { file: string; dev: string; devRoot: string } // main.ts monta com GT_SHARED/compartilhado.json, GT_DEV, GT_DEV_ROOT (apelido validado por DEV_NAME_RE)
// AppState
shared: { dev: string } | null
// ProjectRegistry
replace(configs: ProjectConfig[]): void // troca a lista (vinda de outro dev) e atualiza as worktrees dos novos
// src/renderer/src/flows.ts
export function removeProjectText(name: string, shared: boolean): { message: string; detail: string }
export function removeAccountText(name: string, shared: boolean): { message: string; detail: string }
```

- No modo compartilhado, `persisted.projects` e `persisted.accounts` deixam de ser a fonte: `project.add/remove/setAccount/setColor` e `accounts.save` passam por `store.update`; o `onChange` da loja chama `registry.replace` e `changed()`. Os espaços do dev (`workspaces[].projectPaths`) continuam no `state.json` dele.
- Textos com `shared = true`: remover projeto → detalhe `Remove o projeto para todos os devs deste cliente.`; remover conta → `Remove a conta para todos os devs deste cliente.` (com `false`, os textos de hoje).

- [ ] **Passo 1: testes que falham.**

```ts
// tests/daemon/daemon.test.ts
it('dois devs no mesmo cliente veem o mesmo cadastro de projetos e contas', async () => {
  // dois boot() com homes diferentes e shared: { file: <tmp>/compartilhado.json, dev: 'a'|'b', devRoot: <tmp>/devs/a|b }
  // a: project.add(repo) → b.waitState(s => s.projects.some(p => p.path === repo.dir))
  // b: accounts.save([...]) → a.waitState(conta nova)
  // a: project.remove(repo) → some em b
})
it('sem GT_SHARED o cadastro continua no state.json', async () => {
  // boot() sem shared; project.add → state.json do home tem o projeto; nenhum compartilhado.json criado
})
it('estado informa o dev no modo compartilhado', async () => {
  // shared dev 'a' → state.shared toEqual({ dev: 'a' }); sem shared → null
})

// tests/renderer/shared-texts.test.ts
it('remoção avisa que vale para todos', () => {
  expect(removeProjectText('site', true).detail).toBe('Remove o projeto para todos os devs deste cliente.')
})

// tests/main/remote-prepare.test.ts
it('o daemon nasce com GT_SHARED', ...) // env.json do runtime falso: GT_SHARED === `${home}/.gerenciador-terminal`
```

- [ ] **Passo 2: rodar e ver falhar.** `npx vitest run tests/daemon/daemon.test.ts -t "dev|GT_SHARED|state.json" tests/renderer/shared-texts.test.ts tests/main/remote-prepare.test.ts`. Expected: FAIL nos novos.
- [ ] **Passo 3: implementar.**
- [ ] **Passo 4: suíte inteira e tipos.** `npm test && npm run typecheck`. Expected: tudo passa.
- [ ] **Passo 5: commit.** `feat(remoto): projetos e contas de um cliente valem para todos os devs conectados nele`

### Tarefa 3.3: worktree base do dev

**Files:**
- Create: `src/daemon/base-worktree.ts`
- Modify: `src/daemon/persist.ts` (`baseWorktrees`), `src/shared/protocol.ts` (`worktree.createBase`), `src/shared/rpc-timeouts.ts` (lento: 120 s), `src/daemon/daemon.ts`, `src/shared/types.ts` (`ProjectView.base`, `WorktreeView.common`), `src/renderer/src/sidebar-model.ts`, `src/renderer/src/components/Sidebar.tsx`, `src/renderer/src/components/NewSessionDialog.tsx`, `src/renderer/src/actions.ts` (confirmação na pasta comum)
- Test: `tests/daemon/base-worktree.test.ts`, `tests/renderer/sidebar-model.test.ts`

**Interfaces:**
- Produces:

```ts
// src/daemon/base-worktree.ts
export async function defaultBranch(projectPath: string): Promise<string> // 'origin/main' via origin/HEAD; senão a branch atual
export function basePath(devRoot: string, projectPath: string): string    // <devRoot>/<basename do projeto>
export async function createBase(o: { projectPath: string; dev: string; devRoot: string }): Promise<string> // caminho criado
// git worktree add -b <dev>/base <basePath> <defaultBranch>; se a branch <dev>/base existe: git worktree add <basePath> <dev>/base
// pasta já existe e é worktree do projeto: devolve sem mexer

// protocolo
| { t: 'worktree.createBase'; projectPath: string } // só no modo compartilhado; resposta { path }

// Persisted
baseWorktrees: Record<string, string> // projeto → caminho da base deste dev

// ProjectView: base: string | null; WorktreeView: common: boolean (a worktree principal no modo compartilhado)
```

- Interface: projeto sem base mostra a ação `Criar minha worktree base` no lugar das sessões; a pasta comum aparece como `⌂ pasta comum (<branch>)`; abrir sessão nela pede `Abrir sessão na pasta comum?` / `Ela é usada por todos os devs deste cliente. Trocar de branch aqui afeta todo mundo.` / `Abrir mesmo assim`; sessão nova sem pasta escolhida abre na base.

- [ ] **Passo 1: testes que falham:** com `makeRepo` (tests/helpers/repo.ts) e um `origin` local (clone de um repositório nu): `'cria a base na branch padrão do origin'` (caminho `<devRoot>/<repo>`, branch `a/base`, `HEAD` igual a `origin/main`); `'branch da base já existe'` (apaga a pasta e roda `git worktree prune`; `createBase` de novo funciona e usa a branch existente); `'base existente não é recriada'`; `'sem origin usa a branch atual'`. Sidebar: `'projeto sem base pede para criar'`; `'pasta comum marcada'`.
- [ ] **Passo 2: rodar e ver falhar.** `npx vitest run tests/daemon/base-worktree.test.ts tests/renderer/sidebar-model.test.ts`. Expected: FAIL.
- [ ] **Passo 3: implementar** (o caso do protocolo grava `baseWorktrees`, chama `registry.refresh` e `changed`).
- [ ] **Passo 4: suíte inteira e tipos.** Expected: tudo passa.
- [ ] **Passo 5: commit.** `feat(remoto): cada dev abre as sessões na própria worktree base, e a pasta comum pede confirmação`

### Tarefa 3.4: dono da worktree

**Files:**
- Create: `src/daemon/owners.ts`
- Modify: `src/daemon/persist.ts` (`ownedWorktrees`), `src/daemon/daemon.ts` (anotar na relocação de painel; `worktree.checkRemove` e `worktree.remove`), `src/shared/types.ts` (`WorktreeView.owner`), `src/renderer/src/sidebar-model.ts`, `src/renderer/src/components/Sidebar.tsx`
- Test: `tests/daemon/owners.test.ts`, `tests/daemon/daemon.test.ts`, `tests/renderer/sidebar-model.test.ts`

**Interfaces:**
- Produces:

```ts
// src/daemon/owners.ts
export type Owner = 'me' | 'other' | 'common'
export function ownerOf(o: { path: string; isMain: boolean; devRoot: string; owned: ReadonlySet<string> }): Owner
export function shouldClaim(o: { path: string; isMain: boolean; devRoot: string; owned: ReadonlySet<string> }): boolean // não principal, fora do devRoot, ainda não anotada

// WorktreeView: owner: Owner | null (null fora do modo compartilhado)
// src/renderer/src/sidebar-model.ts
export function groupByOwner(ws: WorktreeItem[]): { common: WorktreeItem | null; mine: WorktreeItem[]; others: WorktreeItem[] }
```

- Anotação: quando um painel deste daemon passa a estar numa worktree (o mesmo ponto onde o painel é realocado hoje), `shouldClaim` → acrescenta a `ownedWorktrees` e grava.
- Erro de remoção: `essa worktree é de outro dev; só quem a criou pode removê-la`.
- Sidebar: `Minhas`, `De outros devs (<n>)` recolhido por padrão e sem ação de remover.

- [ ] **Passo 1: testes que falham:** `ownerOf`: principal → `common`; dentro do `devRoot` → `me`; anotada → `me`; resto → `other`. `shouldClaim`: verdadeiro só para fora do `devRoot`, não principal, não anotada. Daemon: `'worktree vista primeiro numa sessão minha é minha'` (painel do dev `a` abre numa worktree criada à mão dentro do clone → no estado de `a` ela é `me`; no de `b`, `other`); `'worktree.remove recusa a de outro dev'` (o texto exato). Sidebar: `groupByOwner` separa os três grupos na ordem comum, minhas, outros.
- [ ] **Passo 2: rodar e ver falhar.** Expected: FAIL.
- [ ] **Passo 3: implementar.**
- [ ] **Passo 4: suíte inteira e tipos.** Expected: tudo passa.
- [ ] **Passo 5: commit.** `feat(remoto): a sidebar separa as suas worktrees das de outros devs, e ninguém remove a worktree de outro`

### Tarefa 3.5: contratados no modo compartilhado

**Files:**
- Modify: `src/daemon/daemon.ts` (`hire`)
- Test: `tests/daemon/daemon.test.ts`

**Interfaces:**
- Consumes: `shared.devRoot` (3.2), `ownedWorktrees` (3.4).
- No modo compartilhado, a pasta pai das worktrees de `contratar_dev` é `path.join(devRoot, `${path.basename(project)}.wt`)` (criada se faltar), e a worktree nova entra em `ownedWorktrees`. Fora dele, `<projeto>/.claude/worktrees` como hoje.

- [ ] **Passo 1: testes que falham:** `'contratar no modo compartilhado cria a worktree em devs/<apelido>/<repo>.wt'` (o `cwd` do painel contratado começa com `<devRoot>/<repo>.wt/` e o dono é `me`); `'fora do modo compartilhado continua em .claude/worktrees'` (o teste de contratar existente segue passando).
- [ ] **Passo 2: rodar e ver falhar.** Expected: FAIL no novo.
- [ ] **Passo 3: implementar.**
- [ ] **Passo 4: suíte inteira e tipos.** Expected: tudo passa.
- [ ] **Passo 5: commit.** `feat(remoto): devs contratados numa máquina compartilhada ganham worktree na pasta de quem os contratou`

### Tarefa 3.6: de ponta a ponta

**Files:** nenhum novo (resultado em `docs/superpowers/specs/2026-12-04-maquina-remota-validacao.md`, seção "Fase 3 na prática").

- [ ] **Passo 1: bancada com dois devs.** Dois apps de teste (`~/.gtt` apelido `teste`, `~/.gtu` apelido `outro`) no mesmo cliente `gt`, com runtime de desenvolvimento. Um clone em `~/repos/site` com `origin`. Conferir: o projeto cadastrado por um aparece no outro; cada um cria a própria base (`~/devs/teste/site`, `~/devs/outro/site`); a sidebar de cada um mostra a base do outro em "De outros devs"; remover a worktree do outro é recusado; contratar um dev pelo MCP cria em `~/devs/<apelido>/site.wt/`.
- [ ] **Passo 2: onde o Claude cria as worktrees dele.** Numa sessão do Claude na base, pedir para criar uma worktree (ou usar `claude --worktree` se a versão tiver) e registrar onde caiu e de quem ela ficou na sidebar dos dois. Se cair dentro da pasta comum, confirmar que ficou como `me` só para quem a criou.
- [ ] **Passo 3: máquina real**, só com a autorização do usuário: o mesmo do passo 1 com o `web01` e apelidos `misael` e `teste`, sem tocar no app de desktop de lá (conferir o pid antes e depois) e apagando `devs/teste`, `~/devs/teste` e as worktrees criadas no fim.
- [ ] **Passo 4: limpeza** (Global Constraints) e `derrubar.sh`.
- [ ] **Passo 5: commit.** `docs(remoto): fase 3 testada na bancada e na máquina`
- [ ] **Passo 6: relatar** ao usuário e perguntar sobre o lançamento.
