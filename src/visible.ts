import { check, normalize, uidOK, type Archive, type Catalog, type Draw, type Item, pools } from './model'

export type TablePage = { pool: number; page: number; total: number; rows: Draw[] }
export type TableReview = { pool: number; total: number; pages: number; rows: Draw[]; pending: number }

export function parseTable(raw: string, cat: Catalog): TablePage {
  const [header, ...data] = raw.trim().split(/\r?\n/)
  check(/^\d{1,2} \d{1,4} \d{1,4}$/.test(header), '页码无法确认，请保持记录页完整可见')
  const [pool, page, total] = header.split(' ').map(Number)
  check(pool > 0 && pool < pools.length && page > 0 && page <= total, '卡池或页码无法确认')
  check(
    data.length > 0 && data.length <= 5 && (page === total || data.length === 5),
    '此页识别不完整，请保持页面静止后重试',
  )
  const rows = data.map((line) => {
    const m = line.match(/^(\d+) (20\d\d-\d\d-\d\d \d\d:\d\d:\d\d)$/)
    check(m && cat[m[1]], '未识别物品或时间，请重新读取')
    const { id, name, star, kind } = cat[m[1]]
    const d = normalize({ id, name, star, kind, time: m[2], pool })
    check(
      d.time.slice(0, 10) >= '2024-05-22' &&
        Date.parse(d.time.replace(' ', 'T') + '+08:00') < Date.now() + 86400000,
      '唤取日期异常，请重新读取',
    )
    return d
  })
  for (let i = 1; i < rows.length; i++)
    check(rows[i - 1].time >= rows[i].time, '同页时间顺序不正确，请重新读取')
  return { pool, page, total, rows }
}
export function appendPage(batch: TablePage[], next: TablePage) {
  const first = batch[0],
    last = batch.at(-1)
  check(
    !first || (first.pool === next.pool && first.total === next.total),
    '卡池或总页数变了，请返回原卡池，或清空预览重新读取',
  )
  const existing = batch[next.page - 1]
  if (existing) {
    check(
      existing.rows.length === next.rows.length &&
        existing.rows.every((d, i) => next.rows[i].id === d.id && next.rows[i].time === d.time),
      '同一页内容发生变化，请清空预览后重新读取',
    )
    return false
  }
  check(next.page === batch.length + 1, '请先打开第 ' + (batch.length + 1) + ' 页，避免漏记')
  check(!last || last.rows.at(-1)!.time >= next.rows[0].time, '跨页时间顺序不一致，请重新读取')
  batch.push(next)
  return true
}
export function review(batch: TablePage[]): TableReview {
  check(batch.length, '尚未识别到记录页')
  const { pool, total } = batch[0],
    rows = batch.flatMap((x) => x.rows)
  let pending = 0
  if (batch.length < total) {
    const tail = rows.at(-1)!.time
    for (let i = rows.length - 1; i >= 0 && rows[i].time === tail; i--) pending++
    // A full ten-pull at the boundary is self-contained. Otherwise wait for an older timestamp.
    if (pending === 10) pending = 0
  }
  return { pool, total, pages: batch.length, rows, pending }
}
export function tableBook(batch: TablePage[], uid: string): Archive {
  check(typeof uid === 'string' && uidOK(uid) && uid.startsWith('1'), '请核对国服数字 UID')
  const { rows, pending } = review(batch)
  const draws = rows.slice(0, rows.length - pending).reverse()
  check(draws.length, '这页的同秒记录可能跨页，请继续读取下一页')
  return { format: 'TideLedger', version: 1, uid, draws, complete: [] }
}
export const catalogInput = (cat: Catalog) =>
  Object.values(cat)
    .map((x: Item) => x.id + '\t' + x.name)
    .join('\n')
