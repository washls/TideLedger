import React, { useEffect, useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  LayoutDashboard,
  BookOpen,
  ChartNoAxesCombined,
  Calculator,
  RefreshCw,
  Database,
  FolderOpen,
  ArrowRight,
  ArrowLeft,
  FileUp,
  FileDown,
  ShieldCheck,
  ImageDown,
  ChevronDown,
  ChevronRight,
  UserRound,
  X,
  Settings2,
  Eye,
  EyeOff,
  CheckCircle2,
  ScanLine,
  Sun,
  Moon,
  Cloud,
} from 'lucide-react'
import { type Plan, type State, initial, label, pools, uidOK } from './model'
import type { Step } from './sync'
import type { TableReview } from './visible'
import { analyze, type Row, sample } from './stats'
import { Modal, day, GithubLink, SyncCounts } from './common'
import { Home, Gallery, Detail, type HomeView } from './records'
import { Analysis, Planner } from './analysis'
import { Accounts } from './accounts'
import { RecordPaste } from './RecordPaste'
import { Cover } from './Cover'
import { offlineCatalog, setupMaterials, updateMaterials, useMaterials } from './materialRuntime'
import { MaterialEntry, MaterialNotice, MaterialPanel, MaterialSwitch } from './MaterialPanel'
import { changeTheme } from './appearance'
import { drawReport } from './report'
import './style.css'
type Snapshot = State & { guest?: Plan; day: boolean; version: string; syncMaterials:boolean }
type Summary = { source: string; counts: (number | null)[]; added: number; read: number }
type Result = {
  material?: string
  cover?: string
  state?: Snapshot
  msg?: string
  error?: string
  partial?: boolean
  summary?: Summary
  table?: TableReview
}
declare global {
  interface Window {
    tide: {
      onSync: (fn: (step: Step) => void) => () => void
      invoke: (op: string, arg?: any) => Promise<Result>
    }
  }
}
const nav = ['唤取总览', '五星图鉴', '抽卡分析', '目标规划']
const icons = [LayoutDashboard, BookOpen, ChartNoAxesCombined, Calculator]
const local = (s: string) => new Date(s).toLocaleString('zh-CN', { hour12: false })
const mask = (u: string) => u.slice(0, 2) + '••••' + u.slice(-3)
setupMaterials(async (op,key,value='')=>{
  const result=await window.tide.invoke('material',{op,key,value})
  if(typeof result.material!=='string')throw Error('素材操作失败')
  return result.material
})
function App() {
  const {library}=useMaterials()
  const [homeView, setHomeView] = useState<HomeView>('卡池概况')
  const [state, set] = useState<Snapshot>(),
    [demo, Demo] = useState(false),
    [page, Page] = useState(0),
    [filter, Filter] = useState('')
  const [detail, DetailRow] = useState<Row>(),
    [modal, M] = useState(''),
    [busy, B] = useState(false),
    [error, Err] = useState(''),
    [toast, T] = useState(''),
    [show, Show] = useState(false)
  const [light, Light] = useState(false),
    [step, StepNow] = useState<Step>(),
    [summary, SummaryNow] = useState<Summary>()
  function applyTheme(v: boolean) {
    document.documentElement.dataset.theme = v ? 'day' : 'night'
    Light(v)
  }
  async function flipTheme() {
    const old = light
    changeTheme(() => applyTheme(!old))
    const res = await window.tide.invoke('theme', !old)
    if (res.error) {
      applyTheme(old)
      T(res.error)
    }
  }
  const [plans, Plans] = useState<Record<string, Plan>>({})
  const [table, Table] = useState<TableReview>(),
    [owner, Owner] = useState(''),
    [checked, Checked] = useState(false)
  const main = useRef<HTMLElement>(null)
  const book = useMemo(() => (demo ? sample(offlineCatalog) : state?.book), [demo, state])
  const d = useMemo(() => (book ? analyze(book, library.catalog) : undefined), [book,library])
  const id = book?.uid || 'guest',
    plan =
      plans[id] ??
      book?.plan ??
      (!book ? state?.guest : undefined) ??
      (demo ? { ...initial, star: 12750, chars: 10, weps: 5 } : initial)
  const save = (p: Plan) => {
    Plans((prev) => ({ ...prev, [id]: p }))
    if (!demo)
      window.tide.invoke('plan', { uid: id, plan: p }).then((v) => {
        if (v.error) T(v.error)
      })
  }
  function go(n: number, k = '') {
    setHomeView('卡池概况')
    Filter(k)
    Page(n)
    DetailRow(undefined)
    main.current?.scrollTo(0, 0)
  }
  function pop(name: string) {
    if (modal === 'scan' && name !== 'scan') {
      Table(undefined)
      Owner('')
      Checked(false)
      void window.tide.invoke('discard')
    }
    Err('')
    M(name)
  }
  function preview(active: boolean) {
    Demo(active)
    go(0)
    pop('')
  }
  async function action(op: string, arg?: any) {
    if (busy) return
    B(true)
    const syncOp = op === 'sync' || op === 'cloud' || op === 'newCloud'
    if (syncOp) {
      if (state?.syncMaterials) void updateMaterials('auto')
      T('')
      StepNow({
        phase: op !== 'sync' ? '检查云鸣潮登录状态' : arg ? '唤取链接' : '检查本机日志',
        done: 0,
        total: pools.length - 1,
      })
    }
    Err('')
    try {
      const res = await window.tide.invoke(op, arg)
      if (op === 'scan') {
        Checked(false)
        if (res.table) Table(res.table)
      }
      if (op === 'discard' && !res.error) {
        Table(undefined)
        Checked(false)
        Owner('')
      }
      if (res.error) {
        if (res.state) set(res.state)
        if (modal || syncOp || op === 'import') {
          if (!modal) M('sync')
          Err(res.error)
        } else T(res.error)
        return
      }
      if (res.state) {
        set(res.state)
        if (op === 'state') applyTheme(res.state.day)
        if (res.summary) SummaryNow(res.summary)
        else if (['switch', 'import', 'commitPage', 'restore'].includes(op)) SummaryNow(undefined)
        if (op === 'switch') {
          Show(false)
          T('')
          Demo(false)
          go(page)
          pop('')
        } else if (syncOp || ['restore', 'import', 'commitPage'].includes(op)) {
          if (state?.active !== res.state.active) Show(false)
          if (op === 'restore') Plans({})
          preview(false)
          if (res.partial) {
            M('sync')
            Err(res.msg || '部分卡池未刷新')
          }
        }
      }
      if (res.msg) T(res.msg)
      return true
    } catch {
      T('操作异常，请稍后重试')
    } finally {
      B(false)
      StepNow(undefined)
    }
  }
  useEffect(() => {
    const off = window.tide.onSync(StepNow)
    action('state')
    return () => {
      off()
    }
  }, [])
  useEffect(() => {
    if (toast) {
      const t = setTimeout(() => T(''), 4700)
      return () => clearTimeout(t)
    }
  }, [toast])
  if (!state) return <div className="splash">{toast || '正在打开本地存档…'}</div>
  const materialSwitch = <MaterialSwitch enabled={state.syncMaterials} disabled={busy} onChange={async (enabled)=>{
    set({...state, syncMaterials:enabled})
    try {
      const res=await window.tide.invoke('syncMaterials',enabled)
      if(res.error)throw Error()
    } catch {
      set(prev=>prev && {...prev,syncMaterials:!enabled})
      T('素材同步设置未能保存')
    }
  }}/>
  const exportImage = async () => {
    if (d) {
      T('正在生成脱敏长图…')
      try {
        const image = await drawReport(d, demo)
        T('')
        await action('image', image)
      } catch {
        T('长图生成失败')
      }
    }
  }
  const sync = () => {
    pop('sync')
  }
  const activeAlias = state.accounts.find((a) => a.uid === id)?.alias
  const empty = !book
  const inRecap = page === 0 && homeView !== '卡池概况'
  const waitingForCloud = step?.phase === '等待云鸣潮'
  const returnToCloud = () => void window.tide.invoke('focusCloud')
  const startOrFocus = () => (waitingForCloud ? returnToCloud() : action('sync', ''))
  const progress = step && (
    <div className="syncProgress" role="status">
      <RefreshCw size={16} className="turn" />
      <b>{step.phase}</b>
      {step.phase === '检查云鸣潮登录状态' ? (
        <button className="text" onClick={() => window.tide.invoke('showCloud')}>
          手动打开
        </button>
      ) : waitingForCloud ? (
        <button className="primary" onClick={returnToCloud}>
          <Cloud size={16} />
          返回云鸣潮
        </button>
      ) : (
        <>
          <progress aria-label="卡池进度" max={step.total} value={step.done || undefined} />
          <span>
            {step.done} / {step.total} 池
          </span>
        </>
      )}
      <button className="text" onClick={() => window.tide.invoke('cancelSync')}>
        取消
      </button>
    </div>
  )
  return (
    <>
      <header>
        <div className="brand">
          <img src="icon.png" />
          <b>潮迹</b>
          <span>
            TIDE
            <br />
            LEDGER
          </span>
        </div>
        <nav>
          {nav.map((title, i) => {
            const Icon = icons[i]
            return (
              <button
                key={i}
                className={page === i ? 'selected' : ''}
                aria-current={page === i ? 'page' : undefined}
                onClick={() => go(i)}
              >
                <Icon size={17} />
                {title}
              </button>
            )
          })}
        </nav>
        <div className="actions">
          {demo ? (
            <button className="demo" onClick={() => preview(false)}>
              <ArrowLeft size={15} />
              退出演示
            </button>
          ) : (
            <button
              className="user"
              disabled={busy}
              onClick={() => {
                T('')
                pop('accounts')
              }}
              aria-haspopup="dialog"
              aria-label="切换账号"
              title="切换账号或登录其他账号"
            >
              <UserRound size={16} />
              切换账号
              <ChevronDown size={14} />
            </button>
          )}
          <button
            className="icon modeBtn"
            aria-label={light ? '切换至夜间模式' : '切换至日间模式'}
            title={light ? '切换至夜间模式' : '切换至日间模式'}
            onClick={flipTheme}
          >
            {light ? <Moon size={18} /> : <Sun size={18} />}
          </button>
          <button
            className="icon"
            aria-label="数据管理"
            title="数据管理"
            disabled={busy}
            onClick={() => pop('settings')}
          >
            <Settings2 size={18} />
          </button>
          <div className="syncgroup">
            <button className="primary" disabled={busy && !waitingForCloud} onClick={startOrFocus}>
              <RefreshCw size={16} />
              {waitingForCloud ? '返回云鸣潮' : step ? '同步中…' : '同步记录'}
            </button>
            <button
              className="primary"
              disabled={busy}
              aria-label="同步方式"
              aria-haspopup="dialog"
              title="本机、云鸣潮、记录链接和 JSON"
              onClick={sync}
            >
              <ChevronDown size={15} />
            </button>
          </div>
        </div>
      </header>
      <main ref={main}>
        <div className="shell" key={page + '-' + id}>
          {empty && page !== 3 ? (
            <section className="welcome">
              <div className="art">
                <div className="orbit" />
                <Cover page={page}
                  read={async () => (await window.tide.invoke('cover', { page })).cover || ''}
                  save={async (value) => !(await window.tide.invoke('cover', { page, value })).error}
                />
              </div>
              <div className="intro">
                <div className="kicker">TIDE LEDGER　 /　唤取档案</div>
                <h1>{page === 0 ? '建立你的唤取档案' : nav[page]}</h1>
                <p>
                  一键同步国服 13 个卡池。优先读取本机，
                  <br />
                  需要时自动检查云鸣潮登录状态。
                </p>
                <div className="flex">
                  <button
                    className="primary large"
                    disabled={busy && !waitingForCloud}
                    onClick={startOrFocus}
                  >
                    <RefreshCw size={17} />
                    {waitingForCloud ? '返回云鸣潮' : step ? '读取中…' : '同步全部卡池'}
                  </button>
                  <button className="large" disabled={busy} onClick={() => action('import')}>
                    <FileUp size={17} />
                    导入 JSON
                  </button>
                </div>
                <div className="flex links">
                  {materialSwitch}
                  <button className="text" disabled={busy} onClick={sync}>
                    粘贴记录链接
                  </button>
                  <button className="text" disabled={busy} onClick={() => preview(true)}>
                    查看演示档案 <ArrowRight size={15} />
                  </button>
                </div>
              </div>
            </section>
          ) : (
            <>
              <div className="heading">
                <div>
                  <h1>{nav[page]}</h1>
                  {demo ? (
                    <small>演示档案　·　模拟数据，未写入个人存档</small>
                  ) : !book ? (
                    <small>独立试算　·　同步后自动带入活动池垫抽</small>
                  ) : inRecap ? (
                    (activeAlias || show) && (
                      <small>{[activeAlias, show && 'UID ' + id].filter(Boolean).join('　')}</small>
                    )
                  ) : (
                    <small>
                      {day(book.draws[0].time)} 至 {day(book.draws.at(-1)!.time)}　·　
                      {activeAlias && activeAlias + '　'}UID {show ? id : mask(id)}
                    </small>
                  )}
                </div>
                {page === 0 && (
                  <div className="flex">
                    <button onClick={() => go(3)}>
                      <Calculator size={16} />
                      算一算
                    </button>
                    <button aria-label="导出脱敏长图" onClick={exportImage}>
                      <ImageDown size={16} />
                      导出长图
                    </button>
                  </div>
                )}
                {page === 2 && (
                  <button onClick={() => go(3)}>
                    规划下一抽 <ArrowRight size={16} />
                  </button>
                )}
              </div>
              {d && page === 0 && (
                <Home
                  d={d}
                  open={DetailRow}
                  browse={(k) => go(1, k)}
                  account={demo ? '演示档案' : 'UID ' + mask(id)}
                  view={homeView}
                  change={setHomeView}
                />
              )}
              {d && page === 1 && (
                <Gallery d={d} init={filter} open={DetailRow} exportImage={exportImage} />
              )}
              {d && page === 2 && <Analysis d={d} open={DetailRow} />}
              {page === 3 && <Planner d={d} plan={plan} save={save} />}
            </>
          )}
          {empty && page !== 3 && (
            <div className="footnotes">
              <div>
                <ShieldCheck />
                <div>
                  <h3>本地存储</h3>
                  <small>仅在点击同步后读取游戏记录</small>
                </div>
              </div>
              <button onClick={() => go(3)}>
                <Calculator />
                <div>
                  <h3>先算抽卡预算</h3>
                  <small>无需导入即可试算角色和专武</small>
                </div>
                <ChevronRight />
              </button>
              <button onClick={() => pop('settings')}>
                <Database />
                <div>
                  <h3>存档与备份</h3>
                  <small>查看数据目录和恢复选项</small>
                </div>
                <ChevronRight />
              </button>
            </div>
          )}
        </div>
      </main>
      <footer>
        <span>
          <i />
          {demo ? '演示模式' : book ? '本地存档' : '尚未导入'}
        </span>
        <span>
          {!demo && state.history[0] ? '最近更新　' + local(state.history[0].at) : '记录仅保存在这台电脑'}
        </span>
        {summary && !demo && (
          <button className="text summaryLink" onClick={() => pop('result')}>
            本次同步 · {summary.counts.filter((v) => v !== null).length} / {summary.counts.length} 池
          </button>
        )}
        <span className="end">
          <span>潮迹　v{state.version}　·　非官方工具</span>
          <GithubLink />
        </span>
      </footer>
      {!modal && progress}
      {!modal&&!detail&&<MaterialNotice />}
      {detail && d && <Detail d={d} r={d.rows[detail.no-1]??detail} close={() => DetailRow(undefined)} />}
      {!!modal && (
        <Modal
          title={
            modal === 'materials' ? '素材管理' : modal === 'accounts'
              ? '切换账号'
              : modal === 'result'
                ? '本次同步结果'
                : modal === 'sync'
                  ? '同步唤取记录'
                  : modal === 'scan'
                    ? '识别游戏画面'
                    : '数据管理'
          }
          close={() => {
            if (!busy) pop('')
          }}
        >
          {progress}
          {(modal==='sync'||modal==='result')&&<MaterialNotice inline/>}
          {modal === 'materials' ? <><MaterialPanel enabled={state.syncMaterials}/>{materialSwitch}</> : modal === 'accounts' ? (
            <><Accounts accounts={state.accounts} active={state.active} busy={busy} perform={action} />{materialSwitch}</>
          ) : modal === 'result' && summary ? (
            <>
              <h3>
                {summary.source}　·　读取 {summary.read} 抽　·　新增 {summary.added} 抽
              </h3>
              <SyncCounts counts={summary.counts} />
            </>
          ) : modal === 'scan' ? (
            <>
              <p className="note">
                在游戏里打开同一卡池的第 1 页。开始后潮迹会最小化，请切到鸣潮并保持表格完整可见。
              </p>
              <div className="captureGuide">
                <ScanLine size={23} />
                <div>
                  <h3>
                    {table
                      ? pools[table.pool] + '　·　已读 ' + table.pages + ' / ' + table.total + ' 页'
                      : '每读完一页会响一声'}
                  </h3>
                  <small>
                    提示音后手动翻到下一页。切回潮迹或停留约 12 秒即可预览。单次最长 150
                    秒，仅识别前台游戏，不保存截图。
                  </small>
                </div>
              </div>
              <div className="flex scanBtns">
                {(!table || table.pages < table.total) && (
                  <button className="primary" disabled={busy} onClick={() => action('scan')}>
                    <ScanLine size={16} />
                    {busy ? '正在识别…' : table ? '继续识别第 ' + (table.pages + 1) + ' 页' : '开始识别'}
                  </button>
                )}
                {table && (
                  <button disabled={busy} onClick={() => action('discard')}>
                    清空预览
                  </button>
                )}
                <button className="text" disabled={busy} onClick={() => pop('sync')}>
                  {table ? '放弃并返回' : '返回同步方式'}
                </button>
              </div>
              {error && (
                <div role="alert" className="error">
                  {error}
                </div>
              )}
              {table && (
                <>
                  <div className="flex scanSummary">
                    <h3>待合并 {table.rows.length - table.pending} 抽</h3>
                    <small className="end">从新到旧　·　核对后再保存</small>
                  </div>
                  <div className="scanRows">
                    {table.rows.map((item, i) => (
                      <div key={i} className={i >= table.rows.length - table.pending ? 'hold' : ''}>
                        <span>{i >= table.rows.length - table.pending ? '待续' : item.star + ' 星'}</span>
                        <b>{item.name}</b>
                        <time>{item.time}</time>
                      </div>
                    ))}
                  </div>
                  {table.pending > 0 && (
                    <div className="scanHint">
                      末尾 {table.pending} 抽可能跨页，暂不合并。请继续读下一页以补齐同秒记录。
                    </div>
                  )}
                  <div className="flex scanOwner">
                    <label htmlFor="scanUid">国服 UID</label>
                    <input
                      id="scanUid"
                      className="grow"
                      placeholder="填写游戏内 UID"
                      autoComplete="off"
                      type="password"
                      inputMode="numeric"
                      maxLength={14}
                      value={owner}
                      onChange={(e) => {
                        Owner(e.target.value.replace(/\D/g, ''))
                        Checked(false)
                      }}
                    />
                    {uidOK(owner) && <small>{mask(owner)}</small>}
                  </div>
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={(e) => Checked(e.target.checked)}
                    />
                    我已核对账号、物品与时间。识别可能有误。
                  </label>
                  <button
                    disabled={
                      busy ||
                      !checked ||
                      !uidOK(owner) ||
                      !owner.startsWith('1') ||
                      table.rows.length === table.pending
                    }
                    className="primary"
                    onClick={() => action('commitPage', owner)}
                  >
                    确认合并
                  </button>
                </>
              )}
              {!table && (
                <small>
                  支持国服简体中文、每页 5
                  行。不要在读取过程中切换账号或卡池。关掉预览会丢弃尚未合并的记录。
                </small>
              )}
            </>
          ) : modal === 'sync' ? (
            <>
              {error ? (
                <div role="alert" className="error">
                  {error}
                </div>
              ) : (
                <p>
                  同步全部 13
                  个卡池，无需翻页。会先检查本机，需要时静默检查云鸣潮，登录失效后再打开官网。历史通常只能查询最近约六个月。
                </p>
              )}
              <div className="block prioritySync">
                <div className="mat-sync-heading"><h3>一键同步全部卡池</h3>{materialSwitch}</div>
                <small>
                  {state.path || '自动查找本机游戏目录'}
                  　·　官网会话按账号保存在本机，重启后可继续使用。
                </small>
                <div className="flex">
                  <button disabled={busy} className="primary" onClick={() => action('sync', '')}>
                    <RefreshCw size={16} />
                    本机优先同步
                  </button>
                  <button disabled={busy} onClick={() => action('cloud')}>
                    <Cloud size={16} />
                    直接用云鸣潮
                  </button>
                </div>
                <div className="flex settingsLinks">
                  <button disabled={busy} className="text" onClick={() => action('choose')}>
                    <FolderOpen size={14} />
                    选择目录
                  </button>
                  {state.path && (
                    <button className="text" disabled={busy} onClick={() => action('auto')}>
                      恢复自动
                    </button>
                  )}
                  <button className="text" disabled={busy} onClick={() => action('clearCloud')}>
                    清除所有云端登录状态
                  </button>
                </div>
              </div>
              <button className="captureEntry" disabled={busy} onClick={() => pop('scan')}>
                <ScanLine size={22} />
                <span className="grow">
                  识别游戏画面<small>无需记录链接，自动识别你翻到的每一页</small>
                </span>
                <ChevronRight size={17} />
              </button>
              <h3>粘贴记录链接或整段报错</h3>
              {!busy && <RecordPaste submit={(link) => action('sync', link)} />}
              <div className="block">
                <h3>已有逐抽存档</h3>
                <small>支持潮迹、WaveTools 和 Wuwa Gacha Tool 导出的逐抽 JSON。</small>
                <div className="flex">
                  <button disabled={busy} onClick={() => action('import')}>
                    <FileUp size={16} />
                    选择 JSON
                  </button>
                  <button className="text" onClick={() => preview(true)} disabled={busy}>
                    打开演示档案
                  </button>
                </div>
              </div>
            </>
          ) : (
            <>
              <div className="flex">
                <h3>个人数据</h3>
                <button className="end text" onClick={() => Show(!show)}>
                  {show ? <EyeOff size={15} /> : <Eye size={15} />}
                  {show ? '隐藏' : '显示'} UID
                </button>
              </div>
              <p>
                {demo
                  ? '当前为演示模式。请退出演示后管理个人记录。'
                  : book
                    ? 'UID ' + (show ? id : mask(id)) + ' · 共 ' + book.draws.length + ' 抽'
                    : '还没有个人档案。'}
              </p>
              <div className="flex wrap">
                <button disabled={busy} onClick={() => action('import')}>
                  <FileUp size={15} />
                  导入 JSON
                </button>
                {!demo && book && (
                  <>
                    <button onClick={() => action('json', id)}>
                      <FileDown size={15} />
                      备份 JSON
                    </button>
                    <button onClick={() => action('csv', id)}>导出 CSV</button>
                  </>
                )}
                <MaterialEntry open={()=>pop('materials')} />
                <button onClick={() => action('folder')}>
                  <FolderOpen size={15} />
                  数据目录
                </button>
              </div>
              {!demo && book && d && (
                <>
                  <div className="block">
                    <h3>确认历史起点</h3>
                    <small>
                      只有确定该卡池从第一抽开始完整保存时才勾选。未勾选时第一段按下限显示，不纳入均值。JSON
                      包含真实 UID，请妥善保存。
                    </small>
                    {d.list.map((g) => (
                      <label className="check" key={g.k}>
                        <input
                          type="checkbox"
                          checked={book.complete.includes(g.k)}
                          onChange={(e) => action('start', { uid: id, k: g.k, flag: e.target.checked })}
                        />
                        {label(g.k)} · 记录完整
                      </label>
                    ))}
                  </div>
                  <h3>最近操作</h3>
                  {state.history.map((v, i) => (
                    <div className="entry" key={i}>
                      <small>{local(v.at)}</small>
                      <span>{v.source}</span>
                      <b className="end">
                        {v.added >= 0 ? '+' : ''}
                        {v.added} 抽
                      </b>
                    </div>
                  ))}
                </>
              )}
              {!demo && (
                <div className="block">
                  <h3>自动备份</h3>
                  <small>
                    首次导入与增量更新时自动保存，恢复前会再次备份。按账号恢复，不影响其他账号。
                  </small>
                  {state.backups.map((n) => {
                    const [uid, ...rest] = n.split('-')
                    return (
                      <div className="entry" key={n}>
                        <span>{show ? uid : mask(uid)}</span>
                        <small>
                          {local(
                            rest
                              .join('-')
                              .replace('.json', '')
                              .replace(/_(\d\d)_([0-9]{2})_(\d{3})Z$/, ':$1:$2.$3Z'),
                          )}
                        </small>
                        <button className="text end" onClick={() => action('restore', n)}>
                          恢复
                        </button>
                      </div>
                    )
                  })}
                </div>
              )}
              <button className="text" onClick={() => preview(!demo)}>
                {demo ? '退出演示' : '查看演示档案'}
              </button>
            </>
          )}
          {error && (modal === 'settings' || modal === 'accounts') && (
            <div role="alert" className="error">
              {error}
            </div>
          )}
          {toast && !error && modal !== 'result' && (
            <div role="status" className="notice">
              {toast}
            </div>
          )}
        </Modal>
      )}
      {toast && !modal && (
        <div role="status" className="toast">
          <CheckCircle2 size={17} />
          {toast}
          {summary && toast.includes('池已刷新') && (
            <button
              className="text"
              onClick={() => {
                T('')
                pop('result')
              }}
            >
              查看各池
            </button>
          )}
          <button className="text" aria-label="清除提示" onClick={() => T('')}>
            <X size={15} />
          </button>
        </div>
      )}
    </>
  )
}
createRoot(document.getElementById('root')!).render(<App />)
