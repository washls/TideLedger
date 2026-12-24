import fs from 'node:fs'
import path from 'node:path'
import { createPrivateKey, sign } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { bundle, inspect, checkCandidate } from './material-package'
import { baseline, MaterialStore } from '../src/materials'
import {
  ensure,
  maxPack,
  MiB,
  verifyImage,
  memoryPack,
  decoder,
  digestPattern,
} from '../src/materialZip'
import {
  scope,
  footer,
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

import { fingerprint, pinSources, validatePlan, versionNumber } from './material-source'
import { discoverCalendar } from './material-calendar'
import { hash, snapshot, type Images } from './material-snapshot'
import { collect } from './material-collection'

const work = '_work/material-review-v2',
  staged = work + '/reviewed.zip',
  output = '_work/material-signed-v2'
const read = (file: string) => {
  const s = fs.lstatSync(file)
  ensure(s.isFile() && s.size > 0 && s.size <= maxPack)
  return fs.readFileSync(file)
}
async function download(url: string, limit: number) {
  console.log('Checking public asset', new URL(url).pathname.split('/').at(-1))
  try {
    return await fetchFile(url, limit)
  } catch (e) {
    if (!(e instanceof TypeError || (e instanceof Error && e.name === 'TimeoutError'))) throw e
    await new Promise((r) => setTimeout(r, 1000))
    return fetchFile(url, limit)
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
        (url.startsWith(repo) ||
          ['release-assets.githubusercontent.com', 'objects.githubusercontent.com'].includes(
            u.hostname,
          )),
    )
    const r = await fetch(u, {
      redirect: 'manual',
      credentials: 'omit',
      signal: AbortSignal.timeout(limit > MiB ? 180000 : 20000),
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
function scan(file: string) {
  const windows = process.platform === 'win32'
  const exe = windows
    ? path.join(process.env.ProgramFiles!, 'Windows Defender/MpCmdRun.exe')
    : '/usr/bin/clamscan'
  const args = windows
    ? ['-Scan', '-ScanType', '3', '-File', path.resolve(file), '-DisableRemediation']
    : [
        '--infected',
        '--max-filesize=85M',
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
function scanBatch(buffers: Uint8Array[]) {
  const dir = fs.mkdtempSync(work + '/scan-')
  const files = buffers.map((_, i) => path.join(dir, i + '.dat'))
  try {
    buffers.forEach((bytes, i) => fs.writeFileSync(files[i], bytes, { flag: 'wx' }))
    return scan(dir)
  } finally {
    for (const file of files) if (fs.existsSync(file)) fs.unlinkSync(file)
    fs.rmdirSync(dir)
  }
}
async function decode() {
  const format = process.argv[3]
  ensure(format === 'webp' || format === 'png')
  const { cleanImage } = await import('./clean-material')
  process.stdout.write(await cleanImage(fs.readFileSync(0), format))
}
async function isolated(raw: Uint8Array, format: 'webp' | 'png') {
  const b = execFileSync(process.execPath, [process.argv[1], 'decode', format], {
    windowsHide: true,
    input: raw,
    timeout: 30000,
    maxBuffer: 2 * MiB,
    stdio: ['pipe', 'pipe', 'pipe'],
    env: { SystemRoot: process.env.SystemRoot, PATH: process.env.PATH },
  })
  verifyImage(b)
  return b
}
async function previous() {
  let seal: Seal | undefined
  let clean: Buffer
  if (
    process.argv.includes('--published') ||
    (!process.argv.includes('--bootstrap') && fs.existsSync(output + '/tide-manifest.json'))
  ) {
    const live = process.argv.includes('--published')
    const receipt = live ? await download(feed, 65536) : read(output + '/tide-manifest.json')
    seal = await verifyProof(JSON.parse(decoder.decode(receipt)), pin, false)
    ensure(
      seal.serial <= Date.now() + 300000 &&
        seal.sourcePlan &&
        fingerprint(seal.sourcePlan) === seal.source,
    )
    const name = 'tide-' + seal.archive + '.zip'
    const raw = live
      ? await download(repo + 'download/' + channel + name, maxPack)
      : read(output + '/' + name)
    const signed = await unpackSigned(memoryPack(raw), pin, false)
    ensure(
      signed.seal.archive === seal.archive &&
        signed.seal.catalog === seal.catalog &&
        signed.seal.size === seal.size &&
        signed.seal.serial >= seal.serial &&
        signed.seal.serial <= Date.now() + 300000,
    )
    clean = Buffer.from(await signed.source.read(0, seal.size))
  } else {
    const images: Images = {}
    for (const [file, meta] of Object.entries(baseline.images)) {
      ensure(/^(icons|portraits)\/[1-9]\d{0,14}\.webp$/.test(file))
      const b = read('assets/' + file)
      ensure(b.length === meta.size && hash(b) === meta.hash)
      images[file] = b
    }
    clean = bundle(baseline.version, { catalog: baseline.catalog, images }).clean
  }
  if (process.env.GITHUB_ACTIONS === 'true')
    ensure(String(seal?.serial ?? 0) === process.env.TIDE_EXPECTED_SERIAL, '上一版本已发生变化')
  const result = await inspect(clean, seal?.catalog ?? baseline.hash)
  if (seal) ensure(result.evidence && fingerprint(result.evidence.plan) === seal.source)
  return { ...result, clean, seal }
}
async function audit() {
  fs.mkdirSync(work, { recursive: true })
  // A failed rerun must never leave a previously reviewed bundle eligible for signing.
  fs.writeFileSync(work + '/review.json', '{}\n')
  const old = await previous()
  const renew = process.argv.includes('--renew'),
    live = process.argv.includes('--live')
  let clean = old.clean,
    plan = old.seal?.sourcePlan,
    recoded = 0,
    pending: string[] = []
  let scans = 0
  const scanned = (files: Uint8Array[]) => {
    const engine = scanBatch(files)
    scans++
    return engine
  }
  const engine = scanned([old.clean])
  if (renew) {
    ensure(old.seal && old.seal.expires - Date.now() <= 7 * 86400000 && plan, '不符合续签条件')
    checkSource(fingerprint(plan))
  } else if (live) {
    const encoded = process.env.GITHUB_ACTIONS === 'true' ? process.env.TIDE_PLAN : undefined
    if (process.env.GITHUB_ACTIONS === 'true') ensure(encoded)
    const source = encoded
      ? JSON.parse(decoder.decode(Buffer.from(encoded, 'base64url')))
      : await pinSources(await discoverCalendar(fetch, Date.now(), old.seal?.sourcePlan?.url))
    plan = validatePlan(source)
    checkSource(fingerprint(plan))
    ensure(versionNumber(plan.version) >= versionNumber(old.version))
    const fresh = await collect(old, plan, old.digest, scanned, isolated)
    pending = fresh.pending
    recoded = fresh.recoded
    const content = snapshot(plan.version, fresh.catalog, fresh.images)
    const oldContent = snapshot(old.version, old.catalog, old.images)
    // Commit movements, timestamps and transient errors alone never invalidate the client cache.
    if (!old.seal || content.catalog !== oldContent.catalog)
      clean = bundle(plan.version, fresh).clean
  }
  scanned([clean])
  const candidate = await inspect(clean)
  checkCandidate(old, candidate)
  const changed = Boolean(renew || (live && (!old.seal || candidate.digest !== old.digest)))
  const report = {
    version: candidate.version,
    items: Object.keys(candidate.catalog).length,
    images: Object.keys(candidate.images).length,
    recoded,
    pending,
    remaining: renew ? (old.seal?.pending ?? 0) : pending.length,
    source: plan ? fingerprint(plan) : old.digest,
    previous: old.digest,
    serial: old.seal?.serial ?? 0,
    archive: hash(clean),
    catalog: candidate.digest,
    engine,
    scans,
    changed,
    renew,
    checkedAt: new Date().toISOString(),
    plan,
  }
  fs.writeFileSync(staged, clean)
  const summary = JSON.stringify(report, null, 2)
  fs.writeFileSync(work + '/review.json', summary + '\n')
  console.log(summary)
  if (process.env.GITHUB_OUTPUT)
    fs.appendFileSync(
      process.env.GITHUB_OUTPUT,
      'changed=' + changed + '\npending=' + report.remaining + '\n',
    )
}
async function seal() {
  const input = read(staged)
  const review = JSON.parse(decoder.decode(read(work + '/review.json')))
  ensure(
    review.archive === hash(input) &&
      Number.isSafeInteger(review.scans) &&
      (review.renew ? review.scans === 2 : review.scans >= 3) &&
      review.changed === true &&
      ['Microsoft Defender', 'ClamAV'].includes(review.engine),
    '素材审核报告缺失或产物已更改',
  )
  const plan = validatePlan(review.plan)
  checkSource(fingerprint(plan))
  const old = await previous()
  const after = await inspect(input, review.catalog)
  checkCandidate(old, after)
  ensure(
    review.previous === old.digest &&
      review.serial === (old.seal?.serial ?? 0) &&
      review.source === fingerprint(plan) &&
      after.evidence &&
      fingerprint(after.evidence.plan) === review.source &&
      after.version === review.version &&
      Object.keys(after.catalog).length === review.items &&
      Object.keys(after.images).length === review.images &&
      Number.isSafeInteger(review.remaining) &&
      review.remaining >= 0,
  )
  if (review.renew) {
    ensure(
      old.seal &&
        old.seal.expires - Date.now() <= 7 * 86400000 &&
        old.seal.archive === review.archive &&
        (old.seal.pending ?? 0) === review.remaining,
    )
  } else
    ensure(review.pending.length === review.remaining && (!old.seal || old.digest !== after.digest))
  const clean = Buffer.from(input)
  const serial = Date.now()
  ensure(!old.seal || serial > old.seal.serial)
  const descriptor: Seal = {
    scope,
    serial,
    expires: serial + ttl,
    source: review.source,
    sourcePlan: plan,
    pending: review.remaining,
    catalog: after.digest,
    archive: hash(clean),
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
  const suffix = Buffer.from(body.length.toString(16).padStart(8, '0') + footer)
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
;(step === 'decode'
  ? decode()
  : step === 'audit'
    ? audit()
    : step === 'sign'
      ? seal()
      : verify()
).catch((err) => {
  console.error(
    'Review stopped:',
    String(err.message)
      .split('\n')[0]
      .replace(/https:\S+/g, '[URL]'),
  )
  process.exitCode = 1
})
