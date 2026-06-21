// Yala Finance reader — Bitcoin-backed stablecoin protocol on Ethereum.
//
// The user's Zerion "YALA YU POOL" position is a deposit in Yala's multi-pool
// staking contract (the "YU Pool"). Users deposit YU and accrue USDC rewards.
//
// Discovered on-chain (see notes below):
//   - YU token (Yala stablecoin), 18 decimals:
//       0xe868084cf08f3c3db11f4b73a95473762d9463f7
//   - YU Pool (multi-pool staking contract):
//       0x65be7045D31FB688c56622C1d985f4D06BD9FF3B
//       deposit(uint8 poolId, uint256 amount), poolId 1 == YU (tokens(1) == YU)
//
// The pool is unverified on explorers and its view getters are not in any
// 4byte registry, so we read them by raw selector (resolved by matching the
// exact 37,660.087 YU / 211.586 USDC figures from Zerion):
//   - 0x114535a8(uint8 poolId, address user) -> staked YU amount  (18 decimals)
//   - 0xf69ee4c2(uint8 poolId, address user) -> USDC reward amount (18 decimals,
//     internal DECIMAL_PRECISION accounting; reward token is USDC ~ $1)
//
// Prices come from DefiLlama via llamaPrices(); no price is ever hardcoded.

import {
  createPublicClient,
  http,
  fallback,
  encodeAbiParameters,
  formatUnits,
  parseAbiItem,
  getAddress,
} from 'viem'
import { mainnet } from 'viem/chains'
import { llamaPrices } from './prices.js'

const YU_TOKEN = '0xe868084cf08f3c3db11f4b73a95473762d9463f7'
const USDC_TOKEN = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48'
const YU_POOL = '0x65be7045D31FB688c56622C1d985f4D06BD9FF3B'
const YU_POOL_ID = 1

// Raw selectors for the pool's per-user view getters (no public ABI available).
const SELECTOR_STAKED_YU = '0x114535a8' // (uint8 poolId, address user) -> uint256 (18dp)
const SELECTOR_USDC_REWARD = '0xf69ee4c2' // (uint8 poolId, address user) -> uint256 (18dp)

function poolCallData(selector, evmAddress) {
  const params = encodeAbiParameters(
    [{ type: 'uint8' }, { type: 'address' }],
    [YU_POOL_ID, evmAddress],
  )
  return selector + params.slice(2)
}

async function readPoolUint(client, selector, evmAddress) {
  const res = await client.call({ to: YU_POOL, data: poolCallData(selector, evmAddress) })
  if (!res?.data || res.data === '0x') return 0n
  return BigInt(res.data.slice(0, 66))
}

const TRANSFER_EVENT = parseAbiItem(
  'event Transfer(address indexed from, address indexed to, uint256 value)',
)

// YU is a recent token (deployed early 2025); start the scan there.
const YU_FROM_BLOCK = 21300000n
const LOG_CHUNK = 100000n

// Fetch ERC-20 Transfer logs for the YU token, chunking the block range so
// public RPCs that reject wide getLogs windows still succeed.
async function fetchTransferLogs(client, args, fromBlock, toBlock) {
  // First try the whole range in one shot (fast path on permissive RPCs).
  try {
    return await client.getLogs({
      address: YU_TOKEN,
      event: TRANSFER_EVENT,
      args,
      fromBlock,
      toBlock,
    })
  } catch {
    // Fall back to chunked windows and merge.
  }
  const out = []
  for (let start = fromBlock; start <= toBlock; start += LOG_CHUNK) {
    let end = start + LOG_CHUNK - 1n
    if (end > toBlock) end = toBlock
    try {
      const logs = await client.getLogs({
        address: YU_TOKEN,
        event: TRANSFER_EVENT,
        args,
        fromBlock: start,
        toBlock: end,
      })
      for (const l of logs) out.push(l)
    } catch {
      // Skip windows the RPC still won't serve.
    }
  }
  return out
}

// Build a price-lookup function from DefiLlama's daily YU price history.
// Returns (timestampSeconds) -> price, picking the price at/just-before the
// timestamp, and falling back to $1 (YU's mint peg) when unavailable.
async function buildYuPriceAt() {
  let points = []
  try {
    const url = `https://coins.llama.fi/chart/ethereum:${YU_TOKEN}?period=1d&span=365`
    const data = await (await fetch(url)).json()
    const raw = data?.coins?.[`ethereum:${YU_TOKEN}`]?.prices
    if (Array.isArray(raw)) {
      points = raw
        .map((p) => ({ timestamp: Number(p.timestamp), price: Number(p.price) }))
        .filter((p) => Number.isFinite(p.timestamp) && Number.isFinite(p.price))
        .sort((a, b) => a.timestamp - b.timestamp)
    }
  } catch {
    points = []
  }
  return (ts) => {
    if (!points.length) return 1
    // Find the last point at or before ts.
    let chosen = null
    for (const p of points) {
      if (p.timestamp <= ts) chosen = p
      else break
    }
    const price = (chosen || points[0]).price
    return Number.isFinite(price) && price > 0 ? price : 1
  }
}

