// Runs on Node 24 with a sparse checkout. No npm install, archive, or signing key.
import { execFile } from 'node:child_process'
import { appendFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { parseArgs, promisify } from 'node:util'
import { pathToFileURL } from 'node:url'
import { channel, ensure, feed, repo, verifyProof } from '../src/materialProof.ts'
import { githubRequest, readJSON, withAssetRetry } from './material-health.mjs'
import {
  commit,
  fingerprint,
  pinSources,
  repositories,
  validatePlan,
  versionNumber,
} from './material-source.ts'
import { discoverCalendar } from './material-calendar.ts'

const release =
  'https://api.github.com/repos/washls/TideLedger/releases/tags/' + channel.slice(0, -1)
const week = 7 * 86400000

// The public REST quota can be exhausted on shared runners. Ask Git for the same
// exact ref without inheriting the job token, checkout credentials or Git config.
export async function gitRef(repository, branch, run = promisify(execFile)) {
  ensure(Object.values(repositories).includes(repository) && /^(main|\d+\.\d+)$/.test(branch))
  const ref = 'refs/heads/' + branch
  const { stdout } = await run(
    'git',
    [
      '-c',
      'http.followRedirects=false',
      'ls-remote',
      '--refs',
      'https://github.com/' + repository + '.git',
      ref,
    ],
    {
      cwd: tmpdir(),
      env: {
        PATH: process.env.PATH,
        SystemRoot: process.env.SystemRoot,
        GIT_CONFIG_NOSYSTEM: '1',
        GIT_CONFIG_GLOBAL: '/dev/null',
        GIT_TERMINAL_PROMPT: '0',
      },
      timeout: 15000,
      maxBuffer: 65536,
      windowsHide: true,
    },
  )
  if (stdout === '') return undefined // Successful query, no matching branch.
  const sha = stdout.slice(0, 40)
  ensure(commit.test(sha) && stdout.replace(/\r?\n$/, '') === sha + '\t' + ref, 'Git 分支响应异常')
  return sha
}

async function checkArchive(request, seal, signal) {
  // HEAD is enough to catch a removed/truncated ZIP without downloading the pack.
  let url = repo + 'download/' + channel + 'tide-' + seal.archive + '.zip'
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
    ensure([301, 302, 303, 307, 308].includes(res.status) && next, 'HTTP ' + res.status)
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

export async function probe(mode, request = fetch, key, discover = discoverCalendar, fallback) {
  ensure(['watch', 'bootstrap', 'published'].includes(mode))
  const now = Date.now()
  let seal, prior
  if (mode === 'bootstrap') {
    let existing
    try {
      existing = await readJSON(request, release)
    } catch (e) {
      if (e.message !== 'HTTP 404') throw e
    }
    if (existing !== undefined)
      ensure(
        existing?.prerelease && !existing.draft && existing.assets?.length === 0,
        '素材通道已有文件，不允许重新初始化',
      )
  }
  if (mode === 'published') {
    seal = await verifyProof(await readJSON(request, feed, true), key, false)
    ensure(seal.serial <= now + 300000, '签发时间异常')
    prior = validatePlan(seal.sourcePlan)
    ensure(fingerprint(prior) === seal.source, '发布来源记录不一致')
    await withAssetRetry('素材附件', (signal) => checkArchive(request, seal, signal))
    // Renew first, even if the public announcement or any upstream repo is unavailable.
    if (seal.expires - now <= week)
      return {
        plan: prior,
        hash: seal.source,
        serial: seal.serial,
        expires: seal.expires,
        reason: 'renew',
        run: true,
      }
  }
  let calendar, warning
  try {
    calendar = await discover(request, now, prior?.url)
    ensure(
      !prior || versionNumber(calendar.version) >= versionNumber(prior.version),
      '公告版本早于已发行版本',
    )
  } catch (e) {
    if (!prior) throw e
    calendar = prior
    warning = '公告暂不可用，仅维护已签发的国服版本'
  }
  let plan
  try {
    plan = await pinSources(calendar, request, fallback)
  } catch (e) {
    if (!prior || prior.version === calendar.version) throw e
    plan = await pinSources(prior, request, fallback)
    warning = '新版本配置尚未就绪，暂时维护上一版'
  }
  const hash = fingerprint(plan)
  const reason =
    mode !== 'published'
      ? mode
      : seal.source !== hash
        ? 'changed'
        : seal.pending
          ? 'retry'
          : 'unchanged'
  return {
    plan,
    hash,
    reason,
    warning,
    next: calendar.next?.opensAt,
    opened: calendar.opensAt,
    run: reason !== 'watch' && reason !== 'unchanged',
    serial: seal?.serial,
    expires: seal?.expires,
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { values } = parseArgs({ options: { mode: { type: 'string', default: 'published' } } })
  try {
    const result = await probe(values.mode, githubRequest, undefined, discoverCalendar, gitRef)
    const { plan, reason, warning, next, expires } = result
    const lines =
      [
        'CN ' + plan.version + ' · ' + plan.url,
        'Official publisher 429475503 · UTC+08:00 · opens ' + new Date(plan.opensAt).toISOString(),
        'Checked ' + new Date().toISOString() + ' · ' + reason,
        'Source SHA-256 ' + result.hash,
        ...(next ? ['Next opening ' + new Date(next).toISOString()] : []),
        ...(expires ? ['Signature expires ' + new Date(expires).toISOString()] : []),
        ...(warning ? [warning] : []),
      ].join('\n\n') + '\n'
    console.log(lines)
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, lines)
    if (process.env.GITHUB_OUTPUT)
      appendFileSync(
        process.env.GITHUB_OUTPUT,
        Object.entries({
          run: result.run,
          watch: reason === 'watch',
          reason,
          source: result.hash,
          plan: Buffer.from(JSON.stringify(plan)).toString('base64url'),
          serial: result.serial ?? 0,
          near: Boolean(
            (next && next - Date.now() <= 2 * 3600000) ||
              Date.now() - (result.opened ?? plan.opensAt) < 6 * 3600000,
          ),
        })
          .map(([k, v]) => k + '=' + v + '\n')
          .join(''),
      )
  } catch (error) {
    console.error('Material check failed:', error.message.replace(/https?:\S+/g, '[URL]'))
    process.exitCode = 1
  }
}
