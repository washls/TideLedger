import pinned from './materialKey.json'
import {
  decoder,
  encoder,
  digestPattern,
  ensure,
  maxPack,
  memoryPack,
  MiB,
  sha,
  type Reader,
} from './materialZip'
import type { Catalog } from './model'

export const pin = pinned.spki
export const repo = 'https://github.com/washls/TideLedger/releases/'
export const channel = 'tide-materials-v1/'
export const feed = repo + 'download/' + channel + 'tide-manifest.json'
export const signedFile = /^tide-materials-v1\/tide-(?:delta-)?[0-9a-f]{64}\.zip$/
export type Proof = { payload: string; signature: string }
export type Seal = {
  scope: 'TideLedger/materials/v1'
  serial: number
  expires: number
  catalog: string
  archive: string
  size: number
  delta?: { from: string; hash: string; size: number }
}
export const ttl = 30 * 86400000
const bad = '素材签名缺失或不可信，已拒绝更新'
function bytes(input: string) {
  return Uint8Array.from(atob(input), (c) => c.charCodeAt(0))
}
// No URLs, key IDs or algorithms are selected by the submitted file.
export async function verifyProof(proof: Proof, key = pin, fresh = true): Promise<Seal> {
  let m: Seal
  try {
    ensure(
      typeof proof.payload === 'string' &&
        proof.payload.length <= 8192 &&
        typeof proof.signature === 'string' &&
        /^[A-Za-z0-9+/]{86}==$/.test(proof.signature),
    )
    const publicKey = await crypto.subtle.importKey(
      'spki',
      bytes(key),
      { name: 'ECDSA', namedCurve: 'P-256' },
      false,
      ['verify'],
    )
    ensure(
      await crypto.subtle.verify(
        { name: 'ECDSA', hash: 'SHA-256' },
        publicKey,
        bytes(proof.signature),
        encoder.encode(proof.payload),
      ),
    )
    m = JSON.parse(proof.payload)
    ensure(
      m.scope === 'TideLedger/materials/v1' &&
        Number.isSafeInteger(m.serial) &&
        m.serial > 0 &&
        Number.isSafeInteger(m.expires) &&
        m.expires > m.serial &&
        m.expires - m.serial <= ttl &&
        Number.isSafeInteger(m.size) &&
        m.size >= 22 &&
        m.size <= maxPack &&
        digestPattern.test(m.archive) &&
        digestPattern.test(m.catalog),
    )
    if (m.delta !== undefined)
      ensure(
        digestPattern.test(m.delta.from) &&
          digestPattern.test(m.delta.hash) &&
          Number.isSafeInteger(m.delta.size) &&
          m.delta.size >= 22 &&
          m.delta.size < 3 * MiB,
      )
  } catch {
    throw Error(bad)
  }
  if (fresh)
    ensure(
      m.serial <= Date.now() + 300000 && m.expires > Date.now(),
      '素材签名已过期或尚未生效，请核对系统时间',
    )
  return m
}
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
