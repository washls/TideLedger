// Read-only probe for an independent scheduler or a manual check. No token required.
import { setTimeout as delay } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { feed, verifyProof } from '../src/materialProof.ts'
import { fingerprint } from './material-source.ts'

const workflow = 'https://api.github.com/repos/washls/TideLedger/actions/workflows/materials.yml'
const hour = 3600000

// Avoid shared runner IP limits. Only the same-repo REST calls receive the job token.
// All release redirects and CDN requests stay anonymous.
export function githubRequest(url, options) {
  if (
    process.env.GITHUB_ACTIONS === 'true' &&
    process.env.GH_TOKEN &&
    url.startsWith('https://api.github.com/repos/washls/TideLedger/')
  ) {
    return fetch(url, {
      ...options,
      redirect: 'error',
      headers: { ...options.headers, Authorization: 'Bearer ' + process.env.GH_TOKEN },
    })
  }
  return fetch(url, options)
}

// Always restart at the public release URL. A CDN redirect may already have expired.
export async function withAssetRetry(label, read) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await read(AbortSignal.timeout(20000))
    } catch (error) {
      const timeout = error.name === 'TimeoutError'
      const network =
        error instanceof TypeError && /^(fetch failed|terminated)$/.test(error.message)
      const transient = timeout || network || /^HTTP (403|429|5\d\d)$/.test(error.message)
      const reason = timeout ? '请求超时' : network ? '网络连接中断' : error.message
      const message = label + ' · ' + reason.replace(/https?:\S+/gi, '[URL]')
      if (!transient || attempt) throw Error(message)
      console.warn(message + '，1 秒后重试')
      await delay(1000)
    }
  }
}

export async function readJSON(request, url, manifest = false) {
  const read = (signal) => readJSONOnce(request, url, manifest, signal)
  return manifest ? withAssetRetry('素材清单', read) : read(AbortSignal.timeout(20000))
}

async function readJSONOnce(request, url, manifest, signal) {
  const limit = manifest ? 65536 : 1024 * 1024
  for (let step = 0; step < 5; step++) {
    const response = await request(url, {
      signal,
      redirect: 'manual',
      credentials: 'omit',
      headers: { 'User-Agent': 'TideLedger-Material-Health', 'Cache-Control': 'no-cache' },
    })
    if (response.status !== 200) {
      await response.body?.cancel()
      const location = response.headers.get('location')
      if (!manifest || !location || ![301, 302, 303, 307, 308].includes(response.status))
        throw Error('HTTP ' + response.status)
      const next = new URL(location, url)
      if (
        next.protocol !== 'https:' ||
        next.username ||
        next.password ||
        next.port ||
        !['release-assets.githubusercontent.com', 'objects.githubusercontent.com'].includes(
          next.hostname,
        )
      )
        throw Error('不允许的清单重定向')
      url = next.href
      continue
    }
    const chunks = []
    let size = 0
    for await (const chunk of response.body) {
      size += chunk.length
      if (size > limit) throw Error('响应过大')
      chunks.push(chunk)
    }
    try {
      return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)))
    } catch {
      throw Error('响应不是有效的 JSON')
    }
  }
  throw Error('重定向过多')
}

// The CLI always uses the pinned key. Tests supply a temporary in-memory public key.
export async function checkMaterialHealth(request = fetch, { key, checkOnly = false } = {}) {
  const read = (url) => readJSON(request, url)
  const checks = {
    workflow: async () => {
      const { state } = await read(workflow)
      if (state !== 'active')
        throw Error('素材工作流未启用' + (/^disabled_\w+$/.test(state) ? ' · ' + state : ''))
      return '已启用'
    },
    runs: async () => {
      const { workflow_runs } = await read(workflow + '/runs?branch=main&status=success&per_page=1')
      const run = workflow_runs?.[0]
      const time = Date.parse(run?.updated_at)
      const age = Date.now() - time
      if (
        run?.head_branch !== 'main' ||
        run.status !== 'completed' ||
        run.conclusion !== 'success' ||
        !Number.isFinite(age) ||
        age < -300000 ||
        age > 26 * hour
      )
        throw Error('main 分支过去 26 小时内没有成功的素材工作流')
      return '最近成功 · ' + new Date(time).toISOString()
    },
  }
  if (!checkOnly) {
    checks.manifest = async () => {
      const { expires, sourcePlan, source, pending } = await verifyProof(
        await readJSON(request, feed, true),
        key,
      )
      if (!sourcePlan || fingerprint(sourcePlan) !== source)
        throw Error('素材来源记录与签名摘要不一致')
      if (pending !== undefined && (!Number.isSafeInteger(pending) || pending < 0))
        throw Error('待补全项目数量无效')
      const expiry = new Date(expires).toISOString()
      if (expires - Date.now() <= 7 * 24 * hour)
        throw Error('签名将在 7 天内到期，请检查续签 · ' + expiry)
      return (
        '国服 ' +
        sourcePlan.version +
        ' · 签名有效，到期时间 · ' +
        expiry +
        (pending ? ' · 待补全 ' + pending + ' 项' : '')
      )
    }
  }
  return Promise.all(
    Object.entries(checks).map(async ([name, check]) => {
      try {
        return { name, ok: true, message: await check() }
      } catch (error) {
        return { name, ok: false, message: error.message }
      }
    }),
  )
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { values } = parseArgs({ options: { 'check-only': { type: 'boolean' } } })
  const results = await checkMaterialHealth(githubRequest, { checkOnly: values['check-only'] })
  for (const { name, ok, message } of results) console.log(ok ? '[OK]' : '[FAIL]', name, message)
  if (results.some((result) => !result.ok)) process.exitCode = 1
}
