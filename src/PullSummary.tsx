import React, { useMemo, useState } from 'react'
import { ChevronLeft, ChevronRight, CircleHelp, Layers, LayoutGrid } from 'lucide-react'
import { Avatar, Badge, bound, cat, day, dec, num, type Data } from './common'
import { artURL } from './materialRuntime'
import { minSamples } from './math'
import { label } from './model'
import { isTarget, type Pool, type Row } from './stats'
import { pullSummary, versionSummaries, type Reward } from './summary'
import './summary.css'

type Open = (row: Row) => void
type Collection = ReturnType<typeof pullSummary>['golds']

function title(rank: number | null) {
  if (rank == null) return '样本不足'
  if (rank >= 99.9) return '千里挑一的欧皇'
  if (rank >= 90) return '欧气爆棚'
  if (rank >= 70) return '欧气正盛'
  if (rank >= 30) return '稳中有喜'
  if (rank >= 10) return '好事多磨'
  return '大器晚成'
}

function ArchiveRange({ rows, account }: { rows: Row[]; account: string }) {
  const first = day(rows[0].time)
  const last = day(rows.at(-1)!.time)
  return (
    <small className="recap-range">
      <span>{account}</span>
      <span>
        {first}
        {last !== first && ' – ' + last}
      </span>
    </small>
  )
}

function SummaryMetric({
  label,
  value,
  unit,
}: {
  label: string
  value: string | number | null
  unit: string
}) {
  return (
    <div>
      <strong data-wide={String(value).length >= 6}>
        {value ?? '暂无'}
        {value != null && <small>{unit}</small>}
      </strong>
      <span>{label}</span>
    </div>
  )
}

function Highlight({
  d,
  account,
  summary,
}: {
  d: Data
  account: string
  summary: ReturnType<typeof pullSummary>
}) {
  const { rank, samples, average, tags, winRate, character, weapon } = summary
  const [failed, fail] = useState('')
  const art = useMemo(() => {
    for (let i = d.gold.length - 1; i >= 0; i--) {
      const row = d.gold[i]
      const portrait = cat[row.id]?.portrait
      if (row.kind === '角色' && portrait) return artURL(portrait)
    }
  }, [d])
  const portrait = art === failed ? undefined : art
  const metrics = [
    ['小保底不歪', winRate == null ? null : +winRate.toFixed(1), '%'],
    ['五星数', num(d.gold.length), '金'],
    ['UP 角色均耗', character == null ? null : dec(character), '抽'],
    ['UP 武器均耗', weapon == null ? null : dec(weapon), '抽'],
  ] as const
  return (
    <section className="panel recap-highlight" aria-label="简略总结" data-portrait={!!portrait}>
      <div className="recap-intro">
        {portrait && (
          <img className="recap-art" src={portrait} alt="" onError={() => fail(portrait)} />
        )}
        <ArchiveRange rows={d.rows} account={account} />
        <h2>{title(rank)}</h2>
        <div className="recap-totals">
          <SummaryMetric label="全账号累计" value={num(d.rows.length)} unit="抽" />
          <SummaryMetric label="平均出金" value={average == null ? null : dec(average)} unit="抽" />
        </div>
      </div>
      <div className="recap-tags">
        {rank == null && <span>还需 {minSamples - samples} 段完整出金区间</span>}
        {tags.map((tag) => (
          <span key={tag}>{tag}</span>
        ))}
      </div>
      <div className="recap-metrics">
        {metrics.map(([text, value, unit]) => (
          <SummaryMetric key={text} label={text} value={value} unit={unit} />
        ))}
      </div>
    </section>
  )
}

function Counts({ collection }: { collection: Collection }) {
  return (
    <div className="recap-counts">
      <span>
        限定五星 <b>{num(collection.limited)}</b>
      </span>
      <span>
        常驻五星 <b>{num(collection.standard)}</b>
      </span>
      {collection.pending > 0 && (
        <span>
          待确认 <b>{num(collection.pending)}</b>
        </span>
      )}
    </div>
  )
}

