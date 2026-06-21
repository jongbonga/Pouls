// Cosmos Hub (ATOM) reader — LCD via cosmos.directory (keyless, CORS-open) + Binance for price.
import { binancePrices } from './prices.js'

const LCD = 'https://rest.cosmos.directory/cosmoshub'

export async function fetchCosmos(cosmosAddress) {
  let liquid = 0
  let staked = 0
  let rewards = 0

  try {
    const data = await (await fetch(`${LCD}/cosmos/bank/v1beta1/balances/${cosmosAddress}`)).json()
    const atom = (data.balances || []).find((b) => b.denom === 'uatom')
    if (atom) liquid = Number(atom.amount) / 1e6
  } catch {
    // ignore — leave liquid at 0
  }

  try {
    const data = await (await fetch(`${LCD}/cosmos/staking/v1beta1/delegations/${cosmosAddress}`)).json()
    const sum = (data.delegation_responses || []).reduce(
      (acc, d) => acc + Number(d.balance?.amount || 0),
      0,
    )
    staked = sum / 1e6
  } catch {
    // ignore — leave staked at 0
  }

  try {
    const data = await (
      await fetch(`${LCD}/cosmos/distribution/v1beta1/delegators/${cosmosAddress}/rewards`)
    ).json()
    const atom = (data.total || []).find((t) => t.denom === 'uatom')
    if (atom) rewards = Number(atom.amount) / 1e6
  } catch {
    // ignore — rewards optional, leave at 0
  }

  const prices = await binancePrices(['ATOMUSDT'])
  const price = prices.ATOMUSDT || 0

  const positions = []
  const candidates = [
    { title: 'ATOM', subtitle: 'Cosmos · Available', amount: liquid },
    { title: 'Staked ATOM', subtitle: 'Cosmos · Staked', amount: staked },
    { title: 'Staking Rewards', subtitle: 'Cosmos · Rewards', amount: rewards },
  ]
  for (const c of candidates) {
    const value = c.amount * price
    if (value >= 0.01) {
      positions.push({
        title: c.title,
        subtitle: c.subtitle,
        value,
        amount: c.amount,
        amountSymbol: 'ATOM',
        chainLabel: 'Cosmos',
      })
    }
  }

  const total = positions.reduce((sum, p) => sum + p.value, 0)
  return { positions, total }
}
