import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, nativeImage, nativeTheme, Notification, powerMonitor, session, shell, systemPreferences } from 'electron'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { ClientRequest } from '../shared/protocol'
import type { ConfirmOptions, MenuItemSpec, WorkspaceCommand, MicAllow } from '../shared/bridge'
import type { WorkspaceSummary } from '../shared/types'
import { DaemonLink } from './daemon-link'
import { buildMenu } from './menu'
import { dockTemplate } from './menu-template'
import { platformOf, resolveBindings, type Bindings } from '../shared/keybindings'
import { NotifyKeeper } from './notify-keeper'
import { loadRenderer, WindowManager } from './windows'
import { RpcClient } from '../shared/rpc-client'
import { remoteSupported, type ConnState, type RemoteInfo, type RemotesFile } from '../shared/remote'
import { allConns, connLabel, connPaths, DEV_NAME_RE, findConn, loadRemotes, removeRemote, saveRemotes, type Conn } from './remote/config'
import { backoffMs, RemoteConnection } from './remote/connection'
import { pastePlan, UPLOAD_MAX_BYTES } from './remote/upload'
import { openRemote } from './remote/session'
import { systemSsh } from './remote/ssh'
import { Contexts, type DaemonContext } from './contexts'
import { MicAuth } from './mic-auth'
import { allowPermission } from './mic-permission'
import { RecadoAuth } from './recados/auth'
import { RecadoBridge } from './recados/bridge'
import { mergeHistory, type RecadosView } from '../shared/recados-history'
import type { RecadoRecord } from '../shared/recados'
import { LOCAL_NAMES, namesOf, peerOf, relayHandler } from './recados/wire-up'
import { handleMediaProtocol, registerMediaScheme } from './media-protocol'
import { readWindowBg, readWindowDesktop, writeWindowBg, writeWindowDesktop } from './window-bg'
import { fitWidth, listBackgrounds, removeBackground, userBgName } from './backgrounds'
import { badgeTotal, busySessions, decideStartup, openAfterUpdate } from './workspaces-model'
import { Updater } from './updater/updater'
import { canWriteTarget, createInstallTrigger, installTarget, runInstall, waitSocketGone } from './updater/install'
import { clearAfterUpdate, markStarted, openThenConfirm, readAfterUpdate } from './updater/after-update'

// Windows: mesma identidade do atalho do instalador, senão a barra de tarefas agrupa como "Electron"
if (process.platform === 'win32') app.setAppUserModelId('dev.misasoares.gerenciador-terminal')

const notifications = new NotifyKeeper()
const platform = platformOf(process.platform)
/** atalhos em vigor; o renderer manda os resolvidos pelas preferências (gt:keybindings) */
let bindings: Bindings = resolveBindings(platform, {})

const home = process.env.GT_HOME ?? path.join(os.homedir(), '.gerenciador-terminal')
const socketPath = path.join(home, 'daemon.sock')
const daemonScript = path.join(__dirname, 'daemon.js')

/** chave do que aparece nos menus (nome e aberto); sessões mudando não remontam o menu */
let menuKey = ''

// conexão de serviço: sem espaço; lista/cria espaços, atende a tela de reabrir e recebe o resumo de todos
const onLocalRelay = relayHandler('local', () => recados, () => service)
const service: DaemonLink = new DaemonLink({
  socketPath,
  daemonScript,
  relay: true,
  onEvent: (e) => {
    onLocalRelay(e)
    if (e.t === 'usage.alert') showUsageAlert(e.text)
    else if (e.t === 'state') onSummary(e.state.workspaces, e.state.askOnCloseWindow)
  },
})

const manager = new WindowManager({
  makeLink: (workspaceId, onEvent) => new DaemonLink({ socketPath, daemonScript, workspaceId, onEvent }),
  remote: null,
  service,
  quitOnLastClose: platform !== 'mac',
  otherWindows: () => contexts.remotes().reduce((n, c) => n + c.manager.windows().length, 0),
  quit: () => app.quit(),
  notifications,
})
/** um contexto por daemon: o local (sempre) e um por conexão remota aberta */
const contexts: Contexts = new Contexts({ key: 'local', label: null, service, manager, remote: null, summary: [], recado: LOCAL_NAMES })

/** quem pode mandar recado a quem, entre conexões */
const recadoAuth = new RecadoAuth(path.join(home, 'recados.json'))
const micAuth = new MicAuth(path.join(home, 'microfone.json'))
const recados = new RecadoBridge({
  peers: () => contexts.all().map(peerOf),
  known: () => allConns(loadRemotes(path.join(home, 'remotos.json'))).filter((c) => !contexts.get(c.id)).map(namesOf),
  auth: recadoAuth,
  confirm: async ({ de, para, sessao, texto, signal }) => {
    const r = await dialog.showMessageBox({
      type: 'question',
      message: `${de} quer mandar recados para ${para}. Permitir sempre?`,
      detail: `${sessao ? `Sessão: ${sessao}\n\n` : ''}${texto.length > 300 ? `${texto.slice(0, 300)}…` : texto}\n\nDepois disso, os recados de ${de} para ${para} entram sem perguntar.`,
      buttons: ['Permitir sempre', 'Não permitir'],
      defaultId: 1,
      cancelId: 1,
      signal,
    })
    return r.response === 0
  },
})

