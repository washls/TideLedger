import {
  type Draw,
  type Archive,
  type Catalog,
  key,
  isEvent,
  isWeapon,
  hard,
  permanentIds,
  sorted,
} from './model'
import { avg } from './math'
export type Outcome = '小保底' | '歪' | '大保底' | 'UP 未定' | 'UP 武器' | '待确认' | ''
export type Row = Draw & {
  no: number
  k: string
  interval: number
  known: boolean
  outcome: Outcome
  cost: number
  full: boolean
  loss?: Row
}
export type Pool = {
  k: string
  n: number
  total: number
  pity: number
  low: boolean
  limit: number
  guarantee: boolean | null
  golds: Row[]
  invalid: boolean
}
export const isTarget = (r: Row) => ['小保底', '大保底', 'UP 未定', 'UP 武器'].includes(r.outcome)
export const comparable = (g: Pool) => g.limit === 80 && !g.invalid && !g.k.includes('待确认')
export function analyze(b: Archive, catalog: Catalog = {}) {
  const groups = new Map<string, Pool>(),
    rows: Row[] = [],
    gold: Row[] = []
  let four = 0
  for (const d of b.draws) {
    const k = key(d),
      start = b.complete.includes(k),
      n = d.pool
    if (!groups.has(k))
      groups.set(k, {
        k,
        n,
        total: 0,
        pity: 0,
        low: !start,
        limit: hard(n),
        guarantee: start ? false : null,
        golds: [],
        invalid: false,
      })
    const g = groups.get(k)!
    g.total++
    g.pity++
    if (d.star === 4) four++
    const known = !g.low && g.pity <= g.limit && !k.includes('待确认-')
    const entry = catalog[d.id]
    const item = entry?.kind === d.kind && entry.star === d.star ? entry : undefined
    const r: Row = {
      ...d,
      name: item?.name ?? d.name,
      k,
      no: rows.length + 1,
      interval: g.pity,
      known,
      outcome: '',
      cost: g.pity,
      full: known,
    }
    rows.push(r)
    if (k.includes('待确认-') || g.pity > g.limit || (g.pity === g.limit && d.star !== 5))
      g.invalid = true
    if (d.star !== 5) continue
    if (isEvent(n)) {
      const prev = g.golds.at(-1)
      const up = d.up ?? (permanentIds.has(d.id) ? false : item?.sig ? true : undefined)
      if (up === false) {
        r.outcome = '歪'
        if (g.guarantee) {
          r.outcome = '待确认'
          g.invalid = true
        }
        g.guarantee = true
      } else if (up === true || g.guarantee) {
        r.outcome = g.guarantee == null ? 'UP 未定' : g.guarantee ? '大保底' : '小保底'
        if (prev?.outcome === '歪') {
          r.loss = prev
          r.cost += prev.interval
          r.full = known && prev.known
        } else if (g.guarantee !== false) r.full = false
        g.guarantee = false
      } else {
        r.outcome = '待确认'
        g.guarantee = null
        r.full = false
      }
    } else if (isWeapon(n)) r.outcome = 'UP 武器'
    g.pity = 0
    g.low = false
    g.golds.push(r)
    gold.push(r)
  }
  const list = [...groups.values()].sort((a, b) => a.n - b.n || a.k.localeCompare(b.k))
  return { groups, list, rows, gold, four }
}
export function streaks(gold: Row[]) {
  let w = 0,
    l = 0,
    maxL = 0,
    maxW = 0,
    cw = 0,
    cl = 0,
    last = ''
  for (const g of gold) {
    if (!isEvent(g.pool)) continue
    if (last !== g.k) {
      cw = cl = 0
      last = g.k
    }
    if (g.outcome === '歪') {
      l++
      cl++
      cw = 0
      maxL = Math.max(maxL, cl)
    }
    if (g.outcome === '小保底') {
      w++
      cw++
      cl = 0
      maxW = Math.max(maxW, cw)
    }
    if (g.outcome === '待确认' || g.outcome === 'UP 未定') cw = cl = 0
  }
  return { w, l, maxW, maxL, percent: w + l ? (w * 100) / (w + l) : null }
}
export const intervals = (g: Row[]) =>
  g.filter((x) => x.known && x.pool !== 7).map((x) => x.interval)
export const upAvg = (gold: Row[]) =>
  avg(gold.filter((g) => isEvent(g.pool) && isTarget(g) && g.full).map((g) => g.cost))
export function paired(c: Catalog, id: string) {
  const r = c[id]
  if (r?.kind === '角色') return r.sig
  return Object.values(c).find((x) => x.sig === id)?.id
}
export function monthly(rows: Row[]) {
  const m = new Map<string, { n: number; golds: Row[] }>()
  if (rows.length) {
    const first = rows[0].time.slice(0, 7),
      end = rows.at(-1)!.time.slice(0, 7)
    for (let date = first; date <= end; ) {
      m.set(date, { n: 0, golds: [] })
      const [y, mo] = date.split('-').map(Number)
      date = new Date(Date.UTC(y, mo, 1)).toISOString().slice(0, 7)
    }
  }
  for (const r of rows) {
    const v = m.get(r.time.slice(0, 7))!
    v.n++
    if (r.star === 5) v.golds.push(r)
  }
  return [...m.entries()]
}
export function sample(c: Catalog): Archive {
  const all = Object.values(c),
    draws: Draw[] = []
  const lookup = (name: string) => all.find((a) => a.name === name)!
  const blue = all.filter((a) => a.star === 3 && a.kind === '武器'),
    purple = all.filter((a) => a.star === 4)
  let tick = 0
  function run(pool: number, sequence: [number, string][], tail: number, days: number) {
    let j = 0
    for (const [num, id] of [...sequence, [tail, ''] as [number, string]]) {
      for (let q = 1; q <= num; q++) {
        const t =
          Date.UTC(2026, 11, 20 - days) -
          Math.floor((sequence.reduce((s, a) => s + a[0], tail) - j - 1) / 10) * 86400000 * 3
        const item =
          q === num && id
            ? (c[id] ?? lookup(id))
            : q % 9 === 0
              ? purple[(tick * 17) % purple.length]
              : blue[(tick * 7) % blue.length]
        const { name, kind, star } = item
        const time = new Date(t + (pool * 13 * 60 + 64920) * 1000)
          .toISOString()
          .slice(0, 19)
          .replace('T', ' ')
        draws.push({ id: item.id, name, kind, star, pool, time })
        tick++
        j++
      }
    }
  }
  run(
    1,
    [
      [64, '1409'],
      [75, '1203'],
      [42, '1505'],
      [18, '1304'],
      [68, '1107'],
      [71, '1301'],
      [54, '1603'],
      [69, '1503'],
      [26, '1205'],
      [62, '1210'],
      [34, '1108'],
    ],
    47,
    0,
  )
  run(
    2,
    [
      [37, c['1505'].sig!],
      [69, c['1304'].sig!],
      [43, c['1603'].sig!],
      [67, c['1210'].sig!],
      [28, c['1108'].sig!],
    ],
    19,
    4,
  )
  run(
    3,
    [
      [74, '1405'],
      [59, '1104'],
      [26, '1503'],
    ],
    33,
    23,
  )
  run(4, [[56, '浩境粼光']], 7, 42)
  run(12, [[59, '1506']], 24, 11)
  return {
    format: 'TideLedger',
    version: 1,
    uid: 'demo',
    draws: sorted(draws),
    complete: ['1', '2', '3', '4', '12'],
  }
}
