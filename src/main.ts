import { app, BrowserWindow, dialog, ipcMain, Menu, shell, session } from 'electron'
import path from 'node:path'
import fs from 'node:fs'
import { githubTransport } from './materialSession'
import { desktopMaterials } from './materialDesktop'
import { MaterialStore } from './materials'
import { Ledger } from './db'
import { check, Notice, csv, githubProfile, readArchive, type Archive, type Catalog } from './model'
import { localCandidate, synchronize, type Step } from './sync'
import { openCloud, createCloudProfiles, focusCloud, showCloud, bringToFront } from './cloud'
import { appendPage, review, tableBook, type TablePage } from './visible'
import { readOne, scanPages } from './scanner'

const verify = process.argv.includes('--tide-selftest')
const base = app.isPackaged ? path.dirname(process.execPath) : process.cwd()
const root = verify ? fs.mkdtempSync(path.join(base, 'qa-')) : path.join(base, 'data')
const profile = path.join(root, 'profile')
const materialIO = desktopMaterials(path.join(root, 'materials'), path.join(__dirname, 'assets'), verify, githubTransport)
fs.mkdirSync(profile, { recursive: true })
app.setPath('userData', profile)
app.setPath('sessionData', profile)
app.setPath('crashDumps', path.join(root, 'dumps'))
app.commandLine.appendSwitch('disable-background-networking')
app.commandLine.appendSwitch('disable-component-update')
if (verify) app.disableHardwareAcceleration()
app.setAppUserModelId('cn.tideledger.desktop')
let win: BrowserWindow,
  ledger: Ledger,
  busy = false