/** contexto da janela que mandou o IPC */
const ctxOf = (e: Electron.IpcMainEvent | Electron.IpcMainInvokeEvent): DaemonContext => contexts.ofEvent(e)

/** fundo do último tema: a primeira janela da abertura já nasce na cor certa (sem retângulo escuro no Claro) */
const windowBgFile = path.join(home, 'window-bg')
manager.background = readWindowBg(windowBgFile)
const windowDesktopFile = path.join(home, 'window-desktop')
manager.desktop = readWindowDesktop(windowDesktopFile)

const updatesDir = path.join(home, 'updates')
const updateTarget = installTarget(process.platform, process.execPath, process.env.APPIMAGE)
const updater = new Updater({
  current: app.getVersion(),
  platform: process.platform,
  arch: process.arch,
  appImage: !!process.env.APPIMAGE,
  updatesDir,
  apiUrl: process.env.GT_UPDATE_URL ?? 'https://api.github.com/repos/misasoares/gerenciador-de-terminal/releases/latest',
  fetch: (url, init) => fetch(url, init),
  canWrite: () => !!updateTarget && canWriteTarget(updateTarget),
  onStatus: (s) => {
    for (const c of contexts.all()) c.manager.broadcast('gt:update', s)
  },
})
/** janela do último clique em "Atualizar": o diálogo de confirmação abre nela */
let updateClickWin: BrowserWindow | undefined

/** botão "Atualizar": confirma se há sessões trabalhando; o daemon salva as sessões e o script troca a versão */
const installUpdate = createInstallTrigger({
  ready: () => (updateTarget ? updater.ready : null),
  busy: () => busySessions(manager.summary),
  confirm: async (busy, version) => {
    const w = updateClickWin
    const opts = {
      type: 'question' as const,
      message: `Atualizar para ${version}?`,
      detail: `${busy === 1 ? '1 sessão está trabalhando' : `${busy} sessões estão trabalhando`}. Elas param agora e são retomadas na nova versão.`,
      buttons: ['Atualizar', 'Cancelar'],
      defaultId: 1,
      cancelId: 1,
    }
    const r = w ? await dialog.showMessageBox(w, opts) : await dialog.showMessageBox(opts)
    return r.response === 0
  },
  run: (ready) =>
    runInstall({
      updatesDir,
      stateFile: path.join(home, 'state.json'),
      helperSource: path.join(process.resourcesPath, process.platform === 'win32' ? 'update-helper.ps1' : 'update-helper.sh'),
      from: app.getVersion(),
      ready,
      target: updateTarget!,
      appPid: process.pid,
      env: process.env,
      // como no "Encerrar tudo": as janelas soltam o daemon antes (senão reconectariam e subiriam outro)
      stopDaemon: async () => {
        manager.quitting = true
        manager.detachAll()
        await service.shutdownDaemon(false)
        if (!(await waitSocketGone(socketPath, 10_000))) console.error('atualização: o daemon não encerrou em 10 s; seguindo')
      },
      spawnDetached: (cmd, args, env) => spawn(cmd, args, { detached: true, stdio: 'ignore', env, windowsHide: true }).unref(),
      quit: () => app.quit(),
    }),
})

/** renderers das janelas de espaço que já carregaram o estado (gt:rendererReady) */
const readyRenderers = new Set<number>()
let renderWaiters: (() => void)[] = []
function renderersReady(): Promise<void> {
  return new Promise((resolve) => {
    const check = (): void => {
      if (manager.workspaceContentIds().every((id) => readyRenderers.has(id))) resolve()
      else renderWaiters.push(check)
    }
    check()
  })
}

/** primeira abertura na versão nova: reabre os espaços abertos direto e cada janela retoma as sessões */
async function startupAfterUpdate(version: string): Promise<void> {
  const list = await service.request<WorkspaceSummary[]>({ t: 'workspace.list' })
  manager.summary = list
  manager.afterUpdate = version
  try {
    await openThenConfirm({ ids: openAfterUpdate(list), open: (id) => manager.open(id), rendered: renderersReady, confirm: () => markStarted(updatesDir, version) })
  } finally {
    manager.afterUpdate = null
  }
}

function onSummary(list: WorkspaceSummary[], askOnClose: boolean, ctx: DaemonContext = contexts.local): void {
  ctx.summary = list
  ctx.manager.summary = list
  ctx.manager.syncFloats(list)
  ctx.manager.askOnClose = askOnClose
  // o badge do Dock soma o local e todas as conexões remotas
  app.dock?.setBadge(badgeTotal(contexts.all().flatMap((c) => c.summary)))
  const key = JSON.stringify(contexts.all().map((c) => [c.key, c.summary.map((w) => [w.id, w.name, w.open])]))
  if (key !== menuKey) {
    menuKey = key
    applyMenu()
  }
}

