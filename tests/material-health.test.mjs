import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { generateKeyPairSync, sign } from 'node:crypto'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { checkMaterialHealth, readJSON } from '../tools/material-health.mjs'
import { fingerprint, rules } from '../tools/material-source.ts'

const hour = 3600000
const now = Date.UTC(2026, 11, 24, 12)
const workflow = 'https://api.github.com/repos/washls/TideLedger/actions/workflows/materials.yml'
const runs = workflow + '/runs?branch=main&status=success&per_page=1'
const feed =
  'https://github.com/washls/TideLedger/releases/download/tide-materials-v2/tide-manifest.json'
const sourcePlan = {
  version: '4.0',
  opensAt: Date.UTC(2026, 11, 20, 2),
  url: 'https://www.taptap.cn/moment/881850168310235697',
  data: 'a'.repeat(40),
  rules,
}
const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
const key = publicKey.export({ format: 'der', type: 'spki' }).toString('base64')
const success = {
  head_branch: 'main',
  status: 'completed',
  conclusion: 'success',
  updated_at: new Date(now - 26 * hour).toISOString(),
}
function proof(remaining = 8 * 24 * hour, changes = {}) {
  const expires = now + remaining
  const payload = JSON.stringify({
    scope: 'TideLedger/materials/v2',
    source: fingerprint(sourcePlan),
    sourcePlan,
    serial: expires - 30 * 24 * hour,
    expires,
    catalog: 'a'.repeat(64),
    archive: 'b'.repeat(64),
    size: 65536,
    ...changes,
  })
  const signature = sign('sha256', Buffer.from(payload), {
    key: privateKey,
    dsaEncoding: 'ieee-p1363',
  }).toString('base64')
  return { payload, signature }
}

function fake(overrides = {}) {
  const responses = {
    [workflow]: { state: 'active' },
    [runs]: { workflow_runs: [success] },
    [feed]: proof(),
    ...overrides,
  }
  return async (url, options) => {
    assert.equal(options.redirect, 'manual')
    assert.equal(options.credentials, 'omit')
    assert.equal(new Headers(options.headers).has('Authorization'), false)
    assert.ok(Object.hasOwn(responses, url), 'unexpected URL')
    const result = responses[url]
    return result instanceof Response ? result : Response.json(result)
  }
}
test.beforeEach((t) => t.mock.timers.enable({ apis: ['Date'], now }))

test('accepts an active workflow, a success exactly 26h ago and a verified release redirect', async () => {
  const asset = 'https://release-assets.githubusercontent.com/example'
  const checks = await checkMaterialHealth(
    fake({
      [feed]: Response.redirect(asset, 302),
      [asset]: proof(7 * 24 * hour + 1),
    }),
    { key },
  )
  assert.deepEqual(
    checks.map((r) => [r.name, r.ok]),
    [
      ['workflow', true],
      ['runs', true],
      ['manifest', true],
    ],
  )
})

test('reports disabled status, skipped run and missing manifest independently', async () => {
  const results = await checkMaterialHealth(
    fake({
      [workflow]: { state: 'disabled_inactivity' },
      [runs]: { workflow_runs: [{ ...success, conclusion: 'skipped' }] },
      [feed]: new Response('Not Found', { status: 404 }),
    }),
    { key },
  )
  assert.ok(results.every((r) => !r.ok))
  assert.match(results[0].message, /disabled_inactivity/)
  assert.match(results[1].message, /26/)
  assert.match(results[2].message, /404/)
})

test('rejects missing, stale, invalid, failed or unrelated runs', async () => {
  for (const run of [
    null,
    { ...success, updated_at: new Date(now - 26 * hour - 1000).toISOString() },
    { ...success, updated_at: 'invalid' },
    { ...success, conclusion: 'failure' },
    { ...success, head_branch: 'preview' },
  ]) {
    const results = await checkMaterialHealth(
      fake({ [runs]: { workflow_runs: run ? [run] : [] } }),
      { key },
    )
    assert.deepEqual(
      results.filter((r) => !r.ok).map((r) => r.name),
      ['runs'],
    )
  }
})

test('rejects unpinned, altered, expired, future or soon-expiring signed releases', async () => {
  const unpinned = await checkMaterialHealth(fake())
  assert.equal(unpinned[2].ok, false)
  assert.match(unpinned[2].message, /不可信/)
  for (const [item, reason] of [
    [{ ...proof(), payload: proof(9 * 24 * hour).payload }, /不可信/],
    [proof(0), /已过期/],
    [proof(31 * 24 * hour), /尚未生效/],
    [proof(7 * 24 * hour), /7 天/],
    [proof(hour), /7 天/],
  ]) {
    const results = await checkMaterialHealth(fake({ [feed]: item }), { key })
    assert.equal(results[2].ok, false)
    assert.match(results[2].message, reason)
  }
})

