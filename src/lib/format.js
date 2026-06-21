import { currency } from './currency.js'

export const num = (v) => (typeof v === 'string' ? parseFloat(v) : v) || 0

// Currencies with no minor unit (Intl already knows these, but we use it to
// decide how usdParts splits the fraction).
function fractionDigitsFor(code) {
  try {
    const opts = new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: code,
    }).resolvedOptions()
    return opts.maximumFractionDigits ?? 2
  } catch {
    return 2
  }
}

export function usd(v, opts = {}) {
  const n = num(v) * currency.rate
  const abs = Math.abs(n)
  const code = currency.code
  const zeroDecimal = fractionDigitsFor(code) === 0
  // Keep the old "show extra precision for sub-unit amounts" behaviour, but let
  // Intl own the zero-decimal currencies (e.g. JPY).
  const minFrac = zeroDecimal ? 0 : 2
  const maxFrac = zeroDecimal
    ? 0
    : opts.maxFrac ?? (abs > 0 && abs < 1 ? 4 : 2)
  try {
    return n.toLocaleString('en-US', {
      style: 'currency',
      currency: code,
      minimumFractionDigits: minFrac,
      maximumFractionDigits: Math.max(minFrac, maxFrac),
    })
  } catch {
    // Unknown currency code — fall back to a symbol-prefixed plain number.
    return `${currency.symbol}${n.toLocaleString('en-US', {
      minimumFractionDigits: minFrac,
      maximumFractionDigits: Math.max(minFrac, maxFrac),
    })}`
  }
}

// Split a converted value into a "dollars" part (currency symbol + integer)
// and a "cents" part (the fractional digits), for the "$24,847.83" treatment
// where the cents render in a muted colour. For zero-decimal currencies like
// JPY, cents is ''.
export function usdParts(v) {
  const n = num(v) * currency.rate
  const code = currency.code
  const zeroDecimal = fractionDigitsFor(code) === 0
  try {
    const nf = new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: code,
      minimumFractionDigits: zeroDecimal ? 0 : 2,
      maximumFractionDigits: zeroDecimal ? 0 : 2,
    })
    const parts = nf.formatToParts(n)
    let dollars = ''
    let cents = ''
    let seenDecimal = false
    for (const p of parts) {
      if (p.type === 'decimal') {
        seenDecimal = true
        continue
      }
      if (p.type === 'fraction') {
        cents += p.value
        continue
      }
      // currency symbol, minus sign, integer digits, grouping separators
      if (!seenDecimal) dollars += p.value
    }
    return { dollars, cents }
  } catch {
    // Fallback mirroring the original implementation, using the active symbol.
    const whole = Math.trunc(Math.abs(n))
    const cents = Math.round((Math.abs(n) - whole) * 100)
    return {
      dollars: `${n < 0 ? '-' : ''}${currency.symbol}${whole.toLocaleString('en-US')}`,
      cents: zeroDecimal ? '' : String(cents).padStart(2, '0'),
    }
  }
}

// Compact, currency-aware format (e.g. "$110.1K", "€1.2M") for tight spaces
// like the doughnut centre, so large totals don't overflow.
export function usdCompact(v) {
  const n = num(v) * currency.rate
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: currency.code,
      notation: 'compact',
      maximumFractionDigits: 1,
    }).format(n)
  } catch {
    return `${currency.symbol}${n.toLocaleString('en-US', { notation: 'compact', maximumFractionDigits: 1 })}`
  }
}

// Chain logo (DefiLlama icon CDN) keyed by the display label we use on rows.
const CHAIN_SLUG = {
  Ethereum: 'ethereum', Solana: 'solana', 'BNB Chain': 'bsc', Tron: 'tron',
  Cardano: 'cardano', Cosmos: 'cosmos', Polkadot: 'polkadot', Base: 'base',
  Arbitrum: 'arbitrum', Optimism: 'optimism', Polygon: 'polygon', Avalanche: 'avalanche',
  Sonic: 'sonic', Linea: 'linea', Berachain: 'berachain', Gnosis: 'xdai',
  Fantom: 'fantom', Mantle: 'mantle', Scroll: 'scroll',
}
export function chainLogo(label) {
  const slug = CHAIN_SLUG[label]
  return slug ? `https://icons.llamao.fi/icons/chains/rsz_${slug}.jpg` : null
}