/** ação de menu para a janela em foco, no contexto dela */
function sendMenu(action: string): boolean {
  return contexts.ofWindow(BrowserWindow.getFocusedWindow()).manager.sendMenu(action) || manager.sendMenu(action)
}

function newWorkspace(): void {
  // o nome é pedido num modal do renderer; sem janela nenhuma, a tela de reabrir tem o "Novo espaço"
  if (!sendMenu('new-workspace')) manager.openChooser()
}

function openWorkspace(id: string): void {
  void manager.open(id).catch(showOpenError)
}

function applyMenu(): void {
  Menu.setApplicationMenu(
    buildMenu({
      send: (a) => (a === 'new-workspace' ? newWorkspace() : void sendMenu(a)),
      quitAll: () => void quitAll(),
      platform,
      bindings,
      workspaces: manager.summary,
      openWorkspace,
      remoteGroups: contexts.remotes().map((c) => ({ key: c.key, label: c.label ?? c.key, workspaces: c.summary })),
      openRemoteWorkspace: (key, id) => void contexts.get(key)?.manager.open(id).catch(showOpenError),
      connectRemote: remoteSupported(process.platform) ? () => connectRemote() : undefined,
      disconnect: (key) => void disconnectRemote(key),
      openRecados,
    }),
  )
  app.dock?.setMenu(Menu.buildFromTemplate(dockTemplate({ workspaces: manager.summary, openWorkspace, newWorkspace })))
}

// ---- máquinas remotas ----

const remotesFile = path.join(home, 'remotos.json')
/** espera da versão (sessão trabalhando) de cada conexão aberta */
const versionWaits = new Map<string, () => void>()
/** última notícia de cada conexão: a janela de conectar recebe ao abrir */
const lastRemoteState = new Map<string, { state: ConnState; info: RemoteInfo }>()
let connectWin: BrowserWindow | null = null

function updateRemotes(fn: (r: RemotesFile) => RemotesFile): void {
  saveRemotes(remotesFile, fn(loadRemotes(remotesFile)))
}

/** "Conectar a uma máquina remota…"; com conn, abre já naquela conexão (o erro dela chega por remote.state) */
function connectRemote(conn?: Conn): void {
  if (connectWin && !connectWin.isDestroyed()) {
    connectWin.focus()
    return
  }
  const win = new BrowserWindow({
    width: 520,
    height: 440,
    title: 'Conectar a uma máquina remota',
    backgroundColor: manager.background,
    webPreferences: { preload: path.join(__dirname, '../preload/index.js'), sandbox: false },
  })
  connectWin = win
  win.on('page-title-updated', (ev) => ev.preventDefault())
  win.on('closed', () => {
    if (connectWin === win) connectWin = null
  })
  if (conn) {
    win.webContents.once('did-finish-load', () => {
      const last = lastRemoteState.get(conn.id)
      if (last && !win.isDestroyed()) win.webContents.send('gt:event', { t: 'remote.state', ...last })
    })
  }
  loadRenderer(win, { view: 'connect', ...(conn ? { m: conn.machine.id, c: conn.client.id } : {}) })
}

let recadosWin: BrowserWindow | null = null

/** janela "Recados entre conexões…" */
function openRecados(): void {
  if (recadosWin && !recadosWin.isDestroyed()) {
    recadosWin.focus()
    return
  }
  const win = new BrowserWindow({
    width: 640,
    height: 520,
    title: 'Recados entre conexões',
    backgroundColor: manager.background,
    webPreferences: { preload: path.join(__dirname, '../preload/index.js'), sandbox: false },
  })
  recadosWin = win
  win.on('page-title-updated', (ev) => ev.preventDefault())
  win.on('closed', () => {
    if (recadosWin === win) recadosWin = null
  })
  loadRenderer(win, { view: 'recados' })
}

ipcMain.handle('gt:recados:get', async (): Promise<RecadosView> => {
  const lists = await Promise.all(
    contexts.all().map(async (c) => ({ key: c.key, name: c.recado.name, records: await c.service.request<RecadoRecord[]>({ t: 'recado.list' }, 5000).catch(() => []) })),
  )
  const labels = new Map([['local', LOCAL_NAMES.label], ...allConns(loadRemotes(remotesFile)).map((c): [string, string] => [c.id, connLabel(c)])])
  const label = (key: string): string => labels.get(key) ?? key
  return { rows: mergeHistory(lists.map((l) => ({ ...l, records: l.records ?? [] }))), pares: recadoAuth.list().map((p) => ({ ...p, deNome: label(p.de), paraNome: label(p.para) })) }
})
ipcMain.handle('gt:recados:cancel', (_e, key: string, id: string) => contexts.get(key)?.service.request<boolean>({ t: 'recado.cancel', id }) ?? false)
ipcMain.handle('gt:recados:revoke', (_e, de: string, para: string) => recadoAuth.revoke(de, para))

