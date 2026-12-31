export const githubProfile = 'https://github.com/washls'
export const pools = [
  '',
  '角色活动',
  '武器活动',
  '角色常驻',
  '武器常驻',
  '新手唤取',
  '新手自选',
  '感恩定向',
  '角色新旅',
  '武器新旅',
  '角色联动',
  '武器联动',
  '角色忆旅',
  '武器忆旅',
]
export const official = [
  '',
  '角色精准调谐',
  '武器精准调谐',
  '角色常驻调谐',
  '武器常驻调谐',
  '新手调谐',
  '新手自选调谐',
  '新手自选调谐（感恩定向调谐）',
  '角色新旅调谐',
  '武器新旅调谐',
  '角色联动调谐',
  '武器联动调谐',
  '角色忆旅调谐',
  '武器忆旅调谐',
]
export const isEvent = (n: number) => [1, 8, 10, 12].includes(n)
export const isWeapon = (n: number) => [2, 9, 11, 13].includes(n)
export const hard = (n: number) => (n === 5 ? 50 : n === 7 ? 1 : 80)
// 凌阳、安可、卡卡罗、鉴心、维里奈。可见名称可能随资源库变化。
export const permanentIds = new Set(['1104', '1203', '1301', '1405', '1503'])
export type Draw = {
  time: string
  pool: number
  topic?: string
  id: string
  name: string
  star: number
  kind: '角色' | '武器'
  up?: boolean
}
export type Plan = {
  star: number
  chars: number
  weps: number
  have: number
  rank: number
  goal: number
  weapon: number
}
export const initial: Plan = { star: 0, chars: 0, weps: 0, have: -1, rank: 0, goal: 0, weapon: 1 }
export type Archive = {
  format: 'TideLedger'
  version: 1
  uid: string
  draws: Draw[]
  complete: string[]
  plan?: Plan
}
export type Account = { uid: string; updated: string; count: number; alias?: string }
export type LogEntry = { at: string; added: number; source: string }
export type State = {
  accounts: Account[]
  active: string
  book?: Archive
  history: LogEntry[]
  backups: string[]
  path: string
}
export type Item = {
  id: string
  name: string
  kind: '角色' | '武器'
  star: number
  icon?: string
  portrait?: string
  sig?: string
  weaponType?: number
}
export type Catalog = Record<string, Item>
export const key = (r: Pick<Draw, 'pool' | 'topic'>) =>
  r.topic ? r.pool + '@' + r.topic : String(r.pool)
export function label(k: string) {
  const [p, t] = k.split('@')
  return pools[+p] + (t ? ' · ' + t : '')
}
export const uidOK = (s: string) => /^\d{6,14}$/.test(s)
export class Notice extends Error {}
export function check(x: unknown, msg: string): asserts x {
  if (!x) throw new Notice(msg)
}
export function planData(v: any): Plan {
  const p = { ...initial }
  for (const k of Object.keys(p) as (keyof Plan)[]) {
    const val = v?.[k],
      min = k === 'have' ? -1 : 0,
      max = { have: 6, rank: 5, goal: 6, weapon: 5, star: 99999999, chars: 99999, weps: 99999 }[k]
    check(Number.isSafeInteger(val) && val >= min && val <= max, '规划参数超出范围')
    p[k] = val
  }
  return p
}
export function topicFor(time: string) {
  const d = time.slice(0, 10)
  if ((d >= '2026-06-01' && d <= '2026-07-31') || (d >= '2026-12-22' && d <= '2027-02-01'))
    return '边缘幻梦'
  return '待确认-' + d
}
const poolAliases: Record<string, number> = {
  '角色调谐（常驻池）': 3,
  '武器调谐（常驻池）': 4,
  '角色调谐（新手池）': 5,
  '角色调谐（新手自选池）': 6,
  '角色调谐（感恩定向池）': 7,
  '角色调谐（新旅池）': 8,
  '武器调谐（新旅池）': 9,
  '角色调谐（联动池）': 10,
  '武器调谐（联动池）': 11,
  '角色调谐（忆旅池）': 12,
  '武器调谐（忆旅池）': 13,
  角色精准唤取: 1,
  武器精准唤取: 2,
  限定角色调谐: 1,
  限定武器调谐: 2,
  常驻角色调谐: 3,
  常驻武器调谐: 4,
  常驻角色唤取: 3,
  常驻武器唤取: 4,
  '新手自选调谐（感恩定向）': 7,
  '新手自选唤取（感恩定向唤取）': 7,
  '新手自选唤取（感恩定向）': 7,
}
export function poolId(v: unknown) {
  const t = String(v).trim().replace(/\(/g, '（').replace(/\)/g, '）')
  if (Object.hasOwn(poolAliases, t)) return poolAliases[t]
  if (/^\d{1,4}$/.test(t)) return +t
  const i = official.indexOf(t)
  return i > 0 ? i : pools.findIndex((p, i) => i > 0 && (t === p || t === p + '唤取'))
}
function parseKind(value: unknown): Draw['kind'] | undefined {
  if (typeof value !== 'string' || value.length > 80) return
  const text = value
    .normalize('NFKC')
    .replace(/[\u200b-\u200d\ufeff]/g, '')
    .trim()
    .toLowerCase()
  if (/^(角色|共[鸣鳴]者|role|character|resonator)$/.test(text)) return '角色'
  if (text === '武器' || text === 'weapon') return '武器'
}

