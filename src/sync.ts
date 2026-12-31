import fs from 'node:fs'
import path from 'node:path'
import { Notice, check, pools, type Catalog } from './model'
import { extractRecordLink, parseLink, readableLink, request } from './io'

export const cloudHome = 'https://mc.kurogames.com/cloud/index.html#/'
// Electron embeds the localized product name in packaged builds. The login SDK
// fails before rendering when it encounters that non-ASCII product token.
export function cloudUserAgent(agent: string) {
  return agent.replaceAll('潮迹/', 'TideLedger/')
}
export function cloudPage(v: string) {
  try {
    const u = new URL(v)
    return (
      u.origin === 'https://mc.kurogames.com' &&
      u.pathname.startsWith('/cloud/') &&
      !u.username &&
      !u.password
    )
  } catch {
    return false
  }
}
export function historyPage(v: string) {
  try {
    const u = new URL(v)
    if (
      !['aki-gm-resources.aki-game.com', 'aki-gm-resources.aki-game2.com'].includes(u.hostname) ||
      !/^\/aki\/gacha\/(?:index\.html)?$/i.test(u.pathname)
    )
      return false
    parseLink(v)
    return true
  } catch {
    return false
  }
}
const locations = [
  'Wuthering Waves/Wuthering Waves Game',
  'Wuthering Waves',
  'Games/Wuthering Waves Game',
  'SteamLibrary/steamapps/common/Wuthering Waves',
  'WeGameApps/rail_apps/鸣潮',
  'Program Files (x86)/Steam/steamapps/common/Wuthering Waves',
]
export type Candidate = { link: string; source: string; old: boolean }
export function scanLogs(custom: string) {
  const roots = custom
    ? [custom]
    : ['E', 'D', 'C', 'F', 'G', 'H'].flatMap((d) => locations.map((p) => d + ':/' + p))
  const paths = new Map<
    string,
    { file: string; time: number; size: number; old: boolean; source: string }
  >()
  let unreadable = 0
  function add(file: string, source: string, old = false) {
    const key = path.resolve(file).toLowerCase()
    if (paths.has(key)) return
    try {
      const st = fs.lstatSync(file)
      if (st.isFile()) paths.set(key, { file, time: st.mtimeMs, size: st.size, old, source })
    } catch (e: any) {
      if (!['ENOENT', 'ENOTDIR'].includes(e.code)) unreadable++
    }
  }
  for (const root of roots) {
    const dirs = [
      root,
      path.join(root, 'Client/Saved/Logs'),
      path.join(root, 'Wuthering Waves Game/Client/Saved/Logs'),
      path.join(root, 'Saved/Logs'),
    ]
    for (const dir of dirs) {
      if (!fs.existsSync(dir)) continue
      add(path.join(dir, 'Client.log'), '客户端日志')
      add(path.join(dir, 'Client-prev.log'), '上一份日志', true)
      if (/(^|[\\/])Logs$/i.test(dir) || fs.existsSync(path.join(dir, 'Client.log'))) {
        try {
          for (const name of fs.readdirSync(dir))
            if (/^Client-backup[-_.0-9]+\.log$/i.test(name)) add(path.join(dir, name), '备份日志', true)
        } catch {
          unreadable++
        }
      }
      if (/[\\/]Saved[\\/]Logs$/i.test(dir)) {
        const web = path.resolve(
          dir,
          '../../Binaries/Win64/ThirdParty/KrPcSdk_Mainland/KRSDKRes/KRSDKWebView',
        )
        for (const name of ['debug.log', 'log/debug.log']) add(path.join(web, name), '游戏网页日志')
      }
    }
  }
  const candidates: Candidate[] = []
  const accounts = new Set<string>()
  const files = [...paths.values()].sort((a, b) => Number(a.old) - Number(b.old) || b.time - a.time)
  let checked = 0,
    empty = 0
  for (const f of files.slice(0, 24)) {
    if (!f.size) {
      empty++
      continue
    }
    try {
      const h = fs.openSync(f.file, 'r')
      try {
        const size = fs.fstatSync(h).size
        const buf = Buffer.alloc(Math.min(size, 32 * 1024 * 1024))
        const n = fs.readSync(h, buf, 0, buf.length, size - buf.length)
        const link = readableLink(buf.subarray(0, n))
        checked++
        if (!link) continue
        const uid = parseLink(link).playerId
        if (!accounts.has(uid)) {
          candidates.push({ link, old: f.old, source: f.source })
          accounts.add(uid)
        }
      } finally {
        fs.closeSync(h)
      }
    } catch {
      unreadable++
    }
  }
  const note = checked
    ? '已找到 Client.log 等本机日志，未检出可用的国服记录链接'
    : unreadable
      ? '无法读取游戏日志，请检查路径与权限'
      : empty
        ? '游戏日志为空'
        : '未找到游戏日志'
  return { checked, empty, unreadable, note, candidates }
}
export function localCandidate(custom: string, active = '') {
  const { candidates, note } = scanLogs(custom)
  if (!candidates.length) throw new Notice(note)
  const live = candidates.filter((x) => !x.old)
  if (!active && live.length === 1) return live[0]
  const matches = (live.length ? live : candidates).filter((x) => parseLink(x.link).playerId === active)
  if (matches.length === 1) return matches[0]
  if (!live.length && !active && candidates.length === 1) return candidates[0]
  throw new Notice(active ? '本机日志与所选账号不匹配' : '检测到多个账号，未自动合并')
}
export type Step = { phase: string; done: number; total: number }
export type SyncOptions = {
  mode: 'auto' | 'cloud' | 'newCloud' | 'link'
  raw?: string
  active?: string
  local: () => Candidate | Promise<Candidate>
  cloud: (reason: string, onVisible: () => void) => Promise<string>
  onCloudMismatch?: () => Promise<void>
  approve: (id: string, source: string) => Promise<boolean>
  progress?: (p: Step) => void
  catalog?: () => Promise<Catalog>
  fetcher?: typeof fetch
  signal?: AbortSignal
}
export async function synchronize(config: SyncOptions) {
  const total = pools.length - 1
  function state(phase: string, done = 0) {
    config.progress?.({ phase, done, total })
  }
  async function run(raw: string, source: string, confirm = false) {
    check(!config.signal?.aborted, '已取消同步')
    const uid = parseLink(raw).playerId
    if (confirm || (config.active && config.active !== uid))
      check(await config.approve(uid, source), '已取消切换账号')
    state(source)
    const all = await request(
      raw,
      config.fetcher,
      (n) => state(source, n),
      config.signal,
      await config.catalog?.(),
    )
    return { ...all, source }
  }
  if (config.mode === 'link') return run(extractRecordLink(config.raw || '').link, '唤取链接')
  let reason = ''
  if (config.mode === 'auto') {
    check(!config.signal?.aborted, '已取消同步')
    state('检查本机日志')
    let found: Candidate | undefined
    try {
      found = await config.local()
    } catch (e) {
      if (!(e instanceof Notice)) throw e
      reason = e.message
    }
    if (found) {
      try {
        return await run(found.link, found.source, found.old)
      } catch (e) {
        if (!(e instanceof Notice) || /取消|账号|混有|顺序冲突/.test(e.message)) throw e
        reason = e.message
      }
    }
  }
  check(!config.signal?.aborted, '已取消同步')
  state('检查云鸣潮登录状态')
  const raw = await config.cloud(reason, () => state('等待云鸣潮'))
  check(!config.signal?.aborted, '已取消同步')
  check(historyPage(raw), '云端未提供有效的国服唤取记录页')
  // A normal sync (including automatic fallback) belongs to the selected UID.
  // Only a separate login window may offer to switch or refresh its saved login.
  if (config.active && config.mode !== 'newCloud' && parseLink(raw).playerId !== config.active) {
    await config.onCloudMismatch?.()
    throw new Notice(
      '官网登录账号与当前档案不一致，未同步。请再次同步并登录所选账号，或到「切换账号 → 登录其他账号并同步」添加账号。',
    )
  }
  return run(raw, '云鸣潮', config.mode === 'newCloud' && !!config.active)
}
