import fs from 'node:fs'
import { pipeline } from 'node:stream/promises'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
const dir = 'node_modules/electron',
  v = JSON.parse(fs.readFileSync(dir + '/package.json')).version
const file = 'electron-v' + v + '-win32-x64.zip',
  sha = JSON.parse(fs.readFileSync(dir + '/checksums.json'))[file]
fs.mkdirSync('_work', { recursive: true })
for (const url of [
  'https://npmmirror.com/mirrors/electron/' + v + '/' + file,
  'https://github.com/electron/electron/releases/download/v' + v + '/' + file,
]) {
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(210000) })
    if (!r.ok) throw Error(String(r.status))
    const hash = createHash('sha256')
    await pipeline(
      r.body,
      async function* (s) {
        for await (const x of s) {
          hash.update(x)
          yield x
        }
      },
      fs.createWriteStream('_work/runtime.zip'),
    )
    if (hash.digest('hex') !== sha) throw Error('checksum mismatch')
    fs.mkdirSync(dir + '/dist', { recursive: true })
    execFileSync('tar.exe', ['-xf', '_work/runtime.zip', '-C', dir + '/dist'], { windowsHide: true })
    fs.writeFileSync(dir + '/path.txt', 'electron.exe')
    console.log('Electron ' + v + ' verified')
    process.exit(0)
  } catch (e) {
    console.log(e.message)
  }
}
process.exit(1)
