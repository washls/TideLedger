// Opt-in test. No ledger, cloud session or local user data is opened.
import { app } from 'electron'
import { githubTransport } from '../src/materialSession'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import { mkdtempSync } from 'node:fs'
import path from 'node:path'
import { desktopMaterials } from '../src/materialDesktop'
import { MaterialStore, fromBase64 } from '../src/materials'
import { verifyProof } from '../src/materialTrust'
import { decoder } from '../src/materialZip'
async function run() {
  await app.whenReady()
  const dir = await fs.mkdtemp(path.resolve('_work/live-materials-'))
  const io = desktopMaterials(dir, path.resolve('assets'), false, githubTransport)
  let manifest = 0,
    ranges = 0,
    bytes = 0
  const store = new MaterialStore(async (op, key, arg) => {
    if (op === 'builtin' && key === 'icons/1102.webp') return ''
    const value = await io(op, key, arg)
    if (op === 'get') {
      if (key === 'manifest') {
        manifest++
        const m = await verifyProof(JSON.parse(decoder.decode(fromBase64(value))))
        console.log(
          'manifest',
          m.catalog,
          'pack',
          m.size,
          'deltas',
          m.delta?1:0,
        )
      } else {
        ranges++
        bytes += fromBase64(value).length
      }
    }
    return value
  })
  await store.load()
  await store.check(true)
  assert.ok(store.active.urls.has('icons/1102.webp'))
  assert.ok(store.active.catalog['1102'].icon)
  const state = store.active
  const before = ranges
  assert.equal(await store.check(), false)
  assert.equal(ranges, before)
  const offline = new MaterialStore(io)
  await offline.load()
  assert.equal(offline.active.hash, state.hash)
  assert.equal(offline.active.urls.size, state.urls.size)
  console.log(
    JSON.stringify({
      manifest,
      ranges,
      bytes,
      version: state.version,
      catalog: state.hash,
      items: Object.keys(state.catalog).length,
      images: Object.keys(state.images).length,
      downloaded: state.urls.size,
      unchangedRanges: ranges - before,
    }),
  )
  await store.clear()
}
app.setPath('userData', mkdtempSync(path.resolve('_work/live-profile-')))
run().then(
  () => app.quit(),
  (e) => {
    console.error(e.message)
    app.exit(1)
  },
)
