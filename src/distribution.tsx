import { artURL } from './materialRuntime'
import React, { useId, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { cat, dec, Nothing, num, percent } from './common'
import { avg } from './math'
import type { Row } from './stats'
import {
  bandSize,
  nearestPoint,
  pageFor,
  pageSize,
  px,
  py,
  type Distribution,
} from './pullDistribution'
import './distribution.css'

function Portrait({ row }: { row: Row }) {
  const icon = cat[row.id]?.icon
  const [failed, fail] = useState('')
  return icon && artURL(icon) !== failed ? (
    <img
      className="pull-face"
      alt=""
      src={artURL(icon)}
      draggable={false}
      onError={() => fail(artURL(icon))}
    />
  ) : (
    <span className="pull-face" aria-hidden="true">
      {Array.from(row.name)[0]}
    </span>
  )
}

function Marker({ x, y, row, open }: { x: number; y: number; row: Row; open: (r: Row) => void }) {
  const clip = useId()
  const icon = cat[row.id]?.icon
  const [failed, fail] = useState('')
  const chars = Array.from(row.name)
  const name = chars.length > 7 ? chars.slice(0, 6).join('') + '…' : row.name
  const width = Math.max(111, 63 + Array.from(name).length * 14.5)
  // Leave the top and the bottom of the selected step visible even for a single early pull.
  const below = y < 66 && x < width + 74
  const left = x > width + 71
  const bx = left
    ? Math.max(51, Math.min(x - width - 27, 225 - width))
    : Math.max(48, Math.min(x - width * 0.64, 338 - width))
  const by = below ? y + 18 : Math.max(7, Math.min(79, y - 63))
  const right = bx + width
  const lead = left
    ? y < 41
      ? 'M' +
        right +
        ' ' +
        (by + 24) +
        'L' +
        (right + 18) +
        ' ' +
        (y - 6) +
        'H' +
        (x - 12) +
        'L' +
        x +
        ' ' +
        y
      : 'M' + right + ' ' + (by + 24) + 'H' + (x - 17) + 'L' + x + ' ' + y
    : 'M' +
      Math.max(bx + 12, Math.min(right - 12, x)) +
      ' ' +
      (below ? by : by + 48) +
      'L' +
      x +
      ' ' +
      y
  return (
    <>
      <line
        x1={x}
        y1={y}
        x2={x}
        y2={164}
        stroke="var(--gold)"
        strokeDasharray="3 3"
        strokeWidth={1.2}
      />
      <path
        d={lead}
        stroke="var(--dist-weak)"
        fill="none"
        strokeWidth={1.05}
        strokeLinejoin="round"
      />
      <circle cx={x} cy={y} r={9.5} fill="var(--gold)" opacity=".22" />
      <circle
        cx={x}
        cy={y}
        r={5.1}
        fill="var(--dist-high)"
        stroke="var(--panel)"
        strokeWidth={1.8}
      />
      <g
        className="pull-hint"
        transform={'translate(' + bx + ' ' + by + ')'}
        onClick={() => open(row)}
      >
        <title>
          {row.name} · 第 {row.interval} 抽 · {row.time}，查看详情
        </title>
        <defs>
          <clipPath id={clip}>
            <circle r={17} cx={25} cy={24} />
          </clipPath>
        </defs>
        <rect
          width={width}
          height={48}
          rx={9}
          fill="var(--panel)"
          stroke="var(--dist-weak)"
          strokeOpacity=".8"
        />
        <rect width={width} height={48} rx={9} fill="var(--tint)" />
        <circle cx={25} cy={24} r={17.2} fill="var(--dist-portrait)" stroke="var(--gold)" />
        {icon && artURL(icon) !== failed ? (
          <image
            href={artURL(icon)}
            x={8}
            y={7}
            width={34}
            height={34}
            clipPath={'url(#' + clip + ')'}
            onError={() => fail(artURL(icon))}
          />
        ) : (
          <text x={25} y={29} textAnchor="middle">
            {chars[0]}
          </text>
        )}
        <text className="point-name" x={50} y={20}>
          {name}
        </text>
        <text className="point-value" x={50} y={37}>
          第 {row.interval} 抽
        </text>
      </g>
    </>
  )
}
function Curve({
  d,
  index,
  pick,
  open,
}: {
  d: Distribution
  index: number
  pick: (i: number) => void
  open: (r: Row) => void
}) {
  const id = useId(),
    n = d.sorted.length
  // Wait for direction before turning a tap on the marker or a vertical swipe into a drag.
  const pending = useRef<{ id: number; x: number; y: number; hint: boolean } | null>(null)
  const row = d.sorted[index],
    current = d.byPull.get(row.interval)!
  const X = (x: number) => px(x, d.limit),
    Y = (count: number) => py(count, n)
  const path =
    'M38 164' +
    d.steps.map((step) => 'H' + X(step.pull) + 'V' + Y(step.count)).join('') +
    'H' +
    X(d.limit)
  const ticks = Array.from(
    { length: d.limit === 50 ? 6 : 5 },
    (_, i) => i * (d.limit === 50 ? 10 : 20),
  )
  const value = percent((current.count * 100) / n)
  function select(e: React.PointerEvent<SVGSVGElement>, cycle: boolean) {
    const rect = e.currentTarget.getBoundingClientRect()
    const step = nearestPoint(
      d,
      ((e.clientX - rect.left) * 350) / rect.width,
      ((e.clientY - rect.top) * 194) / rect.height,
    )
    if (step !== current) pick(step.first)
    else if (cycle && step.count - step.first > 1)
      pick(index + 1 < step.count ? index + 1 : step.first)
  }
  return (
    <div className="pull-history">
      <svg
        viewBox="0 0 350 194"
        tabIndex={0}
        role="slider"
        aria-label="历史累计出金占比，方向键选择记录，回车查看详情"
        aria-valuemin={1}
        aria-valuemax={n}
        aria-valuenow={index + 1}
        aria-valuetext={row.name + '，第 ' + row.interval + ' 抽，历史累计占比 ' + value}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault()
            open(row)
            return
          }
          const keys: Record<string, number> = {
            ArrowRight: index + 1,
            ArrowLeft: index - 1,
            ArrowDown: index - 1,
            ArrowUp: index + 1,
            Home: 0,
            End: n - 1,
          }
          if (Object.hasOwn(keys, e.key)) {
            e.preventDefault()
            pick(Math.min(n - 1, Math.max(0, keys[e.key])))
          }
        }}
        onPointerDown={(e) => {
          if (!e.isPrimary || e.button !== 0) return
          const hint = !!(e.target as Element).closest('.pull-hint')
          pending.current =
            hint || e.pointerType === 'touch'
              ? { id: e.pointerId, x: e.clientX, y: e.clientY, hint }
              : null
          if (hint) return
          e.currentTarget.setPointerCapture(e.pointerId)
          if (!pending.current) select(e, true)
        }}
        onPointerMove={(e) => {
          if (!e.isPrimary || !(e.buttons & 1)) return
          const start = pending.current
          if (start?.id === e.pointerId) {
            const dx = Math.abs(e.clientX - start.x)
            if (dx < 6 || (e.pointerType === 'touch' && dx < Math.abs(e.clientY - start.y))) return
            pending.current = null
            e.currentTarget.setPointerCapture(e.pointerId)
          }
          if (e.currentTarget.hasPointerCapture(e.pointerId)) select(e, false)
        }}
        onPointerUp={(e) => {
          const start = pending.current
          if (start?.id !== e.pointerId) return
          pending.current = null
          if (!start.hint) select(e, true)
        }}
        onPointerCancel={() => {
          pending.current = null
        }}
      >
        <defs>
          <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
            <stop stopColor="var(--dist-area)" stopOpacity=".36" />
            <stop offset="1" stopColor="var(--dist-area)" stopOpacity=".025" />
          </linearGradient>
        </defs>
        {[0, 25, 50, 75, 100].map((v) => (
          <g key={v}>
            <text x={31} y={Y((v * n) / 100) + 4} textAnchor="end">
              {v}%
            </text>
            <line
              x1={38}
              x2={X(d.limit)}
              y1={Y((v * n) / 100)}
              y2={Y((v * n) / 100)}
              stroke="var(--edge)"
              strokeDasharray="3 4"
            />
          </g>
        ))}
        {ticks.map((t) => (
          <text key={t} x={X(t)} y={185} textAnchor="middle">
            {t}
            {t === d.limit ? ' 抽' : ''}
          </text>
        ))}
        <path d={path + ' V164H38Z'} fill={'url(#' + id + ')'} />
        <path
          d={path}
          fill="none"
          stroke="var(--dist-aqua)"
          strokeLinejoin="round"
          strokeWidth={2.2}
        />
        {d.steps.map((s) => (
          <circle
            key={s.pull}
            data-step={s.pull}
            cx={X(s.pull)}
            cy={Y(s.count)}
            r={d.steps.length > 36 ? 2.1 : 3.45}
            fill="var(--dist-aqua)"
            stroke="var(--panel)"
            strokeWidth={1.25}
          />
        ))}
        <Marker key={row.no} x={X(row.interval)} y={Y(current.count)} row={row} open={open} />
      </svg>
      <div className="pull-stat" aria-live="polite">
        <strong>{row.interval} 抽内</strong>历史占比
        <i />
        <span>
          {num(current.count)} / {num(n)} 次
        </span>
        <b>{value}</b>
      </div>
    </div>
  )
}

