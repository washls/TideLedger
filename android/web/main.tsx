import React, { useState, useMemo, useRef, useEffect } from 'react'
import { createRoot } from 'react-dom/client'
import {
  LayoutDashboard,
  BookOpen,
  ChartNoAxesCombined,
  Target,
  Moon,
  Sun,
  CloudDownload,
  FolderOpen,
  Users,
  ChevronRight,
  Check,
  Download,
  ImageDown,
  RotateCcw,
  LogOut,
  SlidersHorizontal,
} from 'lucide-react'
import { initial, Notice, label, csv, type Plan, type Archive } from '../../src/model'
import { analyze, sample, type Row } from '../../src/stats'
import { cat, Modal, num, GithubLink } from '../../src/common'
import { Home, Gallery, Detail } from '../../src/records'
import { Analysis, Planner } from '../../src/analysis'
import { drawReport } from '../../src/report'
import { parseFile, combine, loadLedger, type Ledger } from './store'
import { fetchBook } from './native'
import '../../src/style.css'
import s from './main.module.css'

const tabs = ['总览', '图鉴', '分析', '规划']
const pages = ['唤取总览', '五星图鉴', '抽卡分析', '目标规划']
const mask = (id: string) => id.slice(0, 2) + '••••' + id.slice(-3)
const demoPlan = { ...initial, star: 12750, chars: 10, weps: 5 }
const native = window.Tide
const root = createRoot(document.getElementById('root')!)
function App({ start }: { start: Ledger }) {
  const [state, set] = useState(start),
    [page, P] = useState(0),
    [demo, D] = useState(false),
    [simPlan, SP] = useState(demoPlan)
  const [pool, K] = useState(''),
    [row, R] = useState<Row>(),
    [panel, M] = useState(''),
    [msg, notify] = useState(''),
    [busy, B] = useState(''),
    [report, S] = useState('')
  const [pending, F] = useState<Archive>(),
    [uidVisible, V] = useState(false),
    [alias, A] = useState('')
  const current = state.accounts.find((a) => a.book.uid === state.active)
  const preview = useMemo(() => sample(cat), [])
  const book = demo ? preview : current?.book,
    plan = demo ? simPlan : (book?.plan ?? state.plan)
  const data = useMemo(() => (book ? analyze(book, cat) : undefined), [book?.draws, book?.complete])
  const main = useRef<HTMLElement>(null),
    request = useRef<AbortController | null>(null),
    expected = useRef('')
  const title = demo ? '演示档案' : current?.alias || (current ? mask(current.book.uid) : '本地档案')
  const [error, E] = useState('')
  function toast(text: string) {
    notify(text)
  }
  useEffect(() => {
    const t = setTimeout(() => notify(''), 3400)
    return () => clearTimeout(t)
  }, [msg])
  function commit(next: Ledger) {
    if (!native.save(JSON.stringify(next))) {
      E('本机空间不足或存档无法写入，修改未保存。请检查存储空间。')
      return false
    }
    document.documentElement.dataset.theme = next.day ? 'day' : 'night'
    if (next.day !== state.day) native.systemTheme(next.day)
    set(next)
    return true
  }
  function update(info: Partial<NonNullable<typeof current>>) {
    return commit({
      ...state,
      accounts: state.accounts.map((a) => (a === current ? { ...a, ...info } : a)),
    })
  }
  function save(p: Plan) {
    if (demo) SP(p)
    else if (current) update({ book: { ...current.book, plan: p } })
    else commit({ ...state, plan: p })
  }
  function close() {
    R(undefined)
    M('')
    F(undefined)
    V(false)
    E('')
  }
  function go(i: number, k = '') {
    close()
    K(k)
    P(i)
    main.current?.scrollTo(0, 0)
  }
  function showDemo(flag: boolean) {
    D(flag)
    SP(demoPlan)
    go(0)
  }
  function fail(e: unknown) {
    close()
    E(e instanceof Notice ? e.message : '操作未能完成，请检查文件或网络。原有记录已保留。')
  }
  function merge(a: Archive, extra = '') {
    const { ledger, added } = combine(state, a)
    if (!commit(ledger)) return
    showDemo(false)
    S(
      mask(a.uid) +
        ' · 新增 ' +
        num(added) +
        ' 抽 · 共 ' +
        num(ledger.accounts.find((u) => u.book.uid === a.uid)!.book.draws.length) +
        ' 抽' +
        extra,
    )
    M('本次导入')
  }
  function sync(other = false) {
    if (busy) return
    close()
    expected.current = other ? '' : state.active
    B('正在检查云鸣潮登录状态')
    native.openCloud()
  }
  function cancel() {
    request.current?.abort()
    request.current = null
    native.cancel()
    B('')
  }
  async function event(kind: string, value: string) {
    try {
      if (kind === 'history') {
        if (!busy || request.current) return
        const controller = new AbortController()
        request.current = controller
        B('正在同步 · 0 / 13')
        try {
          const result = await fetchBook(
            value,
            expected.current,
            (n) => {
              if (!controller.signal.aborted) B('正在同步 · ' + n + ' / 13')
            },
            controller.signal,
          )
          if (controller.signal.aborted) return
          merge(
            result.book,
            '\n' +
              (13 - result.failed.length) +
              ' / 13 池查询成功' +
              (result.failed.length ? '，未刷新 ' + result.failed.join('、') : '') +
              '\n\n' +
              result.counts
                .map((n, i) => label(String(i + 1)) + '　' + (n === null ? '未刷新' : n + ' 抽'))
                .join('\n'),
          )
        } catch (e) {
          if (!controller.signal.aborted) fail(e)
        } finally {
          if (request.current === controller) {
            B('')
            request.current = null
          }
        }
      } else if (kind === 'file') {
        const file = parseFile(value)
        close()
        F(file)
        M('导入确认')
      } else if (kind === 'cancel') {
        B('')
      } else if (kind === 'error') {
        B('')
        fail(new Notice(value))
      } else if (kind === 'ok') {
        B('')
        toast(value)
      }
    } catch (e) {
      B('')
      fail(e)
    }
  }
  window.mobileEvent = event
  window.tideBack = () => {
    if (busy) {
      if (!busy.includes('清除')) cancel()
    } else if (row || panel || error) close()
    else if (page) go(0)
    else native.exit()
  }
  async function picture() {
    if (!data) return
    try {
      native.write('png', (await drawReport(data, demo)).split(',')[1])
    } catch (e) {
      fail(e)
    }
  }
  const pick = () => {
    close()
    native.pick()
  }
  const settings = () => {
    A(current?.alias ?? '')
    M('数据管理')
  }
  const toggle = () => commit({ ...state, day: !state.day })
  const welcome = !data && page !== 3
  const edit = !!current && !demo
  return (
    <div className={s.phone}>
      <div className={s.top}>
        <img src="icon.png" alt="" width="34" />
        <b>潮迹</b>
        <button
          className={s.profile}
          disabled={!!busy}
          onClick={() => (demo ? showDemo(false) : M('切换账号'))}
        >
          {demo ? <LogOut size={15} /> : <Users size={15} />}
          {demo ? '退出演示' : title}
        </button>
        <button aria-label="切换主题" disabled={!!busy} className="text" onClick={toggle}>
          {state.day ? <Moon /> : <Sun />}
        </button>
        <button aria-label="数据管理" disabled={!!busy} className="text" onClick={settings}>
          <SlidersHorizontal />
        </button>
      </div>
      {busy && (
        <div className={s.busy} role="status">
          {busy}
          {!busy.includes('清除') && (
            <button className="text" onClick={cancel}>
              取消
            </button>
          )}
        </div>
      )}
      <main ref={main} aria-busy={!!busy} inert={!!busy}>
        <div className={s.content} key={page + '-' + book?.uid}>
          {welcome ? (
            <div className={s.welcome}>
              <div className={s.cover}>
                <img src="assets/portraits/1108.webp" alt="绯雪" />
                <div>
                  <small>TIDE LEDGER</small>
                  <h1>{pages[page]}</h1>
                  <p>
                    记录每一次出金
                    <br />
                    算清下一次保底
                  </p>
                </div>
              </div>
              <button className="primary" onClick={() => sync()}>
                <CloudDownload size={21} />
                云鸣潮同步
              </button>
              <button onClick={pick}>
                <FolderOpen size={20} />
                导入 JSON 备份
              </button>
              <small>在库洛官网登录后查询国服 13 个卡池。也可导入电脑版备份，记录只保存在本机。</small>
              <button
                className="text"
                onClick={() => {
                  D(true)
                  SP(demoPlan)
                }}
              >
                查看演示档案
                <ChevronRight size={16} />
              </button>
            </div>
          ) : (
            <>
              <div className={s.heading}>
                <h1>{pages[page]}</h1>
                {demo && page !== 3 ? (
                  <small>演示数据 · 不写入存档</small>
                ) : page === 0 ? (
                  <button className="primary" onClick={() => sync()}>
                    <CloudDownload size={17} />
                    同步记录
                  </button>
                ) : page === 3 ? (
                  <button
                    className="text"
                    data-jump="result"
                    onClick={() => main.current?.querySelector('.result')?.scrollIntoView()}
                  >
                    查看结果 ↓
                  </button>
                ) : null}
              </div>
              {page === 0 && data && <Home d={data} open={R} browse={(k) => go(1, k)} />}
              {page === 1 && data && <Gallery d={data} open={R} init={pool} exportImage={picture} />}
              {page === 2 && data && <Analysis d={data} open={R} />}
              {page === 3 && <Planner d={data} plan={plan} save={save} />}
            </>
          )}
        </div>
      </main>
      <div className={s.dock} role="navigation" aria-label="页面">
        {[LayoutDashboard, BookOpen, ChartNoAxesCombined, Target].map((Icon, i) => (
          <button
            key={i}
            aria-current={page === i ? 'page' : undefined}
            disabled={!!busy}
            onClick={() => go(i)}
          >
            <Icon size={21} />
            {tabs[i]}
          </button>
        ))}
      </div>
      {data && row && <Detail d={data} r={row} close={close} />}
      {error ? (
        <Modal title="操作提示" close={close}>
          <p className={s.copy}>{error}</p>
          <button onClick={close}>知道了</button>
        </Modal>
      ) : (
        panel && (
          <Modal title={panel} close={close}>
            <div className={s.menu}>
              {panel === '导入确认' && pending && (
                <>
                  <p>
                    账号 {mask(pending.uid)}，共 {num(pending.draws.length)}{' '}
                    抽。相同记录将自动跳过，保留本机已有记录和预算。
                  </p>
                  <button
                    className="primary"
                    onClick={() => {
                      try {
                        merge(pending)
                      } catch (e) {
                        fail(e)
                      }
                    }}
                  >
                    确认合并
                  </button>
                  <button onClick={close}>取消</button>
                </>
              )}
              {panel === '本次导入' && (
                <>
                  <p className={s.copy}>{report}</p>
                  <button className="primary" onClick={close}>
                    查看总览
                  </button>
                </>
              )}
              {panel === '切换账号' && (
                <>
                  {state.accounts.length > 0 && (
                    <button className="text" onClick={() => V(!uidVisible)}>
                      {uidVisible ? '隐藏 UID' : '显示完整 UID'}
                    </button>
                  )}
                  {state.accounts.map((a) => (
                    <button
                      key={a.book.uid}
                      onClick={() => {
                        if (commit({ ...state, active: a.book.uid })) showDemo(false)
                      }}
                    >
                      <span className="grow">
                        {a.alias || '本地档案'}
                        <br />
                        <small>
                          {uidVisible ? a.book.uid : mask(a.book.uid)} · {num(a.book.draws.length)} 抽
                        </small>
                      </span>
                      {a === current && <Check color="var(--gold)" />}
                    </button>
                  ))}
                  <button onClick={() => sync(true)}>
                    <CloudDownload size={18} />
                    同步其他账号
                  </button>
                  <button onClick={pick}>
                    <FolderOpen size={18} />
                    导入 JSON 备份
                  </button>
                  <small>
                    切换档案只读取本机数据。手机共用一个官网会话，登录新账号前可先到「数据管理」清除登录状态。
                  </small>
                </>
              )}
              {panel === '数据管理' && (
                <>
                  {demo ? (
                    <button onClick={() => showDemo(false)}>退出演示</button>
                  ) : (
                    <>
                      <button onClick={() => M('切换账号')}>
                        <Users size={17} />
                        切换账号
                      </button>
                      <button onClick={pick}>
                        <FolderOpen size={17} />
                        导入 JSON 备份
                      </button>
                      {edit && current && (
                        <>
                          <label>
                            本地备注 · {mask(current.book.uid)}
                            <input
                              placeholder="输入备注"
                              maxLength={16}
                              value={alias}
                              onChange={(e) => A(e.target.value)}
                            />
                          </label>
                          <button
                            onClick={() => {
                              if (update({ alias: alias.trim() })) {
                                close()
                                toast('已保存备注')
                              }
                            }}
                          >
                            保存备注
                          </button>
                          <button onClick={() => M('确认卡池起点')}>确认卡池起点</button>
                          <button
                            onClick={() => {
                              close()
                              native.write('json', JSON.stringify(current.book))
                            }}
                          >
                            <Download size={17} />
                            备份 JSON
                          </button>
                          <button
                            onClick={() => {
                              close()
                              native.write('csv', csv(current.book))
                            }}
                          >
                            导出 CSV
                          </button>
                          {current.previous && (
                            <button onClick={() => M('恢复上一次记录')}>
                              <RotateCcw size={17} />
                              恢复上一次记录
                            </button>
                          )}
                          <small>备份含 UID 和逐抽记录，请勿公开。卸载前请备份每个账号。</small>
                        </>
                      )}
                      <button onClick={() => M('清除官网登录状态')}>清除官网登录状态</button>
                      <button onClick={() => showDemo(true)}>查看演示档案</button>
                    </>
                  )}
                  {data && (
                    <button
                      onClick={() => {
                        close()
                        void picture()
                      }}
                    >
                      <ImageDown size={17} />
                      导出脱敏长图
                    </button>
                  )}
                  <small className={s.about}>
                    <span>
                      <span>
                        <span className={s.appName}>潮迹 </span>v1.0.0-preview.3
                      </span>
                      <GithubLink />
                    </span>
                    非官方工具。原创代码采用 PolyForm Noncommercial 1.0.0
                    许可，游戏素材归各自权利人所有。
                  </small>
                </>
              )}
              {panel === '确认卡池起点' && current && (
                <>
                  <small>仅勾选从第一抽起就没有缺失的卡池。未勾选时首段按下限计算。</small>
                  {data?.list.map((g) => (
                    <label key={g.k}>
                      <input
                        type="checkbox"
                        checked={current.book.complete.includes(g.k)}
                        onChange={(e) =>
                          update({
                            book: {
                              ...current.book,
                              complete: e.target.checked
                                ? [...current.book.complete, g.k]
                                : current.book.complete.filter((k) => k !== g.k),
                            },
                          })
                        }
                      />{' '}
                      {label(g.k)}
                    </label>
                  ))}
                </>
              )}
              {panel === '恢复上一次记录' && current?.previous && (
                <>
                  <p>
                    将 {mask(current.book.uid)} 从 {current.book.draws.length} 抽恢复至上一次保存的{' '}
                    {current.previous.draws.length} 抽。当前档案会保留为上一次记录。
                  </p>
                  <button
                    onClick={() => {
                      if (update({ book: current.previous!, previous: current.book })) go(0)
                    }}
                  >
                    确认恢复
                  </button>
                </>
              )}
              {panel === '清除官网登录状态' && (
                <>
                  <p>
                    将清除潮迹内的云鸣潮登录状态。下次同步需要重新登录。保留本机抽卡记录、备注和规划。
                  </p>
                  <button
                    onClick={() => {
                      close()
                      B('正在清除登录状态')
                      native.resetLogin()
                    }}
                  >
                    确认清除
                  </button>
                </>
              )}
            </div>
          </Modal>
        )
      )}
      {msg && (
        <div role="status" className={s.toast}>
          {msg}
        </div>
      )}
    </div>
  )
}
try {
  const start = loadLedger(native.load())
  document.documentElement.dataset.theme = start.day ? 'day' : 'night'
  native.systemTheme(start.day)
  root.render(<App start={start} />)
} catch {
  root.render(
    <div className={s.copy}>
      本机存档读取失败。为避免覆盖，已暂停写入。请保留应用数据并检查可用空间。
    </div>,
  )
}
