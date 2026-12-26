import test from 'node:test'
import assert from 'node:assert/strict'
import { generateKeyPairSync, sign } from 'node:crypto'
import { gitRef, probe } from '../tools/material-check.mjs'
import { feed, ttl } from '../src/materialProof.ts'
import {
  fingerprint,
  validatePlan,
  bounded,
  rawURL,
  pinnedFile,
  repositories,
} from '../tools/material-source.ts'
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
test('shared REST failures resolve the same three refs anonymously without a spurious review', async () => {
  const responses = client({ [feed]: seal() })
  const seen = []
  const request = async (url, options) => {
    if (url === sourceURL) return new Response(null, { status: 403 })
    if (url.includes('/alt3ri/')) return new Response(null, { status: 429 })
    if (url.includes('/TomyJan/')) throw new TypeError('fetch failed')
    return responses(url, options)
  }
  const run = async (file, args, opts) => {
    assert.equal(file, 'git')
    assert.deepEqual(args.slice(0, -2), ['-c', 'http.followRedirects=false', 'ls-remote', '--refs'])
    assert.equal(opts.env.GIT_TERMINAL_PROMPT, '0')
    assert.equal(opts.env.GIT_CONFIG_NOSYSTEM, '1')
    assert.equal(opts.env.GIT_CONFIG_GLOBAL, '/dev/null')
    assert.ok(!('GH_TOKEN' in opts.env) && !('GITHUB_TOKEN' in opts.env))
    assert.ok(opts.timeout > 0 && opts.maxBuffer > 0 && !opts.shell)
    const [url, ref] = args.slice(-2)
    const id = Object.keys(repositories).find(
      (k) => url === 'https://github.com/' + repositories[k] + '.git',
    )
    assert.equal(ref, 'refs/heads/' + (id === 'webp' ? 'main' : plan.version))
    seen.push(id)
    return { stdout: plan[id] + '\t' + ref + '\n' }
  }
  const result = await probe('published', request, key, notice, (repo, branch) =>
    gitRef(repo, branch, run),
  )
  assert.deepEqual(seen.sort(), ['data', 'png', 'webp'])
  assert.deepEqual(result.plan, plan)
  assert.equal(result.reason, 'unchanged')
  assert.equal(result.run, false)
})
test('only an exact single Git ref is accepted, and invalid REST data never uses Git', async () => {
  const line = plan.data + '\trefs/heads/4.0\n'
  for (const stdout of [
    line + line,
    line.replace('4.0', '4.1'),
    line.slice(1),
    line.replace('heads', 'tags'),
  ])
    await assert.rejects(
      gitRef(repositories.data, '4.0', async () => ({ stdout })),
      /分支响应异常/,
    )
  let calls = 0
  for (const reply of [
    new Response(null, { status: 404 }),
    new Response(null, { status: 401 }),
    { ref: 'refs/heads/other', object: { type: 'commit', sha: plan.data } },
    { ref: 'refs/heads/4.0', object: { type: 'commit', sha: 'short' } },
  ])
    await assert.rejects(
      probe('watch', client({ [sourceURL]: reply }), key, notice, async () => {
        calls++
        return plan.data
      }),
      /Arikatsu.*4\.0/,
    )
  assert.equal(calls, 0)
})
test('unresolved API errors cannot erase pinned image refs or pass an unavailable data source', async () => {
  const webp = 'https://api.github.com/repos/alt3ri/WW_Asset_Webp/git/ref/heads/main'
  const check = (url, status, fallback) =>
    probe(
      'published',
      client({
        [feed]: seal(),
        [url]: new Response(null, { status }),
      }),
      key,
      notice,
      fallback,
    )
  await assert.rejects(
    check(webp, 403, async () => {
      throw Error('unavailable')
    }),
    /alt3ri.*main.*HTTP 403.*Git/,
  )
  await assert.rejects(
    check(sourceURL, 503, async () => undefined),
    /Arikatsu.*4\.0.*HTTP 503.*Git/,
  )
  assert.equal((await check(webp, 404)).plan.webp, undefined)
  const updated = await check(sourceURL, 403, async () => 'f'.repeat(40))
  assert.equal(updated.reason, 'changed')
  assert.equal(updated.run, true)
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
test('a refused ZIP redirect is refreshed from the public URL using HEAD only', async () => {
  const asset = 'https://release-assets.githubusercontent.com/file'
  const calls = []
  const responses = client({ [feed]: seal() })
  const result = await probe(
    'published',
    async (url, options) => {
      if (url !== zip && !url.startsWith(asset)) return responses(url, options)
      assert.equal(options.method, 'HEAD')
      assert.equal(options.redirect, 'manual')
      calls.push(url)
      if (url === zip) return Response.redirect(asset + '?attempt=' + calls.length)
      if (calls.length === 2) return new Response(null, { status: 403 })
      return new Response(null, { headers: { 'Content-Length': '2500' } })
    },
    key,
    notice,
  )
  assert.deepEqual(calls, [zip, asset + '?attempt=1', zip, asset + '?attempt=3'])
  assert.equal(result.reason, 'unchanged')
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
