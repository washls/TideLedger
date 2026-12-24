import test from 'node:test'
import assert from 'node:assert/strict'
import { generateKeyPairSync, sign } from 'node:crypto'
import { probe } from '../tools/material-check.mjs'
import { feed, ttl } from '../src/materialProof.ts'
import { fingerprint, validatePlan, bounded, rawURL, pinnedFile } from '../tools/material-source.ts'
import { githubRequest } from '../tools/material-health.mjs'

const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
const key = publicKey.export({ format: 'der', type: 'spki' }).toString('base64')
const now = Date.UTC(2026, 11, 24)
const week = 7 * 86400000
const sourceURL = 'https://api.github.com/repos/Arikatsu/WutheringWaves_Data/git/ref/heads/4.0'
const plan = {
  version: '4.0',
  url: 'https://www.taptap.cn/moment/881850168310235697',
  opensAt: now - 1000,
  data: 'a'.repeat(40),
  webp: 'b'.repeat(40),
  png: 'c'.repeat(40),
  rules: 1,
}
const notice = async () => plan
const release = 'https://api.github.com/repos/washls/TideLedger/releases/tags/tide-materials-v2'
const zip = feed.replace('tide-manifest.json', 'tide-' + 'e'.repeat(64) + '.zip')
function seal(remaining = week + 1, extra = {}) {
  const expires = now + remaining
  const payload = JSON.stringify({
    scope: 'TideLedger/materials/v2',
    sourcePlan: plan,
    source: fingerprint(plan),
    catalog: 'b'.repeat(64),
    archive: 'e'.repeat(64),
    size: 2000,
    expires,
    serial: expires - ttl,
    ...extra,
  })
  return {
    payload,
    signature: sign('sha256', Buffer.from(payload), {
      key: privateKey,
      dsaEncoding: 'ieee-p1363',
    }).toString('base64'),
  }
}
function client(extra = {}) {
  return async (url, options) => {
    assert.equal(options.credentials, 'omit')
    if (url === zip || url.startsWith('https://release-assets.'))
      assert.equal(options.method, 'HEAD')
    if (Object.hasOwn(extra, url)) {
      const value = extra[url]
      return value instanceof Response ? value : Response.json(value)
    }
    if (url === zip) return new Response(null, { headers: { 'Content-Length': '2500' } })
    assert.equal(options.redirect, 'error')
    const branch = url.split('/').at(-1)
    const id = url.includes('/alt3ri/') ? 'webp' : url.includes('/TomyJan/') ? 'png' : 'data'
    assert.equal(branch, id === 'webp' ? 'main' : '4.0')
    return Response.json({ ref: 'refs/heads/' + branch, object: { type: 'commit', sha: plan[id] } })
  }
}
test.beforeEach((t) => t.mock.timers.enable({ apis: ['Date'], now }))
test('watch pins exact release refs and never signs, early and non-official plans fail closed', async () => {
  const result = await probe('watch', client(), key, notice)
  assert.deepEqual(result.plan, plan)
  assert.equal(result.run, false)
  for (const patch of [
    { opensAt: now + 1 },
    { url: 'https://example.com/' },
    { data: 'main' },
    { version: '4.0-beta' },
    { rules: 0 },
    { data: 'f'.repeat(40) + '\nrun=true' },
  ])
    assert.throws(() => validatePlan({ ...plan, ...patch }))
  await assert.rejects(probe('watch', client(), key, async () => ({ ...plan, opensAt: now + 1 })))
  await assert.rejects(
    probe('watch', client({ [sourceURL]: new Response(null, { status: 429 }) }), key, notice),
  )
  await assert.rejects(
    bounded(async () => new Response('long'), 'https://raw.githubusercontent.com/a', 3),
  )
  await assert.rejects(
    bounded(async () => Response.redirect('https://example.com/'), 'https://api.github.com/x', 50),
  )
  assert.throws(() => rawURL(plan, 'webp', 'dir/../icon.webp'))
  assert.match(rawURL(plan, 'data', 'BinData/role/roleinfo.json'), new RegExp(plan.data))
})
test('bootstrap refuses a populated or unreachable channel', async () => {
  for (const x of [
    new Response(null, { status: 404 }),
    { prerelease: true, draft: false, assets: [] },
  ])
    assert.equal((await probe('bootstrap', client({ [release]: x }), key, notice)).run, true)
  for (const x of [
    new Response(null, { status: 503 }),
    { prerelease: false, assets: [] },
    { prerelease: true, assets: [{}] },
  ])
    await assert.rejects(probe('bootstrap', client({ [release]: x }), key, notice))
})
test('missing calendar only permits the already signed version, pending and changed commits retry', async () => {
  const down = async () => {
    throw Error('Timeout')
  }
  const published = (p = {}, discover = notice) =>
    probe('published', client({ [feed]: seal(week + 1, p) }), key, discover)
  assert.equal((await published({}, down)).reason, 'unchanged')
  assert.equal((await published({ pending: 1 })).reason, 'retry')
  const old = { ...plan, webp: 'd'.repeat(40) }
  assert.equal((await published({ sourcePlan: old, source: fingerprint(old) })).reason, 'changed')
  await assert.rejects(published({ source: 'e'.repeat(64) }))
  const asset = 'https://release-assets.githubusercontent.com/file'
  const result = await probe(
    'published',
    client({
      [feed]: seal(),
      [zip]: Response.redirect(asset),
      [asset]: new Response(null, { headers: { 'content-length': '2400' } }),
    }),
    key,
    notice,
  )
  assert.equal(result.run, false)
})
test('missing, truncated or misdirected ZIP cannot silently pass', async () => {
  for (const x of [
    new Response(null, { status: 404 }),
    new Response(null, { headers: { 'content-length': '1900' } }),
    Response.redirect('https://example.com/zip'),
  ])
    await assert.rejects(
      probe('published', client({ [feed]: seal(), [zip]: x }), key, notice),
      /附件/,
    )
})
test('renewals need no announcement or table downloads, including exact week and expired receipt', async () => {
  for (const remaining of [week, week - 1, 0, -3600000]) {
    const result = await probe('published', client({ [feed]: seal(remaining) }), key, async () =>
      assert.fail('no upstream'),
    )
    assert.equal(result.reason, 'renew')
    assert.equal(result.run, true)
  }
})
test('tampered, future, V1 and missing receipts cannot initialize V2', async () => {
  const bad = { ...seal(), payload: seal(week - 1000).payload }
  for (const item of [
    new Response(null, { status: 404 }),
    bad,
    seal(ttl + 301000),
    seal(week, { scope: 'TideLedger/materials/v1' }),
  ])
    await assert.rejects(probe('published', client({ [feed]: item }), key, notice))
  await assert.rejects(probe('published', client({ [feed]: seal() })), /不可信/)
})
test('a runner API token is confined to the project metadata API', async (t) => {
  const original = { GITHUB_ACTIONS: process.env.GITHUB_ACTIONS, GH_TOKEN: process.env.GH_TOKEN }
  try {
    process.env.GITHUB_ACTIONS = 'true'
    process.env.GH_TOKEN = 'mock'
    t.mock.method(globalThis, 'fetch', async (url, options) => {
      const own = url === release
      assert.equal(new Headers(options.headers).get('authorization'), own ? 'Bearer mock' : null)
      if (own) assert.equal(options.redirect, 'error')
    })
    for (const url of [
      release,
      sourceURL,
      feed,
      zip,
      'https://release-assets.githubusercontent.com/file',
    ])
      await githubRequest(url, {})
  } finally {
    for (const [k, v] of Object.entries(original))
      if (v == null) delete process.env[k]
      else process.env[k] = v
  }
})

test('a transport failure uses the same repository, exact commit and file through the contents API', async () => {
  const file = 'BinData/role/roleinfo.json',
    calls = []
  const data = await pinnedFile(
    async (url, opts) => {
      calls.push(url)
      assert.equal(opts.redirect, 'error')
      if (calls.length === 1) throw new TypeError('connection reset')
      assert.equal(opts.headers.Accept, 'application/vnd.github.raw+json')
      return new Response('[]')
    },
    plan,
    'data',
    file,
    10,
  )
  assert.equal(data.toString(), '[]')
  assert.deepEqual(calls, [
    rawURL(plan, 'data', file),
    'https://api.github.com/repos/Arikatsu/WutheringWaves_Data/contents/' +
      file +
      '?ref=' +
      plan.data,
  ])
  await assert.rejects(
    pinnedFile(async () => new Response('too many bytes'), plan, 'data', file, 2),
  )
})
