import { BrowserWindow, session, type Session } from 'electron'
import { CloudProfiles, type ProfileIndex } from './profiles'
import { Notice } from './model'
import { cloudHome, cloudPage, cloudUserAgent, historyPage } from './sync'

import { chooseHistory } from './cloudControls'
export { chooseHistory } from './cloudControls'
function cloudSession(key: string) {
  const s = session.fromPartition('persist:tide-official-' + key, { cache: false })
  s.setPermissionRequestHandler((_wc, _perm, answer) => answer(false))
  s.setPermissionCheckHandler(() => false)
  if (!s.listenerCount('will-download')) s.on('will-download', (e) => e.preventDefault())
  return s
}
async function flushSession(s: Session) {
  s.flushStorageData()
  await s.cookies.flushStore()
}
async function clearSession(s: Session) {
  await s.closeAllConnections()
  await s.clearData()
  await flushSession(s)
}
export function createCloudProfiles(index: ProfileIndex) {
  return new CloudProfiles(cloudSession, clearSession, index, flushSession)
}
let revealCloud: (() => boolean) | undefined
export function showCloud() {
  return revealCloud?.() ?? false
}
let activeCloud: BrowserWindow | undefined
export function bringToFront(window?: BrowserWindow) {
  if (!window || window.isDestroyed()) return false
  if (window.isMinimized()) window.restore()
  window.show()
  window.focus()
  return true
}
export function focusCloud() {
  return bringToFront(activeCloud)
}
export function openCloud(
  profile: Session,
  reason: string,
  signal?: AbortSignal,
  notify?: (event: string) => void,
  newLogin = false,
): Promise<string> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new Notice('已取消同步'))
    const title = newLogin
      ? '云鸣潮 · mc.kurogames.com  |  请登录要同步的账号，其他账号的登录状态会保留'
      : '云鸣潮 · mc.kurogames.com  |  请在官网登录，随后将自动打开「工具 → 唤取记录」'
    const child = new BrowserWindow({
      // A Windows owned window can disappear from the taskbar when minimized.
      // The ledger cancels this operation on close via the AbortSignal.
      skipTaskbar: true,
      minimizable: true,
      width: 1220,
      height: 785,
      minWidth: 815,
      minHeight: 552,
      show: false,
      autoHideMenuBar: true,
      title,
      backgroundColor: '#101318',
      webPreferences: {
        session: profile,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        webSecurity: true,
        allowRunningInsecureContent: false,
        webviewTag: false,
        devTools: false,
        spellcheck: false,
        backgroundThrottling: false,
        disableDialogs: true,
      },
    })
    const wc = child.webContents
    wc.setUserAgent(cloudUserAgent(wc.getUserAgent()))
    let finished = false,
      pending = false,
      step: 'menu' | 'record' = 'menu',
      lastMenu = 0,
      attempts = 0,
      lastAttempt = 0
    let shown = false,
      loginSince = 0
    let alarm = setTimeout(
      () => finish('', '云鸣潮暂未返回登录状态或记录，请重试，也可在检查时点「手动打开」'),
      35000,
    )
    const tick = setInterval(advance, 650)
    function reveal() {
      if (finished || child.isDestroyed()) return false
      if (shown) return focusCloud()
      shown = true
      activeCloud = child
      clearTimeout(alarm)
      alarm = setTimeout(() => finish('', '等待登录超时，请重新同步'), 360000)
      child.setSkipTaskbar(false)
      child.show()
      notify?.('等待云鸣潮')
      return true
    }
    revealCloud = reveal
    function finish(link: string, error = '') {
      if (finished) return
      finished = true
      if (activeCloud === child) activeCloud = undefined
      if (revealCloud === reveal) revealCloud = undefined
      clearInterval(tick)
      clearTimeout(alarm)
      signal?.removeEventListener('abort', cancel)
      if (!child.isDestroyed()) child.destroy()
      if (link) resolve(link)
      else reject(new Notice([reason, error].filter(Boolean).join('。')))
    }
    function cancel() {
      finish('', '已取消云鸣潮同步，本地存档未变更')
    }
    function inspect(v: string) {
      if (!historyPage(v)) return false
      if (!finished) setImmediate(() => finish(v))
      return true
    }
    async function advance() {
      if (finished || pending || wc.isDestroyed() || !cloudPage(wc.getURL())) return
      pending = true
      try {
        for (const frame of wc.mainFrame.framesInSubtree) if (inspect(frame.url)) return
        const now = Date.now()
        const tryClick = attempts < 3 && now - lastAttempt >= 7000
        if (step === 'record' && now - lastMenu > 15000) step = 'menu'
        const code = '(' + chooseHistory.toString() + ')(' + JSON.stringify(step) + ',' + tryClick + ')'
        const action = await wc.executeJavaScriptInIsolatedWorld(1001, [{ code }])
        if (finished) return
        if (action === 'login') {
          if (!loginSince) loginSince = now
          // A brief login frame can appear while the official SDK restores a session.
          if (!shown && now - loginSince >= 1200) reveal()
          return
        }
        loginSince = 0
        if (action === 'menu') {
          step = 'record'
          lastMenu = now
          notify?.('工具菜单')
        }
        if (action === 'record') {
          lastAttempt = now
          attempts++
          notify?.('记录菜单')
        }
      } catch {
        /* Transient frame changes are expected while signing in. */
      } finally {
        pending = false
      }
    }
    signal?.addEventListener('abort', cancel, { once: true })
    child.on('closed', cancel)
    child.on('page-title-updated', (e) => e.preventDefault())
    wc.setWindowOpenHandler(({ url }) => {
      inspect(url)
      return { action: 'deny' }
    })
    wc.on('will-frame-navigate', (e) => {
      if (inspect(e.url) || (e.isMainFrame && !cloudPage(e.url))) e.preventDefault()
    })
    wc.on('will-redirect', (e) => {
      if (inspect(e.url) || (e.isMainFrame && !cloudPage(e.url))) e.preventDefault()
    })
    wc.on('did-start-navigation', (e) => {
      inspect(e.url)
    })
    wc.on('did-frame-navigate', (_e, url) => {
      inspect(url)
    })
    wc.on('did-navigate-in-page', (_e, url) => {
      inspect(url)
    })
    wc.on('render-process-gone', () => finish('', '云鸣潮页面已关闭，请重试'))
    wc.on('did-fail-load', (_e, code, _desc, _url, top) => {
      if (top && code !== -3) finish('', '云鸣潮官网加载失败，请检查网络连接')
    })
    wc.on('dom-ready', () => {
      if (!finished) {
        notify?.('官网已载入')
        void advance()
      }
    })
    void child.loadURL(cloudHome).catch(() => finish('', '无法加载云鸣潮官网，请稍后重试'))
    if (newLogin) reveal()
  })
}
