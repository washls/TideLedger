import { zipSync } from 'fflate'
import { baseline, parseCatalog } from '../src/materials'
import type { Catalog } from '../src/model'
import { checkChanges } from '../src/materialTrust'
import {
  decoder,
  ensure,
  maxPack,
  verifyImage,
  memoryPack,
  openPack,
  digestPattern,
} from '../src/materialZip'
import { hash, snapshot, type Images } from './material-snapshot'
import type { Evidence, Previous } from './material-collection'
import { artPath, commit, fingerprint, versionNumber } from './material-source'
import { tablePaths } from './material-tables'

export function bundle(version: string, state: Previous) {
  const { content, ordered, catalog } = snapshot(
    version,
    state.catalog,
    state.images,
    state.evidence,
  )
  const clean = Buffer.from(
    zipSync({ 'catalog.json': content, ...ordered }, { level: 0, mtime: new Date(2020, 0, 1) }),
  )
  ensure(clean.length + 16400 <= maxPack, '素材包超过 64 MiB')
  return { clean, catalog }
}
function evidenceCheck(e: Evidence, version: string, catalog: Catalog, images: Images) {
  ensure(e.plan.version === version && digestPattern.test(e.base))
  fingerprint(e.plan)
  const paths: string[] = Object.values(tablePaths)
  for (const [file, digest] of Object.entries(e.tables))
    ensure(paths.includes(file) && digestPattern.test(digest))
  ensure(e.tables[tablePaths.texts] && (e.tables[tablePaths.roles] || e.tables[tablePaths.weapons]))
  for (const [file, p] of Object.entries(e.pictures)) {
    ensure(
      images[file] &&
        ['webp', 'png'].includes(p.repo) &&
        p.path.endsWith('.' + p.repo) &&
        artPath.test(p.path.slice(0, -p.repo.length - 1)) &&
        commit.test(p.commit) &&
        commit.test(p.blob) &&
        digestPattern.test(p.sha256),
    )
  }
  for (const [id, w] of Object.entries(e.matches)) ensure(catalog[id]?.sig === w)
  if (Object.keys(e.matches).length)
    for (const k of ['develop', 'trials', 'trialRoles', 'trialWeapons', 'banners'] as const)
      ensure(e.tables[tablePaths[k]])
}
// Never trust the stage directory, even if a previous job declared the upload reviewed.
export async function inspect(bytes: Buffer, expected?: string) {
  const pack = await openPack(memoryPack(bytes))
  const cat = await pack.get('catalog.json')
  const digest = hash(cat)
  if (expected) ensure(expected === digest)
  const text = decoder.decode(cat)
  const { paths, catalog, hashes, version } = parseCatalog(text)
  const evidence = JSON.parse(text).provenance as Evidence | undefined
  ensure(pack.entries.size === paths.length + 1)
  const images: Images = {}
  for (const file of paths) {
    const data = await pack.get(file)
    verifyImage(data)
    ensure(hashes?.[file] === hash(data))
    images[file] = data
  }
  checkChanges(baseline.catalog, catalog, false)
  for (const file of Object.keys(baseline.images)) ensure(images[file], '内置图片缺失')
  if (evidence) evidenceCheck(evidence, version, catalog, images)
  const state = { catalog, images, evidence, version, digest }
  ensure(hash(bundle(version, state).clean) === hash(bytes), '目录指纹、图片或压缩格式不一致')
  return state
}
export function checkCandidate(
  before: Previous & { version: string; digest: string },
  after: Awaited<ReturnType<typeof inspect>>,
) {
  checkChanges(before.catalog, after.catalog)
  ensure(versionNumber(after.version) >= versionNumber(before.version), '游戏版本回退')
  for (const file of Object.keys(before.images)) ensure(after.images[file], '已发布图片缺失')
  if (after.digest === before.digest) return
  const evidence = after.evidence
  ensure(evidence && evidence.base === before.digest, '候选来源的上一版本不符')
  for (const x of Object.values(after.catalog)) {
    if (x.sig && before.catalog[x.id]?.sig !== x.sig)
      ensure(evidence.matches[x.id] === x.sig, '缺少专武匹配证据')
  }
  for (const [file, data] of Object.entries(after.images)) {
    if (before.images[file] && hash(before.images[file]) === hash(data)) continue
    const p = evidence.pictures[file]
    ensure(p && p.commit === evidence.plan[p.repo], '图片与固定提交不符')
  }
}
