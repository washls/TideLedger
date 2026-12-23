import { inflateSync } from 'fflate'

export const MiB = 1024 * 1024
export const maxPack = 64 * MiB
export const imagePath = /^(icons|portraits)\/[1-9]\d{0,14}\.webp$/
export const digestPattern = /^[0-9a-f]{64}$/
export const decoder = new TextDecoder('utf-8', { fatal: true })
export const encoder = new TextEncoder()
export function ensure(ok: unknown, msg = '素材格式或完整性校验失败'): asserts ok {
  if (!ok) throw new Error(msg)
}
export async function sha(bytes: Uint8Array) {
  return Array.from(
    new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>)),
    (n) => n.toString(16).padStart(2, '0'),
  ).join('')
}
const crcTable = Uint32Array.from({ length: 256 }, (_, i) => {
  for (let j = 0; j < 8; j++) i = (i >>> 1) ^ (i & 1 ? 0xedb88320 : 0)
  return i
})
export function crc32(bytes: Uint8Array) {
  let value = -1
  for (let i = 0; i < bytes.length; i++) value = (value >>> 8) ^ crcTable[(value ^ bytes[i]) & 255]
  return ~value >>> 0
}
const view = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength)
const tag = (b: Uint8Array, offset: number) =>
  String.fromCharCode(...b.subarray(offset, offset + 4))
export function verifyImage(b: Uint8Array) {
  ensure(b.length >= 26 && b.length <= 2 * MiB && tag(b, 0) === 'RIFF' && tag(b, 8) === 'WEBP')
  const d = view(b)
  ensure(d.getUint32(4, true) === b.length - 8)
  let w = 0,
    h = 0,
    frame = false,
    offset = 12
  while (offset + 8 <= b.length) {
    const type = tag(b, offset),
      size = d.getUint32(offset + 4, true),
      p = offset + 8
    ensure(p + size <= b.length)
    if (type === 'VP8X') {
      ensure(offset === 12 && size === 10 && !(b[p] & 2))
      w = (d.getUint32(p + 4, true) & 0xffffff) + 1
      h = (d.getUint32(p + 6, true) >>> 8) + 1
    } else if (type === 'VP8 ' || type === 'VP8L') {
      ensure(!frame && size >= 5)
      const l = type === 'VP8L'
      ensure(l ? b[p] === 47 : size >= 10 && b[p + 3] === 157 && b[p + 4] === 1 && b[p + 5] === 42)
      const x = l ? (d.getUint32(p + 1, true) & 16383) + 1 : d.getUint16(p + 6, true) & 16383
      const y = l
        ? ((d.getUint32(p + 1, true) >>> 14) & 16383) + 1
        : d.getUint16(p + 8, true) & 16383
      ensure(!w || (x === w && y === h))
      w = x
      h = y
      frame = true
    } else ensure(['ALPH', 'EXIF', 'XMP ', 'ICCP'].includes(type))
    offset = p + size + (size & 1)
  }
  ensure(
    offset === b.length && frame && w > 0 && h > 0 && w <= 4096 && h <= 4096 && w * h <= 8388608,
  )
}

export type Reader = { size: number; read: (offset: number, length: number) => Promise<Uint8Array> }
type Entry = {
  path: string
  name: string
  size: number
  crc: number
  packed: number
  offset: number
  method: number
  flags: number
}
// Never extract paths to disk. Only the catalog and numeric WebP members are accepted.
// Read the central directory first so a full release can also serve as a delta.
export async function openPack(source: Reader) {
  const total = source.size
  ensure(Number.isSafeInteger(total) && total >= 22 && total <= maxPack, '素材包过大或不完整')
  const read = async (start: number, size: number) => {
    ensure(start >= 0 && size > 0 && start + size <= total && size <= 3 * MiB)
    const bytes = await source.read(start, size)
    ensure(bytes.length === size)
    return bytes
  }
  const end = view(await read(total - 22, 22))
  ensure(
    end.getUint32(0, true) === 0x06054b50 && !end.getUint32(4, true) && !end.getUint16(20, true),
  )
  const count = end.getUint16(10, true),
    start = end.getUint32(16, true),
    length = end.getUint32(12, true)
  ensure(
    count > 0 &&
      count <= 4096 &&
      count === end.getUint16(8, true) &&
      start + length === total - 22 &&
      length <= MiB,
  )
  const central = await read(start, length),
    cd = view(central),
    entries = new Map<string, Entry>()
  let pos = 0,
    expanded = 0
  const all: Entry[] = []
  for (let i = 0; i < count; i++) {
    ensure(pos + 46 <= length && cd.getUint32(pos, true) === 0x02014b50)
    const u = (n: number) => cd.getUint16(pos + n, true),
      l = (n: number) => cd.getUint32(pos + n, true)
    const flags = u(8),
      method = u(10),
      crc = l(16),
      packed = l(20),
      size = l(24),
      len = u(28),
      offset = l(42)
    ensure(!(flags & ~0x80e) && (method === 8 || method === 0) && !u(34) && l(38) >>> 28 !== 10)
    ensure(
      len > 0 &&
        len <= 100 &&
        pos + 46 + len <= length &&
        packed <= 2 * MiB + 4096 &&
        size <= 2 * MiB,
    )
    const name = decoder.decode(central.subarray(pos + 46, pos + 46 + len))
    ensure(name.length === len)
    pos += 46 + len + u(30) + u(32)
    const path = name.replace(/^resource-pack\//, '')
    const ent = { path, name, flags, method, crc, packed, size, offset }
    all.push(ent)
    if (
      ['resource-pack/', 'icons/', 'portraits/'].includes(name) ||
      ['icons/', 'portraits/'].includes(path)
    ) {
      ensure(size === 0)
      continue
    }
    ensure(path === 'catalog.json' || imagePath.test(path), '素材包含未允许的文件路径')
    ensure(size > 0 && packed > 0 && size <= packed * 128 && !entries.has(path))
    expanded += size
    ensure(expanded <= maxPack)
    entries.set(path, ent)
  }
  ensure(pos === length && entries.has('catalog.json'))
  all.sort((a, b) => a.offset - b.offset)
  const bounds = new Map<number, number>()
  all.forEach((e, i) => {
    const next = all[i + 1]?.offset ?? start
    ensure(e.offset + 30 + e.name.length + e.packed <= next)
    bounds.set(e.offset, next)
  })
  async function get(key: string) {
    const e = entries.get(key)
    ensure(e)
    const min = 30 + e.name.length,
      bound = bounds.get(e.offset)!
    const raw = await read(e.offset, Math.min(bound - e.offset, min + e.packed + 4096))
    const header = view(raw)
    ensure(
      header.getUint32(0, true) === 0x04034b50 &&
        header.getUint16(6, true) === e.flags &&
        header.getUint16(8, true) === e.method &&
        header.getUint16(26, true) === e.name.length &&
        decoder.decode(raw.subarray(30, min)) === e.name,
    )
    const p = min + header.getUint16(28, true)
    ensure(p + e.packed <= raw.length)
    const part = raw.subarray(p, p + e.packed)
    const bytes = e.method === 0 ? part : inflateSync(part, { out: new Uint8Array(e.size + 1) })
    ensure(bytes.length === e.size && crc32(bytes) === e.crc)
    return bytes
  }
  return { entries, get }
}
export function memoryPack(bytes: Uint8Array): Reader {
  return { size: bytes.length, read: async (start, n) => bytes.subarray(start, start + n) }
}
