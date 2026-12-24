import { session } from 'electron'
import { materialRequest, type Transport } from './materialDesktop'

async function createClient() {
  const client = session.fromPartition('tide-materials', { cache: false })
  // The login sessions and the ledger renderer never use this temporary partition.
  client.webRequest.onBeforeRequest((request, done) => {
    const allow = request.method === 'GET' && materialRequest(new URL(request.url))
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
