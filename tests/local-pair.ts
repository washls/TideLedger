// Explicit two-page smoke test. Only in-memory processing and aggregate output.
import fs from 'node:fs'
import path from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { readOne } from '../src/scanner'
import { pools, mergeDraws, type Catalog } from '../src/model'
import { appendPage, review, type TablePage } from '../src/visible'
async function run() {
  const catalog: Catalog = JSON.parse(fs.readFileSync('assets/catalog.json', 'utf8'))
  const file = path.resolve(process.argv[2] || '_work/PageReader.exe')
  const pages: TablePage[] = []
  const end = Date.now() + 100000
  let last = 0
  while (Date.now() < end) {
    const next = await readOne(file, catalog)
    if (typeof next === 'number') {
      last = next
      if (!pages.length && next !== 3) break
    } else {
      last = 0
      if (appendPage(pages, next)) {
        console.log('checked=' + pools[next.pool] + ' rows=' + next.rows.length)
        if (pages.length === 2 || next.page === next.total) break
      }
    }
    await wait(1900)
  }
  if (!pages.length) {
    console.log('status=' + last)
    return
  }
  const t = review(pages)
  const sample = t.rows.slice(0, t.rows.length - t.pending).reverse()
  console.log(
    JSON.stringify({
      pages: pages.length,
      matched: t.rows.length,
      additionalRowsOnRepeat: mergeDraws(sample, sample).length - sample.length,
      ready: sample.length,
      status: last,
    }),
  )
}
run().catch(() => {
  console.error('page validation failed')
  process.exitCode = 1
})