function usePage(total: number, size: number) {
  const [selected, select] = useState(0)
  const pages = Math.ceil(total / size)
  const index = Math.max(0, Math.min(selected, pages - 1))
  const start = index * size
  const nav = pages > 1 && (
    <div className="recap-pages">
      <button
        className="ghost"
        aria-label="上一页"
        disabled={!index}
        onClick={() => select(index - 1)}
      >
        <ChevronLeft size={17} />
      </button>
      <span aria-live="polite">
        {index + 1} / {pages}
      </span>
      <button
        className="ghost"
        aria-label="下一页"
        disabled={index + 1 === pages}
        onClick={() => select(index + 1)}
      >
        <ChevronRight size={17} />
      </button>
    </div>
  )
  return { start, end: start + size, nav }
}

function RewardGrid({
  cards,
  open,
  each,
  version = false,
}: {
  cards: Reward[]
  open: Open
  each?: Row[]
  version?: boolean
}) {
  const total = each ? each.length : cards.length
  const { start, end, nav } = usePage(total, 28)
  const page = each
    ? each
        .slice(Math.max(0, total - end), total - start)
        .reverse()
        .map((row) => ({ row, up: Number(isTarget(row)), count: 1 }))
    : cards.slice(start, end)
  return (
    <>
      <div className="recap-items">
        {page.map(({ row, count, up }) => {
          const text =
            `${row.name} · ${row.star} 星 · ${count} 次` +
            (up ? ` · 其中 ${up} 次 UP` : '') +
            (each ? ` · ${row.time}` : '')
          return (
            <button
              className="ghost recap-item"
              key={row.no}
              data-star={row.star}
              data-up={up > 0}
              title={text}
              aria-label={text}
              onClick={() => open(row)}
            >
              <Avatar id={row.id} name={row.name} />
              {version && up > 0 && <span>UP</span>}
              {(version || count > 1) && (
                <b data-wide={count >= 10000}>
                  {!version && '×'}
                  {count}
                </b>
              )}
            </button>
          )
        })}
      </div>
      {nav}
    </>
  )
}

function Progress({ value, limit }: { value: number; limit: number }) {
  const ratio = Math.min(1, value / limit)
  return (
    <span className="recap-track" aria-hidden="true">
      <i
        data-level={ratio >= 0.9 ? 'late' : ratio >= 0.8 ? 'mid' : 'early'}
        style={{ width: ratio * 100 + '%' }}
      />
    </span>
  )
}

function PoolHistory({ g, open }: { g: Pool; open: Open }) {
  const { golds, limit, pity } = g
  const { start, end, nav } = usePage(golds.length, 8)
  const done = [5, 6, 7].includes(g.n) && golds.length > 0
  return (
    <div className="recap-history" aria-label={label(g.k) + '出金记录'}>
      {!done && (
        <div className="recap-line recap-current">
          <CircleHelp aria-hidden="true" size={24} />
          <div>
            <div className="recap-line-name">
              {g.invalid ? '记录待核对' : '当前垫抽'}
              <b>
                {g.low && '≥'}
                {num(pity)} / {limit} 抽
              </b>
            </div>
            <Progress value={pity} limit={limit} />
          </div>
        </div>
      )}
      {golds
        .slice(Math.max(0, golds.length - end), golds.length - start)
        .reverse()
        .map((r) => (
          <button className="ghost recap-line" key={r.no} onClick={() => open(r)} title={r.time}>
            <Avatar id={r.id} name={r.name} />
            <div>
              <div className="recap-line-name">
                <span>{r.name}</span>
                <Badge r={r} />
                <b>{bound(r)} 抽</b>
              </div>
              <Progress value={r.interval} limit={limit} />
            </div>
          </button>
        ))}
      {!golds.length && <p className="recap-empty">本池还没有五星记录</p>}
      {nav}
    </div>
  )
}

