// One canonical catalog encoding for offline baselines, live review and signature verification.
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import type { Catalog } from '../src/model'

export const hash = (b: Uint8Array | string) => createHash('sha256').update(b).digest('hex')
export type Images = Record<string, Uint8Array>
export function snapshot(version: string, catalog: Catalog, images: Images, provenance?: unknown) {
  assert(/^\d{1,3}\.\d{1,3}$/.test(version))
  const items = Object.values(catalog).sort((a, b) => Number(a.id) - Number(b.id))
  assert(items.length > 0 && items.length <= 2048)
  const bound = new Set<string>()
  const resources = items.map((x) => {
    assert(/^[1-9]\d{0,14}$/.test(x.id) && x === catalog[x.id] && ['角色', '武器'].includes(x.kind))
    assert([3, 4, 5].includes(x.star) && x.name.trim() && x.name.length <= 60)
    if (x.sig) {
      const w = catalog[x.sig]
      assert(
        x.kind === '角色' &&
          x.star === 5 &&
          w?.kind === '武器' &&
          w.star === 5 &&
          !bound.has(x.sig),
      )
      bound.add(x.sig)
    }
    return {
      resource_id: x.id,
      resource_type: x.kind === '角色' ? 'role' : 'weapon',
      name: x.name,
      quality_level: x.star,
      ...(x.weaponType ? { weapon_type: x.weaponType } : {}),
      ...(x.sig ? { signature_weapon_id: x.sig } : {}),
    }
  })
  const digest = createHash('sha256'),
    ordered: Images = {},
    hashes: Record<string, string> = {}
  let total = 0
  const mapping = (dir: 'icons' | 'portraits') => {
    const ids: Record<string, string> = {}
    for (const x of items) {
      const file = x[dir === 'icons' ? 'icon' : 'portrait']
      if (!file) continue
      assert(file === dir + '/' + x.id + '.webp' && (dir === 'icons' || x.kind === '角色'))
      const b = images[file]
      assert(b?.length > 0 && b.length <= 2 * 1024 * 1024, '无效图片 ' + file)
      total += b.length + file.length + 1
      ordered[file] = b
      hashes[file] = hash(b)
      digest.update(file + '\0').update(b)
      ids[x.id] = x.id + '.webp'
    }
    return ids
  }
  const icons = mapping('icons'),
    portraits = mapping('portraits')
  assert(
    total > 0 &&
      total <= 64 * 1024 * 1024 &&
      Object.keys(images).length === Object.keys(ordered).length,
  )
  const assets = digest.digest('hex')
  const content = Buffer.from(
    JSON.stringify({
      version,
      resources,
      icons,
      portraits,
      assets_sha256: assets,
      file_sha256: hashes,
      provenance,
    }),
  )
  assert(content.length <= 1024 * 1024)
  return { content, ordered, assets, hashes, catalog: hash(content) }
}
