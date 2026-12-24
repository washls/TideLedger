import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseTables, tablePaths } from '../tools/material-tables.ts'

const picture = (folder, stem) =>
  '/Game/Aki/UI/UIResources/Common/Image/' + folder + '/' + stem + '.' + stem
function fixture(role = 1213, weapon = 21050126) {
  return {
    roles: [
      {
        Id: role,
        Name: 'role',
        RoleType: 1,
        IsTrial: false,
        QualityId: 5,
        WeaponType: 5,
        RoleHeadIconLarge: picture('IconRoleHead256', 'T_IconRoleHead256_78_UI'),
        FormationRoleCard: picture('IconRolePile', 'T_IconRole_Pile_Anna_UI'),
        InitWeaponItemId: 21050011,
      },
    ],
    weapons: [
      {
        ItemId: weapon,
        WeaponName: 'weapon',
        QualityId: 5,
        WeaponType: 5,
        Icon: picture('IconWeapon', 'T_IconWeapon21050126_UI'),
      },
    ],
    skins: [
      {
        Id: 80080001,
        Name: 'WeaponSkinConf_80080006_Name',
        QualityId: 4,
        Icon: picture('IconWeapon', 'T_IconWeapon21020019_UI'),
      },
    ],
    texts: [
      { Id: 'role', Content: '安娜' },
      { Id: 'weapon', Content: '魇欲' },
      { Id: 'WeaponSkinConf_80080006_Name', Content: '投影·心之锚' },
    ],
    develop: [{ RoleId: role, RecommandWeapon: [weapon, 21050045] }],
    trials: [{ Id: 7, RoleId: role, TrialRoleId: 80 }],
    trialRoles: [{ Id: 80, ParentId: role, TrailWeapon: 90 }],
    trialWeapons: [{ Id: 90, WeaponId: weapon }],
    banners: [
      { Id: 100097, Type: 2, ShowIdList: [role] },
      { Id: 200097, Type: 3, ShowIdList: [weapon] },
    ],
  }
}

test('原始配置仅收录正式角色与三星以上武器，按投影实际引用解析中文名和图标', () => {
  const d = fixture()
  assert.deepEqual(Object.keys(d).sort(), Object.keys(tablePaths).sort())
  d.roles.push({ ...d.roles[0], Id: 5010, IsTrial: true }, { ...d.roles[0], Id: 7001, RoleType: 7 })
  d.weapons.push(
    { ...d.weapons[0], ItemId: 21050011, QualityId: 1 },
    { ...d.weapons[0], ItemId: 21050012, QualityId: 2 },
  )
  const { items, pending } = parseTables(d)
  assert.deepEqual(pending, [])
  assert.deepEqual(
    items.map((x) => [x.id, x.kind, x.star, x.weaponType]),
    [
      ['1213', '角色', 5, 5],
      ['21050126', '武器', 5, 5],
      ['80080001', '武器', 4, undefined],
    ],
  )
  assert.equal(items[0].portrait, 'UIResources/Common/Image/IconRolePile/T_IconRole_Pile_Anna_UI')
  assert.equal(items[2].name, '投影·心之锚')
  assert.equal(items[2].icon, 'UIResources/Common/Image/IconWeapon/T_IconWeapon21020019_UI')
})

test('同名不同 ID 不合并，缺失或不安全的图片引用仅影响对应图片', () => {
  const d = fixture()
  d.roles.push({
    ...d.roles[0],
    Id: 1411,
    QualityId: 4,
    FormationRoleCard: '',
    RoleHeadIconLarge: '../../../bad.png',
  })
  d.skins[0].Icon = picture('IconWeapon', 'A') + '.evil'
  const { items, pending } = parseTables(d)
  assert.equal(items.length, 4)
  assert.equal(items[1].icon, undefined)
  assert.equal(items[1].portrait, undefined)
  assert.equal(items[3].icon, undefined)
  assert.deepEqual(pending, ['icon:1411', 'icon:80080001', 'portrait:1411'])
})

test('三星武器和投影保留，异常文本和超长图片路径仅隔离该项', () => {
  const d = fixture()
  d.skins[0].QualityId = 3
  d.weapons[0].QualityId = 3
  d.weapons[0].Icon = '/Game/Aki/UI/UIResources/Common/Image/IconWeapon/' + 'a'.repeat(181)
  d.texts[0].Content = '<图鉴>'
  const { items, pending } = parseTables(d)
  assert.deepEqual(
    items.map((x) => x.star),
    [3, 3],
  )
  assert.deepEqual(pending, ['icon:21050126', 'identity:1213'])
})

test('局部异常不污染其余条目，重复 ID 与歧义文本不按输入顺序择一', () => {
  const d = fixture()
  d.roles.push(null, { ...d.roles[0], Id: 1234, QualityId: '5' }, { ...d.roles[0], Id: '777' })
  d.texts.push({ Id: 'weapon', Content: '歧义' })
  d.skins.push({ ...d.skins[0], QualityId: 5 })
  const result = parseTables(d)
  assert.deepEqual(
    result.items.map((x) => x.id),
    ['1213'],
  )
  assert.equal(result.items[0].sig, undefined)
  d.roles.reverse()
  d.texts.reverse()
  d.skins.reverse()
  assert.deepEqual(parseTables(d), result)
})

test('核心数据完全不可用时拒绝生成，非核心表缺失时保留有效条目', () => {
  assert.throws(() => parseTables({}), /文本表/)
  assert.throws(() => parseTables({ ...fixture(), texts: [] }), /目录不可用/)
  assert.throws(() => parseTables({ ...fixture(), roles: [null], weapons: {} }), /目录不可用/)
  const { items, pending } = parseTables({ ...fixture(), skins: undefined })
  assert.equal(items.length, 2)
  assert.ok(pending.includes('table:skins'))
})

