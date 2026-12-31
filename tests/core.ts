import './materials'
import './material-upgrade'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { Ledger } from '../src/db'
import { CloudProfiles } from '../src/profiles'
import {
  Notice,
  readArchive,
  normalize,
  mergeDraws,
  csv,
  key,
  initial,
  type Draw,
  type Archive,
  type Catalog,
  official,
} from '../src/model'
import { rate, calculate, expectation, five, sum, percentile, character } from '../src/math'
import { analyze, streaks, monthly, sample, intervals, paired } from '../src/stats'
import { pullSummary, versionSummaries } from '../src/summary'
import { extractRecordLink, readableLink, parseLink, request } from '../src/io'
import {
  localCandidate,
  scanLogs,
  cloudPage,
  cloudUserAgent,
  historyPage,
  synchronize,
} from '../src/sync'
import { distribution, nearestPoint, pageFor, px, py } from '../src/pullDistribution'
const cat: Catalog = JSON.parse(fs.readFileSync('assets/catalog.json', 'utf8'))
const demo = sample(cat),
  book = { ...demo, uid: '123456789' }
const r = (id: string, pool = 1): Draw => {
  const { name, kind, star } = cat[id]
  return { id, name, kind, star, pool, time: '2026-12-01 12:00:00' }
}
const draws = ['1102', '1102', '1503', '1409', '1102', '1102', '1102', '1102', '1102', '1102'].map(
  (s) => r(s),
)
const ten = { ...book, draws, complete: ['1'] }
const parsed = analyze(ten, cat)
const url =
  'https://aki-gm-resources.aki-game.com/aki/gacha/index.html?player_id=0#/record?svr_id=cn&player_id=123456789&record_id=fixture%2Btest&resources_id=pool&lang=zh-Hans'
