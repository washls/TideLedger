// The Chinese publisher's maintenance notice is the clock. Repository timestamps and
// the time a notice was posted are not release dates.
import assert from 'node:assert/strict'

const origin = 'https://www.taptap.cn/'
const official = origin + 'user/429475503'
const forum = origin + 'app/234280/topic?'
const article = origin + 'moment/'
const maxHTML = 1536 * 1024
const maxPages = 20
const notice = /^《鸣潮》\s*([1-9]\d{0,2}\.(?:0|[1-9]\d{0,2}))\s*版本更新维护预告$/
const change = /延期|延后|延迟|推迟|暂缓|暂停|取消|调整|变更|更正|修正/

export type CalendarEntry = { version: string; opensAt: number; url: string }
export type Calendar = CalendarEntry & { next?: CalendarEntry }

async function readHTML(fetcher: typeof fetch, url: string, deadline: AbortSignal) {
  const response = await fetcher(url, {
    redirect: 'manual',
    credentials: 'omit',
    signal: AbortSignal.any([deadline, AbortSignal.timeout(12000)]),
    headers: { 'User-Agent': 'TideLedger-Material-Calendar', 'Cache-Control': 'no-cache' },
  })
  if (
    response.status !== 200 ||
    response.redirected ||
    (response.url && response.url !== url) ||
    !/^text\/html\b/i.test(response.headers.get('content-type') ?? '') ||
    Number(response.headers.get('content-length')) > maxHTML
  ) {
    await response.body?.cancel()
    throw Error('国服公告响应无效 · HTTP ' + response.status)
  }
  assert(response.body, '国服公告响应为空')
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > maxHTML) {
      await reader.cancel()
      throw Error('国服公告页面过大')
    }
    chunks.push(value)
  }
  return new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks))
}

// Use only the public list's own article titles, not excerpts, comments or JS state.
function listing(html: string, page: number) {
  const title = html.match(/<title>([^<]+)<\/title>/i)?.[1]
  const expected = '鸣潮官方公告' + (page === 1 ? '' : '｜第' + page + '页') + '-TapTap鸣潮论坛'
  assert(title?.replace(/\s/g, '') === expected, '无法确认国服公告列表页')
  const ids = new Map<string, string>()
  let count = 0
  for (const link of html.matchAll(
    /<a\s+[^>]*\bclass="[^"]*\bmoment-article__link\b[^"]*"[^>]*>/gi,
  )) {
    const id = /\shref="\/moment\/(\d{15,20})(?:\?group_id=330015)?"/.exec(link[0])?.[1]
    const end = html.indexOf('</a>', link.index)
    assert(id && end > link.index && ++count <= 50, '国服公告链接异常')
    const body = html.slice(link.index + link[0].length, end)
    const heading = /<span\b[^>]*\bitemprop="name"[^>]*>([^<]+)<\/span>/.exec(body)?.[1]?.trim()
    if (!heading) {
      assert(!/预下载|版本更新维护/.test(body), '无法确认国服公告标题')
      continue
    }
    if (/预下载|版本更新维护/.test(heading) && change.test(heading))
      throw Error('国服预下载或维护时间存在变更公告，等待核实')
    if (/版本更新维护预告/.test(heading)) {
      assert(notice.test(heading), '无法确认国服公告版本')
      ids.set(id, heading)
    }
  }
  assert(count, '国服公告列表为空')
  return ids
}

// Strict civil dates: Date.parse alone would accept e.g. February 30 and roll it forward.
function beijing(year: number, month: number, day: number, hour: number, minute: number) {
  const time = Date.UTC(year, month - 1, day, hour, minute)
  const d = new Date(time)
  assert(
    d.getUTCFullYear() === year &&
      d.getUTCMonth() + 1 === month &&
      d.getUTCDate() === day &&
      d.getUTCHours() === hour &&
      d.getUTCMinutes() === minute,
    '国服预下载日期无效',
  )
  return time - 8 * 3600000
}

