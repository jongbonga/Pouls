import { createPublicClient, fallback, http, formatUnits } from 'viem'
import {
  mainnet, bsc, base, optimism, arbitrum, polygon, avalanche,
  sonic, linea, berachain, gnosis, fantom, mantle, scroll,
} from 'viem/chains'
import { cachedJson } from './http.js'

// Main EVM chains we scan for the wallet. Beefy's `chain` key maps to a numeric
// id (used to key the /tvl feed) and a viem chain. Each lists several
// CORS-enabled public RPCs; viem's fallback() transport fails over between them,
// and all expose Multicall3, which viem batches the reads through.
const pn = (s) => `https://${s}.publicnode.com`
const CHAINS = [
  { key: 'ethereum', id: '1', label: 'Ethereum', color: '#627eea', chain: mainnet, rpcs: [pn('ethereum-rpc'), 'https://eth.drpc.org', 'https://rpc.ankr.com/eth'] },
  { key: 'base', id: '8453', label: 'Base', color: '#0052ff', chain: base, rpcs: [pn('base-rpc'), 'https://base.drpc.org', 'https://mainnet.base.org'] },
  { key: 'arbitrum', id: '42161', label: 'Arbitrum', color: '#28a0f0', chain: arbitrum, rpcs: [pn('arbitrum-one-rpc'), 'https://arbitrum.drpc.org', 'https://arb1.arbitrum.io/rpc'] },
  { key: 'optimism', id: '10', label: 'Optimism', color: '#ff0420', chain: optimism, rpcs: [pn('optimism-rpc'), 'https://optimism.drpc.org', 'https://mainnet.optimism.io'] },
  { key: 'bsc', id: '56', label: 'BNB Chain', color: '#f0b90b', chain: bsc, rpcs: [pn('bsc-rpc'), 'https://bsc.drpc.org', 'https://rpc.ankr.com/bsc'] },
  { key: 'polygon', id: '137', label: 'Polygon', color: '#8247e5', chain: polygon, rpcs: [pn('polygon-bor-rpc'), 'https://polygon.drpc.org', 'https://polygon-rpc.com'] },
  { key: 'avax', id: '43114', label: 'Avalanche', color: '#e84142', chain: avalanche, rpcs: [pn('avalanche-c-chain-rpc'), 'https://avalanche.drpc.org', 'https://api.avax.network/ext/bc/C/rpc'] },
  { key: 'sonic', id: '146', label: 'Sonic', color: '#1969ff', chain: sonic, rpcs: [pn('sonic-rpc'), 'https://sonic.drpc.org'] },
  { key: 'linea', id: '59144', label: 'Linea', color: '#61dfff', chain: linea, rpcs: [pn('linea-rpc'), 'https://linea.drpc.org', 'https://rpc.linea.build'] },
  { key: 'berachain', id: '80094', label: 'Berachain', color: '#d4691e', chain: berachain, rpcs: [pn('berachain-rpc'), 'https://berachain.drpc.org', 'https://rpc.berachain.com'] },
  { key: 'gnosis', id: '100', label: 'Gnosis', color: '#3e6957', chain: gnosis, rpcs: [pn('gnosis-rpc'), 'https://gnosis.drpc.org', 'https://rpc.gnosischain.com'] },
  { key: 'fantom', id: '250', label: 'Fantom', color: '#1969ff', chain: fantom, rpcs: [pn('fantom-rpc'), 'https://fantom.drpc.org', 'https://rpc.ftm.tools'] },
  { key: 'mantle', id: '5000', label: 'Mantle', color: '#65b3ae', chain: mantle, rpcs: [pn('mantle-rpc'), 'https://mantle.drpc.org', 'https://rpc.mantle.xyz'] },
  { key: 'scroll', id: '534352', label: 'Scroll', color: '#ffd9a0', chain: scroll, rpcs: [pn('scroll-rpc'), 'https://scroll.drpc.org', 'https://rpc.scroll.io'] },
]