test('出金分布 · 角色活动池与选稿数据一致，可定位到相邻抽数', () => {
  const dist = distribution(analyze(demo, cat).groups.get('1')!)
  assert.equal(dist.median, 62)
  assert.equal(dist.sorted[dist.middle].name, '爱弥斯')
  assert.equal(dist.byPull.get(62)?.count, 6)
  assert.deepEqual(
    dist.bands.map((b) => b.count),
    [1, 2, 2, 6],
  )
  for (const p of dist.steps) {
    const near = nearestPoint(dist, px(p.pull, dist.limit), py(p.count, dist.sorted.length))
    assert.equal(near.pull, p.pull)
  }
})
test('出金分布 · 同抽多金不丢失，重复抽数只上升一次', () => {
  const pool = analyze(
    {
      ...book,
      complete: ['1'],
      draws: [r('1102'), r('1503'), r('1108'), r('1205'), r('1102'), r('1409')],
    },
    cat,
  ).groups.get('1')!
  const dist = distribution(pool)
  assert.equal(dist.median, 1.5)
  assert.deepEqual(
    dist.sorted.map((r) => r.no),
    [3, 4, 2, 6],
  )
  assert.deepEqual(dist.steps, [
    { pull: 1, first: 0, count: 2 },
    { pull: 2, first: 2, count: 4 },
  ])
  assert.equal(dist.byPull.get(1)?.count, 2)
})
test('出金分布 · 首段截断、空池、特殊保底和单金', () => {
  const truncated = analyze({ ...book, complete: [], draws: [r('1503'), r('1409')] }, cat).groups.get(
    '1',
  )!
  assert.equal(distribution(truncated).median, 1)
  assert.equal(distribution(truncated).sorted.length, 1)
  const blank = distribution({ ...truncated, golds: [] })
  assert.equal(blank.median, null)
  assert.equal(blank.steps.length, 0)
  const special = analyze({ ...book, draws: [r('1503', 7), r('1503', 5)], complete: ['5', '7'] }, cat)
  assert.equal(distribution(special.groups.get('7')!).sorted.length, 0)
  const newcomer = distribution(special.groups.get('5')!)
  assert.equal(newcomer.limit, 50)
  assert.deepEqual(
    newcomer.bands.map((b) => b.to),
    [20, 40, 50],
  )
})
test('出金分布 · 20 抽边界和高密度分页', () => {
  const pool = analyze(book, cat).groups.get('1')!
  const pulls = [1, 20, 21, 40, 41, 60, ...Array(19).fill(61), 80]
  const d = distribution({
    ...pool,
    golds: pulls.map((interval, no) => ({ ...pool.golds[0], interval, no })),
  })
  assert.deepEqual(
    d.bands.map((b) => b.count),
    [2, 2, 2, 20],
  )
  assert.equal(pageFor(d.bands[3], d.byPull.get(80)!.first), 3)
  assert.equal(d.byPull.get(61)?.count, 25)
  assert.equal(d.steps.at(-1)?.count, pulls.length)
})
test('目录资源、专武映射与演示样本', () => {
  assert.equal(paired(cat, '1603'), cat['1603'].sig)
  assert.equal(paired(cat, cat['1603'].sig!), '1603')
  assert.ok(demo.draws.length > 900)
  for (const v of Object.values(cat)) {
    assert.ok(fs.existsSync('assets/' + v.icon))
    if (v.sig) assert.ok(cat[v.sig])
  }
})
test('同秒十连双金，重复武器与顺序保留', () => {
  assert.equal(parsed.rows.length, 10)
  assert.deepEqual(
    parsed.gold.map((r) => r.interval),
    [3, 1],
  )
  assert.equal(parsed.list[0].pity, 6)
  assert.deepEqual(mergeDraws(draws, draws), draws)
  assert.equal(mergeDraws(draws.slice(0, 6), draws).length, 10)
})
test('歪后大保底与前置成本', () => {
  assert.equal(parsed.gold[1].cost, 4)
  assert.equal(parsed.gold[1].outcome, '大保底')
  assert.equal(streaks(parsed.gold).percent, 0)
  assert.equal(streaks(parsed.gold).l, 1)
})
test('抽卡总结 · 只算完整成本，角色含前置歪，收获保留同秒重复次数', () => {
  const weapon = r(cat['1409'].sig!, 2)
  const d = analyze(
    {
      ...ten,
      draws: [...draws, r('1102', 2), weapon, weapon, r('1409', 12), r('1503', 3)],
      complete: ['1', '2'],
    },
    cat,
  )
  const before = JSON.stringify(d.rows)
  const report = pullSummary(d)
  assert.equal(report.average, (3 + 1 + 2 + 1) / 4)
  assert.equal(report.character, 4)
  assert.equal(report.weapon, 1.5)
  assert.equal(report.winRate, 0)
  assert.equal(report.rank, percentile([3, 1, 2, 1]))
  assert.equal(report.golds.five, 6)
  assert.equal(report.golds.limited, 4)
  assert.equal(report.golds.standard, 2)
  assert.equal(report.golds.cards.length, 3)
  assert.equal(report.golds.cards.find((v) => v.row.id === weapon.id)?.count, 2)
  assert.equal(report.golds.cards.find((v) => v.row.id === '1409')?.row.pool, 12)
  assert.equal(JSON.stringify(d.rows), before)
})
test('抽卡总结 · 无五星、首段未知、特殊池及异常池不产生虚假评级', () => {
  const empty = pullSummary(analyze({ ...ten, draws: [r('1102')] }, cat))
  assert.equal(empty.average, null)
  assert.equal(empty.character, null)
  assert.equal(empty.weapon, null)
  assert.equal(empty.winRate, null)
  assert.deepEqual(empty.golds.cards, [])
  const unknown = { ...r('1409'), id: '999999', name: '待核对角色' }
  const d = analyze(
    {
      ...ten,
      draws: [
        unknown,
        r('1503', 5),
        r('1503', 7),
        r('1503', 12),
        r('1203', 12),
        r('1409', 3),
        r('1503', 3),
      ],
      complete: ['3', '5', '7', '12'],
    },
    cat,
  )
  const report = pullSummary(d)
  assert.equal(report.samples, 2)
  assert.equal(report.rank, null)
  assert.equal(report.golds.pending, 2)
  assert.equal(report.golds.standard + report.golds.pending + report.golds.limited, d.gold.length)
  assert.equal(report.character, null)
  const valid = pullSummary(analyze({ ...ten, draws: [r('1409'), r('1409'), r('1409')] }, cat))
  assert.equal(valid.samples, 3)
  assert.ok(valid.rank != null)
})
test('抽卡总结 · 连胜不跨卡池拼接，连歪跳过大保底', () => {
  const d = analyze(
    {
      ...ten,
      draws: [r('1409'), r('1409', 12), r('1503'), r('1409'), r('1503'), r('1409', 12)],
      complete: ['1', '12'],
    },
    cat,
  )
  const report = pullSummary(d)
  assert.deepEqual(report.tags, ['最快 1 抽出金', '角色 2 连 UP', '角色 2 连歪'])
  assert.equal(report.winRate, 60)
})
test('近期版本 · 按国服日期切分，常驻和新手不混入，保留空版本及日历外记录', () => {
  const at = (day: string, pool = 1) => ({ ...r('1102', pool), time: day + ' 00:00:00' })
  const data = analyze(
    {
      ...ten,
      draws: [
        at('2024-05-22'),
        at('2024-05-23'),
        at('2026-09-29'),
        at('2026-09-30'),
        at('2026-11-11', 8),
        at('2026-11-12', 3),
        at('2026-12-21', 5),
        ...[1, 2, 8, 9, 10, 11, 12, 13].map((pool) => at('2026-12-22', pool)),
        at('2027-02-01'),
        at('2027-02-02'),
      ],
    },
    cat,
  )
  const v = versionSummaries(data.rows)
  assert.deepEqual(
    v.recent.map((s) => [s.version, s.total]),
    [
      ['4.0', 9],
      ['3.8', 0],
      ['3.7', 2],
    ],
  )
  assert.deepEqual(
    v.earlier.map((s) => s.version),
    ['3.6', '1.0'],
  )
  assert.equal(v.unassigned, 2)
  assert.equal(v.recent[0].four, 9)
  assert.equal(v.recent[1].cards.length, 0)
  assert.equal(v.recent[2].cards[0].count, 2)
})
test('近期版本 · 上下半切换精确到时刻，四星 UP 按卡池、主题和已知排期判定', () => {
  const event = { ...r('1202'), time: '2026-12-22 11:00:00' }
  const d = analyze(
    {
      ...ten,
      draws: [
        { ...r('1106'), time: '2026-12-03 09:59:59' },
        { ...r('1106'), time: '2026-12-03 10:00:00' },
        { ...r('1103'), time: '2026-12-03 10:00:00' },
        { ...r('1503'), time: '2026-12-21 11:59:59' },
        event,
        { ...event, pool: 2 },
        { ...event, pool: 10, topic: '边缘幻梦' },
        { ...event, pool: 10, topic: '其他主题' },
        { ...r('1213'), time: event.time },
        { ...r('21020044', 2), time: event.time },
        { ...event, time: '2027-01-14 10:00:00' },
        { ...event, pool: 10, topic: '边缘幻梦', time: '2027-01-14 10:00:00' },
      ],
    },
    cat,
  )
  const [latest, previous] = versionSummaries(d.rows).recent
  assert.equal(previous.standard, 1)
  assert.equal(previous.cards.find((c) => c.row.id === '1106')?.up, 1)
  assert.equal(previous.cards.find((c) => c.row.id === '1103')?.up, 1)
  assert.equal(latest.limited, 1)
  assert.equal(latest.cards[0].row.outcome, '大保底')
  assert.equal(latest.cards.find((c) => c.row.id === '1202')?.up, 3)
  assert.equal(latest.cards.find((c) => c.row.id === '21020044')?.up, 1)
  assert.equal(
    latest.cards.reduce((n, c) => n + c.count, 0),
    latest.five + latest.four,
  )
})
test('近期版本 · 忆旅与活动池独立，联动返场按各自档期识别四星', () => {
  const repeated = { ...r('1504', 10), topic: '边缘幻梦' }
  const data = analyze(
    {
      ...ten,
      draws: [
        { ...repeated, time: '2026-06-08 11:00:00' },
        r('1102', 12),
        r('1102'),
        r('1106', 12),
        r('21050044', 13),
        { ...repeated, time: '2027-02-01 11:59:59' },
        { ...repeated, time: '2027-02-01 12:00:00' },
      ],
    },
    cat,
  )
  const { recent, earlier } = versionSummaries(data.rows)
  assert.equal(earlier[0].cards[0].up, 1)
  assert.equal(recent[0].cards[0].up, 1)
  assert.equal(recent[0].cards[0].count, 2)
  const cards = recent[1].cards
  assert.equal(cards.find((c) => c.row.id === '1102')?.up, 1)
  assert.equal(cards.find((c) => c.row.id === '1106')?.up, 0)
  assert.equal(cards.find((c) => c.row.id === '21050044')?.up, 1)
})
test('截断的第一金计下限，不计入小保底胜率', () => {
  const s = analyze({ ...ten, draws: [r('1409'), r('1603')], complete: [] }, cat)
  assert.deepEqual(intervals(s.gold), [1])
  assert.equal(s.gold[0].outcome, 'UP 未定')
  assert.equal(s.gold[1].outcome, '小保底')
  assert.equal(streaks(s.gold).percent, 100)
  assert.equal(streaks(s.gold).w, 1)
})
test('卡池隔离、同主题继承，不同主题独立', () => {
  const q = analyze({
    ...ten,
    draws: [
      r('1102'),
      r('1102', 2),
      r('1102', 12),
      ...['a', 'b', 'a'].map((topic) => ({ ...r('1102', 10), topic })),
    ],
  })
  assert.equal(q.groups.get('10@a')?.pity, 2)
  assert.equal(q.list.length, 5)
  assert.equal(key(normalize({ ...r('1409', 10), time: '2026-12-23 10:00:00' })), '10@边缘幻梦')
})
test('原始记录跨月趋势补零', () => {
  const a = analyze({ ...ten, draws: [{ ...draws[0], time: '2026-10-31 23:59:59' }, draws[1]] })
  assert.deepEqual(
    monthly(a.rows).map(([, v]) => v.n),
    [1, 0, 1],
  )
})
test('每月唤取 · 跨年补零、首金下限与同秒重复五星', () => {
  const a = analyze({
    ...ten,
    complete: [],
    draws: [
      { ...r('1102'), time: '2025-12-31 23:59:59' },
      r('1503'), r('1409'), r('1409'),
    ],
  }, cat)
  const m = monthly(a.rows)
  assert.equal(m.length, 13)
  assert.equal(m[0][0], '2025-12')
  assert.deepEqual(m[1], ['2026-01', { n: 0, golds: [] }])
  const last = m.at(-1)![1]
  assert.equal(last.n, 3)
  assert.deepEqual(last.golds.map(v => v.no), [2, 3, 4])
  assert.equal(last.golds[0].known, false)
  assert.equal(last.golds[0].interval, 2)
  assert.deepEqual(intervals(last.golds), [1, 1])
  assert.deepEqual(monthly([]), [])
})
test('每月唤取 · 月报按出金月份计算跨月抽数，不混入其他卡池', () => {
  const months = monthly(analyze(demo, cat).rows.filter(r => r.k === '1'))
  const nov = months.find(([date]) => date === '2026-11')![1]
  assert.equal(nov.n, 100)
  assert.deepEqual(nov.golds.map(r => r.name), ['维里奈', '长离', '爱弥斯'])
  assert.deepEqual(intervals(nov.golds), [69, 26, 62])
  const special = analyze({ ...ten, complete: ['7'], draws: [r('1409', 7)] }, cat)
  assert.deepEqual(intervals(monthly(special.rows)[0][1].golds), [])
})
test('同秒顺序冲突拒绝，避免覆盖', () =>
  assert.throws(() => mergeDraws(draws, draws.slice().reverse()), /冲突/))
