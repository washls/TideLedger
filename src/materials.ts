import builtin from '../assets/catalog.json'
import base from './materialBase.json'
import type { Catalog, Item } from './model'
import { scope, verifyCachedProof } from './materialProof'
import {
  crc32,
  decoder,
  digestPattern,
  encoder,
  ensure,
  maxPack,
  memoryPack,
  MiB,
  openPack,
  sha,
  verifyImage,
  type Reader,
} from './materialZip'

import {
  checkChanges,
  checkFloor,
  pin,
  unpackSigned,
  verifyProof,
  channel,
  type Proof,
  type Seal,
} from './materialTrust'
export { repo as repository, feed as manifestURL, signedFile as releaseFile } from './materialTrust'
export type IO = (
  op: 'get' | 'builtin' | 'read' | 'write' | 'prune',
  key: string,
  value?: string,
) => Promise<string>
type Fingerprint = { hash: string; crc: number; size: number; cached?: boolean }
type Images = Record<string, Fingerprint>
type Snapshot = { proof?: Proof; text: string; hash: string; images: Images; at: string }
type Parsed = {
  version: string
  assets: string
  catalog: Catalog
  paths: string[]
  hashes: Record<string, string>
}
export type Library = Snapshot & {
  version: string
  catalog: Catalog
  urls: Map<string, string>
  legacy?: boolean
}
export const baseline: Library = {
  ...base,
  text: '',
  at: '',
  catalog: builtin as Catalog,
  urls: new Map(),
}
const bundled: Images = base.images
const idPattern = /^[1-9]\d{0,14}$/
export function asBase64(b: Uint8Array) {
  let s = ''
  for (let i = 0; i < b.length; i += 16384) s += String.fromCharCode(...b.subarray(i, i + 16384))
  return btoa(s)
}
export function fromBase64(s: string) {
  const raw = atob(s),
    bytes = new Uint8Array(raw.length)
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i)
  return bytes
}
function object(o: unknown): o is Record<string, any> {
  return !!o && typeof o === 'object' && !Array.isArray(o)
}
export function parseCatalog(text: string, legacy = false): Parsed {
  ensure(text.length <= MiB)
  const m = JSON.parse(text)
  ensure(
    object(m) &&
      typeof m.version === 'string' &&
      /^[0-9A-Za-z_.-]{1,36}$/.test(m.version) &&
      digestPattern.test(m.assets_sha256),
  )
  ensure(Array.isArray(m.resources) && m.resources.length > 0 && m.resources.length <= 2048)
  const catalog: Catalog = Object.create(null),
    paths: string[] = []
  for (const r of m.resources) {
    const id = String(r.resource_id)
    ensure(idPattern.test(id) && !catalog[id] && ['role', 'weapon'].includes(r.resource_type))
    ensure(
      typeof r.name === 'string' &&
        r.name.trim() &&
        r.name.length <= 60 &&
        !/[\x00-\x1f<>\u202a-\u202e\u2066-\u2069]/.test(r.name) &&
        [3, 4, 5].includes(r.quality_level),
    )
    const item: Item = {
      id,
      name: r.name.trim(),
      kind: r.resource_type === 'role' ? '角色' : '武器',
      star: r.quality_level,
    }
    if (!legacy && r.weapon_type !== undefined) {
      ensure([1, 2, 3, 4, 5].includes(r.weapon_type), '素材武器类型无效')
      item.weaponType = r.weapon_type
    }
    if (r.signature_weapon_id != null) {
      item.sig = String(r.signature_weapon_id)
      ensure(item.kind === '角色' && item.star === 5 && idPattern.test(item.sig))
    }
    catalog[id] = item
  }
  const used = new Set<string>()
  for (const r of Object.values(catalog))
    if (r.sig) {
      const w = catalog[r.sig]
      ensure(w?.kind === '武器' && w.star === 5 && !used.has(w.id))
      ensure(!r.weaponType || !w.weaponType || r.weaponType === w.weaponType, '素材专武类型不匹配')
      used.add(w.id)
    }
  // The upstream digest is ordered by directory and numeric resource ID.
  for (const dir of ['icons', 'portraits'] as const) {
    ensure(object(m[dir]))
    for (const id of Object.keys(m[dir]).sort((a, b) => Number(a) - Number(b))) {
      ensure(idPattern.test(id) && catalog[id] && m[dir][id] === id + '.webp')
      if (dir === 'portraits') ensure(catalog[id].kind === '角色')
      const path = dir + '/' + id + '.webp'
      catalog[id][dir === 'icons' ? 'icon' : 'portrait'] = path
      paths.push(path)
    }
  }
  ensure(paths.length > 0 && paths.length <= 4092)
  return { catalog, paths, version: m.version, assets: m.assets_sha256, hashes: m.file_sha256 }
}

