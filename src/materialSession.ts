import { session } from 'electron'
import { repository } from './materials'
import type { Transport } from './materialDesktop'

async function createClient() {
  const client = session.fromPartition('tide-materials', { cache: false })
  // The login sessions and the ledger renderer never use this temporary partition.
  client.webRequest.onBeforeRequest((request, done) => {
    const u = new URL(request.url)
    const allow =
      request.method === 'GET' &&
      u.protocol === 'https:' &&
      !u.username &&
      !u.password &&
      !u.port &&
      (u.href.startsWith(repository) ||
        u.hostname === 'release-assets.githubusercontent.com' ||
        u.hostname === 'objects.githubusercontent.com')
    done({ cancel: !allow })
  })
  const proxy = process.env.HTTPS_PROXY
  if (proxy) {
    try {
      const u = new URL(proxy)
      if (
        u.protocol === 'http:' &&
        ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname) &&
        !u.username &&
        !u.password
      )
        await client.setProxy({ proxyRules: u.origin })
    } catch {
      /* Use the OS settings if the application proxy is unavailable. */
    }
  }
  return client
}
let client: ReturnType<typeof createClient> | undefined
export const githubTransport: Transport = async (url, init) => {
  const s = await (client ??= createClient())
  return s.fetch(url, { ...init, redirect: 'follow', credentials: 'omit', cache: 'no-store' })
}
