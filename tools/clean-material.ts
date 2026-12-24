import sharp from 'sharp'
import { ensure, verifyImage } from '../src/materialZip'
// The encoder only receives raw RGBA pixels, never the original container or metadata.
export async function cleanImage(b: Uint8Array, format: 'webp' | 'png' = 'webp') {
  if (format === 'webp') verifyImage(b)
  else {
    ensure(
      b.length >= 33 &&
        b.length <= 8 * 1024 * 1024 &&
        Buffer.from(b.subarray(0, 8)).toString('hex') === '89504e470d0a1a0a',
    )
    // Some libpng builds silently decode just the default frame of an APNG.
    const view = new DataView(b.buffer, b.byteOffset, b.length)
    for (let i = 8; i < b.length; ) {
      ensure(i + 12 <= b.length && view.getUint32(i + 4) !== 0x6163544c)
      i += 12 + view.getUint32(i)
      ensure(i <= b.length)
    }
  }
  const decoder = sharp(b, { limitInputPixels: 8388608, failOn: 'warning', sequentialRead: true })
  const info = await decoder.metadata()
  ensure(
    info.format === format &&
      info.width <= 4096 &&
      info.height <= 4096 &&
      (!info.pages || info.pages === 1),
  )
  const { data, info: frame } = await decoder
    .toColourspace('srgb')
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true })
  ensure(frame.channels === 4 && frame.width === info.width && frame.height === info.height)
  let visible = false
  for (let i = 3; i < data.length; i += 4)
    if (data[i]) {
      visible = true
      break
    }
  ensure(visible, '图片完全透明')
  const next = await sharp(data, { raw: { width: frame.width, height: frame.height, channels: 4 } })
    .webp({ lossless: true, effort: 4 })
    .toBuffer()
  verifyImage(next)
  const meta = await sharp(next).metadata()
  ensure(
    meta.width === frame.width && meta.height === frame.height && (!meta.pages || meta.pages === 1),
  )
  return next
}
