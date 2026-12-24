import React, { useLayoutEffect, useRef } from 'react'
import { X, UserRound, Swords, ChevronRight, ArrowUpRight } from 'lucide-react'
import * as echarts from 'echarts/core'
import { LineChart } from 'echarts/charts'
import {
  TooltipComponent,
  GridComponent,
  LegendComponent,
  MarkLineComponent,
} from 'echarts/components'
import { CanvasRenderer } from 'echarts/renderers'
import { cat, artURL } from './materialRuntime'
import { type Row, analyze } from './stats'
import { label, githubProfile } from './model'
echarts.use([
  LineChart,
  TooltipComponent,
  GridComponent,
  LegendComponent,
  MarkLineComponent,
  CanvasRenderer,
])
export { cat }
export type Data = ReturnType<typeof analyze>
export const num = (n: number) => n.toLocaleString('en-US')
export const dec = (n: number | null) => (n == null ? '暂无' : n.toFixed(1))
export const percent = (n: number | null) => (n == null ? '暂无' : n.toFixed(1) + '%')
// A rounded estimate must not read as a guaranteed outcome.
export function probability(p: number, guaranteed = p >= 1) {
  if (guaranteed) return '100%'
  if (p > 0.9999) return '>99.99%'
  if (p > 0 && p < 0.0001) return '<0.01%'
  return +(p * 100).toFixed(2) + '%'
}
export const bound = (r: Row) => (r.known ? '' : '≥') + r.interval
export const cash = (r: Row) => (r.full ? '' : '≥') + r.cost
export const day = (v: string) => v.slice(0, 10).replaceAll('-', '.')
export const shortDate = (v: string) => v.slice(5, 10).replace('-', '/')
export const colors = ['#e6c58e', '#88cacf', '#b7a0d8']
export function GithubLink() {
  return (
    <a className="github-link" href={githubProfile} rel="noreferrer" title="打开作者的 GitHub 主页">
      {githubProfile.slice('https://'.length)}
      <ArrowUpRight size={14} aria-hidden="true" />
    </a>
  )
}
export function Avatar({
  id,
  name,
  large = false,
}: {
  id: string
  name?: string
  large?: boolean
}) {
  const item = cat[id]
  const src = item?.icon ? artURL(item.icon) : ''
  const [broken, fail] = React.useState('')
  return (
    <span className={'avatar' + (large ? ' big' : '')}>
      {src && broken !== src ? (
        <img loading="lazy" src={src} alt="" onError={() => fail(src)} />
      ) : name || item?.name ? (
        <b>{Array.from(name || item.name)[0]}</b>
      ) : item?.kind === '武器' ? (
        <Swords />
      ) : (
        <UserRound />
      )}
    </span>
  )
}
export function Badge({ r }: { r: Row }) {
  return r.outcome ? (
    <span
      className={'badge ' + (r.outcome === '歪' ? 'bad' : r.outcome === '小保底' ? 'good' : '')}
    >
      {r.outcome}
    </span>
  ) : null
}
export function Chart({
  x,
  series,
  y = '次',
  height = 234,
  line,
  axis = '',
}: {
  x: (string | number)[]
  series: any[]
  y?: string
  height?: number
  line?: number
  axis?: string
}) {
  const ref = useRef<HTMLDivElement>(null)
  const day = document.documentElement.dataset.theme === 'day'
  // Keep the canvas and its interaction state while the theme or budget changes.
  useLayoutEffect(() => {
    const container = ref.current!
    const chart = echarts.init(container, undefined, { renderer: 'canvas' })
    const obs = new ResizeObserver(() => {
      if (
        chart.getWidth() !== container.clientWidth ||
        chart.getHeight() !== container.clientHeight
      )
        chart.resize()
    })
    obs.observe(container)
    return () => {
      obs.disconnect()
      chart.dispose()
    }
  }, [])
  useLayoutEffect(() => {
    const chart = echarts.getInstanceByDom(ref.current!)!
    const model = {
      type: 'value',
      nameTextStyle: { color: day ? '#596675' : '#a7afba' },
      axisLabel: { color: day ? '#566374' : '#9ca5b1' },
      splitLine: { lineStyle: { color: day ? '#e5e8eb' : '#ffffff12' } },
      minInterval: y === '%' ? undefined : 1,
    }
    const option = {
      animation: !matchMedia('(prefers-reduced-motion: reduce)').matches,
      animationDuration: 220,
      animationDurationUpdate: 130,
      color: day ? ['#996418', '#007479', '#755597'] : colors,
      textStyle: { fontFamily: 'Microsoft YaHei UI, sans-serif' },
      tooltip: {
        trigger: 'axis',
        valueFormatter: y === '%' ? (v: number) => probability(v / 100) : undefined,
        renderMode: 'richText',
        backgroundColor: day ? '#ffffff' : '#272d36',
        borderColor: day ? '#ccd2d6' : '#505765',
        textStyle: { color: day ? '#243341' : '#f1f2ef' },
        confine: true,
      },
      legend: {
        show: series.length > 1,
        top: 0,
        right: 5,
        itemHeight: 7,
        itemWidth: 13,
        textStyle: { color: day ? '#344656' : '#bdc4cd' },
      },
      grid: { top: series.length > 1 ? 48 : 32, bottom: 29, left: 43, right: 20 },
      xAxis: {
        type: 'category',
        data: x,
        boundaryGap: false,
        axisLabel: {
          color: day ? '#52606d' : '#acb3bf',
          hideOverlap: true,
          showMinLabel: true,
          showMaxLabel: true,
          formatter: '{value}' + axis,
        },
        axisLine: { lineStyle: { color: day ? '#c8cfd4' : '#454952' } },
        axisTick: { show: false },
      },
      yAxis: { ...model, name: y, max: y === '%' ? 100 : undefined },
      series: series.map((s, i) => ({
        symbolSize: 4,
        showSymbol: false,
        lineStyle: { width: 2 },
        ...s,
        ...(i === 0 && line !== undefined
          ? {
              markLine: {
                silent: true,
                symbol: 'none',
                label: { show: false },
                lineStyle: { color: day ? '#815721' : '#e9dbbe' },
                data: [{ xAxis: line }],
              },
            }
          : {}),
      })),
    }
    chart.setOption(option, { replaceMerge: ['series'] })
  }, [day, JSON.stringify({ x, series, y, line, axis })])
  return (
    <div className="plot" data-chart-theme={day ? 'day' : 'night'} style={{ height }} ref={ref} />
  )
}
export function SyncCounts({ counts }: { counts: (number | null)[] }) {
  const failed = counts.flatMap((n, i) => (n === null ? [label(String(i + 1))] : []))
  return (
    <section className="sync-counts">
      <div className="sync-outcome">
        <strong>
          {counts.length - failed.length} / {counts.length} 池查询成功
        </strong>
        {!!failed.length && <span>未刷新　{failed.join('、')}</span>}
      </div>
      <div className="summaryList">
        {counts.map((n, i) => (
          <div key={i}>
            <span>{label(String(i + 1))}</span>
            <strong className={n === null ? 'warn' : ''}>
              {n === null ? '未刷新' : num(n) + ' 抽'}
            </strong>
          </div>
        ))}
      </div>
      <small>0 抽表示查询成功但没有记录。未刷新表示本次查询失败，原有记录仍保留。</small>
    </section>
  )
}

