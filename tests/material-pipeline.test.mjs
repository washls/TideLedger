import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { generateKeyPairSync } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { build } from 'esbuild'
import { unzipSync } from 'fflate'
import base from '../src/materialBase.json' with { type: 'json' }
import builtin from '../assets/catalog.json' with { type: 'json' }
import { feed, ttl, verifyProof } from '../src/materialProof.ts'
import { fingerprint, rawURL, rules } from '../tools/material-source.ts'
import { tablePaths } from '../tools/material-tables.ts'

const root = path.resolve(import.meta.dirname, '..')
const day = 86400000
const now = Date.now()
const plan = {
  version: base.version,
  opensAt: now - day,
  url: 'https://www.taptap.cn/moment/881850168310235697',
  data: 'a'.repeat(40),
  rules,
}
const tables = Object.fromEntries(
  Object.values(tablePaths).map((file) => [rawURL(plan, 'data', file), null]),
)
tables[rawURL(plan, 'data', tablePaths.roles)] = [
  { Id: 1102, RoleType: 1, IsTrial: false, Name: 'Sanhua', QualityId: 4, WeaponType: 2 },
]
tables[rawURL(plan, 'data', tablePaths.texts)] = [{ Id: 'Sanhua', Content: builtin[1102].name }]

// Installed only in the temporary bundle. Never invoke an OS scanner or a key helper.
function fixtures(responses, manifest) {
  Date.now = () => Number(process.env.TEST_CLOCK)
  globalThis.fetch = async (input) => {
    const url = String(input)
    if (Object.hasOwn(responses, url)) {
      return responses[url] ? Response.json(responses[url]) : new Response(null, { status: 404 })
    }
    const name = url.split('/').at(-1)
    assert.match(name, /^tide-(?:manifest\.json|[a-f0-9]{64}\.zip)$/)
    assert.equal(url, new URL(name, manifest).href)
    return new Response(fs.readFileSync('_work/material-signed-v2/' + name))
  }
  return (exe, args) => {
    assert.match(exe, /(?:[\\/]Windows Defender[\\/]MpCmdRun\.exe|^\/usr\/bin\/clamscan)$/)
    const dir = args.find((arg) => arg.includes('scan-') && fs.existsSync(arg))
    assert.ok(dir && fs.readdirSync(dir).length)
    console.log('Mock scan')
  }
}

