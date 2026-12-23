import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
const root = fileURLToPath(new URL('../', import.meta.url))
process.chdir(root)
const out = '_work/android'
const web = out + '/assets/site'
fs.mkdirSync(web, { recursive: true })
fs.mkdirSync(out + '/res/drawable-nodpi', { recursive: true })
process.chdir(out)
await import('../tools/icon.mjs')
process.chdir(root)
fs.copyFileSync(out + '/app/icon.png', web + '/icon.png')
fs.copyFileSync(out + '/app/icon.png', out + '/res/drawable-nodpi/tide.png')
fs.cpSync('assets', web + '/assets', { recursive: true })
fs.copyFileSync('android/web/index.html', web + '/index.html')
const options = {
  bundle: true,
  minify: true,
  legalComments: 'eof',
  target: 'chrome96',
  platform: 'browser',
  logLevel: 'info',
}
await build({ ...options, entryPoints: ['android/web/main.tsx'], outfile: web + '/ui.js' })
await build({
  ...options,
  entryPoints: ['android/web/official.ts'],
  outfile: out + '/assets/official.js',
  format: 'iife',
  globalName: 'TideTools',
})
const licenses = out + '/assets/licenses/'
fs.mkdirSync(licenses, { recursive: true })
for (const name of [
  'fflate/LICENSE',
  'react/LICENSE',
  'react-dom/LICENSE',
  'lucide-react/LICENSE',
  'echarts/LICENSE',
  'echarts/NOTICE',
  'echarts/licenses/LICENSE-d3',
  'zrender/LICENSE',
  'scheduler/LICENSE',
  'tslib/LICENSE.txt',
]) {
  fs.copyFileSync('node_modules/' + name, licenses + name.replaceAll('/', '-') + '.txt')
}
fs.copyFileSync('LICENSE', licenses + 'TideLedger.txt')
fs.copyFileSync('docs/第三方说明.md', licenses + 'NOTICES.md')
