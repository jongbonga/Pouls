import { createPublicClient, fallback, http, formatUnits } from 'viem'
import { mainnet, bsc, base, optimism, arbitrum, polygon } from 'viem/chains'
import { cachedJson } from './http.js'

// Main EVM chains we scan for a wallet's PLAIN token holdings. These are the
// liquid, non-DeFi balances (native coin + curated major ERC-20s) shown as a
// "Wallet" section. Protocol receipt tokens (Beefy/EigenLayer/Yala) are handled
// elsewhere and deliberately excluded from the curated lists below.
//
// Each chain lists several CORS-enabled public RPCs; viem's fallback() transport
// fails over between them, and all expose Multicall3, which we batch reads
// through. `llamaChain` keys DefiLlama's coins price API.
const pn = (s) => `https://${s}.publicnode.com`
const CHAINS = [
  {
    key: 'ethereum', label: 'Ethereum', color: '#627eea', chain: mainnet, llamaChain: 'ethereum',
    rpcs: [pn('ethereum-rpc'), 'https://eth.drpc.org', 'https://rpc.ankr.com/eth'],
    nativeSymbol: 'ETH', nativeLlamaId: 'coingecko:ethereum',
    tokens: [
      { sym: 'USDC', addr: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48' },
      { sym: 'USDT', addr: '0xdAC17F958D2ee523a2206206994597C13D831ec7' },
      { sym: 'DAI', addr: '0x6B175474E89094C44Da98b954EedeAC495271d0F' },
      { sym: 'WETH', addr: '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2' },
      { sym: 'WBTC', addr: '0x2260FAC5E5542a773Aa44fBCfeDf7C193bc2C599' },
      { sym: 'LINK', addr: '0x514910771AF9Ca656af840dff83E8264EcF986CA' },
      { sym: 'UNI', addr: '0x1f9840a85d5aF5bf1D1762F925BDADdC4201F984' },
      { sym: 'stETH', addr: '0xae7ab96520DE3A18E5e111B5EaAb095312D7fE84' },
      { sym: 'wstETH', addr: '0x7f39C581F595B53c5cb19bD0b3f8dA6c935E2Ca0' },
      { sym: 'AAVE', addr: '0x7Fc66500c84A76Ad7e9c93437bFc5Ac33E2DDaE9' },
      { sym: 'MKR', addr: '0x9f8F72aA9304c8B593d555F12eF6589cC3A579A2' },
      { sym: 'PEPE', addr: '0x6982508145454Ce325dDbE47a25d4ec3d2311933' },
      { sym: 'SHIB', addr: '0x95aD61b0a150d79219dCF64E1E6Cc01f0B64C4cE' },
      { sym: 'MATIC', addr: '0x7D1AfA7B718fb893dB30A3aBc0Cfc608AaCfeBB0' },
      { sym: 'LDO', addr: '0x5A98FcBEA516Cf06857215779Fd812CA3beF1B32' },
      { sym: 'CRV', addr: '0xD533a949740bb3306d119CC777fa900bA034cd52' },
    ],
  },
  {
    key: 'bsc', label: 'BNB Chain', color: '#f0b90b', chain: bsc, llamaChain: 'bsc',
    rpcs: [pn('bsc-rpc'), 'https://bsc.drpc.org', 'https://rpc.ankr.com/bsc'],
    nativeSymbol: 'BNB', nativeLlamaId: 'coingecko:binancecoin',
    tokens: [
      { sym: 'WBNB', addr: '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c' },
      { sym: 'USDT', addr: '0x55d398326f99059fF775485246999027B3197955' },
      { sym: 'USDC', addr: '0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d' },
      { sym: 'BUSD', addr: '0xe9e7CEA3DedcA5984780Bafc599bD69ADd087D56' },
      { sym: 'DAI', addr: '0x1AF3F329e8BE154074D8769D1FFa4eE058B1DBc3' },
      { sym: 'CAKE', addr: '0x0E09FaBB73Bd3Ade0a17ECC321fD13a19e81cE82' },
      { sym: 'BTCB', addr: '0x7130d2A12B9BCbFAe4f2634d864A1Ee1Ce3Ead9c' },
      { sym: 'ETH', addr: '0x2170Ed0880ac9A755fd29B2688956BD959F933F8' },
      { sym: 'XRP', addr: '0x1D2F0da169ceB9fC7B3144628dB156f3F6c60dBE' },
      { sym: 'ADA', addr: '0x3EE2200Efb3400fAbB9AacF31297cBdD1d435D47' },
      { sym: 'DOT', addr: '0x7083609fCE4d1d8Dc0C979AAb8c869Ea2C873402' },
      { sym: 'LINK', addr: '0xF8A0BF9cF54Bb92F17374d9e9A321E6a111a51bD' },
      { sym: 'LTC', addr: '0x4338665CBB7B2485A8855A139b75D5e34AB0DB94' },
    ],
  },
  {
    key: 'base', label: 'Base', color: '#0052ff', chain: base, llamaChain: 'base',
    rpcs: [pn('base-rpc'), 'https://base.drpc.org', 'https://mainnet.base.org'],
    nativeSymbol: 'ETH', nativeLlamaId: 'coingecko:ethereum',
    tokens: [
      { sym: 'WETH', addr: '0x4200000000000000000000000000000000000006' },
      { sym: 'USDC', addr: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913' },
      { sym: 'USDbC', addr: '0xd9aAEc86B65D86f6A7B5B1b0c42FFA531710b6CA' },
      { sym: 'DAI', addr: '0x50c5725949A6F0c72E6C4a641F24049A917DB0Cb' },
      { sym: 'cbBTC', addr: '0xcbB7C0000aB88B473b1f5aFd9ef808440eed33Bf' },
      { sym: 'cbETH', addr: '0x2Ae3F1Ec7F1F5012CFEab0185bfc7aa3cf0DEc22' },
      { sym: 'wstETH', addr: '0xc1CBa3fCea344f92D9239c08C0568f6F2F0ee452' },
      { sym: 'AERO', addr: '0x940181a94A35A4569E4529A3CDfB74e38FD98631' },
      { sym: 'DEGEN', addr: '0x4ed4E862860beD51a9570b96d89aF5E1B0Efefed' },
    ],
  },
  {
    key: 'arbitrum', label: 'Arbitrum', color: '#28a0f0', chain: arbitrum, llamaChain: 'arbitrum',
    rpcs: [pn('arbitrum-one-rpc'), 'https://arbitrum.drpc.org', 'https://arb1.arbitrum.io/rpc'],
    nativeSymbol: 'ETH', nativeLlamaId: 'coingecko:ethereum',
    tokens: [
      { sym: 'WETH', addr: '0x82aF49447D8a07e3bd95BD0d56f35241523fBab1' },
      { sym: 'USDC', addr: '0xaf88d065e77c8cC2239327C5EDb3A432268e5831' },
      { sym: 'USDC.e', addr: '0xFF970A61A04b1cA14834A43f5dE4533eBDDB5CC8' },
      { sym: 'USDT', addr: '0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9' },
      { sym: 'DAI', addr: '0xDA10009cBd5D07dd0CeCc66161FC93D7c9000da1' },
      { sym: 'WBTC', addr: '0x2f2a2543B76A4166549F7aaB2e75Bef0aefC5B0f' },
      { sym: 'ARB', addr: '0x912CE59144191C1204E64559FE8253a0e49E6548' },
      { sym: 'GMX', addr: '0xfc5A1A6EB076a2C7aD06eD22C90d7E710E35ad0a' },
      { sym: 'LINK', addr: '0xf97f4df75117a78c1A5a0DBb814Af92458539FB4' },
      { sym: 'wstETH', addr: '0x5979D7b546E38E414F7E9822514be443A4800529' },
    ],
  },
  {
    key: 'optimism', label: 'Optimism', color: '#ff0420', chain: optimism, llamaChain: 'optimism',
    rpcs: [pn('optimism-rpc'), 'https://optimism.drpc.org', 'https://mainnet.optimism.io'],
    nativeSymbol: 'ETH', nativeLlamaId: 'coingecko:ethereum',
    tokens: [
      { sym: 'WETH', addr: '0x4200000000000000000000000000000000000006' },
      { sym: 'USDC', addr: '0x0b2C639c533813f4Aa9D7837CAf62653d097Ff85' },
      { sym: 'USDC.e', addr: '0x7F5c764cBc14f9669B88837ca1490cCa17c31607' },
      { sym: 'USDT', addr: '0x94b008aA00579c1307B0EF2c499aD98a8ce58e58' },
      { sym: 'DAI', addr: '0xDA10009cBd5D07dd0CeCc66161FC93D7c9000da1' },
      { sym: 'WBTC', addr: '0x68f180fcCe6836688e9084f035309E29Bf0A2095' },
      { sym: 'OP', addr: '0x4200000000000000000000000000000000000042' },
      { sym: 'wstETH', addr: '0x1F32b1c2345538c0c6f582fCB022739c4A194Ebb' },
      { sym: 'VELO', addr: '0x9560e827aF36c94D2Ac33a39bCE1Fe78631088Db' },
    ],
  },
  {
    key: 'polygon', label: 'Polygon', color: '#8247e5', chain: polygon, llamaChain: 'polygon',
    rpcs: [pn('polygon-bor-rpc'), 'https://polygon.drpc.org', 'https://polygon-rpc.com'],
    nativeSymbol: 'POL', nativeLlamaId: 'coingecko:matic-network',
    tokens: [
      { sym: 'WPOL', addr: '0x0d500B1d8E8eF31E21C99d1Db9A6444d3ADf1270' },
      { sym: 'USDC', addr: '0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359' },
      { sym: 'USDC.e', addr: '0x2791Bca1f2de4661ED88A30C99A7a9449Aa84174' },
      { sym: 'USDT', addr: '0xc2132D05D31c914a87C6611C10748AEb04B58e8F' },
      { sym: 'DAI', addr: '0x8f3Cf7ad23Cd3CaDbD9735AFf958023239c6A063' },
      { sym: 'WETH', addr: '0x7ceB23fD6bC0adD59E62ac25578270cFf1b9f619' },
      { sym: 'WBTC', addr: '0x1BFD67037B42Cf73acF2047067bd4F2C47D9BfD6' },
      { sym: 'LINK', addr: '0x53E0bca35eC356BD5ddDFebbD1Fc0fD03FaBad39' },
      { sym: 'AAVE', addr: '0xD6DF932A45C0f255f85145f286eA0b292B21C90B' },
    ],
  },
]

const ERC20_ABI = [
  { name: 'balanceOf', type: 'function', stateMutability: 'view', inputs: [{ name: 'a', type: 'address' }], outputs: [{ type: 'uint256' }] },
]

// Sensible decimal fallbacks when DefiLlama doesn't return one for a token.
const DECIMALS_FALLBACK = {
  USDC: 6, 'USDC.e': 6, USDbC: 6, USDT: 6, WBTC: 8, BTCB: 18, cbBTC: 8,
}

async function getJson(url) {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`API ${res.status} for ${url}`)
  return res.json()
}

/**
 * Fetch DefiLlama current prices for a batch of coin keys (each
 * `{llamaChain}:{addr}` or `coingecko:{id}`). Returns the raw `coins` map,
 * keyed exactly by the requested key (lowercased addresses in keys are fine —
 * DefiLlama normalises). Batched to keep URLs short.
 */
async function fetchPrices(keys) {
  const out = {}
  const uniq = [...new Set(keys)]
  const BATCH = 60
  const chunks = []
  for (let i = 0; i < uniq.length; i += BATCH) chunks.push(uniq.slice(i, i + BATCH))
  const results = await Promise.all(
    chunks.map((chunk) =>
      // Address-independent (curated token list) — cache so it's fetched once
      // per refresh, not once per EVM wallet.
      cachedJson(`https://coins.llama.fi/prices/current/${chunk.join(',')}`).catch(() => ({ coins: {} })),
    ),
  )
  for (const r of results) Object.assign(out, r?.coins || {})
  return out
}

/**
 * Read one chain's plain wallet holdings: native coin balance + balanceOf for
 * the curated token list (one Multicall3 round). Prices come from the shared
 * DefiLlama `coins` map. Emits positions with USD value >= 1.
 */
async function fetchChainWallet(cfg, address, coins) {
  const client = createPublicClient({
    chain: cfg.chain,
    transport: fallback(cfg.rpcs.map((url) => http(url)), { rank: false }),
  })

  const out = []

  // Native coin.
  try {
    const bal = await client.getBalance({ address })
    const priceInfo = coins[cfg.nativeLlamaId]
    const price = Number(priceInfo?.price) || 0
    const amount = Number(formatUnits(bal, 18))
    const value = amount * price
    if (value >= 1) {
      out.push({
        title: cfg.nativeSymbol,
        subtitle: cfg.label,
        value,
        amount,
        amountSymbol: cfg.nativeSymbol,
        chainLabel: cfg.label,
        chainColor: cfg.color,
      })
    }
  } catch {
    // Native read failed; tokens may still succeed.
  }

  // Tokens via one multicall.
  try {
    const balances = await client.multicall({
      allowFailure: true,
      contracts: cfg.tokens.map((t) => ({
        address: t.addr, abi: ERC20_ABI, functionName: 'balanceOf', args: [address],
      })),
    })
    cfg.tokens.forEach((t, i) => {
      const b = balances[i]
      if (b?.status !== 'success' || !b.result || b.result === 0n) return
      const key = `${cfg.llamaChain}:${t.addr}`
      const info = coins[key] || coins[key.toLowerCase()]
      const price = Number(info?.price) || 0
      if (price <= 0) return
      const decimals = Number.isFinite(info?.decimals)
        ? info.decimals
        : (DECIMALS_FALLBACK[t.sym] ?? 18)
      const amount = Number(formatUnits(b.result, decimals))
      const value = amount * price
      if (value < 1) return
      const symbol = info?.symbol || t.sym
      out.push({
        title: symbol,
        subtitle: cfg.label,
        value,
        amount,
        amountSymbol: symbol,
        chainLabel: cfg.label,
        chainColor: cfg.color,
      })
    })
  } catch {
    // Token reads failed for this chain; keep whatever we already have.
  }

  return out
}

/**
 * Read an EVM wallet's plain token holdings (native coin + curated major
 * ERC-20s that are NOT in a DeFi protocol) across the main chains, for the
 * "Wallet" section. Keyless: balances come from public RPC Multicall3 reads and
 * prices from DefiLlama's coins API.
 *
 * Returns `{ positions, total }` sorted by USD value desc. Each chain is wrapped
 * so one failing chain can't break the others; `{ positions: [], total: 0 }` is
 * only returned if everything fails.
 */
export async function fetchEvmWallet(evmAddress) {
  const address = evmAddress.trim()

  // Build the full price key list up front (all native ids + all token addrs)
  // and fetch in batched parallel requests before any on-chain reads.
  const priceKeys = []
  for (const cfg of CHAINS) {
    priceKeys.push(cfg.nativeLlamaId)
    for (const t of cfg.tokens) priceKeys.push(`${cfg.llamaChain}:${t.addr}`)
  }
  const coins = await fetchPrices(priceKeys).catch(() => ({}))

  const perChain = await Promise.all(
    CHAINS.map((cfg) => fetchChainWallet(cfg, address, coins).catch(() => [])),
  )

  const positions = perChain.flat().sort((a, b) => b.value - a.value)
  const total = positions.reduce((s, p) => s + p.value, 0)
  return { positions, total }
}
