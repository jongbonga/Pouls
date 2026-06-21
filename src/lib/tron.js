// Tron wallet reader: native TRX + major TRC-20 holdings, valued in USD.
// Balances come from TronGrid (keyless, CORS-open); non-stable prices from the
// Binance public ticker. Stablecoins are valued at $1.

const TRONGRID = 'https://api.trongrid.io/v1/accounts'

// Curated set of major TRC-20 tokens (contract → metadata). Keeping this list
// tight keeps the Tron view simple and avoids pricing long-tail dust.
const TOKENS = {
  TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t: { symbol: 'USDT', decimals: 6, stable: true },
  TEkxiTehnzSmSe2XqrBj4w32RUN966rdz8: { symbol: 'USDC', decimals: 6, stable: true },
  TPYmHEhy5n8TCEfYGqW2rPxsghSfzghPDn: { symbol: 'USDD', decimals: 18, stable: true },
  TUpMhErZL2fhh4sVNULAbNKLokS4GjC1F4: { symbol: 'TUSD', decimals: 18, stable: true },
  TThzxNRLrW2Brp9DcTQU8i4Wd9udCWEdZ: { symbol: 'stUSDT', decimals: 18, stable: true },
  TCFLL5dx5ZJdKnWuesXxi1VPwjLVmWZZy9: { symbol: 'JST', decimals: 18, binance: 'JSTUSDT' },
  TSSMHYeV2uE9qYH95DqyoCuNCzEL1NvU3S: { symbol: 'SUN', decimals: 18, binance: 'SUNUSDT' },
  TNUC9Qb1rRpS5CbWLmNMxXBjyFoydXjWFR: { symbol: 'WTRX', decimals: 6, native: true },
}

async function getJson(url) {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`Tron API ${res.status}`)
  return res.json()
}

async function binancePrices(symbols) {
  if (!symbols.length) return {}
  try {
    const url = `https://api.binance.com/api/v3/ticker/price?symbols=${encodeURIComponent(JSON.stringify(symbols))}`
    const data = await getJson(url)
    return Object.fromEntries(data.map((t) => [t.symbol, Number(t.price)]))
  } catch {
    return {}
  }
}

export async function fetchTron(tronAddress) {
  const address = tronAddress.trim()
  const [acct, priceMap] = await Promise.all([
    getJson(`${TRONGRID}/${address}`),
    binancePrices(['TRXUSDT', ...new Set(Object.values(TOKENS).filter((t) => t.binance).map((t) => t.binance))]),
  ])

  const data = (acct.data || [])[0]
  if (!data) return { positions: [], total: 0 } // unactivated / empty account

  const trxPrice = priceMap.TRXUSDT || 0
  const priceFor = (meta) => (meta.stable ? 1 : meta.native ? trxPrice : priceMap[meta.binance] || 0)
  const sunToUsd = (sun) => (Number(sun || 0) / 1e6) * trxPrice

  const positions = []

  // Liquid (available) TRX
  const trx = Number(data.balance || 0) / 1e6
  if (trx * trxPrice >= 0.01) {
    positions.push({ symbol: 'TRX', label: 'TRX', kind: 'Available', amount: trx, price: trxPrice, usd: trx * trxPrice })
  }

  // Stake 2.0 — total TRX the account has frozen. This is the sum of:
  //  - frozenV2: TRX staked for the account's own resources (exclude the
  //    TRON_POWER entry, which mirrors voting power and would double-count);
  //  - delegated_frozenV2_balance_*: TRX the account staked but delegated the
  //    resources out to others. It's still the account's stake (this is what
  //    TronLink's "Staked" total includes).
  const acctRes = data.account_resource || {}
  const selfStaked = (data.frozenV2 || [])
    .filter((f) => f.type !== 'TRON_POWER')
    .reduce((s, f) => s + Number(f.amount || 0), 0)
  const delegatedStaked =
    Number(data.delegated_frozenV2_balance_for_bandwidth || 0) +
    Number(acctRes.delegated_frozenV2_balance_for_energy || 0)
  const stakedSun = selfStaked + delegatedStaked
  if (sunToUsd(stakedSun) >= 0.01) {
    positions.push({ symbol: 'TRX', label: 'Staked TRX', kind: 'Stake 2.0', amount: stakedSun / 1e6, price: trxPrice, usd: sunToUsd(stakedSun) })
  }

  // TRX currently unstaking (Stake 2.0 withdrawal window).
  const unstakingSun = (data.unfrozenV2 || []).reduce((s, u) => s + Number(u.unfreeze_amount || 0), 0)
  if (sunToUsd(unstakingSun) >= 0.01) {
    positions.push({ symbol: 'TRX', label: 'Unstaking TRX', kind: 'Unstaking', amount: unstakingSun / 1e6, price: trxPrice, usd: sunToUsd(unstakingSun) })
  }

  // TRC-20 holdings
  for (const entry of data.trc20 || []) {
    const [contract, raw] = Object.entries(entry)[0]
    const meta = TOKENS[contract]
    if (!meta) continue
    const amount = Number(raw) / 10 ** meta.decimals
    const price = priceFor(meta)
    const usd = amount * price
    if (usd < 0.01) continue
    positions.push({ symbol: meta.symbol, label: meta.symbol, kind: 'Token', amount, price, usd })
  }

  positions.sort((a, b) => b.usd - a.usd)
  const total = positions.reduce((s, p) => s + p.usd, 0)
  return { positions, total }
}
