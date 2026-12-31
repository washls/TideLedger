import {
  Archive,
  type Catalog,
  Plan,
  initial,
  planData,
  check,
  Notice,
  readArchive,
  mergeDraws,
  uidOK,
} from '../../src/model'

export type Ledger = {
  version: 1
  active: string
  accounts: { book: Archive; previous?: Archive; alias: string }[]
  plan: Plan
  day: boolean
  syncMaterials?: boolean
}

export function parseFile(text: string, catalog: Catalog) {
  let data: unknown
  try {
    data = JSON.parse(text.replace(/^\uFEFF/, ''))
  } catch {
    throw new Notice('无法解析文件，请选择潮迹导出的 JSON 备份')
  }
  return readArchive(data, catalog)
}

export function loadLedger(raw: string): Ledger {
  if (raw === '') return { version: 1, active: '', accounts: [], plan: initial, day: false }
  const d = JSON.parse(raw)
  check(d.version === 1 && Array.isArray(d.accounts), '存档版本不兼容')
  const ids = new Set<string>()
  const accounts = d.accounts.map((a: any) => {
    const book = readArchive(a.book),
      previous = a.previous ? readArchive(a.previous) : undefined
    check(!ids.has(book.uid) && (!previous || previous.uid === book.uid), '账号数据异常')
    ids.add(book.uid)
    return { book, previous, alias: typeof a.alias === 'string' ? a.alias.slice(0, 24) : '' }
  })
  check(ids.size === 0 ? d.active === '' : ids.has(d.active), '当前账号无效')
  return { version: 1, accounts, active: d.active, plan: planData(d.plan), day: !!d.day, ...(d.syncMaterials===false?{syncMaterials:false}:{}) }
}
export function combine(d: Ledger, incoming: Archive) {
  check(uidOK(incoming.uid), '无法保存演示档案')
  const user = d.accounts.find((a) => a.book.uid === incoming.uid),
    old = user?.book
  const draws = mergeDraws(old?.draws ?? [], incoming.draws)
  check(draws.length <= 200000, '合并后超过单档案上限，原记录已保留')
  const complete = [...new Set([...(old?.complete ?? []), ...incoming.complete])]
  const book = { ...incoming, complete, draws, plan: old?.plan ?? incoming.plan }
  const added = draws.length - (old?.draws.length ?? 0)
  const prior = old && JSON.stringify(old) !== JSON.stringify(book) ? old : user?.previous
  const next = { book, previous: prior, alias: user?.alias ?? '' }
  const accounts = user ? d.accounts.map((a) => (a === user ? next : a)) : [...d.accounts, next]
  return { ledger: { ...d, active: book.uid, accounts }, added }
}
