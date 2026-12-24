import { avg, percentile } from './math'
import { isEvent, isWeapon } from './model'
import { comparable, intervals, isTarget, streaks, upAvg, type analyze, type Row } from './stats'

export type Reward = { row: Row; count: number; up: number }

// The ledger keeps China-server timestamps, so no conversion to the device's timezone.
// Sources and update instructions are listed in docs/开发说明.md.
const versions = [
  ['1.0', '2024-05-23'],
  ['1.1', '2024-06-28'],
  ['1.2', '2024-08-15'],
  ['1.3', '2024-09-29'],
  ['1.4', '2024-11-14'],
  ['2.0', '2025-01-02'],
  ['2.1', '2025-02-13'],
  ['2.2', '2025-03-27'],
  ['2.3', '2025-04-29'],
  ['2.4', '2025-06-12'],
  ['2.5', '2025-07-24'],
  ['2.6', '2025-08-28'],
  ['2.7', '2025-10-09'],
  ['2.8', '2025-11-20'],
  ['3.0', '2025-12-25'],
  ['3.1', '2026-02-05'],
  ['3.2', '2026-03-19'],
  ['3.3', '2026-04-30'],
  ['3.4', '2026-06-08'],
  ['3.5', '2026-07-10'],
  ['3.6', '2026-08-20'],
  ['3.7', '2026-09-30'],
  ['3.8', '2026-11-12'],
  ['4.0', '2026-12-22'],
] as const
const coveredThrough = '2027-02-01'

// Only label a four-star UP when its specific pool, ID and time match a known banner.
type Banner = [start: string, end: string, characters: string[], weapons: string[]]
const winterCharacters = ['1202', '1204', '1504']
const winterWeapons = ['21010024', '21020044', '21050044']
const eventBanners: Banner[] = [
  [
    '2026-09-30',
    '2026-10-22 10:00',
    ['1307', '1601', '1106'],
    ['21050084', '21020044', '21010044'],
  ],
  [
    '2026-10-22 10:00',
    '2026-11-11 12:00',
    ['1504', '1602', '1202'],
    ['21020024', '21030084', '21040044'],
  ],
  [
    '2026-11-12',
    '2026-12-03 10:00',
    ['1106', '1403', '1402'],
    ['21030024', '21040084', '21050064'],
  ],
  [
    '2026-12-03 10:00',
    '2026-12-21 12:00',
    ['1602', '1103', '1303'],
    ['21020044', '21050024', '21040064'],
  ],
  ['2026-12-22', '2027-01-14 10:00', winterCharacters, winterWeapons],
]
const memoryBanners: Banner[] = [
  [
    '2026-07-10',
    '2026-08-19 12:00',
    ['1307', '1102', '1402'],
    ['21010044', '21050024', '21020084'],
  ],
  [
    '2026-11-12',
    '2026-12-21 12:00',
    ['1102', '1602', '1202'],
    ['21020044', '21050024', '21050044'],
  ],
]
const collabBanners: Banner[] = [
  [
    '2026-06-08',
    '2026-07-09 12:00',
    ['1504', '1106', '1601'],
    ['21030084', '21030024', '21050084'],
  ],
  ['2026-12-22', '2027-02-01 12:00', winterCharacters, winterWeapons],
]

function featuredFour(r: Row) {
  let schedule: Banner[]
  if (r.pool === 1 || r.pool === 2) schedule = eventBanners
  else if (r.pool === 12 || r.pool === 13) schedule = memoryBanners
  else if ((r.pool === 10 || r.pool === 11) && r.topic === '边缘幻梦') schedule = collabBanners
  else return false
  const banner = schedule.find(([start, end]) => r.time >= start && r.time < end)
  return !!banner && banner[isEvent(r.pool) ? 2 : 3].includes(r.id)
}

function rewards(rows: Row[]) {
  const items = new Map<string, Reward>()
  let limited = 0,
    standard = 0,
    pending = 0,
    four = 0
  for (const row of rows) {
    if (row.star < 4) continue
    const up = row.star === 5 ? isTarget(row) : featuredFour(row)
    if (row.star === 4) four++
    else if (up) limited++
    else if (row.outcome === '待确认') pending++
    else standard++
    const key = row.star + '/' + row.kind + '/' + row.id
    const item = items.get(key) ?? { row, count: 0, up: 0 }
    item.row = row
    item.count++
    if (up) item.up++
    items.set(key, item)
  }
  const cards = [...items.values()].sort(
    (a, b) =>
      b.row.star - a.row.star ||
      Number(b.up > 0) - Number(a.up > 0) ||
      (a.row.star === 4 ? b.count - a.count : 0) ||
      b.row.no - a.row.no,
  )
  return { limited, standard, pending, five: limited + standard + pending, four, cards }
}

export function versionSummaries(rows: Row[]) {
  const buckets = versions.map((): Row[] => [])
  let unassigned = 0
  let index = 0
  // analyze() returns rows in chronological order. Advance at each inclusive start date.
  for (const row of rows) {
    if (!isEvent(row.pool) && !isWeapon(row.pool)) continue
    const date = row.time.slice(0, 10)
    if (date < versions[0][1] || date > coveredThrough) {
      unassigned++
      continue
    }
    while (index + 1 < versions.length && date >= versions[index + 1][1]) index++
    buckets[index].push(row)
  }
  const entries = versions
    .map(([version, start], i) => ({
      version,
      start,
      total: buckets[i].length,
      ...rewards(buckets[i]),
    }))
    .reverse()
  return {
    recent: entries.slice(0, 3),
    earlier: entries.slice(3).filter((v) => v.total > 0),
    unassigned,
  }
}

export function pullSummary(d: ReturnType<typeof analyze>) {
  const samples = d.list.filter(comparable).flatMap((g) => intervals(g.golds))
  const rank = percentile(samples)
  const streak = streaks(d.list.flatMap((g) => g.golds))
  const costs = d.gold.filter((r) => isWeapon(r.pool) && isTarget(r) && r.full)
  const known = intervals(d.gold)
  const tags: string[] = []
  if (known.length) tags.push('最快 ' + known.reduce((a, b) => Math.min(a, b)) + ' 抽出金')
  if (streak.maxW > 1) tags.push('角色 ' + streak.maxW + ' 连 UP')
  if (streak.maxL > 1) tags.push('角色 ' + streak.maxL + ' 连歪')
  return {
    rank,
    samples: samples.length,
    tags,
    average: avg(known),
    winRate: streak.percent,
    character: upAvg(d.gold),
    weapon: avg(costs.map((r) => r.cost)),
    golds: rewards(d.gold),
  }
}