const ERC20_ABI = [
  { name: 'balanceOf', type: 'function', stateMutability: 'view', inputs: [{ name: 'a', type: 'address' }], outputs: [{ type: 'uint256' }] },
  { name: 'totalSupply', type: 'function', stateMutability: 'view', inputs: [], outputs: [{ type: 'uint256' }] },
]

async function getJson(url) {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`Beefy API ${res.status} for ${url}`)
  return res.json()
}

// Label matching Beefy's own UI: CLM (cowcentrated) liquidity shows as "CLM
// Pool", whether held directly or via a gov reward pool; a vault that
// auto-compounds a CLM shows as "CLM Vault"; everything else is a plain "Vault".
function kindLabel(v) {
  if (v.type === 'gov' || v.type === 'cowcentrated') return 'CLM Pool'
  if (v.type === 'standard' && /(^|-)cow(-|$)|clm/.test(v.id || '')) return 'CLM Vault'
  return 'Vault'
}

/**
 * Resolve a wallet's live Beefy positions on Ethereum + BNB Chain.
 *
 * Beefy spreads vaults across three registries: standard auto-compounders
 * (/vaults), Concentrated Liquidity Manager pools (/cow-vaults) and CLM reward
 * pools (/gov-vaults). We merge all three, then read each share token's
 * balanceOf + totalSupply on-chain via Multicall3 and value the position as
 *   usd = (userShares / totalShares) * vaultTVL
 * which is correct for every vault type (the TVL feed already accounts for the
 * underlying composition, so it works for CLM and standard vaults alike).
 */
export async function fetchBeefy(evmAddress) {
  const address = evmAddress.trim()
  // Registries (vaults/tvl/apy) are address-independent and large — cache them so
  // they're fetched once per refresh, not once per EVM wallet. The timelines are
  // per-address and stay on plain fetch.
  const reg = (url) => cachedJson(url, { ttl: 60000 })
  const [standard, cow, gov, tvl, apy, timeline, clmTimeline] = await Promise.all([
    reg('https://api.beefy.finance/vaults'),
    reg('https://api.beefy.finance/cow-vaults').catch(() => []),
    reg('https://api.beefy.finance/gov-vaults').catch(() => []),
    reg('https://api.beefy.finance/tvl'),
    reg('https://api.beefy.finance/apy'),
    getJson(`https://databarn.beefy.com/api/v1/beefy/timeline?address=${address}`).catch(() => []),
    getJson(`https://clm-api.beefy.finance/api/v1/investor/${address}/timeline`).catch(() => []),
  ])
  const registry = [...standard, ...cow, ...gov]
  const costBasis = buildCostBasis(timeline)
  const clmCostBasis = buildClmCostBasis(clmTimeline)
  const clmShareSteps = buildClmShareSteps(clmTimeline)

  const perChain = await Promise.all(
    Object.values(CHAINS).map((cfg) => fetchChainPositions(cfg, registry, address, tvl, apy, costBasis, clmCostBasis)),
  )

  const positions = perChain.flat().sort((a, b) => b.usd - a.usd)

  // Compute real CLM yield (compounded LP fees + rewards) from each matched
  // CLM vault's harvest feed, matching Beefy's dashboard "YIELD" column. Fetch
  // harvests in parallel across held CLM positions, caching by chain+address.
  const harvestCache = new Map()
  const fetchHarvests = (chainKey, clmAddr) => {
    const key = `${chainKey}/${clmAddr}`
    let p = harvestCache.get(key)
    if (!p) {
      p = getJson(`https://clm-api.beefy.finance/api/v1/vault/${chainKey}/${clmAddr}/harvests`).catch(() => [])
      harvestCache.set(key, p)
    }
    return p
  }
  await Promise.all(
    positions
      .filter((pos) => pos.clmAddress)
      .map(async (pos) => {
        const harvests = await fetchHarvests(pos.chainKey, pos.clmAddress)
        const y = computeClmYield(harvests, clmShareSteps.get(pos.clmAddress))
        if (y != null && y > 0) pos.yieldUsd = y
        // CLM pools rebalance continuously, so the investor timeline's tx-time
        // token balances are stale. Derive the CURRENT pool composition ratio
        // from the latest harvest (the pool's live token amounts) and apply it
        // to this position's own on-chain `usd`. This replaces the stale
        // timeline-derived `pair`; the timeline `pair` remains only as a
        // fallback when no harvest data is available.
        const composition = clmCompositionFromHarvests(harvests, pos.usd, pos.assets)
        if (composition) pos.pair = composition
      }),
  )
  for (const pos of positions) { delete pos.clmAddress; delete pos.chainKey }

  const total = positions.reduce((s, p) => s + p.usd, 0)

  // Deposit events (for the performance graph's investment-date markers),
  // enriched from the registry with assets, amount and chain/platform.
  const regByAddr = new Map(registry.filter((v) => v.earnContractAddress).map((v) => [v.earnContractAddress.toLowerCase(), v]))
  const events = (Array.isArray(timeline) ? timeline : [])
    .filter((e) => Number(e.usd_diff) > 0)
    .map((e) => {
      const addr = (e.product_key || '').split(':').pop().toLowerCase()
      const v = regByAddr.get(addr)
      const cfg = CHAINS.find((c) => c.key === e.chain)
      return {
        t: Date.parse(e.datetime),
        usd: Number(e.usd_diff),
        amount: Number(e.underlying_diff),
        name: v?.name || e.display_name || 'Beefy',
        assets: v?.assets || [],
        token: v?.token || '',
        chain: cfg?.label || e.chain,
        platform: v?.platformId || v?.tokenProviderId || '',
        app: 'Beefy',
      }
    })
    .filter((e) => Number.isFinite(e.t))

  const history = buildHistory(timeline)

  return { positions, total, events, history }
}

