// These paths belong to one pinned Arikatsu release. Never join tables across releases.
export const tablePaths = {
  roles: 'BinData/role/roleinfo.json',
  weapons: 'BinData/weapon/weaponconf.json',
  skins: 'BinData/weapon/weaponskin.json',
  texts: 'Textmaps/zh-Hans/multi_text/MultiText.json',
  develop: 'BinData/RoleDev/roledevproject.json',
  trials: 'BinData/RoleTrial/roletrialinfo.json',
  trialRoles: 'BinData/trial_role/trialroleinfo.json',
  trialWeapons: 'BinData/trial_role/trialweaponinfo.json',
  banners: 'BinData/gacha/gachaviewinfo.json',
} as const

export type TableKey = keyof typeof tablePaths
export type TableData = Partial<Record<TableKey, unknown>>
export type TableItem = {
  id: string
  kind: '角色' | '武器'
  name: string
  star: number
  weaponType?: number
  // Paths refer to upstream files, without the image extension.
  icon?: string
  portrait?: string
  sig?: string
}

type Row = Record<string, unknown>
const record = (x: unknown): x is Row => x !== null && typeof x === 'object' && !Array.isArray(x)
const id = (x: unknown): x is number =>
  typeof x === 'number' && Number.isSafeInteger(x) && x > 0 && x < 1e15

function imagePath(value: unknown, directory: string) {
  if (typeof value !== 'string' || value.length > 300) return
  const prefix = '/Game/Aki/UI/UIResources/Common/Image/' + directory + '/'
  if (!value.startsWith(prefix)) return
  const match = /^([A-Za-z0-9_-]{1,180})(?:\.\1)?$/.exec(value.slice(prefix.length))
  if (match) return 'UIResources/Common/Image/' + directory + '/' + match[1]
}

function resolveNames(texts: unknown, wanted: Set<string>) {
  if (!Array.isArray(texts)) throw Error('缺少简体中文文本表')
  // Index only the requested keys. The complete text table includes hundreds of thousands of rows.
  const names = new Map<string, string | undefined>()
  for (const row of texts) {
    if (!record(row) || typeof row.Id !== 'string' || !wanted.has(row.Id)) continue
    const value = row.Content
    const valid =
      typeof value === 'string' &&
      value.length <= 60 &&
      !/[\x00-\x1f<>\u202a-\u202e\u2066-\u2069]/.test(value)
    names.set(row.Id, !names.has(row.Id) && valid ? value.trim() : undefined)
  }
  return names
}

export function parseTables(data: TableData): { items: TableItem[]; pending: string[] } {
  const pending = new Set<string>()
  const rows = (key: TableKey): Row[] => {
    const table = data[key]
    if (!Array.isArray(table) || !table.length) {
      pending.add('table:' + key)
      return []
    }
    const list = table.filter(record)
    if (list.length !== table.length) pending.add('invalid:' + key)
    return list
  }
  const source = new Map<number, { row: Row; table: string; key: string } | null>()
  const wanted = new Set<string>()
  for (const table of ['roles', 'weapons', 'skins'] as const) {
    for (const row of rows(table)) {
      if (table === 'roles' && (row.RoleType !== 1 || row.IsTrial !== false)) continue
      if (table !== 'roles' && (row.QualityId === 1 || row.QualityId === 2)) continue
      const key = table === 'weapons' ? row.WeaponName : row.Name
      const n = table === 'weapons' ? row.ItemId : row.Id
      if (!id(n)) {
        pending.add('invalid:' + table)
        continue
      }
      if (source.has(n) || typeof key !== 'string' || !key || key.length > 128) {
        pending.add('identity:' + n)
        source.set(n, null)
        continue
      }
      // Weapon skins can point to the text key and icon of a different numeric ID.
      source.set(n, { row, table, key })
      wanted.add(key)
    }
  }
  const names = resolveNames(data.texts, wanted)
  const entries = new Map<number, TableItem>()
  const skins = new Set<number>()
  for (const [n, entry] of source) {
    if (!entry) continue
    const { row, table, key } = entry
    const name = names.get(key)
    const role = table === 'roles'
    const star = row.QualityId
    if (!name || (star !== 5 && star !== 4 && (role || star !== 3))) {
      pending.add('identity:' + n)
      continue
    }
    const item: TableItem = { id: String(n), kind: role ? '角色' : '武器', name, star }
    if (table === 'skins') skins.add(n)
    else if (id(row.WeaponType) && row.WeaponType <= 5) item.weaponType = row.WeaponType
    else pending.add('weaponType:' + n)
    const icon = role
      ? imagePath(row.RoleHeadIconLarge, 'IconRoleHead256')
      : imagePath(row.Icon, 'IconWeapon')
    if (icon) item.icon = icon
    else pending.add('icon:' + n)
    if (role) {
      const portrait = imagePath(row.FormationRoleCard, 'IconRolePile')
      if (portrait) item.portrait = portrait
      else pending.add('portrait:' + n)
    }
    entries.set(n, item)
  }
  if (entries.size <= skins.size || entries.size > 2048)
    throw Error('角色与武器目录不可用或超出上限')
  pairWeapons(rows, entries, skins, pending)
  const items = [...entries.values()].sort((a, b) => Number(a.id) - Number(b.id))
  return { items, pending: [...pending].sort() }
}

