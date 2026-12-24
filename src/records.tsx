import { artURL } from './materialRuntime'
import { PullSummary } from './PullSummary'
import React, { useMemo, useRef, useState } from 'react'
import {
  GalleryHorizontalEnd,
  ChartNoAxesColumn,
  Rows3,
  Search,
  CalendarDays,
  RotateCcw,
  ChevronLeft,
  ChevronRight,
  Swords,
  UsersRound,
  ArrowRight,
  ChevronDown,
  ImageDown,
} from 'lucide-react'
import { type Archive, label, hard, isEvent } from './model'
import { type Row, paired, intervals, streaks, upAvg, isTarget } from './stats'
import { avg, sum } from './math'
import {
  Avatar,
  cat,
  Modal,
  Nothing,
  day,
  dec,
  Badge,
  GoldLine,
  Kpis,
  bound,
  percent,
  cash,
  num,
  type Data,
} from './common'
const homeViews = ['卡池概况', '抽卡总结', '近期版本总结'] as const
export type HomeView = (typeof homeViews)[number]
type HomeProps = {
  d: Data
  open: (r: Row) => void
  browse: (k: string) => void
}

export function Home({
  account,
  view,
  change,
  ...props
}: HomeProps & { account: string; view: HomeView; change: (view: HomeView) => void }) {
  return (
    <>
      <div className="home-views" role="group" aria-label="唤取总览视图">
        {homeViews.map((name) => (
          <button
            className="ghost"
            key={name}
            aria-pressed={view === name}
            onClick={() => change(name)}
          >
            {name}
          </button>
        ))}
      </div>
      {view === '卡池概况' ? (
        <Dashboard {...props} />
      ) : (
        <PullSummary
          d={props.d}
          account={account}
          open={props.open}
          versions={view === '近期版本总结'}
        />
      )}
    </>
  )
}

function Dashboard({ d, open, browse }: HomeProps) {
  const s = streaks(d.list.flatMap((g) => g.golds))
  const last = [...d.gold].reverse()
  const average = avg(intervals(d.gold))
  const up = upAvg(d.gold)
  return (
    <>
      <details className="account-totals">
        <summary>
          <span>
            累计唤取
            <b>
              {num(d.rows.length)}
              <small>抽</small>
            </b>
          </span>
          <span>
            五星
            <b>
              {num(d.gold.length)}
              <small>个</small>
            </b>
          </span>
          <span>
            四星
            <b>
              {num(d.four)}
              <small>个</small>
            </b>
          </span>
          <span>
            平均出金
            <b>
              {dec(average)}
              {average != null && <small>抽</small>}
            </b>
          </span>
          <span>
            小保底不歪<b>{percent(s.percent)}</b>
          </span>
          <span>
            UP 角色均耗
            <b>
              {dec(up)}
              {up != null && <small>抽</small>}
            </b>
          </span>
          <ChevronDown size={16} aria-hidden="true" />
        </summary>
        <div className="note">
          全账号共折合 {num(d.rows.length * 160)} 星声（含用券唤取）。 五星占{' '}
          {percent((100 * d.gold.length) / d.rows.length)}，四星占{' '}
          {percent((100 * d.four) / d.rows.length)}。 小保底
          {s.w + s.l ? ` ${s.w} 胜 ${s.l} 负` : '暂无可判定记录'}。 平均出金仅计完整区间，UP
          角色均耗包含前置歪。
        </div>
      </details>
      <div className="dashboard">
        <section className="panel pools">
          <div className="paneltop">
            <h2>卡池进度</h2>
            <small>当前垫抽 / 五星保底</small>
          </div>
          {d.list.map((g) => {
            const recent = g.golds.at(-1),
              done = [5, 6, 7].includes(g.n) && !!recent
            const state = g.invalid
              ? '记录待核对'
              : done
                ? '已完成'
                : isEvent(g.n)
                  ? g.guarantee === null
                    ? '保底待确认'
                    : g.guarantee
                      ? '大保底'
                      : '小保底'
                  : ''
            return (
              <button key={g.k} className="pool" onClick={() => browse(g.k)}>
                {recent ? (
                  <Avatar id={recent.id} name={recent.name} large />
                ) : (
                  <div className="avatar big">
                    {[2, 4, 9, 11, 13].includes(g.n) ? <Swords /> : <UsersRound />}
                  </div>
                )}
                <div className="grow pool-readout">
                  <div className="pool-title">
                    <strong>{label(g.k)}</strong>
                    {state && (
                      <span data-warning={g.invalid || (isEvent(g.n) && g.guarantee === null)}>
                        · {state}
                      </span>
                    )}
                  </div>
                  <b className="pool-pity">
                    {g.low && '≥'}
                    {num(g.pity)} <small>/ {g.limit}</small>
                  </b>
                  {!done && !g.invalid && (
                    <span className="pool-left">
                      至多 <b>{g.limit - g.pity}</b> 抽出金
                    </span>
                  )}
                  <span className="track" aria-hidden="true">
                    <i style={{ width: Math.min(100, (g.pity / g.limit) * 100) + '%' }} />
                  </span>
                  <small className="pool-total">
                    共 {num(g.total)} 抽 · {num(g.golds.length)} 个五星
                  </small>
                </div>
              </button>
            )
          })}
          {d.list.some((g) => g.low) && (
            <p className="note">≥ 表示记录可能从中途开始。可在数据管理中确认卡池起点。</p>
          )}
        </section>
        <section className="panel recents">
          <div className="paneltop">
            <h2>最近五星</h2>
            <button className="text" onClick={() => browse('')}>
              全部记录 <ArrowRight size={14} />
            </button>
          </div>
          {last.slice(0, 7).map((r) => (
            <GoldLine r={r} open={open} key={r.no} />
          ))}
          {!last.length && <Nothing text="记录中还没有五星" />}
        </section>
      </div>
    </>
  )
}

