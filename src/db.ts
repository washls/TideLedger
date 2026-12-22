import { DatabaseSync } from 'node:sqlite'
import fs from 'node:fs'
import path from 'node:path'
import {
  type Archive,
  type State,
  type Draw,
  type Account,
  type LogEntry,
  key,
  check,
  mergeDraws,
  readArchive,
  planData,
  uidOK,
} from './model'
export class Ledger {
  db: DatabaseSync
  dir: string
  constructor(public home: string) {
    this.dir = path.join(home, 'backups')
    fs.mkdirSync(this.dir, { recursive: true })
    this.db = new DatabaseSync(path.join(home, 'ledger.sqlite'))
    this.db.exec(
      'PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=4000;',
    )
    this.db.exec(
      'CREATE TABLE IF NOT EXISTS users(uid TEXT PRIMARY KEY,updated TEXT NOT NULL,complete TEXT NOT NULL);' +
        'CREATE TABLE IF NOT EXISTS pulls(uid TEXT REFERENCES users,idx INTEGER,r TEXT NOT NULL,PRIMARY KEY(uid,idx));' +
        'CREATE TABLE IF NOT EXISTS imports(uid TEXT REFERENCES users,at TEXT,added INTEGER,source TEXT);' +
        'CREATE TABLE IF NOT EXISTS settings(k TEXT PRIMARY KEY,v TEXT NOT NULL); PRAGMA user_version=1',
    )
  }
  get(k: string): string {
    return String(this.db.prepare('SELECT v FROM settings WHERE k=?').get(k)?.v ?? '')
  }
  put(k: string, v: string) {
    this.db.prepare('INSERT OR REPLACE INTO settings VALUES (?,?)').run(k, v)
  }
  book(uid: string): Archive | undefined {
    const row = this.db.prepare('SELECT * FROM users WHERE uid=?').get(uid)
    if (!row) return
    const draws = this.db
      .prepare('SELECT r FROM pulls WHERE uid=? ORDER BY idx')
      .all(uid)
      .map((r) => JSON.parse(String(r.r)) as Draw)
    const p = this.get('plan' + uid)
    return {
      format: 'TideLedger',
      version: 1,
      uid,
      draws,
      complete: JSON.parse(String(row.complete)),
      plan: p ? JSON.parse(p) : undefined,
    }
  }
  state(): State {
    const accounts = this.db
      .prepare(
        "SELECT u.uid,u.updated,s.v AS alias,(SELECT count(*) FROM pulls p WHERE p.uid=u.uid) count FROM users u LEFT JOIN settings s ON s.k='alias:'||u.uid ORDER BY u.updated DESC,u.uid",
      )
      .all() as Account[]
    const active = this.get('active') || accounts[0]?.uid || ''
    const history = this.db
      .prepare('SELECT at,added,source FROM imports WHERE uid=? ORDER BY rowid DESC LIMIT 8')
      .all(active) as LogEntry[]
    const backups = fs
      .readdirSync(this.dir)
      .filter((n) => /^\d{6,14}-[\dT_Z-]+\.json$/.test(n))
      .sort()
      .reverse()
    return { accounts, active, book: this.book(active), history, backups, path: this.get('path') }
  }
  private requireAccount(uid: string) {
    check(
      typeof uid === 'string' &&
        uidOK(uid) &&
        this.db.prepare('SELECT uid FROM users WHERE uid=?').get(uid),
      '无此账号',
    )
  }
  setAlias(uid: string, value: string) {
    this.requireAccount(uid)
    check(
      typeof value === 'string' && value.length <= 16 && !/[\p{C}]/u.test(value),
      '备注最多 16 个字符，请勿使用控制字符',
    )
    this.put('alias:' + uid, value.trim())
  }
  setActive(uid: string) {
    this.requireAccount(uid)
    this.put('active', uid)
  }
  savePlan(uid: string, p: any) {
    check(uidOK(uid) || uid === 'guest', '账号无效')
    this.put('plan' + uid, JSON.stringify(planData(p)))
  }
  mark(uid: string, k: string, flag: boolean) {
    const b = this.book(uid)
    check(b && b.draws.some((d) => key(d) === k), '未找到卡池')
    const c = new Set(b.complete)
    if (flag) c.add(k)
    else c.delete(k)
    this.db.prepare('UPDATE users SET complete=? WHERE uid=?').run(JSON.stringify([...c]), uid)
  }
  snapshot(b: Archive) {
    const name = b.uid + '-' + new Date().toISOString().replace(/[:.]/g, '_') + '.json'
    const dest = path.join(this.dir, name)
    fs.writeFileSync(dest + '.tmp', JSON.stringify(b))
    fs.renameSync(dest + '.tmp', dest)
  }
  loadSnapshot(name: string) {
    check(this.state().backups.includes(name), '未找到备份')
    return readArchive(JSON.parse(fs.readFileSync(path.join(this.dir, name), 'utf8')))
  }
  import(b: Archive, source: string, restore = false) {
    check(uidOK(b.uid) && b.draws.length, '存档无效')
    const prev = this.book(b.uid),
      draws = restore ? b.draws : mergeDraws(prev?.draws ?? [], b.draws)
    const added = draws.length - (prev?.draws.length ?? 0)
    const complete = restore || !prev ? b.complete : [...new Set([...prev.complete, ...b.complete])]
    const stamp = new Date().toISOString()
    const plan = restore || !prev ? b.plan : prev.plan
    const next = { ...b, draws, complete, plan }
    if (prev && (added !== 0 || restore)) this.snapshot(prev)
    this.db.exec('BEGIN IMMEDIATE')
    try {
      this.db
        .prepare(
          'INSERT INTO users VALUES (?,?,?) ON CONFLICT(uid) DO UPDATE SET updated=excluded.updated,complete=excluded.complete',
        )
        .run(b.uid, stamp, JSON.stringify(complete))
      this.db.prepare('DELETE FROM pulls WHERE uid=?').run(b.uid)
      const insert = this.db.prepare('INSERT INTO pulls VALUES(?,?,?)')
      draws.forEach((d, i) => insert.run(b.uid, i, JSON.stringify(d)))
      this.db.prepare('INSERT INTO imports VALUES(?,?,?,?)').run(b.uid, stamp, added, source)
      this.put('active', b.uid)
      if (plan) this.savePlan(b.uid, plan)
      else if (restore) this.put('plan' + b.uid, '')
      if (!prev || added !== 0 || restore) this.snapshot(next)
      this.db.exec('COMMIT')
    } catch (e) {
      this.db.exec('ROLLBACK')
      throw e
    }
    return added
  }
  close() {
    this.db.close()
  }
}