test('版本化 JSON 往返，CSV 带 BOM 及防公式处理', () => {
  assert.deepEqual(readArchive(JSON.parse(JSON.stringify(book))), book)
  assert.ok(csv({ ...ten, draws: [{ ...draws[0], name: '=TEST' }] }).includes("'=TEST"))
  assert.equal(csv(ten).charCodeAt(0), 65279)
})
test('拒绝坏日期、无效卡池、混合 UID 和错误版本', () => {
  for (const p of [{ time: '2026-02-30 01:00:00' }, { pool: 99 }, { uid: '999999999' }, { star: 2 }])
    assert.throws(() => readArchive({ ...ten, draws: [{ ...r('1102'), ...p }] }))
  assert.throws(() => readArchive({ ...ten, version: 2 }))
})
test('SQLite 多 UID、重启、增量去重、备份与恢复', () => {
  const dir = fs.mkdtempSync('_work/testdb-')
  let db = new Ledger(dir)
  assert.equal(db.import(ten, '测试'), 10)
  assert.equal(db.import(ten, '重试'), 0)
  const copy = db.state().backups[0]
  assert.equal(db.import({ ...ten, draws: [...draws, r('1603')] }, '增量'), 1)
  db.import({ ...ten, uid: '100000002' }, '切换')
  db.savePlan(ten.uid, { ...initial, star: 1700 })
  db.close()
  db = new Ledger(dir)
  assert.equal(db.state().active, '100000002')
  assert.equal(db.book(ten.uid)?.draws.length, 11)
  assert.equal(db.book(ten.uid)?.plan?.star, 1700)
  db.import(db.loadSnapshot(copy), '恢复', true)
  assert.deepEqual(db.book(ten.uid)?.draws, ten.draws)
  assert.equal(db.state().accounts.length, 2)
  assert.throws(() => db.loadSnapshot('../other.json'))
  db.close()
})
test('只读取指定的模拟日志，链接在哈希与查询参数中均可解析', () => {
  const f = fs.mkdtempSync('_work/testlog-')
  fs.writeFileSync(f + '/Client.log', 'demo ' + url + '\r\n')
  assert.equal(localCandidate(f).link, url)
  assert.equal(parseLink(url).recordId, 'fixture+test')
  assert.equal(readableLink(Buffer.from('log ' + url, 'utf16le')), url)
  assert.equal(readableLink(Buffer.from([0, 12, 23, 1])), '')
})
test('拒绝外部域名、非 HTTPS 及缺失参数', () => {
  for (const x of [
    url.replace('aki-game.com', 'aki-game.com.evil.test'),
    url.replace('https:', 'http:'),
    url.split('?')[0],
  ])
    assert.throws(() => parseLink(x))
})
const androidLink =
  'https://aki-gm-resources.aki-game.com/aki/gacha/index.html#/record?svr_id=cn&player_id=123456789&lang=zh-Hans&gacha_id=100001&gacha_type=1&svr_area=cn&record_id=fixture%2Btest&resources_id=pool&platform=Android'
const webError =
  '网页无法打开\\\r\n位于 ' +
  androidLink.replace('https:', 'https\\:') +
  ' 的网页无法加载，因为：\\\r\n\\\r\nnet::ERR_INTERNET_DISCONNECTED'
