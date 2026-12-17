import { DEFAULT_SETTINGS } from '../../src/shared/settings'
import { describe, expect, it } from 'vitest'
import { buildSidebar, sessionLabel, splitWorktrees } from '../../src/renderer/src/sidebar-model'
import type { AppState, PaneView } from '../../src/shared/types'

const pane = (id: string, over: Partial<PaneView>): PaneView => ({ id, seq: Number(id.slice(1)), cwd: '/r/api', alive: true, exitCode: null, name: null, color: null, agentHooksMissing: false, leader: false, createdBy: null, accountId: null, claude: null, projectPath: '/r/api', worktreePath: '/r/api', ...over })
const claude = (status: 'working' | 'needs-you' | 'idle', title: string | null = null) => ({ sessionId: 's', agent: 'claude' as const, status, statusSince: 0, title, transcriptPath: null })

const app: AppState = {
  protocolVersion: 1, workspaceId: 'principal', workspaces: [], floating: [], askOnCloseWindow: true, userHome: '/u', accounts: [], resumable: [], hookWarnings: [], settings: DEFAULT_SETTINGS, usage: [], usageHints: {}, filePanes: {}, layout: { tabs: [], activeTabId: null },
  projects: [{
    path: '/r/api', name: 'api', defaultAccountId: null, error: null, fetchError: null, conflicts: null,
    worktrees: [
      { path: '/r/api', head: null, branch: 'main', isMain: true, locked: false, prunable: false, git: null },
      { path: '/r/api/wt/x', head: null, branch: 'x', isMain: false, locked: false, prunable: false, git: null },
    ],
  }],
  panes: [
    pane('p1', { claude: claude('working', 'Refatorar auth') }),
    pane('p2', { claude: claude('needs-you') }),
    pane('p3', {}),
    pane('p4', { projectPath: null, worktreePath: null, cwd: '/tmp' }),
  ],
}

describe('buildSidebar', () => {
  it('agrupa sessões por worktree, resume estados e separa as de fora', () => {
    const m = buildSidebar(app)
    const [main, x] = m.projects[0].worktrees
    expect(main.sessions.map((s) => [s.paneId, s.label, s.status])).toEqual([
      ['p1', 'Refatorar auth', 'working'],
      ['p2', 'sessão 2', 'needs-you'],
      ['p3', 'terminal 3', 'shell'],
    ])
    expect(x).toMatchObject({ label: 'x', sessions: [] })
    expect(m.projects[0].summary).toEqual({ working: 1, needsYou: 1, yourTurn: 0, idle: 0 })
    expect(m.outside.map((s) => s.paneId)).toEqual(['p4'])
  })

  it('número da sessão: separado quando o rótulo é nome ou título; null quando o rótulo já o mostra', () => {
    expect(buildSidebar(app).projects[0].worktrees[0].sessions.map((s) => s.number)).toEqual([1, null, null])
    const named = { ...app, panes: [pane('p13', { name: 'checkout', claude: claude('idle') }), pane('p14', { name: 'x', alive: false })] }
    expect(buildSidebar(named).projects[0].worktrees[0].sessions.map((s) => [s.label, s.number])).toEqual([['checkout', 13], ['encerrado 14', null]])
  })

  it('rótulo de painel encerrado', () => {
    expect(sessionLabel(pane('p7', { alive: false }))).toBe('encerrado 7')
  })
  it('nome dado pelo usuário vence o título', () => {
    expect(sessionLabel(pane('p8', { name: 'revisão', claude: claude('idle', 'Título') }))).toBe('revisão')
  })

  it('projeto leva a própria cor para a sidebar (null quando não tem)', () => {
    expect(buildSidebar(app).projects[0].color).toBeNull()
    const pintado = { ...app, projects: [{ ...app.projects[0], color: '#a855f7' }] }
    expect(buildSidebar(pintado).projects[0].color).toBe('#a855f7')
  })
})

describe('splitWorktrees', () => {
  const wt = (path: string, over: Record<string, unknown> = {}) => ({ path, label: path, isMain: false, branch: null, git: null, prunable: false, sessions: [], ...over })
  it('à vista: principal, com sessão ou em conflito; recolhidas: sem sessão e apagadas', () => {
    const list = [wt('main', { isMain: true }), wt('dev1'), wt('dev2', { sessions: [{ paneId: 'p' }] }), wt('velha', { prunable: true }), wt('gate')]
    const r = splitWorktrees(list as never, new Set(['gate']))
    expect(r.visible.map((w) => w.path)).toEqual(['main', 'dev2', 'gate'])
    expect(r.hidden.map((w) => w.path)).toEqual(['dev1', 'velha'])
  })
  it('flutuante: ⧉ em vez de oculta', () => {
    const m = buildSidebar({ ...app, floating: ['p3'] })
    const main = m.projects[0].worktrees[0]
    expect(main.sessions.find((s) => s.paneId === 'p3')).toMatchObject({ floating: true, hidden: false })
    expect(main.sessions.find((s) => s.paneId === 'p1')).toMatchObject({ floating: false, hidden: true })
  })
})

describe('sidebar com sessão hibernada', () => {
  it('sessão hibernada aparece como 💤 e não entra no resumo de atenção', () => {
    const m = buildSidebar({ ...app, panes: [pane('p1', { hibernated: { since: 0, title: null } })] })
    expect(m.projects[0].worktrees[0].sessions[0].status).toBe('hibernated')
    expect(m.projects[0].summary).toEqual({ working: 0, needsYou: 0, yourTurn: 0, idle: 0 })
  })
})

describe('rótulo de sessão hibernada', () => {
  it('mantém o título da conversa', () => {
    expect(sessionLabel(pane('p7', { hibernated: { since: 0, title: 'Refatorar auth' } }))).toBe('Refatorar auth')
    expect(sessionLabel(pane('p8', { hibernated: { since: 0, title: null } }))).toBe('sessão 8')
  })
})