test('an expired CDN link retries from the release with a fresh deadline and still verifies the manifest', async () => {
  const asset = 'https://release-assets.githubusercontent.com/example'
  const calls = []
  const request = async (url, options) => {
    if (url === workflow || url === runs) return fake()(url, options)
    assert.equal(options.redirect, 'manual')
    assert.equal(options.credentials, 'omit')
    assert.equal(new Headers(options.headers).has('Authorization'), false)
    calls.push({ url, signal: options.signal })
    if (url === feed) return Response.redirect(asset + '?attempt=' + calls.length)
    if (calls.length === 2) return new Response(null, { status: 403 })
    return Response.json({ ...proof(), signature: 'invalid' })
  }
  const checks = await checkMaterialHealth(request, { key })
  assert.deepEqual(
    calls.map((c) => c.url),
    [feed, asset + '?attempt=1', feed, asset + '?attempt=3'],
  )
  assert.equal(calls[0].signal, calls[1].signal)
  assert.notEqual(calls[0].signal, calls[2].signal)
  assert.equal(calls[2].signal, calls[3].signal)
  assert.equal(checks[2].ok, false)
  assert.match(checks[2].message, /不可信/)
})

test('transient download errors retry only once and report the asset and final status', async () => {
  await Promise.all(
    [403, 429, 503, new TypeError('fetch failed'), new DOMException('timeout', 'TimeoutError')].map(
      async (failure) => {
        let calls = 0
        const request = async () => {
          if (++calls > 1) return new Response(null, { status: 503 })
          if (typeof failure !== 'number') throw failure
          return new Response(null, { status: failure })
        }
        await assert.rejects(readJSON(request, feed, true), /素材清单.*HTTP 503/)
        assert.equal(calls, 2)
      },
    ),
  )
  let calls = 0
  await assert.rejects(
    readJSON(async () => {
      calls++
      return new Response(null, { status: 403 })
    }, workflow),
    { message: 'HTTP 403' },
  )
  assert.equal(calls, 1)
})

test('does not retry missing, misdirected, malformed or oversized manifests', async () => {
  for (const [response, reason] of [
    [new Response(null, { status: 404 }), /HTTP 404/],
    [Response.redirect('https://example.org/test', 302), /重定向/],
    [new Response('<html>'), /JSON/],
    [new Response(' '.repeat(65537)), /过大/],
  ]) {
    const request = fake({ [feed]: response })
    let calls = 0
    const results = await checkMaterialHealth(
      async (url, options) => {
        if (url === feed) calls++
        return request(url, options)
      },
      { key },
    )
    assert.equal(results[2].ok, false)
    assert.match(results[2].message, reason)
    assert.equal(calls, 1)
  }
})

test('the pinned V2 feed only follows trusted GitHub asset hosts, never latest or a different tag', async () => {
  const asset = 'https://objects.githubusercontent.com/test'
  const request = fake({ [feed]: Response.redirect(asset), [asset]: { schema: 2 } })
  assert.deepEqual(await readJSON(request, feed, true), { schema: 2 })
  const latest = feed.replace('download/tide-materials-v2', 'latest/download')
  for (const other of [
    latest,
    feed.replace('v2', 'v1'),
    asset.replace('https:', 'http:'),
    asset.replace('.com/', '.com:444/'),
    asset.replace('https://', 'https://someone@'),
  ]) {
    await assert.rejects(
      readJSON(fake({ [feed]: Response.redirect(other, 302) }), feed, true),
      /重定向/,
    )
  }
  await assert.rejects(
    readJSON(fake({ [latest]: Response.redirect(feed) }), latest, true),
    /重定向/,
  )
})

test('V2 health rejects stale or missing provenance and distinguishes pending data from failed updates', async () => {
  for (const change of [
    { scope: 'TideLedger/materials/v1' },
    { sourcePlan: undefined },
    { source: 'c'.repeat(64) },
    { pending: -1 },
  ]) {
    const checks = await checkMaterialHealth(fake({ [feed]: proof(undefined, change) }), { key })
    assert.equal(checks[2].ok, false)
  }
  const checks = await checkMaterialHealth(fake({ [feed]: proof(undefined, { pending: 3 }) }), {
    key,
  })
  assert.equal(checks[2].ok, true)
  assert.match(checks[2].message, /国服 4\.0.*待补全 3 项/)
})

test('check-only CLI checks both public API endpoints and never contacts the release channel', () => {
  const script = fileURLToPath(new URL('../tools/material-health.mjs', import.meta.url))
  for (const state of ['active', 'disabled_manually']) {
    const mock = `
      globalThis.fetch = async (url) => {
        if (url === '${workflow}') return Response.json({state:'${state}'})
        if (url === '${runs}')
          return Response.json({ workflow_runs: [{ ...${JSON.stringify(success)}, updated_at: new Date().toISOString() }] })
        process.exit(2)
      }`
    const child = spawnSync(
      process.execPath,
      [
        '--import',
        'data:text/javascript;base64,' + Buffer.from(mock).toString('base64'),
        script,
        '--check-only',
      ],
      { windowsHide: true, encoding: 'utf8', timeout: 10000 },
    )
    assert.equal(child.status, state === 'active' ? 0 : 1, child.stdout + child.stderr)
    assert.match(child.stdout, /workflow/)
    assert.match(child.stdout, /\[OK\] runs/)
    assert.doesNotMatch(child.stdout, /manifest/)
  }
})