export function Gallery({
  d,
  open,
  init,
  exportImage,
}: {
  d: Data
  open: (r: Row) => void
  init: string
  exportImage: () => void
}) {
  const [k, K] = useState(init),
    [kind, Kind] = useState(''),
    [rarity, Rarity] = useState('5'),
    [query, Q] = useState(''),
    [start, S] = useState(''),
    [end, E] = useState(''),
    [dates, showDates] = useState(false),
    [page, P] = useState(0),
    [view, V] = useState(0)
  const dateButton = useRef<HTMLButtonElement>(null)
  const hasDate = !!(start || end)
  const hasFilters = !!(k || kind || rarity !== '5' || query || hasDate)
  function clearFilters() {
    K('')
    Kind('')
    Rarity('5')
    Q('')
    S('')
    E('')
    P(0)
    showDates(false)
  }
  const filtered = useMemo(
    () =>
      d.rows
        .filter(
          (r) =>
            (!k || r.k === k) &&
            (!kind || kind === r.kind) &&
            (!rarity || +rarity === r.star) &&
            r.name.includes(query.trim()) &&
            (!start || r.time.slice(0, 10) >= start) &&
            (!end || r.time.slice(0, 10) <= end),
        )
        .reverse(),
    [k, kind, rarity, query, start, end, d],
  )
  const size = view === 0 ? 24 : 40,
    total = Math.max(1, Math.ceil(filtered.length / size)),
    index = Math.min(page, total - 1),
    list = filtered.slice(index * size, (index + 1) * size)
  function jump(i: number) {
    P(i)
    document.querySelector('main')?.scrollTo(0, 0)
  }
  return (
    <>
      <div
        className="gallery-filters"
        onChangeCapture={() => P(0)}
        onKeyDown={(e) => {
          if (dates && e.key === 'Escape') {
            showDates(false)
            dateButton.current?.focus()
          }
        }}
      >
        <div className="gallery-selects">
          <select aria-label="卡池" value={k} onChange={(e) => K(e.target.value)}>
            <option value="">全部卡池</option>
            {d.list.map((g) => (
              <option key={g.k} value={g.k}>
                {label(g.k)}
              </option>
            ))}
          </select>
          <select aria-label="类型" value={kind} onChange={(e) => Kind(e.target.value)}>
            <option value="">全部类型</option>
            <option>角色</option>
            <option>武器</option>
          </select>
          <select aria-label="星级" value={rarity} onChange={(e) => Rarity(e.target.value)}>
            <option value="">全部星级</option>
            {[5, 4, 3].map((n) => (
              <option value={n} key={n}>
                {n} 星
              </option>
            ))}
          </select>
        </div>
        <label className="search">
          <Search size={16} />
          <input
            type="search"
            aria-label="搜索角色或武器"
            value={query}
            onChange={(e) => Q(e.target.value)}
            placeholder="搜角色或武器"
          />
        </label>
        <button
          ref={dateButton}
          className="gallery-date"
          aria-label="筛选日期"
          aria-expanded={dates}
          aria-controls="gallery-range"
          data-active={hasDate}
          onClick={() => showDates(!dates)}
        >
          <CalendarDays size={15} /> 日期
        </button>
        <button className="text gallery-reset" disabled={!hasFilters} onClick={clearFilters}>
          <RotateCcw size={14} />
          重置
        </button>
        <div id="gallery-range" hidden={!dates}>
          <input
            aria-label="起始日期"
            type="date"
            value={start}
            max={end}
            onChange={(e) => S(e.target.value)}
          />
          <span>至</span>
          <input
            aria-label="结束日期"
            type="date"
            value={end}
            min={start}
            onChange={(e) => E(e.target.value)}
          />
        </div>
        {!dates && hasDate && (
          <small className="gallery-range-label">
            日期范围　{start ? day(start) : '不限'} 至 {end ? day(end) : '不限'}
          </small>
        )}
      </div>
      <div className="gallery-tools">
        <strong aria-live="polite">{num(filtered.length)} 条记录</strong>
        <div className="seg">
          {[GalleryHorizontalEnd, ChartNoAxesColumn, Rows3].map((Icon, i) => (
            <button
              key={i}
              className={view === i ? 'active' : ''}
              aria-pressed={view === i}
              onClick={() => {
                V(i)
                P(0)
              }}
            >
              <Icon size={16} />
              {['图鉴', '进度', '表格'][i]}
            </button>
          ))}
        </div>
        <button className="text end" onClick={exportImage} title="导出全账号脱敏长图">
          <ImageDown size={16} />
          脱敏长图
        </button>
      </div>
      {!list.length ? (
        <Nothing text={start && end && start > end ? '起始日期应早于结束日期' : undefined} />
      ) : view === 0 ? (
        <div className="grid">
          {list.map((r) => {
            return (
              <button key={r.no} className={'card star' + r.star} onClick={() => open(r)}>
                <GalleryArt row={r} />
                <div className="over">
                  <span aria-label={r.star + ' 星'}>✦ {r.star}</span>
                  <Badge r={r} />
                </div>
                <div className="caption" title={r.name + ' · ' + label(r.k)}>
                  <div className="flex">
                    <strong>{r.name}</strong>
                    <b className="end">{bound(r)} 抽</b>
                  </div>
                  <small>
                    {day(r.time)} · {label(r.k)}
                  </small>
                </div>
              </button>
            )
          })}
        </div>
      ) : view === 1 ? (
        <div className="panel">
          {list.map((r) => (
            <button key={r.no} className="barrow" onClick={() => open(r)}>
              <Avatar id={r.id} name={r.name} />
              <strong title={r.name}>{r.name}</strong>
              <div className="grow">
                <div className="flex">
                  <small>
                    {label(r.k)}　{day(r.time)}
                  </small>
                  <Badge r={r} />
                </div>
                <div className="track">
                  <i style={{ width: Math.min(100, (r.interval / hard(r.pool)) * 100) + '%' }} />
                </div>
              </div>
              <b>{bound(r)} 抽</b>
            </button>
          ))}
        </div>
      ) : (
        <div className="panel wide">
          <table className="gallery-list">
            <thead>
              <tr>
                {['序号', '物品', '星级', '卡池', '唤取时间', '结果', '距上金'].map((t) => (
                  <th key={t}>{t}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {list.map((r) => (
                <tr key={r.no} onClick={() => open(r)}>
                  <td>{r.no}</td>
                  <td>
                    <button className="text">{r.name}</button>
                  </td>
                  <td>{r.star} 星</td>
                  <td>{label(r.k)}</td>
                  <td>{r.time}</td>
                  <td>
                    <Badge r={r} />
                  </td>
                  <td>{bound(r)} 抽</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="pages">
        <button disabled={!index} onClick={() => jump(index - 1)}>
          <ChevronLeft size={16} />
          上一页
        </button>
        {index + 1} / {total}
        <button disabled={index + 1 >= total} onClick={() => jump(index + 1)}>
          下一页
          <ChevronRight size={16} />
        </button>
      </div>
      <small>
        五星数字表示出金抽数，三星和四星显示其在当前五星区间中的位置。长图统计当前账号的全部记录。
      </small>
    </>
  )
}

function GalleryArt({ row }: { row: Row }) {
  const item = cat[row.id]
  const [failed, fail] = useState('')
  const [badIcon, failIcon] = useState('')
  const portrait = item?.portrait && artURL(item.portrait)
  const icon = item?.icon && artURL(item.icon)
  const large = portrait && portrait !== failed
  const src = large ? portrait : icon && icon !== badIcon && icon
  return src ? (
    <span className="frame">
      <img
        className={large ? 'portrait' : 'weapon'}
        src={src}
        alt=""
        loading="eager"
        onError={() => (large ? fail(src) : failIcon(src))}
      />
    </span>
  ) : (
    <span className="frame fallback">{Array.from(row.name)[0]}</span>
  )
}

export function Detail({ d, r, close }: { d: Data; r: Row; close: () => void }) {
  const other = paired(cat, r.id),
    item = cat[r.id],
    a = d.rows.filter((v) => v.id === r.id).reverse(),
    b = d.gold.filter((v) => v.id === other).reverse()
  const costs = (x: Row[]) =>
    x.filter((v) => v.star === 5 && v.outcome !== '歪' && v.outcome !== '待确认')
  const ca = costs(a),
    cb = costs(b)
  const price = (x: Row[]) => sum(x.map((v) => v.cost))
  const both = ca.concat(cb)
  const mean = avg(ca.filter((v) => v.full).map((v) => v.cost))
  const costText = (items: Row[]) =>
    (items.some((v) => !v.full) ? '≥' : '') + num(price(items)) + ' 抽'
  // Pin the entry that opened the drawer, even when it predates the latest 500.
  const history = a[0]?.no === r.no ? a : [r, ...a.filter((v) => v.no !== r.no)]
  const show = (x: Row[]) =>
    x.slice(0, 500).map((v) => (
      <div className="acquire" key={v.no} data-selected={v.no === r.no}>
        <div className="flex">
          <span>{label(v.k)}</span>
          <Badge r={v} />
          <b className="end">{v.star === 5 ? cash(v) : bound(v)} 抽</b>
        </div>
        {v.loss && (
          <div className="acquire-cost">
            <span>
              前置歪 · {v.loss.name} <b>{bound(v.loss)} 抽</b>
            </span>
            <span>
              本次出金 <b>{bound(v)} 抽</b>
            </span>
          </div>
        )}
        <small>
          {v.time}
          {v.no === r.no && a.length > 1 && '　·　当前记录'}
        </small>
      </div>
    ))
  return (
    <Modal title="获取档案" close={close} side>
      <div className="detailHead">
        <Avatar id={r.id} name={r.name} large />
        <div>
          <h2>{r.name}</h2>
          <small>
            {r.star} 星{r.kind} · 共获得 {num(a.length)} 次
          </small>
        </div>
      </div>
      {r.star === 5 && (
        <Kpis
          values={[
            ['完整均耗', mean == null ? '暂无' : dec(mean) + ' 抽'],
            ['单项总抽', costText(ca)],
            ...(other ? [['含配套合计', costText(both)] as [string, string]] : []),
          ]}
        />
      )}
      {other && (
        <div className="pair">
          <Avatar id={other} />
          <div>
            <small>对应{cat[other].kind === '角色' ? '角色' : '专武'}</small>
            <h3>{cat[other].name}</h3>
          </div>
          <b className="end">{costText(cb)}</b>
        </div>
      )}
      <p className="note">
        {r.star === 5
          ? '前置歪计入随后获得的限定角色。单项总抽不含歪出或待确认的记录，含配套合计为两者累计抽数。≥ 表示记录不完整。'
          : '展示每次获取在当时五星周期内的位置。'}{' '}
        {item ? '' : '暂未收录此物品图像。'}
      </p>
      <h3>历次获得</h3>
      {show(history)}
      {a.length > 500 && <small>展示当前记录及最近的 499 条其他记录，其余可在表格中查看。</small>}
      {!!b.length && (
        <>
          <h3 className="space">{cat[other!].name} · 配套记录</h3>
          {show(b)}
          {b.length > 500 && <small>仅展示最近的 500 条配套记录。</small>}
        </>
      )}
    </Modal>
  )
}