// A duplicate primary key invalidates that join, regardless of file iteration order.
function index(rows: Row[], field = 'Id') {
  const byId = new Map<number, Row | undefined>()
  for (const row of rows) {
    const key = row[field]
    if (id(key)) byId.set(key, byId.has(key) ? undefined : row)
  }
  return byId
}

// Repeated runs of the same event are evidence only if every occurrence agrees.
function observe(results: Map<number, number | null>, role: number, weapon: unknown) {
  const unique = !results.has(role) || results.get(role) === weapon
  results.set(role, unique && id(weapon) ? weapon : null)
}

function trialEquipment(activities: Row[], roles: Row[], weapons: Row[]) {
  const byRole = index(roles)
  const byWeapon = index(weapons)
  const byActivity = index(activities)
  const equipment = new Map<number, number | null>()
  for (const { Id, RoleId, TrialRoleId } of activities) {
    if (!id(RoleId)) continue
    const trial = id(TrialRoleId) ? byRole.get(TrialRoleId) : undefined
    // TrailWeapon is the upstream spelling. Neither InitWeaponItemId nor an arbitrary
    // test build with the same ParentId identifies the event's equipment.
    const valid = Id === undefined || (id(Id) && byActivity.get(Id))
    const weapon =
      valid && trial?.ParentId === RoleId && id(trial.TrailWeapon)
        ? byWeapon.get(trial.TrailWeapon)?.WeaponId
        : null
    observe(equipment, RoleId, weapon)
  }
  return equipment
}

function bannerEquipment(banners: Row[]) {
  const byId = index(banners)
  const equipment = new Map<number, number | null>()
  for (const { Id, Type, ShowIdList } of banners) {
    if ((Type !== 2 && Type !== 11) || !Array.isArray(ShowIdList)) continue
    // These are the observed pairings for event and collaboration banners (3.7–4.0).
    // Do not infer pairs from dates, display order, or a new numbering scheme.
    const matched =
      id(Id) && Id >= 100000 && Id < 200000 && byId.get(Id) ? byId.get(Id + 100000) : undefined
    const weapons = matched?.ShowIdList
    const single =
      ShowIdList.length === 1 &&
      matched?.Type === Type + 1 &&
      Array.isArray(weapons) &&
      weapons.length === 1
    for (const role of ShowIdList) {
      if (id(role)) observe(equipment, role, single ? weapons[0] : null)
    }
  }
  return equipment
}

const standardRoles = new Set([1104, 1203, 1301, 1405, 1503])
const rovers = new Set([1309, 1310, 1406, 1408, 1501, 1502, 1604, 1605])
const standardWeapon = /^210[1-5]00(?:15|45)$/

function pairWeapons(
  rows: (key: TableKey) => Row[],
  entries: Map<number, TableItem>,
  skins: Set<number>,
  pending: Set<string>,
) {
  const recommended = index(rows('develop'), 'RoleId')
  const trials = trialEquipment(rows('trials'), rows('trialRoles'), rows('trialWeapons'))
  const banners = bannerEquipment(rows('banners'))
  const candidates = new Map<number, TableItem[]>()
  for (const [n, role] of entries) {
    if (
      role.kind !== '角色' ||
      role.star !== 5 ||
      standardRoles.has(n) ||
      rovers.has(n) ||
      role.name.startsWith('漂泊者')
    )
      continue
    const list = recommended.get(n)?.RecommandWeapon
    const first: unknown = Array.isArray(list) ? list[0] : undefined
    const weapon = id(first) ? entries.get(first) : undefined
    if (
      !id(first) ||
      trials.get(n) !== first ||
      banners.get(n) !== first ||
      weapon?.kind !== '武器' ||
      weapon.star !== 5 ||
      skins.has(first) ||
      first === 21020046 ||
      standardWeapon.test(weapon.id) ||
      weapon.id.startsWith('8008') ||
      weapon.name.startsWith('投影') ||
      !role.weaponType ||
      role.weaponType !== weapon.weaponType
    ) {
      pending.add('sig:' + n)
      continue
    }
    const group = candidates.get(first) ?? []
    group.push(role)
    candidates.set(first, group)
  }
  // Never award a disputed weapon to the first row in the input.
  for (const [weapon, group] of candidates) {
    if (group.length === 1) group[0].sig = String(weapon)
    else for (const role of group) pending.add('sig:' + role.id)
  }
}