test('推荐首位、活动试用装备、配对卡池一致时补入专武，支持联动和重复复刻', () => {
  for (const type of [2, 11]) {
    const d = fixture()
    d.banners[0].Type = type
    d.banners[1].Type = type + 1
    d.banners.push(...d.banners.map((row) => ({ ...row, Id: row.Id + 1 })))
    d.trials.push({ ...d.trials[0], Id: 8 })
    // A different, unrelated test build of the same character is not evidence.
    d.trialRoles.push({ Id: 81, ParentId: 1213, TrailWeapon: 91 })
    d.trialWeapons.push({ Id: 91, WeaponId: 21050045 })
    d.roles[0].FormationRoleCard = undefined
    const { items, pending } = parseTables(d)
    assert.equal(items[0].sig, '21050126')
    assert.deepEqual(pending, ['portrait:1213'])
  }
})

test('只缺专武表时仍解析能用的图，后续可单独补充关联', () => {
  const d = fixture()
  const expected = parseTables(d).items
  delete expected[0].sig
  for (const key of ['develop', 'trials', 'trialRoles', 'trialWeapons', 'banners']) {
    const { items, pending } = parseTables({ ...d, [key]: undefined })
    assert.deepEqual(items, expected, key)
    assert.deepEqual(pending, ['sig:1213', 'table:' + key])
  }
})

test('证据不一致、错误连接、重复主键或复刻冲突时暂缓关联', () => {
  const mutations = {
    secondChoice(d) {
      d.develop[0].RecommandWeapon.reverse()
    },
    parentMismatch(d) {
      d.trialRoles[0].ParentId = 1104
    },
    wrongTrial(d) {
      d.trials[0].TrialRoleId = 81
    },
    defaultOnly(d) {
      d.roles[0].InitWeaponItemId = 21050126
      delete d.trialRoles[0].TrailWeapon
    },
    trialConflict(d) {
      d.trials.push({ Id: 8, RoleId: 1213, TrialRoleId: 81 })
      d.trialRoles.push({ Id: 81, ParentId: 1213, TrailWeapon: 91 })
      d.trialWeapons.push({ Id: 91, WeaponId: 21050045 })
    },
    wrongPair(d) {
      d.banners[1].Id++
    },
    wrongPool(d) {
      d.banners[1].Type = 12
    },
    multiRole(d) {
      d.banners[0].ShowIdList.push(1104)
    },
    multiWeapon(d) {
      d.banners[1].ShowIdList.push(21050045)
    },
    rerunConflict(d) {
      d.banners.push(
        { Id: 100098, Type: 2, ShowIdList: [1213] },
        { Id: 200098, Type: 3, ShowIdList: [21050045] },
      )
    },
    wrongType(d) {
      d.weapons[0].WeaponType = 1
    },
    unknownType(d) {
      delete d.roles[0].WeaponType
    },
    invalidType(d) {
      d.roles[0].WeaponType = d.weapons[0].WeaponType = 6
    },
    fourStar(d) {
      d.weapons[0].QualityId = 4
    },
    projection(d) {
      d.texts[1].Content = '投影·测试'
    },
  }
  for (const key of ['develop', 'trials', 'trialRoles', 'trialWeapons', 'banners'])
    mutations['duplicate-' + key] = (d) => d[key].push({ ...d[key][0] })
  for (const [name, change] of Object.entries(mutations)) {
    const d = fixture()
    change(d)
    const { items, pending } = parseTables(d)
    assert.equal(items[0].sig, undefined, name)
    assert.ok(pending.includes('sig:1213'), name)
    assert.equal(items.length, 3, name)
  }
})

test('排除四星、常驻角色、漂泊者、常驻武器、血誓盟约和投影', () => {
  function noPair(d) {
    const { items } = parseTables(d)
    assert.equal(items.filter((x) => x.sig).length, 0)
  }
  const d = fixture()
  d.roles[0].QualityId = 4
  noPair(d)
  d.roles[0].QualityId = 5
  d.texts[0].Content = '漂泊者·测试'
  noPair(d)
  for (const n of [1104, 1203, 1301, 1405, 1503, 1309]) noPair(fixture(n))
  for (const n of [21050015, 21050045, 21020046, 80080003]) noPair(fixture(1213, n))
  const skin = fixture()
  const w = skin.weapons.pop()
  skin.skins.push({ ...w, Id: w.ItemId, Name: w.WeaponName })
  noPair(skin)
})

test('两个角色争用同一专武时都不绑定，输入顺序不影响结果', () => {
  const d = fixture()
  d.roles.push({ ...d.roles[0], Id: 1214 })
  d.develop.push({ ...d.develop[0], RoleId: 1214 })
  d.trials.push({ Id: 8, RoleId: 1214, TrialRoleId: 81 })
  d.trialRoles.push({ Id: 81, ParentId: 1214, TrailWeapon: 90 })
  d.banners.push(
    { Id: 100098, Type: 2, ShowIdList: [1214] },
    { Id: 200098, Type: 3, ShowIdList: [21050126] },
  )
  const result = parseTables(d)
  assert.deepEqual(result.pending, ['sig:1213', 'sig:1214'])
  assert.ok(result.items.every((item) => !item.sig))
  for (const rows of Object.values(d)) rows.reverse()
  assert.deepEqual(parseTables(d), result)
})
