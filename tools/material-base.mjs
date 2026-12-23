// Regenerate only when deliberately replacing the bundled, offline baseline.
import { readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { crc32 } from 'node:zlib'
import { unzipSync } from 'fflate'
import assert from 'node:assert/strict'
const hash = (b) => createHash('sha256').update(b).digest('hex')
const zip = readFileSync(process.argv[2] || 'archive/reference/resources/resource-pack.zip')
assert.equal(
  hash(zip),
  process.argv[3] || '5a5b5150ce7e132c23909967066a79836db101980d3f70f553ebd4bfd38245e1',
)
const files = unzipSync(zip),
  catalog = files['resource-pack/catalog.json']
const meta = JSON.parse(Buffer.from(catalog)),
  local = JSON.parse(readFileSync('assets/catalog.json'))
const images = {}
assert.equal(Object.keys(local).length, meta.resources.length)
for (const r of meta.resources) {
  const id = String(r.resource_id),
    v = local[id]
  assert.deepEqual(
    [v.name, v.star, v.kind, v.sig],
    [
      r.name,
      r.quality_level,
      r.resource_type === 'role' ? '角色' : '武器',
      r.signature_weapon_id?.toString(),
    ],
  )
  for (const [dir, field] of [
    ['icons', 'icon'],
    ['portraits', 'portrait'],
  ]) {
    const file = meta[dir][id]
    assert.equal(v[field], file ? dir + '/' + file : undefined)
    if (!file) continue
    const path = v[field],
      b = readFileSync('assets/' + path)
    assert.equal(hash(b), hash(files['resource-pack/' + path]))
    images[path] = { hash: hash(b), size: b.length, crc: crc32(b) }
  }
}
const result = { version: meta.version, hash: hash(catalog), assets: meta.assets_sha256, images }
writeFileSync('src/materialBase.json', JSON.stringify(result, null, 2) + '\n')
console.log(result.version, result.hash, Object.keys(images).length)
