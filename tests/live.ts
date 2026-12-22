// Opt-in only. Keep the real flow in memory and report nothing except status and counts.
import { app } from 'electron'
import { openCloud, createCloudProfiles } from '../src/cloud'
import { synchronize, localCandidate } from '../src/sync'
import { mergeDraws, Notice, pools } from '../src/model'
import { Ledger } from '../src/db'
import path from 'node:path'
import fs from 'node:fs'
const root = fs.mkdtempSync(path.join(process.cwd(), '_work', 'check-'))
app.setPath('userData', root)
app.setPath('sessionData', root)
app.setPath('crashDumps', root)
app.commandLine.appendSwitch('disable-background-networking')
app.on('window-all-closed', () => {})
const report = (s: unknown) => process.stdout.write(JSON.stringify(s) + '\n')
app
  .whenReady()
  .then(async () => {
    const ledger = new Ledger(root)
    const cloudProfiles = createCloudProfiles(ledger)
    const login = cloudProfiles.start('')
    try {
      const result = await synchronize({
        mode: 'auto',
        local: () => {
          const c = localCandidate('')
          if (c.old) throw new Notice('未匹配当前账号')
          return c
        },
        approve: async () => false,
        cloud: (reason) => openCloud(login.profile, reason, undefined, report),
        progress: report,
      })
      const draws = result.book.draws
      report({
        source: result.source,
        counts: result.counts.map((n, i) => [pools[i + 1], n]),
        total: draws.length,
        duplicateAdded: mergeDraws(draws, draws).length - draws.length,
      })
    } catch (e) {
      report({ error: e instanceof Notice ? e.message.replace(/\d{5,}/g, '***') : '未完成校验' })
    } finally {
      await login.finish().catch(() => {})
      ledger.close()
      app.quit()
    }
  })
  .catch(() => app.exit(1))
