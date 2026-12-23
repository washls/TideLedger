import { build } from 'esbuild'
import { spawnSync } from 'node:child_process'
const [cmd, ...args] = process.argv.slice(2)
if (!['local', 'audit', 'sign', 'verify'].includes(cmd))
  throw Error('npm run materials -- local | audit | sign | verify <ZIP>')
const bundle = '_work/material-pipeline.cjs'
await build({
  entryPoints: ['tools/material-pipeline.ts'],
  bundle: true,
  platform: 'node',
  target: 'node24',
  external: ['sharp'],
  outfile: bundle,
})
for (const step of cmd === 'local' ? ['audit', 'sign', 'verify'] : [cmd]) {
  const env = { ...process.env }
  if (step !== 'sign') delete env.TIDE_MATERIAL_PKCS8
  const result = spawnSync(
    process.execPath,
    [bundle, step, ...(cmd === 'local' && step === 'verify' ? [] : args)],
    { env, windowsHide: true, stdio: 'inherit' },
  )
  if (result.status !== 0) process.exit(result.status ?? 1)
}
