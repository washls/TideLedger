import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { desktopMaterials, materialRequest } from '../src/materialDesktop'
import { MaterialStore } from '../src/materials'
import { memoryPack } from '../src/materialZip'
import { hex, installedV1, materialFixture, mockPin } from './material-fixture'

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
  const { fixture, index } = installedV1(true)
  fs.writeFileSync(path.join(app, 'version'), '1.1.0')
  const io = open()
  for (const image of Object.values(fixture.data))
    await io('write', hex(image), Buffer.from(image).toString('base64'))
  await io('write', 'index', JSON.stringify(index))
  fs.writeFileSync(path.join(app, 'version'), 'v2-client')
  const next = new MaterialStore(open(), undefined, mockPin)
  await next.load()
  assert.equal(next.damaged, false)
  assert.equal(next.active.legacy, true)
  assert.equal(next.active.hash, fixture.descriptor.catalog)
  assert.equal(next.active.urls.size, 3)
  await assert.rejects(next.offline(memoryPack(fixture.pack)), /签名/)
  assert.equal(await io('read', 'index'), JSON.stringify(index))
  const newer = materialFixture('assets', '4.2', '1102')
  assert.equal(await next.offline(memoryPack(newer.pack)), true)
  assert.equal(next.active.hash, newer.descriptor.catalog)
  const restart = new MaterialStore(open(), undefined, mockPin)
  await restart.load()
  assert.equal(restart.active.hash, newer.descriptor.catalog)
  assert.equal(restart.canRollback, true)
  await restart.rollback()
  const restored = new MaterialStore(open(), undefined, mockPin)
  await restored.load()
  assert.ok(restored.held && restored.active.legacy && !restored.damaged)
  assert.equal(restored.active.hash, fixture.descriptor.catalog)
  assert.equal(restored.active.urls.size, 3)
  await assert.rejects(open()('read', '../ledger.sqlite'))
  await assert.rejects(open()('get', 'https://example.invalid'))
  await restored.clear()
  const cleared = JSON.parse(await io('read', 'index'))
  assert.deepEqual(cleared.head, newer.manifest)
  assert.equal(cleared.legacyHead, undefined)
  assert.equal(
    fs.readdirSync(path.join(data, 'materials')).filter((x) => x.endsWith('.webp')).length,
    0,
  )
  for (const name of guard)
    assert.equal(fs.readFileSync(path.join(data, name), 'utf8'), 'fixture ' + name)
})

test('素材 · Windows 仅开放 v2 入口，拒绝旧通道和越界重定向', async () => {
  const base = 'https://github.com/washls/TideLedger/releases/download/'
  const manifest = base + 'tide-materials-v2/tide-manifest.json'
  const archive = 'tide-materials-v2/tide-' + 'a'.repeat(64) + '.zip'
  assert.ok(materialRequest(new URL(manifest)))
  assert.ok(materialRequest(new URL(base + archive)))
  assert.ok(materialRequest(new URL(base + archive.replace('/tide-', '/tide-delta-'))))
  for (const url of [
    base + archive.replace('v2', 'v1'),
    manifest.replace('v2', 'v1'),
    manifest + '?uid=1',
    manifest + '#fragment',
    manifest.replace('https:', 'http:'),
    manifest.replace('github.com', 'example.invalid'),
  ])
    assert.equal(materialRequest(new URL(url)), false)
  const requests: string[] = []
  const io = desktopMaterials('', '', false, async (url) => {
    requests.push(url)
    return new Response(null, { status: 302, headers: { location: manifest.replace('v2', 'v1') } })
  })
  await assert.rejects(io('get', archive.replace('v2', 'v1'), '0-21'))
  await assert.rejects(io('get', 'manifest'))
  assert.deepEqual(requests, [manifest])
})
