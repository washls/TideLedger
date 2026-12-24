import { bad, pin, verifyProof, type Proof, type Seal } from './materialProof'
import { decoder, ensure, maxPack, memoryPack, sha, type Reader } from './materialZip'
import type { Catalog } from './model'

export {
  pin,
  repo,
  channel,
  feed,
  signedFile,
  ttl,
  verifyProof,
  type Proof,
  type Seal,
} from './materialProof'
export function checkFloor(next: Seal, head?: Seal) {
  ensure(
    !head ||
      next.serial > head.serial ||
      (next.serial === head.serial &&
        next.catalog === head.catalog &&
        next.archive === head.archive),
    '素材版本较旧或编号冲突，已阻止回退',
  )
}
export function checkChanges(old: Catalog, next: Catalog, cap = true) {
  let renamed = 0,
    added = 0
  for (const prev of Object.values(old)) {
    const item = next[prev.id]
    ensure(
      item && item.kind === prev.kind && item.star === prev.star,
      '素材删除、类型或星级异常，需人工审核',
    )
    ensure(
      prev.sig === item.sig || (!prev.sig && !prev.portrait && item.kind === '角色'),
      '素材专武关联发生变化，需人工审核',
    )
    if (prev.name !== item.name) renamed++
  }
  for (const key of Object.keys(next)) if (!old[key]) added++
  if (cap)
    ensure(
      renamed <= Math.max(5, Math.ceil(Object.keys(old).length * 0.1)) &&
        added <= Math.max(24, Math.ceil(Object.keys(old).length * 0.25)),
      '素材批量变更，需人工审核',
    )
}
// A signed offline ZIP carries the detached envelope in its EOCD comment.
// No compressed data is parsed until the signature and whole ZIP hash are checked.
export async function unpackSigned(source: Reader, key = pin, fresh = true) {
  ensure(Number.isSafeInteger(source.size) && source.size >= 35 && source.size <= maxPack)
  const footer = String.fromCharCode(...(await source.read(source.size - 13, 13)))
  ensure(/^[0-9a-f]{8}TIDE1$/.test(footer), bad)
  const length = parseInt(footer.slice(0, 8), 16)
  ensure(length > 0 && length < 16384 && length + 35 <= source.size, bad)
  const pos = source.size - 13 - length
  let proof: Proof
  try {
    proof = JSON.parse(decoder.decode(await source.read(pos, length)))
  } catch {
    throw Error(bad)
  }
  const seal = await verifyProof(proof, key, fresh)
  ensure(pos === seal.size)
  const data = new Uint8Array(await source.read(0, pos))
  ensure(data.length === pos && new DataView(data.buffer).getUint16(pos - 2, true) === length + 13)
  data.fill(0, pos - 2)
  ensure((await sha(data)) === seal.archive, '素材包摘要不符，已拒绝导入')
  return { proof, seal, source: memoryPack(data) }
}
