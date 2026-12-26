// No application dependencies: the check job uses Node 24's TypeScript loader.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'

export const repositories = {
  data: 'Arikatsu/WutheringWaves_Data',
  webp: 'alt3ri/WW_Asset_Webp',
  png: 'TomyJan/WutheringWaves-UIResources',
} as const
export type Plan = {
  version: string
  opensAt: number
  url: string
  data: string
  webp?: string
  png?: string
  rules: number
}
export const rules = 1
export const commit = /^[a-f0-9]{40}$/
export const artPath =
  /^UIResources\/Common\/Image\/(IconRoleHead256|IconRolePile|IconWeapon)\/[a-zA-Z0-9_-]{1,180}$/
export function versionNumber(s: string) {
  assert(/^(0|[1-9]\d{0,2})\.(0|[1-9]\d{0,2})$/.test(s), '游戏版本无效')
  const [major, minor] = s.split('.').map(Number)
  return major * 1000 + minor
}
export function validatePlan(p: Plan, now = Date.now()): Plan {
  assert(
    p &&
      versionNumber(p.version) >= 4000 &&
      Number.isSafeInteger(p.opensAt) &&
      p.opensAt > 0 &&
      p.opensAt <= now,
    '预下载未开放',
  )
  assert(
    typeof p.url === 'string' && /^https:\/\/www\.taptap\.cn\/moment\/[0-9]{10,22}$/.test(p.url),
  )
  assert(p.rules === rules)
  for (const id of [p.data, p.webp, p.png])
    assert(id === undefined || (typeof id === 'string' && commit.test(id)))
  assert(p.data)
  const normalized = {
    version: p.version,
    opensAt: p.opensAt,
    url: p.url,
    data: p.data,
    webp: p.webp,
    png: p.png,
    rules,
  }
  assert.deepEqual(
    Object.keys(p)
      .sort()
      .filter((k) => p[k as keyof Plan] !== undefined),
    Object.keys(normalized)
      .sort()
      .filter((k) => normalized[k as keyof Plan] !== undefined),
  )
  return normalized
}
export function fingerprint(p: Plan) {
  return createHash('sha256')
    .update(JSON.stringify(validatePlan(p)))
    .digest('hex')
}
export async function bounded(request: typeof fetch, url: string, limit: number, raw = false) {
  const u = new URL(url)
  assert(
    u.protocol === 'https:' &&
      ['api.github.com', 'raw.githubusercontent.com'].includes(u.host) &&
      !u.username &&
      !u.password &&
      !u.hash,
  )
  const res = await request(url, {
    redirect: 'error',
    credentials: 'omit',
    signal: AbortSignal.timeout(limit > 16 * 1024 * 1024 ? (raw ? 150000 : 60000) : 25000),
    headers: {
      'User-Agent': 'TideLedger-Materials',
      ...(raw ? { Accept: 'application/vnd.github.raw+json' } : {}),
    },
  })
  if (res.status !== 200 || !res.body || Number(res.headers.get('content-length') || 0) > limit) {
    await res.body?.cancel()
    throw Error(res.status === 200 ? '响应过大' : 'HTTP ' + res.status)
  }
  const reader = res.body.getReader(),
    chunks: Uint8Array[] = []
  let size = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.length
      assert(size <= limit, '响应过大')
      chunks.push(value)
    }
  } finally {
    await reader.cancel().catch(() => {})
  }
  return Buffer.concat(chunks)
}
export function json(bytes: Uint8Array) {
  return JSON.parse(new TextDecoder('utf8', { fatal: true }).decode(bytes))
}
export async function pinSources(
  calendar: Pick<Plan, 'version' | 'opensAt' | 'url'>,
  request = fetch,
  fallback?: (repository: string, branch: string) => Promise<string | undefined>,
) {
  const { version, opensAt, url } = calendar
  validatePlan({ version, opensAt, url, data: '0'.repeat(40), rules })
  async function ref(id: keyof typeof repositories) {
    const branch = id === 'webp' ? 'main' : version
    const repository = repositories[id]
    const label = repository + ' @ ' + branch
    let bytes: Buffer
    try {
      bytes = await bounded(
        request,
        'https://api.github.com/repos/' + repository + '/git/ref/heads/' + branch,
        65536,
      )
    } catch (error) {
      if (!(error instanceof Error)) throw error
      // A missing optional branch is normal. A failed lookup must not look like a change.
      if (id !== 'data' && error.message === 'HTTP 404') return undefined
      const transient =
        error instanceof TypeError ||
        error.name === 'TimeoutError' ||
        /^HTTP (403|429|5\d\d)$/.test(error.message)
      const reason = label + ' · ' + error.message
      if (!fallback || !transient) throw Error(reason)
      console.warn(reason + '，改用 Git 核对同一分支')
      try {
        const sha = await fallback(repository, branch)
        if (id !== 'data' && sha === undefined) return undefined
        assert(typeof sha === 'string' && commit.test(sha))
        return sha
      } catch {
        throw Error(reason + '，Git 未能确认该分支的提交')
      }
    }
    const value = json(bytes)
    assert(
      value.ref === 'refs/heads/' + branch &&
        value.object?.type === 'commit' &&
        typeof value.object.sha === 'string' &&
        commit.test(value.object.sha),
      label + ' · 分支响应异常',
    )
    return value.object.sha as string
  }
  const [data, webp, png] = await Promise.all([ref('data'), ref('webp'), ref('png')])
  assert(data, '配置分支缺失')
  return validatePlan({ version, opensAt, url, data, webp, png, rules })
}
export function rawURL(plan: Plan, id: keyof typeof repositories, file: string) {
  const rev = plan[id]
  assert(
    rev && commit.test(rev) && /^[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+)+\.(json|webp|png)$/.test(file),
  )
  return 'https://raw.githubusercontent.com/' + repositories[id] + '/' + rev + '/' + file
}
// One alternate route to the same Git object if the raw host is unreachable.
export async function pinnedFile(
  request: typeof fetch,
  plan: Plan,
  id: keyof typeof repositories,
  file: string,
  limit: number,
) {
  const url = rawURL(plan, id, file)
  try {
    return await bounded(request, url, limit)
  } catch (error) {
    if (
      !(
        error instanceof TypeError ||
        (error instanceof Error &&
          (error.name === 'TimeoutError' || /^HTTP 5\d\d$/.test(error.message)))
      )
    )
      throw error
    return bounded(
      request,
      'https://api.github.com/repos/' + repositories[id] + '/contents/' + file + '?ref=' + plan[id],
      limit,
      true,
    )
  }
}
export type Picture = {
  path: string
  repo: 'webp' | 'png'
  commit: string
  blob: string
  bytes: Uint8Array
}
export function pictureLookup(plan: Plan, request = fetch) {
  const cache = new Map<string, Promise<Map<string, string>>>()
  async function names(dir: string, repo: 'webp' | 'png') {
    const url =
      'https://api.github.com/repos/' +
      repositories[repo] +
      '/contents/' +
      dir +
      '?ref=' +
      plan[repo]
    const rows = json(await bounded(request, url, 3 * 1024 * 1024))
    assert(Array.isArray(rows) && rows.length < 1000, '目录索引可能被截断')
    const index = new Map<string, string>()
    for (const x of rows)
      if (x.type === 'file' && typeof x.name === 'string' && commit.test(x.sha)) {
        assert(!index.has(x.name))
        index.set(x.name, x.sha)
      }
    return index
  }
  return async (
    path: string,
    repo: 'webp' | 'png',
    priorBlob?: string,
  ): Promise<Picture | undefined> => {
    assert(artPath.test(path) && plan[repo], '图片来源或路径不可用')
    const dir = path.slice(0, path.lastIndexOf('/')),
      key = repo + '/' + dir
    if (!cache.has(key)) cache.set(key, names(dir, repo))
    const index = await cache.get(key)!
    const wanted = path.slice(dir.length + 1) + '.' + repo
    const matches = index.has(wanted)
      ? [wanted]
      : [...index.keys()].filter((k) => k.toLowerCase() === wanted.toLowerCase())
    assert(matches.length === 1, '图片缺失或大小写不唯一')
    const actual = dir + '/' + matches[0],
      blob = index.get(matches[0])!
    if (blob === priorBlob) return
    const bytes = await pinnedFile(
      request,
      plan,
      repo,
      actual,
      (repo === 'webp' ? 2 : 8) * 1024 * 1024,
    )
    assert.equal(
      createHash('sha1')
        .update('blob ' + bytes.length + '\0')
        .update(bytes)
        .digest('hex'),
      blob,
      '图片与固定提交的索引不符',
    )
    return { path: actual, repo, commit: plan[repo]!, blob, bytes }
  }
}
