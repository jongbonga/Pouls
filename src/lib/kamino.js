import { num } from './format.js'

const BASE = 'https://api.kamino.finance'

// Common underlying mints → ticker, for labelling vault deposits.
const MINT_SYMBOL = {
  So11111111111111111111111111111111111111112: 'SOL',
  EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v: 'USDC',
  Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB: 'USDT',
  '2u1tszSeqZ3qBWF3uNGPFc8TzMk2tdiwknnRMWGWjGWH': 'USDG',
  '2b1kV6DkPAnxd5ixfnxCpjxmKwqjjaYmCZfHsFu24GXo': 'PYUSD',
}

async function getJson(url) {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`Kamino API ${res.status} for ${url}`)
  return res.json()
}

/**
 * Fetch and normalize a wallet's full Kamino portfolio.
 *
 * Kamino's lending/earn product is delivered through "kvaults". The
 * /portfolio endpoint only reliably indexes some of them, so vault positions
 * are sourced authoritatively from /kvaults/users/{w}/positions and priced via
 * each vault's metrics (sharePrice is already in USD). Obligation-based
 * positions (lend/borrow, multiply, leverage), concentrated liquidity and
 * staking come from /portfolio.
 */
export async function fetchKamino(solAddress) {
  const w = solAddress.trim()
  const [portfolio, vaultList, kPositions, transactions] = await Promise.all([
    getJson(`${BASE}/portfolio/${w}`).catch(() => ({})),
    getJson(`${BASE}/kvaults/vaults`).catch(() => []),
    getJson(`${BASE}/kvaults/users/${w}/positions`).catch(() => []),
    getJson(`${BASE}/kvaults/users/${w}/transactions`).catch(() => []),
  ])

  const vaultMap = new Map(vaultList.map((v) => [v.address, v]))
  const positions = []

  // --- Kamino lending / earn vaults (authoritative source) ---
  const held = (kPositions || []).filter((p) => num(p.totalShares) > 0)
  const [metrics, pnls] = await Promise.all([
    Promise.all(
      held.map((p) => getJson(`${BASE}/kvaults/vaults/${p.vaultAddress}/metrics`).catch(() => null)),
    ),
    Promise.all(
      held.map((p) =>
        getJson(`${BASE}/kvaults/users/${w}/vaults/${p.vaultAddress}/pnl`).catch(() => null),
      ),
    ),
  ])
  // Vaults whose pnl cost basis is broken/missing — collected here and resolved
  // via the (large) metrics/history endpoint as a fallback, in parallel.
  const broken = []
  held.forEach((p, i) => {
    const m = metrics[i]
    if (!m) return
    const meta = vaultMap.get(p.vaultAddress)
    const shares = num(p.totalShares)
    const usd = shares * num(m.sharePrice)
    if (usd < 0.01) return
    const symbol = MINT_SYMBOL[meta?.state?.tokenMint] || ''
    const amount = shares * num(m.tokensPerShare)
    const apy =
      num(m.apy) +
      num(m.apyReservesIncentives) +
      num(m.apyIncentives) +
      num(m.apyFarmRewards)
    const position = {
      kind: 'earn',
      label: 'Lend Vault',
      name: meta?.state?.name || 'Kamino Vault',
      netValue: usd,
      deposited: usd,
      borrowed: 0,
      apy,
      interestSymbol: symbol,
      deposits: [{ symbol: symbol || 'deposit', amount, value: usd }],
      borrows: [],
    }
    const pnl = pnls[i]
    const invested = pnl ? num(pnl.totalCostBasis?.usd) : 0
    const costToken = pnl ? num(pnl.totalCostBasis?.token) : 0
    // Kamino's cost-basis indexing is incomplete for some vaults (e.g. funds
    // arriving via transfer), returning an implausibly tiny basis. Only surface
    // invested/PNL/yield from pnl when the basis is sane (within 20%–500% of
    // current value).
    if (invested > 0 && invested >= usd * 0.2 && invested <= usd * 5) {
      const interestToken = amount - costToken
      const pricePerToken = amount ? usd / amount : 0
      position.invested = invested
      position.pnl = usd - invested
      position.interestToken = interestToken
      position.interestUsd = interestToken * pricePerToken
    } else {
      // Cost basis missing or implausible: fall back to the vault's
      // metrics/history (cumulativeInterestEarned in underlying token units).
      broken.push({ vaultAddress: p.vaultAddress, position, usd, amount, symbol })
    }
    positions.push(position)
  })

  // Resolve broken vaults' earned/interest from metrics/history in parallel.
  // This payload is large (~MBs), so it is only fetched for the broken vaults.
  await Promise.all(
    broken.map(async ({ vaultAddress, position, usd, amount, symbol }) => {
      try {
        const history = await getJson(
          `${BASE}/kvaults/users/${w}/vaults/${vaultAddress}/metrics/history`,
        )
        const last = Array.isArray(history) ? history[history.length - 1] : null
        const earned = Number(last?.cumulativeInterestEarned)
        if (Number.isFinite(earned) && earned > 0) {
          const pricePerToken = amount ? usd / amount : 0
          const interestUsd = earned * pricePerToken
          position.interestToken = earned
          position.interestSymbol = symbol
          position.interestUsd = interestUsd
          position.invested = usd - interestUsd
          position.pnl = interestUsd
        }
      } catch {
        // One vault's history failure must not break the others.
      }
    }),
  )

  // --- Obligation-based positions: lend/borrow, multiply, leverage ---
  for (const tag of ['lending', 'multiply', 'leverage']) {
    for (const pos of portfolio[tag] || []) {
      const deposits = (pos.deposits || []).map((d) => ({ symbol: d.symbol, amount: num(d.amount), value: num(d.value) }))
      const borrows = (pos.borrows || []).map((b) => ({ symbol: b.symbol, amount: num(b.amount), value: num(b.value) }))
      positions.push({
        kind: tag,
        label: { lending: 'Lend / Borrow', multiply: 'Multiply', leverage: 'Leverage' }[tag],
        name: deposits.map((d) => d.symbol).join(' / ') || pos.tag || tag,
        netValue: num(pos.netValue),
        deposited: num(pos.totalDepositValue),
        borrowed: num(pos.totalBorrowValue),
        ltv: num(pos.ltv),
        liquidationLtv: num(pos.liquidationLtv),
        leverage: num(pos.leverage),
        deposits,
        borrows,
      })
    }
  }

  // --- Concentrated liquidity (two-sided) ---
  for (const pos of portfolio.liquidity || []) {
    const a = pos.tokenA || {}
    const b = pos.tokenB || {}
    positions.push({
      kind: 'liquidity',
      label: 'Liquidity',
      name: `${a.symbol || '?'} / ${b.symbol || '?'}`,
      netValue: num(pos.netValue),
      deposited: num(pos.netValue),
      borrowed: 0,
      deposits: [a, b].filter((t) => t.symbol).map((t) => ({ symbol: t.symbol, amount: num(t.amount), value: num(t.value) })),
      borrows: [],
    })
  }

  // --- Staking (e.g. KMNO) ---
  for (const pos of portfolio.staking || []) {
    positions.push({
      kind: 'staking',
      label: 'Staking',
      name: pos.symbol || 'Staked',
      netValue: num(pos.value),
      deposited: num(pos.value),
      borrowed: 0,
      deposits: [{ symbol: pos.symbol, amount: num(pos.amount), value: num(pos.value) }],
      borrows: [],
    })
  }

  positions.sort((a, b) => b.netValue - a.netValue)
  const total = positions.reduce((s, p) => s + p.netValue, 0)

  // Deposit events (for the performance graph's investment markers).
  const events = (Array.isArray(transactions) ? transactions : [])
    .filter((t) => t.instruction === 'deposit' && Number(t.usdValue) > 0)
    .map((t) => {
      const symbol = MINT_SYMBOL[t.tokenMint] || ''
      return {
        t: Date.parse(t.createdOn),
        usd: Number(t.usdValue),
        amount: Number(t.tokenAmount),
        name: vaultMap.get(t.kvault)?.state?.name || 'Kamino Vault',
        assets: symbol ? [symbol] : [],
        token: symbol,
        chain: 'Solana',
        platform: 'Kamino',
        app: 'Kamino',
      }
    })
    .filter((e) => Number.isFinite(e.t))

  return { positions, total, timestamp: portfolio.timestamp, events }
}
