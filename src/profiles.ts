import { randomUUID } from 'node:crypto'
import { check, uidOK } from './model'

// SQLite stores only opaque partition names and their verified UID. Empty owners
// mark uncommitted or retired sessions, never candidates for silent sign-in.
export interface ProfileIndex {
  get(key: string): string
  put(key: string, value: string): void
}
const indexKey = 'cloudPartitionsV1'
export class CloudProfiles<T extends object> {
  private owners = new Map<string, string>()
  private handles = new Map<string, T>()
  constructor(
    private create: (key: string) => T,
    private clear: (profile: T) => Promise<void>,
    private store?: ProfileIndex,
    private flush?: (profile: T) => Promise<void>,
  ) {
    const saved = store?.get(indexKey)
    if (saved) {
      const entries = JSON.parse(saved)
      for (const [key, uid] of Object.entries(entries)) {
        if (
          /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(key) &&
          typeof uid === 'string' &&
          (uid === '' || uidOK(uid))
        )
          this.owners.set(key, uid)
      }
    }
  }
  private save(owners = this.owners) {
    this.store?.put(indexKey, JSON.stringify(Object.fromEntries(owners)))
    this.owners = owners
  }
  private profile(key: string) {
    const existing = this.handles.get(key)
    if (existing) return existing
    const profile = this.create(key)
    this.handles.set(key, profile)
    return profile
  }
  private async retire(key: string) {
    await this.clear(this.profile(key))
    this.handles.delete(key)
    this.owners.delete(key)
    this.save()
  }
  private keyFor(uid: string) {
    if (uid) return [...this.owners].find(([, id]) => id === uid)?.[0]
  }
  has(uid: string) {
    return !!this.keyFor(uid)
  }
  start(active: string, fresh = false) {
    const existing = fresh ? undefined : this.keyFor(active)
    const key = existing ?? randomUUID()
    if (!existing) {
      this.owners.set(key, '')
      this.save()
    }
    const profile = this.profile(key)
    return {
      profile,
      revokeMismatch: async () => {
        // Only retire the partition we actually opened. The UID returned by the
        // website may already have a different, perfectly valid partition.
        if (!existing || this.owners.get(key) !== active) return
        this.owners.set(key, '')
        this.save()
        await this.retire(key)
      },
      finish: async (verifiedUid?: string) => {
        if (!verifiedUid) {
          if (!existing) await this.retire(key)
          return
        }
        check(uidOK(verifiedUid), '无法关联云端账号')
        check(fresh || !active || verifiedUid === active, '登录账号与当前档案不一致，未更改登录状态')
        await this.flush?.(profile)
        const previous = this.keyFor(verifiedUid)
        // Keep the previous binding usable until the replacement is durable.
        const next = new Map(this.owners)
        if (previous && previous !== key) next.set(previous, '')
        next.set(key, verifiedUid)
        this.save(next)
        if (previous && previous !== key) await this.retire(previous)
      },
    }
  }
  async discardPending() {
    const pending = [...this.owners].filter(([, uid]) => !uid)
    const results = await Promise.allSettled(pending.map(([key]) => this.retire(key)))
    check(
      results.every((r) => r.status === 'fulfilled'),
      '部分云端登录状态未能清除，请稍后重试',
    )
  }
  async clearAll() {
    // Revoke reuse first, even if the system interrupts the subsequent cleanup.
    for (const key of this.owners.keys()) this.owners.set(key, '')
    this.save()
    await this.discardPending()
  }
}