/** daemon.shutdown no daemon da máquina e espera o novo (versão deste app) responder */
async function restartRemoteDaemon(ctx: DaemonContext): Promise<void> {
  if (!ctx.remote) return
  const wait = async (ok: () => boolean, ms: number) => {
    const end = Date.now() + ms
    while (!ok()) {
      if (Date.now() > end) throw new Error('o daemon da máquina não voltou')
      await new Promise((r) => setTimeout(r, 300))
    }
  }
  await ctx.service.shutdownDaemon(true)
  ctx.remote.invalidate()
  await wait(() => !ctx.service.connected, 10_000).catch(() => {})
  // a preparação pode baixar o app da versão nova
  await wait(() => ctx.service.connected, 10 * 60_000)
}

/** abre uma conexão remota: mestre ssh, daemon do dev na máquina, janelas dos espaços abertos de lá */
async function connectRemoteId(id: string): Promise<void> {
  if (!remoteSupported(process.platform)) throw new Error('conectar a uma máquina remota ainda não funciona no Windows')
  const existing = contexts.get(id)
  if (existing) {
    existing.manager.windows()[0]?.focus()
    return
  }
  const r = loadRemotes(remotesFile)
  const conn = findConn(r, id)
  if (!conn) throw new Error('conexão não cadastrada')
  if (!r.dev) throw new Error('falta o seu apelido')
  const paths = connPaths(home, id)
  const connection = new RemoteConnection({ conn, dev: r.dev, version: app.getVersion(), runtime: process.env.GT_REMOTE_RUNTIME ?? null, paths, ssh: systemSsh })
  const label = connLabel(conn)
  const info: RemoteInfo = { machine: conn.machine.name, user: conn.client.user, version: app.getVersion() }
  const linkOpts = {
    socketPath: paths.sock,
    daemonScript: '',
    connect: async () => RpcClient.connect(await connection.ensure()),
    mode: 'remote' as const,
    retryDelay: backoffMs,
    onAttemptFailed: () => connection.invalidate(),
  }
  const ctx: DaemonContext = { key: id, label, service: null as unknown as DaemonLink, manager: null as unknown as WindowManager, remote: connection, summary: [], recado: namesOf(conn) }
  const onRelay = relayHandler(id, () => recados, () => ctx.service)
  ctx.service = new DaemonLink({
    ...linkOpts,
    relay: true,
    onEvent: (e) => {
      onRelay(e)
      if (e.t === 'usage.alert') showUsageAlert(e.text)
      else if (e.t === 'state') onSummary(e.state.workspaces, e.state.askOnCloseWindow, ctx)
    },
  })
  ctx.manager = new WindowManager({
    makeLink: (workspaceId, onEvent) => new DaemonLink({ ...linkOpts, workspaceId, onEvent }),
    remote: { key: id, label },
    service: ctx.service,
    quitOnLastClose: false,
    quit: () => {},
    notifications,
    // fechou a última janela desta conexão: desconecta (as sessões seguem na máquina) e não reabre no próximo início
    onEmpty: () => void disconnectRemote(id),
  })
  ctx.manager.background = manager.background
  const stopState = connection.onState((state) => {
    const ev = { t: 'remote.state' as const, state, info }
    lastRemoteState.set(id, { state, info })
    ctx.manager.broadcastAll('gt:event', ev)
    if (connectWin && !connectWin.isDestroyed()) connectWin.webContents.send('gt:event', ev)
  })
  contexts.add(ctx)
  try {
    const waiting = await openRemote({
      start: () => ctx.service.start(),
      versionOk: () => ctx.service.versionOk !== false,
      versions: () => ({ remote: ctx.service.hello?.appVersion ?? '?', mine: app.getVersion() }),
      listWorkspaces: () => ctx.service.request<WorkspaceSummary[]>({ t: 'workspace.list' }),
      restartDaemon: () => restartRemoteDaemon(ctx),
      openWindow: (ws) => ctx.manager.open(ws),
      confirmRestart: async (_remote, mine) => {
        const res = await dialog.showMessageBox({
          type: 'question',
          message: `Reiniciar ${conn.client.name} na versão ${mine}?`,
          detail: 'Nenhuma sessão está trabalhando. As sessões fecham e voltam em Retomar.',
          buttons: ['Reiniciar', 'Agora não'],
          defaultId: 0,
          cancelId: 1,
        })
        return res.response === 0
      },
      setTimer: (fn, ms) => {
        const t = setTimeout(fn, ms)
        return () => clearTimeout(t)
      },
    })
    versionWaits.set(id, waiting.stop)
  } catch (e) {
    // a limpeza não pode mandar "desconectado" por cima do erro que a janela de conectar está mostrando
    stopState()
    ctx.manager.quitting = true
    for (const w of ctx.manager.windows()) w.destroy()
    ctx.manager.detachAll()
    ctx.service.close()
    await connection.disconnect().catch(() => {})
    contexts.remove(id)
    const st = connection.state
    throw new Error(st.s === 'error' ? `${st.kind}: ${st.detail}` : String(e instanceof Error ? e.message : e))
  }
  updateRemotes((x) => ({ ...x, open: [...new Set([...x.open, id])] }))
  applyMenu()
}

