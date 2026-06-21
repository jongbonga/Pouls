// Shared price helpers used by the wallet/chain readers.
import { cachedJson } from './http.js'

// Binance public spot tickers — keyless, CORS-open. Returns { SYMBOL: price }.
export async function binancePrices(symbols) {
  const list = [...new Set(symbols)].sort().filter(Boolean)
  if (!list.length) return {}
  try {
    const url = `https://api.binance.com/api/v3/ticker/price?symbols=${encodeURIComponent(JSON.stringify(list))}`
    const data = await cachedJson(url)
    return Object.fromEntries(data.map((t) => [t.symbol, Number(t.price)]))
  } catch {
    return {}
  }
}

// Binance 24h change percentages — { SYMBOL: pct } where pct is a fraction (0.05 = +5%).
export async function binanceChange24h(symbols) {
  const list = [...new Set(symbols)].sort().filter(Boolean)
  if (!list.length) return {}
  try {
    const url = `https://api.binance.com/api/v3/ticker/24hr?symbols=${encodeURIComponent(JSON.stringify(list))}`
    const data = await cachedJson(url)
    return Object.fromEntries(data.map((t) => [t.symbol, Number(t.priceChangePercent) / 100]))
  } catch {
    return {}
  }
}

// DefiLlama coins API — price arbitrary tokens by "chain:address" key (keyless, CORS-open).
// Returns { 'chain:addr': { price, decimals, symbol } }.
export async function llamaPrices(keys) {
  const list = [...new Set(keys)].sort().filter(Boolean)
  if (!list.length) return {}
  try {
    const data = await cachedJson(`https://coins.llama.fi/prices/current/${list.join(',')}`)
    return data.coins || {}
  } catch {
    return {}
  }
}
