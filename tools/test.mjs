import { build } from 'esbuild'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
fs.mkdirSync('_work', { recursive: true })
await build({
  entryPoints: ['tests/core.ts'],
  bundle: true,
  platform: 'node',
  external: ['sharp'],
  target: 'node22',
  outfile: '_work/test.cjs',
})
const r = spawnSync(process.execPath, ['--test', '--test-reporter=spec', '_work/test.cjs'], {
  encoding: 'utf8',
  windowsHide: true,
})
const out = r.stdout + r.stderr
console.log(out)
fs.mkdirSync('docs/reports', { recursive: true })
fs.writeFileSync('docs/reports/core.txt', out)
process.exitCode = r.status ?? 1
