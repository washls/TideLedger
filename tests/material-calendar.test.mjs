import assert from 'node:assert/strict'
import test from 'node:test'
import { discoverCalendar } from '../tools/material-calendar.ts'

const official = 'https://www.taptap.cn/user/429475503'
const list = 'https://www.taptap.cn/app/234280/topic?'
const moment = 'https://www.taptap.cn/moment/'
const current = {
  version: '4.0',
  url: moment + '881850168310235697',
  opensAt: Date.UTC(2026, 11, 20, 2),
}
const prior = {
  version: '3.8',
  url: moment + '867871551700077817',
  opensAt: Date.UTC(2026, 10, 10, 2),
}
const title = (record) => '《鸣潮》' + record.version + '版本更新维护预告'
const opening = '✦预下载开启时间：2026年12月20日10:00（UTC+8）'
function notice(record) {
  const v = record.version
  return {
    '@type': 'DiscussionForumPosting',
    mainEntityOfPage: { '@id': record.url },
    url: record.url,
    author: { name: '鸣潮', url: official },
    headline: title(record) + ' - 鸣潮综合讨论 - TapTap 鸣潮论坛',
    datePublished: v === '3.8' ? '2026-11-07T16:00:00+08:00' : '2026-12-15T10:37:44+08:00',
    text: [
      '即将进行' + v + '版本「标题」的更新维护。',
      '✦更新维护时间：2026年12月22日04:00 ~ 2026年12月22日11:00（UTC+8）',
      '【预下载开放说明】',
      v === '3.8' ? opening.replace('12月20日', '11月10日') : opening,
      '※进行预下载的过程中，可以随时暂停预下载。',
      '※本次预下载资源量较大，此次资源更新为单次调整。',
      '【' + v + '版本内容简介】',
    ].join('\n'),
  }
}
function document(post) {
  return (
    '<script type="application/ld+json">{"@type":"BreadcrumbList"}</script>' +
    '<script type="application/ld+json" data-hid="moment-ld-json">' +
    JSON.stringify(post) +
    '</script>'
  )
}
function page(n, entries) {
  return (
    '<title>鸣潮 官方公告 ' +
    (n > 1 ? '｜第 ' + n + ' 页' : '') +
    ' - TapTap 鸣潮论坛</title>' +
    entries
      .map(
        (item) =>
          '<a class="tap-router moment-article__link" href="/moment/' +
          item.url.split('/').at(-1) +
          '?group_id=330015"><span itemprop="name">' +
          (item.title || title(item)) +
          '</span></a>',
      )
      .join('')
  )
}
const first = list + 'type=official'
const second = list + 'page=2&type=official'
function mock(overrides = {}) {
  const pages = {
    [first]: page(1, [current]),
    [second]: page(2, [prior]),
    [current.url]: document(notice(current)),
    [prior.url]: document(notice(prior)),
    ...overrides,
  }
  return async (url, options) => {
    assert.equal(options.redirect, 'manual')
    assert.equal(options.credentials, 'omit')
    assert.equal(new Headers(options.headers).has('Authorization'), false)
    assert.ok(options.signal)
    assert.ok(Object.hasOwn(pages, url), 'unexpected URL ' + url)
    const body = pages[url]
    return body instanceof Response
      ? body
      : new Response(body, { headers: { 'Content-Type': 'text/html;charset=utf-8' } })
  }
}

test('use the official Beijing pre-download boundary, not the post or maintenance date', async () => {
  assert.deepEqual(await discoverCalendar(mock(), current.opensAt - 1), { ...prior, next: current })
  assert.deepEqual(await discoverCalendar(mock(), current.opensAt), current)
  const unrelated = { ...prior, title: '新角色展示' }
  assert.deepEqual(
    await discoverCalendar(
      mock({
        [first]: page(1, [unrelated]) + '<p>' + title(current) + '</p>',
        [second]: page(2, [current]),
      }),
      current.opensAt + 1,
    ),
    current,
  )
})

test('an old receipt can point to an older post, never grant or override an opening', async () => {
  const blocked = new Response(null, { status: 503 })
  const result = await discoverCalendar(mock({ [second]: blocked }), current.opensAt - 1, prior.url)
  assert.deepEqual(result, { ...prior, next: current })
  const forged = document({ ...notice(prior), author: { name: '鸣潮', url: official + '1' } })
  await assert.rejects(
    discoverCalendar(mock({ [prior.url]: forged }), current.opensAt - 1, prior.url),
    /作者/,
  )
  for (const url of [
    'http://www.taptap.cn/moment/881850168310235697',
    current.url + '?page=1',
    current.url + '/..',
    'https://example.com/881850168310235697',
  ])
    await assert.rejects(discoverCalendar(mock(), current.opensAt, url), /历史国服公告地址/)
})

test('fail closed on forged post identity, conflicting version, timestamp or delay', async () => {
  const post = notice(current)
  for (const fields of [
    { author: { name: '鸣潮', url: official + '1' } },
    { url: prior.url },
    { mainEntityOfPage: { '@id': prior.url } },
    { headline: title(prior) },
    { text: post.text.replace('【4.0版本', '【4.1版本') },
    { text: post.text.replace('4.0版本「', '14.0版本「') },
    { text: post.text.replace(opening, opening.replace('UTC+8', 'UTC+9')) },
    { text: post.text.replace(opening, '') },
    { text: post.text.replace('20日10:00', '32日10:00') },
    { text: post.text + '\n' + opening },
    { text: post.text + '\n预下载开放时间：2026年12月21日10:00（UTC+8）' },
    { text: post.text + '\n预下载将延期，具体时间另行通知。' },
    { text: post.text + '\n预下载资源量较大，开启将延迟。' },
    { text: post.text + '\n版本更新维护时间调整，具体安排请关注后续公告。' },
    { datePublished: '2026-12-21T16:00:00+08:00' },
    { datePublished: '2026-11-31T16:00:00+08:00' },
  ])
    await assert.rejects(
      discoverCalendar(mock({ [current.url]: document({ ...post, ...fields }) }), current.opensAt),
      /国服/,
    )
})

test('reject changed schedules instead of trusting the first duplicate or a stale notice', async () => {
  const revised = { ...current, url: moment + '881850168310235698' }
  const edited = notice(revised)
  edited.text = edited.text.replace('20日10:00', '21日10:00')
  await assert.rejects(
    discoverCalendar(
      mock({
        [first]: page(1, [current, revised]),
        [revised.url]: document(edited),
      }),
      current.opensAt,
    ),
    /时间冲突/,
  )
  await assert.rejects(
    discoverCalendar(
      mock({
        [first]: page(1, [{ ...revised, title: '《鸣潮》4.0版本预下载时间调整公告' }, current]),
      }),
      current.opensAt,
    ),
    /变更/,
  )
})

test('HTML format failures, redirects, unexpected MIME and oversize cannot open a version', async () => {
  for (const response of [
    Response.redirect('https://example.org/'),
    new Response(document(notice(current)), { headers: { 'Content-Type': 'application/json' } }),
    '<html>unavailable</html>',
    document(notice(current)) + document(notice(current)),
    ' '.repeat(1536 * 1024 + 1) + document(notice(current)),
  ])
    await assert.rejects(
      discoverCalendar(mock({ [current.url]: response }), current.opensAt),
      /国服/,
    )
  await assert.rejects(
    discoverCalendar(mock({ [first]: '<html>error</html>' }), current.opensAt, prior.url),
    /国服公告列表/,
  )
})
