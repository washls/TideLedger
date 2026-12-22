import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
const work = path.resolve('_work/android/tests')
fs.mkdirSync(work, { recursive: true })
const chrome = spawn(
  process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  [
    '--remote-debugging-pipe',
    '--headless=new',
    '--disable-background-networking',
    '--disable-default-apps',
    '--disable-sync',
    '--disable-extensions',
    '--no-first-run',
    '--no-default-browser-check',
    '--user-data-dir=' + fs.mkdtempSync(work + '/profile-'),
    'about:blank',
  ],
  { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'], windowsHide: true },
)
let sessionId,
  serial = 0,
  pending = new Map(),
  buffer = '',
  errors = []
const sleep = (n) => new Promise((r) => setTimeout(r, n))
chrome.stdio[4].setEncoding('utf8')
chrome.stdio[4].on('data', (v) => {
  buffer += v
  for (;;) {
    const i = buffer.indexOf('\0')
    if (i < 0) break
    const m = JSON.parse(buffer.slice(0, i))
    buffer = buffer.slice(i + 1)
    if (m.method === 'Fetch.requestPaused') {
      const { requestId, request } = m.params
      const u = new URL(request.url)
      if (
        u.origin === 'https://appassets.androidplatform.net' &&
        /^\/(index\.html|ui\.(js|css)|icon\.png|assets\/(portraits|icons)\/\d+\.webp)$/.test(u.pathname)
      ) {
        const mime = {
          js: 'application/javascript',
          css: 'text/css',
          html: 'text/html',
          webp: 'image/webp',
          png: 'image/png',
        }[u.pathname.split('.').at(-1)]
        const body = fs
          .readFileSync(path.resolve('_work/android/assets/site' + u.pathname))
          .toString('base64')
        void send('Fetch.fulfillRequest', {
          requestId,
          responseCode: 200,
          responseHeaders: [{ name: 'Content-Type', value: mime }],
          body,
        })
      } else void send('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' })
    }
    if (m.method === 'Runtime.exceptionThrown')
      errors.push(m.params.exceptionDetails.exception?.description)
    if (pending.has(m.id)) {
      pending.get(m.id)(m)
      pending.delete(m.id)
    }
  }
})
const send = (method, params = {}) =>
  new Promise((resolve, reject) => {
    const id = ++serial
    const timer = setTimeout(() => reject(new Error('timeout ' + method)), 15000)
    pending.set(id, (m) => {
      clearTimeout(timer)
      m.error ? reject(Error(m.error.message)) : resolve(m.result)
    })
    chrome.stdio[3].write(JSON.stringify({ method, params, sessionId, id }) + '\0')
  })
const evaluate = async (expression) => {
  const res = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
  if (res.exceptionDetails) throw Error(res.exceptionDetails.exception.description)
  return res.result.value
}
const code = fs.readFileSync('_work/android/assets/official.js', 'utf8')
let last = '',
  record = false
try {
  const list = await send('Target.getTargets')
  sessionId = (
    await send('Target.attachToTarget', {
      targetId: list.targetInfos.find((t) => t.type === 'page').targetId,
      flatten: true,
    })
  ).sessionId
  await send('Runtime.enable')
  await send('Page.enable')
  await send('Emulation.setDeviceMetricsOverride', {
    width: 390,
    height: 844,
    mobile: true,
    deviceScaleFactor: 1,
  })
  await send('Emulation.setTouchEmulationEnabled', { enabled: true })
  await send('Network.setUserAgentOverride', {
    userAgent:
      'Mozilla/5.0 (Linux; Android 14; Mobile Build/UP1A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/136.0.0.0 Mobile Safari/537.36',
    acceptLanguage: 'zh-CN,zh;q=0.9',
    platform: 'Linux armv8l',
  })
  await send('Page.navigate', { url: 'https://mc.kurogames.com/cloud/index.html#/' })
  for (let i = 0; i < 32; i++) {
    await sleep(850)
    const state = await evaluate(
      '(function(){' +
        code +
        '\nconst v=TideTools.visit(true,' +
        record +
        ');return [ "menu","record","login","waiting" ].includes(v)?v:"history"})()',
    ).catch(() => 'loading')
    if (state !== last) {
      console.log(i, state)
      last = state
    }
    if (state === 'record') record = true
    if (state === 'login' && i > 7) break
  }
  const status = await evaluate(
    '({official:location.origin==="https://mc.kurogames.com",login:[...document.querySelectorAll("iframe")].some(a=>a.src.startsWith("https://usercenter.kurogames.com/")&&a.offsetWidth>100),error:/网络异常|网络错误/.test(document.body.innerText),tools:document.querySelectorAll(".tool-item,.tool-card").length})',
  )
  console.log(status)
  if (!status.login || status.error || !status.official) process.exitCode = 1
} finally {
  await send('Browser.close').catch(() => {})
}