test('粘贴 · 识别中英文网页报错、转义符和 HTML 实体，保留编码参数', () => {
  for (const raw of [
    androidLink,
    webError,
    webError.replaceAll(' ', '').replaceAll('\r\n', ''),
    'The webpage at ' + androidLink.replaceAll('/', '\\/') + ' could not be loaded.',
    '位于「 ' + androidLink.replaceAll('&', '&amp;') + ' 」的网页',
    '记录：' + androidLink.replaceAll('&', '\\&').replaceAll('_', '\\_') + '。',
    '[' + androidLink + '](' + androidLink + ')',
    'https://example.org/\n' + androidLink + '\nnet::ERR_FAILED',
  ]) {
    const result = extractRecordLink(raw)
    assert.deepEqual(result, { link: androidLink, uid: ten.uid })
    assert.equal(parseLink(result.link).recordId, 'fixture+test')
  }
  assert.equal(extractRecordLink(url).link, url)
  assert.throws(() => parseLink(webError))
  assert.ok(!historyPage(webError))
})
test('粘贴 · 拒绝伪造、残缺、超长或混合账号的文本，不在异常里返回凭据', () => {
  for (const raw of [
    '网页无法打开\nnet::ERR_INTERNET_DISCONNECTED',
    androidLink.replace('https:', 'http:'),
    androidLink.replace('aki-game.com', 'aki-game.com.invalid'),
    androidLink.replace('https://', 'https://test@'),
    androidLink.replace('player_id=1', 'player_id=2'),
    androidLink.replace('resources_id=', 'missing='),
    'https://invalid.example/?url=' + androidLink,
    webError + '\n' + androidLink.replace(ten.uid, '100000002'),
    webError + '\n' + androidLink.replace('fixture', 'another'),
    webError + '.'.repeat(65536),
  ])
    assert.throws(
      () => extractRecordLink(raw),
      (e: Error) => !/fixture|123456789|record_id/.test(e.message),
    )
})
test('模拟库洛服务，13 个池，倒序、部分失败与临时链接不落盘', async () => {
  let calls = 0
  const { book: b, failed } = await request(url, async (dest, opts) => {
    assert.equal(dest, 'https://gmserver-api.aki-game2.com/gacha/record/query')
    assert.equal(opts?.redirect, 'error')
    const v = JSON.parse(String(opts?.body))
    calls++
    assert.equal(v.playerId, ten.uid)
    const data =
      v.cardPoolType === '1'
        ? [...draws].reverse().map((d) => ({
            resourceType: d.kind,
            cardPoolType: official[1],
            time: d.time,
            name: d.name,
            resourceId: +d.id,
            qualityLevel: d.star,
          }))
        : []
    return Response.json({ code: calls === 9 ? 2 : 0, data })
  })
  assert.equal(calls, 13)
  assert.deepEqual(b.draws, draws)
  assert.equal(failed.length, 1)
  assert.ok(!JSON.stringify(b).includes('fixture'))
})
test('过期与断网均无空覆盖', async () => {
  await assert.rejects(
    request(url, async () => Response.json({ code: -1 })),
    /过期/,
  )
  await assert.rejects(
    request(url, async () => {
      throw Error(url)
    }),
    /连接库洛/,
  )
})
test('软保底各阶段边界，概率质量与期望', () => {
  const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-8)
  for (const [n, v] of [
    [1, 0.008],
    [65, 0.008],
    [66, 0.048],
    [70, 0.208],
    [71, 0.288],
    [79, 0.928],
    [80, 1],
  ])
    near(rate(n), v)
  for (let i = 0; i < 80; i++) {
    near(sum(character(i, false)), 1)
    near(sum(five(i)), 1)
  }
  near(expectation(five()), 54.1033281056)
  assert.equal(percentile([10, 5]), null)
  assert.ok(percentile([20, 20, 20])! > percentile([70, 70, 70])!)
})
test('六组零垫抽目标保底与总概率', () => {
  for (const [goal, weapon, total] of [
    [0, 0, 160],
    [0, 1, 240],
    [1, 1, 400],
    [2, 1, 560],
    [6, 1, 1200],
    [6, 5, 1520],
  ]) {
    const a = calculate({ ...initial, goal, weapon }, 0, 0, false)
    assert.equal(a.max, total)
    assert.equal(a.missing, 160 * total)
    assert.equal(a.goal(100), total)
    for (let i = 1; i < a.cdf.length; i++) assert.ok(a.cdf[i] >= a.cdf[i - 1] && a.cdf[i] <= 1)
  }
})
test('专用券不可跨池，星声共用，已有链数和满叠影', () => {
  assert.equal(calculate({ ...initial, chars: 30 }, 60, 20, true).missing, 9600)
  assert.equal(calculate({ ...initial, have: 0, rank: 1 }, 0, 0, false).probability, 1)
  assert.equal(calculate({ ...initial, have: 2, goal: 4, rank: 5, weapon: 5 }, 0, 0, false).max, 320)
  assert.equal(calculate({ ...initial, star: 319 }, 79, 79, true).missing, 1)
  assert.equal(calculate({ ...initial, star: 320 }, 79, 79, true).probability, 1)
})

test('WaveTools 的物品 ID 与记录 ID 区分，兼容补零编号', () => {
  const a = readArchive({
    info: { uid: ten.uid },
    list: [
      {
        gacha_id: '0001',
        gacha_type: '角色精准调谐',
        item_id: '1409',
        name: '卡提希娅',
        item_type: '角色',
        rank_type: '5',
        id: '99',
        time: draws[0].time,
      },
    ],
  })
  assert.equal(a.draws[0].id, '1409')
  assert.equal(a.draws[0].pool, 1)
})
test('物品类型 · 中英文、繁体、全角和空白兼容，未收录的物品也能保留明确类型', () => {
  const row = { ...r('1102'), id: '99999', kind: undefined }
  for (const resourceType of [' 角色 ', '共鸣者', '共鳴者', 'role', 'Character', 'ＲＥＳＯＮＡＴＯＲ']) {
    assert.equal(normalize({ ...row, resourceType }).kind, '角色')
  }
  for (const item_type of ['武\u200b器', ' weapon\n', 'ＷｅＡｐＯＮ']) {
    assert.equal(normalize({ ...row, kind: '', item_type }).kind, '武器')
  }
  assert.equal(normalize({ ...row, resource_type: 'Role' }).kind, '角色')
  assert.equal(normalize({ ...row, itemType: 'weapon' }).kind, '武器')
  for (const kind of ['角色碎片', '武器材料', 1, 2, ['武器'], 'constructor']) {
    assert.throws(() => normalize({ ...row, kind }, undefined, cat), /未知物品类型/)
  }
})
test('物品类型 · 按物品 ID 与星级补全，保留原名、同秒重复项和记录顺序', () => {
  const first = { ...r('1102'), name: '旧名称', kind: undefined }
  const second = { ...r('80080002'), kind: '投影' }
  const raw = {
    uid: ten.uid,
    order: 'asc',
    list: [
      { ...first, id: '80080001', item_id: first.id },
      { ...second, id: '1102', resourceId: +second.id },
      { ...second, kind: null },
    ],
  }
  assert.throws(() => readArchive(raw), /第 1 条.*未知物品类型/)
  const parsed = readArchive(raw, cat)
  assert.deepEqual(parsed.draws, [
    { ...first, kind: '角色' },
    r('80080002'),
    r('80080002'),
  ])
  assert.deepEqual(readArchive(parsed), parsed)
  assert.doesNotMatch(JSON.stringify(parsed), /"kind":"投影"/)
})
test('物品类型 · 星级、类型字段、素材库或五星卡池冲突时不能猜测或静默改写', () => {
  const missing = { ...r('1102'), kind: undefined }
  assert.throws(() => normalize({ ...missing, star: 3 }, 1, cat), /星级.*角色活动.*散华.*未提供/)
  assert.throws(() => normalize({ ...missing, id: '9988' }, 1, cat), /未知物品类型/)
  assert.throws(() => normalize({ ...r('1102'), resourceType: 'weapon' }, 1, cat), /互相冲突/)
  assert.throws(() => normalize({ ...missing, kind: 'weapon' }, 1, cat), /与素材库不符/)
  assert.throws(
    () => normalize({ ...r('21010015'), kind: '新类型' }, 1, cat),
    /五星物品类型与卡池不符.*角色活动.*浩境粼光.*新类型/,
  )
})
test('物品类型 · 诊断指出卡池、名称、编号及原始类型，不输出查询凭据或整个对象', () => {
  const row = { ...r('1102', 12), id: '9911', name: '测试物品' }
  for (const [kind, expected] of [
    ['新类别', '新类别'],
    [7, '7'],
    [undefined, '未提供'],
    ['  ', '空白'],
    [url, '已隐藏'],
    [{ link: url }, '对象'],
    ['\u202e新\n类别', '新类别'],
  ] as const) {
    assert.throws(
      () => readArchive({ uid: ten.uid, draws: [draws[0], { ...row, kind }] }, cat),
      (e: Error) => {
        assert.match(e.message, /第 2 条.*未知物品类型.*角色忆旅.*测试物品.*9911.*已取消本次导入/)
        assert.ok(e.message.includes('原始类型「' + expected + '」'))
        assert.doesNotMatch(e.message, /https|fixture|record_id|123456789|\u202e|\n/)
        return true
      },
    )
  }
})
test('Wuwa Gacha Tool 分池 JSON 还原同秒顺序，拒绝模拟或混池记录', () => {
  const raw = draws
    .slice()
    .reverse()
    .map((v) => ({
      name: v.name,
      resourceType: v.kind,
      resourceId: v.id,
      qualityLevel: v.star,
      cardPoolType: official[1],
      time: v.time,
    }))
  assert.deepEqual(readArchive({ uid: ten.uid, 1: raw, 2: [] }).draws, draws)
  assert.throws(() => readArchive({ uid: ten.uid, 2: raw }), /卡池/)
  assert.throws(() => readArchive({ uid: ten.uid, 1: [{ ...raw[0], isMock: true }] }), /模拟/)
})
test('近似 100% 不等于保底，未达到上限时仍然有缺口', () => {
  const a = calculate({ ...initial, goal: 6, weapon: 5, star: 1519 * 160 }, 0, 0, false)
  assert.ok(a.probability < 1)
  assert.equal(a.missing, 160)
})
test('模拟样本各池尾部抽数稳定排序，截断部分不混入统计', () => {
  const d = analyze(book, cat)
  assert.deepEqual(
    d.list.map((v) => v.pity),
    [47, 19, 33, 7, 24],
  )
  assert.equal(d.gold.length, 21)
  assert.equal(d.rows.length, 1231)
})

