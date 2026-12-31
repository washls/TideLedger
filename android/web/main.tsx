import React, { useState, useMemo, useRef, useEffect } from 'react'
import { createRoot } from 'react-dom/client'
import { version as appVersion } from '../../package.json'
import {
  LayoutDashboard,
  BookOpen,
  ChartNoAxesCombined,
  Target,
  Moon,
  Sun,
  CloudDownload,
  RefreshCw,
  Link,
  FolderOpen,
  Users,
  ChevronRight,
  ChevronDown,
  Check,
  Download,
  ImageDown,
  RotateCcw,
  LogOut,
  SlidersHorizontal,
} from 'lucide-react'
import { initial, Notice, label, csv, type Plan, type Archive } from '../../src/model'
import { analyze, sample, type Row } from '../../src/stats'
import { Modal, num, GithubLink, SyncCounts } from '../../src/common'
import { Home, Gallery, Detail, type HomeView } from '../../src/records'
import { Analysis, Planner } from '../../src/analysis'
import { drawReport } from '../../src/report'
import { parseFile, combine, loadLedger, type Ledger } from './store'
import { fetchBook } from './native'
import { parseLink } from '../../src/io'
import { RecordPaste } from '../../src/RecordPaste'
import { Cover } from '../../src/Cover'
import { offlineCatalog, setupMaterials, updateMaterials, useMaterials } from '../../src/materialRuntime'
import { MaterialEntry, MaterialNotice, MaterialPanel, MaterialSwitch } from '../../src/MaterialPanel'
import { changeTheme } from '../../src/appearance'
import '../../src/style.css'
import s from './main.module.css'

const tabs = ['总览', '图鉴', '分析', '规划']
const pages = ['唤取总览', '五星图鉴', '抽卡分析', '目标规划']
const mask = (id: string) => id.slice(0, 2) + '••••' + id.slice(-3)
const demoPlan = { ...initial, star: 12750, chars: 10, weps: 5 }
const native = window.Tide
const root = createRoot(document.getElementById('root')!)
let materialSerial=0
const replies=new Map<number,(result:string|null)=>void>()
window.materialReply=(id,result)=>replies.get(id)?.(result)
setupMaterials((op,key,value='')=>new Promise<string>((resolve,reject)=>{
 const id=++materialSerial
 const timer=setTimeout(()=>window.materialReply(id,null),45000)
 replies.set(id,result=>{
  clearTimeout(timer)
  replies.delete(id)
  if(result==null)reject(Error('素材操作失败'))
  else resolve(result)
 })
 try{native.material(id,op,key,value)}catch{window.materialReply(id,null)}
}))

