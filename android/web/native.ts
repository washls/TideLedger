import { request, parseLink } from '../../src/io'
import { Notice, check, type Catalog } from '../../src/model'
declare global {
  interface Window {
    Tide: {
      material(id:number,op:string,key:string,value:string):void
      load(): string
      save(text: string): boolean
      cover(page: number): string
      setCover(page: number, value: string): boolean
      update(action: 'check' | 'download' | 'install' | 'local'): void
      openCloud(uid: string, fresh: boolean, attempt: number): void
      finishCloud(attempt: number, verifiedUid: string): boolean
      hasLogin(uid: string): boolean
      cancel(): void
      resetLogin(): void
      pick(): void
      write(kind: string, value: string): void
      systemTheme(day: boolean): void
      exit(): void
      query(id: number, body: string): void
    }
    materialReply: (id:number,value:string|null)=>void
    mobileEvent: (kind: string, payload: string, attempt?: number) => void
    tideBack: () => void
    tideReply: (id: number, result: string) => void
  }
}
let serial = 0
const callbacks = new Map<number, (result: string) => void>()
window.tideReply = (id, s) => callbacks.get(id)?.(s)
const transport: typeof fetch = async (_url, init) => {
  const id = ++serial,
    signal = init?.signal
  return new Promise<Response>((resolve, reject) => {
    function clean() {
      callbacks.delete(id)
      signal?.removeEventListener('abort', stop)
      clearTimeout(timer)
    }
    function stop() {
      clean()
      reject(new Error('cancelled'))
    }
    const timer = setTimeout(stop, 9000)
    if (signal?.aborted) return stop()
    signal?.addEventListener('abort', stop, { once: true })
    callbacks.set(id, (s) => {
      clean()
      if (!s) reject(new Error('offline'))
      else resolve(new Response(s, { status: 200 }))
    })
    window.Tide.query(id, String(init!.body))
  })
}

export function fetchBook(
  link: string,
  uid: string,
  progress: (n: number) => void,
  signal: AbortSignal,
  catalog: Catalog,
) {
  const url = new URL(link)
  check(
    ['aki-gm-resources.aki-game.com', 'aki-gm-resources.aki-game2.com'].includes(url.hostname) &&
      /^\/aki\/gacha\/(?:index\.html)?$/i.test(url.pathname),
    '记录页面不受支持',
  )
  const args = parseLink(link)
  if (uid && uid !== args.playerId)
    throw new Notice('官网与当前账号不一致，未写入记录。请切换到对应的本地档案，或点「同步其他账号」单独登录。')
  return request(link, transport, progress, signal, catalog)
}