let activeSync: AbortController | undefined
let cloudProfiles: ReturnType<typeof createCloudProfiles>
const pages: TablePage[] = []
async function activeCatalog(): Promise<Catalog> {
  // MaterialStore verifies the local snapshot and falls back to the bundled catalog.
  const store = new MaterialStore(materialIO)
  await store.load()
  return store.active.catalog
}
async function scanWindow() {
  check(!busy, '正在同步中')
  const cat = await activeCatalog()
  if (verify) {
    const page = pages.length + 1
    check(page <= 2, '测试样例到此为止')
    const rows = ['1102', '1102', '1503', '1102', '1102'].map((id) => {
      const { star, kind, name } = cat[id]
      return { pool: 1, id, name, star, kind, time: '2026-03-24 15:00:00' }
    })
    appendPage(pages, { pool: 1, total: 2, page, rows })
    return { table: review(pages) }
  }
  const file = path.join(
    app.isPackaged ? process.resourcesPath : path.join(base, '_work'),
    'PageReader.exe',
  )
  check(fs.existsSync(file), '未找到本地识别组件，请重新解压完整程序')
  busy = true
  let error = ''
  try {
    win.minimize()
    await new Promise((r) => setTimeout(r, 850))
    await scanPages(
      pages,
      () => readOne(file, cat),
      () => win.isDestroyed() || !win.isMinimized(),
      () => shell.beep(),
    )
  } catch (e) {
    error = e instanceof Notice ? e.message : '识别未完成，可保持游戏在前台后重试'
  } finally {
    busy = false
    if (!win.isDestroyed() && win.isMinimized()) win.restore()
  }
  return { table: pages.length ? review(pages) : undefined, error }
}
function current() {
  const data = ledger.state()
  return {
    ...data,
    accounts: data.accounts.map((a) => ({ ...a, cloudSaved: cloudProfiles.has(a.uid) })),
    version: app.getVersion(),
    day: ledger.get('theme') === 'day',
    syncMaterials: ledger.get('syncMaterials') !== 'off',
    guest: JSON.parse(ledger.get('planguest') || 'null'),
  }
}
function displayFilename(n: string) {
  return n.slice(0, 2) + '•••' + n.slice(-3)
}
async function confirm(b: Archive, restoring = false) {
  const prev = ledger.book(b.uid)?.draws.length ?? 0
  const detail =
    'UID ' +
    displayFilename(b.uid) +
    '   ·   ' +
    b.draws.length +
    ' 抽\n' +
    b.draws[0].time.slice(0, 10) +
    ' 至 ' +
    b.draws.at(-1)!.time.slice(0, 10) +
    '\n' +
    (restoring
      ? '将替换该账号当前的 ' + prev + ' 条记录与规划，替换前会自动备份。'
      : '将合并进该账号，保留之前的记录。')
  const a = await dialog.showMessageBox(win, {
    type: 'question',
    title: '潮迹',
    message: restoring ? '恢复这个账号的备份？' : '导入本地唤取记录？',
    detail,
    buttons: [restoring ? '恢复' : '合并', '取消'],
    cancelId: 1,
    defaultId: restoring ? 1 : 0,
  })
  return a.response === 0
}
async function invoke(op: string, arg: any) {
  if (op === 'material') return { material: await materialIO(arg.op,arg.key,arg.value) }
  if (op === 'cover') {
    check([0, 1, 2].includes(arg?.page), '无效的封面页面')
    const key = 'cover-' + arg.page
    if (arg.value === undefined) return { cover: ledger.get(key) }
    check(typeof arg.value === 'string' && arg.value.length <= 4000000 &&
      /^(?:\d{1,15}|data:image\/(?:webp|png|jpeg);base64,[a-zA-Z0-9+/]+=*|)$/.test(arg.value), '无效的封面')
    ledger.put(key, arg.value)
    return {}
  }
  if (op === 'syncMaterials') {
    check(typeof arg === 'boolean', '素材同步选项无效')
    ledger.put('syncMaterials', arg ? 'on' : 'off')
    return {}
  }
  if (op === 'theme') {
    check(typeof arg === 'boolean', '主题选项无效')
    ledger.put('theme', arg ? 'day' : 'night')
    win.setBackgroundColor(arg ? '#eeefef' : '#101318')
    return {}
  }
  if (op === 'showCloud') return { focused: showCloud() }
  if (op === 'focusCloud') return { focused: focusCloud() }
  if (op === 'cancelSync') {
    activeSync?.abort()
    return {}
  }
  if (op === 'clearCloud') {
    check(!busy, '请先结束同步')
    busy = true
    try {
      await cloudProfiles.clearAll()
      return { state: current(), msg: '已清除本机所有云端登录状态，本地档案已保留' }
    } finally {
      busy = false
    }
  }
  if (op === 'scan') return scanWindow()
  if (op === 'discard') {
    check(!busy, '正在识别中')
    pages.length = 0
    return {}
  }
  if (op === 'commitPage') {
    check(!busy && !verify, '当前无法写入识别记录')
    const book = tableBook(pages, arg)
    busy = true
    try {
      if (!(await confirm(book))) return {}
      const n = ledger.import(book, '游戏画面识别')
      pages.length = 0
      return { state: current(), msg: '已合并游戏画面记录，新增 ' + n + ' 抽' }
    } finally {
      busy = false
    }
  }
  if (op === 'state') return { state: current() }
  if (op === 'plan') {
    ledger.savePlan(arg.uid, arg.plan)
    return {}
  }
  if (op === 'alias') {
    check(!busy, '请先结束同步')
    ledger.setAlias(arg?.uid, arg?.value)
    return { state: current() }
  }
  if (op === 'switch') {
    check(!busy, '请先结束同步')
    ledger.setActive(arg)
    return { state: current() }
  }
  if (op === 'start') {
    ledger.mark(arg.uid, arg.k, !!arg.flag)
    return { state: current(), msg: '已更新此卡池的起点' }
  }
  if (op === 'folder') {
    await shell.openPath(root)
    return {}
  }
  if (op === 'choose') {
    const v = await dialog.showOpenDialog(win, {
      title: '选择游戏主目录或 Logs 目录',
      properties: ['openDirectory'],
    })
    if (!v.canceled) ledger.put('path', v.filePaths[0])
    return { state: current() }
  }
  if (op === 'auto') {
    ledger.put('path', '')
    return { state: current() }
  }
  if (op === 'sync' || op === 'cloud' || op === 'newCloud') {
    check(!busy, '正在同步中')
    check(!arg || typeof arg === 'string', '链接参数无效')
    // Older ledgers may have accounts but no explicit selection. Match the UI.
    const active = ledger.get('active') || ledger.state().active
    const newLogin = op === 'newCloud'
    let login: ReturnType<typeof cloudProfiles.start> | undefined
    let importedUid: string | undefined
    const ctrl = (activeSync = new AbortController())
    busy = true
    try {
      if (verify)
        check(
          ledger.get('path') === root && (!arg || arg === (await import('./verify')).pasteFixture),
          '自测仅可使用隔离目录及模拟链接',
        )
      const { book, failed, source, counts } = await synchronize({
        mode: op === 'sync' ? (arg ? 'link' : 'auto') : op,
        raw: arg,
        active,
        signal: ctrl.signal,
        catalog: activeCatalog,
        local: () => localCandidate(ledger.get('path'), active),
        fetcher: verify
          ? async (_url, options) => {
              const i = +JSON.parse(String(options?.body)).cardPoolType
              return Response.json({
                code: 0,
                data:
                  i === 1
                    ? [
                        {
                          name: '散华',
                          resourceId: 1102,
                          resourceType: '角色',
                          time: '2026-08-14 09:15:46',
                          qualityLevel: 4,
                          cardPoolType: '角色精准调谐',
                        },
                      ]
                    : [],
              })
            }
          : undefined,
        cloud: async (reason, onVisible) => {
          await cloudProfiles.discardPending()
          check(!ctrl.signal.aborted, '已取消同步')
          login = cloudProfiles.start(active, newLogin)
          if (verify && op === 'newCloud')
            return 'https://aki-gm-resources.aki-game.com/aki/gacha/index.html#/record?svr_id=fixture&player_id=100000003&record_id=mock&resources_id=trial'
          if (verify && (op === 'cloud' || active === '100000001'))
            return 'https://aki-gm-resources.aki-game.com/aki/gacha/index.html#/record?svr_id=fixture&player_id=100000001&record_id=mock&resources_id=trial'
          if (verify) throw new Notice(reason + '。已转到云鸣潮，隔离自测不连接真实账号')
          return openCloud(
            login.profile,
            reason,
            ctrl.signal,
            (event) => {
              if (event === '等待云鸣潮') onVisible()
            },
            newLogin,
          )
        },
        onCloudMismatch: async () => {
          try {
            await login?.revokeMismatch()
          } catch {
            throw new Notice('官网登录账号与当前档案不一致，未同步。错号登录状态清理失败，请稍后重试。')
          }
        },
        approve: async (uid, source) => {
          if (verify) return op === 'newCloud' && uid === '100000003'
          const sameAccount = newLogin && uid === active
          const reply = await dialog.showMessageBox(win, {
            type: 'question',
            title: '潮迹 · 核对账号',
            message: sameAccount
              ? '登录的仍是当前账号 ' + displayFilename(uid) + '，继续同步？'
              : '同步 ' + displayFilename(uid) + ' 的记录？',
            detail: newLogin
              ? '同步成功后会保存该账号的新登录状态，其他账号不受影响。取消可保留原登录状态。'
              : '来源为' + source + '，可能与当前游戏账号不同。确认后将按 UID 单独保存。',
            buttons: [sameAccount ? '更新登录并同步' : '同步此账号', '取消'],
            cancelId: 1,
            defaultId: 1,
          })
          return reply.response === 0
        },
        progress: (step: Step) => {
          if (!win.isDestroyed()) win.webContents.send('sync:progress', step)
        },
      })
      check(!ctrl.signal.aborted, '已取消同步')
      const added = ledger.import(book, source)
      importedUid = book.uid
      let sessionWarning = ''
      if (login) {
        try {
          await login.finish(importedUid)
        } catch {
          sessionWarning = '。记录已保存，云鸣潮登录状态保存或清理失败'
        }
      }
      const summary = { source, counts, added, read: book.draws.length }
      return {
        state: current(),
        summary,
        msg:
          source +
          ' · ' +
          (counts.length - failed.length) +
          ' / ' +
          counts.length +
          ' 池已刷新 · 新增 ' +
          added +
          ' 抽' +
          (failed.length ? '。未刷新 ' + failed.join('、') : '') +
          sessionWarning,
        partial: !!failed.length,
      }
    } catch (e) {
      // The account list may need to drop the saved-login indicator.
      if (login && e instanceof Notice) return { error: e.message, state: current() }
      throw e
    } finally {
      // Discard unsuccessful fresh logins without disturbing the prior account.
      if (login && !importedUid) await login.finish().catch(() => {})
      activeSync = undefined
      busy = false
    }
  }
  if (op === 'import' || op === 'restore') {
    const restore = op === 'restore'
    let book: Archive
    if (restore) book = ledger.loadSnapshot(arg)
    else {
      const res = await dialog.showOpenDialog(win, {
        title: '选择 JSON 逐抽存档',
        properties: ['openFile'],
        filters: [{ name: '唤取记录', extensions: ['json'] }],
      })
      if (res.canceled) return {}
      const f = res.filePaths[0]
      check(fs.statSync(f).size <= 48 * 1024 * 1024, '文件超过 48 MB')
      try {
        const data = JSON.parse(fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, ''))
        book = readArchive(data, await activeCatalog())
      } catch (e) {
        if (e instanceof Notice) throw e
        throw new Notice('JSON 格式有误，原记录未修改')
      }
    }
    if (!(await confirm(book, restore))) return {}
    const n = ledger.import(book, restore ? '恢复备份' : 'JSON 导入', restore)
    return {
      state: current(),
      msg: restore ? '已恢复 ' + book.draws.length + ' 抽' : '已合并，新增 ' + n + ' 抽',
    }
  }
  if (op === 'image' || op === 'json' || op === 'csv') {
    const ext = op === 'image' ? 'png' : op
    let bytes: string | Buffer
    if (op === 'image') {
      check(
        typeof arg === 'string' && arg.startsWith('data:image/png;base64,') && arg.length < 32000000,
        '图片无效或过大',
      )
      bytes = Buffer.from(arg.split(',')[1], 'base64')
    } else {
      const book = ledger.book(arg)
      check(book, '请先导入个人存档')
      bytes = op === 'csv' ? csv(book) : JSON.stringify(book, null, 2)
    }
    if (verify) {
      fs.writeFileSync(path.join(root, 'export.' + ext), bytes)
      return { msg: '已导出' }
    }
    const res = await dialog.showSaveDialog(win, {
      title: '保存到本地',
      defaultPath:
        '潮迹-' +
        (op === 'image' ? '唤取报告' : '唤取存档') +
        '-' +
        new Date().toISOString().slice(0, 10) +
        '.' +
        ext,
      filters: [{ name: ext.toUpperCase(), extensions: [ext] }],
    })
    if (res.canceled || !res.filePath) return {}
    check(path.extname(res.filePath).toLowerCase() === '.' + ext, '文件扩展名不符')
    fs.writeFileSync(res.filePath, bytes)
    return { msg: '已保存 ' + path.basename(res.filePath) }
  }
  throw new Notice('不支持的操作')
}
async function start() {
  ledger = new Ledger(root)
  cloudProfiles = createCloudProfiles(ledger)
  Menu.setApplicationMenu(null)
  session.defaultSession.setPermissionRequestHandler((_wc, _permission, cb) => cb(false))
  session.defaultSession.on('will-download', (e) => e.preventDefault())
  win = new BrowserWindow({
    width: 1360,
    height: 898,
    minWidth: 854,
    minHeight: 600,
    show: false,
    title: '潮迹 · 鸣潮唤取分析',
    backgroundColor: ledger.get('theme') === 'day' ? '#eeefef' : '#101318',
    icon: path.join(__dirname, 'icon.png'),
    webPreferences: {
      offscreen: verify,
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      devTools: !app.isPackaged,
      spellcheck: false,
      backgroundThrottling: !verify,
    },
  })
  win.on('close', () => activeSync?.abort())
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('did-start-loading', () => {
    if (!busy) pages.length = 0
  })
  win.webContents.on('will-navigate', (e) => {
    e.preventDefault()
    if (verify || e.url !== githubProfile) return
    void shell.openExternal(githubProfile).catch(() => {
      if (!win.isDestroyed())
        void dialog.showMessageBox(win, {
          message: '无法打开浏览器，请手动访问作者主页',
          detail: githubProfile,
        })
    })
  })
  ipcMain.handle('tide', async (e, op, arg) => {
    if (e.sender !== win.webContents || e.senderFrame !== win.webContents.mainFrame)
      return { error: '窗口校验失败' }
    try {
      return await invoke(op, arg)
    } catch (err) {
      return {
        error:
          err instanceof Notice
            ? err.message
            : '操作失败，请检查文件权限、目录与可用空间。未发送诊断数据。',
      }
    }
  })
  if (!verify) win.once('ready-to-show', () => win.show())
  await win.loadFile(path.join(__dirname, 'index.html'))
  if (verify) {
    const { verifyWindow } = await import('./verify')
    await verifyWindow(win, root, ledger)
    app.quit()
  }
}
if (!app.requestSingleInstanceLock()) app.quit()
else {
  function restoreActiveWindow() {
    bringToFront(win)
    focusCloud()
  }
  app.on('second-instance', restoreActiveWindow)
  app.on('activate', restoreActiveWindow)
  app
    .whenReady()
    .then(start)
    .catch((e) => {
      if (verify) fs.writeFileSync(path.join(root, 'error.txt'), String(e?.stack ?? e))
      else
        dialog.showErrorBox('潮迹无法启动', '请将完整程序目录解压至可写位置，检查 data 数据文件夹权限。')
      app.exit(1)
    })
  app.on('window-all-closed', () => app.quit())
  app.on('will-quit', () => ledger?.close())
}
