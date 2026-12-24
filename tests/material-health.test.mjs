import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { generateKeyPairSync, sign } from 'node:crypto'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { checkMaterialHealth, readJSON } from '../tools/material-health.mjs'

const hour = 3600000
const now = Date.UTC(2026, 11, 24, 12)
const workflow = 'https://api.github.com/repos/washls/TideLedger/actions/workflows/materials.yml'
const runs = workflow + '/runs?branch=main&status=success&per_page=1'
const feed =
  'https://github.com/washls/TideLedger/releases/download/tide-materials-v1/tide-manifest.json'
const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
const key = publicKey.export({ format: 'der', type: 'spki' }).toString('base64')
const success = {
  head_branch: 'main',
  status: 'completed',
  conclusion: 'success',
  updated_at: new Date(now - 26 * hour).toISOString(),
}
function proof(remaining = 8 * 24 * hour) {
  const expires = now + remaining
  const payload = JSON.stringify({
    scope: 'TideLedger/materials/v1',
    serial: expires - 30 * 24 * hour,
    expires,
    catalog: 'a'.repeat(64),
    archive: 'b'.repeat(64),
    size: 65536,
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

test('rejects unrelated hosts, invalid JSON and oversized manifest bodies', async () => {
  for (const [response, reason] of [
    [Response.redirect('https://example.org/test', 302), /重定向/],
    [new Response('<html>'), /JSON/],
    [new Response(' '.repeat(65537)), /过大/],
  ]) {
    const results = await checkMaterialHealth(fake({ [feed]: response }), { key })
    assert.equal(results[2].ok, false)
    assert.match(results[2].message, reason)
  }
})

test('resolves latest only within the original repository and file', async () => {
  const base = 'https://github.com/juliy819/wuwa-gacha-tool-resources/releases/'
  const url = base + 'latest/download/resource-manifest.json'
  const tag = base + 'download/resources-2026.12.23-939499b1/resource-manifest.json'
  const asset = 'https://release-assets.githubusercontent.com/test'
  const request = fake({
    [url]: Response.redirect(tag, 302),
    [tag]: Response.redirect(asset, 302),
    [asset]: { schema: 1 },
  })
  assert.deepEqual(await readJSON(request, url, true), { schema: 1 })
  for (const other of [
    tag.replace('juliy819', 'another-owner'),
    tag.replace('resource-manifest.json', 'other.json'),
    tag + '?q=test',
    tag.replace('https:', 'http:'),
  ]) {
    await assert.rejects(
      readJSON(fake({ [url]: Response.redirect(other, 302) }), url, true),
      /重定向/,
    )
  }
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
