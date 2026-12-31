import { materialFixture,mockPin } from '../../tests/material-fixture.ts'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
const appVersion = JSON.parse(fs.readFileSync('package.json','utf8')).version
const publicPin=JSON.parse(fs.readFileSync('src/materialKey.json','utf8')).spki
let fixtureMode=false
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
    if(m.method==='Runtime.bindingCalled'&&m.params.name==='qaBuiltin'){
      const [id,name]=JSON.parse(m.params.payload)
      assert.ok(Number.isSafeInteger(id)&&/^(icons|portraits)\/[1-9]\d*\.webp$/.test(name))
      const b64=fs.readFileSync(path.resolve(process.env.TIDE_WEB_ROOT||'_work/android/assets/site','assets',name)).toString('base64')
      void send('Runtime.evaluate',{expression:'window.materialReply('+id+',"'+b64+'")'})
    }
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
        const bytes = fs
          .readFileSync(
            path.resolve((process.env.TIDE_WEB_ROOT || '_work/android/assets/site') + u.pathname),
          )
        // After testing the untouched APK, use a throwaway public key ONLY in the
        // mock browser response for synthetic future releases. Never patch the APK.
        const body = (fixtureMode && u.pathname==='/ui.js'?Buffer.from(bytes.toString().replace(publicPin,mockPin)):bytes).toString('base64')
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
const changeField = async (selector, value) => {
  await evaluate(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)})
    const select = el instanceof HTMLSelectElement
    const input = select ? HTMLSelectElement : HTMLInputElement
    Object.getOwnPropertyDescriptor(input.prototype, 'value').set.call(el, ${JSON.stringify(value)})
    el.dispatchEvent(new Event(select ? 'change' : 'input',{ bubbles: true }))
  })()`)
  await sleep(120)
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
  window.test = {
    saved: '', out: {}, calls: [], fail: 0, uid: '100000001', cloud: 0,
    opens: [], finishes: [], resets: 0,
  }
  window.Tide = {
    material(id,op,key,value){
      const done=v=>setTimeout(()=>materialReply(id,v),0)
      if(op==='get'){
        if(key==='manifest')test.manifestCount=(test.manifestCount||0)+1
        if(!test.release)return done(null)
        if(key==='manifest')return done(test.release)
        test.assetCalls=(test.assetCalls||0)+1
        const [a,b]=value.split('-').map(Number)
        return setTimeout(()=>done(btoa(atob(test.resourceZIP).slice(a,b+1))),test.resourceDelay||0)
      }
      if(op==='builtin'){
        window.qaBuiltin(JSON.stringify([id,key]))
        return
      }
      if(op==='read')return done(localStorage.getItem('mat.'+key)||'')
      if(op==='write'){localStorage.setItem('mat.'+key,value);return done('')}
      if(op==='prune'){
        for(const name of Object.keys(localStorage))
          if(name.startsWith('mat.') && name!=='mat.index' && !value.includes(name.slice(4)))localStorage.removeItem(name)
        return done('')
      }
      done(null)
    },
    load() {
      return localStorage.getItem('qa') || ''
    },
    save(text) {
      if (test.failSave) return false
      test.saved = text
      localStorage.setItem('qa', text)
      return true
    },
    pick() {},
    cover(page) { return localStorage.getItem('cover-' + page) || '' },
    setCover(page,value){ localStorage.setItem('cover-'+page,value); return true },
    update(action){
      test.updates = [...(test.updates||[]), action]
      if(action==='check') mobileEvent('update:available','1.1.2 · 19 MB')
      if(action==='download') mobileEvent('update:ready','1.1.2')
      if(action==='local') mobileEvent('update:error','签名与已安装的潮迹不同，已阻止更新。')
    },
    cancel() {},
    resetLogin() {
      test.resets++
      localStorage.removeItem('qaLogins')
      window.mobileEvent('ok', '已清除')
    },
    write(kind, value) {
      test.out[kind] = value
    },
    systemTheme() {},
    exit() {},
    hasLogin(uid) {
      return JSON.parse(localStorage.qaLogins || '[]').includes(uid)
    },
    openCloud(uid, fresh, attempt) {
      test.cloud++
      test.opens.push([uid, fresh, attempt])
      const link = 'https://aki-gm-resources.aki-game.com/aki/gacha/index.html#/record?player_id=' +
        test.uid + '&record_id=fixture&resources_id=demo&svr_id=cn'
      test.deliver = () => mobileEvent('history', link, attempt)
      if (!test.hold) setTimeout(test.deliver, 100)
    },
    finishCloud(attempt, uid) {
      test.finishes.push([attempt, uid, JSON.parse(localStorage.qa || '{}').active])
      if (test.failLogin) return false
      if (uid && !this.hasLogin(uid))
        localStorage.qaLogins = JSON.stringify([...JSON.parse(localStorage.qaLogins || '[]'), uid])
      return true
    },
    query(id, b) {
      const x = JSON.parse(b),
        p = Number(x.cardPoolType)
      test.calls.push(p)
      if (test.offline) return setTimeout(() => window.tideReply(id, ''), 5)
      const item = {
        time: '2026-02-01 12:34:56',
        resourceId: '21010015',
        name: '演示长刃',
        resourceType: '武器',
        qualityLevel: 3,
      }
      let data = [item, item]
      if (test.poolRows) data = test.poolRows[p] ?? []
      else if (test.assetsDemo) {
        data = p > 2 ? [] : [{
          ...item,
          qualityLevel: 5,
          resourceId: p === 1 ? '9991' : '21099999',
          name: p === 1 ? '未收录角色' : '未收录武器',
          resourceType: p === 1 ? '角色' : '武器',
        }]
      }
      setTimeout(
        () =>
          window.tideReply(
            id,
            JSON.stringify({
              code: test.fail === p ? -1 : 0,
              playerId: test.uid,
              cardPoolType: p,
              data,
            }),
          ),
        test.delay || 5,
      )
    },
  }
}
const log = []
async function snap(name) {
  await sleep(460)
  const info = await evaluate(
    `({size:[innerWidth,innerHeight],broken:Array.from(document.images).filter(x=>x.complete&&!x.naturalWidth).length,overflow:Array.from(document.querySelectorAll('main,button,.panel,.kpis,.toolbar,.modalInner,.card,[role=navigation],.seg,.planGrid,.caption,.paneltop,.pull-heading,.pull-row,.pull-stat,.pull-body,.github-link')).filter(el=>!el.classList.contains('wide')&&el.scrollWidth>el.clientWidth+3).map(x=>[x.className,x.scrollWidth-x.clientWidth]),dialogs:document.querySelectorAll('dialog[open]').length,charts:document.querySelectorAll('canvas,.pull-history svg,.month-bars').length})`,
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
const pastedPage = (uid = '100000001') =>
  '网页无法打开\\\r\n位于 https\\://aki-gm-resources.aki-game.com/aki/gacha/index.html#/record?player_id=' +
  uid +
  '&amp;record_id=demo%2Bpaste&amp;resources_id=demo&amp;svr_id=cn&amp;platform=Android 的网页无法加载，因为：\nnet::ERR_INTERNET_DISCONNECTED'
const paste = async (text) => {
  await evaluate(
    '(()=>{const clip=new DataTransfer();clip.setData("text/plain",' +
      JSON.stringify(text) +
      ');document.querySelector(".record-paste input").dispatchEvent(new ClipboardEvent("paste",{bubbles:true,cancelable:true,clipboardData:clip}))})()',
  )
  await sleep(100)
}
async function checkCloudAccounts() {
  const a = '100000001', b = '100000002', c = '100000003'
  const other = async () => {
    await click('[aria-label="数据管理"]')
    await button('切换账号')
    await button('同步其他账号')
  }
  const deliver = async () => {
    await evaluate('test.deliver()')
    await sleep(100)
  }
  const finish = async (id, uid, active) =>
    assert.deepEqual(await evaluate('test.finishes.at(-1)'), [id, uid, active])

  // First record which UID was actually saved, then open a separate login.
  await evaluate('test.hold=true')
  await button('云鸣潮同步')
  await deliver()
  assert.deepEqual(await evaluate('test.opens'), [['', false, 1]])
  await finish(1, a, a)
  await back()
  await other()
  await deliver()
  assert.match(await evaluate("document.querySelector('dialog').innerText"), /已登录当前账号/)
  assert.equal(await evaluate('test.calls.length'), 13)
  await back()
  await finish(2, '', a)

  // A late reply from an abandoned attempt cannot complete or cancel its replacement.
  await evaluate('test.stale=test.deliver;test.uid="100000002"')
  await other()
  assert.deepEqual(await evaluate('test.opens.at(-1)'), [a, true, 3])
  await evaluate("test.stale();mobileEvent('cancel','',2);mobileEvent('error','过期回调',2)")
  assert.equal(await evaluate('test.calls.length'), 13)
  await deliver()
  await finish(3, b, b)
  assert.equal(await evaluate('test.resets'), 0)
  assert.deepEqual(await evaluate("JSON.parse(localStorage.qa).accounts.map(a=>a.book.uid)"), [a, b])
  await back()
  await send('Page.reload')
  await sleep(800)
  await evaluate('test.hold=true;test.uid="100000002"')
  await button('同步记录')
  await deliver()
  assert.deepEqual(await evaluate('test.opens'), [[b, false, 1]])
  await finish(1, b, b)
  await back()
  await button('10••••002')
  assert.equal(await evaluate("document.querySelectorAll('dialog .badge.good').length"), 2)
  await snap('saved-logins')
  await click('dialog button span.grow')
  await evaluate('test.uid="100000001"')
  await button('同步记录')
  await deliver()
  assert.deepEqual(await evaluate('test.opens.at(-1)'), [a, false, 2])
  await finish(2, a, a)
  await back()
  await other()
  await deliver()
  await button('同步当前账号')
  await sleep(400)
  await finish(3, a, a)
  await back()
  await other()
  await evaluate("mobileEvent('cancel','',4)")
  await finish(4, '', a)
  await other()
  await evaluate("mobileEvent('error','无法打开登录页',5)")
  await finish(5, '', a)
  await back()

  await evaluate('test.uid="100000003";test.failSave=true')
  await other()
  await deliver()
  await finish(6, '', a)
  assert.match(await evaluate("document.querySelector('dialog').innerText"), /未保存/)
  await back()
  await evaluate('test.failSave=false;test.failLogin=true')
  await other()
  await deliver()
  await finish(7, c, c)
  assert.match(await evaluate("document.querySelector('dialog [role=alert]').innerText"), /记录已保存/)
  assert.deepEqual(await evaluate('JSON.parse(localStorage.qaLogins)'), [a, b])
  await back()
  await other()
  await button('取消')
  await deliver()
  await finish(8, '', c)
  assert.equal(await evaluate('test.finishes.length'), 8)
  assert.equal(await evaluate('test.resets'), 0)
  await click('[aria-label="数据管理"]')
  await button('清除所有官网登录状态')
  await button('确认清除')
  assert.equal(await evaluate('test.resets'), 1)
  assert.deepEqual(await evaluate("JSON.parse(localStorage.qa).accounts.map(a=>a.book.uid)"), [a, b, c])
  await evaluate("localStorage.removeItem('qa')")
  await send('Page.reload')
  await sleep(900)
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
  await send('Runtime.addBinding',{name:'qaBuiltin'})
  await send('Page.enable')
  await send('Network.enable')
  await send('Fetch.enable', { patterns: [{ urlPattern: '*' }] })
  await send('Page.addScriptToEvaluateOnNewDocument', { source: '(' + stub.toString() + ')()' })
  await size(375, 812)
  await send('Page.navigate', { url: 'https://appassets.androidplatform.net/index.html' })
  await sleep(900)
  await checkCloudAccounts()
  await snap('welcome')
  await button('独立试算')
  assert.ok(await evaluate("!!document.querySelector('.planGrid')"))
  assert.equal(await evaluate('test.calls.length'), 0)
  await back()
  await button('换图')
  await snap('cover-picker')
  assert.equal(await evaluate("document.querySelectorAll('.cover-choices button').length"), 67)
  await button('长离')
  await sleep(470)
  assert.equal(await evaluate("Tide.cover(0)"), '1205')
  await button('图鉴')
  await snap('cover-gallery')
  await button('换图')
  const {root: dom} = await send('DOM.getDocument')
  const {nodeId} = await send('DOM.querySelector',{nodeId:dom.nodeId, selector:'.cover-picker input[type=file]'})
  await send('DOM.setFileInputFiles',{nodeId,files:[path.resolve('tools/tide-icon.png')]})
  await sleep(780)
  assert.ok(await evaluate("Tide.cover(1).startsWith('data:image/webp;base64,')"))
  await snap('cover-custom')
  await button('分析')
  await size(320,640)
  await button('换图')
  await snap('cover-small')
  assert.ok(await evaluate("Array.from(document.querySelectorAll('.cover-choices button')).every(el=>el.scrollHeight<=el.clientHeight+1)"))
  await back()
  assert.equal(await evaluate("document.querySelectorAll('dialog[open]').length"), 0)
  await button('换图')
  await button('忌炎')
  await sleep(500)
  assert.equal(await evaluate("Tide.cover(2)"), '1404')
  await size(375,812)
  await send('Page.reload')
  await sleep(850)
  assert.ok(await evaluate("document.querySelector('main img').src.endsWith('1205.webp')"))
  await button('换图')
  await button('恢复默认')
  await sleep(530)
  assert.ok(await evaluate("Tide.cover(0)==='' && Tide.cover(2)==='1404' && Tide.cover(1).startsWith('data:')"))
  await click('[aria-label="数据管理"]')
  assert.ok((await evaluate("document.querySelector('dialog').textContent")).includes('v'+appVersion))
  await click('[aria-label="版本更新"]')
  assert.ok((await evaluate("document.querySelector('dialog').textContent")).includes('当前版本　'+appVersion))
  await button('检查更新')
  await snap('update-available')
  await button('下载更新')
  await button('覆盖安装')
  await button('选择本地 APK')
  assert.match(await evaluate("document.querySelector('dialog').innerText"),/已阻止/)
  assert.deepEqual(await evaluate('test.updates'),['check','download','install','local'])
  assert.equal(await evaluate('test.saved'), '')
  await back()
  await click('[aria-label="切换主题"]')
  assert.ok(await evaluate("document.getAnimations().some(a=>a.effect.getTiming().duration===420)"))
  await sleep(520)
  await click('[aria-label="切换主题"]')
  await sleep(520)
  assert.equal(await evaluate('document.documentElement.dataset.theme'), 'night')
  await send('Emulation.setEmulatedMedia', {features:[{name:'prefers-reduced-motion',value:'reduce'}]})
  await click('[aria-label="切换主题"]')
  assert.equal(await evaluate("document.getAnimations().some(a=>a.effect.getTiming().duration===420)"),false)
  await click('[aria-label="切换主题"]')
  await send('Emulation.setEmulatedMedia',{features:[]})
  await button('粘贴记录链接')
  await paste(pastedPage() + '\n' + pastedPage('100000002'))
  assert.ok(await evaluate("document.querySelector('.record-paste button').disabled"))
  assert.match(await evaluate("document.querySelector('dialog').innerText"), /多条/)
  await paste(pastedPage())
  await snap('paste-night')
  assert.equal(await evaluate('test.calls.length + test.cloud'), 0)
  await back()
  await button('粘贴记录链接')
  assert.equal(await evaluate("document.querySelector('.record-paste input').value"), '')
  await back()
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
  assert.deepEqual(
    await evaluate(`Array.from(document.querySelectorAll('.pool'), el =>
      ['.pool-pity','.pool-left'].map(q => el.querySelector(q)?.textContent)).slice(0,2)`),
    [['47 / 80', '至多 33 抽出金'], ['19 / 80', '至多 61 抽出金']],
  )
  assert.match(await evaluate("document.querySelector('.pool-title').textContent"), /角色活动.*小保底/)
  await click('.account-totals summary')
  assert.ok(await evaluate("document.querySelector('.account-totals').open"))
  await click('.pool')
  assert.equal(await evaluate('document.querySelector("[aria-label=卡池]").value'), '1')
  await back()
  await button('抽卡总结')
  await snap('pull-summary')
  assert.deepEqual(
    await evaluate("Array.from(document.querySelectorAll('.recap-metrics strong'), n=>n.textContent)"),
    ['66.7%', '21金', '71.3抽', '48.8抽'],
  )
  assert.equal(await evaluate("document.querySelectorAll('.recap-item').length"), 20)
  await button('逐次显示')
  assert.equal(await evaluate("document.querySelectorAll('.recap-item').length"), 21)
  await click('.recap-item')
  assert.equal(await evaluate("document.querySelector('dialog .detailHead h2').textContent"), '灼霜')
  await back()
  assert.ok(await evaluate("document.querySelector('.recap-highlight')!==null"))
  await button('合并显示')
  await click('.recap-history [aria-label="下一页"]')
  assert.equal(await evaluate("document.querySelectorAll('button.recap-line').length"), 3)
  await click('.recap-pools button:nth-child(2)')
  assert.match(await evaluate("document.querySelector('.recap-current').textContent"), /19 \/ 80/)
  assert.equal(await evaluate("document.querySelectorAll('button.recap-line').length"), 5)
  await button('近期版本总结')
  await snap('recent-versions')
  assert.equal(await evaluate("document.querySelector('.recap-highlight')"), null)
  assert.ok(await evaluate("!!document.querySelector('.recap-scope .recap-range')"))
  assert.ok(await evaluate(`document.querySelector('.recap-version[data-empty=true]').offsetHeight < 70`))
  assert.deepEqual(
    await evaluate("Array.from(document.querySelectorAll('.recap-version-head h2'), el=>el.textContent)"),
    ['V4.0 限定卡池', 'V3.8 限定卡池', 'V3.7 限定卡池'],
  )
  assert.match(await evaluate("document.querySelector('.recap-version').textContent"), /暂无限定池记录/)
  await click('.recap-more')
  assert.ok(await evaluate("document.querySelectorAll('.recap-version').length>3"))
  await click('.recap-version [data-star="4"]')
  assert.match(await evaluate("document.querySelector('dialog .detailHead small').textContent"), /4 星/)
  await back()
  await back()
  assert.ok(await evaluate("document.querySelector('.dashboard')!==null"))
  await button('图鉴')
  await snap('gallery')
  await click('.gallery-date')
  await changeField('[aria-label=起始日期]', '2026-12-01')
  await back()
  assert.ok(await evaluate("document.querySelector('#gallery-range').hidden"))
  assert.match(await evaluate("document.querySelector('.gallery-range-label').textContent"), /2026\.12\.01/)
  await click('.gallery-reset')
  assert.equal(await evaluate("document.querySelector('[aria-label=起始日期]').value"), '')
  await changeField('[aria-label=星级]', '')
  await click('.pages button:last-child')
  await evaluate('document.querySelector("main").scrollTo(0,280)')
  await click('.card')
  await snap('detail')
  await back()
  assert.equal(await evaluate('document.querySelector("main").scrollTop'), 280)
  assert.match(await evaluate("document.querySelector('.pages').textContent"), /2 \/ /)
  assert.equal(await evaluate("document.querySelector('[aria-label=星级]').value"), '')
  await click('.gallery-reset')
  assert.equal(await evaluate("document.querySelector('[aria-label=星级]').value"), '5')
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
  const monthArt = () => evaluate("document.querySelector('.month-art')?.alt")
  const focusMonth = () => evaluate("document.querySelector('.month-report').scrollIntoView({block:'center'})")
  assert.equal(await monthArt(), '绯雪')
  await click('.month-nav button:first-child')
  await focusMonth()
  await snap('monthly')
  assert.equal(await monthArt(), '爱弥斯')
  assert.deepEqual(await evaluate("Array.from(document.querySelectorAll('.month-values b'),b=>b.textContent)"), ['100','3','52.3抽'])
  await click('.month-person:nth-child(2)')
  assert.equal(await monthArt(), '长离')
  await click('.month-bar:first-child')
  assert.equal(await evaluate("document.querySelector('.month-empty')?.textContent"), '本月未获得五星')
  assert.equal(await evaluate("document.querySelector('.month-values div:last-child b').textContent"), '—')
  await click('.month-bar:nth-child(6)')
  await evaluate("document.querySelector('main').scrollTo(0,0)")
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
  await focusMonth()
  await snap('monthly-day')
  assert.equal(await monthArt(), '爱弥斯')
  await evaluate("document.querySelector('main').scrollTo(0,0)")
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

  // The marker itself supports taps for details and horizontal dragging for selection.
  const key = async (key, code) => {
    for (const type of ['keyDown', 'keyUp'])
      await send('Input.dispatchKeyEvent', { type, key, code: key, windowsVirtualKeyCode: code })
    await sleep(120)
  }
  await evaluate("document.querySelector('.pull-history svg').focus()")
  await key('Home', 36)
  assert.match(await selected(), /今汐/)
  await key('ArrowRight', 39)
  assert.match(await selected(), /第 26 抽/)
  await key('ArrowLeft', 37)
  await key('Enter', 13)
  assert.equal(await evaluate("document.querySelector('dialog .detailHead h2').textContent"), '今汐')
  await key('Escape', 27)
  assert.ok(await evaluate("document.activeElement.matches('.pull-history svg')"))

  await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 })
  const touch = async (type, x, y) => {
    await send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] })
    await sleep(25)
  }
  const marker = () => evaluate("document.querySelector('.pull-hint rect').getBoundingClientRect().toJSON()")
  const hint = await marker()
  const startX = hint.x + hint.width / 2, startY = hint.y + hint.height / 2
  await touch('touchStart', startX, startY)
  for (let i = 1; i <= 10; i++)
    await touch('touchMove', startX + (pos(62, 6).x - startX) * i / 10, startY)
  await touch('touchEnd')
  assert.match(await selected(), /爱弥斯.*62/)
  assert.equal(await ratio(), '54.5%')
  assert.equal(await evaluate('document.querySelector("main").scrollTop'), 0)
  // Let Chromium finish the drag before starting a separate tap.
  await sleep(400)
  const activeHint = await marker()
  await touch('touchStart', activeHint.x + 12, activeHint.y + 12)
  await touch('touchEnd')
  await sleep(180)
  assert.equal(await evaluate("document.querySelector('dialog .detailHead h2').textContent"), '爱弥斯')
  await back()
  const from = pos(42, 3)
  await touch('touchStart', from.x, from.y)
  for (let i = 1; i <= 10; i++) await touch('touchMove', from.x, from.y - i * 10)
  await touch('touchEnd')
  await sleep(300)
  assert.ok(await evaluate('document.querySelector("main").scrollTop > 10'))
  assert.match(await selected(), /爱弥斯.*62/)
  await send('Emulation.setTouchEmulationEnabled', { enabled: false })
  await evaluate('document.querySelector("main").scrollTo(0,0)')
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
  await focusMonth()
  await snap('monthly-weapon')
  assert.ok(await evaluate("document.querySelector('.month-item')?.getAttribute('src').startsWith('assets/icons/')"))
  assert.ok(await evaluate("Array.from(document.querySelectorAll('.month-person b')).every(b=>b.scrollWidth<=b.clientWidth)"))
  // Exercise separate commits, not one batched change. A duplicate sibling key used to leak one chart per switch.
  const poolStates = await evaluate(`(async()=>{
    const states = []
    const picker = document.querySelector('[aria-label=分析卡池]')
    for(let i=0;i<30;i++){
      picker.value = ['1','2','12','3','4'][i%5]
      picker.dispatchEvent(new Event('change',{bubbles:true}))
      await new Promise(requestAnimationFrame)
      states.push([
        document.querySelector(".analysisGrid").children.length,
        document.querySelectorAll(".pull-dist").length,
        document.querySelectorAll(".month-report").length,
        document.querySelectorAll(".pull-person").length,
      ])
    }
    return states
  })()`)
  poolStates.forEach((state, i) => assert.deepEqual(state, [4, 1, 1, [11, 5, 1, 3, 1][i % 5]]))
  assert.match(await evaluate("document.querySelector('.rating').innerText"), /样本不足.*还需 2 段/s)
  assert.equal(await evaluate("document.querySelectorAll('.facts button').length"), 1)
  await evaluate("document.querySelector('.rating').parentElement.scrollIntoView({block:'center'})")
  await snap('analysis-single')
  await button('规划')
  await snap('plan')
  await click('main [data-jump]')
  await snap('result')
  const budget = () => evaluate("Array.from(document.querySelectorAll('.resultNum strong'), e => e.textContent)")
  assert.deepEqual(await budget(), ['60.85%', '12,690 星声'])
  assert.deepEqual(
    await evaluate("Array.from(document.querySelectorAll('.plan-measures dd'), e => e.textContent)"),
    ['91.1 抽', '174 抽', '25,440 星声'],
  )
  await evaluate("test.chart = document.querySelector('.result canvas'); true")
  await changeField('.resources input', '25439')
  assert.deepEqual(await budget(), ['>99.99%', '1 星声'])
  await changeField('.resources input', '25440')
  assert.deepEqual(await budget(), ['100%', '0 星声'])
  await changeField('.resources input', '12750')
  await changeField('.form .two input', '5')
  assert.match(await evaluate("document.querySelector('.pity-source').textContent"), /手动试算/)
  await button('重新带入')
  assert.equal(await evaluate("document.querySelector('.form .two input').value"), '47')
  assert.deepEqual(await budget(), ['60.85%', '12,690 星声'])
  assert.ok(await evaluate("test.chart && test.chart === document.querySelector('.result canvas')"))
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
    await button('总览')
    await button('抽卡总结')
    await snap('pull-summary-' + w)
    await button('近期版本总结')
    await snap('recent-versions-' + w)
    assert.ok(
      await evaluate(`Array.from(document.querySelectorAll(
        '.recap-version-head h2,.recap-measures b,.recap-metrics strong,.recap-item>b'
      )).every(el=>el.scrollWidth<=el.clientWidth+1 && el.clientHeight<=parseFloat(getComputedStyle(el).lineHeight)+1)`),
    )
    for (const t of ['总览', '图鉴', '分析', '规划']) {
      await button(t)
      await snap(t + w)
      if (t === '分析' && w === 320) {
        await click('.month-nav button:first-child')
        await focusMonth()
        await snap('monthly-320')
      }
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
  await size(320, 640)
  await snap('sync-home-320')
  assert.equal(await evaluate("document.querySelector('main .mat-switch')"),null)
  await click('main [aria-label="同步选项"]')
  await snap('sync-options-320')
  assert.equal(await evaluate("document.querySelector('main .mat-switch input').checked"),true)
  await click('main .mat-switch')
  assert.equal(await evaluate('JSON.parse(localStorage.qa).syncMaterials'),false)
  await back()
  assert.equal(await evaluate("document.querySelector('main .mat-switch')"),null)
  const materialReads=await evaluate('test.manifestCount')
  assert.ok(materialReads>0)
  await click('main [aria-label="粘贴记录链接"]')
  await paste(pastedPage('100000002'))
  assert.match(await evaluate("document.querySelector('dialog').innerText"), /确认切换并同步/)
  assert.equal(await evaluate('test.calls.length'), 13)
  await paste(pastedPage())
  assert.match(await evaluate("document.querySelector('dialog').innerText"), /10••••001/)
  assert.equal(await evaluate("document.querySelector('dialog .mat-switch input').checked"),false)
  await snap('paste-day-320')
  await button('同步全部卡池')
  await sleep(800)
  assert.match(await evaluate('document.body.innerText'), /13 \/ 13/)
  assert.deepEqual(
    await evaluate('test.calls.slice(13)'),
    Array.from({ length: 13 }, (_, i) => i + 1),
  )
  assert.equal(await evaluate('test.cloud'), 1)
  assert.equal(await evaluate('test.finishes.length'), 1)
  assert.equal(await evaluate('JSON.parse(test.saved).accounts[0].book.draws.length'), 29)
  assert.equal(await evaluate('test.manifestCount'),materialReads)
  assert.doesNotMatch(await evaluate('test.saved'), /record_id|demo\+paste|ERR_INTERNET|https:/)
  await back()
  await size(375, 812)
  await evaluate('test.before = test.saved; test.offline = true')
  await click('[aria-label="数据管理"]')
  await button('粘贴记录链接')
  await paste(pastedPage())
  await button('同步全部卡池')
  await sleep(300)
  assert.match(await evaluate('document.body.innerText'), /检查网络/)
  assert.ok(await evaluate('test.saved === test.before && test.cloud === 1'))
  await evaluate('test.offline = false')
  await back()
  await evaluate('test.fail=8')
  await button('同步记录')
  await sleep(900)
  assert.match(await evaluate('document.body.innerText'), /12 \/ 13/)
  assert.equal(await evaluate("document.querySelector('.summaryList .warn').parentElement.textContent"), '角色新旅未刷新')
  assert.equal(await evaluate("document.querySelectorAll('.summaryList > div').length"), 13)
  await back()
  await evaluate('test.uid="100000002"')
  await button('同步记录')
  await sleep(300)
  assert.match(await evaluate('document.body.innerText'), /账号不一致/)
  assert.deepEqual(await evaluate('test.finishes.at(-1)'), [3, '', fixture.uid])
  await back()
  await inject({ ...fixture, uid: '100000002' })
  await button('确认合并')
  await back()
  assert.deepEqual(await evaluate('JSON.parse(localStorage.qaLogins)'), [fixture.uid])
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
  assert.equal(await evaluate("document.querySelectorAll('.month-person').length"), 17)
  assert.ok(await evaluate("document.querySelector('.month-people').scrollLeft>0"))
  await click('.month-person:nth-child(9)')
  assert.equal(await evaluate("document.querySelector('.month-initial').textContent"), '无')
  await click('.month-person:first-child')
  assert.equal(await evaluate("document.querySelector('.month-people').scrollLeft"), 0)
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
  // Two equal intervals and a separate weapon pool exercise the same totals in both views.
  const catalog = JSON.parse(fs.readFileSync('assets/catalog.json', 'utf8'))
  const purples = [
    '1202', '1204', '1202', '1504', '1204', '1202', '1102', '1204',
    '1504', '1202', '1204', '1106', '1307', '1403', '21010024', '21050044',
  ]
  const versionDraws = Array.from({ length: 140 }, (_, i) => {
    const n = i + 1
    const result =
      n === 60 ? '1203' : n === 120 ? '1213' : n % 8 === 0 ? purples.shift() : '21010013'
    const { id, name, kind, star } = catalog[result]
    const time = '2026-12-22 11:00:' + String(Math.floor(i / 10)).padStart(2, '0')
    return { id, name, kind, star, time, pool: n <= 120 ? 1 : 2 }
  })
  await size(320, 700)
  await inject({ ...fixture, uid: '100000024', draws: versionDraws, complete: ['1', '2'] })
  await button('确认合并')
  await back()
  await button('分析')
  assert.match(await evaluate("document.querySelector('.rating').innerText"), /样本不足.*还需 1 段/s)
  assert.match(await evaluate("document.querySelector('.facts').innerText"), /2 次 · 均为 60 抽/)
  await evaluate("document.querySelector('.rating').parentElement.scrollIntoView({block:'center'})")
  await snap('analysis-two-320')
  const tied = await evaluate("Array.from(document.querySelectorAll('.pull-person'), b => b.getAttribute('aria-label'))")
  assert.equal(tied.length, 2)
  for (const [i, person] of tied.entries()) {
    await evaluate(`document.querySelectorAll('.pull-person')[${i}].click()`)
    await sleep(100)
    assert.equal(await selected(), person)
    assert.equal(await ratio(), '100.0%')
    await evaluate("document.querySelector('.pull-hint').dispatchEvent(new MouseEvent('click',{bubbles:true}))")
    await sleep(100)
    assert.ok(person.startsWith(await evaluate("document.querySelector('dialog .detailHead h2').textContent")))
    await back()
  }
  await button('总览')
  await button('近期版本总结')
  await evaluate("document.querySelector('.recap-version').scrollIntoView()")
  await snap('recent-versions-four')
  assert.deepEqual(
    await evaluate(
      "Array.from(document.querySelectorAll('.recap-version:first-child .recap-measures b'), n=>n.textContent)",
    ),
    ['140', '2', '16', '22,400'],
  )
  assert.equal(await evaluate("document.querySelector('.recap-cost b').textContent"), '22,400')
  assert.match(
    await evaluate("document.querySelector('.recap-version .recap-counts').innerText"),
    /限定五星 1\s+常驻五星 1/,
  )
  assert.deepEqual(
    await evaluate(
      "Array.from(document.querySelectorAll('.recap-version [data-up=true] > b'), n=>Number(n.textContent))",
    ),
    [1, 4, 4, 2, 1, 1],
  )
  await size(375, 812)
  await inject({ ...fixture, uid: '100000004', draws: [fixture.draws[0]], complete: [] })
  await button('确认合并')
  await back()
  await button('分析')
  await snap('analysis-none')
  assert.match(await evaluate("document.querySelector('.rating').innerText"), /样本不足.*还需 3 段/s)
  assert.match(await evaluate("document.querySelector('.facts').innerText"), /≥1 抽/)
  assert.match(await evaluate("document.querySelector('.month-person').textContent"), /≥1 抽/)
  assert.equal(await evaluate("document.querySelector('.month-values div:last-child b').textContent"), '—')
  assert.match(await evaluate("document.querySelector('.pull-dist').innerText"), /暂无完整出金区间/)
  await button('总览')
  await button('抽卡总结')
  assert.match(await evaluate("document.querySelector('.recap-highlight h2').textContent"), /样本不足/)
  assert.equal(await evaluate("document.querySelector('.recap-highlight').innerText.includes('100000004')"), false)
  await snap('pull-summary-partial')
  await back()
  await evaluate('test.before=test.saved;test.fail=0;test.uid="100000005";test.calls=[];test.delay=500')
  await button('粘贴')
  await paste(pastedPage('100000005'))
  await button('确认切换并同步')
  await button('取消')
  await sleep(550)
  assert.ok(await evaluate('test.saved===test.before && test.calls.length===1'))
  await evaluate('test.delay=0;test.calls=[]')
  await button('粘贴')
  await paste(pastedPage('100000005'))
  await button('确认切换并同步')
  await sleep(800)
  assert.ok(await evaluate('test.calls.length===13 && JSON.parse(test.saved).active===test.uid'))
  assert.deepEqual(
    await evaluate('JSON.parse(test.saved).accounts.slice(0,-1)'),
    await evaluate('JSON.parse(test.before).accounts'),
  )
  await inject({
    ...fixture,
    uid: '100000006',
    draws: [{ ...fixture.draws[0], time: '2025-01-01 00:00:00' }, ...fixture.draws],
  })
  await button('确认合并')
  await back()
  await button('分析')
  assert.equal(await evaluate("document.querySelectorAll('.month-bar').length"), 13)
  assert.ok(await evaluate("document.querySelector('.month-bars').scrollLeft > 0"))
  await click('.month-nav button:first-child')
  assert.equal(await evaluate("document.querySelector('.month-nav strong').textContent"), '2025 年 12 月')
  assert.equal(await evaluate("document.querySelector('.month-empty').textContent"), '本月没有唤取记录')
  await click('.month-bar:first-child')
  assert.equal(await evaluate("document.querySelector('.month-bars').scrollLeft"), 0)
  assert.equal(await monthArt(), '安可')
  await button('总览')
  await click('[aria-label="数据管理"]')
  await button('素材管理')
  const untrusted=materialFixture()
  await evaluate('test.release="'+Buffer.from(JSON.stringify(untrusted.manifest)).toString('base64')+'"')
  await button('检查素材更新')
  await sleep(250)
  assert.match(await evaluate("document.querySelector('.mat-status').textContent"),/签名/)
  assert.equal(await evaluate('test.assetCalls||0'),0)
  await snap('signed-refused')
  await back()
  await evaluate("localStorage.removeItem('mat.index')")
  fixtureMode=true
  await send('Page.reload')
  await sleep(950)
  await click('[aria-label="数据管理"]')
  await button('素材管理')
  const offlineDir=fs.mkdtempSync(path.join(work,'offline-'))
  for(const legacy of [true,false]){
    const file=path.join(offlineDir,legacy?'v1.zip':'v2.zip')
    fs.writeFileSync(file,materialFixture('assets','4.1','1108',{legacy,pending:true}).pack)
    const {root}=await send('DOM.getDocument')
    const {nodeId}=await send('DOM.querySelector',{nodeId:root.nodeId,selector:'.material-panel input'})
    await send('DOM.setFileInputFiles',{nodeId,files:[file]})
    await sleep(300)
    for(let i=0;i<200&&await evaluate("document.querySelector('.mat-actions button').disabled");i++)await sleep(150)
    if(legacy){
      assert.match(await evaluate("document.querySelector('.mat-status').textContent"),/签名/)
      assert.equal(await evaluate("localStorage.getItem('mat.index')"),null)
      continue
    }
    assert.match(await evaluate("document.querySelector('.mat-title').textContent"),/签名已验证/,await evaluate("document.querySelector('.mat-status').textContent"))
    await snap('signed-approved')
    await button('回退到上一版素材')
    assert.match(await evaluate("document.querySelector('.mat-title').textContent"),/内置素材/)
  }
  await back()
  await click('main [aria-label="同步选项"]')
  assert.equal(await evaluate("document.querySelector('main .mat-switch input').checked"),false)
  await back()
  await evaluate('test.assetsDemo=true;test.uid="100000006";test.calls=[];test.fail=0')
  await button('同步记录')
  await sleep(850)
  await back()
  assert.equal(await evaluate('test.manifestCount||0'),0)
  await click('main [aria-label="同步选项"]')
  await click('main .mat-switch')
  await back()
  await button('图鉴')
  assert.ok(await evaluate("document.querySelectorAll('.card .fallback').length===2"))
  const original=await evaluate('JSON.stringify(JSON.parse(test.saved).accounts.at(-1).book.draws)')
  assert.ok(original.includes('未收录角色'))
  await button('总览')
  const fixturePack=materialFixture()
  await evaluate('test.release="'+Buffer.from(JSON.stringify(fixturePack.manifest)).toString('base64')+'";test.resourceZIP="'+Buffer.from(fixturePack.pack).toString('base64')+'";test.resourceDelay=390')
  await button('同步记录')
  await sleep(650)
  await back()
  await button('图鉴')
  await evaluate("Array.from(document.querySelectorAll('.card')).find(x=>x.textContent.includes('未收录角色')).click()")
  await sleep(140)
  assert.equal(await evaluate("document.querySelector('.detailHead h2').textContent"),'未收录角色')
  await sleep(2400)
  assert.equal(await evaluate("document.querySelector('.detailHead h2').textContent"),'测试新角色')
  assert.match(await evaluate("document.querySelector('.pair').textContent"),/测试新专武/)
  assert.equal(await evaluate('JSON.stringify(JSON.parse(test.saved).accounts.at(-1).book.draws)'),original)
  await snap('materials-detail')
  await back()
  assert.equal(await evaluate("document.querySelectorAll('.card img[src^=\"data:image\"]').length"),2)
  await button('分析')
  assert.equal(await monthArt(),'测试新角色')
  assert.ok(await evaluate("document.querySelector('.pull-people img[src^=\"data:image\"]')!==null"))
  await focusMonth()
  await snap('materials-month')
  // Only the active, signed fixture contains 9991. Both import routes must see it.
  const fromPack = {
    resourceId: '9991', name: '测试新角色', resourceType: '新分类',
    qualityLevel: 5, time: '2026-03-01 00:00:00',
  }
  const beforeImport = await evaluate('localStorage.qa')
  await inject({ uid: '100000006', data: [{ ...fromPack, pool: 1 }] })
  assert.match(await evaluate("document.querySelector('dialog').innerText"), /导入确认/)
  await back()
  await button('总览')
  const poolRows = {
    1: [fromPack],
    2: [{ ...fromPack, resourceId: '29999999', name: '测试未知武器' }],
  }
  await evaluate('test.poolRows=' + JSON.stringify(poolRows))
  await button('同步记录')
  await sleep(500)
  const issue = await evaluate("document.querySelector('dialog').innerText")
  assert.match(issue, /未知物品类型.*武器活动.*测试未知武器.*原始类型.*新分类/s)
  assert.doesNotMatch(issue, /record_id|100000006|https:/)
  await snap('unknown-item-type')
  assert.equal(await evaluate('localStorage.qa'), beforeImport)
  await back()
  await button('分析')
  await click('[aria-label="数据管理"]')
  await button('素材管理')
  await snap('materials')
  const count=await evaluate('test.assetCalls')
  await button('检查素材更新')
  await sleep(350)
  assert.equal(await evaluate('test.assetCalls'),count)
  assert.match(await evaluate("document.querySelector('.mat-status').textContent"),/最新/)
  await back()
  await click('[aria-label="切换主题"]')
  await send('Page.reload')
  await sleep(900)
  await button('分析')
  assert.equal(await monthArt(),'测试新角色')
  await click('[aria-label="数据管理"]')
  await button('切换账号')
  await click('dialog button span.grow')
  assert.equal(await evaluate('JSON.parse(localStorage.qa).active'),'100000001')
  await click('[aria-label="数据管理"]')
  await button('切换账号')
  await evaluate("Array.from(document.querySelectorAll('dialog button span.grow')).at(-1).click()")
  await sleep(140)
  await button('分析')
  assert.equal(await monthArt(),'测试新角色')
  assert.equal(await evaluate('test.assetCalls||0'),0)
  await size(320,640)
  await click('[aria-label="数据管理"]')
  await button('素材管理')
  await snap('materials-compact')
  await button('清理素材缓存')
  await button('确认清理')
  await sleep(180)
  assert.match(await evaluate("document.querySelector('.mat-title').textContent"),/内置素材/)
  assert.ok(await evaluate("Tide.cover(1).startsWith('data:image/webp;base64,')"))
  assert.equal(await evaluate("JSON.stringify(JSON.parse(localStorage.qa).accounts.at(-1).book.draws)"),original)
  await back()
  assert.equal(await evaluate("document.querySelector('.month-initial').textContent"),'未')
  await button('总览')
  const builtinRows = { 1: [{ ...fromPack, resourceId: '1203', name: '安可' }] }
  await evaluate('test.uid="100000006";test.poolRows=' + JSON.stringify(builtinRows))
  await button('同步记录')
  await sleep(850)
  assert.match(await evaluate("document.querySelector('dialog').innerText"), /本次导入/)
  const added = await evaluate('JSON.parse(localStorage.qa).accounts.at(-1).book.draws.at(-1)')
  assert.equal(added.time, fromPack.time)
  assert.equal(added.kind, '角色')
  assert.deepEqual(errors, [])
  assert.ok(
    log.every((s) => s.overflow.length === 0),
    'layout overflow',
  )
  console.log(
    'PASS',
    log.length,
    'views, demo, JSON roundtrip, sync, paste, offline, cancel, independent logins, switch, dedup, account mismatch, undo, restart',
  )
} finally {
  fs.writeFileSync(work + '/results.json', JSON.stringify({ log, errors }, null, 2))
  if (errors.length) console.log(errors.slice(0, 2))
  await send('Browser.close').catch(() => {})
}
