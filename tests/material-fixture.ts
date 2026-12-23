import { zipSync } from 'fflate'
import { createHash, generateKeyPairSync, sign } from 'node:crypto'
import { readFileSync } from 'node:fs'
import path from 'node:path'
export const hex = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
// Ephemeral identity exists only in test processes and is never trusted by distributed builds.
const keys = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
export const mockPin = keys.publicKey.export({ type: 'spki', format: 'der' }).toString('base64')
let issued = Date.now() - 60000
export function issue(fields: Record<string, unknown>) {
  const payload = JSON.stringify(fields)
  const signature = sign('sha256', Buffer.from(payload), {
    key: keys.privateKey,
    dsaEncoding: 'ieee-p1363',
  }).toString('base64')
  return { payload, signature }
}
export function signedPack(
  body: Uint8Array,
  catalog: Uint8Array,
  extra: Record<string, unknown> = {},
) {
  const serial = ++issued
  const descriptor = {
    scope: 'TideLedger/materials/v1',
    serial,
    expires: serial + 86400000,
    archive: hex(body),
    catalog: hex(catalog),
    size: body.length,
    ...extra,
  }
  const manifest = issue(descriptor)
  const head = Buffer.from(body),
    proof = Buffer.from(JSON.stringify(manifest))
  head.writeUInt16LE(proof.length + 13, head.length - 2)
  const pack = new Uint8Array(
    Buffer.concat([head, proof, Buffer.from(proof.length.toString(16).padStart(8, '0') + 'TIDE1')]),
  )
  return { manifest, descriptor, pack }
}
export function materialFixture(root = 'assets', version = '4.1', image = '1108') {
  const data: Record<string, Uint8Array> = {
    'icons/9991.webp': readFileSync(path.join(root, 'icons', image + '.webp')),
    'icons/21099999.webp': readFileSync(path.join(root, 'icons/21010015.webp')),
    'portraits/9991.webp': readFileSync(path.join(root, 'portraits/1108.webp')),
  }
  const hash = createHash('sha256')
  for (const [key, value] of Object.entries(data)) hash.update(key + '\0').update(value)
  const json = {
    version,
    assets_sha256: hash.digest('hex'),
    file_sha256: Object.fromEntries(Object.entries(data).map(([p, b]) => [p, hex(b)])),
    resources: [
      ...Object.values(JSON.parse(readFileSync(path.join(root, 'catalog.json'), 'utf8'))).map(
        (v: any) => ({
          resource_id: v.id,
          resource_type: v.kind === '角色' ? 'role' : 'weapon',
          quality_level: v.star,
          name: v.name,
          signature_weapon_id: v.sig,
        }),
      ),
      {
        resource_type: 'role',
        resource_id: 9991,
        name: '测试新角色',
        quality_level: 5,
        signature_weapon_id: 21099999,
      },
      { resource_type: 'weapon', resource_id: 21099999, name: '测试新专武', quality_level: 5 },
    ],
    icons: { 9991: '9991.webp', 21099999: '21099999.webp' },
    portraits: { 9991: '9991.webp' },
    missing_assets: [],
  }
  const catalog = Buffer.from(JSON.stringify(json))
  const files = { 'catalog.json': catalog, ...data }
  const unsigned = zipSync(files, { level: 1 })
  return { json, data, files, unsigned, catalog, ...signedPack(unsigned, catalog) }
}
