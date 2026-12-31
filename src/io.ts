import { check, Notice, normalize, sorted, uidOK, pools } from './model'
import type { Archive, Catalog, Draw } from './model'
const api = 'https://gmserver-api.aki-game2.com/gacha/record/query'
export function parseLink(raw: string) {
  let u: URL
  try {
    u = new URL(raw.trim())
  } catch {
    throw new Notice('请粘贴完整的国服唤取记录 HTTPS 链接')
  }
  check(
    raw.length < 16000 &&
      u.protocol === 'https:' &&
      !u.username &&
      !u.password &&
      !u.port &&
      /^(?:[a-z0-9-]+\.)*(?:aki-game2?\.com|kurogame[s]?\.com)$/.test(u.hostname) &&
      /gacha|record/i.test(u.pathname + u.hash),
    '仅支持库洛国服唤取记录链接',
  )
  const q = u.searchParams
  if (u.hash.includes('?'))
    new URLSearchParams(u.hash.slice(u.hash.indexOf('?') + 1)).forEach((v, k) => q.set(k, v))
  const playerId = q.get('player_id') ?? '',
    recordId = q.get('record_id') ?? '',
    serverId = q.get('svr_id') ?? '',
    cardPoolId = q.get('resources_id') ?? ''
  check(
    uidOK(playerId) && playerId.startsWith('1') && recordId.length > 0 && serverId && cardPoolId,
    '缺少国服 UID 或唤取参数，请重新打开游戏记录页',
  )
  return { playerId, recordId, serverId, cardPoolId, languageCode: 'zh-Hans' }
}

// Only the explicit paste flow accepts surrounding text. Cloud navigation and
// automatic log discovery still validate each URL separately.
export function extractRecordLink(raw: string) {
  check(raw.length <= 65536, '粘贴内容过长，请只复制一条唤取记录链接或一段报错')
  const text = raw
    .replace(/\\([:/?&#=_-])/g, '$1')
    .replace(/&(?:amp|#38|#x26);/gi, '&')
    .replace(/[\u200b\ufeff]/g, '')
  // A WebView error may put the Chinese text right against the URL. Keep
  // percent escapes intact: decoding the whole URL would change field boundaries.
  const candidates = text.matchAll(
    /(?:^|[\s<"'(\[（【“‘：\u4e00-\u9fff])(https:\/\/[^\s<>"'\\()[\]，。；：、（）【】“”‘’\u4e00-\u9fff\x00-\x1f]+)/gi,
  )
  let found: { link: string; uid: string } | undefined
  let issue = '未找到完整的国服唤取记录链接，请复制包含 HTTPS 网址的整段报错'
  for (const [, candidate] of candidates) {
    const link = candidate.replace(/[.,;]+$/, '')
    let uid: string
    try {
      uid = parseLink(link).playerId
    } catch (e) {
      if (e instanceof Notice) issue = e.message
      continue
    }
    check(!found || found.link === link, '检测到多条唤取记录链接，请只粘贴一条')
    found = { link, uid }
  }
  check(found, issue)
  return found
}

// Accept only ordinary readable URLs emitted by the game. Never use a pasted host as a destination.
export function readableLink(bytes: Buffer) {
  if (bytes.length < 2) return ''
  const s =
    bytes[1] === 0 || bytes.readUInt16LE(0) === 0xfeff
      ? bytes.toString('utf16le')
      : bytes.toString('utf8')
  const found = s.match(/https:\/\/[a-zA-Z0-9.-]+\/[^\s"'<>\\\x00-\x1f]{1,15980}/g) ?? []
  for (const v of found.reverse()) {
    if (!v.includes('record_id=')) continue
    const url = v.replace(/&amp;/g, '&').replace(/[\]),;]+$/, '')
    try {
      parseLink(url)
      return url
    } catch {}
  }
  return ''
}
export async function request(
  raw: string,
  transport: typeof fetch = fetch,
  progress?: (n: number) => void,
  signal?: AbortSignal,
  catalog?: Catalog,
) {
  const args = parseLink(raw),
    draws: Draw[] = [],
    failed: string[] = []
  const counts: (number | null)[] = Array(pools.length - 1).fill(null)
  let ok = 0,
    network = 0,
    expired = 0
  for (let i = 1; i < pools.length; i++) {
    check(!signal?.aborted, '已取消同步')
    let payload: any
    try {
      const resp = await transport(api, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        redirect: 'error',
        // Older Android WebViews rely on the native transport's own deadline.
        signal:
          typeof AbortSignal.any === 'function' && typeof AbortSignal.timeout === 'function'
            ? signal
              ? AbortSignal.any([signal, AbortSignal.timeout(8500)])
              : AbortSignal.timeout(8500)
            : signal,
        body: JSON.stringify({ ...args, cardPoolType: String(i) }),
      })
      if (!resp.ok) throw Error()
      payload = await resp.json()
    } catch {
      check(!signal?.aborted, '已取消同步')
      if (++network >= 2 && !ok)
        throw new Notice('连接库洛记录服务失败，请检查网络后重试。原有记录未更改')
      failed.push(pools[i])
      continue
    } finally {
      progress?.(i)
    }
    if (payload?.code === -1 && ++expired >= 2 && !ok)
      throw new Notice('唤取链接已过期或无效，请在游戏内重新打开唤取记录')
    if (payload?.code !== 0 || !Array.isArray(payload.data)) {
      failed.push(pools[i])
      continue
    }
    check(!payload.playerId || String(payload.playerId) === args.playerId, '响应账号不一致，已取消导入')
    if (payload?.cardPoolType != null && /^\d+$/.test(String(payload.cardPoolType)))
      check(+payload.cardPoolType === i, '响应卡池不一致，已取消导入')
    const list = payload.data.map((d: any) => {
      check(!d?.playerId || String(d.playerId) === args.playerId, '返回了其他账号的记录')
      return normalize(d, i, catalog)
    }) as Draw[]
    counts[i - 1] = list.length
    for (let j = 1; j < list.length; j++)
      check(list[j].time <= list[j - 1].time, '记录时间顺序冲突，请重新获取')
    // API is newest first including the order inside a single ten-pull.
    for (const draw of list.reverse()) draws.push(draw)
    ok++
  }
  check(!signal?.aborted, '已取消同步')
  check(ok > 0, '未能读取卡池，请刷新唤取链接')
  check(draws.length > 0, '没有查询到唤取记录，本地存档保持不变')
  const book: Archive = {
    format: 'TideLedger',
    version: 1,
    uid: args.playerId,
    draws: sorted(draws),
    complete: [],
  }
  return { book, failed, counts }
}