type Progress = (done: number, total: number) => void
const validMeta = (x: Fingerprint) =>
  x &&
  digestPattern.test(x.hash) &&
  Number.isInteger(x.crc) &&
  Number.isInteger(x.size) &&
  x.size > 0 &&
  x.size <= 2 * MiB
function visible(meta: Parsed) {
  // Keep built-in art as a fallback for upstream beta items marked missing.
  const cat: Catalog = { ...baseline.catalog }
  for (const r of Object.values(meta.catalog)) {
    const old = cat[r.id]
    cat[r.id] = { ...r, icon: r.icon ?? old?.icon, portrait: r.portrait ?? old?.portrait }
  }
  return cat
}
async function verified(bytes: Uint8Array) {
  verifyImage(bytes)
  const hash = await sha(bytes)
  return { hash, size: bytes.length, crc: crc32(bytes) }
}
export class MaterialStore {
  active = baseline
  damaged = false
  private recovery: Images = {}
  constructor(
    private io: IO,
    private decode?: (b: Uint8Array) => Promise<void>,
    private readonly key = pin,
  ) {}
  private async read(path: string, desc: Fingerprint) {
    const raw = desc.cached ? await this.io('read', desc.hash) : await this.io('builtin', path)
    const bytes = fromBase64(raw)
    ensure(bytes.length === desc.size && (await sha(bytes)) === desc.hash)
    return bytes
  }
  private async remote(key: string, start?: number, n?: number) {
    for (let attempt = 0; ; attempt++) {
      try {
        const response = await this.io(
          'get',
          key,
          start == null ? '' : start + '-' + (start + n! - 1),
        )
        ensure(response.length > 0)
        const bytes = fromBase64(response)
        ensure(n == null ? bytes.length <= 65536 : bytes.length === n)
        return bytes
      } catch {
        if (attempt) throw Error('暂时无法获取签名清单或素材，请导入潮迹签名包或稍后再试')
        await new Promise((resolve) => setTimeout(resolve, 300))
      }
    }
  }
  async check(repair = false, progress: Progress = () => {}, manual = true) {
    const proof: Proof = JSON.parse(decoder.decode(await this.remote('manifest')))
    const m = await verifyProof(proof, this.key)
    checkFloor(m, this.head)
    if (this.paused && m.catalog === this.head?.catalog && !manual && !repair) return false
    if (!repair && !this.damaged && !this.active.legacy && m.catalog === this.active.hash) {
      // Re-check cached files even when a running app still has the decoded image.
      let intact = true
      for (const [path, info] of Object.entries(this.active.images))
        if (info.cached) {
          try {
            await this.read(path, info)
          } catch {
            intact = false
            break
          }
        }
      if (intact) {
        if (m.serial !== this.head?.serial || this.paused)
          await this.persist(this.active, this.previous, proof)
        return false
      }
    }
    if (
      !repair &&
      !this.damaged &&
      !this.active.legacy &&
      m.delta &&
      m.delta.from === this.active.hash
    ) {
      try {
        const d = m.delta,
          bytes = await this.remote(channel + 'tide-delta-' + d.hash + '.zip', 0, d.size)
        ensure((await sha(bytes)) === d.hash)
        return await this.install(memoryPack(bytes), 'delta', progress, proof, m)
      } catch {
        /* A bad or incomplete delta can be recovered from verified ZIP ranges. */
      }
    }
    const source: Reader = {
      size: m.size,
      read: async (offset, length) => {
        const chunk = await this.remote(channel + 'tide-' + m.archive + '.zip', offset, length)
        // The two comment-length bytes belong to the signed offline wrapper.
        if (offset === m.size - 22 && length === 22) chunk.fill(0, 20)
        return chunk
      },
    }
    return this.install(source, 'range', progress, proof, m)
  }
  async offline(source: Reader, progress: Progress = () => {}) {
    const signed = await unpackSigned(source, this.key)
    checkFloor(signed.seal, this.head)
    return this.install(signed.source, 'offline', progress, signed.proof, signed.seal)
  }
  private async install(
    source: Reader,
    mode: 'delta' | 'offline' | 'range',
    progress: Progress,
    proof: Proof,
    seal: Seal,
  ) {
    const pack = await openPack(source)
    const raw = await pack.get('catalog.json'),
      text = decoder.decode(raw)
    const digest = await sha(raw)
    ensure(seal.catalog === digest)
    const meta = parseCatalog(text)
    this.validate(meta)
    const catalog = visible(meta)
    checkChanges(this.active.catalog, catalog, false)
    for (const item of Object.values(this.active.catalog)) {
      const next = catalog[item.id]
      ensure(
        (!item.icon || next.icon) && (!item.portrait || next.portrait),
        '素材缺少已有图片，已保留原素材库',
      )
    }
    const allowed = new Set(meta.paths)
    for (const path of pack.entries.keys()) ensure(path === 'catalog.json' || allowed.has(path))
    const images: Images = {},
      urls = new Map<string, string>(),
      writes = new Map<string, string>()
    let size = 0
    const tasks = meta.paths.map((path) => {
      const e = pack.entries.get(path)
      ensure(e || mode === 'delta')
      const possible = [this.active.images[path], this.recovery[path], bundled[path]].filter(
        (f) =>
          validMeta(f) &&
          f.hash === meta.hashes[path] &&
          (!e || (f.crc === e.crc && f.size === e.size)),
      )
      const n = e?.size ?? possible[0]?.size
      ensure(n)
      size += n + path.length + 1
      return { path, e, possible }
    })
    ensure(size <= maxPack)
    const joined = new Uint8Array(size)
    let pos = 0,
      done = 0,
      total = tasks.filter((t) => !t.possible.length).length
    if (total || digest !== this.active.hash) progress(0, total)
    for (const { path, e, possible } of tasks) {
      let bytes: Uint8Array | undefined
      for (const candidate of possible) {
        try {
          bytes = await this.read(path, candidate)
          images[path] = candidate
          break
        } catch {
          /* A missing or corrupt local image must be fetched even if its CRC matched. */
        }
      }
      if (!bytes || (mode === 'offline' && e)) {
        ensure(e)
        const data = await pack.get(path),
          info = await verified(data)
        ensure(info.hash === meta.hashes[path], '素材图片摘要不符')
        if (!bytes || info.hash !== images[path].hash) {
          await this.decode?.(data)
          if (possible.length) total++
          progress(++done, total)
          images[path] = { ...info, cached: true }
          writes.set(info.hash, asBase64(data))
        }
        bytes = data
      }
      const desc = images[path]
      if (desc.cached)
        urls.set(path, 'data:image/webp;base64,' + (writes.get(desc.hash) ?? asBase64(bytes)))
      const name = encoder.encode(path + '\0')
      joined.set(name, pos)
      pos += name.length
      joined.set(bytes, pos)
      pos += bytes.length
    }
    ensure(pos === size && (await sha(joined)) === meta.assets, '素材组合校验失败，已保留原素材库')
    const unchanged = digest === this.active.hash && !this.active.legacy
    if (!writes.size && unchanged && !this.damaged) {
      if (seal.serial !== this.head?.serial || this.paused)
        await this.persist(this.active, this.previous, proof)
      return false
    }
    // Content-addressed images first. Only an atomic index switch makes them visible.
    const snap: Snapshot = { proof, text, images, hash: digest, at: new Date().toISOString() }
    const next = { ...snap, catalog, version: meta.version, urls }
    for (const [key, b64] of writes) await this.io('write', key, b64)
    for (const [key] of writes) ensure((await sha(fromBase64(await this.io('read', key)))) === key)
    const prior = unchanged ? this.previous : this.saved(this.active)
    await this.persist(next, prior, proof)
    return true
  }
  private previous: Snapshot | null | undefined
  private head?: Seal
  private receipt?: Proof
  // A v1 receipt is only for authenticating local history. It never gates a v2 installation.
  private legacyHead?: Proof
  private paused = false
  get canRollback() {
    return this.previous !== undefined
  }
  get held() {
    return this.paused
  }
  private validate(meta: Parsed, legacy = false) {
    ensure(object(meta.hashes) && Object.keys(meta.hashes).length === meta.paths.length)
    for (const p of meta.paths) ensure(digestPattern.test(meta.hashes[p]))
    checkChanges(baseline.catalog, meta.catalog, false, legacy)
  }
  private saved(library: Library): Snapshot | null {
    if (!library.proof) return null
    const { text, hash, images, at, proof } = library
    return { text, hash, images, at, proof }
  }
  private async restore(snap: Snapshot | null, activeSchema?: 2 | 3): Promise<Library> {
    if (snap === null) return baseline
    ensure(
      snap.proof &&
        typeof snap.text === 'string' &&
        object(snap.images) &&
        Number.isFinite(Date.parse(snap.at)),
    )
    // The expiry gates installation. A previously verified version remains available offline.
    const proof = await verifyCachedProof(snap.proof, this.key)
    const legacy = proof.scope !== scope
    // A corrupt v1 backup must not invalidate an otherwise sound v2 installation.
    const head =
      legacy && this.legacyHead ? await verifyCachedProof(this.legacyHead, this.key) : this.head
    ensure(head)
    checkFloor(head, proof)
    ensure(proof.catalog === snap.hash && (await sha(encoder.encode(snap.text))) === snap.hash)
    if (activeSchema && !this.paused)
      ensure(legacy === (activeSchema === 2) && snap.hash === head.catalog)
    const meta = parseCatalog(snap.text, legacy),
      urls = new Map<string, string>()
    this.validate(meta, legacy)
    ensure(Object.keys(snap.images).length === meta.paths.length)
    let total = 0,
      bad = false
    for (const path of meta.paths) {
      const f = snap.images[path]
      ensure(validMeta(f) && f.hash === meta.hashes[path] && (total += f.size) <= maxPack)
      if (!f.cached) {
        ensure(bundled[path]?.hash === f.hash)
        continue
      }
      try {
        const bytes = await this.read(path, f)
        verifyImage(bytes)
        urls.set(path, 'data:image/webp;base64,' + asBase64(bytes))
        this.recovery[path] = f
      } catch {
        bad = true
      }
    }
    ensure(!bad)
    return {
      text: snap.text,
      hash: snap.hash,
      images: snap.images,
      at: snap.at,
      proof: snap.proof,
      legacy,
      version: meta.version,
      catalog: visible(meta),
      urls,
    }
  }
  async load() {
    try {
      const raw = await this.io('read', 'index')
      if (!raw) return
      const state = JSON.parse(raw)
      ensure(state.schema === 2 || state.schema === 3)
      if (state.schema === 3 && state.head) {
        this.head = await verifyProof(state.head, this.key, false)
        this.receipt = state.head
      }
      this.legacyHead = state.schema === 2 ? state.head : state.legacyHead
      this.paused = state.paused === true
      if (state.previous === null || object(state.previous)) this.previous = state.previous
      this.active = await this.restore(state.active, state.schema)
      this.recovery = {}
    } catch {
      this.damaged = true
      this.active = baseline
      if (this.previous) {
        try {
          this.active = await this.restore(this.previous)
        } catch {
          /* The bundled snapshot is always usable. */
        }
      }
      this.previous = undefined
    }
  }
  private async persist(
    next: Library,
    previous: Snapshot | null | undefined,
    receipt?: Proof,
    paused = false,
  ) {
    const head = receipt ? await verifyProof(receipt, this.key, !paused) : undefined
    // A manifest renewal reuses the same backup. A second full v2 snapshot retires it.
    const legacy =
      next.legacy || (previous && (this.active.legacy || previous === this.previous))
        ? this.legacyHead
        : undefined
    const state = {
      schema: 3,
      head: receipt,
      legacyHead: legacy,
      active: this.saved(next),
      previous,
      paused,
    }
    await this.io('write', 'index', JSON.stringify(state))
    this.head = head
    this.receipt = receipt
    this.legacyHead = legacy
    this.active = next
    this.previous = previous
    this.paused = paused
    this.recovery = {}
    this.damaged = false
    const keep = [next.images, previous?.images ?? {}].flatMap((images) =>
      Object.values(images)
        .filter((f) => f?.cached && digestPattern.test(f.hash))
        .map((f) => f.hash),
    )
    await this.io('prune', '', keep.join(',')).catch(() => {})
  }
  async rollback() {
    ensure(this.previous !== undefined && (this.receipt || this.legacyHead), '素材没有可回退的版本')
    const restored = await this.restore(this.previous)
    await this.persist(restored, undefined, this.receipt, true)
  }
  async clear() {
    // The signed high-water mark survives an ordinary cache clear.
    await this.io('write', 'index', JSON.stringify({ schema: 3, head: this.receipt, active: null }))
    this.active = baseline
    this.legacyHead = undefined
    this.previous = undefined
    this.paused = false
    this.recovery = {}
    this.damaged = false
    await this.io('prune', '', '')
  }
}
