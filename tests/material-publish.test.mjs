import assert from 'node:assert/strict'
import { createHash, generateKeyPairSync, sign } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { feed, ttl } from '../src/materialProof.ts'
import { publishMaterials } from '../tools/material-publish.mjs'
import { fingerprint, repositories, rules } from '../tools/material-source.ts'

const project = 'washls/TideLedger'
const path = '/repos/' + project + '/releases'
const tag = 'tide-materials-v2'
const manifest = 'tide-manifest.json'
const now = Date.UTC(2026, 11, 24)
const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
const key = publicKey.export({ type: 'spki', format: 'der' }).toString('base64')
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex')
const sourcePlan = {
  version: '4.0',
  opensAt: Date.UTC(2026, 11, 20, 2),
  url: 'https://www.taptap.cn/moment/881850168310235697',
  data: 'a'.repeat(40),
  webp: 'b'.repeat(40),
  png: 'c'.repeat(40),
  rules,
}
const source = hash(JSON.stringify(sourcePlan))
test.beforeEach((t) => t.mock.timers.enable({ apis: ['Date'], now }))

function fixture(serial = now, prefix = 'content', changes = {}) {
  const content = Buffer.concat([Buffer.from(prefix), Buffer.alloc(22)])
  content.writeUInt32LE(0x06054b50, content.length - 22)
  const archive = hash(content)
  const payload = JSON.stringify({
    scope: 'TideLedger/materials/v2',
    serial,
    expires: serial + ttl,
    source,
    sourcePlan,
    catalog: hash('catalog'),
    archive,
    size: content.length,
    ...changes,
  })
  const signature = sign('sha256', Buffer.from(payload), {
    key: privateKey,
    dsaEncoding: 'ieee-p1363',
  }).toString('base64')
  const body = Buffer.from(JSON.stringify({ payload, signature }))
  const suffix = Buffer.from(body.length.toString(16).padStart(8, '0') + 'TIDE2')
  content.writeUInt16LE(body.length + suffix.length, content.length - 2)
  return {
    name: 'tide-' + archive + '.zip',
    zip: Buffer.concat([content, body, suffix]),
    body,
    serial,
  }
}

