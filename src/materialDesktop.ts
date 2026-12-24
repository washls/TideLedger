import fs from 'node:fs/promises'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { manifestURL, repository, releaseFile, type IO } from './materials'
import { digestPattern, imagePath, MiB, ensure } from './materialZip'

export type Transport = (url: string, init: RequestInit) => Promise<Response>
const download = repository + 'download/'
export function materialRequest(url: URL) {
  return (
    url.protocol === 'https:' &&
    !url.port &&
    !url.username &&
    !url.password &&
    !url.hash &&
    (url.href === manifestURL ||
      (url.href.startsWith(download) && releaseFile.test(url.href.slice(download.length))) ||
      url.hostname === 'release-assets.githubusercontent.com' ||
      url.hostname === 'objects.githubusercontent.com')
  )
}
async function get(key: string, range: string, request: Transport) {
  const manifest = key === 'manifest'
  ensure(manifest || releaseFile.test(key))
  let url = new URL(manifest ? manifestURL : download + key)
  let max = 65536
  if (!manifest) {
    ensure(/^\d{1,8}-\d{1,8}$/.test(range))
    const [a, b] = range.split('-').map(Number)
    max = b - a + 1
    ensure(max > 0 && max <= 3 * MiB && b < 64 * MiB)
  } else ensure(!range)
  const signal = AbortSignal.timeout(22000)
  for (let i = 0; i < 5; i++) {
    ensure(materialRequest(url))
    const response = await request(url.href, {
      method: 'GET',
      credentials: 'omit',
      redirect: 'manual',
      signal,
      headers: { 'Accept-Encoding': 'identity', ...(manifest ? {} : { Range: 'bytes=' + range }) },
    })
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get('location')
      await response.body?.cancel()
      ensure(location)
      url = new URL(location, url)
      continue
    }
    const reader = response.body?.getReader()
    ensure(reader)
    try {
      ensure(
        manifest
          ? response.status === 200
          : (response.status === 206 &&
              response.headers.get('content-range')?.startsWith('bytes ' + range + '/')) ||
              (response.status === 200 && key.includes('-delta-') && range.startsWith('0-')),
      )
      ensure(Number(response.headers.get('content-length') || 0) <= max)
      const parts: Uint8Array[] = []
      let size = 0
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        size += value.length
        ensure(size <= max)
        parts.push(value)
      }
      ensure(manifest || size === max)
      return Buffer.concat(parts).toString('base64')
    } finally {
      await reader.cancel().catch(() => {})
    }
  }
  throw Error('素材来源重定向过多')
}

// All filenames are generated here. Only fixed names and content hashes can be removed.
export function desktopMaterials(
  cache: string,
  assets: string,
  offline = false,
  request: Transport = fetch,
): IO {
  const local = async (key: string) => {
    ensure(key === 'index' || digestPattern.test(key))
    await fs.mkdir(cache, { recursive: true })
    ensure((await fs.lstat(cache)).isDirectory())
    const file = path.join(cache, key === 'index' ? 'index.json' : key + '.webp')
    const stat = await fs.lstat(file).catch((err) => {
      if (err.code !== 'ENOENT') throw err
    })
    ensure(!stat || stat.isFile())
    return file
  }
  return async (op, key, value = '') => {
    ensure(typeof key === 'string' && typeof value === 'string')
    if (op === 'get') {
      ensure(!offline)
      return get(key, value, request)
    }
    if (op === 'builtin') {
      ensure(imagePath.test(key))
      const b = await fs.readFile(path.join(assets, key))
      ensure(b.length <= 2 * MiB)
      return b.toString('base64')
    }
    if (op === 'prune') {
      const keep = new Set(value.split(','))
      await local('index')
      for (const name of await fs.readdir(cache)) {
        if (/^[a-f0-9]{64}\.webp$/.test(name) && !keep.has(name.slice(0, -5)))
          await fs.unlink(await local(name.slice(0, -5)))
      }
      return ''
    }
    const file = await local(key)
    if (op === 'read') {
      try {
        ensure((await fs.stat(file)).size <= (key === 'index' ? 6 : 2) * MiB)
        return await fs.readFile(file, key === 'index' ? 'utf8' : 'base64')
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === 'ENOENT') return ''
        throw e
      }
    }
    ensure(op === 'write' && value.length <= (key === 'index' ? 6 : 3) * MiB)
    const bytes = Buffer.from(value, key === 'index' ? 'utf8' : 'base64')
    ensure(bytes.length <= (key === 'index' ? 6 : 2) * MiB)
    const temp = path.join(cache, randomUUID() + '.tmp')
    try {
      await fs.writeFile(temp, bytes, { flag: 'wx', flush: true })
      await fs.rename(temp, file)
    } finally {
      await fs.unlink(temp).catch(() => {})
    }
    return ''
  }
}
