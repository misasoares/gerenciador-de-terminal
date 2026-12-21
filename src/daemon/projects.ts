import fs from 'node:fs'
import path from 'node:path'
import type { ProjectConfig, WorktreeInfo } from '../shared/types'
import { gitBackground } from './git/run'
import { findWorktree, gitToplevel, listWorktrees, type Location } from './resolve'

/** o que o git guarda de cada worktree ligada: muda quando uma é criada ou removida */
interface WorktreeWatch {
  common: string
  sig: string
  watchers: fs.FSWatcher[]
  timer: NodeJS.Timeout | null
}

export class ProjectRegistry {
  private wts = new Map<string, WorktreeInfo[]>()
  private errors = new Map<string, string | null>()
  private watches = new Map<string, WorktreeWatch>()
  private watching = false

  constructor(private configs: ProjectConfig[], private onChange: () => void) {}

  list(): ProjectConfig[] {
    return this.configs
  }

  get(p: string): ProjectConfig | undefined {
    return this.configs.find((c) => c.path === p)
  }

  worktrees(p: string): WorktreeInfo[] {
    return this.wts.get(p) ?? []
  }

  error(p: string): string | null {
    return this.errors.get(p) ?? null
  }

  allWorktreePaths(): string[] {
    return this.configs.flatMap((c) => this.worktrees(c.path).filter((w) => !w.prunable).map((w) => w.path))
  }

  async add(dir: string, defaultAccountId: string | null): Promise<ProjectConfig> {
    const r = await listWorktrees(dir)
    if (!r.ok) throw new Error(`não é um repositório git: ${dir}`)
    const main = r.worktrees[0].path
    const existing = this.get(main)
    if (existing) return existing
    const cfg: ProjectConfig = { path: main, name: path.basename(main), defaultAccountId }
    this.configs.push(cfg)
    this.wts.set(main, r.worktrees)
    this.errors.set(main, null)
    // relista ao começar a vigiar: pega worktree criada entre o list acima e o watcher ficar pronto
    if (this.watching) void this.watch(main).then(() => this.refresh(main))
    this.onChange()
    return cfg
  }

  remove(p: string): void {
    this.configs = this.configs.filter((c) => c.path !== p)
    this.wts.delete(p)
    this.errors.delete(p)
    this.unwatch(p)
    this.onChange()
  }

  setAccount(p: string, accountId: string | null): void {
    const c = this.get(p)
    if (!c) throw new Error(`projeto não encontrado: ${p}`)
    c.defaultAccountId = accountId
    this.onChange()
  }

  setColor(p: string, color: string | null): void {
    if (color !== null && !/^#[0-9a-fA-F]{6}$/.test(color)) throw new Error(`cor inválida: ${color}`)
    const c = this.get(p)
    if (!c) throw new Error(`projeto não encontrado: ${p}`)
    c.color = color
    this.onChange()
  }

  async refresh(p: string): Promise<void> {
    const r = await listWorktrees(p)
    const before = JSON.stringify([this.wts.get(p) ?? null, this.errors.get(p) ?? null])
    if (r.ok) {
      this.wts.set(p, r.worktrees)
      this.errors.set(p, null)
    } else {
      this.errors.set(p, r.error)
    }
    if (JSON.stringify([this.wts.get(p) ?? null, this.errors.get(p) ?? null]) !== before) this.onChange()
  }

  async refreshAll(): Promise<void> {
    await Promise.all(this.configs.map((c) => this.refresh(c.path)))
  }

  /**
   * worktree criada/removida por fora (Claude, subagente, git na mão) entra e sai da lista sem polling:
   * vigia a pasta comum do git e a .git/worktrees, e só roda `git worktree list` quando o conteúdo dela muda
   */
  watchAll(): void {
    this.watching = true
    for (const c of this.configs) void this.watch(c.path)
  }

  stop(): void {
    this.watching = false
    for (const p of [...this.watches.keys()]) this.unwatch(p)
  }

  private async watch(p: string): Promise<void> {
    if (this.watches.has(p)) return
    const r = await gitBackground(p, ['rev-parse', '--git-common-dir'])
    if (!r.ok || !this.watching || this.watches.has(p) || !this.get(p)) return
    const common = path.resolve(p, r.stdout.trim())
    const w: WorktreeWatch = { common, sig: this.sig(common), watchers: [], timer: null }
    this.watches.set(p, w)
    this.attach(p, w)
  }

  private unwatch(p: string): void {
    const w = this.watches.get(p)
    if (!w) return
    for (const x of w.watchers) x.close()
    if (w.timer) clearTimeout(w.timer)
    this.watches.delete(p)
  }

  /** a pasta comum (para ver .git/worktrees nascer ou sumir) e a própria .git/worktrees, se existir */
  private attach(p: string, w: WorktreeWatch): void {
    for (const x of w.watchers) x.close()
    w.watchers = []
    for (const dir of [w.common, path.join(w.common, 'worktrees')]) {
      try {
        const x = fs.watch(dir, () => this.changed(p, w))
        x.on('error', () => {})
        w.watchers.push(x)
      } catch {
        // .git/worktrees ainda não existe: o watcher da pasta comum avisa quando nascer
      }
    }
  }

  private changed(p: string, w: WorktreeWatch): void {
    if (w.timer) clearTimeout(w.timer)
    w.timer = setTimeout(() => {
      w.timer = null
      if (this.watches.get(p) !== w) return
      // a pasta comum muda a cada git na worktree principal: só o readdir, sem processo, decide se relista
      const sig = this.sig(w.common)
      if (sig === w.sig) return
      w.sig = sig
      this.attach(p, w)
      void this.refresh(p)
    }, 300)
  }

  private sig(common: string): string {
    try {
      return fs.readdirSync(path.join(common, 'worktrees')).sort().join('\0')
    } catch {
      return ''
    }
  }

  async locate(cwd: string): Promise<Location | null> {
    const top = await gitToplevel(cwd)
    if (!top) return null
    const hit = findWorktree(this.view(), top)
    if (hit) return hit
    // worktree nova (o Claude acabou de criar): a lista em cache está velha
    const r = await listWorktrees(top)
    if (!r.ok) return null
    const main = r.worktrees[0].path
    if (!this.get(main)) return null
    this.wts.set(main, r.worktrees)
    this.onChange()
    return findWorktree(this.view(), top)
  }

  private view(): { path: string; worktrees: WorktreeInfo[] }[] {
    return this.configs.map((c) => ({ path: c.path, worktrees: this.worktrees(c.path) }))
  }
}