function setup(t, { old, empty = false, fresh = fixture(), intercept = () => {} } = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'tide-publish-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  writeFileSync(join(directory, manifest), fresh.body)
  writeFileSync(join(directory, fresh.name), fresh.zip)
  const env = {
    GITHUB_REPOSITORY: project,
    GITHUB_REF: 'refs/heads/main',
    GITHUB_SHA: 'a'.repeat(40),
    GITHUB_EVENT_NAME: old ? 'schedule' : 'workflow_dispatch',
    GH_TOKEN: 'mock-only',
    PREVIOUS: old ? '--published' : '--bootstrap',
    TIDE_EXPECTED_SOURCE: source,
    TIDE_EXPECTED_SERIAL: String(old?.serial ?? 0),
  }
  const assets = new Map()
  let next = 20
  const find = (name) => [...assets.values()].find((x) => x.name === name)
  function add(name, bytes) {
    const asset = {
      id: ++next,
      name,
      digest: 'sha256:' + hash(bytes),
      size: bytes.length,
      state: 'uploaded',
    }
    assets.set(asset.id, asset)
    return asset
  }
  if (old) {
    add(old.name, old.zip)
    add(manifest, old.body)
    add('other.txt', Buffer.from('untouched'))
  }
  const release = { id: 11, tag_name: tag, prerelease: true, draft: false }
  let exists = old || empty
  const snapshot = () => ({ ...release, assets: [...assets.values()] })
  const calls = []
  async function request(url, options) {
    const u = new URL(url)
    const method = options.method ?? 'GET'
    const suffix = u.pathname.slice(path.length)
    const headers = new Headers(options.headers)
    assert.equal(options.credentials, 'omit')
    if (url === feed || u.hostname === 'release-assets.githubusercontent.com') {
      assert.equal(headers.has('authorization'), false)
      assert.equal(options.redirect, 'manual')
      if (url === feed)
        return Response.redirect('https://release-assets.githubusercontent.com/body')
      return new Response(old.body)
    }
    const upload = method === 'POST' && suffix === '/11/assets'
    assert.equal(u.origin, upload ? 'https://uploads.github.com' : 'https://api.github.com')
    assert.ok(u.pathname.startsWith(path))
    assert.equal(headers.get('authorization'), 'Bearer mock-only')
    assert.equal(options.redirect, 'error')
    const body = upload ? options.body : options.body && JSON.parse(options.body)
    const name = upload ? u.searchParams.get('name') : body?.name
    const id = Number(suffix.split('/').at(-1))
    calls.push({ method, name, id })
    if (method === 'GET') {
      assert.equal(suffix, '/tags/' + tag)
      return exists ? Response.json(snapshot()) : new Response(null, { status: 404 })
    }
    if (method === 'POST' && suffix === '') {
      assert.equal(exists, false)
      assert.equal(body.prerelease, true)
      assert.equal(body.make_latest, 'false')
      assert.equal(body.target_commitish, env.GITHUB_SHA)
      assert.equal(body.tag_name, tag)
      assert.ok(body.body.includes('素材来源声明'))
      release.body = body.body
      exists = true
      return Response.json(snapshot(), { status: 201 })
    }
    if (method === 'PATCH' && suffix === '/11') {
      assert.deepEqual(Object.keys(body), ['body'])
      assert.ok(find(manifest) && find(fresh.name))
      release.body = body.body
      return Response.json(snapshot())
    }
    if (upload) {
      assert.ok(!find(name))
      const asset = add(name, body)
      intercept({ method, asset })
      return Response.json(asset, { status: 201 })
    }
    assert.equal(suffix, '/assets/' + id)
    const asset = assets.get(id)
    assert.ok(asset)
    if (method === 'PATCH') {
      assert.ok(!find(name) || find(name).id === id)
      asset.name = name
      intercept({ method, asset })
      return Response.json(asset)
    }
    assert.equal(method, 'DELETE')
    assets.delete(id)
    return new Response(null, { status: 204 })
  }
  const options = { directory, env, request, key }
  return {
    publish: () => publishMaterials(options),
    options,
    fresh,
    env,
    assets,
    find,
    calls,
    release,
  }
}

test('bootstrap creates a dedicated prerelease or reuses an empty one, ZIP before manifest', async (t) => {
  for (const empty of [false, true]) {
    const { publish, fresh, assets, calls, find, release } = setup(t, { empty })
    assert.equal(await publish(), feed)
    assert.equal(assets.size, 2)
    assert.equal(find(fresh.name).digest, 'sha256:' + hash(fresh.zip))
    assert.equal(find(manifest).digest, 'sha256:' + hash(fresh.body))
    assert.deepEqual(
      calls.filter((c) => c.method === 'PATCH' && c.name).map((c) => c.name),
      [fresh.name, manifest],
    )
    for (const [kind, repository] of Object.entries(repositories))
      assert.ok(
        release.body.includes('https://github.com/' + repository + '/commit/' + sourcePlan[kind]),
      )
    assert.ok(release.body.includes(sourcePlan.url))
    assert.ok(release.body.includes('国服 4.0'))
    assert.ok(release.body.includes('2026-12-20 10:00（北京时间）'))
    assert.ok(release.body.includes('历史图鉴'))
    assert.ok(release.body.includes('https://ww.nanoka.cc/'))
    assert.ok(release.body.includes(feed.replace(manifest, fresh.name)))
    assert.ok(release.body.includes(hash(fresh.zip)) && release.body.includes(source))
    assert.equal(calls.filter((c) => c.method === 'POST').length, empty ? 2 : 3)
  }
})

