// The publishing runner needs only Node 24, the public verifier and the signed artifact.
import { createHash, randomUUID } from 'node:crypto'
import { lstatSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import {
  channel,
  decoder,
  digestPattern,
  ensure,
  feed,
  maxPack,
  pin,
  repo,
  verifyProof,
} from '../src/materialProof.ts'

const project = 'washls/TideLedger'
const tag = channel.slice(0, -1)
const manifest = 'tide-manifest.json'
const path = '/repos/' + project + '/releases'
const digest = (bytes) => 'sha256:' + createHash('sha256').update(bytes).digest('hex')
const validID = (id) => Number.isSafeInteger(id) && id > 0

function read(directory, name, limit) {
  const file = join(directory, name)
  const stat = lstatSync(file)
  ensure(stat.isFile() && stat.size > 0 && stat.size <= limit, '签名文件异常')
  return readFileSync(file)
}

async function artifact(directory, key, source, serial) {
  ensure(readdirSync(directory).length === 2, '预期一份清单和一个素材 ZIP')
  const body = read(directory, manifest, 16383)
  const seal = await verifyProof(JSON.parse(decoder.decode(body)), key)
  ensure(seal.source === source && seal.serial > serial && !seal.delta, '签名与审核计划不符')
  const name = 'tide-' + seal.archive + '.zip'
  const zip = read(directory, name, maxPack)
  const n = seal.size
  // The ZIP comment must be the exact detached proof, not a different valid signature.
  const footer = body.length.toString(16).padStart(8, '0') + 'TIDE1'
  ensure(
    zip.length === n + body.length + 13 &&
      zip.readUInt32LE(n - 22) === 0x06054b50 &&
      zip.readUInt16LE(n - 2) === body.length + 13 &&
      zip.subarray(n, -13).equals(body) &&
      zip.subarray(-13).equals(Buffer.from(footer)),
    '素材 ZIP 与清单不一致',
  )
  // Restore the unsigned EOCD length in the hash only. Upload the untouched signed bytes.
  const archive = createHash('sha256')
    .update(zip.subarray(0, n - 2))
    .update(Buffer.alloc(2))
  ensure(archive.digest('hex') === seal.archive, '素材 ZIP 摘要异常')
  return [
    { name, bytes: zip },
    { name: manifest, bytes: body },
  ]
}

// Download anonymously and bind the receipt to the current API asset, even if a CDN serves stale data.
async function previous(request, asset, key) {
  ensure(asset?.state === 'uploaded' && asset.size > 0 && asset.size <= 65536, '缺少已发布的清单')
  let url = feed
  const signal = AbortSignal.timeout(20000)
  for (let i = 0; i < 5; i++) {
    const res = await request(url, {
      signal,
      redirect: 'manual',
      credentials: 'omit',
      headers: { 'Cache-Control': 'no-cache', 'Accept-Encoding': 'identity' },
    })
    if (res.status === 200) {
      const chunks = []
      let size = 0
      for await (const chunk of res.body) {
        size += chunk.length
        ensure(size <= asset.size)
        chunks.push(chunk)
      }
      const body = Buffer.concat(chunks)
      ensure(size === asset.size && digest(body) === asset.digest, '线上清单与发布附件不一致')
      return verifyProof(JSON.parse(decoder.decode(body)), key, false)
    }
    await res.body?.cancel()
    const location = res.headers.get('location')
    ensure([301, 302, 303, 307, 308].includes(res.status) && location, '无法获取已发布的清单')
    const next = new URL(location, url)
    ensure(
      next.protocol === 'https:' &&
        !next.port &&
        !next.username &&
        !next.password &&
        ['release-assets.githubusercontent.com', 'objects.githubusercontent.com'].includes(
          next.hostname,
        ),
    )
    url = next.href
  }
  throw Error('素材清单重定向过多')
}

// Never follow a redirect or send the token to a URL supplied by release metadata.
function github(request, token) {
  return async (method, suffix, data, allowMissing = false) => {
    const upload = Buffer.isBuffer(data)
    const host = upload ? 'https://uploads.github.com' : 'https://api.github.com'
    const res = await request(host + path + suffix, {
      method,
      redirect: 'error',
      credentials: 'omit',
      signal: AbortSignal.timeout(upload ? 180000 : 30000),
      headers: {
        Authorization: 'Bearer ' + token,
        Accept: 'application/vnd.github+json',
        'Cache-Control': 'no-cache',
        'User-Agent': 'TideLedger-Material-Publisher',
        'Content-Type': upload ? 'application/octet-stream' : 'application/json',
      },
      body: upload ? data : JSON.stringify(data),
    })
    if (!res.ok) {
      await res.body?.cancel()
      if (allowMissing && res.status === 404) return null
      throw Error('GitHub ' + method + ' HTTP ' + res.status)
    }
    return res.status === 204 ? null : res.json()
  }
}

function validateRelease(release) {
  ensure(
    release?.tag_name === tag &&
      validID(release.id) &&
      release.prerelease === true &&
      release.draft === false &&
      !release.immutable &&
      Array.isArray(release.assets),
    '目标必须是可更新的素材预发布',
  )
  const assets = new Map()
  for (const asset of release.assets) {
    ensure(validID(asset.id) && !assets.has(asset.name))
    assets.set(asset.name, asset)
  }
  return assets
}

export async function publishMaterials({
  env = process.env,
  directory = 'signed',
  request = fetch,
  key = pin,
} = {}) {
  const first = env.PREVIOUS === '--bootstrap'
  const source = env.TIDE_EXPECTED_SOURCE
  const serial = Number(env.TIDE_EXPECTED_SERIAL)
  ensure(
    env.GITHUB_REPOSITORY === project &&
      env.GITHUB_REF === 'refs/heads/main' &&
      /^[0-9a-f]{40}$/.test(env.GITHUB_SHA) &&
      env.GH_TOKEN &&
      ['workflow_dispatch', 'schedule'].includes(env.GITHUB_EVENT_NAME) &&
      repo === 'https://github.com/' + project + '/releases/',
    '发布环境不正确',
  )
  ensure(
    digestPattern.test(source) &&
      Number.isSafeInteger(serial) &&
      String(serial) === env.TIDE_EXPECTED_SERIAL &&
      (first
        ? env.GITHUB_EVENT_NAME === 'workflow_dispatch' && serial === 0
        : env.PREVIOUS === '--published' && serial > 0),
    '发布计划不正确',
  )
  const files = await artifact(directory, key, source, serial)
  const api = github(request, env.GH_TOKEN)
  const lookup = '/tags/' + tag
  let release = await api('GET', lookup, undefined, first)
  if (first && !release)
    release = await api('POST', '', {
      tag_name: tag,
      target_commitish: env.GITHUB_SHA,
      prerelease: true,
      make_latest: 'false',
      name: '潮迹 · 已签名素材',
      body: '素材专用通道',
    })
  const assets = validateRelease(release)
  if (first) ensure(assets.size === 0, '禁止覆盖已初始化的素材通道')
  else {
    const old = await previous(request, assets.get(manifest), key)
    ensure(
      old.serial === serial && assets.has('tide-' + old.archive + '.zip'),
      '发布依据已改变，需重新审核',
    )
  }

  const prefix = randomUUID() + '-'
  const rename = async (id, name, expected) => {
    const result = await api('PATCH', '/assets/' + id, { name })
    ensure(
      result.id === id && result.name === name && (!expected || result.digest === expected),
      '附件重命名失败',
    )
  }
  const remove = (id) => api('DELETE', '/assets/' + id)
  try {
    for (const file of files) {
      file.temp = 'new-' + prefix + file.name
      file.old = assets.get(file.name)
      file.digest = digest(file.bytes)
      const staged = await api('POST', '/' + release.id + '/assets?name=' + file.temp, file.bytes)
      ensure(validID(staged.id) && staged.name === file.temp)
      file.id = staged.id
      ensure(
        staged.state === 'uploaded' &&
          staged.size === file.bytes.length &&
          staged.digest === file.digest,
        '上传附件校验失败',
      )
    }
    const current = await api('GET', lookup)
    const latest = validateRelease(current)
    ensure(
      current.id === release.id &&
        files.every((f) => latest.get(f.name)?.id === f.old?.id && latest.get(f.temp)?.id === f.id),
      '发布期间素材附件已改变',
    )
    // Promote the ZIP first. Keep both old assets until the manifest has switched.
    for (const file of files) {
      if (file.old) {
        file.backup = 'old-' + prefix + file.name
        await rename(file.old.id, file.backup)
      }
      await rename(file.id, file.name, file.digest)
    }
  } catch (error) {
    // Recover by ID, including when GitHub applied a rename but the reply was lost.
    let incomplete = false
    for (const file of files.reverse()) {
      if (!file.temp) continue
      try {
        const id = file.id ?? validateRelease(await api('GET', lookup)).get(file.temp)?.id
        if (id) await remove(id)
      } catch {
        incomplete = true
      }
      if (file.backup) {
        try {
          await rename(file.old.id, file.name)
        } catch {
          incomplete = true
        }
      }
    }
    if (incomplete) throw Error('回滚未完成，请检查素材预发布中的暂存附件')
    throw error
  }
  // A cleanup failure cannot invalidate a committed pair.
  for (const file of files) {
    if (file.backup)
      await remove(file.old.id).catch(() => console.warn('旧素材备份未能清理，请人工核对'))
  }
  return feed
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    console.log('已发布签名素材清单', await publishMaterials())
  } catch (error) {
    // Do not echo request headers, redirect URLs, API bodies or untrusted JSON.
    const message =
      error instanceof Error && /^(?:[\u4e00-\u9fff]|GitHub )/.test(error.message)
        ? error.message
        : '请核对签名产物、GitHub API 和网络连接'
    console.error('素材发布失败', message)
    process.exitCode = 1
  }
}