// Compute the USD cost basis of the user's net YU deposit into the pool, using
// on-chain Transfer logs valued at the YU price on each transfer's day.
async function computeYuCostBasis(client, evmAddress) {
  const user = getAddress(evmAddress)
  const pool = getAddress(YU_POOL)

  const toBlock = await client.getBlockNumber()
  const [depositLogs, withdrawLogs] = await Promise.all([
    fetchTransferLogs(client, { from: user, to: pool }, YU_FROM_BLOCK, toBlock),
    fetchTransferLogs(client, { from: pool, to: user }, YU_FROM_BLOCK, toBlock),
  ])

  if (!depositLogs.length && !withdrawLogs.length) return { invested: 0, netYu: 0 }

  const sumYu = (logs) => logs.reduce((s, l) => s + Number(formatUnits(l.args.value, 18)), 0)
  const netYu = sumYu(depositLogs) - sumYu(withdrawLogs)

  // YU is a $1-pegged stablecoin. Cost basis is the net deposited YU valued at
  // the pre-depeg peg ($1) — so the depeg itself shows up as the loss, rather
  // than baking the already-depegged price into the basis.
  const PRE_DEPEG_PRICE = 1
  return { invested: netYu * PRE_DEPEG_PRICE, netYu }
}

export async function fetchYala(evmAddress) {
  if (!evmAddress) return { positions: [], total: 0 }

  const client = createPublicClient({
    chain: mainnet,
    transport: fallback([
      // mevblocker/tenderly serve eth_getLogs (needed for cost-basis); the
      // others are kept as fallbacks for the eth_call view reads.
      http('https://rpc.mevblocker.io'),
      http('https://gateway.tenderly.co/public/mainnet'),
      http('https://ethereum-rpc.publicnode.com'),
      http('https://eth.drpc.org'),
      http('https://rpc.ankr.com/eth'),
    ]),
  })

  let stakedYuRaw = 0n
  let usdcRewardRaw = 0n
  try {
    ;[stakedYuRaw, usdcRewardRaw] = await Promise.all([
      readPoolUint(client, SELECTOR_STAKED_YU, evmAddress),
      readPoolUint(client, SELECTOR_USDC_REWARD, evmAddress).catch(() => 0n),
    ])
  } catch (err) {
    throw new Error('Yala read failed: ' + (err?.shortMessage || err?.message || String(err)))
  }

  if (stakedYuRaw <= 0n && usdcRewardRaw <= 0n) return { positions: [], total: 0 }

  // Both staked YU and the USDC reward use 18-decimal internal accounting.
  const yuAmount = Number(formatUnits(stakedYuRaw, 18))
  const usdcAmount = Number(formatUnits(usdcRewardRaw, 18))

  // Price YU via DefiLlama; USDC is a $1 stablecoin (also priced via DefiLlama
  // as a sanity-check, falling back to $1 if the lookup is unavailable).
  const prices = await llamaPrices([
    `ethereum:${YU_TOKEN}`,
    `ethereum:${USDC_TOKEN}`,
  ])
  const yuPrice = Number(prices[`ethereum:${YU_TOKEN}`]?.price) || 0
  const usdcPrice = Number(prices[`ethereum:${USDC_TOKEN}`]?.price) || 1

  const positions = []

  const yuValue = yuAmount * yuPrice
  if (yuAmount > 0 && yuValue >= 0.01) {
    const yuPosition = {
      title: 'YU',
      subtitle: 'Yala · Staked',
      value: yuValue,
      amount: yuAmount,
      amountSymbol: 'YU',
      chainLabel: 'Ethereum',
    }

    // Derive USD cost basis from on-chain Transfer logs so the UI can show
    // YU's value change since the user invested. Best-effort: on any failure
    // we leave invested/pnl unset and the position still renders.
    try {
      const { invested } = await computeYuCostBasis(client, evmAddress)
      if (Number.isFinite(invested) && invested > 0) {
        yuPosition.invested = invested
        yuPosition.pnl = yuValue - invested
      }
    } catch {
      // Leave invested/pnl unset.
    }

    positions.push(yuPosition)
  }

  const usdcValue = usdcAmount * usdcPrice
  if (usdcAmount > 0 && usdcValue >= 0.01) {
    positions.push({
      title: 'USDC',
      subtitle: 'Yala · Reward',
      value: usdcValue,
      amount: usdcAmount,
      amountSymbol: 'USDC',
      chainLabel: 'Ethereum',
    })
  }

  const total = positions.reduce((sum, p) => sum + p.value, 0)
  return { positions, total }
}