export function PullDistribution({ d, open }: { d: Distribution; open: (r: Row) => void }) {
  const [selected, set] = useState(d.middle)
  const { sorted, median } = d
  const index = sorted[selected] ? selected : d.middle
  const current = sorted[index]
  const activeBand = current ? Math.floor((current.interval - 1) / bandSize) : -1
  // A band can have thousands of records. Render only the current six portraits per band.
  const [pages, setPages] = useState<number[]>([])
  const pick = (i: number) => {
    const band = Math.floor((sorted[i].interval - 1) / bandSize)
    setPages((old) => {
      const next = old.slice()
      next[band] = pageFor(d.bands[band], i)
      return next
    })
    set(i)
  }
  const avgPull = avg(sorted.map((r) => r.interval))
  return (
    <section
      className="panel pull-dist"
      aria-label="出金分布"
      data-chart-theme={document.documentElement.dataset.theme === 'day' ? 'day' : 'night'}
    >
      <div className="pull-heading">
        <h2>出金分布</h2>
        {current && (
          <span>
            平均 <b>{dec(avgPull)}</b> 抽<i />
            中位数 <b>{median}</b> 抽
          </span>
        )}
      </div>
      {!current ? (
        <Nothing text={d.limit === 1 ? '感恩定向池不统计出金区间' : '暂无完整出金区间'} />
      ) : (
        <div className="pull-body">
          <Curve d={d} index={index} pick={pick} open={open} />
          <div className="pull-bands">
            {d.bands.map((band, j) => {
              const active = activeBand === j
              const total = Math.ceil(band.count / pageSize)
              const page = active
                ? pageFor(band, index)
                : Math.min(pages[j] ?? 0, Math.max(0, total - 1))
              const first = band.first + page * pageSize
              const label = band.from + '–' + band.to
              return (
                <div key={label} className={'pull-band' + (active ? ' is-current' : '')}>
                  <div className="pull-row">
                    <span>{label}</span>
                    <div className="pull-people">
                      {sorted
                        .slice(first, Math.min(band.first + band.count, first + pageSize))
                        .map((row, z) => (
                          <button
                            className="ghost pull-person"
                            key={row.no}
                            aria-pressed={row === current}
                            aria-label={row.name + '，第 ' + row.interval + ' 抽，' + row.time}
                            title={row.name + ' · ' + row.time}
                            onClick={() => pick(first + z)}
                          >
                            <Portrait row={row} />
                            <span>{row.interval}</span>
                          </button>
                        ))}
                    </div>
                    <span className="pull-total">
                      <b>{num(band.count)}</b> 次
                    </span>
                  </div>
                  {total > 1 && (
                    <div className="pull-pages">
                      <button
                        className="text"
                        aria-label={label + ' 抽上一页'}
                        disabled={!page}
                        onClick={() => pick(first - pageSize)}
                      >
                        <ChevronLeft size={16} />
                      </button>
                      {page + 1} / {total}
                      <button
                        className="text"
                        aria-label={label + ' 抽下一页'}
                        disabled={page + 1 === total}
                        onClick={() => pick(first + pageSize)}
                      >
                        <ChevronRight size={16} />
                      </button>
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        </div>
      )}
    </section>
  )
}
