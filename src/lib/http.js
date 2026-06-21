// Shared GET-JSON cache: collapses repeated network calls during a refresh.
//
// Two mechanisms, both keyed by URL:
//  - in-flight dedup: concurrent identical requests share one fetch, so a global
//    registry fetched once per wallet (e.g. the Beefy vault list across several
//    EVM wallets) hits the network a single time.
//  - short TTL: a repeat read within `ttl` ms is served from memory, so rapid
//    re-refreshes don't re-download address-independent data.
//
// Only use this for address-INDEPENDENT endpoints (registries, prices, fx
// rates). Per-wallet calls are unique per address and should stay on plain fetch.
const inflight = new Map() // url -> Promise<data>
const cache = new Map()    // url -> { t, data }

export async function cachedJson(url, { ttl = 30000 } = {}) {
  const hit = cache.get(url)
  if (hit && Date.now() - hit.t < ttl) return hit.data
  const pending = inflight.get(url)
  if (pending) return pending
  const p = (async () => {
    const res = await fetch(url)
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`)
    const data = await res.json()
    cache.set(url, { t: Date.now(), data })
    return data
  })()
  inflight.set(url, p)
  try {
    return await p
  } finally {
    inflight.delete(url) // failures aren't cached — next call retries
  }
}