test('renewal replaces both signatures and a content update retains previous distinct ZIPs', async (t) => {
  for (const old of [fixture(now - ttl), fixture(now - ttl, 'different')]) {
    const { publish, fresh, assets, calls, find, release } = setup(t, { old })
    release.body = '旧版下载链接<!-- tide-materials:end -->\n\n保留维护者补充说明'
    const extra = find('other.txt').id
    await publish()
    assert.equal(assets.size, old.name === fresh.name ? 3 : 4)
    assert.equal(find('other.txt').id, extra)
    assert.equal(find(fresh.name).digest, 'sha256:' + hash(fresh.zip))
    assert.equal(find(manifest).digest, 'sha256:' + hash(fresh.body))
    assert.ok(release.body.includes(fresh.name) && release.body.includes(hash(fresh.zip)))
    assert.ok(!release.body.includes('旧版下载链接') && release.body.endsWith('保留维护者补充说明'))
    if (old.name !== fresh.name) assert.equal(find(old.name).digest, 'sha256:' + hash(old.zip))
    const writes = calls.filter((c) => c.method !== 'GET')
    assert.deepEqual(
      writes.slice(0, 2).map((c) => c.method),
      ['POST', 'POST'],
    )
    assert.ok(
      writes.findIndex((c) => c.method === 'DELETE') > writes.findIndex((c) => c.name === manifest),
    )
  }
})

test('wrong environment, plan, key, stale serial and malformed signed ZIP never reach GitHub', async (t) => {
  for (const change of [
    { GITHUB_REPOSITORY: 'fork/TideLedger' },
    { GITHUB_REF: 'refs/heads/dev' },
    { GITHUB_EVENT_NAME: 'schedule' },
    { TIDE_EXPECTED_SOURCE: hash('new upstream') },
    { TIDE_EXPECTED_SERIAL: '1' },
    { PREVIOUS: '--published' },
    { GH_TOKEN: '' },
  ]) {
    const { publish, env, calls } = setup(t)
    Object.assign(env, change)
    await assert.rejects(publish())
    assert.equal(calls.length, 0)
  }
  const untrusted = setup(t)
  delete untrusted.options.key
  await assert.rejects(untrusted.publish(), /签名/)
  assert.equal(untrusted.calls.length, 0)
  for (const offset of [0, -20, -1]) {
    const fresh = fixture()
    fresh.zip[(fresh.zip.length + offset) % fresh.zip.length] ^= 1
    const { publish, calls } = setup(t, { fresh })
    await assert.rejects(publish(), /ZIP/)
    assert.equal(calls.length, 0)
  }
  const stale = setup(t, { old: fixture(now) })
  await assert.rejects(stale.publish(), /审核计划/)
  assert.equal(stale.calls.length, 0)
})

test('signed plans control release links and pending counts when a picture source is unavailable', async (t) => {
  const plan = { ...sourcePlan, webp: undefined }
  const fresh = fixture(now, 'subset', { sourcePlan: plan, source: fingerprint(plan), pending: 3 })
  const { publish, env, release } = setup(t, { fresh })
  env.TIDE_EXPECTED_SOURCE = fingerprint(plan)
  await publish()
  assert.ok(release.body.includes('3 项资料待补全'))
  assert.ok(release.body.includes(repositories.png + '/commit/' + plan.png))
  assert.ok(!release.body.includes(repositories.webp + '/commit/'))
})

test('a signed legacy, missing, tampered, injected or premature plan never reaches GitHub', async (t) => {
  for (const changes of [
    { scope: 'TideLedger/materials/v1' },
    { sourcePlan: undefined },
    { sourcePlan: { ...sourcePlan, png: 'd'.repeat(40) } },
    { sourcePlan: { ...sourcePlan, url: sourcePlan.url + '](https://bad.example)' } },
    { sourcePlan: { ...sourcePlan, opensAt: now + 1000 } },
    { pending: -1 },
  ]) {
    const { publish, calls } = setup(t, { fresh: fixture(now, 'invalid', changes) })
    await assert.rejects(publish())
    assert.equal(calls.length, 0)
  }
})

