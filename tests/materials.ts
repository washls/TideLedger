import { cleanImage } from '../tools/clean-material'
import sharp from 'sharp'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { zipSync } from 'fflate'
import fs from 'node:fs'
import { analyze, monthly, paired } from '../src/stats'
import { mergeDraws, type Archive } from '../src/model'
import { distribution } from '../src/pullDistribution'
import { MaterialStore, asBase64, baseline, type IO } from '../src/materials'
import { memoryPack, openPack, maxPack } from '../src/materialZip'
import { materialFixture, hex, mockPin, issue, signedPack } from './material-fixture'

const snapshot = materialFixture()
const second = materialFixture('assets', '4.2', '1102')
function setup() {
  const storage = new Map<string, string>()
  const calls: string[] = []
  const state = {
    manifest: snapshot.manifest,
    bytes: snapshot.pack,
    failures: 0,
    failCommit: false,
    delta: snapshot.pack,
  }
  const port: IO = async (op, key, value = '') => {
    if (op === 'get') {
      calls.push(key)
      if (state.failures-- > 0) throw Error('offline')
      if (key === 'manifest') return asBase64(Buffer.from(JSON.stringify(state.manifest)))
      const [start, end] = value.split('-').map(Number)
      return asBase64((key.includes('delta') ? state.delta : state.bytes).subarray(start, end + 1))
    }
    if (op === 'builtin') return asBase64(fs.readFileSync('assets/' + key))
    if (op === 'read') return storage.get(key) ?? ''
    if (op === 'write') {
      if (key === 'index' && state.failCommit) throw Error('disk full')
      storage.set(key, value)
    }
    if (op === 'prune')
      for (const k of storage.keys()) if (k !== 'index' && !value.includes(k)) storage.delete(k)
    return ''
  }
  return { storage, state, calls, port, store: new MaterialStore(port, undefined, mockPin) }
}
const raw: Archive = {
  format: 'TideLedger',
  version: 1,
  uid: '100000001',
  complete: ['1', '2'],
  draws: [
    { id: '9991', name: '旧名', kind: '角色', star: 5, time: '2026-12-01 00:00:00', pool: 1 },
    { id: '21099999', name: '未收录', kind: '武器', star: 5, time: '2026-12-01 00:00:00', pool: 2 },
  ],
}
test('素材 · 新角色未收录时不判歪，补图后旧记录、月报、分布和专武即时关联', async () => {
  const { store, calls } = setup(),
    original = JSON.stringify(raw)
  const before = analyze(raw, baseline.catalog)
  assert.equal(before.gold[0].outcome, '待确认')
  assert.equal(before.gold.length, 2)
  assert.equal(await store.check(), true)
  const after = analyze(raw, store.active.catalog)
  assert.equal(after.gold[0].outcome, '小保底')
  assert.equal(paired(store.active.catalog, '9991'), '21099999')
  assert.equal(paired(store.active.catalog, '21099999'), '9991')
  assert.equal(distribution(after.groups.get('1')!).sorted[0].name, '测试新角色')
  assert.equal(monthly(after.rows)[0][1].golds[1].name, '测试新专武')
  assert.equal(JSON.stringify(raw), original)
  assert.equal(mergeDraws(raw.draws, raw.draws).length, 2)
  const n = calls.length
  assert.equal(await store.check(), false)
  assert.deepEqual(calls.slice(n), ['manifest'])
  assert.ok(!calls.join('').includes(raw.uid))
})
test('素材 · 旧包无增量时只请求改变的图片，保留同内容缓存', async () => {
  const { state, store, storage, calls } = setup()
  await store.check()
  calls.length = 0
  state.manifest = second.manifest
  state.bytes = second.pack
  await store.check()
  assert.equal(calls.length, 5) // manifest, EOCD, directory, catalog and one changed image
  assert.equal(storage.size, 5) // retain one verified backup
  assert.equal(store.active.hash, second.descriptor.catalog)
  const index = storage.get('index')
  await store.check(true)
  assert.equal(storage.get('index'), index)
})
test('素材 · 使用匹配的增量包，整包不重下；增量校验失败改走分段', async () => {
  for (const bad of [false, true]) {
    const { state, store, calls } = setup()
    await store.check()
    const from = store.active.hash
    const delta = zipSync({
      'catalog.json': second.catalog,
      'icons/9991.webp': second.data['icons/9991.webp'],
    })
    state.delta = new Uint8Array(delta)
    state.bytes = second.pack
    state.manifest = issue({
      ...second.descriptor,
      delta: { from, hash: bad ? 'a'.repeat(64) : hex(delta), size: delta.length },
    })
    calls.length = 0
    await store.check()
    assert.ok(calls[1].includes('delta'))
    assert.equal(calls.length, bad ? 6 : 2)
    assert.equal(store.active.version, '4.2')
  }
})
test('素材 · 断网、重试、中断和写入失败均保留原快照，重启可恢复', async () => {
  const { state, store, port, storage } = setup()
  state.failures = 1
  await store.check()
  const snapshot = store.active,
    old = storage.get('index')
  state.manifest = second.manifest
  state.bytes = second.pack
  state.failures = 2
  await assert.rejects(store.check())
  state.bytes = second.pack.subarray(0, 200)
  await assert.rejects(store.check())
  state.bytes = second.pack
  state.failCommit = true
  await assert.rejects(store.check())
  assert.equal(store.active, snapshot)
  assert.equal(storage.get('index'), old)
  const restarted = new MaterialStore(port, undefined, mockPin)
  await restarted.load()
  assert.equal(restarted.active.version, '4.1')
  assert.equal(restarted.active.urls.size, 3)
  state.failCommit = false
  await restarted.check()
  assert.equal(restarted.active.version, '4.2')
})
test('素材 · 缓存损坏或缺失可修复，清理后保留内置素材', async () => {
  const { store, port, storage, calls } = setup()
  await store.check()
  const key = store.active.images['icons/9991.webp'].hash
  storage.delete(key)
  calls.length = 0
  await store.check(true)
  assert.ok(storage.has(key))
  assert.equal(calls.length, 5)
  storage.set(key, btoa('damaged'))
  const restart = new MaterialStore(port, undefined, mockPin)
  await restart.load()
  assert.equal(restart.damaged, true)
  assert.equal(restart.active, baseline)
  calls.length = 0
  await restart.check()
  assert.equal(calls.length, 5)
  assert.equal(restart.active.urls.size, 3)
  await restart.clear()
  assert.equal(storage.size, 1)
  assert.equal(restart.active, baseline)
})
test('素材 · 离线检查组合哈希、非法路径、伪装图片、超限 ZIP 和不可信 URL', async () => {
  const { store, calls, state } = setup()
  await store.offline(memoryPack(snapshot.pack))
  const prev = store.active
  const rejected: Record<string, Uint8Array>[] = [
    { '../outside.webp': new Uint8Array([1]) },
    { 'icons/../evil.webp': new Uint8Array([1]) },
    { 'C:\\outside.webp': new Uint8Array([1]) },
    { 'arbitrary.js': new Uint8Array([1]) },
    {
      'catalog.json': Buffer.from(
        JSON.stringify({ ...snapshot.json, assets_sha256: 'b'.repeat(64) }),
      ),
    },
    { 'icons/9991.webp': Buffer.from('<svg/>') },
    {
      'catalog.json': Buffer.from(
        JSON.stringify({ ...snapshot.json, icons: { 9991: '../evil.webp' } }),
      ),
    },
    {
      'catalog.json': Buffer.from(
        JSON.stringify({
          ...snapshot.json,
          resources: [...snapshot.json.resources, snapshot.json.resources[0]],
        }),
      ),
    },
  ]
  for (const files of rejected)
    await assert.rejects(
      store.offline(
        memoryPack(
          signedPack(
            zipSync({ ...snapshot.files, ...files }),
            files['catalog.json'] ?? snapshot.catalog,
          ).pack,
        ),
      ),
    )
  await assert.rejects(openPack({ size: maxPack + 1, read: async () => new Uint8Array() }))
  state.manifest = {
    ...snapshot.manifest,
    payload: snapshot.manifest.payload.replace('TideLedger', 'OtherLedger'),
  }
  await assert.rejects(store.check())
  assert.deepEqual(calls, ['manifest'])
  assert.equal(store.active, prev)
})
test('素材 · 同时支持官方快照目录以及 ZIP 根目录布局', async () => {
  const { store } = setup()
  const files = Object.fromEntries(
    Object.entries(snapshot.files).map(([p, b]) => ['resource-pack/' + p, b]),
  )
  await store.offline(memoryPack(signedPack(zipSync(files, { level: 0 }), snapshot.catalog).pack))
  assert.equal(store.active.hash, snapshot.descriptor.catalog)
  assert.equal(store.active.catalog['9991'].star, 5)
  assert.equal(store.active.catalog['9991'].portrait, 'portraits/9991.webp')
})

