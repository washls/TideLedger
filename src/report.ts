import { avg } from './math'
import { streaks, intervals, upAvg } from './stats'
import { label } from './model'
import { artURL } from './materialRuntime'
import { cat, percent, day, dec, bound, type Data } from './common'
// Draw only presentation fields. No UID, file paths or sync details enter the canvas.
export async function drawReport(data: Data, demo: boolean) {
  const c = document.createElement('canvas'),
    g = c.getContext('2d')!
  const rows = data.gold.slice(-48).reverse(),
    stats = streaks(data.list.flatMap((g) => g.golds))
  c.width = 1000
  c.height = 568 + 84 * data.list.length + 86 * rows.length
  const text = (s: string, x: number, y: number, size = 24, color = '#edf0f3', max = 900) => {
    g.fillStyle = color
    g.font = '500 ' + size + 'px "Microsoft YaHei UI", sans-serif'
    g.fillText(s, x, y, max)
  }
  const accent = '#ebcd97',
    dim = '#aeb6c1'
  g.fillStyle = '#13171d'
  g.fillRect(0, 0, c.width, c.height)
  text('潮迹    /    唤取报告', 54, 80, 40, accent)
  text(demo ? '演示数据' : '已隐藏 UID', 748, 77, 24, dim)
  text(day(data.rows[0].time) + '   至   ' + day(data.rows.at(-1)!.time), 56, 133, 24, dim)
  const values = [
    ['累计唤取', String(data.rows.length)],
    ['五星数量', String(data.gold.length)],
    ['出金均耗', dec(avg(intervals(data.gold)))],
    ['小保底不歪', percent(stats.percent)],
    ['限定均耗', dec(upAvg(data.gold))],
  ]
  values.forEach(([k, v], i) => {
    text(k, 56 + 182 * i, 210, 22, dim)
    text(v, 55 + 182 * i, 265, 38, accent)
  })
  text('各池进度', 56, 350, 30)
  let y = 415
  for (const v of data.list) {
    text(label(v.k), 56, y, 24, '#edf0f3', 260)
    text('共 ' + v.total + ' 抽', 324, y, 22, dim)
    g.fillStyle = '#383f48'
    g.fillRect(496, y - 15, 270, 6)
    g.fillStyle = accent
    g.fillRect(496, y - 15, Math.min(1, v.pity / v.limit) * 270, 6)
    text((v.low ? '≥' : '') + v.pity + ' / ' + v.limit, 802, y, 24, accent)
    y += 84
  }
  text('最近五星  ·  ' + rows.length + ' 条', 56, y, 30)
  y += 84
  for (const r of rows) {
    const src = cat[r.id]?.icon
    if (src) {
      const img = new Image()
      img.src = artURL(src)
      try {
        await img.decode()
        g.drawImage(img, 48, y - 49, 65, 65)
      } catch {}
    }
    text(r.name, 135, y, 24, '#edf0f3', 234)
    text(label(r.k), 378, y, 21, dim, 173)
    text(r.outcome, 567, y, 21, accent, 112)
    text(day(r.time), 690, y, 20, dim)
    text(bound(r) + ' 抽', 850, y, 23, accent)
    y += 86
  }
  text('≥ 表示记录仅可确认下限。平均抽数只计完整区间。', 56, c.height - 32, 20, dim)
  return c.toDataURL('image/png')
}