/** desconecta uma conexão remota: as janelas dela fecham e as sessões seguem na máquina */
async function disconnectRemote(key: string): Promise<void> {
  const c = contexts.get(key)
  if (!c?.remote) return
  contexts.remove(key)
  versionWaits.get(key)?.()
  versionWaits.delete(key)
  c.manager.quitting = true
  for (const w of c.manager.windows()) w.close()
  c.manager.detachAll()
  c.service.close()
  await c.remote.disconnect().catch(() => {})
  updateRemotes((x) => ({ ...x, open: x.open.filter((o) => o !== key) }))
  applyMenu()
}

ipcMain.handle('gt:remotes:get', () => loadRemotes(remotesFile))
ipcMain.handle('gt:remotes:save', (_e, r: RemotesFile) => {
  if (r.dev !== null && !DEV_NAME_RE.test(r.dev)) throw new Error('apelido inválido')
  // o apelido não muda depois de escolhido (é a pasta e o prefixo das branches na máquina)
  const cur = loadRemotes(remotesFile)
  saveRemotes(remotesFile, { ...r, dev: cur.dev ?? r.dev, open: cur.open })
})
ipcMain.handle('gt:remotes:remove', async (_e, machineId: string, clientId: string | null) => {
  // conexão aberta: fecha as janelas dela antes de sair do cadastro
  for (const id of removeRemote(loadRemotes(remotesFile), machineId, clientId).removed) {
    await disconnectRemote(id)
    lastRemoteState.delete(id)
    recadoAuth.forget(id)
    micAuth.forget(id)
  }
  updateRemotes((x) => removeRemote(x, machineId, clientId).next)
  return loadRemotes(remotesFile)
})
/** conexões com a pergunta do microfone na tela: insistir no espaço não abre outra */
const micAsking = new Set<string>()
ipcMain.handle('gt:mic:allow', async (e, ask: boolean): Promise<MicAllow> => {
  const ctx = ctxOf(e)
  if (process.platform !== 'darwin' || !ctx.remote) return 'unsupported'
  const saved = micAuth.get(ctx.key)
  if (saved === false) return 'denied'
  if (saved === null) {
    if (!ask) return 'ask'
    if (micAsking.has(ctx.key)) return 'denied'
    micAsking.add(ctx.key)
    try {
      const opts = {
        type: 'question' as const,
        message: `Permitir que as sessões de ${ctx.label} usem o microfone deste Mac?`,
        detail: 'Só enquanto você dita no painel em foco. Dá para desfazer em Conectar a uma máquina remota.',
        buttons: ['Permitir', 'Não permitir'],
        // quem está segurando o espaço não pode responder "Permitir" sem querer
        defaultId: 1,
        cancelId: 1,
      }
      const w = winOf(e)
      const shownAt = Date.now()
      const r = w ? await dialog.showMessageBox(w, opts) : await dialog.showMessageBox(opts)
      // a janela espera a tecla subir para perguntar; resposta rápida demais ainda é tecla, não escolha
      if (Date.now() - shownAt < 700) return 'denied'
      micAuth.set(ctx.key, r.response === 0)
      if (r.response !== 0) return 'denied'
    } finally {
      micAsking.delete(ctx.key)
    }
  }
  if (!(await systemPreferences.askForMediaAccess('microphone'))) return 'os-denied'
  return saved === null ? 'asked' : 'ok'
})
ipcMain.handle('gt:mic:get', (_e, id: string) => micAuth.get(id))
ipcMain.handle('gt:mic:forget', (_e, id: string) => micAuth.forget(id))
ipcMain.handle('gt:remotes:connect', (_e, id: string) => connectRemoteId(id))
ipcMain.handle('gt:remotes:list', () => {
  const open = new Set(loadRemotes(remotesFile).open)
  return chooserConns().map((c) => ({ id: c.id, label: connLabel(c), open: open.has(c.id) }))
})
ipcMain.handle('gt:remotes:openConnect', () => connectRemote())
ipcMain.handle('gt:remotes:disconnect', (_e, id: string) => disconnectRemote(id))
ipcMain.handle('gt:remotes:restartDaemon', (e) => restartRemoteDaemon(ctxOf(e)))

/** envia um arquivo do Mac para a máquina da janela; pasta e arquivo grande são recusados antes de ler */
async function uploadLocalFile(remote: RemoteConnection, p: string): Promise<string> {
  const st = await fs.promises.stat(p)
  if (st.isDirectory()) throw new Error(`${path.basename(p)}: pastas não são enviadas, só arquivos`)
  if (st.size > UPLOAD_MAX_BYTES) throw new Error(`${path.basename(p)}: arquivo maior que 50 MB`)
  return remote.upload(await fs.promises.readFile(p), path.basename(p))
}