import { parseTable, appendPage, review, tableBook, type TablePage } from '../src/visible'
import { scanPages } from '../src/scanner'
function fakePage(page: number, total = 3, list = draws.slice(0, 5)) {
  return parseTable(
    '1 ' + page + ' ' + total + '\n' + list.map((d) => d.id + ' ' + d.time).join('\n'),
    cat,
  )
}
test('画面识别 · 同秒十连跨页，单页待续且不误导入，双页完整逆序', () => {
  const batch: TablePage[] = []
  const first = fakePage(1),
    second = fakePage(2, 3, draws.slice(5))
  assert.equal(appendPage(batch, first), true)
  assert.equal(appendPage(batch, first), false)
  assert.equal(review(batch).pending, 5)
  assert.throws(() => tableBook(batch, '100000001'))
  appendPage(batch, second)
  const b = tableBook(batch, '100000001')
  assert.deepEqual(b.draws, [...draws].reverse())
  assert.equal(mergeDraws(b.draws, b.draws).length, 10)
  assert.throws(() => tableBook(batch, '200000001'))
})
test('画面识别 · 忽略边界未完成批次，最后一页不满 5 行', () => {
  const recent = draws.map((d, i) => ({ ...d, time: '2026-03-02 10:00:0' + (i < 3 ? '5' : '4') }))
  const batch = [fakePage(1, 2, recent.slice(0, 5))]
  assert.equal(review(batch).pending, 2)
  assert.equal(tableBook(batch, '123456789').draws.length, 3)
  appendPage(batch, fakePage(2, 2, recent.slice(5, 7)))
  assert.equal(tableBook(batch, '123456789').draws.length, 7)
})
test('画面识别 · 卡池改变、页数改变、同页内容冲突、跳页、倒序异常均阻止合并', () => {
  const batch = [fakePage(1)]
  assert.throws(() => appendPage(batch, fakePage(3)))
  assert.throws(() => appendPage(batch, fakePage(2, 4)))
  assert.throws(() => appendPage(batch, { ...fakePage(2), pool: 2 }))
  assert.throws(() => appendPage(batch, fakePage(1, 3, draws.slice(5))))
  assert.throws(() =>
    appendPage(
      batch,
      fakePage(
        2,
        3,
        draws.slice(5).map((d) => ({ ...d, time: '2026-12-02 01:02:03' })),
      ),
    ),
  )
  assert.equal(batch.length, 1)
})
test('画面识别 · 拒绝未知物品、坏日期、同页时间倒置和缺行', () => {
  assert.throws(() => parseTable('1 1 1\n007 2025-02-28 16:30:49', cat))
  assert.throws(() => parseTable('1 1 1\n1102 2025-02-29 16:30:49', cat))
  assert.throws(() => parseTable('1 1 1\n1102 2025-02-28 16:30:49\n1102 2025-03-01 12:00:00', cat))
  assert.throws(() => parseTable('1 1 2\n1102 2025-02-28 16:30:49', cat))
})
test('画面识别 · 连续扫描重复页不响第二声，末页自动结束', async () => {
  const batch: TablePage[] = [],
    queue = [fakePage(1, 2), fakePage(1, 2), fakePage(2, 2)]
  let beeps = 0
  await scanPages(
    batch,
    async () => queue.shift()!,
    () => false,
    () => beeps++,
  )
  assert.equal(beeps, 2)
  assert.equal(batch.length, 2)
  await assert.rejects(
    () =>
      scanPages(
        [],
        async () => 14,
        () => false,
        () => {},
      ),
    /简体中文/,
  )
})

