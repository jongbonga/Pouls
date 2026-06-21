import { reactive } from 'vue'

// Currency selector + USD->X conversion. Rates are "units of currency per 1 USD"
// (so USD rate is always 1). All app values are computed in USD and converted
// for display via the format.js helpers, which read this reactive state.

export const CURRENCIES = [
  { code: 'USD', symbol: '$' },
  { code: 'EUR', symbol: '€' },
  { code: 'GBP', symbol: '£' },
  { code: 'JPY', symbol: '¥' },
  { code: 'CNY', symbol: '¥' },
  { code: 'CAD', symbol: 'C$' },
  { code: 'AUD', symbol: 'A$' },
  { code: 'CHF', symbol: 'Fr' },
  { code: 'ZAR', symbol: 'R' },
]

const STORAGE_KEY = 'tracker-currency'
// open.er-api.com — keyless, CORS-open, base USD. Returns { result, rates: {…} }
// with rates as units-per-USD for every currency.
const RATES_URL = 'https://open.er-api.com/v6/latest/USD'

// Cached rates (units per 1 USD). USD is implicitly 1.
const rateCache = { USD: 1 }

function readStoredCode() {
  try {
    const code = localStorage.getItem(STORAGE_KEY)
    if (code && CURRENCIES.some((c) => c.code === code)) return code
  } catch {
    // localStorage unavailable (SSR / privacy mode) — fall through to default
  }
  return 'USD'
}

const initialCode = readStoredCode()
const initialSymbol =
  CURRENCIES.find((c) => c.code === initialCode)?.symbol ?? '$'

// The single reactive source of truth consumed by format.js.
export const currency = reactive({
  code: initialCode,
  symbol: initialSymbol,
  rate: rateCache[initialCode] ?? 1,
})

function applyRate() {
  // On failure / not-yet-loaded, the cache only holds USD=1, so non-USD
  // currencies fall back to rate=1 (effectively showing USD amounts).
  currency.rate = rateCache[currency.code] ?? 1
}

export async function loadRates() {
  try {
    const res = await fetch(RATES_URL)
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const data = await res.json()
    const rates = data?.rates
    if (rates) {
      for (const [code, rate] of Object.entries(rates)) {
        if (typeof rate === 'number' && isFinite(rate)) rateCache[code] = rate
      }
      rateCache.USD = 1
    }
  } catch {
    // Keep whatever is cached; non-USD currencies stay at rate=1 (USD values).
  }
  applyRate()
  return rateCache
}

export function setCurrency(code) {
  const match = CURRENCIES.find((c) => c.code === code)
  if (!match) return
  currency.code = match.code
  currency.symbol = match.symbol
  try {
    localStorage.setItem(STORAGE_KEY, match.code)
  } catch {
    // ignore persistence failures
  }
  // Apply any cached rate immediately, then ensure rates are loaded.
  applyRate()
  if (rateCache[match.code] === undefined && match.code !== 'USD') {
    loadRates()
  }
}

// Kick off a rates fetch on module init so conversions are ready ASAP.
loadRates()
