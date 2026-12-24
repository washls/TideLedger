import React, { useMemo, useState } from 'react'
import { PullDistribution } from './distribution'
import { MonthlyReport } from './MonthlyReport'
import { distribution } from './pullDistribution'
import { RotateCcw } from 'lucide-react'
import {
  Avatar,
  Chart,
  cat,
  dec,
  num,
  percent,
  Nothing,
  probability,
  bound,
  type Data,
} from './common'
import { type Row, intervals, monthly, streaks, isTarget, comparable } from './stats'
import { calculate, percentile, minSamples, avg, five, cumulative, sum, character } from './math'
import { label, type Plan, isEvent } from './model'
export function Analysis({ d, open }: { d: Data; open: (r: Row) => void }) {
  const [selected, setPool] = useState('1')
  const g = d.groups.get(selected) ?? d.list[0],
    k = g.k,
    gold = g.golds,
    months = useMemo(() => monthly(d.rows.filter((v) => v.k === k)), [d.rows, k]),
    dist = useMemo(() => distribution(g), [g])
  const ints = intervals(gold),
    pulls = Array.from({ length: 80 }, (_, i) => i + 1),
    s = streaks(gold)
  const valid = comparable(g)
  const p = valid ? percentile(ints) : null
  const luck = !valid
    ? '暂不评级'
    : p == null
      ? '样本不足'
      : p >= 90
        ? '极佳'
        : p >= 70
          ? '偏欧'
          : p >= 30
            ? '中等'
            : p >= 10
              ? '偏非'
              : '较低'
  const hist = dist.sorted
  const target = gold.filter((v) => isTarget(v) && v.full).sort((a, b) => b.cost - a.cost)[0]
  const sameInterval = hist.length > 1 && hist[0].interval === hist.at(-1)!.interval
  const record = (v: Row, cost = false) => (
    <button className="text" onClick={() => open(v)}>
      <span>{v.name}</span>
      <b>{cost ? v.cost : bound(v)} 抽</b>
    </button>
  )
  const curve = valid && !g.low ? cumulative(five(g.pity)) : null
  const up =
    curve && isEvent(g.n) && g.guarantee !== null
      ? cumulative(character(g.pity, g.guarantee))
      : null
  const costs = new Map<string, Row[]>()
  for (const r of d.gold)
    if (isTarget(r) && r.full) {
      if (!costs.has(r.id)) costs.set(r.id, [])
      costs.get(r.id)!.push(r)
    }
  const values = (a: Row[]) => a.map((v) => v.cost)
  const targets = [...costs].filter(
    ([id, a]) =>
      a[0].kind === '角色' || !Object.values(cat).some((x) => x.sig === id && costs.has(x.id)),
  )
  return (
    <>
      <div className="toolbar analysis-filter">
        <select aria-label="分析卡池" value={k} onChange={(e) => setPool(e.target.value)}>
          {d.list.map((q) => (
            <option key={q.k} value={q.k}>
              {label(q.k)}
            </option>
          ))}
        </select>
        <span>
          完整出金区间 <b>{num(ints.length)}</b> 段
        </span>
      </div>
      {/* Reset the chart selection and month together. Siblings must not share a pool key. */}
      <div className="analysisGrid" key={k}>
        <PullDistribution d={dist} open={open} />
        <section className="panel">
          <div className="paneltop">
            <h2>运气对照</h2>
            <small>
              {p == null
                ? '社区模型'
                : ints.length > 60
                  ? '社区模型 · 正态近似'
                  : '社区模型 · 离散分布'}
            </small>
          </div>
          <div className="rating">
            <strong>{luck}</strong>
            <span>
              {!valid
                ? g.invalid
                  ? '请先核对卡池记录'
                  : '此池不适用 80 抽模型'
                : p == null
                  ? `还需 ${minSamples - ints.length} 段完整出金区间`
                  : '模型百分位 ' + percent(p)}
            </span>
          </div>
          <div className="facts">
            {hist.length > 1 && !sameInterval ? (
              <>
                <div>最快出金 {record(hist[0])}</div>
                <div>最晚出金 {record(hist.at(-1)!)}</div>
              </>
            ) : (
              <>
                <div>
                  本池唤取{' '}
                  <b>
                    {num(g.total)} 抽 · {num(gold.length)} 个五星
                  </b>
                </div>
                {sameInterval ? (
                  <div>
                    完整出金{' '}
                    <b>
                      {num(hist.length)} 次 · 均为 {hist[0].interval} 抽
                    </b>
                  </div>
                ) : hist.length ? (
                  <div>完整出金 {record(hist[0])}</div>
                ) : gold.length ? (
                  <div>最近五星 {record(gold.at(-1)!)}</div>
                ) : (
                  <div>
                    当前垫抽{' '}
                    <b>
                      {g.low && '≥'}
                      {num(g.pity)} 抽
                    </b>
                  </div>
                )}
              </>
            )}
            {target && (hist.length > 1 || target.loss) && (
              <div>最贵限定 {record(target, true)}</div>
            )}
            {isEvent(g.n) && gold.length > 0 && (
              <>
                <div>
                  小保底胜率{' '}
                  {s.percent == null ? (
                    <span>暂无</span>
                  ) : (
                    <b>
                      {percent(s.percent)}　{s.w} 胜 {s.l} 负
                    </b>
                  )}
                </div>
                {s.w + s.l > 1 && (
                  <div>
                    最长连胜 / 连歪{' '}
                    <b>
                      {s.maxW} / {s.maxL} 次
                    </b>
                  </div>
                )}
              </>
            )}
          </div>
        </section>
        <MonthlyReport months={months} />
        <section className="panel">
          <div className="paneltop">
            <h2>未来出金概率</h2>
            <small>
              {g.invalid
                ? '记录待核对'
                : g.low
                  ? '起点待确认'
                  : !valid
                    ? '特殊卡池'
                    : '模型估算 · 已垫 ' + g.pity + ' 抽'}
            </small>
          </div>
          {curve ? (
            <>
              <Chart
                x={pulls}
                height={184}
                axis="抽"
                y="%"
                series={[
                  { type: 'line', name: '至少一金', data: pulls.map((i) => (curve[i] ?? 1) * 100) },
                  ...(up
                    ? [
                        {
                          type: 'line',
                          name: '至少一位 UP',
                          data: pulls.map((i) => (up[i] ?? 1) * 100),
                        },
                      ]
                    : []),
                ]}
              />
              <div className="forecast">
                {[10, 20, 40, 80].map((v) => (
                  <div key={v}>
                    <small>{v} 抽出金</small>
                    <b>{probability(curve[v] ?? 1)}</b>
                  </div>
                ))}
              </div>
            </>
          ) : (
            <Nothing text="垫抽未知或非通用池，可到规划页手动试算" />
          )}
        </section>
      </div>
      <section className="panel space wide cost-summary">
        <div className="paneltop">
          <h2>限定获取成本</h2>
          <small>跨卡池汇总 · 仅计完整周期 · 单位为抽</small>
        </div>
        {!targets.length ? (
          <Nothing text="暂无完整的限定获取周期" />
        ) : (
          <table>
            <thead>
              <tr>
                {[
                  '角色或武器',
                  '获得次数',
                  '角色均耗',
                  '专武',
                  '武器均耗',
                  '组合均耗',
                  '累计成本',
                ].map((t) => (
                  <th key={t}>{t}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {targets.map(([id, a]) => {
                const isChar = a[0].kind === '角色',
                  sig = cat[id]?.sig
                const chars = isChar ? a : [],
                  weps = isChar ? (sig ? (costs.get(sig) ?? []) : []) : a
                const ac = avg(values(chars)),
                  aw = avg(values(weps))
                return (
                  <tr key={id} onClick={() => open(a[0])}>
                    <td>
                      <button className="text">
                        <Avatar id={id} name={a[0].name} />
                        {a[0].name}
                      </button>
                    </td>
                    <td>{a.length}</td>
                    <td>{dec(ac)}</td>
                    <td>{sig ? cat[sig].name : isChar ? '未匹配' : a[0].name}</td>
                    <td>{dec(aw)}</td>
                    <td>{ac != null && aw != null ? dec(ac + aw) : '暂无'}</td>
                    <td>{sum(values(chars)) + sum(values(weps))}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
      </section>
      <p className="note">
        点头像或沿曲线滑动查看历史累计占比，点曲线上的卡片查看详情。模型百分位越高，表示与相同样本数的社区模型相比，平均出金越早，不代表全服排名。连胜、连歪只计可判定的小保底。组合均耗为角色与专武各一份的均耗之和。
      </p>
      <ModelInfo />
    </>
  )
}
function ModelInfo() {
  return (
    <details className="note">
      <summary>计算口径与社区软保底模型</summary>
      <p>
        普通限定角色五星首次有 50% 为 UP，歪后下一金必为 UP。限定武器五星必为 UP。每池 80
        抽必出金。软保底参照 WuWa Wiki 社区估算，第 1 至 65 抽 0.8%，66 至 70 抽每抽加 4
        个百分点，71 至 79 抽每抽加 8 个百分点。概率为模型估计，个人记录不改变下次概率。
      </p>
    </details>
  )
}
const seq = (n: number) => Array.from({ length: n }, (_, i) => i)
export function Planner({ d, plan, save }: { d?: Data; plan: Plan; save: (p: Plan) => void }) {
  const c = d?.groups.get('1'),
    w = d?.groups.get('2')
  const ac = c && !c.invalid ? Math.min(c.pity, 79) : 0,
    aw = w && !w.invalid ? Math.min(w.pity, 79) : 0,
    ag = !!c?.guarantee && !c?.invalid
  const [cp, C] = useState(ac),
    [wp, W] = useState(aw),
    [guarantee, G] = useState(ag)
  const altered = cp !== ac || wp !== aw || guarantee !== ag
  const ret = useMemo(() => calculate(plan, cp, wp, guarantee), [plan, cp, wp, guarantee])
  function set(k: keyof Plan, n: number) {
    save({ ...plan, [k]: n })
  }
  const field = (label: string, n: number, max: number, change: (v: number) => void) => (
    <label>
      {label}
      <input
        type="number"
        min="0"
        max={max}
        value={n || ''}
        placeholder="0"
        onChange={(e) => change(Math.max(0, Math.min(max, Math.floor(+e.target.value || 0))))}
      />
    </label>
  )
  const choices = (label: string, k: keyof Plan, type: 'c' | 'w', none = false) => (
    <label>
      {label}
      <select value={plan[k]} onChange={(e) => set(k, +e.target.value)}>
        {none && <option value={-1}>未拥有</option>}
        {seq(type === 'c' ? 7 : 6).map((i) => (
          <option key={i} value={i}>
            {type === 'c' ? i + ' 链' : i === 0 ? '无专武' : i + ' 把'}
          </option>
        ))}
      </select>
    </label>
  )
  const points = seq(ret.max + 1)
  const idx = Math.min(Math.floor(plan.star / 160), ret.max)
  return (
    <div className="planGrid">
      <section className="panel form">
        <h2>持有资源</h2>
        <div className="resources">
          {field('星声', plan.star, 99999999, (v) => set('star', v))}
          {field('浮金波纹', plan.chars, 99999, (v) => set('chars', v))}
          {field('铸潮波纹', plan.weps, 99999, (v) => set('weps', v))}
        </div>
        <div className="paneltop split">
          <h2>当前保底</h2>
          <button
            className="text"
            onClick={() => {
              C(ac)
              W(aw)
              G(ag)
            }}
          >
            <RotateCcw size={14} />
            重新带入
          </button>
        </div>
        <div className="two">
          {field('角色垫抽', cp, 79, C)}
          {field('武器垫抽', wp, 79, W)}
        </div>
        <div className="seg stretched">
          {[false, true].map((v) => (
            <button
              key={String(v)}
              className={v === guarantee ? 'active' : ''}
              aria-pressed={v === guarantee}
              onClick={() => G(v)}
            >
              {v ? '大保底' : '小保底'}
            </button>
          ))}
        </div>
        <small className="pity-source" data-manual={altered}>
          {altered
            ? '手动试算中，不修改真实垫抽'
            : !c || !w || c.low || w.low || c.invalid || w.invalid || c.guarantee == null
              ? '缺失垫抽取可见下限或 0，未知保底按小保底试算，可手动修改。'
              : '已带入角色与武器活动池的最新状态。'}
        </small>
        <h2 className="split">抽取目标</h2>
        <div className="two">
          {choices('已有角色', 'have', 'c', true)}
          {choices('已有专武', 'rank', 'w')}
          {choices('目标角色', 'goal', 'c')}
          {choices('目标专武', 'weapon', 'w')}
        </div>
        <div className="presets">
          {[
            [0, 0],
            [0, 1],
            [2, 1],
            [6, 1],
            [6, 5],
          ].map(([goal, weapon]) => (
            <button
              key={goal + '+' + weapon}
              aria-pressed={plan.goal === goal && plan.weapon === weapon}
              onClick={() => save({ ...plan, goal, weapon })}
            >
              {goal}+{weapon}
            </button>
          ))}
        </div>
      </section>
      <div>
        <section className="panel result">
          <div className="paneltop">
            <h2>
              目标 {plan.goal}+{plan.weapon}
            </h2>
            <small>
              {ret.nc || ret.nw ? `还需 ${ret.nc} 位角色 · ${ret.nw} 把专武` : '已达成目标'}
            </small>
          </div>
          <div className="resultNum" aria-live="polite" aria-atomic="true">
            <div>
              <span>达成概率 · 估算</span>
              <strong>{probability(ret.probability, ret.missing === 0)}</strong>
            </div>
            <div data-covered={!ret.missing}>
              <span>{ret.missing ? '保底还差' : '保底缺口'}</span>
              <strong>
                {num(ret.missing)} <small>星声</small>
              </strong>
            </div>
          </div>
          {ret.maxC + ret.maxW > 0 && !ret.missing && <p className="covered">现有资源足够保底</p>}
          <dl className="plan-measures">
            <div>
              <dt>期望抽数</dt>
              <dd>
                {dec(ret.mean)} <small>抽</small>
              </dd>
            </div>
            <div>
              <dt>最坏抽数</dt>
              <dd>
                {num(ret.maxC + ret.maxW)} <small>抽</small>
              </dd>
            </div>
            <div>
              <dt>扣券后最多需</dt>
              <dd>
                {num(ret.max * 160)} <small>星声</small>
              </dd>
            </div>
          </dl>
          {ret.max > 0 && (
            <Chart
              x={points}
              series={[
                {
                  name: '达成率',
                  type: 'line',
                  data: ret.cdf.map((p) => p * 100),
                  areaStyle: { opacity: 0.07 },
                },
              ]}
              y="%"
              axis="抽"
              height={182}
              line={idx}
            />
          )}
          {ret.max > 0 && (
            <small>
              横轴为扣券后用星声补的抽数。虚线标出当前可补的 {num(idx)} 抽
              {!ret.missing && '（已达保底）'}。
            </small>
          )}
        </section>
        <section className="panel space wide plan-budget">
          <h2>概率与资源缺口</h2>
          <table>
            <thead>
              <tr>
                <th>目标概率</th>
                <th>星声补抽</th>
                <th>所需星声</th>
                <th>还差星声</th>
              </tr>
            </thead>
            <tbody>
              {[50, 80, 90, 95, 100].map((v) => (
                <tr key={v}>
                  <td>{v === 100 ? '绝对保底' : v + '%'}</td>
                  <td>{num(ret.goal(v))}</td>
                  <td>{num(ret.goal(v) * 160)}</td>
                  <td>{num(Math.max(0, ret.goal(v) * 160 - plan.star))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
        <p className="note">
          角色与武器券分开扣除，星声按 160 兑 1
          抽共享。仅计算唤取，不含珊瑚。预算输入按账号保存在本机，手动垫抽仅本次试算有效。
        </p>
        <ModelInfo />
      </div>
    </div>
  )
}
