# Conexões SSH na tela de abrir — plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** a tela "Reabrir espaços de trabalho" lista e abre também as conexões SSH cadastradas.

**Architecture:** o processo principal conta locais + conexões para decidir a tela e devolve as conexões por um IPC; o renderer junta as linhas; "Abrir" manda ids locais e ids de conexão para o principal, que abre os espaços e conecta como o `reopenRemotes` já faz.

**Tech Stack:** Electron, React, TypeScript, vitest.

**Spec:** `docs/superpowers/specs/2026-12-08-conexoes-na-tela-de-abrir-design.md`

## Global Constraints

- Windows: nenhuma linha remota (`remoteSupported(process.platform)`).
- Marcadas = espaços com `open`, conexões no `open` do `remotos.json`.
- Com a tela aberta no início, `reopenRemotes()` não roda.
- Textos em português; commits semânticos em português.

## Review Focus

1. Só 1 espaço local e nenhuma conexão: abre direto, como hoje. Teste: Tarefa 1.
2. 1 espaço + 1 conexão: mostra a tela. Teste: Tarefa 1.
3. Conexão que falha ao abrir pela tela: abre a janela de conectar com o erro (mesmo `catch` do `reopenRemotes`).
4. Conexão já conectada marcada de novo: `connectRemoteId` só foca a janela (comportamento existente).
5. Cadastro sem clientes ou `remotos.json` ausente: lista vazia, sem erro. Teste: Tarefa 1 (`allConns`).

---

### Tarefa 1: decidir a tela e listar conexões (principal)

**Files:** Modify `src/main/workspaces-model.ts`, `src/main/remote/config.ts`, `src/main/index.ts`, `src/shared/bridge.ts`, `src/preload/index.ts`; Test `tests/main/workspaces-model.test.ts`, `tests/main/remote-config.test.ts`

**Interfaces (produz):**
- `decideStartup(list: WorkspaceSummary[], remotes = 0)` — tela com `list.length + remotes >= 2`.
- `allConns(r: RemotesFile): Conn[]` — uma por cliente de cada máquina, na ordem do cadastro.
- `GtApi.remotes.list(): Promise<{ id: string; label: string; open: boolean }[]>` (IPC `gt:remotes:list`; `[]` no Windows).
- `GtApi.openWorkspaces(ids: string[], remoteIds?: string[])` — conecta cada id com `connectRemoteId(id).catch(() => connectRemote(conn))`.
- `GtApi.remotes.openConnect(): Promise<void>` (IPC `gt:remotes:openConnect` → `connectRemote()`).
- `startup()` devolve `'chooser' | 'direct'`; no `whenReady`, `reopenRemotes()` só roda com `'direct'`.

- [ ] Testes: `decideStartup([ws('a')], 1)` → chooser; `decideStartup([ws('a')], 0)` → direto; `allConns` com 2 máquinas (1 e 2 clientes) → 3 conexões com os ids de `connId`.
- [ ] Ver falhar, implementar, suíte e tipos, commit.

### Tarefa 2: linhas remotas na tela (renderer)

**Files:** Modify `src/renderer/src/workspaces-model.ts`, `src/renderer/src/components/ReopenWorkspaces.tsx`; Test `tests/renderer/workspaces-model.test.ts`

**Interfaces (produz):** `ReopenRow` ganha `remote?: boolean`; `remoteRows(list: { id: string; label: string; open: boolean }[]): ReopenRow[]` com `detail: 'remoto'`.

- [ ] Teste: `remoteRows([{ id: 'x', label: 'weboption · web01', open: true }])` → `[{ id: 'x', name: 'weboption · web01', checked: true, detail: 'remoto', remote: true }]`.
- [ ] Tela: carrega `workspace.list` e `remotes.list` juntos; "Abrir" separa ids locais e remotos; link "Nova conexão…" (só se houver `remotes`, ou seja fora do Windows → usar `window.gt.platform !== 'win32'`).
- [ ] Conferir no app de teste (`~/.gtt`, `open` vazio) que a linha aparece; suíte; commit.
