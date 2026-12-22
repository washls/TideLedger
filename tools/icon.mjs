import fs from 'node:fs'
import { PNG } from 'pngjs'
import { Data } from 'resedit'

// Both builds set their own output directory. Always resolve the master next to this script.
const art = PNG.sync.read(fs.readFileSync(new URL('./tide-icon.png', import.meta.url)))
if (art.width !== art.height || art.width < 256) throw Error('图标原图应为至少 256 像素的正方形')

// Average the entire source footprint so fine lines stay legible down to taskbar size.
function raster(size) {
  const image = new PNG({ width: size, height: size })
  const scale = art.width / size
  const radius = size * 0.2
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const sums = [0, 0, 0, 0]
      const right = (x + 1) * scale, bottom = (y + 1) * scale
      for (let sy = Math.floor(y * scale); sy < bottom && sy < art.height; sy++) {
        const height = Math.min(sy + 1, bottom) - Math.max(sy, y * scale)
        for (let sx = Math.floor(x * scale); sx < right && sx < art.width; sx++) {
          const area = height * (Math.min(sx + 1, right) - Math.max(sx, x * scale))
          const i = (sy * art.width + sx) * 4
          const weight = art.data[i + 3] * area
          for (let c = 0; c < 3; c++) sums[c] += art.data[i + c] * weight
          sums[3] += weight
        }
      }
      const edge = (p) => Math.max(0, radius - Math.min(p + 0.5, size - p - 0.5))
      const mask = Math.max(0, Math.min(1, radius + 0.5 - Math.hypot(edge(x), edge(y))))
      const i = (y * size + x) * 4
      for (let c = 0; c < 3; c++) image.data[i + c] = Math.round(sums[c] / (sums[3] || 1))
      image.data[i + 3] = Math.round((sums[3] * mask) / (scale * scale))
    }
  }
  return PNG.sync.write(image)
}

fs.mkdirSync('_work', { recursive: true })
fs.mkdirSync('app', { recursive: true })
const ico = new Data.IconFile()
for (const size of [16, 20, 24, 32, 40, 48, 64, 96, 128, 256]) {
  const png = raster(size)
  if (size === 256) fs.writeFileSync('app/icon.png', png)
  ico.icons.push({ data: new Data.RawIconItem(png, size, size, 32) })
}
fs.writeFileSync('_work/tide.ico', Buffer.from(ico.generate()))
