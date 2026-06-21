// Solana wallet reader: native SOL + plain SPL token holdings, valued in USD.
//
// This reads only PLAIN holdings that are NOT locked inside a DeFi protocol so
// they can be shown in the multi-chain "Wallet" section (Kamino positions are
// read separately by kamino.js). Balances come from Jupiter's keyless,
// CORS-open balances API — public Solana RPCs gate getTokenAccountsByOwner, so
// it can't be enumerated from the browser. Pricing/symbol/decimals come from
// DefiLlama's keyless coins API.
//
// Spam tokens and protocol receipt tokens (kVault shares, LP tokens, etc.) are
// filtered for free: DefiLlama has no price for them, so they never become
// positions — which also avoids double-counting DeFi value.

const SOL_MINT = 'So11111111111111111111111111111111111111112'
const JUP_BALANCES = ['https://lite-api.jup.ag/ultra/v1/balances/', 'https://api.jup.ag/ultra/v1/balances/']

// { mint: amount } of every held token (native SOL keyed by its wrapped mint).
async function getBalances(owner) {
  let lastErr
  for (const base of JUP_BALANCES) {
    try {
      const res = await fetch(base + owner)
      if (!res.ok) throw new Error(`Jupiter balances ${res.status}`)
      const json = await res.json()
      const out = new Map()
      for (const [key, info] of Object.entries(json || {})) {
        const amount = Number(info?.uiAmount ?? 0)
        if (!amount) continue
        out.set(key === 'SOL' ? SOL_MINT : key, amount)
      }
      return out
    } catch (err) {
      lastErr = err
    }
  }
  throw lastErr || new Error('Solana balances unavailable')
}

// Fetch DefiLlama prices/metadata for a set of mints, chunked + parallel.
async function fetchPrices(mints) {
  const CHUNK = 60
  const chunks = []
  for (let i = 0; i < mints.length; i += CHUNK) {
    chunks.push(mints.slice(i, i + CHUNK))
  }

  const results = await Promise.all(
    chunks.map(async (chunk) => {
      const ids = chunk.map((m) => `solana:${m}`).join(',')
      try {
        const res = await fetch(`https://coins.llama.fi/prices/current/${ids}`)
        if (!res.ok) return {}
        const json = await res.json()
        return json.coins || {}
      } catch {
        return {}
      }
    }),
  )

  return Object.assign({}, ...results)
}

export async function fetchSolanaWallet(address) {
  try {
    const owner = address.trim()
    const amountByMint = await getBalances(owner) // native SOL keyed by SOL_MINT
    const coins = await fetchPrices([...amountByMint.keys()])

    // Only tokens DefiLlama prices survive (filters spam + protocol receipt tokens).
    const positions = []
    for (const [mint, amount] of amountByMint) {
      const info = coins[`solana:${mint}`]
      if (!info?.price) continue
      const value = amount * info.price
      if (value < 1) continue
      const symbol = info.symbol || (mint === SOL_MINT ? 'SOL' : mint.slice(0, 4))
      positions.push({ title: symbol, subtitle: 'Token', value, amount, amountSymbol: symbol, chainLabel: 'Solana' })
    }

    positions.sort((a, b) => b.value - a.value)
    return { positions, total: positions.reduce((s, p) => s + p.value, 0) }
  } catch {
    return { positions: [], total: 0 }
  }
}