test('账号 · 本地切换和重启保留选中项，各自的规划、历史和本地备注互不影响', () => {
  const dir = fs.mkdtempSync('_work/accounts-')
  const other = '176000012'
  let db = new Ledger(dir)
  db.import(ten, '档案甲')
  db.import({ ...ten, uid: other, draws: ten.draws.slice(0, 3) }, '档案乙')
  db.savePlan(ten.uid, { ...initial, star: 25600 })
  db.savePlan(other, { ...initial, star: 1000 })
  db.setAlias(ten.uid, '  主号  ')
  const before = db.state()
  assert.equal(before.active, other)
  assert.throws(() => db.setActive('123000999'), /无此账号/)
  assert.throws(() => db.setAlias('123000999', '不存在'), /无此账号/)
  assert.throws(() => db.setAlias(other, '1'.repeat(17)), /备注/)
  assert.throws(() => db.setAlias(other, '甲\n乙'), /备注/)
  assert.deepEqual(db.state(), before)
  db.setActive(ten.uid)
  db.close()
  db = new Ledger(dir)
  const current = db.state()
  assert.equal(current.active, ten.uid)
  assert.equal(current.accounts.find((a) => a.uid === ten.uid)?.alias, '主号')
  assert.equal(current.history[0].source, '档案甲')
  assert.equal(current.book?.draws.length, ten.draws.length)
  assert.equal(current.book?.plan?.star, 25600)
  assert.ok(!JSON.stringify(current.book).includes('主号'))
  assert.deepEqual(before.backups, current.backups)
  db.setActive(other)
  assert.equal(db.state().book?.plan?.star, 1000)
  assert.deepEqual(db.state(), before)
  db.setAlias(ten.uid, '')
  assert.equal(db.state().accounts.find((a) => a.uid === ten.uid)?.alias, '')
  db.close()
})
test('账号 · 云端登录按已验证 UID 复用，新登录取消不影响旧会话，清除后不再复用', async () => {
  const cleared: object[] = []
  const profiles = new CloudProfiles(
    () => ({}),
    async (p) => {
      cleared.push(p)
    },
  )
  const first = profiles.start('')
  await first.finish('100000001')
  const cancelled = profiles.start('100000001', true)
  assert.notEqual(cancelled.profile, first.profile)
  await cancelled.finish()
  assert.equal(cleared[0], cancelled.profile)
  const second = profiles.start('100000001', true)
  await second.finish('100000002')
  assert.equal(profiles.start('100000001').profile, first.profile)
  const retry = profiles.start('100000002')
  assert.equal(retry.profile, second.profile)
  await retry.finish()
  assert.equal(cleared.length, 1)
  const replacement = profiles.start('100000002', true)
  await replacement.finish('100000002')
  assert.equal(cleared[1], second.profile)
  await profiles.clearAll()
  assert.equal(cleared.length, 4)
  assert.notEqual(profiles.start('100000001').profile, first.profile)
  assert.notEqual(profiles.start('100000002').profile, replacement.profile)
})
test('登录状态 · 重启按 UID 找回分区，新登录独立，异常退出未确认的分区无法复用', async () => {
  const dir = fs.mkdtempSync('_work/login-')
  let db = new Ledger(dir)
  const cleared: string[] = [],
    flushed: string[] = []
  const restart = () =>
    new CloudProfiles(
      (key) => ({ key }),
      async (p) => {
        cleared.push(p.key)
      },
      db,
      async (p) => {
        flushed.push(p.key)
      },
    )
  let cloud = restart()
  const a = cloud.start('')
  await a.finish('100000001')
  const b = cloud.start('100000001', true)
  await b.finish('100000002')
  const pending = cloud.start('100000002', true)
  db.close()
  db = new Ledger(dir)
  cloud = restart()
  assert.equal(cloud.start('100000001').profile.key, a.profile.key)
  assert.equal(cloud.start('100000002').profile.key, b.profile.key)
  assert.deepEqual(flushed, [a.profile.key, b.profile.key])
  await cloud.discardPending()
  assert.deepEqual(cleared, [pending.profile.key])
  await cloud.clearAll()
  assert.equal(cleared.length, 3)
  assert.equal(db.get('cloudPartitionsV1'), '{}')
  assert.notEqual(restart().start('100000001').profile.key, a.profile.key)
  assert.ok(!db.get('cloudPartitionsV1').includes('http'))
  db.close()
})
test('登录状态 · 清理失败仍立即停止复用，重启可再次清除', async () => {
  const db = new Ledger(fs.mkdtempSync('_work/revoked-'))
  const bad = new CloudProfiles(
    (key) => ({ key }),
    async () => {
      throw Error('fixture')
    },
    db,
  )
  const original = bad.start('')
  await original.finish('100000001')
  await assert.rejects(bad.clearAll(), /清除/)
  const good = new CloudProfiles(
    (key) => ({ key }),
    async () => {},
    db,
  )
  assert.notEqual(good.start('100000001').profile.key, original.profile.key)
  await good.clearAll()
  assert.equal(db.get('cloudPartitionsV1'), '{}')
  db.close()
})
test('登录状态 · 普通同步不能把 A 的分区改绑给 B，更新登录写入失败保留原分区', async () => {
  let index = '',
    failed = false
  const create = () =>
    new CloudProfiles(
      (key) => ({ key }),
      async () => {},
      {
        get: () => index,
        put: (_key, value) => {
          if (failed) throw Error('写入失败')
          index = value
        },
      },
    )
  const profiles = create()
  const a = profiles.start('')
  await a.finish('100000001')
  const b = profiles.start('100000001', true)
  await b.finish('100000002')
  const original = index
  await assert.rejects(profiles.start('100000001').finish('100000002'), /档案不一致/)
  const retry = profiles.start('100000001', true)
  failed = true
  await assert.rejects(retry.finish('100000001'), /写入失败/)
  failed = false
  await profiles.discardPending()
  assert.equal(index, original)
  for (const saved of [profiles, create()]) {
    assert.equal(saved.start('100000001').profile.key, a.profile.key)
    assert.equal(saved.start('100000002').profile.key, b.profile.key)
    assert.ok(saved.has('100000001') && saved.has('100000002'))
    assert.ok(!saved.has('100000003'))
  }
})
const cloudTestLink = url.replace(
  'player_id=0',
  'player_id=123456789&resources_id=pool&record_id=fixture%2Btest&svr_id=cn',
)
const fakeOnline = (async (_dest, opt) => {
  const args = JSON.parse(String(opt?.body))
  const pool = Number(args.cardPoolType)
  const c = pool === 3 ? '角色调谐（常驻池）' : pool === 4 ? '武器调谐（常驻池）' : official[pool]
  return Response.json({
    code: 0,
    data: [3, 4].includes(pool)
      ? [
          {
            name: '模拟武器',
            time: '2026-01-01 11:11:11',
            resourceType: '武器',
            resourceId: 95,
            qualityLevel: 3,
            cardPoolType: c,
          },
        ]
      : [],
  })
}) as typeof fetch
const syncMock = () => {
  const events: string[] = []
  const options = {
    mode: 'auto' as const,
    local: () => {
      events.push('本机')
      return { link: url, old: false, source: '本机' }
    },
    cloud: async () => {
      events.push('云')
      return cloudTestLink
    },
    approve: async () => true,
    fetcher: fakeOnline,
  }
  return { options, events }
}
test('同步 · 云鸣潮、粘贴与本机日志共用当前素材库，未知类型按物品 ID 还原', async () => {
  const updated: Catalog = {
    ...cat,
    '9991': { id: '9991', name: '新角色', kind: '角色', star: 5 },
  }
  for (const mode of ['cloud', 'link', 'auto'] as const) {
    const { options } = syncMock()
    let loads = 0
    const result = await synchronize({
      ...options,
      mode,
      raw: androidLink,
      catalog: async () => {
        loads++
        return updated
      },
      fetcher: async (_dest, opt) => {
        const pool = Number(JSON.parse(String(opt?.body)).cardPoolType)
        const row = { time: draws[0].time, resourceType: '其他' }
        const data = pool === 1 ? [
          { ...row, resourceId: 9991, name: '新角色', qualityLevel: 5 },
          { ...row, resourceId: 80080002, name: '投影·心象长刃', qualityLevel: 3 },
        ] : []
        return Response.json({ code: 0, data })
      },
    })
    assert.equal(loads, 1)
    assert.equal(result.counts[0], 2)
    assert.equal(result.counts.length, 13)
    assert.deepEqual(result.book.draws.map((d) => d.kind), ['武器', '角色'])
  }
})
test('同步 · 未知类型中止整批，不跳过单抽、不重复打开云端', async () => {
  const { options, events } = syncMock()
  let calls = 0
  await assert.rejects(
    synchronize({
      ...options,
      catalog: async () => cat,
      fetcher: async () => {
        calls++
        const unknown = { ...r('1102', 2), id: '99001', name: '未收录', kind: '新分类' }
        return Response.json({ code: 0, data: [calls === 1 ? r('1102') : unknown] })
      },
    }),
    /未知物品类型.*武器活动.*未收录.*新分类.*原有记录未更改/,
  )
  assert.equal(calls, 2)
  assert.deepEqual(events, ['本机'])
})
test('粘贴 · 仅向固定接口依次查询 13 池，不打开云鸣潮、不保存原文', async () => {
  const { options, events } = syncMock()
  const calls: number[] = []
  const result = await synchronize({
    ...options,
    mode: 'link',
    raw: webError,
    active: ten.uid,
    fetcher: async (dest, opt) => {
      assert.equal(dest, 'https://gmserver-api.aki-game2.com/gacha/record/query')
      const args = JSON.parse(String(opt?.body))
      calls.push(+args.cardPoolType)
      assert.deepEqual(args, { ...parseLink(androidLink), cardPoolType: String(calls.length) })
      return fakeOnline(dest, opt)
    },
  })
  assert.deepEqual(events, [])
  assert.deepEqual(
    calls,
    Array.from({ length: 13 }, (_, i) => i + 1),
  )
  assert.equal(result.counts.length, 13)
  assert.equal(result.failed.length, 0)
  assert.doesNotMatch(JSON.stringify(result), /fixture|record_id|ERR_INTERNET/)
})
test('粘贴 · 混合链接或取消切换账号时不发请求，不回退到云端', async () => {
  const { options, events } = syncMock()
  let sent = 0
  const config = {
    ...options,
    mode: 'link' as const,
    raw: webError,
    active: '100000009',
    approve: async () => false,
    fetcher: async () => {
      sent++
      return Response.json({ code: -1 })
    },
  }
  await assert.rejects(synchronize(config), /取消切换/)
  await assert.rejects(synchronize({ ...config, raw: webError + '\n' + url }), /多条/)
  assert.equal(sent, 0)
  assert.deepEqual(events, [])
})
test('同步 · 有效会话进度直接进入各池，官网要求登录时才报告等待', async () => {
  const { options } = syncMock()
  const steps: string[] = []
  const progress = (v: { phase: string }) => steps.push(v.phase)
  await synchronize({ ...options, mode: 'cloud', progress })
  assert.equal(steps[0], '检查云鸣潮登录状态')
  assert.ok(!steps.includes('等待云鸣潮'))
  steps.length = 0
  await synchronize({
    ...options,
    mode: 'cloud',
    progress,
    cloud: async (_r, visible) => {
      visible()
      return cloudTestLink
    },
  })
  assert.deepEqual(steps.slice(0, 3), ['检查云鸣潮登录状态', '等待云鸣潮', '云鸣潮'])
})
test('同步 · 所选账号与官网 UID 不一致时，直接云端与本机回退均禁止查询和切换', async () => {
  for (const mode of ['auto', 'cloud'] as const) {
    const { options, events } = syncMock()
    await assert.rejects(
      synchronize({
        ...options,
        mode,
        active: '100000001',
        local: () => {
          throw new Notice('本机日志与所选账号不匹配')
        },
        approve: async () => assert.fail('普通同步不能通过确认框改绑账号'),
        fetcher: async () => assert.fail('不应查询其他账号的卡池'),
      }),
      /登录其他账号并同步/,
    )
    assert.deepEqual(events, ['云'])
  }
})
test('同步 · 仅有效官网记录页的错号会撤销原分区，其他账号重启后仍可复用', async () => {
  let index = ''
  const cleared: string[] = []
  const restart = () =>
    new CloudProfiles(
      (key) => ({ key }),
      async ({ key }) => {
        cleared.push(key)
      },
      {
        get: () => index,
        put: (_key, value) => {
          index = value
        },
      },
    )
  const profiles = restart()
  const active = '100000001',
    other = '123456789'
  const a = profiles.start('')
  await a.finish(active)
  const b = profiles.start(active, true)
  await b.finish(other)
  const { options } = syncMock()
  const login = profiles.start(active)
  const sync = { ...options, active, mode: 'cloud' as const, onCloudMismatch: login.revokeMismatch }
  const correct = cloudTestLink.replaceAll(other, active)
  for (const raw of [
    '',
    cloudTestLink.replaceAll(other, 'invalid'),
    cloudTestLink.replace('aki-game.com', 'example.com'),
  ])
    await assert.rejects(synchronize({ ...sync, cloud: async () => raw }), /未提供有效/)
  const ctrl = new AbortController()
  await assert.rejects(
    synchronize({
      ...sync,
      signal: ctrl.signal,
      cloud: async () => {
        ctrl.abort()
        return cloudTestLink
      },
    }),
    /取消/,
  )
  await assert.rejects(
    synchronize({
      ...sync,
      cloud: async () => correct,
      fetcher: async () => Response.json({ code: 0, playerId: other, data: [] }),
    }),
    /响应账号不一致/,
  )
  assert.deepEqual(cleared, [])
  assert.equal(profiles.start(active).profile, a.profile)
  await assert.rejects(synchronize(sync), /官网登录账号与当前档案不一致/)
  await login.finish()
  assert.deepEqual(cleared, [a.profile.key])
  assert.equal(profiles.start(other).profile, b.profile)
  const reopened = restart()
  assert.equal(reopened.start(other).profile.key, b.profile.key)
  assert.ok(!reopened.has(active))
  assert.notEqual(reopened.start(active).profile.key, a.profile.key)
})
test('同步 · 独立登录跳过本机，同号或换号都先核对，取消后不发请求', async () => {
  for (const active of ['123456789', '100000001']) {
    const { options, events } = syncMock()
    const config = {
      ...options,
      mode: 'newCloud' as const,
      active,
      onCloudMismatch: async () => assert.fail('新登录不应撤销原分区'),
      approve: async (uid: string) => {
        events.push(uid)
        return false
      },
      fetcher: async () => assert.fail('取消后不应发请求'),
    }
    await assert.rejects(synchronize(config), /取消/)
    assert.deepEqual(events, ['云', '123456789'])
    const result = await synchronize({ ...options, mode: 'newCloud', active })
    assert.equal(result.book.uid, '123456789')
    assert.deepEqual(events, ['云', '123456789', '云'])
  }
})
test('同步 · 常驻池实际名称可正常归类，角色与武器仍严格隔离', async () => {
  const v = await request(url, fakeOnline)
  assert.deepEqual(
    v.book.draws.map((d) => d.pool),
    [3, 4],
  )
  assert.deepEqual(v.counts, [0, 0, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0])
  assert.throws(() =>
    normalize({ ...r('1102', 3), pool: undefined, cardPoolType: '武器调谐（常驻池）' }, 3),
  )
})
test('同步 · 本机命中时不打开云窗口，同时返回 13 个池的计数', async () => {
  const { options, events } = syncMock()
  const steps: number[] = []
  const v = await synchronize({ ...options, progress: (x) => steps.push(x.done) })
  assert.deepEqual(events, ['本机'])
  assert.equal(steps.at(-1), 13)
  assert.equal(v.failed.length, 0)
  assert.equal(v.counts.length, 13)
  assert.ok(!JSON.stringify(v).includes('fixture'))
})
test('同步 · 当前日志、上一份日志、备份日志与重复账号候选', () => {
  const root = fs.mkdtempSync('_work/testlog-')
  const f = root + '/Client/Saved/Logs'
  fs.mkdirSync(f, { recursive: true })
  fs.writeFileSync(f + '/Client-prev.log', url)
  fs.writeFileSync(f + '/Client.log', '')
  fs.writeFileSync(f + '/Client-backup-2026.03.20-13.14.15.log', url.replace('123456789', '176000012'))
  assert.equal(scanLogs(root).candidates.length, 2)
  assert.throws(() => localCandidate(root), /账号/)
  assert.equal(localCandidate(root, '123456789').old, true)
  fs.writeFileSync(f + '/Client.log', Buffer.from(url, 'utf16le'))
  assert.equal(localCandidate(root).old, false)
  assert.equal(scanLogs(root).candidates.length, 2)
})
test('账号 · 切换后本机唯一本地日志属于另一账号，跳过它并用所选账号走云端', async () => {
  const dir = fs.mkdtempSync('_work/switch-')
  const other = url.replace('123456789', '176000012')
  fs.writeFileSync(dir + '/Client.log', other)
  assert.equal(localCandidate(dir).link, other)
  assert.throws(() => localCandidate(dir, '123456789'), /不匹配/)
  const { options, events } = syncMock()
  const result = await synchronize({
    ...options,
    active: '123456789',
    local: () => localCandidate(dir, '123456789'),
    approve: async () => false,
  })
  assert.deepEqual(events, ['云'])
  assert.equal(result.book.uid, '123456789')
})
test('同步 · 日志无结果、链接已过期、直接云端三种入口', async () => {
  const { options, events } = syncMock()
  const dir = fs.mkdtempSync('_work/testlog-')
  fs.writeFileSync(dir + '/Client.log', 'no link')
  assert.equal((await synchronize({ ...options, local: () => localCandidate(dir) })).source, '云鸣潮')
  let calls = 0
  assert.equal(
    (
      await synchronize({
        ...options,
        fetcher: async (...args) => (++calls <= 2 ? Response.json({ code: -1 }) : fakeOnline(...args)),
      })
    ).source,
    '云鸣潮',
  )
  assert.equal((await synchronize({ ...options, mode: 'cloud' })).source, '云鸣潮')
  assert.deepEqual(events, ['云', '本机', '云', '云'])
})
test('云鸣潮 · 中文正式版名称改为 ASCII 标识，保留引擎和版本', () => {
  const original =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) 潮迹/1.1.0 Chrome/156.0.8078.159 Electron/45.8.2 Safari/537.36'
  const fixed = cloudUserAgent(original)
  assert.equal(fixed, original.replace('潮迹/', 'TideLedger/'))
  assert.match(fixed, /^[\x20-\x7e]+$/)
  assert.equal(cloudUserAgent(fixed), fixed)
  const dev = 'Mozilla/5.0 Chrome/156.0.8078.159 Electron/45.8.2 Safari/537.36'
  assert.equal(cloudUserAgent(dev), dev)
})
test('同步 · 云鸣潮官方页面与记录页严格限定，拒绝伪域名和其他页面', () => {
  assert.ok(cloudPage('https://mc.kurogames.com/cloud/index.html#/'))
  assert.ok(historyPage(cloudTestLink))
  assert.ok(!historyPage(cloudTestLink.replace('aki-game.com', 'aki-game.com.example.org')))
  assert.ok(!historyPage(cloudTestLink.replace('aki/gacha', 'evil/gacha')))
  assert.ok(!cloudPage('https://mc.kurogames.com.invalid/cloud/'))
  assert.ok(!cloudPage('http://mc.kurogames.com/cloud/'))
  assert.ok(!cloudPage('https://mc.kurogames.com/other'))
})
test('同步 · 主动取消和账号不匹配不触发云端，不自动切换', async () => {
  const { options, events } = syncMock()
  const ctrl = new AbortController()
  ctrl.abort()
  await assert.rejects(synchronize({ ...options, signal: ctrl.signal }), /取消/)
  await assert.rejects(
    synchronize({ ...options, active: '176000012', approve: async () => false }),
    /取消/,
  )
  await assert.rejects(
    synchronize({
      ...options,
      fetcher: async () => Response.json({ code: 0, playerId: '999999999', data: [] }),
    }),
    /账号/,
  )
  assert.ok(!events.includes('云'))
})
test('同步 · 单池失败不丢失后续卡池，零抽与失败明确区分', async () => {
  let n = 0
  const v = await request(url, async (...args) => {
    if (++n === 1) throw Error('offline')
    return fakeOnline(...args)
  })
  assert.equal(n, 13)
  assert.equal(v.counts[0], null)
  assert.equal(v.counts[1], 0)
  assert.equal(v.counts[2], 1)
})
test('同步 · 13 池导入写入隔离账本，第二次新增零，临时链接不落盘', async () => {
  const { options } = syncMock()
  const v = await synchronize({ ...options, mode: 'cloud' })
  const dir = fs.mkdtempSync('_work/testdb-')
  const db = new Ledger(dir)
  assert.equal(db.import(v.book, v.source), 2)
  assert.equal(db.import(v.book, v.source), 0)
  db.close()
  for (const f of fs.readdirSync(dir, { recursive: true }) as string[]) {
    const p = dir + '/' + f
    if (fs.statSync(p).isFile()) assert.ok(!fs.readFileSync(p).includes('fixture'))
  }
})
