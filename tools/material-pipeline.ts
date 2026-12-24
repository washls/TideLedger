import fs from 'node:fs'
import path from 'node:path'
import { createHash, createPrivateKey, sign } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { zipSync } from 'fflate'
import { parseCatalog, baseline, MaterialStore } from '../src/materials'
import {
  ensure,
  maxPack,
  MiB,
  openPack,
  verifyImage,
  memoryPack,
  decoder,
  digestPattern,
} from '../src/materialZip'
import {
  checkChanges,
  pin,
  unpackSigned,
  verifyProof,
  feed,
  repo,
  channel,
  ttl,
  type Proof,
  type Seal,
} from '../src/materialTrust'

import { origin, sourceURL, validateSource } from './material-source'

const work = '_work/material-review',
  staged = work + '/reviewed.zip',
  output = '_work/material-signed'
const hash = (b: Uint8Array) => createHash('sha256').update(b).digest('hex')
const read = (file: string) => {
  const s = fs.lstatSync(file)
  ensure(s.isFile() && s.size > 0 && s.size <= maxPack)
  return fs.readFileSync(file)
}
async function download(url: string, limit: number) {
  console.log('Checking public asset',new URL(url).pathname.split('/').at(-1))
  try {return await fetchFile(url,limit)} catch(e) {
    if(!(e instanceof TypeError || (e instanceof Error && e.name==='TimeoutError')))throw e
    await new Promise(r=>setTimeout(r,1000))
    return fetchFile(url,limit)
  }
}
async function fetchFile(url: string, limit: number) {
  for (let i = 0; i < 5; i++) {
    const u = new URL(url)
    ensure(
      u.protocol === 'https:' &&
        !u.username &&
        !u.password &&
        !u.port &&
        (url.startsWith(origin) ||
          url.startsWith(repo) ||
          ['release-assets.githubusercontent.com', 'objects.githubusercontent.com'].includes(
            u.hostname,
          )),
    )
    const r = await fetch(u, {
      redirect: 'manual',
      credentials: 'omit',
      signal: AbortSignal.timeout(limit>MiB?180000:20000),
      headers: { 'Accept-Encoding': 'identity' },
    })
    if ([301, 302, 303, 307, 308].includes(r.status)) {
      await r.body?.cancel()
      const location = r.headers.get('location')
      ensure(location)
      url = new URL(location, u).href
      continue
    }
    ensure(r.status === 200 && r.body && Number(r.headers.get('content-length') ?? 0) <= limit)
    const chunks: Uint8Array[] = []
    let size = 0
    const stream = r.body.getReader()
    try {
      for (;;) {
        const { done, value: block } = await stream.read()
        if (done) break
        size += block.length
        ensure(size <= limit)
        chunks.push(block)
      }
    } finally {
      await stream.cancel().catch(() => {})
    }
    return Buffer.concat(chunks)
  }
  throw Error('素材下载跳转过多')
}
function checkSource(hash: string) {
  ensure(typeof hash === 'string' && digestPattern.test(hash))
  if (process.env.GITHUB_ACTIONS === 'true')
    ensure(process.env.TIDE_EXPECTED_SOURCE === hash, '上游清单已变化，等待下次检查')
}
async function upstream() {
  const m = JSON.parse(decoder.decode(await download(sourceURL, 65536)))
  validateSource(m, maxPack, digestPattern)
  checkSource(m.archive_sha256)
  const bytes = await download(m.archive_url, m.archive_size)
  ensure(bytes.length === m.archive_size && hash(bytes) === m.archive_sha256)
  return { bytes, catalog: m.catalog_sha256 }
}
function scan(file: string) {
  const windows = process.platform === 'win32'
  const exe = windows
    ? path.join(process.env.ProgramFiles!, 'Windows Defender/MpCmdRun.exe')
    : '/usr/bin/clamscan'
  const args = windows
    ? ['-Scan', '-ScanType', '3', '-File', path.resolve(file), '-DisableRemediation']
    : [
        '--infected',
        '--max-filesize=70M',
        '--max-scansize=150M',
        '--fail-if-cvd-older-than=5',
        path.resolve(file),
      ]
  try {
    execFileSync(exe, args, { windowsHide: true, timeout: 180000, stdio: 'pipe' })
  } catch {
    throw Error('素材扫描失败或引擎不可用，停止审核')
  }
  return windows ? 'Microsoft Defender' : 'ClamAV'
}
async function previous() {
  let raw: Buffer | undefined
  if (process.argv.includes('--published')) {
    const proof = JSON.parse(decoder.decode(await download(feed, 65536)))
    const seal = await verifyProof(proof, pin, false)
    raw = await download(repo + 'download/' + channel + 'tide-' + seal.archive + '.zip', maxPack)
    const signed = await unpackSigned(memoryPack(raw), pin, false)
    // A renewal can publish the identical archive with a newer signed footer
    // before its detached receipt is switched. Both signatures must be valid.
    ensure(
      signed.seal.archive === seal.archive &&
        signed.seal.catalog === seal.catalog &&
        signed.seal.size === seal.size &&
        signed.seal.serial >= seal.serial,
    )
  } else if (fs.existsSync(output + '/tide-manifest.json')) {
    const seal = await verifyProof(
      JSON.parse(decoder.decode(read(output + '/tide-manifest.json'))),
      pin,
      false,
    )
    raw = read(output + '/tide-' + seal.archive + '.zip')
  }
  if (!raw) return { catalog: baseline.catalog, seal: undefined }
  const old = await unpackSigned(memoryPack(raw), pin, false)
  const pack = await openPack(old.source)
  const cat = await pack.get('catalog.json')
  ensure(hash(cat) === old.seal.catalog)
  return { catalog: parseCatalog(decoder.decode(cat)).catalog, seal: old.seal }
}
async function inspect(bytes: Buffer, normalize: boolean, expected?: string) {
  const pack = await openPack(memoryPack(bytes))
  const cat = await pack.get('catalog.json')
  if (expected) ensure(hash(cat) === expected)
  const meta = parseCatalog(decoder.decode(cat))
  const old = await previous()
  checkChanges(baseline.catalog, meta.catalog, false)
  checkChanges(old.catalog, meta.catalog)
  for (const item of Object.values(old.catalog)) {
    const fresh = meta.catalog[item.id]
    ensure(
      (!item.icon || fresh.icon) && (!item.portrait || fresh.portrait),
      '素材图片减少，需人工复核',
    )
  }
  ensure(pack.entries.size === meta.paths.length + 1)
  const input = createHash('sha256'),
    result = createHash('sha256')
  const images: Record<string, Uint8Array> = {},
    hashes: Record<string, string> = {}
  const cleanImage = normalize ? (await import('./clean-material')).cleanImage : undefined
  let recoded = 0,
    total = 0
  for (const file of meta.paths) {
    const b = await pack.get(file)
    verifyImage(b)
    input.update(file + '\0').update(b)
    const trusted = baseline.images[file]?.hash === hash(b)
    let next = b
    if (cleanImage) {
      if (trusted) {
        // No bytes from the network are substituted for a pinned image.
        next = fs.readFileSync('assets/' + file)
        ensure(hash(next) === hash(b))
      } else {
        next = await cleanImage(b)
        recoded++
      }
    } else {
      ensure(meta.hashes?.[file] === hash(b))
    }
    ensure((total += next.byteLength + file.length + 1) <= maxPack)
    images[file] = next
    hashes[file] = hash(next)
    result.update(file + '\0').update(next)
  }
  ensure(input.digest('hex') === meta.assets, '素材组合摘要不符')
  const resources = Object.values(meta.catalog).map((x) => ({
    resource_id: x.id,
    resource_type: x.kind === '角色' ? 'role' : 'weapon',
    name: x.name,
    quality_level: x.star,
    ...(x.sig ? { signature_weapon_id: x.sig } : {}),
  }))
  const mapping = (dir: string) =>
    Object.fromEntries(
      meta.paths
        .filter((p) => p.startsWith(dir + '/'))
        .map((p) => {
          const name = p.split('/')[1]
          return [name.slice(0, -5), name]
        }),
    )
  const content = Buffer.from(
    JSON.stringify({
      version: meta.version,
      resources,
      icons: mapping('icons'),
      portraits: mapping('portraits'),
      assets_sha256: result.digest('hex'),
      file_sha256: hashes,
    }),
  )
  ensure(content.length <= MiB)
  // Normalise ZIP headers and never copy an upstream path or compressed stream.
  const clean = Buffer.from(
    zipSync({ 'catalog.json': content, ...images }, { level: 0, mtime: new Date(2020, 0, 1) }),
  )
  ensure(clean.length + 16384 <= maxPack)
  if (!normalize) ensure(hash(clean) === hash(bytes), '素材审核产物不符合规范')
  return {
    clean,
    catalog: hash(content),
    old: old.seal,
    report: {
      version: meta.version,
      items: resources.length,
      images: meta.paths.length,
      recoded,
      source: hash(bytes),
      archive: hash(clean),
    },
  }
}
async function audit() {
  fs.mkdirSync(work, { recursive: true })
  const { bytes, catalog } = process.argv.includes('--live')
    ? await upstream()
    : {
        bytes: read('archive/reference/resources/resource-pack.zip'),
        catalog: baseline.hash,
      }
  if (!process.argv.includes('--live'))
    ensure(hash(bytes) === '5a5b5150ce7e132c23909967066a79836db101980d3f70f553ebd4bfd38245e1')
  const dir = fs.mkdtempSync(work + '/scan-')
  const raw = dir + '/input.zip'
  fs.writeFileSync(raw, bytes, { flag: 'wx' })
  const engine = scan(raw)
  const { clean, report } = await inspect(bytes, true, catalog)
  fs.writeFileSync(dir + '/clean.zip', clean, { flag: 'wx' })
  scan(dir + '/clean.zip')
  fs.writeFileSync(staged, clean)
  const summary = JSON.stringify({ ...report, engine, scans: 2 }, null, 2)
  fs.writeFileSync(work + '/review.json', summary + '\n')
  console.log(summary)
}
async function seal() {
  const input = read(staged)
  const reportFile = JSON.parse(decoder.decode(read(work + '/review.json')))
  ensure(
    reportFile.archive === hash(input) &&
      reportFile.scans === 2 &&
      ['Microsoft Defender', 'ClamAV'].includes(reportFile.engine),
    '素材审核报告缺失或产物已更改',
  )
  checkSource(reportFile.source)
  const { catalog, clean, old, report } = await inspect(input, false)
  const serial = Date.now()
  ensure(!old || serial > old.serial)
  const descriptor: Seal = {
    scope: 'TideLedger/materials/v1',
    serial,
    expires: serial + ttl,
    source: reportFile.source,
    catalog,
    archive: report.archive,
    size: clean.length,
  }
  const payload = JSON.stringify(descriptor)
  let signature: string
  if (process.env.GITHUB_ACTIONS === 'true') {
    const key = createPrivateKey({
      key: Buffer.from(process.env.TIDE_MATERIAL_PKCS8 || '', 'base64'),
      format: 'der',
      type: 'pkcs8',
    })
    signature = sign('sha256', Buffer.from(payload), { key, dsaEncoding: 'ieee-p1363' }).toString(
      'base64',
    )
  } else {
    signature = execFileSync(
      'pwsh.exe',
      ['-NoProfile', '-NonInteractive', '-File', 'tools/material-key.ps1', 'sign'],
      { windowsHide: true, input: payload, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] },
    )
  }
  const proof: Proof = { payload, signature }
  await verifyProof(proof)
  const body = Buffer.from(JSON.stringify(proof))
  const suffix = Buffer.from(body.length.toString(16).padStart(8, '0') + 'TIDE1')
  clean.writeUInt16LE(body.length + suffix.length, clean.length - 2)
  const pack = Buffer.concat([clean, body, suffix])
  await unpackSigned(memoryPack(pack))
  fs.mkdirSync(output, { recursive: true })
  fs.writeFileSync(output + '/tide-' + descriptor.archive + '.zip', pack)
  fs.writeFileSync(output + '/tide-manifest.json', body)
  console.log(
    'Verified signed bundle',
    descriptor.archive,
    'expires',
    new Date(descriptor.expires).toISOString(),
  )
}
async function verify() {
  const seal = process.argv[3]
    ? undefined
    : await verifyProof(JSON.parse(decoder.decode(read(output + '/tide-manifest.json'))))
  const bytes = read(process.argv[3] || output + '/tide-' + seal!.archive + '.zip')
  const files = new Map<string, string>()
  const app = new MaterialStore(async (op, key, value = '') => {
    if (op === 'builtin') return fs.readFileSync('assets/' + key).toString('base64')
    if (op === 'read') return files.get(key) ?? ''
    if (op === 'write') files.set(key, value)
    ensure(op !== 'get')
    return ''
  })
  await app.offline(memoryPack(bytes))
  ensure(app.active.proof && (!seal || app.active.hash === seal.catalog))
  if (seal) {
    const receipt = read(output + '/tide-manifest.json')
    const cache = new Map<string, string>()
    const requests: string[] = []
    const simulation = new MaterialStore(async (op, key, arg = '') => {
      if (op === 'builtin')
        return key === 'icons/1102.webp' ? '' : fs.readFileSync('assets/' + key).toString('base64')
      if (op === 'get') {
        requests.push(key)
        if (key === 'manifest') return receipt.toString('base64')
        ensure(key === channel + 'tide-' + seal.archive + '.zip')
        const [a, b] = arg.split('-').map(Number)
        return bytes.subarray(a, b + 1).toString('base64')
      }
      if (op === 'write') cache.set(key, arg)
      return op === 'read' ? (cache.get(key) ?? '') : ''
    })
    await simulation.check()
    ensure(simulation.active.urls.has('icons/1102.webp'))
    const before = requests.length
    ensure(
      !(await simulation.check()) &&
        requests.length === before + 1 &&
        requests.at(-1) === 'manifest',
    )
    console.log(
      'Local range simulation:',
      before - 1,
      'ranges,',
      simulation.active.urls.size,
      'download(s), no repeat',
    )
  }
  console.log(
    'Client verified',
    app.active.hash,
    Object.keys(app.active.images).length,
    'images, signed ZIP SHA-256',
    hash(bytes),
  )
}
const step = process.argv[2]
;(step === 'audit' ? audit() : step === 'sign' ? seal() : verify()).catch((err) => {
  console.error(
    'Review stopped:',
    String(err.message)
      .split('\n')[0]
      .replace(/https:\S+/g, '[URL]'),
  )
  process.exitCode = 1
})