/** um de cada vez: cada envio é uma sessão no mestre (o sshd limita ~10) e nomes iguais não colidem no mesmo milissegundo */
async function uploadAll(remote: RemoteConnection, paths: string[]): Promise<string[]> {
  const out: string[] = []
  for (const p of paths) out.push(await uploadLocalFile(remote, p))
  return out
}

ipcMain.handle('gt:remotes:paste', async (e) => {
  const remote = ctxOf(e).remote
  if (!remote) return { kind: 'text' }
  // Electron 44: só a API assíncrona; arquivo copiado no Finder chega como text/uri-list, print como image/png
  let uris: Blob | null, png: Blob | null, text: Blob | null
  try {
    const items = await clipboard.read()
    const blob = async (type: string): Promise<Blob | null> => {
      const it = items.find((i) => i.types.includes(type))
      return it ? ((await it.getType(type)) as Blob) : null
    }
    ;[uris, png, text] = await Promise.all([blob('text/uri-list'), blob('image/png'), blob('text/plain')])
  } catch {
    return { kind: 'text' } // leitura falhou: o colar de texto de sempre
  }
  const plan = pastePlan({ fileUrls: uris ? (await uris.text()).split(/\r?\n/) : [], hasImage: png !== null, text: text ? await text.text() : '' })
  if (plan.kind === 'files') return { kind: 'paths', paths: await uploadAll(remote, plan.paths) }
  if (plan.kind === 'image' && png) return { kind: 'paths', paths: [await remote.upload(Buffer.from(await png.arrayBuffer()), 'imagem.png')] }
  return { kind: 'text' }
})
ipcMain.handle('gt:remotes:upload', async (e, localPaths: string[]) => {
  const remote = ctxOf(e).remote
  if (!remote) throw new Error('esta janela não é de uma máquina remota')
  return uploadAll(remote, localPaths)
})

/** início do app: reabre em segundo plano as conexões que estavam abertas; erro abre a janela de conectar nela */
function reopenRemotes(): void {
  if (!remoteSupported(process.platform)) return
  const r = loadRemotes(remotesFile)
  for (const id of r.open) {
    const conn = findConn(r, id)
    if (!conn) continue
    void connectRemoteId(id).catch(() => connectRemote(conn))
  }
}

function showOpenError(e: unknown): void {
  dialog.showErrorBox('Gerenciador de Terminal', `Não foi possível abrir o espaço.\n\n${String(e)}`)
}

function showUsageAlert(text: string): void {
  if (!Notification.isSupported()) return
  const n = new Notification({ title: 'Uso do plano', body: text, silent: false })
  notifications.keep(n)
  n.on('click', () => {
    const w = BrowserWindow.getFocusedWindow() ?? manager.windows()[0]
    if (w) {
      w.show()
      w.focus()
    } else void startup().catch(showOpenError)
  })
  n.show()
}

/** 1 espaço abre direto; 2+ mostram a tela de reabrir */
/** conexões ssh que a tela de reabrir lista (nenhuma no Windows) */
function chooserConns(): Conn[] {
  return remoteSupported(process.platform) ? allConns(loadRemotes(remotesFile)) : []
}

/** 1 item (espaço ou conexão) abre direto; 2+ mostram a tela de reabrir, que passa a decidir as conexões */
async function startup(): Promise<'direct' | 'chooser'> {
  const list = await service.request<WorkspaceSummary[]>({ t: 'workspace.list' })
  manager.summary = list
  const d = decideStartup(list, chooserConns().length)
  if (d.kind === 'direct') await manager.open(d.id)
  else manager.openChooser()
  return d.kind
}

const winOf = (e: Electron.IpcMainInvokeEvent) => BrowserWindow.fromWebContents(e.sender) ?? undefined