test('V2 pipeline audits, signs, verifies, skips unchanged data and renews an expired archive', async (t) => {
  const work = path.join(root, '_work')
  fs.mkdirSync(work, { recursive: true })
  const cwd = fs.mkdtempSync(path.join(work, 'material-pipeline-test-'))
  t.after(() => {
    const resolved = fs.realpathSync(cwd)
    assert.equal(path.dirname(resolved), fs.realpathSync(work))
    assert.equal(path.basename(resolved), path.basename(cwd))
    fs.rmSync(resolved, { recursive: true, force: true })
  })
  fs.cpSync(path.join(root, 'assets'), path.join(cwd, 'assets'), { recursive: true })
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
  const spki = publicKey.export({ format: 'der', type: 'spki' }).toString('base64')
  const outfile = path.join(cwd, 'pipeline.cjs')
  await build({
    entryPoints: [path.join(root, 'tools/material-pipeline.ts')],
    bundle: true,
    platform: 'node',
    target: 'node24',
    external: ['sharp'],
    outfile,
    plugins: [
      {
        name: 'isolated-v2-test',
        setup(builder) {
          builder.onLoad({ filter: /[\\/]materialKey\.json$/ }, () => ({
            loader: 'json',
            contents: JSON.stringify({ spki }),
          }))
          builder.onResolve({ filter: /^node:child_process$/ }, () => ({
            path: 'scanner',
            namespace: 'mock',
          }))
          builder.onLoad({ filter: /.*/, namespace: 'mock' }, () => ({
            contents: `import fs from 'node:fs'
            import assert from 'node:assert/strict'
            export const execFileSync = (${fixtures})(${JSON.stringify(tables)}, ${JSON.stringify(feed)})`,
          }))
        },
      },
    ],
  })
  const review = path.join(cwd, '_work/material-review-v2/review.json')
  const staged = path.join(cwd, '_work/material-review-v2/reviewed.zip')
  const manifest = path.join(cwd, '_work/material-signed-v2/tide-manifest.json')
  const read = (file) => JSON.parse(fs.readFileSync(file, 'utf8'))
  function run(command, { at = now, serial = 0, fails } = {}) {
    const args = command.split(' ')
    const env = {
      SystemRoot: process.env.SystemRoot,
      ProgramFiles: cwd,
      GITHUB_ACTIONS: 'true',
      TIDE_PLAN: Buffer.from(JSON.stringify(plan)).toString('base64url'),
      TIDE_EXPECTED_SOURCE: fingerprint(plan),
      TIDE_EXPECTED_SERIAL: String(serial),
      TEST_CLOCK: String(at),
    }
    if (args[0] === 'sign')
      env.TIDE_MATERIAL_PKCS8 = privateKey
        .export({ format: 'der', type: 'pkcs8' })
        .toString('base64')
    const { status, stdout, stderr, error } = spawnSync(process.execPath, [outfile, ...args], {
      cwd,
      env,
      windowsHide: true,
      encoding: 'utf8',
      timeout: 60000,
    })
    assert.ifError(error)
    assert.equal(status, fails ? 1 : 0, command + '\n' + stdout + stderr)
    if (fails) assert.match(stderr, fails)
    return stdout
  }

  const log = run('audit --live --bootstrap')
  assert.ok(log.match(/Mock scan/g)?.length >= 3)
  const first = read(review)
  assert.equal(first.changed, true)
  assert.equal(first.items, Object.keys(builtin).length)
  assert.equal(first.images, Object.keys(base.images).length)
  assert.equal(first.recoded, 0)
  assert.ok(first.pending.includes('table:weapons'))
  const bytes = fs.readFileSync(staged)
  const catalog = JSON.parse(
    Buffer.from(
      unzipSync(bytes, { filter: (entry) => entry.name === 'catalog.json' })['catalog.json'],
    ),
  )
  assert.equal(catalog.resources.find((x) => x.resource_id === '1102').weapon_type, 2)
  assert.deepEqual(catalog.provenance.plan, plan)

  fs.writeFileSync(review, JSON.stringify({ ...first, plan: { ...plan, data: 'b'.repeat(40) } }))
  run('sign --bootstrap', { fails: /上游清单已变化/ })
  fs.writeFileSync(review, JSON.stringify(first))
  bytes[0] ^= 1
  fs.writeFileSync(staged, bytes)
  run('sign --bootstrap', { fails: /产物已更改/ })
  assert.equal(fs.existsSync(manifest), false)
  bytes[0] ^= 1
  fs.writeFileSync(staged, bytes)
  run('sign --bootstrap')
  await assert.rejects(verifyProof(read(manifest)), /不可信/)
  const seal = await verifyProof(read(manifest), spki)
  assert.equal(seal.archive, first.archive)
  assert.equal(seal.pending, first.pending.length)
  assert.equal(seal.serial, now)
  assert.match(run('verify'), /no repeat/)

  const serial = seal.serial
  run('audit --live --published', { serial })
  assert.equal(read(review).changed, false)
  assert.equal(read(review).archive, seal.archive)
  run('sign --published', { serial, fails: /审核报告缺失/ })
  const week = seal.expires - 7 * day
  run('audit --renew --published', { serial, at: week - 1, fails: /不符合续签条件/ })
  run('audit --renew --published', { serial, at: week })
  assert.equal(read(review).renew, true)
  const at = seal.expires + 1
  run('verify', { at, fails: /已过期/ })
  run('audit --renew --published', { serial, at })
  run('sign --published', { serial, at })
  assert.deepEqual(await verifyProof(read(manifest), spki, false), {
    ...seal,
    serial: at,
    expires: at + ttl,
  })
  assert.match(run('verify', { at }), /Client verified/)
})
