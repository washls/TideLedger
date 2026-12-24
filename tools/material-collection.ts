import assert from 'node:assert/strict'
import anchor from './material-art-base.json' with { type: 'json' }
const baselineBlobs: Record<string, string> = anchor.blobs
import type { Catalog, Item } from '../src/model'
import { hash, type Images } from './material-snapshot.ts'
import { pinnedFile, json, pictureLookup, type Picture, type Plan } from './material-source.ts'
import {
  parseTables,
  tablePaths,
  type TableData,
  type TableKey,
  type TableItem,
} from './material-tables.ts'

type FileRecord = Omit<Picture, 'bytes'> & { sha256: string }
export type Evidence = {
  tables: Record<string, string>
  pictures: Record<string, FileRecord>
  matches: Record<string, string>
  plan: Plan
  base: string
}
export type Previous = { catalog: Catalog; images: Images; evidence?: Evidence }
type Scan = (files: Uint8Array[]) => void
type Convert = (raw: Uint8Array, format: 'webp' | 'png') => Promise<Uint8Array>
const MiB = 1024 * 1024
async function batches<T>(items: T[], fn: (group: T[]) => Promise<void>) {
  for (let i = 0; i < items.length; i += 4) await fn(items.slice(i, i + 4))
}

export async function collect(
  previous: Previous,
  plan: Plan,
  base: string,
  scan: Scan,
  convert: Convert,
  request = fetch,
) {
  const files: TableData = {},
    tables: Record<string, string> = {}
  const failures: string[] = []
  await batches(Object.keys(tablePaths) as TableKey[], async (group) => {
    const rows = await Promise.all(
      group.map(async (k) => {
        const file = tablePaths[k]
        const bytes = await pinnedFile(
          request,
          plan,
          'data',
          file,
          (k === 'texts' ? 80 : 12) * MiB,
        ).catch(() => undefined)
        return { k, file, bytes }
      }),
    )
    const raw = rows.flatMap((x) => (x.bytes ? [x.bytes] : []))
    if (raw.length) scan(raw)
    for (const { k, file, bytes } of rows) {
      if (bytes) {
        tables[file] = hash(bytes)
        try {
          files[k] = json(bytes)
          continue
        } catch {
          /* Leave the table unavailable. */
        }
      }
      failures.push('table:' + k)
    }
  })
  const { items, pending } = parseTables(files)
  const merged = await merge(previous, items, pictureLookup(plan, request), scan, convert, plan)
  const evidence: Evidence = {
    tables,
    pictures: merged.pictures,
    matches: merged.matches,
    plan,
    base,
  }
  const missing = [...new Set([...failures, ...pending, ...merged.pending])].sort()
  return { ...merged, pending: missing, evidence }
}

type Task = { item: Item; key: 'icon' | 'portrait'; file: string; path: string }
export async function merge(
  previous: Previous,
  items: TableItem[],
  lookup: ReturnType<typeof pictureLookup>,
  scan: Scan,
  convert: Convert,
  plan?: Plan,
) {
  const catalog: Catalog = structuredClone(previous.catalog),
    images = { ...previous.images }
  const pictures = { ...previous.evidence?.pictures },
    matches: Record<string, string> = {}
  const pending: string[] = [],
    jobs: Task[] = [],
    blocked = new Set<string>()
  const bound = new Set(
    Object.values(catalog)
      .map((x) => x.sig)
      .filter(Boolean),
  )
  const seen = new Set<string>()
  for (const x of items) {
    const { id, name, kind, star, weaponType } = x
    assert(!seen.has(id))
    seen.add(id)
    const old = catalog[id]
    if (
      old &&
      (old.kind !== kind ||
        old.star !== star ||
        (old.weaponType && weaponType && old.weaponType !== weaponType))
    ) {
      blocked.add(id)
      pending.push('identity:' + id)
      continue
    }
    const item = (catalog[id] = {
      ...old,
      id,
      name,
      kind,
      star,
      ...(weaponType ? { weaponType } : {}),
    })
    for (const key of ['icon', 'portrait'] as const) {
      const path = x[key],
        file = (key === 'icon' ? 'icons/' : 'portraits/') + id + '.webp'
      // The original bytes remain pinned locally. The 4.0 Git blob IDs are change detectors only.
      const pinned = item[key] && !pictures[file]
      if (
        !path ||
        (pinned && (!plan?.webp || (plan.webp === anchor.webp && plan.data === anchor.data)))
      )
        continue
      jobs.push({ item, key, file, path })
    }
  }
  for (const id of Object.keys(previous.catalog)) if (!seen.has(id)) pending.push('missing:' + id)
  for (const x of items)
    if (x.sig) {
      const role = catalog[x.id],
        weapon = catalog[x.sig]
      if (
        blocked.has(x.id) ||
        blocked.has(x.sig) ||
        !role ||
        !weapon ||
        role.kind !== '角色' ||
        weapon.kind !== '武器' ||
        role.star !== 5 ||
        weapon.star !== 5 ||
        !role.weaponType ||
        weapon.weaponType !== role.weaponType ||
        (role.sig ? role.sig !== x.sig : bound.has(x.sig))
      ) {
        pending.push('sig:' + x.id)
        continue
      }
      matches[role.id] = weapon.id
      role.sig = weapon.id
      bound.add(weapon.id)
    }
  let transferred = 0,
    recoded = 0
  await batches(jobs, async (group) => {
    const needed = new Set(group)
    for (const repo of ['webp', 'png'] as const) {
      const rows = await Promise.all(
        [...needed].map(async (job) => {
          const prior = pictures[job.file]
          try {
            const fixed =
              job.item[job.key] && !prior && repo === 'webp' ? baselineBlobs[job.file] : undefined
            const pic = await lookup(job.path, repo, prior?.repo === repo ? prior.blob : fixed)
            if (!pic) needed.delete(job)
            return { job, pic }
          } catch {
            // Never replace a working WebP with hundreds of fallback PNGs on a failed index request.
            if (repo === 'webp' && job.item[job.key] && prior?.repo !== 'png') {
              needed.delete(job)
              pending.push(job.key + ':' + job.item.id + ':webp:recheck')
            }
            return { job, pic: undefined }
          }
        }),
      )
      const raw = rows.flatMap((x) => (x.pic ? [x.pic.bytes] : []))
      for (const b of raw) assert((transferred += b.length) <= 256 * MiB, '超过单轮原图下载预算')
      if (raw.length) scan(raw) // A scanner failure always stops the entire run.
      for (const { job, pic } of rows) {
        if (!pic) continue
        const { bytes, ...record } = pic
        let clean
        try {
          clean = await convert(bytes, repo)
        } catch {
          continue
        }
        const { file, key, item } = job
        images[file] = clean
        pictures[file] = { ...record, sha256: hash(bytes) }
        item[key] = file
        recoded++
        needed.delete(job)
      }
      if (!needed.size) break
    }
    for (const j of needed)
      pending.push(j.key + ':' + j.item.id + ':webp+png:unavailable-or-invalid')
  })
  return { catalog, images, pictures, matches, pending, recoded }
}
