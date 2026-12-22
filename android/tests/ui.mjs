import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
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
          .readFileSync(
            path.resolve((process.env.TIDE_WEB_ROOT || '_work/android/assets/site') + u.pathname),
          )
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
const click = async (selector) => {
  assert.ok(
    await evaluate(
      '(()=>{const btn=document.querySelector(' +
        JSON.stringify(selector) +
        ');if(!btn)return false;btn.click();return true})()',
    ),
    selector,
  )
  await sleep(140)
}
const button = async (text) => {
  assert.ok(
    await evaluate(
      '(()=>{const el=Array.from(document.querySelectorAll("button")).find(x=>x.textContent.trim()===' +
        JSON.stringify(text) +
        ');if(!el)return false;el.click();return true})()',
    ),
    text,
  )
  await sleep(150)
}
const fixture = {
  format: 'TideLedger',
  version: 1,
  uid: '100000001',
  draws: [
    { id: '1203', name: '安可', kind: '角色', star: 5, pool: 1, time: '2026-01-01 00:00:00' },
    ...Array(2).fill({
      id: '1108',
      name: '绯雪',
      kind: '角色',
      star: 5,
      pool: 1,
      time: '2026-01-01 00:00:01',
    }),
  ],
  complete: ['1'],
}
const stub = () => {
  window.test = { saved: '', out: {}, calls: [], fail: 0, uid: '100000001' }
  window.Tide = {
    load() {
      return localStorage.getItem('qa') || ''
    },
    save(text) {
      test.saved = text
      localStorage.setItem('qa', text)
      return true
    },
    pick() {},
    cancel() {},
    resetLogin() {
      window.mobileEvent('ok', '已清除')
    },
    write(kind, value) {
      test.out[kind] = value
    },
    systemTheme() {},
    exit() {},
    openCloud() {
      setTimeout(
        () =>
          mobileEvent(
            'history',
            'https://aki-gm-resources.aki-game.com/aki/gacha/index.html#/record?player_id=' +
              test.uid +
              '&record_id=fixture&resources_id=demo&svr_id=cn',
          ),
        100,
      )
    },
    query(id, b) {
      const x = JSON.parse(b),
        p = Number(x.cardPoolType)
      test.calls.push(p)
      const item = {
        time: '2026-02-01 12:34:56',
        resourceId: '21010015',
        name: '演示长刃',
        resourceType: '武器',
        qualityLevel: 3,
      }
      setTimeout(
        () =>
          window.tideReply(
            id,
            JSON.stringify({
              code: test.fail === p ? -1 : 0,
              playerId: test.uid,
              cardPoolType: p,
              data: [item, item],
            }),
          ),
        5,
      )
    },
  }
}
const log = []
async function snap(name) {
  await sleep(460)
  const info = await evaluate(
    `({size:[innerWidth,innerHeight],broken:Array.from(document.images).filter(x=>x.complete&&!x.naturalWidth).length,overflow:Array.from(document.querySelectorAll('main,button,.panel,.kpis,.toolbar,.modalInner,.card,[role=navigation],.seg,.planGrid,.caption,.paneltop,.pull-heading,.pull-row,.pull-stat,.pull-body,.github-link')).filter(el=>!el.classList.contains('wide')&&el.scrollWidth>el.clientWidth+3).map(x=>[x.className,x.scrollWidth-x.clientWidth]),dialogs:document.querySelectorAll('dialog[open]').length,charts:document.querySelectorAll('canvas,.pull-history svg').length})`,
  )
  assert.equal(info.broken, 0)
  log.push({ name, ...info })
  if (info.overflow.length) console.log(name, JSON.stringify(info.overflow.slice(0, 4)))
  const shot = await send('Page.captureScreenshot', { format: 'png' })
  fs.writeFileSync(work + '/' + name + '.png', Buffer.from(shot.data, 'base64'))
}
const size = async (width, height) => {
  await send('Emulation.setDeviceMetricsOverride', {
    width,
    height,
    mobile: true,
    deviceScaleFactor: 1,
  })
  await sleep(130)
}
const back = async () => {
  await evaluate('tideBack()')
  await sleep(120)
}
const inject = async (obj) => {
  await evaluate('mobileEvent("file",' + JSON.stringify(JSON.stringify(obj)) + ')')
  await sleep(110)
}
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
  await send('Network.enable')
  await send('Fetch.enable', { patterns: [{ urlPattern: '*' }] })
  await send('Page.addScriptToEvaluateOnNewDocument', { source: '(' + stub.toString() + ')()' })
  await size(375, 812)
  await send('Page.navigate', { url: 'https://appassets.androidplatform.net/index.html' })
  await sleep(900)
  await snap('welcome')
  await click('[aria-label="数据管理"]')
  await snap('github-night')
  const profile = 'https://github.com/washls'
  assert.equal(await evaluate("document.querySelector('dialog .github-link').href"), profile)
  assert.ok(
    fs
      .readFileSync('android/native/MainActivity.java', 'utf8')
      .includes('GITHUB_PROFILE = "' + profile + '"'),
  )
  assert.ok(
    await evaluate(
      "document.querySelector('dialog .github-link').getBoundingClientRect().height >= 44",
    ),
  )
  await evaluate(`document.querySelector('.github-link').addEventListener('click',e=>{
    e.preventDefault()
    test.external=e.currentTarget.href
  },{once:true})`)
  await click('dialog .github-link')
  assert.equal(await evaluate('test.external'), profile)
  assert.equal(await evaluate('test.calls.length'), 0)
  await back()
  await button('查看演示档案')
  await snap('home')
  await button('图鉴')
  await snap('gallery')
  await evaluate('document.querySelector("main").scrollTo(0,280)')
  await click('.card')
  await snap('detail')
  await back()
  assert.equal(await evaluate('document.querySelector("main").scrollTop'), 280)
  await evaluate('document.querySelector("main").scrollTo(0,0)')
  await button('进度')
  await snap('bar')
  await button('表格')
  await snap('table')
  await button('图鉴')
  await button('脱敏长图')
  await sleep(800)
  assert.ok(await evaluate('test.out.png.length>1000'))
  await button('分析')
  await snap('analysis')
  const selected = async () =>
    evaluate("document.querySelector('.pull-person[aria-pressed=true]').getAttribute('aria-label')")
  const ratio = () => evaluate("document.querySelector('.pull-stat b').textContent")
  assert.match(await selected(), /爱弥斯.*62/)
  assert.equal(await ratio(), '54.5%')
  await click('.pull-person[aria-label^=绯雪]')
  assert.equal(await ratio(), '27.3%')
  assert.equal(await evaluate("document.querySelector('.point-name').textContent"), '绯雪')
  await evaluate(
    "document.querySelector('.pull-hint').dispatchEvent(new MouseEvent('click',{bubbles:true}))",
  )
  await snap('analysis-detail')
  assert.equal(await evaluate("document.querySelector('dialog .detailHead h2').textContent"), '绯雪')
  await back()
  await click('[aria-label="切换主题"]')
  await snap('analysis-day')
  assert.match(await selected(), /绯雪/)
  await click('[aria-label="切换主题"]')
  const rect = await evaluate(
    "document.querySelector('.pull-history svg').getBoundingClientRect().toJSON()",
  )
  const pos = (pull, count) => ({
    x: rect.x + ((38 + (294.4 * pull) / 80) * rect.width) / 350,
    y: rect.y + ((164 - (144 * count) / 11) * rect.height) / 194,
  })
  await send('Input.dispatchMouseEvent', {
    type: 'mousePressed',
    ...pos(18, 1),
    button: 'left',
    buttons: 1,
    clickCount: 1,
  })
  await sleep(80)
  assert.match(await selected(), /今汐/)
  for (const [pull, count] of [
    [62, 6],
    [64, 7],
    [68, 8],
    [69, 9],
    [71, 10],
    [75, 11],
  ]) {
    await send('Input.dispatchMouseEvent', {
      type: 'mouseMoved',
      ...pos(pull, count),
      button: 'left',
      buttons: 1,
    })
    await sleep(60)
    assert.ok((await selected()).includes('第 ' + pull + ' 抽'))
  }
  await send('Input.dispatchMouseEvent', {
    type: 'mouseReleased',
    ...pos(75, 11),
    button: 'left',
    buttons: 0,
    clickCount: 1,
  })
  assert.equal(await ratio(), '100.0%')
  await evaluate(
    "const sel=document.querySelector('[aria-label=分析卡池]');sel.value='2';sel.dispatchEvent(new Event('change',{bubbles:true}))",
  )
  await sleep(170)
  assert.equal(
    await evaluate(
      "document.querySelector('.pull-dist .pull-people img').getAttribute('src').startsWith('assets/icons/')",
    ),
    true,
  )
  await snap('analysis-weapon')
  await button('规划')
  await snap('plan')
  await click('main [data-jump]')
  await snap('result')
  assert.match(await evaluate('document.body.innerText'), /60.85%/)
  await click('[aria-label="切换主题"]')
  await button('总览')
  await snap('day')
  await size(320, 640)
  await click('[aria-label="数据管理"]')
  await snap('github-320')
  assert.ok(await evaluate("document.querySelector('.github-link').parentElement.clientHeight <= 44"))
  await back()
  for (const [w, h] of [
    [320, 640],
    [412, 915],
    [812, 375],
    [768, 1024],
  ]) {
    await size(w, h)
    for (const t of ['总览', '图鉴', '分析', '规划']) {
      await button(t)
      await snap(t + w)
    }
  }
  await size(375, 812)
  await button('退出演示')
  assert.equal(await evaluate('JSON.parse(test.saved).accounts.length'), 0)
  await inject(fixture)
  await button('确认合并')
  await back()
  await inject(fixture)
  await button('确认合并')
  await back()
  assert.equal(await evaluate('JSON.parse(test.saved).accounts[0].book.draws.length'), 3)
  await evaluate('Object.defineProperty(AbortSignal,"any",{value:undefined,configurable:true})')
  await button('同步记录')
  await sleep(1000)
  await snap('summary')
  assert.equal(await evaluate('test.calls.length'), 13)
  assert.equal(await evaluate('JSON.parse(test.saved).accounts[0].book.draws.length'), 29)
  assert.equal(await evaluate('test.saved.includes("record_id")'), false)
  await back()
  await evaluate('test.fail=8')
  await button('同步记录')
  await sleep(900)
  assert.match(await evaluate('document.body.innerText'), /12 \/ 13/)
  await back()
  await evaluate('test.uid="100000002"')
  await button('同步记录')
  await sleep(300)
  assert.match(await evaluate('document.body.innerText'), /账号不一致/)
  await back()
  await inject({ ...fixture, uid: '100000002' })
  await button('确认合并')
  await back()
  await click('[aria-label="数据管理"]')
  await snap('settings')
  await evaluate("document.querySelector('.github-link').scrollIntoView({block:'center'})")
  await snap('github-day')
  await button('切换账号')
  await snap('accounts')
  await click('dialog button span.grow')
  assert.equal(await evaluate('JSON.parse(test.saved).active'), '100000001')
  await click('[aria-label="数据管理"]')
  await button('备份 JSON')
  assert.equal(await evaluate('JSON.parse(test.out.json).draws.length'), 29)
  await click('[aria-label="数据管理"]')
  await button('恢复上一次记录')
  await button('确认恢复')
  assert.equal(await evaluate('JSON.parse(test.saved).accounts[0].book.draws.length'), 3)
  await send('Page.reload')
  await sleep(900)
  assert.match(await evaluate('document.body.innerText'), /累计唤取/)
  await inject({ format: 'wrong' })
  assert.match(await evaluate('document.body.innerText'), /操作提示/)
  await back()
  const many = {
    ...fixture,
    uid: '100000003',
    draws: Array.from({ length: 17 }, (_, i) => ({
      ...fixture.draws[i % 3],
      name: i === 8 ? '无图测试角色' : fixture.draws[i % 3].name,
      id: i === 8 ? '9999999' : fixture.draws[i % 3].id,
      time: '2026-01-02 00:00:' + String(i).padStart(2, '0'),
    })),
  }
  await inject(many)
  await button('确认合并')
  await back()
  await button('分析')
  await snap('analysis-repeat')
  assert.equal(
    await evaluate("document.querySelectorAll('.pull-history svg > circle[data-step]').length"),
    1,
  )
  assert.ok((await selected()).includes('无图测试角色'))
  assert.equal(await ratio(), '100.0%')
  assert.match(await evaluate("document.querySelector('.pull-stat').textContent"), /17 \/ 17/)
  await click('[aria-label$=下一页]')
  assert.equal(await evaluate("document.querySelectorAll('.pull-person').length"), 5)
  await click('[aria-label$=上一页]')
  assert.equal(await evaluate("document.querySelectorAll('.pull-person').length"), 6)
  await inject({ ...fixture, uid: '100000004', draws: [fixture.draws[0]], complete: [] })
  await button('确认合并')
  await back()
  await button('分析')
  await snap('analysis-none')
  assert.match(await evaluate("document.querySelector('.pull-dist').innerText"), /暂无完整出金区间/)
  assert.deepEqual(errors, [])
  assert.ok(
    log.every((s) => s.overflow.length === 0),
    'layout overflow',
  )
  console.log(
    'PASS',
    log.length,
    'views, demo, JSON roundtrip, sync, dedup, account mismatch, undo, restart',
  )
} finally {
  fs.writeFileSync(work + '/results.json', JSON.stringify({ log, errors }, null, 2))
  if (errors.length) console.log(errors.slice(0, 2))
  await send('Browser.close').catch(() => {})
}
