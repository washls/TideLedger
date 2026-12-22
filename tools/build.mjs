import fs from 'node:fs'
import { build } from 'esbuild'
import './icon.mjs'
import { execFileSync } from 'node:child_process'
fs.mkdirSync('_work', { recursive: true })
execFileSync('pwsh.exe', ['-NoProfile', '-NonInteractive', '-File', 'tools/pageBuild.ps1'], {
  stdio: 'inherit',
  windowsHide: true,
})
const p = JSON.parse(fs.readFileSync('package.json'))
fs.mkdirSync('app', { recursive: true })
fs.writeFileSync(
  'app/package.json',
  JSON.stringify({ name: p.name, version: p.version, productName: p.productName, main: 'main.cjs' }),
)
fs.copyFileSync('src/index.html', 'app/index.html')
fs.cpSync('assets', 'app/assets', { recursive: true })
const node = {
  bundle: true,
  target: 'node22',
  platform: 'node',
  external: ['electron'],
  logLevel: 'info',
}
await Promise.all(
  ['main', 'preload'].map((k) =>
    build({ ...node, entryPoints: ['src/' + k + '.ts'], outfile: 'app/' + k + '.cjs' }),
  ),
)
await build({
  entryPoints: ['src/ui.tsx'],
  outfile: 'app/ui.js',
  bundle: true,
  minify: true,
  target: 'chrome135',
  platform: 'browser',
  legalComments: 'external',
  logLevel: 'info',
  define: { 'process.env.NODE_ENV': '"production"' },
})