/**
 * Reconstruct total Beefy portfolio USD value over time from the databarn
 * timeline. Each entry's `usd_balance` is that product's value AFTER the
 * transaction; we replay entries in chronological order, tracking each
 * product's latest balance, and sum them at every step.
 * Returns an ascending array of { t, usd }, collapsing same-timestamp points.
 */
function buildHistory(timeline) {
  if (!Array.isArray(timeline) || !timeline.length) return []
  const entries = timeline
    .map((e) => ({ key: e.product_key, t: Date.parse(e.datetime), usd: Number(e.usd_balance) || 0 }))
    .filter((e) => Number.isFinite(e.t))
    .sort((a, b) => a.t - b.t)

  const latest = new Map()
  const points = []
  for (const e of entries) {
    latest.set(e.key, e.usd)
    let sum = 0
    for (const v of latest.values()) sum += v
    points.push({ t: e.t, usd: sum })
  }

  // Collapse points sharing a timestamp, keeping the last (final value at that t).
  const collapsed = []
  for (const p of points) {
    if (collapsed.length && collapsed[collapsed.length - 1].t === p.t) {
      collapsed[collapsed.length - 1] = p
    } else {
      collapsed.push(p)
    }
  }
  return collapsed
}

/**
 * Build a cost-basis map from Beefy's databarn timeline. Keyed by lowercased
 * vault address (the trailing hex of product_key, which is earnContractAddress).
 *   invested            = net USD cost basis (sum of usd_diff)
 *   investedUnderlying  = net underlying cost basis (sum of underlying_diff)
 *   currentUnderlying   = latest entry's underlying_balance (max datetime)
 */
