import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import sharp from 'sharp'
import { build } from 'esbuild'
import anchor from '../tools/material-art-base.json' with { type: 'json' }
import { snapshot } from '../tools/material-snapshot.ts'
import { pictureLookup } from '../tools/material-source.ts'
import { merge } from '../tools/material-collection.ts'

const plan = {
  version: '4.0',
  url: 'https://www.taptap.cn/moment/881850168310235697',
  opensAt: 1797732000000,
  data: 'a'.repeat(40),
  webp: 'b'.repeat(40),
  png: 'c'.repeat(40),
  rules: 1,
}
const dir = 'UIResources/Common/Image/IconRolePile/'
const path = dir + 'T_IconRole_Pile_qiuyuan_UI'
const img = readFileSync('assets/icons/1102.webp')
const blob = (b) =>
  createHash('sha1')
    .update('blob ' + b.length + '\0')
    .update(b)
    .digest('hex')
const ignore = () => {}
const copy = async (x) => x
const sample = (name, repo = 'webp', bytes = img) => ({
  repo,
  path: name + '.' + repo,
  commit: plan[repo],
  bytes,
  blob: blob(bytes),
})
const row = (id, kind = '角色') => ({
  name: '样本' + id,
  kind,
  id,
  star: 5,
  weaponType: 2,
  icon: path + id,
  ...(kind === '角色' ? { portrait: path + 'P' + id } : {}),
})
const empty = { catalog: {}, images: {} }
const missing = async () => {
  throw Error('404')
}

test('4.0 migration fixture rebuilds twice without the old ZIP and decodes every pinned file', async () => {
  const meta = JSON.parse(readFileSync('src/materialBase.json'))
  const catalog = JSON.parse(readFileSync('assets/catalog.json')),
    images = {}
  assert.equal(Object.values(catalog).filter((x) => x.sig).length, 42)
  assert.equal(Object.values(catalog).filter((x) => x.name.startsWith('投影')).length, 10)
  assert.equal(Object.values(catalog).filter((x) => x.star === 3).length, 26)
  for (const [file, value] of Object.entries(meta.images)) {
    const b = (images[file] = readFileSync('assets/' + file))
    const { info, data } = await sharp(b, { failOn: 'warning', limitInputPixels: 8388608 })
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true })
    assert.equal(data.length, info.width * info.height * 4)
    assert.equal(b.length, value.size)
    assert.equal(createHash('sha256').update(b).digest('hex'), value.hash)
  }
  const first = snapshot('4.0', catalog, images)
  assert.equal(first.catalog, meta.hash)
  assert.equal(first.assets, meta.assets)
  assert.equal(Object.keys(images).length, 262)
  assert.deepEqual(Object.keys(anchor.blobs).sort(), Object.keys(images).sort())
  for (const digest of Object.values(anchor.blobs)) assert.match(digest, /^[a-f0-9]{40}$/)
  assert.deepEqual(first.content, snapshot('4.0', catalog, images).content)
})

