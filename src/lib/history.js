// Reconstruct a dense daily net-worth series by valuing the wallet's CURRENT
// holdings with historical asset prices (DefiLlama daily chart API, keyless +
// CORS-open). This is an approximation — it assumes today's composition was
// held across the window — but it produces a real, continuous price-driven
// curve over any range, instead of only having points at deposit dates.

const COINGECKO = {
  SOL: 'solana', WSOL: 'solana', MSOL: 'msol', JITOSOL: 'jito-staked-sol', JUPSOL: 'jupiter-staked-sol',
  BTC: 'bitcoin', BTCB: 'bitcoin', WBTC: 'bitcoin', CBBTC: 'coinbase-wrapped-btc',
  BNB: 'binancecoin', WBNB: 'binancecoin', SLISBNB: 'binancecoin', BNBX: 'binancecoin',
  ETH: 'ethereum', WETH: 'ethereum', STETH: 'staked-ether', WSTETH: 'wrapped-steth', WEETH: 'wrapped-eeth',
  EIGEN: 'eigenlayer', ATOM: 'cosmos', TRX: 'tron', WTRX: 'tron', DOT: 'polkadot', ADA: 'cardano',
  DOGE: 'dogecoin', LINK: 'chainlink', AVAX: 'avalanche-2', MATIC: 'matic-network', POL: 'matic-network',
}
const STABLES = new Set([
  'USDC', 'USDT', 'USDG', 'PYUSD', 'DAI', 'TUSD', 'USDD', 'USDE', 'USDF', 'GHO', 'FRAX',
  'LUSD', 'STUSDT', 'SUSDS', 'SUSDE', 'CRVUSD', 'USDS', 'USD1',
])

// Symbol → price track: a CoinGecko id, 'stable' ($1 flat) or 'flat' (held at
// current USD with no price history).
export function assetId(symbol) {
  const s = (symbol || '').toUpperCase().trim()
  if (COINGECKO[s]) return COINGECKO[s]
  if (STABLES.has(s)) return 'stable'
  return 'flat'
}

async function priceSeries(ids, span) {
  // DefiLlama's chart endpoint 400s on multi-coin requests, so fetch each
  // asset on its own, in parallel.
  const entries = await Promise.all(
    ids.map(async (id) => {
      try {
        const data = await (await fetch(`https://coins.llama.fi/chart/coingecko:${id}?period=1d&span=${span}`)).json()
        const v = data.coins?.[`coingecko:${id}`]
        return [id, (v?.prices || []).map((p) => ({ t: p.timestamp * 1000, price: p.price })).sort((a, b) => a.t - b.t)]
      } catch {
        return [id, []]
      }
    }),
  )
  return Object.fromEntries(entries)
}

// Fetch daily price series for a set of CoinGecko ids → { id: [{t, price}] }.
export async function fetchAssetPrices(ids, span = 365) {
  return priceSeries([...new Set(ids)], span)
}

// % change of a series over the last `days` (price now vs price `days` ago).
// `days` of Infinity uses the earliest available point (full range).
export function priceChangeOver(series, days) {
  if (!series || series.length < 2) return null
  const last = series[series.length - 1]
  const cutoff = last.t - days * 86400000
  let start = series[0]
  for (const p of series) {
    if (p.t <= cutoff) start = p
    else break
  }
  return start.price ? last.price / start.price - 1 : null
}

function priceAt(series, t) {
  let best = series[0]
  for (const p of series) {
    if (p.t <= t) best = p
    else break
  }
  return best.price
}

/**
 * Build a daily net-worth series from ALREADY-FETCHED price data (sync, so it
 * can be a pure computed — no network on tab switch or re-aggregate).
 * exposures: { <coingeckoId|'stable'|'flat'>: currentUsd }; priceMap: { id: [{t,price}] }.
 * Returns ascending [{ t, total }] daily, or [] when no priced assets exist.
 */
export function computeSeries(exposures, priceMap) {
  const ids = Object.keys(exposures).filter((k) => k !== 'stable' && k !== 'flat')
  const flat = (exposures.stable || 0) + (exposures.flat || 0)
  if (!ids.length && !flat) return []

  // Day grid = timestamps of the longest available series. An all-stable/flat
  // exposure has no priced assets, so borrow any fetched series (benchmarks
  // are always fetched) as the calendar and draw it held constant.
  let grid = []
  for (const id of ids.length ? ids : Object.keys(priceMap)) {
    const s = priceMap[id]
    if (s && s.length > grid.length) grid = s.map((p) => p.t)
  }
  if (!grid.length) return []

  const now = {}
  for (const id of ids) {
    const s = priceMap[id]
    now[id] = s && s.length ? s[s.length - 1].price : null
  }

  return grid.map((t) => {
    let total = flat
    for (const id of ids) {
      const s = priceMap[id]
      if (!s || !s.length || !now[id]) { total += exposures[id]; continue } // hold flat if unpriced
      total += exposures[id] * (priceAt(s, t) / now[id])
    }
    return { t, total }
  })
}