test('签名 · 真正的内置公钥拒绝测试签名，未验签前不读取图片', async () => {
  const { port, calls, storage, store } = setup()
  await assert.rejects(new MaterialStore(port).check(), /签名/)
  assert.deepEqual(calls, ['manifest'])
  await assert.rejects(store.offline(memoryPack(snapshot.unsigned)), /签名/)
  const altered = snapshot.pack.slice()
  altered[55] ^= 1
  await assert.rejects(store.offline(memoryPack(altered)), /摘要/)
  assert.equal(storage.size, 0)
})
test('签名 · 过期、未来、异用途、重放与同序号冲突均拒绝', async () => {
  const { state, store, port } = setup()
  await store.offline(memoryPack(second.pack))
  const now = Date.now()
  for (const changes of [
    { serial: now - 60000, expires: now - 1 },
    { serial: now + 900000 },
    { scope: 'other' },
    { catalog: 'a'.repeat(64) },
  ]) {
    state.manifest = issue({ ...second.descriptor, ...changes })
    await assert.rejects(store.check())
  }
  await store.clear()
  const reboot = new MaterialStore(port, undefined, mockPin)
  await reboot.load()
  await assert.rejects(reboot.offline(memoryPack(snapshot.pack)), /较旧/)
  assert.equal(reboot.active, baseline)
})
test('签名 · 只允许用户回退到验证过的上版，静默检查不覆盖，主动检查可恢复', async () => {
  const { state, store, port } = setup()
  await store.check()
  state.manifest = second.manifest
  state.bytes = second.pack
  await store.check()
  const reboot = new MaterialStore(port, undefined, mockPin)
  await reboot.load()
  assert.ok(reboot.canRollback)
  await reboot.rollback()
  assert.equal(reboot.active.version, '4.1')
  assert.ok(reboot.held)
  assert.equal(await reboot.check(false, () => {}, false), false)
  await assert.rejects(reboot.offline(memoryPack(snapshot.pack)), /较旧/)
  await reboot.check()
  assert.equal(reboot.active.version, '4.2')
})
test('签名 · 缓存换图和替换目录均在重启时拒绝，过期只限制新安装', async () => {
  for (const damage of ['picture', 'catalog', 'none']) {
    const { store, port, storage } = setup()
    await store.check()
    const meta = JSON.parse(storage.get('index')!)
    if (damage === 'picture')
      meta.active.images['icons/9991.webp'] = meta.active.images['portraits/9991.webp']
    if (damage === 'catalog') {
      meta.active.text = meta.active.text.replace('测试新角色', '篡改')
      meta.active.hash = hex(Buffer.from(meta.active.text))
    }
    if (damage === 'none') {
      const proof = issue({
        ...snapshot.descriptor,
        serial: Date.now() - 86400000,
        expires: Date.now() - 500,
      })
      meta.active.proof = meta.head = proof
    }
    storage.set('index', JSON.stringify(meta))
    const reboot = new MaterialStore(port, undefined, mockPin)
    await reboot.load()
    assert.equal(reboot.damaged, damage !== 'none')
    assert.equal(reboot.active.version, damage === 'none' ? '4.1' : '4.0')
  }
})
test('签名 · 图像字节必须匹配已签目录，先验摘要再调用浏览器解码', async () => {
  const { port, state } = setup()
  state.bytes = second.pack
  state.manifest = issue({ ...second.descriptor, catalog: snapshot.descriptor.catalog })
  let decodes = 0
  await assert.rejects(
    new MaterialStore(
      port,
      async () => {
        decodes++
      },
      mockPin,
    ).check(),
  )
  assert.equal(decodes, 0)
})
test('审核 · 删除已有物品、改变星级或篡改专武时拒绝，含有效签名也拒绝', async () => {
  for (const action of ['delete', 'star', 'weapon']) {
    const { store } = setup()
    const data = structuredClone(snapshot.json)
    if (action === 'delete') data.resources.splice(0, 1)
    if (action === 'star') data.resources[0].quality_level = 3
    if (action === 'weapon')
      Reflect.deleteProperty(
        data.resources.find((x) => 'signature_weapon_id' in x && x.signature_weapon_id)!,
        'signature_weapon_id',
      )
    const catalog = Buffer.from(JSON.stringify(data))
    const body = zipSync({ ...snapshot.files, 'catalog.json': catalog })
    await assert.rejects(store.offline(memoryPack(signedPack(body, catalog).pack)), /人工审核/)
  }
})

test('审核 · 新 WebP 从原始像素重编码，清理 EXIF 和颜色配置，拒绝伪文件', async () => {
  const sample = await sharp(snapshot.data['icons/9991.webp'])
    .withMetadata({ exif: { IFD0: { Artist: 'not-published' } } })
    .webp({ lossless: true })
    .toBuffer()
  assert.ok((await sharp(sample).metadata()).exif)
  const clean = await cleanImage(sample)
  const after = await sharp(clean).metadata()
  assert.equal(after.exif, undefined)
  assert.equal(after.icc, undefined)
  const pixels = (b: Buffer) => sharp(b).ensureAlpha().raw().toBuffer()
  assert.deepEqual(await pixels(clean), await pixels(sample))
  await assert.rejects(cleanImage(Buffer.from('<script>bad</script>')))
})