function buildCostBasis(timeline) {
  const map = new Map()
  if (!Array.isArray(timeline)) return map
  for (const e of timeline) {
    const key = (e.product_key || '').split(':').pop().toLowerCase()
    if (!key) continue
    let acc = map.get(key)
    if (!acc) {
      acc = { invested: 0, investedUnderlying: 0, currentUnderlying: 0, lastTs: -Infinity }
      map.set(key, acc)
    }
    acc.invested += Number(e.usd_diff) || 0
    acc.investedUnderlying += Number(e.underlying_diff) || 0
    const ts = Date.parse(e.datetime)
    if (Number.isFinite(ts) && ts >= acc.lastTs) {
      acc.lastTs = ts
      acc.currentUnderlying = Number(e.underlying_balance) || 0
    }
  }
  return map
}

/**
 * Build a CLM cost-basis map from Beefy's separate CLM (cowcentrated) API
 * timeline (clm-api.beefy.finance). Keyed by lowercased product address — the
 * trailing hex of product_key — which is the cow vault / CLM manager address.
 * That address equals the gov reward pool's `tokenAddress` in the registry, so
 * held positions are usually the reward pool wrapping this CLM product.
 *   invested    = net USD cost basis (sum of usd_diff)
 *   lastUsd     = latest entry's usd_balance (by max datetime)
 *   shares      = latest entry's share_balance (by max datetime)
 *   underlying0 = latest entry's underlying0_balance (token0 amount, max datetime)
 *   underlying1 = latest entry's underlying1_balance (token1 amount, max datetime)
 */
function buildClmCostBasis(clmTimeline) {
  const map = new Map()
  if (!Array.isArray(clmTimeline)) return map
  for (const e of clmTimeline) {
    const key = (e.product_key || '').split(':').pop().toLowerCase()
    if (!key) continue
    let acc = map.get(key)
    if (!acc) {
      acc = { invested: 0, lastUsd: 0, shares: 0, underlying0: 0, underlying1: 0, lastTs: -Infinity }
      map.set(key, acc)
    }
    acc.invested += Number(e.usd_diff) || 0
    const ts = Date.parse(e.datetime)
    if (Number.isFinite(ts) && ts >= acc.lastTs) {
      acc.lastTs = ts
      acc.lastUsd = Number(e.usd_balance) || 0
      acc.shares = Number(e.share_balance) || 0
      acc.underlying0 = Number(e.underlying0_balance) || 0
      acc.underlying1 = Number(e.underlying1_balance) || 0
    }
  }
  return map
}

/**
 * Build a per-CLM-address map of the investor's share-balance step points from
 * the CLM timeline. Keyed by lowercased CLM/cow-vault address (product_key tail).
 * Each value is an ascending array of { t (UNIX seconds), shares } — the
 * investor's `share_balance` AFTER each tx. Used to look up how many shares the
 * investor held at a given harvest timestamp.
 */
function buildClmShareSteps(clmTimeline) {
  const map = new Map()
  if (!Array.isArray(clmTimeline)) return map
  for (const e of clmTimeline) {
    const key = (e.product_key || '').split(':').pop().toLowerCase()
    if (!key) continue
    const t = Date.parse(e.datetime)
    if (!Number.isFinite(t)) continue
    let arr = map.get(key)
    if (!arr) { arr = []; map.set(key, arr) }
    arr.push({ t: Math.floor(t / 1000), shares: Number(e.share_balance) || 0 })
  }
  for (const arr of map.values()) arr.sort((a, b) => a.t - b.t)
  return map
}

/**
 * Investor's share balance at a given UNIX-second timestamp = the last step
 * point at or before that time, else 0 (before their first deposit).
 */
function sharesAtTime(steps, t) {
  if (!steps || !steps.length) return 0
  let shares = 0
  for (const p of steps) {
    if (p.t <= t) shares = p.shares
    else break
  }
  return shares
}

/**
 * Compute the investor's earned yield (compounded LP fees + rewards) for one CLM
 * vault, matching Beefy's dashboard "YIELD" column. For every harvest the
 * investor held shares through, their cut of that harvest's compounded value is
 *   (investorShares_at_harvest / totalSupply_harvest)
 *     * (compoundedAmount0 * token0ToUsd + compoundedAmount1 * token1ToUsd)
 * summed across all harvests. Returns null when no harvests were available.
 */
