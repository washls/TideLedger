// Runs on Node 24 with a sparse checkout. No npm install, archive, or signing key.
import { appendFileSync } from 'node:fs'
import { parseArgs } from 'node:util'
import { pathToFileURL } from 'node:url'
import {
  channel,
  digestPattern,
  ensure,
  feed,
  maxPack,
  repo,
  verifyProof,
} from '../src/materialProof.ts'
import { githubRequest, readJSON } from './material-health.mjs'
import { sourceURL, validateSource } from './material-source.ts'

const release =
  'https://api.github.com/repos/washls/TideLedger/releases/tags/' + channel.slice(0, -1)
const week = 7 * 86400000

async function checkArchive(request, seal) {
  // HEAD is enough to catch a removed/truncated ZIP without downloading the pack.
  let url = repo + 'download/' + channel + 'tide-' + seal.archive + '.zip'
  const signal = AbortSignal.timeout(20000)
  for (let i = 0; i < 5; i++) {
    const res = await request(url, {
      method: 'HEAD',
      credentials: 'omit',
      redirect: 'manual',
      signal,
      headers: { 'Accept-Encoding': 'identity', 'Cache-Control': 'no-cache' },
    })
    if (res.status === 200) {
      const size = Number(res.headers.get('content-length'))
      ensure(size > seal.size && size <= seal.size + 16400, '素材附件长度异常')
      return
    }
    const next = res.headers.get('location')
    ensure(
      [301, 302, 303, 307, 308].includes(res.status) && next,
      '素材附件不可用，HTTP ' + res.status,
    )
    const target = new URL(next, url)
    ensure(
      target.protocol === 'https:' &&
        !target.port &&
        !target.username &&
        !target.password &&
        ['release-assets.githubusercontent.com', 'objects.githubusercontent.com'].includes(
          target.hostname,
        ),
      '素材附件跳转异常',
    )
    url = target.href
  }
  throw Error('素材附件跳转过多')
}

export async function probe(mode, request = fetch, key) {
  ensure(['watch', 'bootstrap', 'published'].includes(mode))
  const upstream = await readJSON(request, sourceURL, true)
  const source = validateSource(upstream, maxPack, digestPattern)
  if (mode === 'watch') return { ...source, reason: 'watch', run: false }
  if (mode === 'bootstrap') {
    // A transient failure or a missing manifest must never reset an established channel.
    let existing
    try {
      existing = await readJSON(request, release)
    } catch (e) {
      if (e.message !== 'HTTP 404') throw e
      return { ...source, reason: 'bootstrap', run: true }
    }
    ensure(
      existing.prerelease && !existing.draft && existing.assets?.length === 0,
      '素材通道已有文件，不允许重新初始化',
    )
    return { ...source, reason: 'bootstrap', run: true }
  }
  // An expired *authentic* receipt can be renewed. Never trust an invalid one.
  const seal = await verifyProof(await readJSON(request, feed, true), key, false)
  ensure(seal.serial <= Date.now() + 300000, '签发时间异常')
  const reason =
    seal.source !== source.hash
      ? 'changed'
      : seal.expires - Date.now() <= week
        ? 'renew'
        : 'unchanged'
  if (reason === 'unchanged') await checkArchive(request, seal)
  return {
    ...source,
    reason,
    run: reason !== 'unchanged',
    expires: seal.expires,
    serial: seal.serial,
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { values } = parseArgs({ options: { mode: { type: 'string', default: 'published' } } })
  try {
    const plan = await probe(values.mode, githubRequest)
    const result =
      [
        'Upstream: ' + plan.tag,
        'SHA-256: ' + plan.hash,
        'Decision: ' + plan.reason,
        ...(plan.expires
          ? ['Current signature expires: ' + new Date(plan.expires).toISOString()]
          : []),
      ].join('\n\n') + '\n'
    console.log(result)
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, result)
    if (process.env.GITHUB_OUTPUT)
      appendFileSync(
        process.env.GITHUB_OUTPUT,
        'run=' +
          plan.run +
          '\nwatch=' +
          (plan.reason === 'watch') +
          '\nsource=' +
          plan.hash +
          '\nupstream_tag=' +
          plan.tag +
          '\nserial=' +
          (plan.serial ?? 0) +
          '\n',
      )
  } catch (error) {
    console.error('Material check failed:', error.message.replace(/https?:\S+/g, '[URL]'))
    process.exitCode = 1
  }
}