function App({ start }: { start: Ledger }) {
  const [homeView, setHomeView] = useState<HomeView>('卡池概况')
  const [optionsOpen, setOptionsOpen] = useState(false)
  const syncArea = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!optionsOpen) return
    const outside = (event: Event) => {
      if (!syncArea.current?.contains(event.target as Node)) setOptionsOpen(false)
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOptionsOpen(false)
        syncArea.current?.querySelector<HTMLButtonElement>('[aria-expanded]')?.focus()
      }
    }
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('focusin', outside, true)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('focusin', outside, true)
      document.removeEventListener('keydown', escape)
    }
  }, [optionsOpen])
  const [state, set] = useState(start),
    [page, P] = useState(0),
    [demo, D] = useState(false),
    [simPlan, SP] = useState(demoPlan)
  const [pool, K] = useState(''),
    [row, R] = useState<Row>(),
    [panel, M] = useState(''),
    [msg, notify] = useState(''),
    [busy, B] = useState(''),
    [report, setReport] = useState<{ text: string; counts?: (number | null)[]; loginWarning?: boolean }>()
  const [pending, F] = useState<Archive>(),
    [uidVisible, V] = useState(false),
    [alias, A] = useState('')
  const current = state.accounts.find((a) => a.book.uid === state.active)
  const {library}=useMaterials()
  const preview = useMemo(() => sample(offlineCatalog), [])
  const book = demo ? preview : current?.book,
    plan = demo ? simPlan : (book?.plan ?? state.plan)
  const data = useMemo(() => (book ? analyze(book, library.catalog) : undefined), [book?.draws, book?.complete,library])
  const main = useRef<HTMLElement>(null),
    request = useRef<AbortController | null>(null),
    cloudSerial = useRef(0),
    cloud = useRef<{ attempt: number; uid: string; fresh: boolean; sameLink?: string } | null>(null)
  const title = demo ? '演示档案' : current?.alias || (current ? mask(current.book.uid) : '本地档案')
  const [error, E] = useState('')
  const [upgrade, setUpdate] = useState({stage:'idle', label:''})
  const checking = ['working','checking'].includes(upgrade.stage)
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
    if (cloud.current?.sameLink) finishCloud()
    setOptionsOpen(false)
    R(undefined)
    M('')
    F(undefined)
    V(false)
    E('')
  }
  function go(i: number, k = '') {
    close()
    setHomeView('卡池概况')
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
  function merge(a: Archive, counts?: (number | null)[]) {
    const { ledger, added } = combine(state, a)
    if (!commit(ledger)) return false
    showDemo(false)
    const total = ledger.accounts.find((u) => u.book.uid === a.uid)!.book.draws.length
    setReport({
      text: `${mask(a.uid)} · 新增 ${num(added)} 抽 · 共 ${num(total)} 抽`,
      counts,
    })
    M('本次导入')
    return true
  }
  function sync(fresh = false) {
    if (busy || request.current || cloud.current) return
    close()
    const attempt = ++cloudSerial.current
    cloud.current = { attempt, uid: state.active, fresh }
    B(fresh ? '正在打开独立登录页' : '正在检查云鸣潮登录状态')
    if (state.syncMaterials!==false) void updateMaterials('auto')
    try {
      native.openCloud(state.active, fresh, attempt)
    } catch {
      stopSync()
      fail(new Notice('无法打开云鸣潮登录页，请重试或粘贴记录链接。'))
    }
  }
  function finishCloud(verifiedUid = '') {
    const login = cloud.current
    if (!login) return true
    cloud.current = null
    try {
      return native.finishCloud(login.attempt, verifiedUid)
    } catch {
      return false
    }
  }
  function stopSync() {
    request.current?.abort()
    request.current = null
    if (cloud.current?.sameLink) M('')
    finishCloud()
    B('')
  }
  function cancel() {
    native.cancel()
    stopSync()
  }
  async function readHistory(value: string, uid: string, attempt?: number) {
    if (request.current) return
    const controller = new AbortController()
    request.current = controller
    let verifiedUid = ''
    B('正在同步 · 0 / 13')
    try {
      const result = await fetchBook(
        value,
        uid,
        (n) => {
          if (!controller.signal.aborted) B('正在同步 · ' + n + ' / 13')
        },
        controller.signal,
        library.catalog,
      )
      if (controller.signal.aborted) return
      if (merge(result.book, result.counts)) verifiedUid = result.book.uid
    } catch (e) {
      if (!controller.signal.aborted) fail(e)
    } finally {
      if (request.current === controller) {
        // Only a committed cloud import can associate its login with a UID.
        if (attempt && !finishCloud(verifiedUid) && verifiedUid)
          setReport((report) => report && { ...report, loginWarning: true })
        B('')
        request.current = null
      }
    }
  }
  async function event(kind: string, value: string, attempt?: number) {
    const login = cloud.current
    if (attempt !== undefined && login?.attempt !== attempt) return
    try {
      if (kind.startsWith('update:')) {
        setUpdate({ stage: kind.slice(7), label: value })
      } else if (kind === 'history') {
        if (!login || !attempt || login.sameLink || request.current) return
        if (login.fresh && login.uid && parseLink(value).playerId === login.uid) {
          login.sameLink = value
          B('')
          M('已登录当前账号')
        } else {
          await readHistory(value, login.fresh ? '' : login.uid, attempt)
        }
      } else if (kind === 'file') {
        if (login || request.current) return
        const file = parseFile(value, library.catalog)
        close()
        F(file)
        M('导入确认')
      } else if (kind === 'cancel') {
        stopSync()
      } else if (kind === 'error') {
        stopSync()
        fail(new Notice(value))
      } else if (kind === 'ok') {
        if (!login && !request.current) B('')
        toast(value)
      }
    } catch (e) {
      stopSync()
      fail(e)
    }
  }
  window.mobileEvent = event
  window.tideBack = () => {
    if (optionsOpen) { setOptionsOpen(false); return }
    const dateToggle = main.current?.querySelector<HTMLButtonElement>('.gallery-date[aria-expanded="true"]')
    const cover = document.querySelector('.cover-picker')?.closest('dialog')
    if (cover) {
      cover.dispatchEvent(new Event('cancel', { cancelable: true }))
      return
    }
    if (busy) {
      if (!busy.includes('清除')) cancel()
    } else if (row || panel || error) close()
    else if (dateToggle) dateToggle.click()
    else if (page || homeView !== '卡池概况') go(0)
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
  const paste = () => M('粘贴记录链接')
  const pick = () => {
    close()
    native.pick()
  }
  const settings = () => {
    A(current?.alias ?? '')
    M('数据管理')
  }
  const toggle = () => changeTheme(() => commit({ ...state, day: !state.day }))
  const materialSwitch=<MaterialSwitch enabled={state.syncMaterials!==false} disabled={!!busy} onChange={enabled=>commit({...state,syncMaterials:enabled})}/>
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
        <div className={s.content} data-page={welcome ? 'welcome' : page} key={page + '-' + book?.uid}>
          {welcome ? (
            <div className={s.welcome}>
              <div className={s.cover}>
                <Cover page={page} mobile read={async () => native.cover(page)}
                  save={async (value) => native.setCover(page, value)} />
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
              <div className={s.welcomeActions}>
                {materialSwitch}
                <button className="primary" onClick={() => sync()}>
                  <CloudDownload size={21} />
                  云鸣潮同步
                </button>
                <div className={s.welcomeChoices}>
                  <button onClick={paste}>
                    <Link size={17} />
                    粘贴记录链接
                  </button>
                  <button onClick={pick}>
                    <FolderOpen size={17} />
                    导入 JSON 备份
                  </button>
                </div>
                <small>可粘贴网页报错全文，联网查询国服 13 个卡池。记录仅保存在本机。</small>
                <div className={s.welcomeChoices}>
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
                  <button className="text" onClick={() => go(3)}>
                    独立试算
                    <ChevronRight size={16} />
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <>
              <div className={s.heading}>
                <h1>{pages[page]}</h1>
                {demo && page !== 3 ? (
                  <small>演示数据 · 不写入存档</small>
                ) : page === 0 ? (
                  <div className={s.syncActions}>
                    <button className="text" onClick={paste} aria-label="粘贴记录链接">
                      <Link size={16} />
                      粘贴
                    </button>
                    <div className={s.syncPair} ref={syncArea}>
                      <button className="primary" onClick={() => sync()}>
                        <CloudDownload size={17} />
                        同步记录
                      </button>
                      <button className="primary" aria-label="同步选项" aria-expanded={optionsOpen}
                        aria-controls={optionsOpen ? 'sync-preferences' : undefined}
                        onClick={() => setOptionsOpen(v => !v)}>
                        <ChevronDown size={17} />
                      </button>
                      {optionsOpen && (
                        <div id="sync-preferences" className={s.syncOptions} role="group" aria-label="同步设置">
                          {materialSwitch}
                          <small>{state.syncMaterials===false?'仅同步记录，保留已有素材':'同步记录时检查并补齐已签名素材'}</small>
                        </div>
                      )}
                    </div>
                  </div>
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
              {page === 0 && data && book && (
                <Home
                  d={data}
                  open={R}
                  browse={(k) => go(1, k)}
                  account={demo ? '演示档案' : 'UID ' + mask(book.uid)}
                  view={homeView}
                  change={setHomeView}
                />
              )}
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
      {!panel&&!row&&<MaterialNotice/>}
      {data && row && <Detail d={data} r={data.rows[row.no-1]??row} close={close} />}
      {error ? (
        <Modal title="操作提示" close={close}>
          <p className={s.copy}>{error}</p>
          <button onClick={close}>知道了</button>
        </Modal>
      ) : (
        panel && (
          <Modal title={panel} close={close}>
            <div className={s.menu}>
              {panel === '粘贴记录链接' && materialSwitch}
              {panel === '粘贴记录链接' && (
                <RecordPaste
                  active={state.active}
                  submit={(link, uid) => {
                    close()
                    if (state.syncMaterials!==false) void updateMaterials('auto')
                    void readHistory(link, uid)
                  }}
                />
              )}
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
                  <div className={s.importSummary}>{report?.text}</div>
                  {report?.loginWarning && (
                    <small role="alert">记录已保存，登录状态未能保存。下次同步可能需要重新登录。</small>
                  )}
                  {report?.counts && <SyncCounts counts={report.counts} />}
                  <button className="primary" onClick={close}>
                    查看总览
                  </button>
                </>
              )}
              {panel === '已登录当前账号' && (
                <>
                  <p>登录的账号 {mask(state.active)} 与当前档案相同。继续会更新当前档案。如需换号，请取消后重新登录。</p>
                  <button onClick={close}>取消</button>
                  <button
                    onClick={() => {
                      const login = cloud.current
                      if (!login?.sameLink) return
                      const link = login.sameLink
                      login.sameLink = undefined
                      M('')
                      void readHistory(link, login.uid, login.attempt)
                    }}
                  >
                    同步当前账号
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
                        {a.alias || '本地档案'}{' '}
                        {native.hasLogin(a.book.uid) && <span className="badge good">已保存登录</span>}
                        <br />
                        <small>
                          {uidVisible ? a.book.uid : mask(a.book.uid)} · {num(a.book.draws.length)} 抽
                        </small>
                      </span>
                      {a === current && <Check color="var(--gold)" />}
                    </button>
                  ))}
                  {materialSwitch}
                  <button onClick={() => sync(true)}>
                    <CloudDownload size={18} />
                    同步其他账号
                  </button>
                  <button onClick={paste}>
                    <Link size={18} />
                    粘贴记录链接
                  </button>
                  <button onClick={pick}>
                    <FolderOpen size={18} />
                    导入 JSON 备份
                  </button>
                  <small>
                    各账号单独保存登录状态，过期后需重新登录。切换档案后点「同步记录」即可更新。点「同步其他账号」可登录新账号。
                  </small>
                </>
              )}
              {panel==='本次导入'&&<MaterialNotice inline/>}
              {panel === '素材管理' && <><MaterialPanel enabled={state.syncMaterials!==false}/>{materialSwitch}</>}
              {panel === '数据管理' && (
                <>
                  <MaterialEntry open={()=>M('素材管理')}/>
                  {demo ? (
                    <button onClick={() => showDemo(false)}>退出演示</button>
                  ) : (
                    <>
                      <button onClick={() => M('切换账号')}>
                        <Users size={17} />
                        切换账号
                      </button>
                      <button onClick={paste}>
                        <Link size={17} />
                        粘贴记录链接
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
                      <button onClick={() => M('清除所有官网登录状态')}>清除所有官网登录状态</button>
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
                  <button aria-label="版本更新" onClick={() => M('版本更新')}>
                    <RefreshCw size={17} />版本更新
                    <small>{checking ? upgrade.label : '检查更新'}</small>
                  </button>
                  <small className={s.about}>
                    <span>
                      <span>
                        <span className={s.appName}>潮迹 </span>v{appVersion}
                      </span>
                      <GithubLink />
                    </span>
                    非官方工具。原创代码采用 PolyForm Noncommercial 1.0.0
                    许可，游戏素材归各自权利人所有。
                  </small>
                </>
              )}
              {panel === '版本更新' && (
                <>
                  <small>当前版本　{appVersion}</small>
                  <p className={s.copy} role="status">
                    {upgrade.stage === 'available' ? '发现新版本　' : upgrade.stage === 'ready' ? '校验通过　' : ''}
                    {upgrade.label || '从 GitHub 上的 washls/TideLedger 检查新版，也可以选择已下载的 APK。'}
                  </p>
                  {upgrade.stage === 'available' ? (
                    <button className="primary" onClick={() => native.update('download')}>下载更新</button>
                  ) : upgrade.stage === 'ready' ? (
                    <button className="primary" onClick={() => native.update('install')}>覆盖安装</button>
                  ) : (
                    <button className="primary" disabled={checking} onClick={() => native.update('check')}>
                      <RefreshCw size={16} />检查更新
                    </button>
                  )}
                  <button disabled={checking} onClick={() => native.update('local')}>
                    <FolderOpen size={17} />选择本地 APK
                  </button>
                  <small>请直接覆盖安装，保留本机档案、封面和官网会话。官网会话过期后仍需登录。首次安装更新时按系统提示授权并确认，无需卸载。</small>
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
              {panel === '清除所有官网登录状态' && (
                <>
                  <p>
                    将退出潮迹内所有云鸣潮账号。下次同步时需要分别登录。本机抽卡记录、备注和规划都会保留。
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
