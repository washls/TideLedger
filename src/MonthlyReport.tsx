import { artURL } from './materialRuntime'
import React, { useLayoutEffect, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, Sparkles } from 'lucide-react'
import { bound, cat, dec, num } from './common'
import { avg } from './math'
import { intervals, type monthly, type Row } from './stats'
import './monthly.css'

function monthLabel(date: string) {
  return date.slice(0, 4) + ' 年 ' + Number(date.slice(-2)) + ' 月'
}

// Keep just the horizontal track in view, without moving the analysis page.
function useTrack(selection: string | number) {
  const track = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const el = track.current
    if (!el) return
    const reveal = () => {
      const item = el.querySelector<HTMLElement>('[aria-pressed="true"]')
      if (!item) return
      const left = item.offsetLeft
      if (left < el.scrollLeft) el.scrollLeft = left
      else if (left + item.offsetWidth > el.scrollLeft + el.clientWidth)
        el.scrollLeft = left + item.offsetWidth - el.clientWidth
    }
    reveal()
    const observer = new ResizeObserver(reveal)
    observer.observe(el)
    return () => observer.disconnect()
  }, [selection])
  return track
}

function Artwork({ row, large = false }: { row: Row; large?: boolean }) {
  const item = cat[row.id]
  const [failed, setFailed] = useState('')
  const [iconFailed, setIconFailed] = useState('')
  const portrait = large && item?.portrait && artURL(item.portrait) !== failed && item.portrait
  const src = portrait || (item?.icon && artURL(item.icon) !== iconFailed && item.icon)
  return src ? (
    <img
      className={large ? (portrait ? 'month-art' : 'month-art month-item') : 'month-icon'}
      src={artURL(src)}
      alt={large ? row.name : ''}
      draggable={false}
      onError={() => (portrait ? setFailed(artURL(src)) : setIconFailed(artURL(src)))}
    />
  ) : (
    <span className={large ? 'month-initial' : 'month-icon'} aria-hidden="true">
      {Array.from(row.name)[0]}
    </span>
  )
}

function Highlights({ golds }: { golds: Row[] }) {
  const [picked, pick] = useState<number>()
  const active = golds.find((g) => g.no === picked) ?? golds.at(-1)!
  const track = useTrack(active.no)
  return (
    <>
      <Artwork key={active.no} row={active} large />
      <div className="month-people" ref={track} role="group" aria-label="当月五星">
        {golds.map((r) => (
          <button
            key={r.no}
            type="button"
            className="ghost month-person"
            aria-pressed={r === active}
            title={r.name + ' · ' + bound(r) + ' 抽 · ' + r.time}
            onClick={() => pick(r.no)}
          >
            <Artwork row={r} />
            <span>
              <b>{r.name}</b>
              {bound(r)} 抽
            </span>
          </button>
        ))}
      </div>
    </>
  )
}

export function MonthlyReport({ months }: { months: ReturnType<typeof monthly> }) {
  const [picked, pick] = useState<string>()
  const found = months.findIndex(([date]) => date === picked)
  const index = found < 0 ? months.length - 1 : found
  const track = useTrack(index)
  if (!months.length) return null

  const [date, { n, golds }] = months[index]
  const mean = avg(intervals(golds))
  const max = Math.max(1, ...months.map(([, m]) => m.n))
  const choose = (i: number) => {
    if (months[i]) pick(months[i][0])
  }
  return (
    <section
      className="panel month-report"
      aria-label="每月唤取"
      data-chart-theme={document.documentElement.dataset.theme === 'day' ? 'day' : 'night'}
    >
      <div className="month-hero">
        <div className="month-orbit" aria-hidden="true" />
        <div className="month-head">
          <h2>每月唤取</h2>
          <div className="month-nav">
            <button
              type="button"
              className="ghost"
              aria-label="上个月"
              disabled={index === 0}
              onClick={() => choose(index - 1)}
            >
              <ChevronLeft size={17} />
            </button>
            <strong>{monthLabel(date)}</strong>
            <button
              type="button"
              className="ghost"
              aria-label="下个月"
              disabled={index === months.length - 1}
              onClick={() => choose(index + 1)}
            >
              <ChevronRight size={17} />
            </button>
          </div>
        </div>
        <div
          className="month-values"
          aria-live="polite"
          aria-atomic="true"
          aria-label={monthLabel(date)}
        >
          <div>
            唤取抽数<b>{num(n)}</b>
          </div>
          <div>
            五星数量<b>{num(golds.length)}</b>
          </div>
          <div title="按当月出金的完整区间计算，不计未知区间和感恩定向池">
            平均成本
            <b>
              {mean == null ? '—' : dec(mean)}
              {mean != null && <small>抽</small>}
            </b>
          </div>
        </div>
        {golds.length ? (
          <Highlights key={date} golds={golds} />
        ) : (
          <>
            <Sparkles className="month-empty-art" size={68} aria-hidden="true" />
            <span className="month-empty">{n ? '本月未获得五星' : '本月没有唤取记录'}</span>
          </>
        )}
      </div>
      <div className="month-bottom">
        <span>抽数</span>
        <div
          className="month-bars"
          role="group"
          aria-label="按月查看唤取抽数"
          ref={track}
          onKeyDown={(e) => {
            const targets: Record<string, number> = {
              ArrowLeft: index - 1,
              ArrowRight: index + 1,
              Home: 0,
              End: months.length - 1,
            }
            const next = targets[e.key]
            if (next == null) return
            e.preventDefault()
            choose(next)
            track.current?.querySelectorAll('button')[next]?.focus({ preventScroll: true })
          }}
        >
          {months.map(([key, month], i) => {
            const description =
              monthLabel(key) + ' · ' + num(month.n) + ' 抽 · ' + month.golds.length + ' 个五星'
            return (
              <button
                key={key}
                type="button"
                className="ghost month-bar"
                aria-pressed={key === date}
                aria-label={description}
                title={description}
                tabIndex={key === date ? 0 : -1}
                onClick={() => choose(i)}
              >
                <i style={{ height: month.n ? Math.max(2, (49 * month.n) / max) : 0 }} />
                <span>{Number(key.slice(-2))}月</span>
              </button>
            )
          })}
        </div>
      </div>
    </section>
  )
}
