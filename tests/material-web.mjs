// node tests/material-web.mjs — render only the desktop web UI in an isolated Chrome profile.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { build } from 'esbuild'
import { materialFixture, mockPin } from './material-fixture.ts'

function mockDesktop(releases) {
  const state = {
    accounts: [],
    active: '',
    backups: [],
    history: [],
    path: '',
    day: false,
    version: 'test',
    syncMaterials: true,
  }
  const cache = new Map()
  const qa = (window.qa = { releases, cache, release: 0, syncs: 0, gets: [], errors: [] })
  window.tide = {
    onSync: () => () => {},
    async invoke(op, arg) {
      if (op === 'state') return { state: { ...state } }
      if (op === 'cover') return { cover: '' }
      if (op === 'syncMaterials') {
        state.syncMaterials = arg
        return {}
      }
      if (op === 'sync') {
        qa.syncs++
        return { state: { ...state } }
      }
      if (op === 'material') {
        const { op: action, key, value } = arg
        if (action === 'read') return { material: cache.get(key) || '' }
        if (action === 'write') {
          cache.set(key, value)
          return { material: '' }
        }
        if (action === 'prune') {
          const keep = new Set(['index', ...value.split(',')])
          for (const name of cache.keys()) if (!keep.has(name)) cache.delete(name)
          return { material: '' }
        }
        if (action === 'get') {
          qa.gets.push(key)
          const fixture = releases[qa.release]
          if (key === 'manifest') return { material: fixture.manifest }
          if (key === 'tide-materials-v2/tide-' + fixture.archive + '.zip') {
            const [a, b] = value.split('-').map(Number)
            return { material: btoa(atob(fixture.pack).slice(a, b + 1)) }
          }
        }
      }
      qa.errors.push([op, arg?.op, arg?.key])
      throw Error('Unexpected desktop request ' + op)
    },
  }
}

async function exercisePanel() {
  const { qa } = window
  const find = (selector) => document.querySelector(selector)
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
  function check(ok, label) {
    if (!ok)
      throw Error(
        label + ' · ' + (find('.mat-status')?.textContent ?? document.body.innerText.slice(0, 150)),
      )
  }
  async function until(condition, label) {
    const end = performance.now() + 4500
    while (!condition()) {
      check(performance.now() < end, label)
      await sleep(20)
    }
  }
  async function click(selector, text) {
    const target = () =>
      [...document.querySelectorAll(selector)].find(
        (el) => !el.disabled && (!text || el.textContent.trim() === text),
      )
    await until(target, text || selector)
    target().click()
    await sleep(25)
  }
  const panel = async () => {
    await click('button[aria-label="数据管理"]')
    await click('.material-entry')
    await until(() => find('.material-panel'), '素材面板')
  }
  const toggle = '[role="switch"][aria-label="同步时更新素材"]'
  const status = (text) => until(() => find('.mat-status')?.textContent.includes(text), text)
  const button = (text) => click('.material-panel button', text)
  const active = () => JSON.parse(qa.cache.get('index')).active
  const pair = () =>
    JSON.parse(active().text).resources.find((x) => x.resource_id === 9991).signature_weapon_id
  const sync = async () => {
    const count = qa.syncs
    await click('button[aria-label="关闭"]')
    await click('.syncgroup button', '同步记录')
    await until(() => qa.syncs === count + 1, '同步记录')
    await panel()
  }
  const offline = (fixture) => {
    const picker = find('.material-panel input[type=file]')
    const data = new DataTransfer()
    const bytes = Uint8Array.from(atob(fixture.pack), (c) => c.charCodeAt(0))
    data.items.add(new File([bytes], 'fixture.zip', { type: 'application/zip' }))
    picker.files = data.files
    picker.dispatchEvent(new Event('change', { bubbles: true }))
  }

  await panel()
  check(find('.mat-safe').textContent === '内置素材', '启动使用内置库')
  check(find(toggle).checked, '默认开关')
  document.dispatchEvent(new Event('visibilitychange'))
  window.dispatchEvent(new Event('focus'))
  await sleep(180)
  check(qa.gets.length === 0, '启动、打开面板和返回前台不应联网')
  await click(toggle)
  await sync()
  check(!find(toggle).checked && qa.gets.length === 0, '关闭开关后只同步记录')

  await button('检查素材更新')
  await status('素材库已更新')
  check(find('.mat-safe').textContent === '签名已验证' && !pair(), '先发布素材')
  const requests = qa.gets.length
  check(requests > 1, '手动检查应获取清单和内容')
  await button('检查素材更新')
  await status('最新版本')
  check(qa.gets.length === requests + 1, '相同素材只请求清单')

  qa.release = 1
  await click(toggle)
  await sync()
  await status('素材库已更新')
  check(find(toggle).checked && pair() === 21099999, '同步时补齐专武')
  qa.cache.delete(active().images['icons/9991.webp'].hash)
  await button('重新下载缺失素材')
  await status('素材库已更新')
  check(qa.cache.has(active().images['icons/9991.webp'].hash), '修复缺图')
  const beforeOffline = qa.gets.length
  await button('回退到上一版素材')
  await status('已保留上一版')
  check(!pair(), '回退恢复待补状态')
  offline(qa.releases[2])
  await until(() => find('.mat-error'), '拒绝 V1 离线包')
  check(!pair(), '拒绝后保留上一版')
  offline(qa.releases[1])
  await status('素材库已更新')
  check(pair() === 21099999 && qa.gets.length === beforeOffline, '离线导入 V2')
  return {
    syncs: qa.syncs,
    errors: qa.errors,
    manifests: qa.gets.filter((k) => k === 'manifest').length,
  }
}

