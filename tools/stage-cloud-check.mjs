// Prepare a disposable Windows runtime for the anonymous online window test.
import fs from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
const { version } = JSON.parse(fs.readFileSync('package.json', 'utf8'))
const src = path.resolve('release', '潮迹-' + version)
fs.mkdirSync('_work', { recursive: true })
const dir = fs.mkdtempSync(path.resolve('_work/cloud-window-'))
for (const name of fs.readdirSync(src)) {
  if (/^(潮迹\.exe|.*\.(dll|dat|pak|bin)|locales|vk_swiftshader_icd\.json)$/.test(name))
    fs.cpSync(path.join(src, name), path.join(dir, name), { recursive: true })
}
fs.mkdirSync(path.join(dir, 'resources/app'), { recursive: true })
fs.copyFileSync(path.join(src, 'resources/app.asar'), path.join(dir, 'resources/ledger.asar'))
if (process.argv.includes('--restart')) {
  const { build } = await import('esbuild')
  await build({
    entryPoints: ['tests/cloud-restart.ts'],
    bundle: true,
    platform: 'node',
    external: ['electron'],
    outfile: path.join(dir, 'resources/app/index.cjs'),
  })
} else fs.copyFileSync('tests/cloud-window.cjs', path.join(dir, 'resources/app/index.cjs'))
fs.writeFileSync(
  path.join(dir, 'resources/app/package.json'),
  JSON.stringify({ name: 'tide-ledger', productName: '潮迹', version, main: 'index.cjs' }),
)
const fixture = path.join(dir, 'fixture')
fs.mkdirSync(fixture)
fs.writeFileSync(path.join(fixture, 'Client.log'), 'no link')
fs.mkdirSync(path.join(dir, 'data'))
const db = new DatabaseSync(path.join(dir, 'data/ledger.sqlite'))
db.exec('CREATE TABLE settings(k TEXT PRIMARY KEY,v TEXT NOT NULL)')
db.prepare("INSERT INTO settings VALUES('path',?)").run(fixture)
db.close()
console.log(dir)