// Token icon by ticker (CoinCap CDN). Wrapped/derivative tickers map to their
// base asset; unknown tickers 404 and the caller falls back to the chain logo.
const ICON_ALIAS = {
  WBNB: 'bnb', BTCB: 'btc', WBTC: 'btc', WETH: 'eth', STETH: 'eth', WSTETH: 'eth',
  WTRX: 'trx', WSOL: 'sol', JITOSOL: 'sol', MSOL: 'sol', SLISBNB: 'bnb',
  WMATIC: 'matic', WAVAX: 'avax', WEETH: 'eth',
}
export function assetLogo(symbol) {
  const up = (symbol || '').toUpperCase().trim()
  if (!up) return null
  const slug = ICON_ALIAS[up] || up.toLowerCase()
  return `https://assets.coincap.io/assets/icons/${slug}@2x.png`
}

const STABLE_SYMBOLS = new Set([
  'USDC', 'USDT', 'USDG', 'PYUSD', 'DAI', 'TUSD', 'USDD', 'USDE', 'USDF', 'GHO',
  'FRAX', 'LUSD', 'STUSDT', 'SUSDS', 'SUSDE', 'CRVUSD', 'USDS', 'USD1', 'USD',
])
export const isStable = (symbol) => STABLE_SYMBOLS.has((symbol || '').toUpperCase().trim())

// Token amount with price-aware precision: high unit-price assets (e.g. BTC)
// show 3 decimals, everything else (SOL, stablecoins, …) shows 2.
export function tokenAmt(amount, price) {
  const decimals = (Number(price) || 0) > 9999 ? 3 : 2
  return num(amount).toLocaleString('en-US', { maximumFractionDigits: decimals })
}

export function token(v, decimals = 4) {
  const n = num(v)
  const abs = Math.abs(n)
  const d = abs >= 1000 ? 2 : abs >= 1 ? decimals : 6
  return n.toLocaleString('en-US', { maximumFractionDigits: d })
}

export function pct(v) {
  return `${(num(v) * 100).toFixed(2)}%`
}

export function shortAddr(a, n = 4) {
  if (!a || a.length <= n * 2 + 2) return a || ''
  return `${a.slice(0, n + 2)}…${a.slice(-n)}`
}

export const isEvmAddress = (a) => /^0x[a-fA-F0-9]{40}$/.test((a || '').trim())
export const isTronAddress = (a) => /^T[1-9A-HJ-NP-Za-km-z]{33}$/.test((a || '').trim())
export const isCardanoAddress = (a) => /^(addr1|stake1)[0-9a-z]{20,}$/.test((a || '').trim())
export const isCosmosAddress = (a) => /^cosmos1[0-9a-z]{38,}$/.test((a || '').trim())
export const isPolkadotAddress = (a) => /^1[1-9A-HJ-NP-Za-km-z]{45,47}$/.test((a || '').trim())
export const isSolAddress = (a) => /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test((a || '').trim())

// Detect which chain family an address belongs to. Order matters: prefix-tagged
// chains (EVM 0x, Tron T, Cardano addr1, Cosmos cosmos1) are unambiguous;
// Polkadot SS58 (starts '1', 47-48 chars) is checked before Solana (32-44 base58)
// because their alphabets overlap but their lengths don't.
export function detectAddressType(a) {
  const v = (a || '').trim()
  if (isEvmAddress(v)) return 'evm'
  if (isTronAddress(v)) return 'tron'
  if (isCardanoAddress(v)) return 'cardano'
  if (isCosmosAddress(v)) return 'cosmos'
  if (isPolkadotAddress(v)) return 'polkadot'
  if (isSolAddress(v)) return 'solana'
  return null
}
