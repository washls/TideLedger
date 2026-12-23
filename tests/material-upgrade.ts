import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { desktopMaterials } from '../src/materialDesktop'
import { MaterialStore } from '../src/materials'
import { memoryPack } from '../src/materialZip'
import { materialFixture, mockPin } from './material-fixture'

test('素材 · 模拟程序覆盖、离线重启和清理，个人档案、登录与自定义封面保持隔离', async () => {
  const dir = fs.mkdtempSync(path.resolve('_work/material-upgrade-'))
  const data = path.join(dir, 'data'),
    app = path.join(dir, 'app')
  fs.mkdirSync(data)
  fs.mkdirSync(app)
  const guard = ['ledger.sqlite', 'cover-1', 'profile/Cookies', 'backups/sample.json']
  for (const name of guard) {
    const file = path.join(data, name)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, 'fixture ' + name)
  }
  const open = () => desktopMaterials(path.join(data, 'materials'), path.resolve('assets'), true)
  const pack = materialFixture()
  fs.writeFileSync(path.join(app, 'version'), '1.0.7')
  await new MaterialStore(open(), undefined, mockPin).offline(memoryPack(pack.pack))
  fs.writeFileSync(path.join(app, 'version'), '1.1.0')
  const next = new MaterialStore(open(), undefined, mockPin)
  await next.load()
  assert.equal(next.active.hash, pack.descriptor.catalog)
  assert.equal(next.active.urls.size, 3)
  await assert.rejects(open()('read', '../ledger.sqlite'))
  await assert.rejects(open()('get', 'https://example.invalid'))
  await next.clear()
  assert.equal(
    fs.readdirSync(path.join(data, 'materials')).filter((x) => x.endsWith('.webp')).length,
    0,
  )
  for (const name of guard)
    assert.equal(fs.readFileSync(path.join(data, name), 'utf8'), 'fixture ' + name)
})