// Diagnostics can be shared in screenshots. Never echo a URL, a whole object or a long token.
function diagnosticLabel(value: unknown) {
  if (typeof value === 'object') return Array.isArray(value) ? '数组' : '对象'
  const text = String(value)
    .replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, '')
    .trim()
  if (!text) return '空白'
  if (text.length > 60 || /[<>/\\?&=%#]|\d{9,}|[a-z0-9_-]{32,}/i.test(text)) return '已隐藏'
  return text
}

function resolveKind(
  values: unknown[],
  { pool, id, name, star }: Pick<Draw, 'pool' | 'id' | 'name' | 'star'>,
  catalog?: Catalog,
): Draw['kind'] {
  function reject(reason: string): never {
    const raw = values.filter((v) => v != null).map(diagnosticLabel).join('、') || '未提供'
    throw new Notice(
      `${reason}。${pools[pool]}池 · ${diagnosticLabel(name)}（ID ${id}），原始类型「${raw}」。` +
        '已取消本次导入，原有记录未更改。',
    )
  }
  let kind: Draw['kind'] | undefined
  for (const value of values) {
    const parsed = parseKind(value)
    if (!parsed) continue
    if (kind && kind !== parsed) reject('记录中的物品类型互相冲突')
    kind = parsed
  }
  // Names can change between material releases. Never guess from the pool or an ID prefix.
  const item = catalog?.[id]
  if (item && item.id === id && item.star === star) {
    if (kind && kind !== item.kind) reject('物品类型与素材库不符')
    kind = item.kind
  }
  if (!kind)
    return reject(item && item.star !== star ? '未知物品类型，星级与素材库不符' : '未知物品类型')
  if (star === 5 && (isEvent(pool) || isWeapon(pool)) && (kind === '武器') !== isWeapon(pool))
    reject('五星物品类型与卡池不符')
  return kind
}

export function normalize(d: any, force?: number, catalog?: Catalog): Draw {
  check(d && typeof d === 'object', '抽卡记录不是对象')
  check(!d.isMock && !d.is_mock && !d.mockBatchId, '检测到模拟记录，请只导入真实逐抽存档')
  const declared = d.pool ?? d.cardPoolType ?? d.gacha_id ?? d.pool_type
  const pool = force ?? poolId(declared)
  check(pool > 0 && pool < pools.length && Number.isInteger(pool), '存在无法识别的卡池，请检查文件')
  if (force && declared != null) check(poolId(declared) === pool, '返回的卡池类型不一致')
  const otherPool = poolId(d.cardPoolType ?? d.gacha_type)
  if (otherPool > 0) check(otherPool === pool, '物品与所属卡池不一致')
  const star = Number(d.star ?? d.qualityLevel ?? d.quality_level ?? d.rarity ?? d.rank_type)
  const id = String(d.resourceId ?? d.resource_id ?? d.item_id ?? d.itemId ?? d.id ?? '')
  const name = d.name ?? d.item_name
  const time = String(d.time ?? '')
    .replace('T', ' ')
    .replaceAll('/', '-')
  check(
    [3, 4, 5].includes(star) &&
      /^\d{1,15}$/.test(id) &&
      typeof name === 'string' &&
      name.trim() &&
      name.length <= 60 &&
      !/[\x00-\x1f<>]/.test(name),
    '物品编号、名称或星级不正确',
  )
  const item = { id, name: name.trim(), star, pool }
  const kind = resolveKind(
    [d.kind, d.resourceType, d.resource_type, d.item_type, d.itemType],
    item,
    catalog,
  )
  check(
    /^20\d\d-\d\d-\d\d \d\d:\d\d:\d\d$/.test(time) &&
      Number.isFinite(Date.parse(time.replace(' ', 'T') + 'Z')) &&
      new Date(time.replace(' ', 'T') + 'Z').toISOString().slice(0, 19) === time.replace(' ', 'T'),
    '日期应为 YYYY-MM-DD HH:mm:ss',
  )
  const r: Draw = { ...item, kind, time }
  if (pool === 10 || pool === 11) {
    r.topic = d.topic || topicFor(time)
    check(typeof r.topic === 'string' && /^[\p{L}\d· _-]{1,36}$/u.test(r.topic), '联动主题格式不正确')
  }
  if (typeof d.up === 'boolean' && star === 5 && isEvent(pool)) r.up = d.up
  return r
}
export const sorted = (list: Draw[]) =>
  list.sort((a, b) => (a.time < b.time ? -1 : a.time > b.time ? 1 : 0))
export function readArchive(data: any, catalog?: Catalog): Archive {
  const uid = String(data?.uid ?? data?.playerId ?? data?.info?.uid ?? '')
  check(uidOK(uid), '文件需要有效的数字 UID')
  const native = data.format === 'TideLedger'
  check(!data.format || native, '未知的存档格式')
  if (native) check(data.version === 1, '此版本的存档暂不支持')
  let raw = native ? data.draws : (data.draws ?? data.data ?? data.list ?? data.records)
  const grouped = !native && !raw && Object.keys(data).some((k) => /^\d+$/.test(k))
  if (grouped) {
    raw = []
    for (const [pool, rows] of Object.entries(data)) {
      if (pool === 'uid' || pool === 'order') continue
      check(
        Array.isArray(rows) && poolId(pool) > 0 && poolId(pool) < pools.length,
        '分池文件中存在未识别的卡池',
      )
      const list = rows.map((r) => ({ ...r, pool: +pool }))
      if (data.order === 'desc' || (!data.order && list[0]?.time >= list.at(-1)?.time)) list.reverse()
      for (const r of list) raw.push(r)
    }
  }
  check(Array.isArray(raw) && raw.length > 0 && raw.length <= 200000, '需要 1 至 200000 条逐抽记录')
  const draws: Draw[] = raw.map((d: any, i: number) => {
    try {
      if (d?.uid != null || d?.playerId != null)
        check(String(d.uid ?? d.playerId) === uid, '文件混有不同账号')
      return normalize(d, undefined, catalog)
    } catch (e) {
      throw new Notice('第 ' + (i + 1) + ' 条 · ' + (e instanceof Notice ? e.message : '记录异常'))
    }
  })
  if (
    !native &&
    !grouped &&
    (data.order === 'desc' || (!data.order && draws[0].time > draws.at(-1)!.time))
  )
    draws.reverse()
  const keys = new Set(draws.map(key))
  const complete = native ? (data.complete ?? []) : []
  check(
    Array.isArray(complete) && complete.every((k) => typeof k === 'string' && keys.has(k)),
    '卡池起点标记异常',
  )
  return {
    format: 'TideLedger',
    version: 1,
    uid,
    draws: sorted(draws),
    complete,
    ...(native && data.plan ? { plan: planData(data.plan) } : {}),
  }
}
// A ten-pull can contain the same item more than once. Compare ordered batches per second.
export function mergeDraws(old: Draw[], incoming: Draw[]) {
  const groups = (arr: Draw[]) => {
    const m = new Map<string, Draw[]>()
    for (const r of arr) {
      const k = key(r) + '/' + r.time
      if (!m.has(k)) m.set(k, [])
      m.get(k)!.push(r)
    }
    return m
  }
  const seen = groups(old),
    next = groups(incoming)
  for (const [k, b] of next) {
    const a = seen.get(k) ?? []
    const short = Math.min(a.length, b.length)
    for (let i = 0; i < short; i++) {
      check(
        a[i].id === b[i].id &&
          a[i].star === b[i].star &&
          a[i].kind === b[i].kind &&
          (a[i].up === undefined || b[i].up === undefined || a[i].up === b[i].up),
        '同一秒的物品顺序冲突，已取消整批合并。请检查文件的 order 字段',
      )
      if (a[i].up !== undefined) b[i].up = a[i].up
    }
    if (b.length >= a.length) seen.set(k, b)
  }
  return sorted([...seen.values()].flat())
}
export function csv(book: Archive) {
  const esc = (s: string) => '"' + (/^[=+@\-\t\r]/.test(s) ? "'" : '') + s.replaceAll('"', '""') + '"'
  return (
    '\ufeff序号,时间,卡池,类型,名称,星级,物品ID\r\n' +
    book.draws
      .map((r, i) =>
        [i + 1, r.time, label(key(r)), r.kind, r.name, r.star, r.id].map((t) => esc(String(t))).join(','),
      )
      .join('\r\n')
  )
}
