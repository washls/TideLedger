import assert from 'node:assert/strict'

export const origin = 'https://github.com/juliy819/wuwa-gacha-tool-resources/releases/'
export const sourceURL = origin + 'latest/download/resource-manifest.json'

// The probe and full audit must agree on which upstream release can be used.
export function validateSource(m: Record<string, any>, maxPack: number, digestPattern: RegExp) {
  const tag = String(m.archive_url).split('/').at(-2)
  assert(
    m.schema === 1 &&
      tag &&
      /^resources-\d{4}\.\d{2}\.\d{2}-[a-f0-9]{8}$/.test(tag) &&
      typeof m.archive_sha256 === 'string' &&
      digestPattern.test(m.archive_sha256) &&
      typeof m.catalog_sha256 === 'string' &&
      digestPattern.test(m.catalog_sha256) &&
      tag.endsWith(m.catalog_sha256.slice(0, 8)) &&
      m.archive_url === origin + 'download/' + tag + '/resource-pack.zip' &&
      Number.isSafeInteger(m.archive_size) &&
      m.archive_size > 22 &&
      m.archive_size <= maxPack,
    'Invalid upstream release metadata',
  )
  return { tag, hash: m.archive_sha256 as string }
}