export function Modal({
  title,
  close,
  children,
  side = false,
}: {
  title: string
  close: () => void
  children: React.ReactNode
  side?: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null)
  // Close while the dialog is still mounted so the browser restores keyboard focus.
  useLayoutEffect(() => {
    const el = ref.current!
    el.showModal()
    return () => el.close()
  }, [])
  return (
    <dialog
      ref={ref}
      aria-label={title}
      className={side ? 'drawer' : ''}
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      onClick={(e) => {
        if (e.target === ref.current) close()
      }}
    >
      <div className="modalInner">
        <div className="modalTitle">
          <h2>{title}</h2>
          <button className="ghost icon" aria-label="关闭" onClick={close}>
            <X size={19} />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  )
}
export const Nothing = ({ text = '暂无符合条件的记录' }: { text?: string }) => (
  <div className="nothing">{text}</div>
)
export function GoldLine({
  r,
  open,
  full = false,
}: {
  r: Row
  open: (r: Row) => void
  full?: boolean
}) {
  return (
    <button className="goldline" onClick={() => open(r)}>
      <Avatar id={r.id} name={r.name} />
      <div className="grow">
        <div className="rowname">
          {r.name} <Badge r={r} />
        </div>
        <small>
          {label(r.k)}　{full ? day(r.time) : shortDate(r.time)}
        </small>
      </div>
      <b>
        {bound(r)} <small>抽</small>
      </b>
      <ChevronRight size={15} />
    </button>
  )
}
export function Kpis({ values }: { values: [string, React.ReactNode, string?][] }) {
  return (
    <div className="kpis">
      {values.map(([title, n, note]) => (
        <div key={title}>
          <small>{title}</small>
          <strong>{n}</strong>
          {note && <small>{note}</small>}
        </div>
      ))}
    </div>
  )
}
