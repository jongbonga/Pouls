// Cardano wallet reader — pool.pm (keyless, CORS-open) + Binance for price.
//
// A Cardano wallet spreads funds across many payment addresses under one stake
// account. pool.pm resolves the stake account from ANY address we hand it (base
// `addr1`, enterprise, or a `stake1` reward address) and returns the whole
// wallet's balance: `lovelaces` (UTxO across all addresses) + `reward`
// (withdrawable staking rewards).
//
// NOTE: Koios (api.koios.rest) was used previously but, despite a permissive
// CORS preflight, it omits `access-control-allow-origin` on the actual data
// response — so browsers block reading it and the wallet silently vanished.
import { binancePrices } from './prices.js'

async function poolpm(addr) {
  const res = await fetch(`https://pool.pm/wallet/${encodeURIComponent(addr)}`)
  if (!res.ok) throw new Error(`pool.pm ${res.status}`)
  return res.json()
}

export async function fetchCardano(cardanoAddress) {
  try {
    const addr = cardanoAddress.trim()
    const wallet = await poolpm(addr)
    const ada = (Number(wallet.lovelaces || 0) + Number(wallet.reward || 0)) / 1e6

    const prices = await binancePrices(['ADAUSDT'])
    const value = ada * (prices.ADAUSDT || 0)

    const positions = []
    if (value >= 0.01) {
      positions.push({ title: 'ADA', subtitle: 'Cardano · Wallet', value, amount: ada, amountSymbol: 'ADA', chainLabel: 'Cardano' })
    }
    return { positions, total: positions.reduce((s, p) => s + p.value, 0) }
  } catch {
    return { positions: [], total: 0 }
  }
}