function Pulls({ d, collection, open }: { d: Data; collection: Collection; open: Open }) {
  const [each, setEach] = useState(false)
  const [pool, setPool] = useState('1')
  const current = d.groups.get(pool) ?? d.list[0]
  return (
    <div className="recap-pulls">
      <section className="panel">
        <div className="paneltop">
          <h2>五星收获</h2>
          {collection.cards.length < d.gold.length && (
            <button className="text" onClick={() => setEach(!each)}>
              {each ? <Layers size={15} /> : <LayoutGrid size={15} />}
              {each ? '合并显示' : '逐次显示'}
            </button>
          )}
        </div>
        {d.gold.length ? (
          <>
            <Counts collection={collection} />
            <RewardGrid
              key={String(each)}
              cards={collection.cards}
              each={each ? d.gold : undefined}
              open={open}
            />
          </>
        ) : (
          <p className="recap-empty">当前档案还没有五星记录</p>
        )}
      </section>
      <section className="panel">
        <div className="recap-pools" role="group" aria-label="总结卡池">
          {d.list.map((g) => (
            <button
              className="ghost"
              key={g.k}
              aria-pressed={g === current}
              onClick={(e) => {
                setPool(g.k)
                e.currentTarget.scrollIntoView({ block: 'nearest', inline: 'nearest' })
              }}
            >
              {label(g.k)}
            </button>
          ))}
        </div>
        <PoolHistory key={current.k} g={current} open={open} />
      </section>
    </div>
  )
}

function Versions({ rows, account, open }: { rows: Row[]; account: string; open: Open }) {
  const { recent, earlier, unassigned } = useMemo(() => versionSummaries(rows), [rows])
  const [more, showMore] = useState(false)
  return (
    <>
      <div className="recap-scope">
        <ArchiveRange rows={rows} account={account} />
        <small>仅统计限定池 · 星声折合含用券</small>
      </div>
      <div className="recap-versions">
        {(more ? [...recent, ...earlier] : recent).map((v) => (
          <section className="panel recap-version" key={v.version} data-empty={!v.total}>
            <div className="recap-version-head">
              <div className="recap-version-title">
                <h2>V{v.version} 限定卡池</h2>
                <small>{v.start} 起</small>
              </div>
              {v.total ? (
                <>
                  <div className="recap-measures" data-wide={v.total >= 10000}>
                    <div>
                      <b>{num(v.total)}</b>
                      <small>总抽数</small>
                    </div>
                    <div>
                      <b>{num(v.five)}</b>
                      <small>五星</small>
                    </div>
                    <div>
                      <b>{num(v.four)}</b>
                      <small>四星</small>
                    </div>
                    <div className="recap-cost">
                      <b>{num(v.total * 160)}</b>
                      <small>折合星声</small>
                    </div>
                  </div>
                  <Counts collection={v} />
                </>
              ) : (
                <span>暂无限定池记录</span>
              )}
            </div>
            {v.total > 0 &&
              (v.cards.length ? (
                <div>
                  <RewardGrid cards={v.cards} open={open} version />
                </div>
              ) : (
                <p className="recap-empty">暂未获得四星或五星</p>
              ))}
          </section>
        ))}
      </div>
      {earlier.length > 0 && (
        <button className="text recap-more" onClick={() => showMore(!more)} aria-expanded={more}>
          {more ? '收起早期版本' : `查看更早的 ${earlier.length} 个版本`}
        </button>
      )}
      {unassigned > 0 && (
        <p className="note">另有 {num(unassigned)} 抽超出版本日历范围，仍计入总抽卡数。</p>
      )}
      <details className="note recap-note">
        <summary>版本统计说明</summary>
        <p>
          按国服更新日期统计角色和武器的活动、新旅、联动及忆旅池。每抽折合 160
          星声，含用券唤取，不代表实际支出。 UP 角标表示这件物品至少一次是当期
          UP，四星仅标注有排期依据的记录。
        </p>
      </details>
    </>
  )
}

export function PullSummary({
  d,
  account,
  open,
  versions,
}: {
  d: Data
  account: string
  open: Open
  versions: boolean
}) {
  const summary = useMemo(() => (versions ? null : pullSummary(d)), [d, versions])
  if (!summary) return <Versions rows={d.rows} account={account} open={open} />
  return (
    <>
      <Highlight d={d} account={account} summary={summary} />
      <Pulls d={d} collection={summary.golds} open={open} />
      <details className="note recap-note">
        <summary>统计说明</summary>
        <p>
          称号按 80 抽保底池的 {num(summary.samples)} 段有效区间与社区模型对照，
          {summary.rank == null
            ? `满 ${minSamples} 段才评级`
            : `模型百分位为 ${summary.rank.toFixed(1)}%`}
          ，不代表全服排名。 平均出金只计完整区间，不含感恩定向池。UP 均耗只计完整周期，含前置歪。
          连胜和连歪按各角色池的小保底分别计算。≥ 表示记录可能不完整。
        </p>
      </details>
    </>
  )
}