ipcMain.handle('gt:request', (e, req: ClientRequest) => ctxOf(e).manager.linkFor(e).request(req))
ipcMain.on('gt:send', (e, req: ClientRequest) => ctxOf(e).manager.linkFor(e).send(req))
ipcMain.handle('gt:pickFolder', async (e) => {
  const w = winOf(e)
  const r = w ? await dialog.showOpenDialog(w, { properties: ['openDirectory'] }) : await dialog.showOpenDialog({ properties: ['openDirectory'] })
  return r.canceled ? null : r.filePaths[0]
})
ipcMain.handle('gt:confirm', async (e, o: ConfirmOptions) => {
  const opts = {
    type: 'warning' as const,
    message: o.message,
    detail: o.detail,
    buttons: [o.confirmLabel ?? 'Confirmar', 'Cancelar'],
    defaultId: 1,
    cancelId: 1,
    checkboxLabel: o.checkboxLabel,
  }
  const w = winOf(e)
  const r = w ? await dialog.showMessageBox(w, opts) : await dialog.showMessageBox(opts)
  return { ok: r.response === 0, checked: r.checkboxChecked }
})
ipcMain.handle('gt:alert', async (e, message: string, detail?: string) => {
  const w = winOf(e)
  if (w) await dialog.showMessageBox(w, { type: 'info', message, detail })
  else await dialog.showMessageBox({ type: 'info', message, detail })
})
ipcMain.handle(
  'gt:contextMenu',
  (e, items: MenuItemSpec[]) =>
    new Promise<string | null>((resolve) => {
      let done = false
      const finish = (v: string | null) => {
        if (!done) {
          done = true
          resolve(v)
        }
      }
      const menu = Menu.buildFromTemplate(
        items.map((i) =>
          i.id === '-' ? { type: 'separator' as const } : { label: i.label, enabled: i.enabled !== false, click: () => finish(i.id) },
        ),
      )
      // o callback de fechamento pode vir antes do click
      menu.popup({ window: winOf(e), callback: () => setTimeout(() => finish(null), 50) })
    }),
)
ipcMain.handle('gt:openPath', async (_e, p: string) => {
  await shell.openPath(p)
})
ipcMain.handle('gt:openExternal', async (_e, url: string) => {
  if (/^https?:\/\//i.test(url)) await shell.openExternal(url)
})
ipcMain.handle('gt:restartDaemon', (e) => ctxOf(e).manager.linkFor(e).shutdownDaemon(true))
ipcMain.handle('gt:reconnect', (e) => ctxOf(e).manager.linkFor(e).reconnect())
ipcMain.on('gt:notify', (e, o: { paneId: string; title: string; body: string }) => {
  if (!Notification.isSupported()) return
  // o painel é do espaço da janela que avisou: o clique reabre essa janela se ela tiver fechado
  const ctx = ctxOf(e)
  const wsId = ctx.manager.entryOf(e)?.id
  if (!wsId) return
  // sessão remota: o título leva o nome do cliente
  const title = ctx.label ? `${ctx.label.split(' · ')[0]} · ${o.title}` : o.title
  const n = new Notification({ title, body: o.body, silent: false })
  notifications.keep(n)
  n.on('click', () => void ctx.manager.reveal(wsId, o.paneId).catch(showOpenError))
  n.show()
})
ipcMain.on('gt:keybindings', (_e, b: Bindings) => {
  bindings = b
  applyMenu()
})
ipcMain.handle('gt:copyText', (_e, text: string) => clipboard.writeText(text))
ipcMain.on('gt:setBadge', () => {
  // o badge vem do resumo de todos os espaços (onSummary), não de uma janela só
})
ipcMain.handle('gt:openWorkspaces', async (e, ids: string[], remoteIds: string[] = []) => {
  for (const id of ids) await manager.open(id)
  // conexões marcadas na tela de reabrir: como no início do app, erro abre a janela de conectar nela
  const r = loadRemotes(remotesFile)
  for (const id of remoteIds) {
    const conn = findConn(r, id)
    if (conn) void connectRemoteId(id).catch(() => connectRemote(conn))
  }
  if (manager.isChooser(e)) manager.closeChooser()
})
ipcMain.handle('gt:focusFloat', (e, paneId: string) => ctxOf(e).manager.focusFloat(paneId))
// tema do app: elementos nativos (rolagem, players, pdf, vidro) no mesmo esquema; janelas novas com o fundo do tema
ipcMain.on('gt:appearance', (_e, o: { scheme: 'light' | 'dark'; follow: boolean; bg: string; desktop: boolean }) => {
  // modo mesa vale para janelas novas; as abertas só mudam ao reabrir
  if (typeof o.desktop === 'boolean' && o.desktop !== manager.desktop) {
    manager.desktop = o.desktop
    writeWindowDesktop(windowDesktopFile, o.desktop)
  }
  nativeTheme.themeSource = o.follow ? 'system' : o.scheme
  if (/^#[0-9a-f]{6}$/i.test(o.bg) && o.bg !== manager.background) {
    manager.background = o.bg
    writeWindowBg(windowBgFile, o.bg)
  }
})
ipcMain.handle('gt:reopenWindows', () => manager.reopenAll())
ipcMain.handle('gt:backgrounds', () => listBackgrounds(path.join(home, 'fundos')))
// fundo do usuário: copia e reduz para GT_HOME/fundos (o original pode sumir sem afetar o app)
ipcMain.handle('gt:importBackground', async (e) => {
  const win = BrowserWindow.fromWebContents(e.sender)
  const opts = { properties: ['openFile' as const], filters: [{ name: 'Imagens', extensions: ['png', 'jpg', 'jpeg', 'webp', 'heic'] }] }
  const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
  if (r.canceled || !r.filePaths[0]) return null
  const img = nativeImage.createFromPath(r.filePaths[0])
  if (img.isEmpty()) throw new Error('Não foi possível ler essa imagem.')
  const { width, height } = img.getSize()
  const jpeg = img.resize(fitWidth(width, height)).toJPEG(85)
  const dir = path.join(home, 'fundos')
  fs.mkdirSync(dir, { recursive: true })
  const name = userBgName(jpeg)
  fs.writeFileSync(path.join(dir, name), jpeg)
  return name
})
ipcMain.handle('gt:removeBackground', (_e, name: string) => void removeBackground(path.join(home, 'fundos'), name))
ipcMain.handle('gt:updateStatus', () => updater.status)
ipcMain.handle('gt:installUpdate', (e) => {
  updateClickWin = winOf(e)
  return installUpdate()
})
ipcMain.on('gt:rendererReady', (e) => {
  readyRenderers.add(e.sender.id)
  const w = renderWaiters
  renderWaiters = []
  for (const f of w) f()
})
ipcMain.handle('gt:toWorkspace', (e, cmd: WorkspaceCommand) => ctxOf(e).manager.toWorkspace(e, cmd))
ipcMain.handle('gt:revealIn', async (e, workspaceId: string, paneId: string | null) => {
  const m = ctxOf(e).manager
  if (paneId) await m.reveal(workspaceId, paneId)
  else await m.open(workspaceId)
})
ipcMain.handle('gt:createWorkspace', async (e, name: string) => {
  const { id } = await service.request<{ id: string }>({ t: 'workspace.create', name })
  await manager.open(id)
  if (manager.isChooser(e)) manager.closeChooser()
})

async function quitAll(): Promise<void> {
  const opts = {
    type: 'warning' as const,
    message: 'Encerrar tudo?',
    detail: 'Todas as sessões e terminais serão finalizados. Eles poderão ser retomados na próxima abertura.',
    buttons: ['Encerrar tudo', 'Cancelar'],
    defaultId: 1,
    cancelId: 1,
  }
  const w = BrowserWindow.getFocusedWindow()
  const r = w ? await dialog.showMessageBox(w, opts) : await dialog.showMessageBox(opts)
  if (r.response !== 0) return
  // só o daemon local encerra: as sessões das máquinas remotas seguem rodando lá
  for (const c of contexts.all()) {
    c.manager.quitting = true
    c.manager.detachAll()
  }
  await service.shutdownDaemon(false)
  app.quit()
}

// ⌘Q / Sair: as janelas fecham sem perguntar e os espaços abertos voltam marcados na próxima vez
app.on('before-quit', () => {
  for (const c of contexts.all()) c.manager.quitting = true
})

// os mestres ssh rodam soltos (-f): ao sair, encerra; as conexões abertas reabrem no próximo início
app.on('will-quit', () => {
  for (const c of contexts.remotes()) c.remote?.closeMasterSync()
})

// mídia no painel de arquivo (imagem, vídeo, áudio, pdf): o esquema tem de existir antes do app ficar pronto
registerMediaScheme()

app.whenReady().then(async () => {
  session.defaultSession.setPermissionRequestHandler((_wc, permission, done, d) => done(allowPermission(permission, d)))
  session.defaultSession.setPermissionCheckHandler((_wc, permission, _origin, d) => allowPermission(permission, d))
  handleMediaProtocol((key) => {
    const remote = contexts.get(key)?.remote
    return remote ? (p, start, count) => remote.readFile(p, start, count) : null
  })
  const after = readAfterUpdate(updatesDir, app.getVersion())
  let shown: 'direct' | 'chooser' = 'direct'
  try {
    await service.start()
    applyMenu()
    if (after.kind === 'updated') await startupAfterUpdate(after.to)
    else shown = await startup()
  } catch (e) {
    dialog.showErrorBox('Gerenciador de Terminal', `Não foi possível iniciar o daemon.\n\n${String(e)}\n\nVeja ${path.join(home, 'daemon.log')}`)
    app.quit()
    return
  }
  // com a tela de reabrir, as conexões abrem pelo que estiver marcado nela
  if (shown !== 'chooser') reopenRemotes()
  // volta do repouso: mestre morto → cada janela remota tenta de novo já (o laço refaz mestre, daemon e repasse)
  powerMonitor.on('resume', () => {
    for (const c of contexts.remotes()) {
      void c.remote?.alive().then((ok) => {
        if (ok) return
        c.remote?.invalidate()
        void c.service.reconnect().catch(() => {})
        c.manager.reconnectAll()
      })
    }
  })
  if (after.kind === 'failed') updater.setFailed(after.to, after.current)
  if (after.kind !== 'none') clearAfterUpdate(updatesDir)
  // só o app empacotado se atualiza (no dev o "bundle" seria o Electron do node_modules)
  if (app.isPackaged) {
    setTimeout(() => void updater.check(), 10_000)
    setInterval(() => void updater.check(), 6 * 60 * 60 * 1000)
  }
  // mac: clique no Dock sem janelas → tela de reabrir (ou direto, com 1 espaço)
  app.on('activate', () => {
    if (contexts.all().every((c) => c.manager.windows().length === 0)) void startup().catch(showOpenError)
  })
})

app.on('window-all-closed', () => {
  // mac: o app fica no Dock; Linux: encerra a interface como antes (o daemon segue vivo)
  if (platform !== 'mac') app.quit()
})
