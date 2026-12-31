import { BrowserWindow } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { Ledger } from './db'
import { sample } from './stats'
import { Catalog } from './model'
import assert from 'node:assert/strict'
export const pasteFixture =
  'https://aki-gm-resources.aki-game.com/aki/gacha/index.html#/record?svr_id=fixture&player_id=100000001&record_id=mock&resources_id=trial&platform=Android'
export async function verifyWindow(w: BrowserWindow, dir: string, db: Ledger) {
  const timer = setTimeout(() => {
    fs.writeFileSync(path.join(dir, 'error.txt'), 'QA time limit')
    w.close()
  }, 150000)
  const wc = w.webContents,
    log: any[] = [],
    errors: string[] = []
  wc.on('console-message', (v) => {
    if (v.level === 'error') errors.push(v.message)
  })
  const pause = (n = 450) => new Promise((r) => setTimeout(r, n))
  const js = (code: string) => wc.executeJavaScript(code)
  const click = async (t: string) => {
    const result = await js(
      "(()=>{const btn=[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===" +
        JSON.stringify(t) +
        "||b.getAttribute('aria-label')===" +
        JSON.stringify(t) +
        ');if(!btn)return false;btn.click();return true})()',
    )
    if (!result) throw Error('missing ' + t)
    await pause(110)
  }
  const snap = async (name: string) => {
    await pause(560)
    const facts = await js(
      `(()=>({size:[innerWidth,innerHeight,devicePixelRatio],title:document.querySelector('h1')?.textContent,charts:document.querySelectorAll('.plot canvas, .pull-history svg, .month-bars').length,overflow:[...document.querySelectorAll('header,main,footer,.panel,.shell,.kpis,.paneltop,button,.heading,.modalInner,.summaryList,.accountRow,.accountList,.accounts')].filter(el=>el.scrollWidth>el.clientWidth+3).map(x=>x.className+':'+x.scrollWidth+' / '+x.clientWidth),broken:[...document.images].filter(i=>i.complete&&!i.naturalWidth).length}))()`,
    )
    await Promise.race([
      js(
        'Promise.all([...document.images].filter(i=>i.getBoundingClientRect().top<innerHeight).map(i=>i.decode().catch(()=>null))).then(()=>true)',
      ),
      pause(950),
    ])
    wc.invalidate()
    await wc.capturePage()
    await pause(180)
    const img = await wc.capturePage()
    fs.writeFileSync(path.join(dir, name + '.png'), img.toPNG())
    log.push({ name, ...facts })
    fs.writeFileSync(path.join(dir, 'ui.json'), JSON.stringify({ log, errors }, null, 2))
    assert.ok(facts.title, name + ' blank')
    assert.equal(facts.broken, 0)
  }
  await pause(450)
  await snap('welcome')
  await click('总览换图')
  await snap('cover-picker')
  assert.ok(await js("Array.from(document.querySelectorAll('.cover-choices button')).every(el=>el.scrollHeight<=el.clientHeight+1)"))
  await click('绯雪')
  await pause(490)
  assert.equal(db.get('cover-0'), '1108')
  await click('五星图鉴')
  await click('图鉴换图')
  await click('忌炎')
  await pause(450)
  assert.equal(db.get('cover-1'), '1404')
  await click('抽卡分析')
  await click('分析换图')
  await js(`(async()=>{
    const data=new DataTransfer()
    const canvas=document.createElement('canvas')
    canvas.width=canvas.height=64
    canvas.getContext('2d').fillRect(0,0,64,64)
    data.items.add(new File([await new Promise(r=>canvas.toBlob(r))],'test.png',{type:'image/png'}))
    const input=document.querySelector('.cover-picker input[type=file]')
    input.files=data.files
    input.dispatchEvent(new Event('change',{bubbles:true}))
  })()`)
  await pause(650)
  assert.ok(db.get('cover-2').startsWith('data:image/webp;base64,'))
  await click('唤取总览')
  await snap('cover-saved')
  assert.ok(await js("document.querySelector('.art img').src.endsWith('1108.webp')"))
  await click('总览换图')
  await click('恢复默认')
  await pause(500)
  assert.equal(db.get('cover-0'), '')
  assert.equal(db.get('cover-1'), '1404')
  assert.equal(
    await js("document.querySelector('footer .end > span')?.innerText"),
    '潮迹　v' +
      JSON.parse(fs.readFileSync(path.join(__dirname, 'package.json'), 'utf8')).version +
      '　·　非官方工具',
  )
  const entry = wc.getURL()
  let requested = ''
  wc.once('will-navigate', (event) => {
    if (event.defaultPrevented) requested = event.url
  })
  await js("document.querySelector('footer .github-link').click()")
  await pause(250)
  assert.equal(requested, 'https://github.com/washls')
  assert.equal(wc.getURL(), entry)
  await click('切换账号')
  await snap('accounts-empty')
  assert.ok(await js("!!document.querySelector('.accountEmpty')"))
  await click('关闭')
  await click('切换至日间模式')
  await snap('day-welcome')
  await click('数据管理')
  await click('素材管理')
  await snap('materials-day')
  async function selectMaterial(data:Buffer) {
    await js('window.qaChunks=[]')
    for(let i=0;i<data.length;i+=1024*1024) {
      const chunk=data.subarray(i,i+1024*1024).toString('base64')
      await js("window.qaChunks.push(Uint8Array.from(atob('"+chunk+"'),c=>c.charCodeAt(0)))")
    }
    await js(`(()=>{
      const files=new DataTransfer()
      files.items.add(new File(window.qaChunks,'catalog.zip',{type:'application/zip'}))
      delete window.qaChunks
      const target=document.querySelector('.material-panel input')
      target.files=files.files
      target.dispatchEvent(new Event('change',{bubbles:true}))
    })()`)
    await pause(200)
    for(let i=0;i<100 && await js("document.querySelector('.mat-actions button').disabled");i++)await pause(150)
  }
  await selectMaterial(Buffer.alloc(64,65))
  assert.match(await js("document.querySelector('.mat-status').textContent"),/签名/)
  await snap('materials-refused')
  const approved=path.join(dir,'..','tide-selftest.zip')
  if(fs.existsSync(approved) && fs.statSync(approved).size<=64*1024*1024){
    await selectMaterial(fs.readFileSync(approved))
    await snap('materials-updated')
    assert.match(await js("document.querySelector('.mat-title').textContent"),/签名已验证/)
    await click('回退到上一版素材')
    await pause(200)
    assert.match(await js("document.querySelector('.mat-title').textContent"),/内置素材/)
  }
  await click('清理素材缓存')
  await click('确认清理')
  await pause(150)
  assert.match(await js("document.querySelector('.mat-title').textContent"),/内置素材/)
  assert.ok(db.get('cover-2').startsWith('data:image/webp;base64,'))
  await click('关闭')
  assert.equal(db.get('theme'), 'day')
  await click('切换至夜间模式')
  await click('同步方式')
  await snap('sync')
  assert.equal(await js("document.querySelector('dialog .mat-switch input').checked"),true)
  await js("document.querySelector('dialog .mat-switch').click()")
  await pause(160)
  assert.equal(db.get('syncMaterials'),'off')
  await click('关闭')
  // Failed local lookup is exercised against an empty fixture, never the installed game.
  fs.writeFileSync(path.join(dir, 'Client.log'), 'no record url in this fixture')
  db.put('path', dir)
  await click('同步记录')
  await snap('unavailable')
  assert.equal(await js("document.querySelector('dialog .mat-switch input').checked"),false)
  await js("document.querySelector('dialog .mat-switch').click()")
  await pause(160)
  assert.equal(db.get('syncMaterials'),'on')
  assert.ok(
    await js("document.querySelector('[role=alert]')?.textContent.includes('已找到 Client.log')"),
  )
  await js("document.querySelector('.captureEntry').click()")
  await snap('scan')
  await click('开始识别')
  await snap('scan-pending')
  assert.ok(await js("document.querySelector('.scanHint')?.textContent.includes('5 抽')"))
  await click('继续识别第 2 页')
  await snap('scan-preview')
  assert.equal(await js("document.querySelectorAll('.scanRows>div').length"), 10)
  assert.ok(await js("document.querySelector('.scanSummary')?.textContent.includes('10 抽')"))
  await click('清空预览')
  assert.equal(await js("document.querySelectorAll('.scanRows>div').length"), 0)
  assert.equal(db.state().accounts.length, 0)
  await click('关闭')
  db.put('path', '')
  await click('查看演示档案')
  await snap('home')
  await click('抽卡总结')
  await snap('pull-summary')
  assert.equal(await js("document.querySelectorAll('.recap-item').length"), 20)
  await click('逐次显示')
  assert.equal(await js("document.querySelectorAll('.recap-item').length"), 21)
  await js("document.querySelector('.recap-item').click()")
  await pause(120)
  assert.equal(await js("document.querySelector('dialog .detailHead h2').textContent"), '灼霜')
  await click('关闭')
  await click('近期版本总结')
  await snap('recent-versions')
  assert.equal(await js("document.querySelectorAll('.recap-version').length"), 3)
  await click('卡池概况')
  await click('导出长图')
  await pause(700)
  assert.ok(fs.statSync(path.join(dir, 'export.png')).size > 1000)
  await click('清除提示')
  await click('五星图鉴')
  await snap('gallery')
  assert.ok(
    await js(
      "Array.from(document.querySelectorAll('.badge.good')).some(el=>el.textContent==='小保底')",
    ),
  )
  await js("document.querySelector('main').scrollTo(0,96)")
  const pos = await js("document.querySelector('main').scrollTop")
  await js("document.querySelectorAll('.card')[1].click()")
  await snap('detail')
  await click('关闭')
  assert.equal(await js("document.querySelector('main').scrollTop"), pos)
  await click('进度')
  await snap('progress')
  await click('表格')
  await snap('table')
  await js(
    `const select=document.querySelector('select[aria-label=星级]');select.value='3';select.dispatchEvent(new Event('change',{bubbles:true}));`,
  )
  await pause(150)
  assert.ok(await js("document.querySelector('tbody')?.textContent.includes('3 星')"))
  await click('抽卡分析')
  await snap('analysis')
  assert.equal(log.at(-1).charts, 3)
  for (const key of ['2', '4', '12', '1', '3', '4', '1']) {
    await js(`(()=>{
      const el = document.querySelector('[aria-label=分析卡池]')
      el.value = '${key}'
      el.dispatchEvent(new Event('change', {bubbles:true}))
    })()`)
    await pause(85)
    assert.equal(await js("document.querySelector('.analysisGrid').children.length"), 4)
    assert.equal(await js("document.querySelectorAll('.pull-dist').length"), 1)
    assert.equal(await js("document.querySelectorAll('.month-report').length"), 1)
    if (key === '4') assert.match(await js("document.querySelector('.rating').textContent"), /还需 2 段/)
  }
  const monthlyArt = () => js("document.querySelector('.month-art')?.alt")
  assert.equal(await monthlyArt(), '绯雪')
  await click('上个月')
  assert.equal(await monthlyArt(), '爱弥斯')
  assert.equal(await js("document.querySelector('.month-values div:last-child b').textContent"), '52.3抽')
  await js("document.querySelector('.month-report').scrollIntoView({ block: 'center' })")
  await snap('monthly')
  await js("document.querySelectorAll('.month-person')[1].click()")
  await pause(130)
  assert.equal(await monthlyArt(), '长离')
  await js("document.querySelector('.month-bar[aria-pressed=true]').dispatchEvent(new KeyboardEvent('keydown',{key:'Home',bubbles:true}))")
  await pause(130)
  assert.equal(await js("document.querySelector('.month-empty')?.textContent"), '本月未获得五星')
  await js("document.querySelector('main').scrollTo(0, 0)")
  assert.equal(await js("document.querySelector('.pull-stat b').textContent"), '54.5%')
  await js("document.querySelector('.pull-person[aria-label^=绯雪]').click()")
  await pause(120)
  assert.equal(await js("document.querySelector('.point-name').textContent"), '绯雪')
  assert.equal(await js("document.querySelector('.pull-stat b').textContent"), '27.3%')
  await js(
    "document.querySelector('.pull-history svg').dispatchEvent(new KeyboardEvent('keydown',{key:'End',bubbles:true}))",
  )
  await pause(100)
  assert.equal(await js("document.querySelector('.point-value').textContent"), '第 75 抽')
  await js("document.querySelector('main').scrollTo(0,99999)")
  await snap('costs')
  await click('目标规划')
  await snap('plan')
  await click('6+5')
  await snap('maximum')
  w.setContentSize(868, 625)
  await pause(300)
  await snap('compact-plan')
  await click('唤取总览')
  await snap('compact')
  await click('抽卡总结')
  await snap('compact-pull-summary')
  await click('近期版本总结')
  await snap('compact-recent-versions')
  await click('抽卡分析')
  await snap('compact-analysis')
  await click('退出演示')
  assert.equal(db.state().accounts.length, 0)
  const catalog: Catalog = JSON.parse(
    fs.readFileSync(path.join(__dirname, 'assets/catalog.json'), 'utf8'),
  )
  const b = { ...sample(catalog), uid: '100000001' }
  db.import(b, '测试')
  db.import({ ...b, uid: '100000002' }, '测试')
  w.setContentSize(1280, 800)
  wc.reload()
  await new Promise<void>((r) => wc.once('did-finish-load', () => r()))
  await snap('account')
  await click('目标规划')
  await js('window.syncCount=0;window.offCounter=window.tide.onSync(()=>window.syncCount++);true')
  await click('切换账号')
  assert.equal(await js("document.querySelectorAll('.accountRow').length"), 2)
  assert.equal(
    await js("document.querySelector('.accountList').textContent.includes('100000001')"),
    false,
  )
  await click('显示 UID')
  assert.equal(
    await js("document.querySelector('.accountList').textContent.includes('100000001')"),
    true,
  )
  await click('隐藏 UID')
  await click('编辑第2个账号的备注')
  await js(
    `(()=>{const el=document.getElementById('accountName');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,'主号');el.dispatchEvent(new Event('input',{bubbles:true}))})()`,
  )
  await click('保存')
  assert.equal(db.state().accounts.find((a) => a.uid === '100000001')?.alias, '主号')
  await snap('accounts')
  await js("document.querySelector('.accountPick:enabled').click()")
  await pause(260)
  assert.equal(await js("document.querySelector('nav button.selected').textContent"), '目标规划')
  assert.equal(await js('window.offCounter();window.syncCount'), 0)
  assert.ok(await js("document.querySelector('.heading small').textContent.includes('主号')"))
  assert.equal(db.state().active, '100000001')
  assert.equal(db.state().history.length, 1)
  db.put('path', dir)
  await click('切换账号')
  await click('登录其他账号并同步')
  await pause(350)
  assert.equal(db.state().active, '100000003')
  assert.equal(db.state().accounts.length, 3)
  assert.equal(db.state().book?.draws.length, 1)
  assert.equal(db.book('100000001')?.draws.length, b.draws.length)
  assert.deepEqual(Object.values(JSON.parse(db.get('cloudPartitionsV1'))), ['100000003'])
  await click('切换账号')
  assert.ok(
    await js("document.querySelector('.accountPick[aria-current]').textContent.includes('已保存登录')"),
  )
  await js(
    "Array.from(document.querySelectorAll('.accountPick')).find(el=>el.innerText.includes('主号')).click()",
  )
  await pause(260)
  assert.equal(await js("!!document.querySelector('.summaryLink')"), false)
  db.put('path', '')
  assert.equal(db.state().active, '100000001')
  await click('数据管理')
  await snap('settings')
  await click('备份 JSON')
  await click('导出 CSV')
  assert.equal(
    JSON.parse(fs.readFileSync(path.join(dir, 'export.json'), 'utf8')).draws.length,
    b.draws.length,
  )
  assert.ok(fs.readFileSync(path.join(dir, 'export.csv'), 'utf8').includes('维里奈'))
  await click('关闭')
  await click('清除提示')
  await click('切换至日间模式')
  await snap('day-home')
  await click('五星图鉴')
  await snap('day-gallery')
  await js("document.querySelectorAll('.card')[1].click()")
  await snap('day-detail')
  await click('关闭')
  await click('抽卡分析')
  await snap('day-analysis')
  assert.equal(await js("document.querySelectorAll('[data-chart-theme=day]').length"), 3)
  await click('切换至夜间模式')
  await pause(300)
  assert.equal(await js("document.querySelectorAll('[data-chart-theme=night]').length"), 3)
  await click('切换至日间模式')
  await click('目标规划')
  await snap('day-plan')
  w.setContentSize(854, 600)
  await snap('day-compact')
  await click('唤取总览')
  await snap('day-compact-home')
  await click('切换账号')
  await snap('accounts-day-compact')
  assert.ok(
    await js(
      "document.querySelector('.accountList').scrollHeight<=document.querySelector('.accountList').clientHeight+1",
    ),
  )
  await click('编辑第1个账号的备注')
  await snap('accounts-edit')
  await click('取消备注')
  await click('关闭')
  w.setContentSize(1280, 800)
  wc.reload()
  await new Promise<void>((r) => wc.once('did-finish-load', () => r()))
  await pause(450)
  assert.equal(await js('document.documentElement.dataset.theme'), 'day')
  await click('同步方式')
  await snap('day-sync')
  await click('清除所有云端登录状态')
  for (let i = 0; i < 50 && db.get('cloudPartitionsV1') !== '{}'; i++) await pause(100)
  assert.equal(db.get('cloudPartitionsV1'), '{}')
  assert.equal(db.state().active, '100000001')
  assert.equal(db.state().book?.draws.length, b.draws.length)
  db.put('path', dir)
  await click('直接用云鸣潮')
  await pause(500)
  const savedLogin = db.get('cloudPartitionsV1')
  assert.deepEqual(Object.values(JSON.parse(savedLogin)), ['100000001'])
  await js("document.querySelector('.summaryLink').click()")
  await snap('day-result')
  assert.equal(db.state().book?.draws.length, b.draws.length + 1)
  assert.equal(await js("document.querySelectorAll('.summaryList>div').length"), 13)
  await click('关闭')
  await click('清除提示')
  await click('同步方式')
  const errorPage =
    '网页无法打开\n位于 ' +
    pasteFixture.replace('https:', 'https\\:') +
    ' 的网页无法加载，因为：\nnet::ERR_INTERNET_DISCONNECTED'
  const paste = (text: string) =>
    js(
      '(()=>{const clip=new DataTransfer();clip.setData("text/plain",' +
        JSON.stringify(text) +
        ');document.querySelector(".record-paste input").dispatchEvent(new ClipboardEvent("paste",{bubbles:true,cancelable:true,clipboardData:clip}))})()',
    )
  await paste(errorPage + '\n' + pasteFixture.replace('100000001', '100000002'))
  await pause(100)
  assert.ok(await js("document.querySelector('.record-paste button').disabled"))
  await paste(errorPage)
  await pause(100)
  assert.ok(await js("document.querySelector('.record-paste').innerText.includes('10••••001')"))
  await js("document.querySelector('.record-paste').scrollIntoView({block:'center'})")
  await snap('paste')
  await js("document.querySelector('.record-paste button').click()")
  await pause(450)
  assert.equal(db.state().book?.draws.length, b.draws.length + 1)
  await js("document.querySelector('.summaryLink').click()")
  assert.ok(await js("document.querySelector('.modalInner').innerText.includes('唤取链接')"))
  assert.equal(await js("document.querySelectorAll('.summaryList>div').length"), 13)
  await click('关闭')
  await click('清除提示')
  fs.writeFileSync(path.join(dir, 'Client.log'), 'no url in fixture')
  await click('同步记录')
  await pause(350)
  assert.equal(db.get('cloudPartitionsV1'), savedLogin)
  assert.equal(db.state().history[0].added, 0)
  assert.equal(db.state().book?.draws.length, b.draws.length + 1)
  await click('切换至夜间模式')
  await click('清除提示')
  wc.setZoomFactor(1.25)
  await snap('zoom')
  assert.ok(Math.abs(log.at(-1).size[2] - 1.25) < 0.01, '125% zoom did not take effect')
  wc.setZoomFactor(1.5)
  await snap('home150')
  assert.ok(await js("document.querySelector('footer .github-link').getBoundingClientRect().width > 0"))
  await click('切换账号')
  await snap('accounts150')
  assert.ok(
    await js(
      "document.querySelector('.accountList').scrollHeight<=document.querySelector('.accountList').clientHeight+1",
    ),
  )
  await click('关闭')
  assert.ok(Math.abs(log.at(-1).size[2] - 1.5) < 0.01, '150% zoom did not take effect')
  await click('五星图鉴')
  await snap('gallery150')
  await click('抽卡分析')
  await snap('analysis150')
  await click('目标规划')
  await snap('plan150')
  await click('2+1')
  await pause(250)
  assert.equal(db.state().book?.plan?.goal, 2)
  assert.equal(errors.length, 0)
  assert.ok(
    log.every((v) => v.overflow.length === 0),
    'horizontal overflow',
  )
  clearTimeout(timer)
  fs.writeFileSync(path.join(dir, 'ok.txt'), 'PASS ' + log.length)
}
