// Rebuild explicitly from the checked-in TideLedger library, without a network or upstream ZIP.
import { readFileSync, writeFileSync } from 'node:fs'
import { crc32 } from 'node:zlib'
import assert from 'node:assert/strict'
import { snapshot } from './material-snapshot.ts'

const base = 'src/materialBase.json'
const previous = JSON.parse(readFileSync(base, 'utf8'))
const version = process.argv[2] || previous.version
const local = JSON.parse(readFileSync('assets/catalog.json', 'utf8'))
const files = {}
for (const x of Object.values(local)) {
  assert(/^[1-9]\d{0,14}$/.test(x.id))
  for (const [dir, key] of [
    ['icons', 'icon'],
    ['portraits', 'portrait'],
  ]) {
    if (!x[key]) continue
    const name = dir + '/' + x.id + '.webp'
    assert.equal(x[key], name)
    files[name] = readFileSync('assets/' + name)
  }
}
const { catalog, assets, hashes } = snapshot(version, local, files)
const images = {}
for (const [path, b] of Object.entries(files)) {
  assert.equal(b.toString('ascii', 0, 4), 'RIFF')
  assert.equal(b.toString('ascii', 8, 12), 'WEBP')
  images[path] = { hash: hashes[path], size: b.length, crc: crc32(b) }
}
const result = { version, hash: catalog, assets, images }
if (process.argv.includes('--write')) writeFileSync(base, JSON.stringify(result, null, 2) + '\n')
else assert.deepEqual(result, previous, '内置图鉴和指纹不匹配')
console.log(
  version,
  catalog,
  Object.keys(local).length,
  'items',
  Object.keys(images).length,
  'images',
)
