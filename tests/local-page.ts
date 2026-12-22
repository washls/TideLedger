// Optional, local only. No rows, time, identifiers or links are printed or written.
import fs from 'node:fs'
import path from 'node:path'
import { readOne } from '../src/scanner'
import { pools, mergeDraws, type Catalog } from '../src/model'
import { appendPage, review, type TablePage } from '../src/visible'
async function run() {
  const catalog: Catalog = JSON.parse(fs.readFileSync('assets/catalog.json', 'utf8'))
  const exe = path.resolve(process.argv[2] || '_work/PageReader.exe')
  const pages: TablePage[] = []
  for (let i = 0; i < 2; i++) {
    const page = await readOne(exe, catalog)
    if (typeof page === 'number') {
      console.log('status=' + page)
      process.exitCode = 1
      return
    }
    appendPage(pages, page)
  }
  const t = review(pages)
  const sample = [...t.rows].reverse()
  const duplicate = mergeDraws(sample, sample).length - sample.length
  console.log(
    JSON.stringify({
      pool: pools[t.pool],
      matched: t.rows.length,
      additionalRowsOnRepeat: duplicate,
      acceptedPages: pages.length,
    }),
  )
}
run().catch(() => {
  console.error('validation failed')
  process.exitCode = 1
})