test('lookup pins commits and accepts only exact or unique same-directory case matches', async () => {
  const name = 'T_IconRole_Pile_Qiuyuan_UI.webp'
  let names = [name],
    known = blob(img)
  const request = async (url, opts) => {
    assert.equal(opts.redirect, 'error')
    assert.ok(url.includes(plan.webp))
    if (url.includes('/contents/'))
      return Response.json(names.map((name) => ({ name, sha: known, type: 'file' })))
    assert.ok(url.endsWith('/' + dir + name))
    return new Response(img)
  }
  const lookup = pictureLookup(plan, request)
  assert.equal((await lookup(path, 'webp')).path, dir + name)
  assert.equal(await lookup(path, 'webp', known), undefined)
  names.push(name.toLowerCase())
  await assert.rejects(pictureLookup(plan, request)(path, 'webp'))
  assert.equal(
    (await pictureLookup(plan, request)(dir + name.slice(0, -5), 'webp')).path,
    dir + name,
  )
  await assert.rejects(lookup(path + '/../bad', 'webp'))
  names = [name]
  known = 'f'.repeat(40)
  await assert.rejects(pictureLookup(plan, request)(path, 'webp'), /不符/)
})
test('one missing portrait does not block four other entries, later artwork and signature merge independently', async () => {
  const items = [row('9011'), row('9012'), ...['9901', '9902', '9903'].map((id) => row(id, '武器'))]
  const first = await merge(
    empty,
    items,
    async (p, r) => (p === items[0].portrait ? missing() : sample(p, r)),
    ignore,
    copy,
  )
  assert.equal(Object.keys(first.catalog).length, 5)
  assert.equal(Object.keys(first.images).length, 6)
  assert.equal(first.pending.length, 1)
  assert.equal(first.catalog['9011'].portrait, undefined)
  const second = await merge(first, items, async (p, r) => sample(p, r), ignore, copy)
  assert.equal(second.recoded, 1)
  assert.ok(second.catalog['9011'].portrait)
  const before = snapshot('4.0', second.catalog, second.images)
  items[0].sig = '9901'
  const third = await merge(second, items, missing, ignore, copy)
  const after = snapshot('4.0', third.catalog, third.images)
  assert.equal(third.catalog['9011'].sig, '9901')
  assert.equal(before.assets, after.assets)
  assert.notEqual(before.catalog, after.catalog)
  items[0].sig = '9902'
  items[1].sig = '9901'
  items[2].star = 4
  const fourth = await merge(third, items, missing, ignore, copy)
  assert.deepEqual(fourth.catalog, third.catalog)
  assert.deepEqual(fourth.images, third.images)
  assert.equal(fourth.pending.length, 3)
})
test('malformed WebP falls back to scanned transparent PNG, corrupt and animated content fail', async () => {
  // Load the same TS codec as the audit without building either native client.
  const { outputFiles } = await build({
    entryPoints: ['tools/clean-material.ts'],
    platform: 'node',
    format: 'cjs',
    bundle: true,
    write: false,
    external: ['sharp'],
  })
  const { createRequire } = await import('node:module')
  const module = { exports: {} }
  new Function('module', 'require', outputFiles[0].text)(module, createRequire(import.meta.url))
  const { cleanImage } = module.exports
  const png = await sharp({
    create: { width: 8, height: 8, channels: 4, background: { r: 114, g: 58, b: 22, alpha: 0.5 } },
  })
    .png()
    .toBuffer()
  const bad = Buffer.from('<html>bad</html>')
  const scanned = []
  const item = row('9911', '武器')
  const lookup = async (p, r) => sample(p, r, r === 'webp' ? bad : png)
  const fresh = await merge(empty, [item], lookup, (files) => scanned.push(...files), cleanImage)
  assert.equal(scanned.length, 2)
  assert.ok(scanned[0] === bad && scanned[1] === png)
  assert.equal(fresh.pictures['icons/9911.webp'].repo, 'png')
  const output = fresh.images['icons/9911.webp']
  assert.equal((await sharp(output).metadata()).format, 'webp')
  assert.ok(
    (await sharp(output).ensureAlpha().raw().toBuffer()).equals(
      await sharp(png).ensureAlpha().raw().toBuffer(),
    ),
  )
  const animated = Buffer.from(png)
  animated.write('acTL', 12)
  await assert.rejects(cleanImage(animated, 'png'))
  await assert.rejects(cleanImage(bad, 'png'))
  await assert.rejects(
    merge(
      empty,
      [item],
      lookup,
      () => {
        throw Error('scan failed')
      },
      copy,
    ),
    /scan failed/,
  )
})

test('a changed upstream blob can refresh a bundled picture without re-downloading unchanged siblings', async () => {
  const item = row('1102', '武器'),
    file = 'icons/1102.webp'
  const before = { catalog: { 1102: { ...item, icon: file } }, images: { [file]: img } }
  const old = anchor.blobs[file]
  let observed = ''
  const same = await merge(
    before,
    [item],
    async (p, r, blob) => {
      observed = blob
    },
    ignore,
    copy,
    plan,
  )
  assert.equal(observed, old)
  assert.equal(same.recoded, 0)
  const fresh = await merge(before, [item], async (p, r) => sample(p, r), ignore, copy, plan)
  assert.equal(fresh.recoded, 1)
  assert.equal(fresh.pictures[file].repo, 'webp')
  const again = await merge(before, [item], missing, ignore, copy, plan)
  assert.equal(again.images[file], img)
  assert.ok(again.pending.includes('icon:1102:webp:recheck'))
})
