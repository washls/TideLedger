import React, { useMemo, useState } from 'react'
import { PullDistribution } from './distribution'
import { distribution } from './pullDistribution'
import { Target, RotateCcw } from 'lucide-react'
import { Avatar, Chart, cat, dec, num, percent, Nothing, Kpis, type Data } from './common'
import { type Row, intervals, monthly, streaks, isTarget } from './stats'
import { calculate, percentile, avg, five, cumulative, sum, character } from './math'
import { label, type Plan, isEvent, isWeapon } from './model'
const pct = (n: number) => +(100 * n).toFixed(2)
export function Analysis({ d, open }: { d: Data; open: (r: Row) => void }) {
  const [k, K] = useState(d.groups.has('1') ? '1' : d.list[0].k)
  const g = d.groups.get(k)!,
    gold = g.golds,
    rows = d.rows.filter((v) => v.k === k),
    dist = useMemo(() => distribution(g), [g])
  const ints = intervals(gold),
    pulls = Array.from({ length: 80 }, (_, i) => i + 1),
    m = monthly(rows),
    s = streaks(gold)
  const valid = g.limit === 80 && !g.invalid && !k.includes('待确认')
  const p = valid ? percentile(ints) : null
  const luck =
    p == null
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
  const hist = dist.sorted,
    target = gold.filter((v) => isTarget(v) && v.full).sort((a, b) => b.cost - a.cost)
  const panel = (v?: Row, cost = false) =>
    v ? (
      <button className="text" onClick={() => open(v)}>
        {v.name} · {cost ? v.cost : v.interval} 抽
      </button>
    ) : (
      '暂无'
    )
  const curve = valid && !g.low ? cumulative(five(g.pity)) : null
  const up =
    curve && isEvent(g.n) && g.guarantee !== null ? cumulative(character(g.pity, g.guarantee)) : null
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
      <div className="toolbar">
        <select aria-label="分析卡池" value={k} onChange={(e) => K(e.target.value)}>
          {d.list.map((q) => (
            <option key={q.k} value={q.k}>
              {label(q.k)}
            </option>
          ))}
        </select>
        <span>完整出金区间 {ints.length} 段</span>
        <small className="end">仅与社区概率模型对照，不代表全服排名</small>
      </div>
      <div className="analysisGrid">
        <PullDistribution key={k} d={dist} open={open} />
        <section className="panel">
          <div className="paneltop">
            <h2>运气对照</h2>
            <small>
              {p == null ? '至少需要 3 段有效样本' : ints.length > 60 ? '正态近似' : '离散分布计算'}
            </small>
          </div>
          <div className="rating">
            <strong>{valid ? luck : '暂不评级'}</strong>
            <span>{p == null ? '' : '模型百分位 ' + percent(p)}</span>
          </div>
          <div className="facts">
            <div>最快出金 {panel(hist[0])}</div>
            <div>最晚出金 {panel(hist.at(-1))}</div>
            <div>最贵限定 {panel(target[0], true)}</div>
            {isEvent(g.n) && (
              <>
                <div>
                  小保底胜率{' '}
                  <b>
                    {percent(s.percent)}　{s.w} 胜 {s.l} 负
                  </b>
                </div>
                <div>
                  最长连胜 / 连歪{' '}
                  <b>
                    {s.maxW} / {s.maxL} 次
                  </b>
                </div>
              </>
            )}
          </div>
        </section>
        <section className="panel">
          <div className="paneltop">
            <h2>每月唤取</h2>
            <small>平均成本为每金抽数</small>
          </div>
          <Chart
            x={m.map(([date]) => date.slice(2))}
            y="抽"
            dual
            series={[
              { type: 'bar', name: '抽数', data: m.map(([, v]) => v.n) },
              {
                type: 'line',
                name: '平均成本',
                showSymbol: true,
                data: m.map(([, v]) => (v.a.length ? +dec(avg(v.a)) : null)),
              },
              {
                type: 'line',
                name: '五星数 · 右轴',
                yAxisIndex: 1,
                showSymbol: true,
                data: m.map(([, v]) => v.gold),
              },
            ]}
          />
        </section>
        <section className="panel">
          <div className="paneltop">
            <h2>未来出金概率</h2>
            <small>{g.low ? '起点待确认' : '已垫 ' + g.pity + ' 抽'}</small>
          </div>
          {curve ? (
            <>
              <Chart
                x={pulls}
                height={184}
                axis="抽"
                y="%"
                series={[
                  { type: 'line', name: '至少一金 %', data: pulls.map((i) => pct(curve[i] ?? 1)) },
                  ...(up
                    ? [
                        {
                          type: 'line',
                          name: '至少一位 UP %',
                          data: pulls.map((i) => pct(up[i] ?? 1)),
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
      <section className="panel space wide">
        <div className="paneltop">
          <h2>限定获取成本</h2>
          <small>跨卡池汇总 · 仅计完整周期 · 单位为抽</small>
        </div>
        {!targets.length ? (
          <Nothing />
        ) : (
          <table>
            <thead>
              <tr>
                {['角色或武器', '获得次数', '角色均耗', '专武', '武器均耗', '组合均耗', '累计成本'].map(
                  (t) => (
                    <th key={t}>{t}</th>
                  ),
                )}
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
                        <Avatar id={id} />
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
        出金分布只统计完整区间。点头像或沿曲线滑动查看累计占比，点曲线上的角色卡片查看详情。历史占比不预测下一抽。百分位越高，代表相同样本数下平均出金越早。连胜、连歪只计可判定的小保底。组合均耗为角色与专武各一份的均耗之和。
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
        抽必出金。软保底参照 WuWa Wiki 社区估算，第 1 至 65 抽 0.8%，66 至 70 抽每抽加 4 个百分点，71 至
        79 抽每抽加 8 个百分点。概率为模型估计，个人记录不改变下次概率。
      </p>
    </details>
  )
}
const seq = (n: number) => Array.from({ length: n }, (_, i) => i)
const probability = (p: number) =>
  p === 0 ? '0%' : p >= 1 ? '100%' : p >= 0.99995 ? '>99.99%' : p < 0.00005 ? '<0.01%' : pct(p) + '%'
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
        {field('星声', plan.star, 99999999, (v) => set('star', v))}
        <div className="two">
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
            <button key={String(v)} className={v === guarantee ? 'active' : ''} onClick={() => G(v)}>
              {v ? '大保底' : '小保底'}
            </button>
          ))}
        </div>
        <small>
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
            <button key={goal + '+' + weapon} onClick={() => save({ ...plan, goal, weapon })}>
              {goal}+{weapon}
            </button>
          ))}
        </div>
      </section>
      <div>
        <section className="panel result">
          <div className="paneltop">
            <h2>目标达成概率</h2>
            <small>
              还需 {ret.nc} 个角色 · {ret.nw} 把专武
            </small>
          </div>
          <div className="resultNum">
            <strong>{probability(ret.probability)}</strong>
            <span>
              {ret.max === 0 || !ret.missing
                ? '现有资源足够保底'
                : '保底还差 ' + num(ret.missing) + ' 星声'}
            </span>
          </div>
          <Kpis
            values={[
              ['期望总抽数', dec(ret.mean)],
              ['最坏总抽数', num(ret.maxC + ret.maxW)],
              ['扣券后最多需', num(ret.max * 160) + ' 星声'],
            ]}
          />
          {ret.max > 0 && (
            <Chart
              x={points}
              series={[
                {
                  name: '达成率 %',
                  type: 'line',
                  data: ret.cdf.map(pct),
                  areaStyle: { opacity: 0.07 },
                },
              ]}
              y="%"
              axis="抽"
              height={182}
              line={idx}
            />
          )}
          {ret.max > 0 && <small>横轴为扣除专用券后用星声补足的抽数，虚线为当前可用预算。</small>}
        </section>
        <section className="panel space wide">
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
                  <td>{ret.goal(v)}</td>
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