function computeClmYield(harvests, steps) {
  if (!Array.isArray(harvests) || !harvests.length) return null
  let sum = 0
  for (const h of harvests) {
    const t = Number(h.timestamp)
    if (!Number.isFinite(t)) continue
    const shares = sharesAtTime(steps, t)
    if (shares <= 0) continue
    const totalSupply = Number(h.totalSupply)
    if (!Number.isFinite(totalSupply) || totalSupply <= 0) continue
    const fee =
      (Number(h.compoundedAmount0) || 0) * (Number(h.token0ToUsd) || 0) +
      (Number(h.compoundedAmount1) || 0) * (Number(h.token1ToUsd) || 0)
    sum += (shares / totalSupply) * fee
  }
  return sum
}

/**
 * Derive a CLM position's CURRENT token composition from its harvest feed.
 * CLM pools rebalance continuously, so the investor timeline's tx-time token
 * balances are stale. The latest harvest carries the pool's live token amounts
 * (`totalAmount0`/`totalAmount1`) and prices (`token0ToUsd`/`token1ToUsd`); we
 * take that pool ratio and apply it to the position's own on-chain `usd` to get
 * accurate per-token amounts and USD values. Returns an array of
 * { symbol, amount, value } (only entries with a symbol), or null when no
 * usable harvest data is available.
 */
function clmCompositionFromHarvests(harvests, usd, assets) {
  if (!Array.isArray(harvests) || !harvests.length) return null
  let latest = null
  for (const h of harvests) {
    const t = Number(h.timestamp)
    if (!Number.isFinite(t)) continue
    if (!latest || t > Number(latest.timestamp)) latest = h
  }
  if (!latest) return null
  const token0ToUsd = Number(latest.token0ToUsd)
  const token1ToUsd = Number(latest.token1ToUsd)
  const v0 = Number(latest.totalAmount0) * token0ToUsd
  const v1 = Number(latest.totalAmount1) * token1ToUsd
  const total = v0 + v1
  if (!(total > 0)) return null
  const value0 = usd * (v0 / total)
  const value1 = usd * (v1 / total)
  const amount0 = token0ToUsd > 0 ? value0 / token0ToUsd : 0
  const amount1 = token1ToUsd > 0 ? value1 / token1ToUsd : 0
  const pair = [
    { symbol: assets?.[0], amount: amount0, value: value0 },
    { symbol: assets?.[1], amount: amount1, value: value1 },
  ].filter((p) => p.symbol)
  return pair.length ? pair : null
}

