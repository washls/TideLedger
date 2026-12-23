import sharp from 'sharp'
import { ensure, verifyImage } from '../src/materialZip'
// The encoder only receives raw RGBA pixels, never the original container or metadata.
export async function cleanImage(b: Uint8Array) {
  verifyImage(b)
  const decoder = sharp(b, { limitInputPixels: 8388608, failOn: 'warning', sequentialRead: true })
  const info = await decoder.metadata()
  ensure(info.format === 'webp' && (!info.pages || info.pages === 1))
  const { data, info: frame } = await decoder
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true })
  const next = await sharp(data, { raw: { width: frame.width, height: frame.height, channels: 4 } })
    .webp({ lossless: true, effort: 4 })
    .toBuffer()
  verifyImage(next)
  return next
}
