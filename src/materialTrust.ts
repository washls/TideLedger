import { bad, pin, footer, verifyProof, type Proof, type CachedSeal } from './materialProof'
import { decoder, ensure, maxPack, memoryPack, sha, type Reader } from './materialZip'
import { permanentIds, type Catalog } from './model'

export {
  pin,
  repo,
  scope,
  footer,
  channel,
  feed,
  signedFile,
  ttl,
  verifyProof,
  type Proof,
  type Seal,
} from './materialProof'
export function checkFloor(next: CachedSeal, head?: CachedSeal) {
  ensure(
    !head ||
      (next.scope === head.scope &&
        (next.serial > head.serial ||
          (next.serial === head.serial &&
            next.catalog === head.catalog &&
            next.archive === head.archive))),
    '素材版本较旧或编号冲突，已阻止回退',
  )
}
const rovers = new Set(['1309', '1310', '1406', '1408', '1501', '1502', '1604', '1605'])
export function checkChanges(old: Catalog, next: Catalog, cap = true, legacy = false) {
  let renamed = 0,
    added = 0
  for (const prev of Object.values(old)) {
    const item = next[prev.id]
    ensure(
      item &&
        item.kind === prev.kind &&
        item.star === prev.star &&
        (prev.weaponType === undefined || item.weaponType === prev.weaponType),
      '素材删除、类型或星级异常，已拒绝更新',
    )
    ensure(
      prev.sig === item.sig || (!prev.sig && item.kind === '角色' && (!legacy || !prev.portrait)),
      '素材专武关联发生变化，已拒绝更新',
    )
    if (prev.name !== item.name) renamed++
  }
  for (const item of Object.values(next)) {
    if (!old[item.id]) added++
    // Historical pairs lack type metadata. Only a new v2 association requires both types.
    if (legacy || !item.sig || item.sig === old[item.id]?.sig) continue
    const weapon = next[item.sig]
    ensure(
      item.kind === '角色' &&
        item.star === 5 &&
        !permanentIds.has(item.id) &&
        !rovers.has(item.id) &&
        !item.name.startsWith('漂泊者') &&
        weapon?.kind === '武器' &&
        weapon.star === 5 &&
        !/^(?:210[1-5]00[14]5$|21020046$|8008)/.test(weapon.id) &&
        !weapon.name.startsWith('投影') &&
        item.weaponType !== undefined &&
        item.weaponType === weapon.weaponType,
      '素材专武关联不符合条件，已拒绝更新',
    )
  }
  if (cap)
    ensure(
      renamed <= Math.max(5, Math.ceil(Object.keys(old).length * 0.1)) &&
        added <= Math.max(24, Math.ceil(Object.keys(old).length * 0.25)),
      '素材批量变更异常，已拒绝更新',
    )
}
// A signed offline ZIP carries the detached envelope in its EOCD comment.
// No compressed data is parsed until the signature and whole ZIP hash are checked.
export async function unpackSigned(source: Reader, key = pin, fresh = true) {
  ensure(Number.isSafeInteger(source.size) && source.size >= 35 && source.size <= maxPack)
  const tail = String.fromCharCode(...(await source.read(source.size - 13, 13)))
  ensure(/^[0-9a-f]{8}$/.test(tail.slice(0, 8)) && tail.slice(8) === footer, bad)
  const length = parseInt(tail.slice(0, 8), 16)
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
