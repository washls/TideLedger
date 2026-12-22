// Opt-in only. Run in a separate staged desktop runtime, never the user's ledger.
// The first run waits for the owner to sign in. The second run must stay hidden.
import { app } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { createCloudProfiles, openCloud } from '../src/cloud'
import { Ledger } from '../src/db'
import { synchronize } from '../src/sync'
const dir = path.dirname(process.execPath)
if (
  !path.basename(dir).startsWith('cloud-window-') ||
  !fs.existsSync(path.join(dir, 'fixture/Client.log'))
)
  throw Error('Missing fixture')
const root = path.join(dir, 'data')
app.setPath('userData', root)
app.setPath('sessionData', root)
app.setPath('crashDumps', path.join(root, 'dumps'))
app.commandLine.appendSwitch('disable-background-networking')
app.on('window-all-closed', () => {})
const again = process.argv.includes('--resume-session')
const facts = { again, visible: false, loginRequired: false, valid: false, pools: 0, cleaned: false }
const save = () =>
  fs.writeFileSync(path.join(dir, again ? 'second.json' : 'first.json'), JSON.stringify(facts))
app.on('browser-window-created', (_e, window) =>
  window.on('show', () => {
    facts.visible = true
    save()
  }),
)
app
  .whenReady()
  .then(async () => {
    const db = new Ledger(root)
    const profiles = createCloudProfiles(db)
    const active = db.get('lastLogin')
    const request = new AbortController()
    const timer = setTimeout(() => request.abort(), again ? 40000 : 165000)
    try {
      if (again && !active) throw Error()
      const login = profiles.start(active)
      const result = await synchronize({
        mode: 'cloud',
        active,
        signal: request.signal,
        local: () => {
          throw Error()
        },
        approve: async () => false,
        cloud: (reason) =>
          openCloud(login.profile, reason, request.signal, (event) => {
            if (event === '等待云鸣潮') {
              facts.loginRequired = true
              save()
              if (again) request.abort()
            }
          }),
      })
      if (active && result.book.uid !== active) throw Error()
      await login.finish(result.book.uid)
      db.put('lastLogin', result.book.uid)
      facts.valid = true
      facts.pools = result.counts.length - result.failed.length
    } catch {
      // Do not log user-specific error details.
    } finally {
      clearTimeout(timer)
      if (again || !facts.valid) {
        await profiles.clearAll()
        db.put('lastLogin', '')
        facts.cleaned = true
      }
      save()
      db.close()
      app.quit()
    }
  })
  .catch(() => {
    save()
    app.exit(1)
  })
