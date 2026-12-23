import { build } from 'esbuild'
import { spawnSync } from 'node:child_process'
import electron from 'electron'
await build({
  entryPoints: ['tests/material-live.ts'],
  platform: 'node',
  target: 'node22',
  bundle: true,
  external: ['electron'],
  outfile: '_work/material-live.cjs',
})
const result = spawnSync(electron, ['_work/material-live.cjs'], {
  windowsHide: true,
  stdio: 'inherit',
})
if (result.error) throw result.error
process.exitCode = result.status ?? 1
