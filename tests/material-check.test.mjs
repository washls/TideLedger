import test from 'node:test'
import assert from 'node:assert/strict'
import { generateKeyPairSync, sign } from 'node:crypto'
import { probe } from '../tools/material-check.mjs'
import { feed, maxPack, ttl } from '../src/materialProof.ts'
import { origin, sourceURL } from '../tools/material-source.ts'
import { githubRequest } from '../tools/material-health.mjs'

const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
const key = publicKey.export({ format: 'der', type: 'spki' }).toString('base64')
const now = Date.UTC(2026, 11, 24)
const week = 7 * 86400000
const latest = {
  schema: 1,
  archive_url: origin + 'download/resources-2026.12.23-939499b1/resource-pack.zip',
  archive_sha256: 'd'.repeat(64),
  catalog_sha256: '939499b1' + 'b'.repeat(56),
  archive_size: 3111,
}
const release = 'https://api.github.com/repos/washls/TideLedger/releases/tags/tide-materials-v1'
const zip = feed.replace('tide-manifest.json', 'tide-' + 'e'.repeat(64) + '.zip')
const seal = (remaining = week + 1, source = latest.archive_sha256) => {
  const expires = now + remaining
  const payload = JSON.stringify({
    scope: 'TideLedger/materials/v1',
    source: source || undefined,
    catalog: 'b'.repeat(64),
    archive: 'e'.repeat(64),
    size: 2000,
    expires,
    serial: expires - ttl,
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
  const responses = { [sourceURL]: latest, ...extra }
  return async (url, options) => {
    assert.ok(Object.hasOwn(responses, url), 'Unexpected HTTP request ' + url)
    if (url === zip || url.startsWith('https://release-assets.'))
      assert.equal(options.method, 'HEAD')
    assert.equal(options.redirect, 'manual')
    const value = responses[url]
    return value instanceof Response ? value : Response.json(value)
  }
}
test.beforeEach((t) => t.mock.timers.enable({ apis: ['Date'], now }))
test('watch needs only the public upstream manifest and never schedules publishing', async () => {
  const plan = await probe('watch', client())
  assert.deepEqual(plan, {
    reason: 'watch',
    run: false,
    tag: 'resources-2026.12.23-939499b1',
    hash: latest.archive_sha256,
  })
})
test('rejects mismatched tag, URL, schema, size and digest before contacting the channel', async () => {
  for (const bad of [
    { archive_url: latest.archive_url.replace('juliy819', 'someone') },
    { catalog_sha256: '1'.repeat(64) },
    { schema: 2 },
    { archive_size: maxPack + 1 },
    { archive_sha256: ['e'.repeat(64)] },
    { archive_sha256: 'f'.repeat(64) + '\nrun=true' },
  ])
    await assert.rejects(
      probe('watch', client({ [sourceURL]: { ...latest, ...bad } })),
      /Invalid upstream/,
    )
})
test('bootstrap requires a missing release or empty prerelease, never a server error', async () => {
  for (const value of [
    new Response(null, { status: 404 }),
    { prerelease: true, draft: false, assets: [] },
  ])
    assert.equal((await probe('bootstrap', client({ [release]: value }))).run, true)
  for (const value of [
    new Response(null, { status: 503 }),
    { prerelease: false, assets: [] },
    { prerelease: true, assets: [{}] },
  ])
    await assert.rejects(probe('bootstrap', client({ [release]: value })))
})
test('unchanged and over seven days left only checks archive headers', async () => {
  const asset = 'https://release-assets.githubusercontent.com/bundle'
  const plan = await probe(
    'published',
    client({
      [feed]: seal(),
      [zip]: Response.redirect(asset, 302),
      [asset]: new Response(null, { headers: { 'Content-Length': '2600' } }),
    }),
    key,
  )
  assert.equal(plan.run, false)
  assert.equal(plan.reason, 'unchanged')
})
test('a missing, truncated or misdirected ZIP cannot silently pass', async () => {
  for (const bad of [
    new Response(null, { status: 404 }),
    new Response(null, { headers: { 'Content-Length': '1500' } }),
    Response.redirect('https://example.com/zip', 302),
  ])
    await assert.rejects(probe('published', client({ [feed]: seal(), [zip]: bad }), key), /附件/)
})
test('changed upstream and signed legacy receipts force one full review', async () => {
  for (const src of ['a'.repeat(64), null]) {
    const plan = await probe('published', client({ [feed]: seal(week + 1, src) }), key)
    assert.equal(plan.reason, 'changed')
    assert.equal(plan.run, true)
  }
})
test('renewal includes exactly seven days and expired but genuine receipts', async () => {
  for (const remaining of [week, week - 1, 0, -3600000]) {
    const plan = await probe('published', client({ [feed]: seal(remaining) }), key)
    assert.equal(plan.reason, 'renew')
    assert.equal(plan.run, true)
  }
})
test('rejects tampered, future and missing receipts without automatic bootstrap', async () => {
  const bad = { ...seal(), payload: seal(week - 1000).payload }
  for (const item of [
    new Response(null, { status: 404 }),
    bad,
    seal(ttl + 301000),
    seal(week, 'invalid'),
  ])
    await assert.rejects(probe('published', client({ [feed]: item }), key))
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
