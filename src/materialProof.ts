// No archive or UI dependencies. The hourly Node 24 check uses the client verifier directly.
import pinned from './materialKey.json' with { type: 'json' }

export const MiB = 1024 * 1024
export const maxPack = 64 * MiB
export const digestPattern = /^[0-9a-f]{64}$/
export const decoder = new TextDecoder('utf-8', { fatal: true })
export const encoder = new TextEncoder()
export function ensure(ok: unknown, msg = '素材格式或完整性校验失败'): asserts ok {
  if (!ok) throw new Error(msg)
}

export const pin = pinned.spki
export const repo = 'https://github.com/washls/TideLedger/releases/'
export const scope = 'TideLedger/materials/v2'
export const footer = 'TIDE2'
export const channel = 'tide-materials-v2/'
export const feed = repo + 'download/' + channel + 'tide-manifest.json'
export const signedFile = /^tide-materials-v2\/tide-(?:delta-)?[0-9a-f]{64}\.zip$/
export type Proof = { payload: string; signature: string }
export type Seal = {
  scope: typeof scope
  serial: number
  expires: number
  source: string
  sourcePlan?: {
    version: string
    opensAt: number
    url: string
    data: string
    webp?: string
    png?: string
    rules: number
  }
  pending?: number
  catalog: string
  archive: string
  size: number
  delta?: { from: string; hash: string; size: number }
}
export type CachedSeal =
  | Seal
  | (Omit<Seal, 'scope' | 'source'> & { scope: 'TideLedger/materials/v1'; source?: string })
export const ttl = 30 * 86400000
export const bad = '素材签名缺失或不可信，已拒绝更新'
function bytes(input: string) {
  return Uint8Array.from(atob(input), (c) => c.charCodeAt(0))
}
const digest = (value: unknown) => typeof value === 'string' && digestPattern.test(value)
// Only an already-installed snapshot may use v1. Remote and offline installs use verifyProof.
export async function verifyCachedProof(proof: Proof, key = pin): Promise<CachedSeal> {
  let m: CachedSeal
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
      (m.scope === scope || m.scope === 'TideLedger/materials/v1') &&
        Number.isSafeInteger(m.serial) &&
        m.serial > 0 &&
        Number.isSafeInteger(m.expires) &&
        m.expires > m.serial &&
        m.expires - m.serial <= ttl &&
        Number.isSafeInteger(m.size) &&
        m.size >= 22 &&
        m.size <= maxPack &&
        ((m.scope !== scope && m.source === undefined) || digest(m.source)) &&
        digest(m.archive) &&
        digest(m.catalog),
    )
    if (m.delta !== undefined)
      ensure(
        digest(m.delta.from) &&
          digest(m.delta.hash) &&
          Number.isSafeInteger(m.delta.size) &&
          m.delta.size >= 22 &&
          m.delta.size < 3 * MiB,
      )
  } catch {
    throw Error(bad)
  }
  return m
}
export async function verifyProof(proof: Proof, key = pin, fresh = true): Promise<Seal> {
  const m = await verifyCachedProof(proof, key)
  ensure(m.scope === scope, bad)
  if (fresh)
    ensure(
      m.serial <= Date.now() + 300000 && m.expires > Date.now(),
      '素材签名已过期或尚未生效，请核对系统时间',
    )
  return m
}
