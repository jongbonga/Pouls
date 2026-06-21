import { createPublicClient, fallback, http, formatUnits } from 'viem'
import { mainnet } from 'viem/chains'
import { llamaPrices } from './prices.js'

// EigenLayer restaking reader (Ethereum mainnet). Reads an address's restaked
// positions via the DelegationManager's getDepositedShares — the current method
// post-2025 slashing upgrade (the old StrategyManager.getDeposits is deprecated
// and returns nothing). Each strategy's underlying token and the underlying
// amount its shares are worth are resolved on-chain, then priced via DefiLlama.

const DELEGATION_MANAGER = '0x39053D51B77DC0d36036Fc1fCc8Cb819df8Ef37A'

// Native-ETH "beacon chain" strategy — its underlying is ETH itself, and
// underlyingToken() may revert, so it is special-cased.
const BEACON_STRATEGY = '0xbeaC0eeEeeeeEEeEeEEEEeeEEeEeeeEeeEEBEaC0'

// Some strategy underlying tokens aren't priced directly by DefiLlama. Map them
// (by lowercased address) to a priceable token. bEIGEN is 1:1 with EIGEN.
const TOKEN_ALIAS = {
  '0x83e9115d334d248ce39a6f36144aeab5b3456e75': {
    priceKey: 'ethereum:0xec53bF9167f50cDEB3Ae105f56099aaaB9061F83',
    symbol: 'EIGEN',
  },
}

const DELEGATION_MANAGER_ABI = [
  {
    name: 'getDepositedShares',
    type: 'function',
    stateMutability: 'view',
    inputs: [{ name: 'staker', type: 'address' }],
    outputs: [
      { name: 'strategies', type: 'address[]' },
      { name: 'shares', type: 'uint256[]' },
    ],
  },
  {
    name: 'getQueuedWithdrawals',
    type: 'function',
    stateMutability: 'view',
    inputs: [{ name: 'staker', type: 'address' }],
    outputs: [
      {
        name: 'withdrawals',
        type: 'tuple[]',
        components: [
          { name: 'staker', type: 'address' },
          { name: 'delegatedTo', type: 'address' },
          { name: 'withdrawer', type: 'address' },
          { name: 'nonce', type: 'uint256' },
          { name: 'startBlock', type: 'uint32' },
          { name: 'strategies', type: 'address[]' },
          { name: 'scaledShares', type: 'uint256[]' },
        ],
      },
      { name: 'shares', type: 'uint256[][]' },
    ],
  },
]

const STRATEGY_ABI = [
  { name: 'underlyingToken', type: 'function', stateMutability: 'view', inputs: [], outputs: [{ type: 'address' }] },
  {
    name: 'sharesToUnderlyingView',
    type: 'function',
    stateMutability: 'view',
    inputs: [{ name: 'amountShares', type: 'uint256' }],
    outputs: [{ type: 'uint256' }],
  },
]

export async function fetchEigen(evmAddress) {
  const client = createPublicClient({
    chain: mainnet,
    transport: fallback([
      http('https://ethereum-rpc.publicnode.com'),
      http('https://eth.drpc.org'),
      http('https://rpc.ankr.com/eth'),
    ]),
  })

  // Collect every (strategy, shares) the staker holds: active restaked deposits
  // plus shares sitting in the withdrawal queue (which other trackers, e.g.
  // Zerion, still surface as EigenLayer holdings).
  const stakes = []
  try {
    const dep = await client.readContract({
      address: DELEGATION_MANAGER, abi: DELEGATION_MANAGER_ABI, functionName: 'getDepositedShares', args: [evmAddress],
    })
    ;(dep[0] || []).forEach((s, i) => stakes.push({ strategy: s, shares: dep[1][i], kind: 'Restaked' }))

    const qw = await client.readContract({
      address: DELEGATION_MANAGER, abi: DELEGATION_MANAGER_ABI, functionName: 'getQueuedWithdrawals', args: [evmAddress],
    }).catch(() => null)
    if (qw) {
      ;(qw[0] || []).forEach((w, i) => {
        w.strategies.forEach((s, j) => stakes.push({ strategy: s, shares: qw[1]?.[i]?.[j] ?? w.scaledShares[j], kind: 'Withdrawing' }))
      })
    }
  } catch (e) {
    throw new Error('EigenLayer read failed: ' + (e?.shortMessage || e?.message || String(e)))
  }

  if (!stakes.length) return { positions: [], total: 0 }

  let underlyingTokens = []
  let underlyingAmounts = []
  try {
    underlyingTokens = await client.multicall({
      allowFailure: true,
      contracts: stakes.map((x) => ({ address: x.strategy, abi: STRATEGY_ABI, functionName: 'underlyingToken' })),
    })
    underlyingAmounts = await client.multicall({
      allowFailure: true,
      contracts: stakes.map((x) => ({ address: x.strategy, abi: STRATEGY_ABI, functionName: 'sharesToUnderlyingView', args: [x.shares] })),
    })
  } catch (e) {
    throw new Error('EigenLayer read failed: ' + (e?.shortMessage || e?.message || String(e)))
  }

  // Resolve each stake to its token, symbol and price key.
  const isBeacon = (addr) => addr && addr.toLowerCase() === BEACON_STRATEGY.toLowerCase()
  const entries = stakes.map((x, i) => {
    const beacon = isBeacon(x.strategy)
    const token = beacon ? null : underlyingTokens[i]?.result
    const alias = token ? TOKEN_ALIAS[token.toLowerCase()] : null
    const priceKey = beacon ? 'coingecko:ethereum' : (alias?.priceKey || (token ? 'ethereum:' + token : null))
    return {
      beacon,
      kind: x.kind,
      token,
      priceKey,
      aliasSymbol: alias?.symbol,
      underlyingRaw: underlyingAmounts[i]?.result,
    }
  })

  const priceData = await llamaPrices(entries.map((e) => e.priceKey).filter(Boolean))

  const positions = []
  let total = 0
  for (const e of entries) {
    if (!e.priceKey || e.underlyingRaw == null) continue
    const info = priceData[e.priceKey] || {}
    const price = Number(info.price) || 0
    const decimals = e.beacon ? 18 : (Number.isFinite(info.decimals) ? info.decimals : 18)
    const symbol = e.beacon ? 'ETH' : (e.aliasSymbol || info.symbol || 'TOKEN')
    const amount = Number(formatUnits(e.underlyingRaw, decimals))
    const usd = amount * price
    if (usd < 0.01) continue
    positions.push({
      title: symbol,
      subtitle: e.kind, // 'Restaked' | 'Withdrawing'
      value: usd,
      amount,
      amountSymbol: symbol,
      chainLabel: 'Ethereum',
    })
    total += usd
  }

  return { positions, total }
}
