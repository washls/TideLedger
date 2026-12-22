// Opt-in smoke test. A fresh anonymous profile and simulated empty game log only.
// The wrapper loads the exact packaged application. No access to login fields.
const { app, BrowserWindow } = require('electron')
const fs = require('node:fs')
const path = require('node:path')
const { spawn } = require('node:child_process')
const dir = path.dirname(process.execPath)
if (
  !path.basename(dir).startsWith('cloud-window-') ||
  !fs.existsSync(path.join(dir, 'fixture/Client.log'))
)
  throw Error('Missing isolated runtime')
const result = { version: app.getVersion(), packaged: app.isPackaged }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
let main,
  cloud,
  created = 0,
  invalidChar = false,
  networkError = false,
  stage = 'startup'
function record() {
  fs.writeFileSync(
    path.join(dir, 'cloud-window.json'),
    JSON.stringify({ ...result, stage, created, invalidChar, networkError }, null, 2),
  )
}
function fail() {
  result.pass = false
  result.mainVisible = visible(main)
  result.cloudVisible = visible(cloud)
  result.same = cloud === main
  result.minimized = cloud && !cloud.isDestroyed() && cloud.isMinimized()
  record()
  app.exit(1)
}
const limit = setTimeout(fail, 65000)
async function until(name, test, limit = 5000) {
  stage = name
  const end = Date.now() + limit
  do {
    if (await test()) return
    await wait(180)
  } while (Date.now() < end)
  throw Error(name)
}
const visible = (w) => !!w && !w.isDestroyed() && w.isVisible() && !w.isMinimized()
const ui = (code) => main.webContents.executeJavaScript(code)
const press = (selector) =>
  ui(
    '(()=>{const button=document.querySelector(' +
      JSON.stringify(selector) +
      "); if(!button || button.disabled)throw Error('missing');button.click();return true})()",
  )
async function loginVisible() {
  const status = await cloud.webContents
    .executeJavaScript(
      `(()=>{
    const frame=document.querySelector('iframe[src*="usercenter.kurogames.com"]')
    const r=frame?.getBoundingClientRect()
    return {error:/网络异常|网络错误|连接失败|加载失败/.test(document.body?.innerText||''),shown:!!r&&r.width>100&&r.height>100&&getComputedStyle(frame).visibility!=='hidden'}
  })()`,
    )
    .catch(() => null)
  if (status?.error) networkError = true
  if (!status?.shown) return false
  const frame = cloud.webContents.mainFrame.framesInSubtree.find((f) =>
    f.url.startsWith('https://usercenter.kurogames.com/'),
  )
  if (!frame) return false
  // Return a boolean for the presence of public login UI, without any form values.
  return frame
    .executeJavaScript('!!document.body && /登录|验证码|注册|扫码/.test(document.body.innerText)')
    .catch(() => false)
}
async function check() {
  // Windows can apply STARTF_USESHOWWINDOW/SW_HIDE to the first ShowWindow.
  await wait(800)
  if (!visible(main)) main.show()
  await until(
    'main',
    () => visible(main) && ui("!!document.querySelector('.syncgroup button:not([disabled])')"),
  )
  const start = Date.now()
  await press('.syncgroup button')
  await until('new-window', () => visible(cloud), 12000)
  const first = cloud
  result.hiddenUntilLogin = !!first.startedHidden
  result.independent = !cloud.getParentWindow() && cloud.isMinimizable()
  result.ascii = /^[\x20-\x7e]+$/.test(cloud.webContents.getUserAgent())
  result.isolated =
    cloud.webContents.session !== main.webContents.session && cloud.webContents.session.isPersistent()
  await until('official-login', loginVisible, 25000)
  result.loginShown = true
  result.loginMs = Date.now() - start
  record()
  await until('return-button', () =>
    ui("document.querySelector('.syncProgress .primary')?.textContent.includes('返回云鸣潮')"),
  )
  const screenshot = await main.webContents.capturePage()
  if (!screenshot.isEmpty()) fs.writeFileSync(path.join(dir, 'cloud-return.png'), screenshot.toPNG())
  cloud.minimize()
  await until('minimize', () => cloud.isMinimized())
  await press('.syncProgress .primary')
  await until('button-restore', () => visible(first))
  result.buttonRestore = first === cloud && created === 1
  await wait(350)
  first.minimize()
  await until('minimize-header', () => first.isMinimized())
  await press('.syncgroup button')
  await until('header-restore', () => visible(first))
  result.headerRestore = first === cloud && created === 1
  await wait(350)
  first.minimize()
  main.minimize()
  await until('minimize-both', () => first.isMinimized() && main.isMinimized())
  stage = 'relaunch'
  const second = spawn(process.execPath, [], { cwd: dir, windowsHide: true, stdio: 'ignore' })
  second.on('error', fail)
  await until('second-instance', () => second.exitCode === 0 && visible(main) && visible(first), 8000)
  result.relaunchRestore = first === cloud && created === 1
  record()
  while (Date.now() - start < 24000) {
    await wait(700)
    await loginVisible()
  }
  result.stable = (await loginVisible()) && !networkError && !invalidChar
  await press('.syncProgress .text')
  await until(
    'cancel',
    () => first.isDestroyed() && ui("!!document.querySelector('.prioritySync button:not([disabled])')"),
  )
  result.noStaleWindow = await ui("window.tide.invoke('focusCloud').then(x=>x.focused===false)")
  await press('.prioritySync .flex button:nth-child(2)')
  await until('direct-cloud', () => cloud !== first && visible(cloud), 12000)
  await until('direct-login', loginVisible, 18000)
  cloud.minimize()
  await until('minimize-again', () => cloud.isMinimized())
  await press('.syncProgress .primary')
  await until('modal-restore', () => visible(cloud))
  result.modalRestore = created === 2
  const previousSession = cloud.webContents.session
  cloud.close()
  await until('close', () => cloud.isDestroyed() && ui("!document.querySelector('.syncProgress')"))
  await press('.modalTitle button')
  await press('.actions .user')
  await until('accounts', () => ui("!!document.querySelector('.newAccount')"))
  await press('.newAccount')
  await until('new-account-window', () => created === 3 && visible(cloud), 10000)
  result.freshProfile =
    cloud.webContents.session !== previousSession && cloud.webContents.session.isPersistent()
  await until('new-account-login', loginVisible, 18000)
  result.accountLogin = true
  await press('.syncProgress .text')
  await until(
    'cancel-login',
    () => cloud.isDestroyed() && ui("!!document.querySelector('.newAccount:enabled')"),
  )
  result.closedCleanly = BrowserWindow.getAllWindows().length === 1
  result.pass = Object.values(result).every(Boolean) && !invalidChar && !networkError
  stage = 'done'
  clearTimeout(limit)
  record()
  app.quit()
}
app.on('browser-window-created', (_event, w) => {
  w.setOpacity(0)
  if (!main) {
    main = w
    w.webContents.once('did-finish-load', () => check().catch(fail))
  } else {
    cloud = w
    w.startedHidden = !w.isVisible()
    created++
    w.webContents.on('console-message', (e) => {
      if (e.message.includes('InvalidCharacterError')) invalidChar = true
    })
  }
})
require('../ledger.asar/main.cjs')