function parseNotice(html: string, url: string, title?: string): CalendarEntry {
  const blocks = [
    ...html.matchAll(/<script\b[^>]*\btype="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi),
  ]
  const posts = blocks
    .map((m) => JSON.parse(m[1]))
    .filter((p) => p?.['@type'] === 'DiscussionForumPosting')
  const post = posts[0]
  assert(
    posts.length === 1 &&
      post.url === url &&
      post.mainEntityOfPage?.['@id'] === url &&
      post.author?.url === official &&
      post.author.name === '鸣潮' &&
      typeof post.headline === 'string' &&
      typeof post.text === 'string',
    '未能核实国服公告地址或作者',
  )
  const headline = post.headline.split(' - ')[0].trim()
  const version = notice.exec(headline)?.[1]
  assert(version && (!title || title === headline), '国服公告标题或版本不一致')
  const body = post.text as string
  const summary = [...body.matchAll(/【(\d+\.\d+)版本内容简介】/g)]
  const intro = body.match(/(\d+\.\d+)版本「/)
  assert(
    summary.length === 1 && summary[0][1] === version && intro?.[1] === version,
    '国服公告正文版本不一致',
  )
  const lines = body.split(/\r?\n/).map((s) => s.replace(/\s/g, ''))
  const times = lines.filter((s) => /预下载(?:开启|开放|开始)?时间/.test(s))
  const when =
    /^✦?预下载开启时间[:：](20\d{2})年(\d{1,2})月(\d{1,2})日(\d{1,2}):(\d{2})[（(]UTC\+8[）)]$/.exec(
      times[0],
    )
  assert(times.length === 1 && when, '国服预下载时间缺失、冲突或时区不明确')
  // Ignore only the normal instructions about pausing downloads and file sizes.
  // Any other delay on the same line must still stop a new release.
  const changed = lines.some((s) => {
    let text = s.replaceAll('随时暂停预下载', '')
    if (/预下载(?:资源量|所需预留空间)/.test(text)) text = text.replace('单次调整', '')
    return /预下载|更新维护时间/.test(text) && change.test(text)
  })
  assert(!changed, '国服预下载时间存在变更')
  const opensAt = beijing(+when[1], +when[2], +when[3], +when[4], +when[5])
  const published = Date.parse(post.datePublished)
  assert(
    typeof post.datePublished === 'string' &&
      published <= opensAt &&
      opensAt - published <= 31 * 86400000 &&
      post.datePublished ===
        new Date(published + 8 * 3600000).toISOString().slice(0, 19) + '+08:00',
    '国服公告发布时间与预下载时间不符',
  )
  return { version, opensAt, url }
}

function order({ version }: CalendarEntry) {
  const [major, minor] = version.split('.').map(Number)
  return major * 1000 + minor
}

export async function discoverCalendar(
  fetcher: typeof fetch = fetch,
  now = Date.now(),
  previousURL?: string,
): Promise<Calendar> {
  const deadline = AbortSignal.timeout(80000)
  const previousID = previousURL?.slice(article.length)
  if (previousURL !== undefined)
    assert(
      previousID && /^\d{10,22}$/.test(previousID) && previousURL === article + previousID,
      '历史国服公告地址无效',
    )
  const seen = new Map<string, CalendarEntry>()
  const byVersion = new Map<string, CalendarEntry>()
  async function load(id: string, title?: string) {
    const known = seen.get(id)
    if (known) {
      assert(!title || notice.exec(title)?.[1] === known.version, '国服公告版本冲突')
      return known
    }
    assert(seen.size < 6, '国服公告数量异常')
    const url = article + id
    const record = parseNotice(await readHTML(fetcher, url, deadline), url, title)
    const prior = byVersion.get(record.version)
    assert(!prior || prior.opensAt === record.opensAt, '同一版本的国服预下载时间冲突')
    byVersion.set(record.version, record)
    seen.set(id, record)
    return record
  }

  // The official feed is newest first. Finish the entire matching page so duplicate
  // notices cannot win by ordering. A previous URL is only a lookup hint: reverify
  // its author and date if the first notice found is for a future release.
  for (let page = 1; page <= maxPages; page++) {
    const url = forum + (page === 1 ? '' : 'page=' + page + '&') + 'type=official'
    const ids = listing(await readHTML(fetcher, url, deadline), page)
    let opened = false
    for (const [id, title] of ids) {
      const info = await load(id, title)
      if (info.opensAt <= now) opened = true
    }
    if (opened || (previousID && ids.size)) break
  }
  if (previousID && ![...byVersion.values()].some((r) => r.opensAt <= now)) await load(previousID)
  const entries = [...byVersion.values()].sort((a, b) => order(a) - order(b))
  for (let i = 1; i < entries.length; i++)
    assert(entries[i].opensAt > entries[i - 1].opensAt, '国服预下载版本与时间顺序冲突')
  const current = entries.findLast((entry) => entry.opensAt <= now)
  assert(current, '未找到已开放预下载的国服正式版本')
  const next = entries.find((entry) => entry.opensAt > now)
  return next ? { ...current, next } : current
}