test('a changed channel, regular release, immutable release or rebootstrap cannot be overwritten', async (t) => {
  for (const change of [
    { draft: true },
    { prerelease: false },
    { immutable: true },
    { tag_name: 'v1.1.0' },
    { tag_name: 'tide-materials-v1' },
  ]) {
    const { publish, calls, release } = setup(t, { empty: true })
    Object.assign(release, change)
    await assert.rejects(publish(), /预发布/)
    assert.ok(calls.every((c) => c.method === 'GET'))
  }
  for (const changes of [
    { TIDE_EXPECTED_SERIAL: '12345' },
    { GITHUB_EVENT_NAME: 'workflow_dispatch', PREVIOUS: '--bootstrap', TIDE_EXPECTED_SERIAL: '0' },
  ]) {
    const { publish, env, calls } = setup(t, { old: fixture(now - 100) })
    Object.assign(env, changes)
    await assert.rejects(publish(), /审核|初始化/)
    assert.ok(calls.every((c) => c.method === 'GET'))
  }
})

test('resigning an earlier game version cannot replace a newer channel', async (t) => {
  const plan = { ...sourcePlan, version: '4.1' }
  const old = fixture(now - 100, 'newer version', { sourcePlan: plan, source: fingerprint(plan) })
  const { publish, calls } = setup(t, { old })
  await assert.rejects(publish(), /发布依据/)
  assert.ok(calls.every((c) => c.method === 'GET'))
})

test('refresh and bootstrap roll back on upload or rename failure, including lost acknowledgments', async (t) => {
  for (const old of [undefined, fixture(now - 100), fixture(now - 100, 'changed')]) {
    const count = old ? (old.name === fixture().name ? 6 : 5) : 4
    for (let fail = 1; fail <= count; fail++) {
      let operations = 0
      const { publish, assets } = setup(t, {
        old,
        intercept() {
          if (++operations === fail) throw Error('lost reply')
        },
      })
      const before = structuredClone(assets)
      await assert.rejects(publish(), /lost reply/)
      assert.deepEqual(assets, before)
    }
  }
})

test('a corrupt staged digest aborts before any live asset is renamed', async (t) => {
  const { publish, assets, calls } = setup(t, {
    old: fixture(now - 100),
    intercept({ asset }) {
      asset.digest = 'sha256:' + hash('tampered')
    },
  })
  const before = structuredClone(assets)
  await assert.rejects(publish(), /上传附件校验失败/)
  assert.deepEqual(assets, before)
  assert.ok(!calls.some((c) => c.method === 'PATCH'))
})

test('rejects stale CDN receipts and untrusted redirects before writing', async (t) => {
  for (const response of [
    new Response(fixture(now - 101).body),
    Response.redirect('https://example.org/body'),
  ]) {
    const { publish, options, calls } = setup(t, { old: fixture(now - 100) })
    const request = options.request
    options.request = (url, init) => {
      if (url !== feed) return request(url, init)
      assert.equal(new Headers(init.headers).has('authorization'), false)
      return response
    }
    await assert.rejects(publish(), /线上清单|校验失败/)
    assert.ok(calls.every((c) => c.method === 'GET'))
  }
})

test('concurrent replacement of the live manifest preserves the other publisher’s asset', async (t) => {
  const { publish, options, calls, assets, find } = setup(t, { old: fixture(now - 100) })
  const request = options.request
  let lookup = 0
  options.request = (url, init) => {
    if (init.method === 'GET' && ++lookup === 2) {
      const old = find(manifest)
      assets.delete(old.id)
      assets.set(9000, { ...old, id: 9000 })
    }
    return request(url, init)
  }
  await assert.rejects(publish(), /发布期间/)
  assert.equal(find(manifest).id, 9000)
  assert.equal(assets.size, 3)
  assert.ok(!calls.some((c) => c.method === 'PATCH'))
})