async function fetchChainPositions(cfg, registry, address, tvl, apy, costBasis, clmCostBasis) {
  // One contract per share token; dedupe in case an id appears across registries.
  const seen = new Set()
  const list = registry.filter((v) => {
    if (v.chain !== cfg.key || v.status !== 'active' || !v.earnContractAddress) return false
    const k = v.earnContractAddress.toLowerCase()
    if (seen.has(k)) return false
    seen.add(k)
    return true
  })
  if (!list.length) return []

  const client = createPublicClient({
    chain: cfg.chain,
    transport: fallback(cfg.rpcs.map((url) => http(url)), { rank: false }),
  })

  // Pass 1: read everyone's balance.
  let balances
  try {
    balances = await client.multicall({
      allowFailure: true,
      contracts: list.map((v) => ({ address: v.earnContractAddress, abi: ERC20_ABI, functionName: 'balanceOf', args: [address] })),
    })
  } catch (err) {
    throw new Error(`${cfg.label} RPC read failed: ${err.shortMessage || err.message}`)
  }
  if (balances.every((b) => b?.status !== 'success')) {
    throw new Error(`${cfg.label}: all on-chain balance reads failed (RPC unavailable). Try again shortly.`)
  }

  // Pass 2: only the vaults actually held need a totalSupply to compute the share.
  const held = list
    .map((v, i) => ({ v, balance: balances[i] }))
    .filter((x) => x.balance?.status === 'success' && x.balance.result > 0n)
  if (!held.length) return []

  const supplies = await client.multicall({
    allowFailure: true,
    contracts: held.map((x) => ({ address: x.v.earnContractAddress, abi: ERC20_ABI, functionName: 'totalSupply' })),
  })

  const chainTvl = tvl[cfg.id] || {}
  const out = []
  held.forEach((x, i) => {
    const supply = supplies[i]
    if (supply?.status !== 'success' || !supply.result || supply.result === 0n) return

    const shares = x.balance.result
    const fraction = Number(shares) / Number(supply.result)
    const vaultTvl = Number(chainTvl[x.v.id] || 0)
    const usd = fraction * vaultTvl
    if (usd < 0.01) return

    const position = {
      id: x.v.id,
      name: (x.v.name || '').replace(/\s*reward pool$/i, '').trim() || x.v.name,
      chain: cfg.label,
      chainColor: cfg.color,
      kind: kindLabel(x.v),
      platform: x.v.platformId || x.v.tokenProviderId || '—',
      assets: x.v.assets || [],
      shares: Number(formatUnits(shares, x.v.tokenDecimals ?? 18)),
      token: x.v.earnedToken || x.v.token,
      usd,
      apy: Number(apy[x.v.id] || 0),
    }

    // CLM positions (cowcentrated pools and the gov reward pools that wrap them)
    // record their cost basis in the separate CLM API, not the databarn timeline.
    // The held position is usually the gov reward pool whose `tokenAddress` is the
    // cow vault / CLM product address, so match on either the vault's own address
    // or its staked token address. Prefer the CLM entry when present, since the
    // databarn map may not cover CLM at all.
    const clmKey =
      (clmCostBasis && clmCostBasis.has(x.v.earnContractAddress.toLowerCase()) && x.v.earnContractAddress.toLowerCase()) ||
      (x.v.tokenAddress && clmCostBasis && clmCostBasis.has(x.v.tokenAddress.toLowerCase()) && x.v.tokenAddress.toLowerCase()) ||
      null
    const clm = clmKey ? clmCostBasis.get(clmKey) : null
    // Match standard databarn cost basis by the vault's own address, or (for
    // gov/CLM reward pools) by the staked token's address, which is the
    // underlying cow vault's earnContractAddress where the databarn timeline
    // records the deposit.
    const cb = costBasis && (
      costBasis.get(x.v.earnContractAddress.toLowerCase()) ||
      (x.v.tokenAddress && costBasis.get(x.v.tokenAddress.toLowerCase()))
    )
    if (clm) {
      // Use the live on-chain `usd` as the current value, not the CLM lastUsd.
      position.invested = clm.invested
      position.pnl = usd - clm.invested
      // Tag for the post-pass that fetches this CLM vault's harvest feed and
      // computes the real earned yield (LP fees + compounded rewards).
      position.clmAddress = clmKey
      position.chainKey = cfg.key
      // Expose the per-token underlying amounts of the two-token CLM LP, paired
      // with the vault's asset symbols, so the UI can show e.g. "0.21 BTCB ·
      // 14.3 WBNB". Include only finite, positive amounts.
      const underlyings = [clm.underlying0, clm.underlying1]
      const pair = (position.assets || [])
        .slice(0, 2)
        .map((symbol, idx) => ({ symbol, amount: underlyings[idx], value: 0 }))
        .filter((p) => Number.isFinite(p.amount) && p.amount > 0)
      if (pair.length) position.pair = pair
    } else if (cb) {
      position.invested = cb.invested
      position.pnl = usd - cb.invested
      if (cb.currentUnderlying > 0) {
        const yieldUnderlying = cb.currentUnderlying - cb.investedUnderlying
        position.yieldUsd = yieldUnderlying * (usd / cb.currentUnderlying)
      }
    }

    out.push(position)
  })
  return out
}
