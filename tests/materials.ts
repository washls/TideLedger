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
import { verifyProof } from '../src/materialProof'
import { installedV1, materialFixture, hex, mockPin, issue, signedPack } from './material-fixture'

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
function withLegacy() {
  const result = setup()
  const { fixture, index } = installedV1()
  result.storage.set('index', JSON.stringify(index))
  for (const bytes of Object.values(fixture.data)) result.storage.set(hex(bytes), asBase64(bytes))
  return { ...result, fixture, index }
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
test('素材 · 先发目录，补齐图片后单独补专武，也可跳过中间快照', async () => {
  const { store, calls, state, port } = setup()
  const details = materialFixture('assets', '4.1', '1108', {
    pending: true,
    omit: ['icons/9991.webp', 'portraits/9991.webp'],
  })
  const art = materialFixture('assets', '4.1', '1108', { pending: true })
  const final = materialFixture()
  const original = JSON.stringify(raw)
  await store.offline(memoryPack(details.pack))
  assert.equal(store.active.catalog['9991'].icon, undefined)
  assert.equal(store.active.catalog['9991'].portrait, undefined)
  assert.equal(analyze(raw, store.active.catalog).gold[0].outcome, '待确认')
  await store.offline(memoryPack(art.pack))
  assert.ok(store.active.catalog['9991'].portrait)
  assert.equal(paired(store.active.catalog, '9991'), undefined)
  assert.equal(analyze(raw, store.active.catalog).gold[0].outcome, '待确认')
  state.manifest = final.manifest
  state.bytes = final.pack
  assert.ok(await store.check())
  assert.equal(calls.length, 4) // Only manifest, EOCD, directory, catalog.
  assert.ok(calls.slice(1).every((key) => key.startsWith('tide-materials-v2/')))
  assert.equal(paired(store.active.catalog, '9991'), '21099999')
  assert.equal(paired(store.active.catalog, '21099999'), '9991')
  assert.equal(analyze(raw, store.active.catalog).gold[0].outcome, '小保底')
  const explicit = { ...raw, draws: [{ ...raw.draws[0], up: false }] }
  assert.equal(analyze(explicit, store.active.catalog).gold[0].outcome, '歪')
  const restart = new MaterialStore(port, undefined, mockPin)
  await restart.load()
  assert.equal(restart.active.catalog['9991'].weaponType, 1)
  assert.equal(paired(restart.active.catalog, '9991'), '21099999')
  const skip = setup().store
  await skip.offline(memoryPack(details.pack))
  await skip.offline(memoryPack(final.pack))
  assert.deepEqual(skip.active.catalog, restart.active.catalog)
  assert.equal(JSON.stringify(raw), original)
})
test('素材 · 新签名也不能撤销图片、改变类型、取消或改绑已确认的专武', async () => {
  const { store } = setup()
  await store.check()
  const missing = materialFixture('assets', '4.2', '1108', { omit: ['portraits/9991.webp'] })
  await assert.rejects(store.offline(memoryPack(missing.pack)), /图片/)
  for (const action of ['delete', 'replace', 'type']) {
    const data = structuredClone(snapshot.json)
    const role = data.resources.find((x) => x.resource_id === 9991)!
    if (action === 'delete') Reflect.deleteProperty(role, 'signature_weapon_id')
    if (action === 'replace') {
      Object.assign(role, { signature_weapon_id: 21099998 })
      data.resources.push({ ...data.resources.at(-1)!, resource_id: 21099998 })
    }
    if (action === 'type') {
      Object.assign(role, { weapon_type: 2 })
      Object.assign(data.resources.at(-1)!, { weapon_type: 2 })
    }
    const catalog = Buffer.from(JSON.stringify(data))
    const body = zipSync({ ...snapshot.files, 'catalog.json': catalog })
    await assert.rejects(store.offline(memoryPack(signedPack(body, catalog).pack)), /专武|类型/)
    assert.equal(store.active.hash, snapshot.descriptor.catalog)
  }
})
test('素材 · 首次配对拒绝不合格五星、武器类型不明、冲突或非专武条目', async () => {
  const { store } = setup()
  for (const action of [
    'missing',
    'mismatch',
    'range',
    'duplicate',
    'star',
    '1104',
    '1309',
    '21010015',
    '21020045',
    '21020046',
    '80080007',
  ]) {
    const data = structuredClone(snapshot.json)
    const role = data.resources.find((x) => x.resource_id === 9991)!
    const weapon = data.resources.at(-1)!
    if (action === 'missing') Reflect.deleteProperty(weapon, 'weapon_type')
    if (action === 'mismatch') Object.assign(role, { weapon_type: 2 })
    if (action === 'range') Object.assign(weapon, { weapon_type: 6 })
    if (action === 'duplicate') data.resources.push({ ...role, resource_id: 9992 })
    if (action === 'star') Object.assign(weapon, { quality_level: 4 })
    if (/^\d+$/.test(action)) {
      const target = data.resources.find((x) => String(x.resource_id) === action)!
      Object.assign(target, { weapon_type: 1 })
      if (target.resource_type === 'role') {
        Reflect.deleteProperty(role, 'signature_weapon_id')
        Object.assign(target, { signature_weapon_id: 21099999 })
      } else Object.assign(role, { signature_weapon_id: action })
    }
    const catalog = Buffer.from(JSON.stringify(data))
    const body = zipSync({ ...snapshot.files, 'catalog.json': catalog })
    await assert.rejects(store.offline(memoryPack(signedPack(body, catalog).pack)))
    assert.equal(store.active, baseline)
  }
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
test('素材 · V2 只接受潮迹根目录布局，拒绝旧上游前缀', async () => {
  const { store } = setup()
  const files = Object.fromEntries(
    Object.entries(snapshot.files).map(([p, b]) => ['resource-pack/' + p, b]),
  )
  await assert.rejects(
    store.offline(memoryPack(signedPack(zipSync(files, { level: 0 }), snapshot.catalog).pack)),
    /文件路径/,
  )
  assert.equal(store.active, baseline)
  await store.offline(memoryPack(snapshot.pack))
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
test('签名 · v1 只可恢复缓存，在线、离线或替换尾标均不可新装', async () => {
  const { fixture, store, state, calls, storage } = withLegacy()
  await store.load()
  const original = storage.get('index')
  assert.ok(store.active.legacy)
  state.manifest = fixture.manifest
  await assert.rejects(verifyProof(fixture.manifest, mockPin, false), /签名/)
  await assert.rejects(store.check(), /签名/)
  assert.deepEqual(calls, ['manifest'])
  await assert.rejects(store.offline(memoryPack(fixture.pack)), /签名/)
  const disguised = fixture.pack.slice()
  disguised.set(Buffer.from('TIDE2'), disguised.length - 5)
  await assert.rejects(store.offline(memoryPack(disguised)), /签名/)
  const oldFooter = snapshot.pack.slice()
  oldFooter.set(Buffer.from('TIDE1'), oldFooter.length - 5)
  await assert.rejects(store.offline(memoryPack(oldFooter)), /签名/)
  for (const source of [undefined, 'short', ['0'.repeat(64)]]) {
    state.manifest = issue({ ...snapshot.descriptor, source })
    await assert.rejects(store.check(), /签名/)
  }
  assert.equal(storage.get('index'), original)
})
test('签名 · v1 高序号不阻止 v2，迁移失败不改旧缓存，回退后仍记住 v2 防重放水位', async () => {
  const { store, state, storage, port, index, fixture } = withLegacy()
  await store.load()
  assert.ok(fixture.descriptor.serial > second.descriptor.serial)
  state.manifest = second.manifest
  state.bytes = second.pack
  state.failCommit = true
  await assert.rejects(store.check(), /disk full/)
  assert.equal(storage.get('index'), JSON.stringify(index))
  assert.ok(store.active.legacy)
  state.failCommit = false
  assert.equal(await store.check(), true)
  assert.equal(store.active.hash, second.descriptor.catalog)
  await store.rollback()
  const restart = new MaterialStore(port, undefined, mockPin)
  await restart.load()
  assert.ok(restart.active.legacy && restart.held)
  assert.equal(await restart.check(false, () => {}, false), false)
  await assert.rejects(restart.offline(memoryPack(snapshot.pack)), /较旧/)
  assert.equal(await restart.check(), true)
  assert.equal(restart.active.hash, second.descriptor.catalog)
  await restart.clear()
  await assert.rejects(restart.offline(memoryPack(snapshot.pack)), /较旧/)
})
test('签名 · 同目录也切换到 v2 凭证，损坏的 v1 备份不影响当前版本', async () => {
  const { storage, store, state, port } = setup()
  const old = signedPack(snapshot.unsigned, snapshot.catalog, {}, true)
  const { index } = installedV1()
  index.head = index.active.proof = old.manifest
  index.active.text = snapshot.catalog.toString()
  index.active.hash = old.descriptor.catalog
  storage.set('index', JSON.stringify(index))
  for (const bytes of Object.values(snapshot.data)) storage.set(hex(bytes), asBase64(bytes))
  await store.load()
  assert.ok(store.active.legacy)
  assert.equal(await store.check(), true)
  assert.deepEqual(store.active.proof, snapshot.manifest)
  const renew = signedPack(snapshot.unsigned, snapshot.catalog)
  state.manifest = renew.manifest
  assert.equal(await store.check(), false)
  const saved = JSON.parse(storage.get('index')!)
  assert.deepEqual(saved.legacyHead, old.manifest)
  saved.legacyHead.signature = 'broken'
  storage.set('index', JSON.stringify(saved))
  const restart = new MaterialStore(port, undefined, mockPin)
  await restart.load()
  assert.ok(!restart.damaged && !restart.active.legacy)
  assert.equal(restart.active.hash, snapshot.descriptor.catalog)
  await assert.rejects(restart.rollback(), /签名/)
  const next = materialFixture('assets', '4.2')
  await restart.offline(memoryPack(next.pack))
  assert.equal(JSON.parse(storage.get('index')!).legacyHead, undefined)
})
test('签名 · v1 本地离线回退可用，损坏目录、图片与跨通道凭证均退回内置', async () => {
  for (const damage of ['none', 'catalog', 'image', 'head', 'active']) {
    const { store, index, storage, port } = withLegacy()
    if (damage === 'catalog') index.active.text += ' '
    if (damage === 'image') storage.delete(index.active.images['icons/9991.webp'].hash)
    if (damage === 'head') index.head = snapshot.manifest
    if (damage === 'active') index.active.proof = snapshot.manifest
    storage.set('index', JSON.stringify(index))
    await store.load()
    assert.equal(store.damaged, damage !== 'none')
    if (damage === 'none') {
      assert.ok(store.canRollback && store.active.legacy)
      await store.rollback()
      const restart = new MaterialStore(port, undefined, mockPin)
      await restart.load()
      assert.equal(restart.active, baseline)
      assert.equal(await restart.check(), true)
    }
    assert.equal(store.active, baseline)
  }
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
    await assert.rejects(store.offline(memoryPack(signedPack(body, catalog).pack)), /已拒绝更新/)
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