// Use the same DevTools pipe as the Android web tests, without opening a debugging port.
async function run(root) {
  const releases = [{ pending: true }, {}, { legacy: true }].map((options) => {
    const { manifest, pack, descriptor } = materialFixture('assets', '4.1', '1108', options)
    return {
      manifest: Buffer.from(JSON.stringify(manifest)).toString('base64'),
      pack: Buffer.from(pack).toString('base64'),
      archive: descriptor.archive,
    }
  })
  fs.copyFileSync('src/index.html', path.join(root, 'index.html'))
  fs.mkdirSync(path.join(root, 'assets/portraits'), { recursive: true })
  fs.copyFileSync('assets/portraits/1505.webp', path.join(root, 'assets/portraits/1505.webp'))
  await build({
    entryPoints: ['src/ui.tsx'],
    outfile: path.join(root, 'ui.js'),
    platform: 'browser',
    target: 'chrome135',
    bundle: true,
    define: { 'process.env.NODE_ENV': '"production"' },
    plugins: [
      {
        name: 'ephemeral-material-key',
        setup(builder) {
          builder.onLoad({ filter: /[/\\]materialKey\.json$/ }, () => ({
            contents: JSON.stringify({ spki: mockPin }),
            loader: 'json',
          }))
        },
      },
    ],
  })
  const chrome = spawn(
    process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    [
      '--remote-debugging-pipe',
      '--headless=new',
      '--disable-background-networking',
      '--host-resolver-rules=MAP * ~NOTFOUND',
      '--disable-default-apps',
      '--disable-sync',
      '--disable-extensions',
      '--no-first-run',
      '--no-default-browser-check',
      '--user-data-dir=' + path.join(root, 'profile'),
      'about:blank',
    ],
    { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'], windowsHide: true },
  )
  await once(chrome, 'spawn')
  const closed = once(chrome, 'close')
  const errors = []
  let serial = 0,
    sessionId,
    buffer = ''
  const pending = new Map()
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = ++serial
      const timer = setTimeout(() => reject(Error('timeout ' + method)), 15000)
      pending.set(id, (m) => {
        clearTimeout(timer)
        m.error ? reject(Error(m.error.message)) : resolve(m.result)
      })
      chrome.stdio[3].write(JSON.stringify({ method, params, sessionId, id }) + '\0')
    })
  chrome.stdio[4].setEncoding('utf8').on('data', (chunk) => {
    buffer += chunk
    let i
    while ((i = buffer.indexOf('\0')) >= 0) {
      const m = JSON.parse(buffer.slice(0, i))
      buffer = buffer.slice(i + 1)
      if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.text)
      if (m.method === 'Network.requestWillBeSent' && /^https?:/.test(m.params.request.url))
        errors.push(m.params.request.url)
      pending.get(m.id)?.(m)
      pending.delete(m.id)
    }
  })
  try {
    const { targetInfos } = await send('Target.getTargets')
    const { targetId } = targetInfos.find((t) => t.type === 'page')
    ;({ sessionId } = await send('Target.attachToTarget', { targetId, flatten: true }))
    for (const domain of ['Runtime', 'Page', 'Network']) await send(domain + '.enable')
    await send('Network.setBlockedURLs', { urls: ['http://*', 'https://*'] })
    await send('Page.addScriptToEvaluateOnNewDocument', {
      source: '(' + mockDesktop + ')(' + JSON.stringify(releases) + ')',
    })
    await send('Page.navigate', { url: pathToFileURL(path.join(root, 'index.html')).href })
    const report = await send('Runtime.evaluate', {
      expression: '(' + exercisePanel + ')()',
      awaitPromise: true,
      returnByValue: true,
    })
    if (report.exceptionDetails)
      throw Error(report.exceptionDetails.exception?.description || report.exceptionDetails.text)
    assert.deepEqual(errors, [])
    assert.deepEqual(report.result.value, { syncs: 2, errors: [], manifests: 4 })
    console.log(
      'PASS desktop web · no startup requests, sync options, manual check, partial update, repair, rollback, offline V1/V2',
    )
  } finally {
    await send('Browser.close').catch(() => chrome.kill())
    await closed
  }
}

const work = path.resolve('_work')
fs.mkdirSync(work, { recursive: true })
const root = fs.mkdtempSync(path.join(work, 'material-web-'))
try {
  await run(root)
} finally {
  assert.equal(path.dirname(root), work)
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 })
}
