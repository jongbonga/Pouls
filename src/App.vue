<script setup>
import { ref, computed, onMounted, onUnmounted, watch } from 'vue'
import { storeToRefs } from 'pinia'
import Toast from 'primevue/toast'
import Button from 'primevue/button'
import Popover from 'primevue/popover'
import ProgressBar from 'primevue/progressbar'

import Tabs from 'primevue/tabs'
import TabList from 'primevue/tablist'
import Tab from 'primevue/tab'
import TabPanels from 'primevue/tabpanels'
import TabPanel from 'primevue/tabpanel'

import WalletInput from './components/WalletInput.vue'
import AppSection from './components/AppSection.vue'
import PortfolioBar from './components/PortfolioBar.vue'
import NetWorthChart from './components/NetWorthChart.vue'
import AllocationDonut from './components/AllocationDonut.vue'
import ThemeToggle from './components/ThemeToggle.vue'
import HideBalanceToggle from './components/HideBalanceToggle.vue'
import PositionDetailModal from './components/PositionDetailModal.vue'
import CurrencySelect from './components/CurrencySelect.vue'

import { usePortfolioStore } from './stores/portfolio.js'
import { fetchKamino } from './lib/kamino.js'
import { fetchBeefy } from './lib/beefy.js'
import { fetchEigen } from './lib/eigen.js'
import { fetchYala } from './lib/yala.js'
import { fetchTron } from './lib/tron.js'
import { fetchCardano } from './lib/cardano.js'
import { fetchCosmos } from './lib/cosmos.js'
import { fetchPolkadot } from './lib/polkadot.js'
import { fetchSolanaWallet } from './lib/solanaWallet.js'
import { fetchEvmWallet } from './lib/evmWallet.js'
import { usd, usdParts } from './lib/format.js'
import { computeSeries, assetId, fetchAssetPrices, priceChangeOver } from './lib/history.js'
import { fetchFearGreed } from './lib/market.js'

const store = usePortfolioStore()
const { wallets, activeId, series } = storeToRefs(store)

const loading = ref(false)
const errors = ref([])
const activeTab = ref('__all')
const alertsRef = ref(null)
const events = ref([]) // investment/deposit dates for the graph markers
const beefyHistory = ref([]) // total Beefy value over time (graph reconstruction)
// Per-asset price history is fetched once and cached; the net-worth series and
// range PnL derive from it (no refetch on tab switch or wallet add/remove).
const assetPricesLoading = new Set()
const assetPrices = ref({}) // CoinGecko id → daily price series (for range PnL)
const fearGreed = ref(null) // market-wide Fear & Greed index (Alternative.me)
const chartRange = ref('1W') // selected graph range, drives range-based PnL
const chartStablesOnly = ref(false) // chart filter: stablecoin value only
const RANGE_DAYS = { '1D': 1, '1W': 7, '1M': 30, '3M': 90, '6M': 180, '1Y': 365 }
const assetRangePct = (symbol) => {
  const id = assetId(symbol)
  if (id === 'stable') return 0
  if (id === 'flat') return null
  const series = assetPrices.value[id]
  return series ? priceChangeOver(series, RANGE_DAYS[chartRange.value] ?? Infinity) : null
}
const initialsOf = (s) => (s || '?').replace(/[^A-Za-z0-9]/g, '').slice(0, 1).toUpperCase()
const data = ref({})

// protocol → display metadata. EVM wallets feed both Beefy and EigenLayer.
const PROTO = (s) => `https://icons.llamao.fi/icons/protocols/${s}`
const CHAIN = (s) => `https://icons.llamao.fi/icons/chains/rsz_${s}.jpg`
const APP_META = {
  kamino: { name: 'Kamino', scope: 'Solana · Lending & Vaults', color: '#a78bfa', initials: 'K', logo: PROTO('kamino'), chainLabel: 'Solana', chainColor: '#14f195', url: 'https://app.kamino.finance' },
  beefy: { name: 'Beefy', color: '#5fb87a', initials: 'B', logo: PROTO('beefy'), url: 'https://app.beefy.com' },
  eigen: { name: 'EigenLayer', scope: 'Ethereum · Restaking', color: '#8a7cff', initials: 'E', logo: CHAIN('ethereum'), chainLabel: 'Ethereum', chainColor: '#627eea', url: 'https://app.eigenlayer.xyz' },
  yala: { name: 'Yala', scope: 'Ethereum · YU Pool', color: '#3ad07f', initials: 'Y', logo: PROTO('yala'), chainLabel: 'Ethereum', chainColor: '#627eea', url: 'https://app.yala.org' },
  tron: { name: 'Tron Wallet', scope: 'Tron · Holdings', color: '#ff060a', initials: 'T', logo: CHAIN('tron'), chainLabel: 'Tron', chainColor: '#ff060a' },
  cardano: { name: 'Cardano', scope: 'Cardano · ADA', color: '#0d6efd', initials: 'A', logo: CHAIN('cardano'), chainLabel: 'Cardano', chainColor: '#0d6efd' },
  cosmos: { name: 'Cosmos Hub', scope: 'Cosmos · ATOM', color: '#6f7390', initials: 'C', logo: CHAIN('cosmos'), chainLabel: 'Cosmos', chainColor: '#6f7390' },
  polkadot: { name: 'Polkadot', scope: 'Polkadot · DOT', color: '#e6007a', initials: 'P', logo: CHAIN('polkadot'), chainLabel: 'Polkadot', chainColor: '#e6007a' },
  wallet: { name: 'Wallet', scope: 'Multi-chain · Tokens', color: '#627eea', initials: 'W', logo: CHAIN('ethereum'), chainLabel: 'Ethereum', chainColor: '#627eea' },
}
const ROUTES = {
  solana: [['kamino', fetchKamino], ['wallet', fetchSolanaWallet]],
  evm: [['beefy', fetchBeefy], ['eigen', fetchEigen], ['yala', fetchYala], ['wallet', fetchEvmWallet]],
  tron: [['tron', fetchTron]],
  cardano: [['cardano', fetchCardano]],
  cosmos: [['cosmos', fetchCosmos]],
  polkadot: [['polkadot', fetchPolkadot]],
}

// Per-wallet cache so add/remove only touches the impacted wallet.
const walletData = new Map() // address → { byKey, events, history }

onMounted(() => {
  if (wallets.value.length) load()
  fetchFearGreed().then((fg) => { fearGreed.value = fg })
})
watch(activeId, () => {
  walletData.clear()
  data.value = {}
  errors.value = []
  if (wallets.value.length) load()
})

// Adding a wallet fetches ONLY that wallet, then re-aggregates.
function addWallet(w) {
  store.addWallet(w)
  loading.value = true
  loadWallet(w).finally(() => { loading.value = false })
}
// Removing just drops the cached wallet and re-aggregates — no refetch.
function removeWallet(address) {
  store.removeWallet(address)
  walletData.delete(address)
  aggregate()
}

// Fetch every route for one wallet, cache it, then re-aggregate (progressive).
async function loadWallet(w) {
  const byKey = {}
  const events = []
  const history = []
  await Promise.all(
    (ROUTES[w.type] || []).map(async ([key, fn]) => {
      try {
        const r = await fn(w.address)
        byKey[key] = { positions: r.positions, total: r.total }
        if (r.events) events.push(...r.events)
        if (r.history) history.push(...r.history)
      } catch (e) {
        errors.value.push({ source: APP_META[key].name, message: e.message })
      }
    }),
  )
  walletData.set(w.address, { byKey, events, history })
  aggregate()
}

// Merge cached per-wallet data (for the active portfolio) into the views.
function aggregate() {
  const results = {}
  const ev = []
  const bh = []
  for (const w of wallets.value) {
    const wd = walletData.get(w.address)
    if (!wd) continue
    for (const [key, r] of Object.entries(wd.byKey)) {
      if (!results[key]) results[key] = { positions: [], total: 0 }
      results[key].positions.push(...r.positions)
      results[key].total += r.total
    }
    ev.push(...wd.events)
    bh.push(...wd.history)
  }
  data.value = results
  events.value = ev.sort((a, b) => a.t - b.t)
  beefyHistory.value = bh.sort((a, b) => a.t - b.t)
  const total = Object.values(results).reduce((s, r) => s + r.total, 0)
  if (wallets.value.length) store.recordSnapshot(total, Date.now())
  ensureAssetPrices([
    ...Object.keys(buildExposures(null)).filter((k) => k !== 'stable' && k !== 'flat'),
    ...BENCHMARKS.map((b) => b.id), // always fetch benchmarks for comparison
  ])
}

// Fetch price history only for assets we don't already have (or aren't loading).
async function ensureAssetPrices(ids) {
  const missing = ids.filter((id) => !assetPrices.value[id] && !assetPricesLoading.has(id))
  if (!missing.length) return
  missing.forEach((id) => assetPricesLoading.add(id))
  try {
    const fetched = await fetchAssetPrices(missing)
    assetPrices.value = { ...assetPrices.value, ...fetched }
  } catch {}
  missing.forEach((id) => assetPricesLoading.delete(id))
}

// Full refresh — refetch all wallets (the header refresh button).
async function load() {
  errors.value = []
  loading.value = true
  for (const addr of [...walletData.keys()]) if (!wallets.value.some((w) => w.address === addr)) walletData.delete(addr)
  await Promise.all(wallets.value.map(loadWallet))
  loading.value = false
}

// Daily net-worth curve scoped to the active tab (whole portfolio for "All").
// Pure computed over cached prices — recomputes on tab/data change, no fetch.
const historySeries = computed(() => {
  const scope = activeTab.value === '__all' ? null : activeTab.value
  const exp = buildExposures(scope)
  return computeSeries(chartStablesOnly.value ? { stable: exp.stable || 0 } : exp, assetPrices.value)
})

// Current USD exposure per priced asset (CoinGecko id / 'stable' / 'flat').
// scopeKey limits it to one app; null = whole portfolio.
function buildExposures(scopeKey) {
  const groups = scopeKey ? (data.value[scopeKey] ? [data.value[scopeKey]] : []) : Object.values(data.value)
  return exposuresOf(groups)
}
// Same as buildExposures but for an explicit set of app keys (used for the
// view-filtered risk series on the Performance page).
function buildExposuresForKeys(keys) {
  return exposuresOf(keys.map((k) => data.value[k]).filter(Boolean))
}
function exposuresOf(groups) {
  const exp = {}
  const add = (id, u) => { if (u > 0) exp[id] = (exp[id] || 0) + u }
  for (const r of groups) {
    for (const p of r.positions) {
      const u = p.netValue ?? p.usd ?? p.value ?? 0
      if (u <= 0) continue
      const assets = p.assets && p.assets.length
        ? p.assets
        : [p.interestSymbol || p.amountSymbol || p.symbol || p.deposits?.[0]?.symbol || '']
      const share = u / assets.length
      for (const a of assets) add(assetId(a), share)
    }
  }
  return exp
}

// Where clicking a position takes you: the platform (deep-linked for Beefy
// vaults) for DeFi apps, or the asset's CoinGecko page for plain holdings.
function linkFor(key, p) {
  const meta = APP_META[key]
  if (key === 'beefy') return p.id ? `${meta.url}/vault/${p.id}` : meta.url
  if (meta.url) return meta.url
  const id = assetId(p.amountSymbol || p.symbol || p.interestSymbol)
  return id && id !== 'stable' && id !== 'flat' ? `https://www.coingecko.com/en/coins/${id}` : null
}

function mapRow(key, p) {
  const meta = APP_META[key]
  if (key === 'kamino') {
    const assetAmount = p.deposits?.[0]?.amount
    const investedToken = p.invested != null && p.netValue > 0 && assetAmount ? (p.invested * assetAmount) / p.netValue : null
    const tokenPrice = assetAmount ? p.netValue / assetAmount : 0
    return { title: p.name, subtitle: p.label, chainLabel: meta.chainLabel, chainColor: meta.chainColor, icon: initialsOf(p.name), assetSymbol: p.interestSymbol, assetSymbols: p.interestSymbol ? [p.interestSymbol] : [],
      value: p.netValue, amount: assetAmount, amountSymbol: p.interestSymbol, apy: p.apy, invested: p.invested, pnl: p.pnl, investedToken, investedSymbol: p.interestSymbol, tokenPrice,
      yieldUsd: p.interestUsd, yieldToken: p.interestToken, yieldSymbol: p.interestSymbol, link: linkFor(key, p) }
  }
  if (key === 'beefy') {
    return { title: p.name, subtitle: `${p.kind} · ${p.platform}`, chainLabel: p.chain, chainColor: p.chainColor, icon: initialsOf(p.name), assetSymbol: p.assets?.[0], assetSymbols: p.assets || [], pair: p.pair,
      value: p.usd, apy: p.apy, invested: p.invested, pnl: p.pnl, yieldUsd: p.yieldUsd, link: linkFor(key, p) }
  }
  // token-style protocols (eigen, tron, cardano, cosmos, polkadot, wallets)
  const subtitle = p.kind || (p.subtitle ? p.subtitle.split('·').pop().trim() : '')
  const sym = p.amountSymbol || p.symbol
  return { title: p.label || p.title || p.symbol, subtitle, chainLabel: p.chainLabel || meta.chainLabel, chainColor: p.chainColor || meta.chainColor,
    icon: initialsOf(sym || p.title), assetSymbol: sym, assetSymbols: sym ? [sym] : [], value: p.value ?? p.usd, amount: p.amount, amountSymbol: sym,
    invested: p.invested, pnl: p.pnl, link: linkFor(key, p) }
}

const netWorth = computed(() => Object.values(data.value).reduce((s, r) => s + r.total, 0))

const apps = computed(() => {
  const nw = netWorth.value || 1
  return Object.entries(data.value)
    .filter(([, r]) => r.total > 0)
    .map(([key, r]) => {
      const meta = APP_META[key]
      let scope = meta.scope
      if (key === 'beefy') {
        const chains = [...new Set(r.positions.map((p) => p.chain))]
        scope = chains.length === 1 ? chains[0] : `${chains.length} networks`
      }
      const positions = r.positions.map((p) => mapRow(key, p)).sort((a, b) => b.value - a.value)
      let invSum = 0, pnlSum = 0, hasInv = false
      for (const p of positions) if (p.invested != null) { invSum += p.invested; pnlSum += p.pnl ?? 0; hasInv = true }

      // For positions without a cost basis, derive PnL from the asset's price
      // change over the selected chart range.
      let rangeBase = 0, rangePnl = 0, hasRange = false
      for (const p of positions) {
        if (p.invested != null) continue
        const pct = assetRangePct(p.assetSymbol)
        if (pct == null) continue
        p.rangePct = pct
        p.rangePnl = p.value * (pct / (1 + pct))
        rangePnl += p.rangePnl
        rangeBase += p.value - p.rangePnl
        hasRange = true
      }

      return {
        key, name: meta.name, scope, color: meta.color, initials: meta.initials, logo: meta.logo,
        total: r.total, share: r.total / nw, positions,
        hasCostBasis: hasInv,
        pnlTotal: hasInv ? pnlSum : hasRange ? rangePnl : null,
        pnlBase: hasInv ? invSum : hasRange ? rangeBase : null,
        pnlPct: hasInv ? (invSum > 0 ? pnlSum / invSum : null) : hasRange && rangeBase > 0 ? rangePnl / rangeBase : null,
      }
    })
    .sort((a, b) => b.total - a.total)
})

// Sidebar navigation between the main dashboard and the performance view.
const activePage = ref('dashboard') // 'dashboard' | 'performance'
const NAV = [
  { key: 'dashboard', label: 'Dashboard', icon: 'pi pi-th-large' },
  { key: 'performance', label: 'Performance', icon: 'pi pi-chart-line' },
]

// DeFi vs plain wallet/asset holdings toggle — drives net worth + allocation.
const DEFI_KEYS = new Set(['kamino', 'beefy', 'eigen', 'yala'])
const viewMode = ref('all') // 'all' | 'defi' | 'assets'
const VIEW_LABEL = { all: 'Net worth', defi: 'DeFi', assets: 'Assets' }
const visibleApps = computed(() => {
  if (viewMode.value === 'defi') return apps.value.filter((a) => DEFI_KEYS.has(a.key))
  if (viewMode.value === 'assets') return apps.value.filter((a) => !DEFI_KEYS.has(a.key))
  return apps.value
})
watch(viewMode, () => {
  if (activeTab.value !== '__all' && !visibleApps.value.some((a) => a.key === activeTab.value)) activeTab.value = '__all'
})

// Masonry distributed in JS (not CSS columns) so collapsing a card never
// reflows others into different columns — each card keeps a fixed position,
// which is what makes the collapse toggle clickable a second time. Column count
// follows Tailwind's md/xl breakpoints.
const winWidth = ref(typeof window !== 'undefined' ? window.innerWidth : 1280)
const onResize = () => { winWidth.value = window.innerWidth }
onMounted(() => window.addEventListener('resize', onResize))
onUnmounted(() => window.removeEventListener('resize', onResize))
const colCount = computed(() => (winWidth.value >= 1280 ? 3 : winWidth.value >= 768 ? 2 : 1))
const appColumns = computed(() => {
  const n = colCount.value
  const cols = Array.from({ length: n }, () => ({ apps: [], weight: 0 }))
  // Greedy bin-packing by position count (a height proxy) keeps columns balanced.
  for (const app of visibleApps.value) {
    const target = cols.reduce((a, b) => (b.weight < a.weight ? b : a))
    target.apps.push(app)
    target.weight += 1 + (app.positions?.length || 0)
  }
  return cols.map((c) => c.apps)
})
const visibleNetWorth = computed(() => visibleApps.value.reduce((s, a) => s + a.total, 0))
const visibleChange = computed(() => {
  let pnl = 0, base = 0, has = false
  for (const a of visibleApps.value) if (a.pnlTotal != null && a.pnlBase) { pnl += a.pnlTotal; base += a.pnlBase; has = true }
  return has && base > 0 ? { delta: pnl, pct: pnl / base, date: lastInvestment.value } : null
})
const appSegments = computed(() => visibleApps.value.map((a) => ({ label: a.name, value: a.total, color: a.color })))

// Per-position performance (cost-basis PnL, else range-derived) across the
// visible apps. Powers the Performance page's winners/losers and summary stats.
const positionPerf = computed(() => {
  const rows = []
  for (const app of visibleApps.value) {
    for (const p of app.positions) {
      const pnl = p.pnl != null ? p.pnl : (p.rangePnl ?? null)
      if (pnl == null) continue
      const pct = p.pnl != null ? (p.invested > 0 ? p.pnl / p.invested : null) : (p.rangePct ?? null)
      rows.push({ key: `${app.key}:${p.title}`, app: app.name, color: app.color, title: p.title, value: p.value, invested: p.invested ?? null, apy: p.apy ?? null, pnl, pct })
    }
  }
  return rows
})
const winners = computed(() => positionPerf.value.filter((r) => r.pnl > 0).sort((a, b) => b.pnl - a.pnl))
const losers = computed(() => positionPerf.value.filter((r) => r.pnl < 0).sort((a, b) => a.pnl - b.pnl))
// Recovery: for each losing position, how much it must climb to break even.
// Being down X% needs a larger gain to recover (gap / current value), so the
// "gain needed" is always >= the loss %.
const recovery = computed(() => {
  const rows = losers.value
    .map((r) => {
      const gap = -r.pnl // $ still under water (value must rise by this to break even)
      const gainPct = r.value > 0 ? gap / r.value : null // % gain on current value to recover
      return { ...r, gap, gainPct }
    })
    .sort((a, b) => b.gap - a.gap)
  const totalGap = rows.reduce((s, r) => s + r.gap, 0)
  // Gain needed on the whole (visible) net worth to claw back to break-even.
  const portfolioGainPct = perfSummary.value.value > 0 && perfSummary.value.pnl < 0
    ? -perfSummary.value.pnl / perfSummary.value.value
    : null
  return { rows, totalGap, portfolioGainPct }
})

// Biggest movers by percentage (not absolute $), where a % is known.
const byPct = computed(() => positionPerf.value.filter((r) => r.pct != null))
const topGainersPct = computed(() => byPct.value.filter((r) => r.pct > 0).sort((a, b) => b.pct - a.pct).slice(0, 5))
const topLosersPct = computed(() => byPct.value.filter((r) => r.pct < 0).sort((a, b) => a.pct - b.pct).slice(0, 5))

// Headline performance numbers + per-app PnL breakdown for the Performance page.
const perfSummary = computed(() => {
  let pnl = 0, base = 0, earned = 0, hasEarned = false
  let invested = 0, hasInvested = false, apyW = 0, apyWt = 0
  const byApp = []
  for (const a of visibleApps.value) {
    if (a.pnlTotal != null && a.pnlBase) { pnl += a.pnlTotal; base += a.pnlBase }
    let appEarned = 0, appHasEarned = false
    for (const r of a.positions) {
      if (r.yieldUsd != null) { appEarned += r.yieldUsd; appHasEarned = true }
      if (r.invested != null) { invested += r.invested; hasInvested = true }
      if (r.apy) { apyW += r.apy * r.value; apyWt += r.value }
    }
    if (appHasEarned) { earned += appEarned; hasEarned = true }
    if (a.pnlTotal != null) byApp.push({ key: a.key, name: a.name, color: a.color, pnl: a.pnlTotal, pct: a.pnlPct })
  }
  byApp.sort((x, y) => y.pnl - x.pnl)
  const wins = winners.value.length, losses = losers.value.length
  return {
    pnl, base,
    pct: base > 0 ? pnl / base : null,
    earned: hasEarned ? earned : null,
    invested: hasInvested ? invested : null,
    value: visibleNetWorth.value,
    avgApy: apyWt ? apyW / apyWt : null,
    positions: positionPerf.value.length,
    winCount: wins,
    lossCount: losses,
    winRate: wins + losses > 0 ? wins / (wins + losses) : null,
    best: positionPerf.value.length ? positionPerf.value.reduce((a, b) => (b.pnl > a.pnl ? b : a)) : null,
    worst: positionPerf.value.length ? positionPerf.value.reduce((a, b) => (b.pnl < a.pnl ? b : a)) : null,
    byApp,
  }
})

// --- Risk & drawdown (#1) --------------------------------------------------
// Daily net-worth curve for the visible apps, then drawdown / volatility /
// risk-adjusted return over the selected chart range.
const riskSeries = computed(() => computeSeries(buildExposuresForKeys(visibleApps.value.map((a) => a.key)), assetPrices.value))
const riskMetrics = computed(() => {
  let s = riskSeries.value
  if (!s || s.length < 2) return null
  const days = RANGE_DAYS[chartRange.value]
  if (days && Number.isFinite(days)) {
    const cutoff = s[s.length - 1].t - days * 86400000
    const sliced = s.filter((p) => p.t >= cutoff)
    if (sliced.length >= 2) s = sliced
  }
  let peak = s[0].total, maxDD = 0
  const rets = []
  for (let i = 0; i < s.length; i++) {
    const v = s[i].total
    if (v > peak) peak = v
    const dd = peak > 0 ? (v - peak) / peak : 0
    if (dd < maxDD) maxDD = dd
    if (i > 0 && s[i - 1].total > 0) rets.push(v / s[i - 1].total - 1)
  }
  const last = s[s.length - 1].total
  const allTimePeak = Math.max(...s.map((p) => p.total))
  const mean = rets.length ? rets.reduce((a, b) => a + b, 0) / rets.length : 0
  const variance = rets.length > 1 ? rets.reduce((a, b) => a + (b - mean) ** 2, 0) / (rets.length - 1) : 0
  const annVol = Math.sqrt(variance) * Math.sqrt(365)
  const annRet = mean * 365
  return {
    curDD: allTimePeak > 0 ? (last - allTimePeak) / allTimePeak : 0,
    peak: allTimePeak,
    maxDD,
    annVol,
    ret: s[0].total > 0 ? last / s[0].total - 1 : null,
    sharpe: annVol > 0 ? annRet / annVol : null,
    points: s.length,
  }
})

// --- Benchmark vs BTC/ETH (#4) ---------------------------------------------
// Compare the portfolio's price-driven return over the range against simply
// holding BTC or ETH — the honest test of whether active allocation paid off.
const BENCHMARKS = [{ id: 'bitcoin', label: 'BTC' }, { id: 'ethereum', label: 'ETH' }]
const benchmark = computed(() => {
  if (!riskMetrics.value || riskMetrics.value.ret == null) return null
  const days = RANGE_DAYS[chartRange.value] ?? Infinity
  const port = riskMetrics.value.ret
  const rows = BENCHMARKS.map((b) => {
    const s = assetPrices.value[b.id]
    const ret = s ? priceChangeOver(s, days) : null
    return { ...b, ret, diff: ret != null ? port - ret : null }
  }).filter((b) => b.ret != null)
  return rows.length ? { port, rows } : null
})

// --- True asset & chain exposure (#2) --------------------------------------
// Aggregates the SAME token across every app (e.g. SOL in wallet + Kamino +
// LPs) and splits stablecoin vs. volatile capital (dry powder).
const assetExposure = computed(() => {
  const m = new Map() // symbol → value
  for (const app of visibleApps.value) {
    for (const p of app.positions) {
      if (p.pair && p.pair.length) {
        for (const t of p.pair) if (t.symbol) m.set(t.symbol, (m.get(t.symbol) || 0) + (t.value ?? 0))
      } else {
        const syms = p.assetSymbols && p.assetSymbols.length ? p.assetSymbols : [p.amountSymbol || p.assetSymbol || p.title]
        const share = p.value / syms.length
        for (const s of syms) if (s) m.set(s, (m.get(s) || 0) + share)
      }
    }
  }
  const nw = visibleNetWorth.value
  const rows = [...m.entries()].filter(([, v]) => v > 0)
    .map(([symbol, value]) => ({ symbol, value, share: nw > 0 ? value / nw : 0, stable: assetId(symbol) === 'stable' }))
    .sort((a, b) => b.value - a.value)
  const stableVal = rows.filter((r) => r.stable).reduce((s, r) => s + r.value, 0)
  return { rows, stableVal, volatileVal: nw - stableVal, stableShare: nw > 0 ? stableVal / nw : 0, top: rows.slice(0, 8) }
})
const chainExposure = computed(() => {
  const m = new Map()
  for (const app of visibleApps.value) {
    for (const p of app.positions) {
      const c = p.chainLabel || 'Other'
      m.set(c, (m.get(c) || 0) + (p.value || 0))
    }
  }
  const nw = visibleNetWorth.value
  return [...m.entries()].filter(([, v]) => v > 0)
    .map(([chain, value]) => ({ chain, value, share: nw > 0 ? value / nw : 0 }))
    .sort((a, b) => b.value - a.value)
})

// --- Projected yield income (#3) -------------------------------------------
// Annualized passive income (Σ value×APY), broken down by position and tied
// back to the recovery gap (how long yield alone would take to recoup losses).
const yieldProjection = computed(() => {
  const rows = []
  let annual = 0
  for (const app of visibleApps.value) {
    for (const p of app.positions) {
      if (!p.apy || !(p.value > 0)) continue
      const income = p.value * p.apy
      annual += income
      rows.push({ key: `${app.key}:${p.title}`, app: app.name, color: app.color, title: p.title, apy: p.apy, value: p.value, income })
    }
  }
  rows.sort((a, b) => b.income - a.income)
  const nw = visibleNetWorth.value
  const gap = recovery.value.totalGap
  return {
    annual, monthly: annual / 12, daily: annual / 365,
    onNetWorth: nw > 0 ? annual / nw : null,
    yearsToRecoup: gap > 0 && annual > 0 ? gap / annual : null,
    coversPerYear: gap > 0 && annual > 0 ? annual / gap : null,
    gap,
    rows: rows.slice(0, 8),
    count: rows.length,
  }
})

// Portfolio health: a 0-100 score blending profitability, win rate,
// diversification (allocation concentration) and yield generation. Each
// component is scored independently so the breakdown explains the headline.
const clamp01 = (x) => Math.max(0, Math.min(1, x))
const portfolioHealth = computed(() => {
  const s = perfSummary.value
  const comps = []

  // Profitability: -30% PnL → 0, break-even → 50, +20% → 100.
  if (s.pct != null) {
    comps.push({ key: 'profit', label: 'Profitability', weight: 0.35,
      score: clamp01((s.pct + 0.3) / 0.5) * 100,
      detail: (s.pct >= 0 ? '+' : '') + (s.pct * 100).toFixed(1) + '% PnL' })
  }
  // Win rate: share of positions in the green.
  if (s.winRate != null) {
    comps.push({ key: 'winrate', label: 'Win rate', weight: 0.2,
      score: s.winRate * 100, detail: (s.winRate * 100).toFixed(0) + '% in profit' })
  }
  // Diversification: Herfindahl index of app allocation → effective # of holdings,
  // scored against a target of ~5 evenly-weighted apps.
  const nw = s.value
  if (nw > 0 && visibleApps.value.length) {
    const hhi = visibleApps.value.reduce((acc, a) => acc + (a.total / nw) ** 2, 0)
    const effN = 1 / hhi
    const topShare = Math.max(...visibleApps.value.map((a) => a.total)) / nw
    comps.push({ key: 'diversification', label: 'Diversification', weight: 0.25,
      score: clamp01((effN - 1) / (5 - 1)) * 100,
      detail: (topShare * 100).toFixed(0) + '% in top holding' })
  }
  // Yield: any income-generating allocation is healthy; ~8%+ APY is full marks.
  if (s.avgApy != null) {
    comps.push({ key: 'yield', label: 'Yield', weight: 0.2,
      score: clamp01(s.avgApy / 0.08) * 100, detail: (s.avgApy * 100).toFixed(2) + '% avg APY' })
  }

  const wsum = comps.reduce((a, c) => a + c.weight, 0)
  const score = wsum > 0 ? Math.round(comps.reduce((a, c) => a + c.score * c.weight, 0) / wsum) : null
  const grade = score == null ? '—'
    : score >= 80 ? 'Excellent' : score >= 60 ? 'Healthy' : score >= 40 ? 'Fair' : score >= 20 ? 'Fragile' : 'At risk'
  const color = score == null ? 'var(--muted)'
    : score >= 60 ? 'var(--green)' : score >= 40 ? '#f0b90b' : 'var(--red)'
  return { score, grade, color, comps }
})

// Actionable rebalancing tips derived from the weakest health components, each
// annotated with the approximate score gain from bringing it up to ~80.
const healthSuggestions = computed(() => {
  const h = portfolioHealth.value
  if (h.score == null) return []
  const wsum = h.comps.reduce((a, c) => a + c.weight, 0) || 1
  const byKey = Object.fromEntries(h.comps.map((c) => [c.key, c]))
  // Points the overall score would gain by lifting a component to ~80.
  const gainTo = (key, target = 80) => {
    const c = byKey[key]
    if (!c || c.score >= target) return 0
    return Math.round((c.weight / wsum) * (target - c.score))
  }
  const s = perfSummary.value
  const tips = []

  // Diversification — call out the dominant holding.
  if (byKey.diversification && byKey.diversification.score < 70 && s.byApp.length) {
    const top = visibleApps.value.reduce((a, b) => (b.total > a.total ? b : a))
    const share = s.value > 0 ? top.total / s.value : 0
    tips.push({ key: 'diversification', icon: 'pi pi-chart-pie', gain: gainTo('diversification'),
      title: `Trim ${top.name} — ${(share * 100).toFixed(0)}% of net worth`,
      text: `Your largest holding is concentrated. Spreading some of it across other apps lowers single-point risk and lifts the diversification score.` })
  }

  // Yield — surface idle (non-earning) capital.
  let idle = 0
  for (const a of visibleApps.value) for (const r of a.positions) if (!r.apy) idle += r.value
  if (byKey.yield && byKey.yield.score < 70 && idle > 0) {
    tips.push({ key: 'yield', icon: 'pi pi-percentage', gain: gainTo('yield'),
      title: `Put ${usd(idle)} of idle assets to work`,
      text: `Capital sitting in plain wallet holdings earns no yield. Moving some into yield-bearing positions (staking, vaults) raises your average APY.` })
  }

  // Profitability — point at the recovery gap.
  if (byKey.profit && byKey.profit.score < 60 && recovery.value.totalGap > 0) {
    const worst = recovery.value.rows[0]
    tips.push({ key: 'profit', icon: 'pi pi-arrow-up-right', gain: gainTo('profit', 60),
      title: `${usd(recovery.value.totalGap)} below break-even`,
      text: worst
        ? `${worst.title} is the biggest drag (${usd(worst.gap)} to recover). Review whether to hold for a rebound or cut it to redeploy capital.`
        : `Review your losing positions to decide whether to hold for a rebound or redeploy the capital.` })
  }

  // Win rate — note how many positions are underwater.
  if (byKey.winrate && byKey.winrate.score < 50 && s.lossCount > 0) {
    tips.push({ key: 'winrate', icon: 'pi pi-filter', gain: gainTo('winrate'),
      title: `${s.lossCount} of ${s.winCount + s.lossCount} positions underwater`,
      text: `A low win rate often signals over-trading or scattered small bets. Consolidating into higher-conviction positions tends to improve it.` })
  }

  return tips.sort((a, b) => b.gain - a.gain)
})

// --- Market-driven signals -------------------------------------------------
// Per-held-asset momentum from the cached DefiLlama price history (7d/30d/90d).
const assetMomentum = computed(() => {
  const m = new Map() // symbol → { symbol, id, value }
  for (const a of visibleApps.value) {
    for (const p of a.positions) {
      const sym = p.assetSymbol || p.amountSymbol
      if (!sym) continue
      const id = assetId(sym)
      if (id === 'stable' || id === 'flat') continue
      const cur = m.get(sym) || { symbol: sym, id, value: 0 }
      cur.value += p.value || 0
      m.set(sym, cur)
    }
  }
  const nw = visibleNetWorth.value
  const rows = []
  for (const r of m.values()) {
    const series = assetPrices.value[r.id]
    if (!series) continue
    rows.push({
      ...r,
      share: nw > 0 ? r.value / nw : 0,
      d7: priceChangeOver(series, 7),
      d30: priceChangeOver(series, 30),
      d90: priceChangeOver(series, 90),
    })
  }
  return rows.sort((a, b) => b.value - a.value)
})

// Fear & Greed contextual signal (a market-wide risk-posture suggestion).
const fearGreedSignal = computed(() => {
  const fg = fearGreed.value
  if (!fg) return null
  const v = fg.value
  const tone = v >= 75 ? 'neg' : v <= 25 ? 'pos' : 'muted'
  const emoji = v >= 75 ? '🤑' : v >= 55 ? '🙂' : v <= 25 ? '😱' : v <= 45 ? '😟' : '😐'
  const text = v >= 75
    ? 'Market in greed territory — historically a time to take some profits and trim risk, not chase.'
    : v <= 25
      ? 'Market in fear territory — historically a window to accumulate quality holdings, if conviction holds.'
      : 'Neutral sentiment — no strong contrarian signal from the market right now.'
  return { value: v, label: fg.label, prev: fg.prev, tone, text, emoji }
})

// Momentum-derived suggestions: trim weak downtrends, take profit on strong
// runs. Gated by position size so tiny holdings don't generate noise.
const marketSignals = computed(() => {
  const out = []
  for (const r of assetMomentum.value) {
    if (r.d30 == null || r.share < 0.02) continue
    const d7s = r.d7 != null ? `, ${r.d7 >= 0 ? '+' : ''}${(r.d7 * 100).toFixed(0)}% in 7d` : ''
    if (r.d30 <= -0.1) {
      out.push({ key: `dn:${r.symbol}`, tone: 'neg', icon: 'pi pi-arrow-down-right', sortVal: r.value,
        title: `${r.symbol} down ${(r.d30 * 100).toFixed(0)}% over 30d`,
        text: `${usd(r.value)} · ${(r.share * 100).toFixed(0)}% of net worth${d7s}. Weak momentum — consider trimming or setting a stop.` })
    } else if (r.d30 >= 0.25) {
      out.push({ key: `up:${r.symbol}`, tone: 'pos', icon: 'pi pi-arrow-up-right', sortVal: r.value,
        title: `${r.symbol} up +${(r.d30 * 100).toFixed(0)}% over 30d`,
        text: `${usd(r.value)} · ${(r.share * 100).toFixed(0)}% of net worth${d7s}. Strong run — consider taking partial profits or rebalancing the gain.` })
    }
  }
  return out.sort((a, b) => b.sortVal - a.sortVal)
})

const ASSET_PALETTE = ['#a78bfa', '#5fb87a', '#ff060a', '#f0b90b', '#627eea', '#3ad07f', '#e6007a', '#0d6efd', '#14f195', '#6f7390', '#28a0f0', '#ff8a3d']

// A specific app tab scopes the card to it; otherwise it follows the DeFi/Assets/All view.
const activeApp = computed(() => (activeTab.value === '__all' ? null : apps.value.find((a) => a.key === activeTab.value)))
const heroLabel = computed(() => (activeApp.value ? activeApp.value.name : VIEW_LABEL[viewMode.value]))
const heroTotal = computed(() => (activeApp.value ? activeApp.value.total : visibleNetWorth.value))
const heroParts = computed(() => usdParts(heroTotal.value))
const heroChange = computed(() => {
  if (!activeApp.value) return visibleChange.value
  if (activeApp.value.pnlTotal == null) return null
  return { delta: activeApp.value.pnlTotal, pct: activeApp.value.pnlPct, date: lastInvestment.value }
})
// Allocation: per-app breakdown (scoped to the view), or asset/pair ratio for one app.
const allocSegments = computed(() => {
  if (!activeApp.value) return appSegments.value
  const m = {}
  for (const r of activeApp.value.positions) {
    if (r.pair && r.pair.length) {
      for (const t of r.pair) if (t.symbol) m[t.symbol] = (m[t.symbol] || 0) + (t.value ?? 0)
    } else {
      const syms = r.assetSymbols && r.assetSymbols.length ? r.assetSymbols : [r.amountSymbol || r.assetSymbol || r.title]
      const share = r.value / syms.length
      for (const s of syms) m[s] = (m[s] || 0) + share
    }
  }
  return Object.entries(m).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).map(([label, value], i) => ({ label, value, color: ASSET_PALETTE[i % ASSET_PALETTE.length] }))
})

const lastInvestment = computed(() => (events.value.length ? events.value[events.value.length - 1].t : null))

// Headline performance = realized+unrealized PnL across positions that have a
// real cost basis (Beefy/Kamino/Yala), measured against the capital invested —
// i.e. performance since the last known investment, not since first tracked.
const change = computed(() => {
  let invested = 0
  let current = 0
  let has = false
  for (const a of apps.value) {
    for (const r of a.positions) {
      if (r.invested != null && r.invested > 0) {
        invested += r.invested
        current += r.value
        has = true
      }
    }
  }
  if (!has || invested <= 0) return null
  const delta = current - invested
  return { delta, pct: delta / invested, date: lastInvestment.value }
})

const fmtDate = (t) => new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })

const nwParts = computed(() => usdParts(netWorth.value))

// Reconstruct a net-worth-over-time series. Beefy's databarn gives real
// historical value (the BNB-driven swings); other protocols' current value is
// held constant behind it as a baseline, then real local snapshots and the
// current value are layered on. Always yields a renderable (>=2 point) line.
// A deposit counts as stable when its token is a stablecoin, or every asset
// in the position is (a USDC/BNB LP is not a stablecoin position).
const isStableEvent = (e) => {
  const assets = (e.assets || []).filter(Boolean)
  if (assets.length) return assets.every((a) => assetId(a) === 'stable')
  return assetId(e.token) === 'stable'
}
const chartMarkers = computed(() => {
  const list = activeTab.value === '__all'
    ? events.value
    : events.value.filter((e) => e.app === APP_META[activeTab.value]?.name)
  return chartStablesOnly.value ? list.filter(isStableEvent) : list
})

// Clicking a position opens a detail modal (current snapshot + deposit history)
// instead of navigating to the platform. The platform link moves into the modal.
const selected = ref(null) // { position, app }
const positionModalVisible = ref(false)
function openPosition({ position, app }) {
  selected.value = { position, app }
  positionModalVisible.value = true
}

const normName = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '')
// Match a deposit event to the selected position: same app, then by name
// (exact or containment) or by overlapping asset symbols.
function eventMatchesPosition(e, position, app) {
  if (app?.name && e.app && e.app !== app.name) return false
  const en = normName(e.name)
  const pt = normName(position.title)
  if (en && pt && (en === pt || en.includes(pt) || pt.includes(en))) return true
  const ea = (e.assets || []).map((a) => String(a).toUpperCase())
  const pa = (position.assetSymbols || []).map((a) => String(a).toUpperCase())
  return !!(ea.length && pa.length && ea.some((a) => pa.includes(a)))
}
const selectedEvents = computed(() => {
  if (!selected.value) return []
  const { position, app } = selected.value
  return events.value.filter((e) => eventMatchesPosition(e, position, app))
})

const chartSeries = computed(() => {
  // Dense daily curve from historical prices when available.
  if (historySeries.value.length >= 2) return historySeries.value
  if (chartStablesOnly.value) return [] // the fallbacks below are whole-portfolio
  if (activeTab.value !== '__all') return [] // scoped tab with no price history
  // Fallback: Beefy databarn history + others held constant + local snapshots.
  const bh = beefyHistory.value
  const beefyNow = data.value.beefy?.total || 0
  const otherConst = netWorth.value - beefyNow
  const pts = bh.map((h) => ({ t: h.t, total: h.usd + otherConst }))
  for (const s of series.value) pts.push({ t: s.t, total: s.total })
  if (netWorth.value > 0) pts.push({ t: Date.now(), total: netWorth.value })
  return pts.sort((a, b) => a.t - b.t)
})

function analyticsOf(app) {
  let invested = 0, earned = 0, pnl = 0, apyW = 0, apyWt = 0
  let hasInv = false, hasEarned = false
  for (const r of app.positions) {
    if (r.invested != null) { invested += r.invested; hasInv = true }
    if (r.pnl != null) pnl += r.pnl
    if (r.yieldUsd != null) { earned += r.yieldUsd; hasEarned = true }
    if (r.apy) { apyW += r.apy * r.value; apyWt += r.value }
  }
  return {
    value: app.total,
    invested: hasInv ? invested : null,
    pnl: hasInv ? pnl : null,
    earned: hasEarned ? earned : null,
    avgApy: apyWt ? apyW / apyWt : null,
    count: app.positions.length,
  }
}
</script>

<template>
  <Toast />
  <div class="w-full max-w-440 mx-auto px-8 max-[700px]:px-3 pt-5 sm:pt-7.5 pb-16 sm:pb-25">
    <div class="flex items-center flex-wrap gap-2.5 mb-5.5">
      <div class="text-[0.95rem] font-bold tracking-tight pr-1 max-[700px]:hidden">Pouls</div>
      <div class="inline-flex gap-0.5 bg-surface2 rounded-xl p-1">
        <button v-for="n in NAV" :key="n.key"
                class="flex items-center gap-2 text-[0.92rem] font-semibold px-4 py-2 rounded-lg cursor-pointer border-none"
                :class="activePage === n.key ? 'bg-[rgba(125,125,125,0.18)] text-text' : 'bg-transparent text-muted'"
                @click="activePage = n.key"><i :class="n.icon" class="text-[1rem]" /><span class="max-[480px]:hidden">{{ n.label }}</span></button>
      </div>
      <div v-if="apps.length" class="inline-flex gap-0.5 bg-surface2 rounded-xl p-1">
        <button v-for="m in [['all', 'All'], ['defi', 'DeFi'], ['assets', 'Assets']]" :key="m[0]"
                class="text-[0.92rem] font-semibold px-4 py-2 rounded-lg cursor-pointer border-none"
                :class="viewMode === m[0] ? 'bg-[rgba(125,125,125,0.18)] text-text' : 'bg-transparent text-muted'"
                @click="viewMode = m[0]">{{ m[1] }}</button>
      </div>
      <PortfolioBar style="flex:1" />
      <CurrencySelect />
      <span class="relative inline-flex">
        <Button icon="pi pi-bell" text rounded aria-label="Alerts" @click="(e) => alertsRef.toggle(e)" />
        <span v-if="errors.length" class="absolute top-0.5 right-0.5 min-w-3.75 h-3.75 px-1 rounded-full bg-neg text-white text-[0.6rem] font-bold grid place-items-center pointer-events-none">{{ errors.length }}</span>
      </span>
      <HideBalanceToggle />
      <ThemeToggle />
      <Button v-if="wallets.length" icon="pi pi-refresh" text rounded :loading="loading" aria-label="Refresh" @click="load" />
    </div>

    <Popover ref="alertsRef">
      <div class="w-75 max-w-[80vw]">
        <div class="text-sm font-semibold text-text mb-1">Alerts</div>
        <div v-if="!errors.length" class="text-muted text-sm py-2">No alerts — everything loaded cleanly.</div>
        <div v-for="(e, i) in errors" :key="i" class="text-[0.82rem] py-2 border-t border-border first:border-t-0">
          <span class="text-neg font-semibold">{{ e.source }}</span>
          <span class="text-muted"> · {{ e.message }}</span>
        </div>
      </div>
    </Popover>

    <PositionDetailModal
      v-model:visible="positionModalVisible"
      :position="selected?.position"
      :app="selected?.app"
      :events="selectedEvents"
    />

    <template v-if="activePage === 'dashboard'">
    <div class="grid grid-cols-[1.5fr_1fr] max-[980px]:grid-cols-1 gap-4 mb-5.5">
      <section class="bg-surface border border-border rounded-2xl overflow-hidden px-4 sm:px-6 py-5 sm:py-5.5 flex flex-col">
        <div class="text-muted text-[0.82rem] mb-1.5">{{ heroLabel }}</div>
        <div class="text-[2rem] sm:text-[2.9rem] font-bold tracking-[-0.03em] leading-none tabular-nums break-all balance">
          {{ heroParts.dollars }}<span v-if="heroParts.cents" class="text-faint">.{{ heroParts.cents }}</span>
        </div>
        <div class="text-muted text-[0.84rem] mt-2.5 flex flex-wrap gap-2 items-baseline">
          <span v-if="heroChange" class="tabular-nums balance" :class="heroChange.delta >= 0 ? 'text-pos' : 'text-neg'">
            {{ heroChange.delta >= 0 ? '▲' : '▼' }} {{ usd(Math.abs(heroChange.delta)) }}
            ({{ (heroChange.pct * 100).toFixed(2) }}%)
          </span>
          <span v-if="heroChange" class="text-faint">· PnL{{ heroChange.date ? ` since last investment ${fmtDate(heroChange.date)}` : '' }}</span>
          <span v-if="!activeApp" class="text-faint">· {{ wallets.length }} wallet{{ wallets.length === 1 ? '' : 's' }} · {{ apps.length }} app{{ apps.length === 1 ? '' : 's' }}</span>
          <span v-else class="text-faint">· {{ activeApp.scope }}</span>
        </div>
        <div class="mt-4.5 flex-1 min-h-0 flex">
          <NetWorthChart :series="chartSeries" :markers="chartMarkers" :height="140" class="flex-1"
                         v-model:stables-only="chartStablesOnly" @update:range="chartRange = $event" />
        </div>
      </section>

      <div class="flex flex-col gap-4">
        <section class="bg-surface border border-border rounded-2xl overflow-hidden p-4.5" v-if="allocSegments.length">
          <div class="text-[0.8rem] font-semibold text-muted mb-3 uppercase tracking-[0.04em]">{{ activeApp ? activeApp.name + ' Allocation' : 'Allocation' }}</div>
          <AllocationDonut :segments="allocSegments" />
        </section>

        <section class="bg-surface border border-border rounded-2xl overflow-hidden p-4.5">
          <div class="text-[0.8rem] font-semibold text-muted mb-3 uppercase tracking-[0.04em]">Wallets</div>
          <WalletInput :wallets="wallets" :loading="loading" @add="addWallet" @remove="removeWallet" />
        </section>
      </div>
    </div>

    <ProgressBar v-if="loading" mode="indeterminate" style="height:3px; margin:4px 0 14px" />

    <Tabs v-if="visibleApps.length" v-model:value="activeTab" scrollable class="apps-tabs">
      <TabList>
        <Tab value="__all">All</Tab>
        <Tab v-for="app in visibleApps" :key="app.key" :value="app.key">
          <span class="tab-dot" :style="{ background: app.color }" /> {{ app.name }}
          <span class="tab-amt mono balance">{{ usd(app.total) }}</span>
        </Tab>
      </TabList>
      <TabPanels>
        <TabPanel value="__all">
          <div class="flex items-start gap-4">
            <div v-for="(col, ci) in appColumns" :key="ci" class="flex-1 min-w-0 flex flex-col gap-4">
              <AppSection v-for="app in col" :key="app.key" :app="app" @select="openPosition" />
            </div>
          </div>
        </TabPanel>
        <TabPanel v-for="app in visibleApps" :key="app.key" :value="app.key">
          <div class="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3 mb-4">
            <div v-for="stat in [
                   { label: 'Value', val: usd(analyticsOf(app).value), bal: true },
                   { label: 'Invested', val: analyticsOf(app).invested != null ? usd(analyticsOf(app).invested) : '—', bal: true },
                   { label: 'PnL', val: analyticsOf(app).pnl != null ? usd(analyticsOf(app).pnl) : '—', cls: analyticsOf(app).pnl == null ? '' : analyticsOf(app).pnl >= 0 ? 'text-pos' : 'text-neg', bal: true },
                   { label: 'Earned', val: analyticsOf(app).earned != null ? usd(analyticsOf(app).earned) : '—', cls: analyticsOf(app).earned ? 'text-pos' : '', bal: true },
                   { label: 'Avg APY', val: analyticsOf(app).avgApy != null ? (analyticsOf(app).avgApy * 100).toFixed(2) + '%' : '—', cls: analyticsOf(app).avgApy ? 'text-pos' : '' },
                   { label: 'Positions', val: String(analyticsOf(app).count) },
                 ]" :key="stat.label" class="bg-surface border border-border rounded-xl p-3.5">
              <div class="text-faint text-[0.68rem] uppercase tracking-wider">{{ stat.label }}</div>
              <div class="font-semibold tabular-nums mt-1 text-[0.95rem]" :class="[stat.cls || 'text-text', stat.bal && 'balance']">{{ stat.val }}</div>
            </div>
          </div>
          <AppSection :app="app" @select="openPosition" />
        </TabPanel>
      </TabPanels>
    </Tabs>

    <div v-if="!loading && wallets.length && !apps.length" class="text-center text-muted px-4 py-12.5 text-[0.9rem]">
      <i class="pi pi-inbox block text-[1.6rem] mb-3 opacity-50" /> No tracked positions found for these wallets.
    </div>
    <div v-else-if="!wallets.length" class="text-center text-muted px-4 py-12.5 text-[0.9rem]">
      <i class="pi pi-wallet block text-[1.6rem] mb-3 opacity-50" /> Add a wallet to track Kamino, Beefy, EigenLayer, Tron, Cardano, Cosmos &amp; Polkadot.
    </div>
    </template>

    <template v-else-if="activePage === 'performance'">
      <!-- Portfolio health -->
      <section v-if="portfolioHealth.score != null" class="bg-surface border border-border rounded-2xl overflow-hidden p-4.5 mb-4">
        <div class="text-[0.8rem] font-semibold text-muted mb-3 uppercase tracking-[0.04em]">🩺 Portfolio health</div>
        <p class="text-[0.76rem] text-faint mb-4 leading-relaxed">
          A 0–100 score blending four signals: <span class="text-text">profitability</span> (total PnL %, 35%),
          <span class="text-text">win rate</span> (share of positions in profit, 20%),
          <span class="text-text">diversification</span> (how evenly capital is spread across apps, 25%) and
          <span class="text-text">yield</span> (weighted average APY, 20%). 80+ is Excellent, 60+ Healthy, 40+ Fair, 20+ Fragile, below that At risk.
        </p>
        <div class="flex items-center gap-5 flex-wrap">
          <div class="flex items-center gap-4">
            <div class="relative w-20 h-20 shrink-0 rounded-full grid place-items-center"
                 :style="{ background: `conic-gradient(${portfolioHealth.color} ${portfolioHealth.score * 3.6}deg, var(--surface-2) 0deg)` }">
              <div class="absolute inset-1.5 rounded-full bg-surface grid place-items-center">
                <span class="text-[1.3rem] font-bold tabular-nums leading-none" :style="{ color: portfolioHealth.color }">{{ portfolioHealth.score }}</span>
              </div>
            </div>
            <div>
              <div class="text-[1.1rem] font-bold" :style="{ color: portfolioHealth.color }">{{ portfolioHealth.grade }}</div>
              <div class="text-[0.76rem] text-faint">Score out of 100</div>
            </div>
          </div>
          <div class="flex-1 min-w-60 grid grid-cols-1 sm:grid-cols-2 gap-x-8 gap-y-2.5">
            <div v-for="c in portfolioHealth.comps" :key="c.key">
              <div class="flex items-baseline justify-between gap-2">
                <span class="text-[0.82rem] text-text">{{ c.label }}</span>
                <span class="text-[0.76rem] text-faint tabular-nums">{{ c.detail }}</span>
              </div>
              <div class="mt-1 h-1.5 rounded-full bg-surface2 overflow-hidden">
                <div class="h-full rounded-full" :style="{ width: c.score + '%', background: c.score >= 60 ? 'var(--green)' : c.score >= 40 ? '#f0b90b' : 'var(--red)' }" />
              </div>
            </div>
          </div>
        </div>

        <!-- Rebalancing suggestions -->
        <div v-if="healthSuggestions.length" class="mt-4 pt-4 border-t border-border">
          <div class="text-[0.74rem] font-semibold text-muted mb-2.5 uppercase tracking-[0.04em]">💡 Suggestions to improve</div>
          <div class="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            <div v-for="t in healthSuggestions" :key="t.key" class="flex gap-3 bg-surface2 rounded-xl p-3">
              <i :class="t.icon" class="text-[0.95rem] text-accent mt-0.5 shrink-0" />
              <div class="min-w-0">
                <div class="flex items-baseline justify-between gap-2">
                  <span class="text-[0.84rem] font-semibold text-text">{{ t.title }}</span>
                  <span v-if="t.gain > 0" class="text-[0.72rem] font-semibold text-pos tabular-nums shrink-0">+{{ t.gain }} pts</span>
                </div>
                <div class="text-[0.76rem] text-faint leading-relaxed mt-0.5">{{ t.text }}</div>
              </div>
            </div>
          </div>
        </div>
        <div v-else class="mt-4 pt-4 border-t border-border text-[0.8rem] text-pos flex items-center gap-2">
          ✅ Well balanced — no rebalancing needed right now.
        </div>
      </section>

      <!-- Market signals: Fear & Greed + momentum-derived suggestions -->
      <section v-if="fearGreedSignal || marketSignals.length" class="bg-surface border border-border rounded-2xl overflow-hidden p-4.5 mb-4">
        <div class="text-[0.8rem] font-semibold text-muted mb-3 uppercase tracking-[0.04em]">📡 Market signals</div>

        <div v-if="fearGreedSignal" class="flex items-center gap-4 mb-4">
          <div class="relative w-16 h-16 shrink-0 rounded-full grid place-items-center"
               :style="{ background: `conic-gradient(${fearGreedSignal.tone === 'neg' ? 'var(--red)' : fearGreedSignal.tone === 'pos' ? 'var(--green)' : '#f0b90b'} ${fearGreedSignal.value * 3.6}deg, var(--surface-2) 0deg)` }">
            <div class="absolute inset-1.5 rounded-full bg-surface grid place-items-center">
              <span class="text-[1.05rem] font-bold tabular-nums leading-none">{{ fearGreedSignal.value }}</span>
            </div>
          </div>
          <div class="min-w-0">
            <div class="text-[0.92rem] font-semibold text-text">
              {{ fearGreedSignal.emoji }} Fear &amp; Greed: {{ fearGreedSignal.label }}
              <span v-if="fearGreedSignal.prev != null" class="text-[0.74rem] text-faint font-normal">(was {{ fearGreedSignal.prev }} yesterday)</span>
            </div>
            <div class="text-[0.78rem] text-faint leading-relaxed mt-0.5">{{ fearGreedSignal.text }}</div>
          </div>
        </div>

        <div v-if="marketSignals.length" class="grid grid-cols-1 md:grid-cols-2 gap-2.5" :class="{ 'pt-4 border-t border-border': fearGreedSignal }">
          <div v-for="sig in marketSignals" :key="sig.key" class="flex gap-3 bg-surface2 rounded-xl p-3">
            <i class="text-[0.95rem] mt-0.5 shrink-0" :class="[sig.icon, sig.tone === 'neg' ? 'text-neg' : 'text-pos']" />
            <div class="min-w-0">
              <div class="text-[0.84rem] font-semibold text-text">{{ sig.title }}</div>
              <div class="text-[0.76rem] text-faint leading-relaxed mt-0.5">{{ sig.text }}</div>
            </div>
          </div>
        </div>
        <div v-else-if="fearGreedSignal" class="text-[0.78rem] text-faint pt-4 border-t border-border">
          No notable price-momentum signals on your holdings right now.
        </div>
      </section>

      <!-- Summary stat cards -->
      <div class="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-8 gap-3 mb-4">
        <div v-for="stat in [
               { label: 'Net worth', val: usd(perfSummary.value), cls: 'text-text', bal: true },
               { label: 'Invested', val: perfSummary.invested != null ? usd(perfSummary.invested) : '—', cls: 'text-text', bal: true },
               { label: 'Total PnL', val: (perfSummary.pnl >= 0 ? '+' : '') + usd(perfSummary.pnl), sub: perfSummary.pct != null ? ((perfSummary.pct >= 0 ? '+' : '') + (perfSummary.pct * 100).toFixed(2) + '%') : null, cls: perfSummary.pnl >= 0 ? 'text-pos' : 'text-neg', bal: true },
               { label: 'Yield earned', val: perfSummary.earned != null ? usd(perfSummary.earned) : '—', cls: perfSummary.earned ? 'text-pos' : 'text-text', bal: true },
               { label: 'Avg APY', val: perfSummary.avgApy != null ? (perfSummary.avgApy * 100).toFixed(2) + '%' : '—', cls: perfSummary.avgApy ? 'text-pos' : 'text-text' },
               { label: 'Positions', val: String(perfSummary.positions), cls: 'text-text' },
               { label: 'Win rate', val: perfSummary.winRate != null ? (perfSummary.winRate * 100).toFixed(0) + '%' : '—', sub: perfSummary.winCount + ' / ' + perfSummary.lossCount + ' W/L', cls: 'text-text' },
               { label: 'Best / Worst', val: perfSummary.best ? ((perfSummary.best.pnl >= 0 ? '+' : '') + usd(perfSummary.best.pnl)) : '—', sub: perfSummary.worst ? (usd(perfSummary.worst.pnl)) : null, cls: 'text-pos', subCls: 'text-neg', bal: true },
             ]" :key="stat.label" class="bg-surface border border-border rounded-xl p-3.5">
          <div class="text-faint text-[0.68rem] uppercase tracking-wider">{{ stat.label }}</div>
          <div class="font-semibold tabular-nums mt-1 text-[1.05rem]" :class="[stat.cls, stat.bal && 'balance']">{{ stat.val }}</div>
          <div v-if="stat.sub" class="text-[0.72rem] tabular-nums mt-0.5" :class="[stat.subCls || stat.cls, stat.bal && 'balance']">{{ stat.sub }}</div>
        </div>
      </div>

      <!-- Risk & drawdown -->
      <section v-if="riskMetrics" class="bg-surface border border-border rounded-2xl overflow-hidden p-4.5 mb-4">
        <div class="text-[0.8rem] font-semibold text-muted mb-1 uppercase tracking-[0.04em]">📉 Risk &amp; drawdown</div>
        <p class="text-[0.74rem] text-faint mb-3 leading-relaxed">
          Measured on your net-worth curve over the selected range ({{ chartRange }}). Drawdown is the drop from the peak; volatility and the return/risk ratio annualize daily swings.
        </p>
        <div class="grid grid-cols-2 md:grid-cols-5 gap-3">
          <div v-for="stat in [
                 { label: 'From peak', val: (riskMetrics.curDD * 100).toFixed(1) + '%', cls: riskMetrics.curDD < 0 ? 'text-neg' : 'text-pos' },
                 { label: 'Max drawdown', val: (riskMetrics.maxDD * 100).toFixed(1) + '%', cls: 'text-neg' },
                 { label: 'Return (' + chartRange + ')', val: riskMetrics.ret != null ? ((riskMetrics.ret >= 0 ? '+' : '') + (riskMetrics.ret * 100).toFixed(1) + '%') : '—', cls: (riskMetrics.ret ?? 0) >= 0 ? 'text-pos' : 'text-neg' },
                 { label: 'Volatility (ann.)', val: (riskMetrics.annVol * 100).toFixed(0) + '%', cls: 'text-text' },
                 { label: 'Return / risk', val: riskMetrics.sharpe != null ? riskMetrics.sharpe.toFixed(2) : '—', cls: (riskMetrics.sharpe ?? 0) >= 1 ? 'text-pos' : (riskMetrics.sharpe ?? 0) >= 0 ? 'text-text' : 'text-neg' },
               ]" :key="stat.label" class="bg-surface2 rounded-xl p-3">
            <div class="text-faint text-[0.66rem] uppercase tracking-wider">{{ stat.label }}</div>
            <div class="font-semibold tabular-nums mt-1 text-[1rem]" :class="stat.cls">{{ stat.val }}</div>
          </div>
        </div>

        <div v-if="benchmark" class="mt-4 pt-4 border-t border-border">
          <div class="text-[0.72rem] font-semibold text-faint mb-2 uppercase tracking-wider">vs. just holding ({{ chartRange }})</div>
          <div class="flex flex-wrap gap-x-8 gap-y-2">
            <div class="tabular-nums">
              <span class="text-[0.78rem] text-muted">Portfolio </span>
              <span class="text-[0.92rem] font-semibold" :class="benchmark.port >= 0 ? 'text-pos' : 'text-neg'">{{ benchmark.port >= 0 ? '+' : '' }}{{ (benchmark.port * 100).toFixed(1) }}%</span>
            </div>
            <div v-for="b in benchmark.rows" :key="b.id" class="tabular-nums">
              <span class="text-[0.78rem] text-muted">{{ b.label }} </span>
              <span class="text-[0.92rem]" :class="b.ret >= 0 ? 'text-pos' : 'text-neg'">{{ b.ret >= 0 ? '+' : '' }}{{ (b.ret * 100).toFixed(1) }}%</span>
              <span class="text-[0.74rem] ml-1.5" :class="b.diff >= 0 ? 'text-pos' : 'text-neg'">({{ b.diff >= 0 ? '+' : '' }}{{ (b.diff * 100).toFixed(1) }}% vs you)</span>
            </div>
          </div>
        </div>
      </section>

      <!-- Exposure: stablecoin split, by asset, by chain -->
      <section v-if="assetExposure.rows.length" class="bg-surface border border-border rounded-2xl overflow-hidden p-4.5 mb-4">
        <div class="flex items-baseline justify-between gap-3 mb-3 flex-wrap">
          <div class="text-[0.8rem] font-semibold text-muted uppercase tracking-[0.04em]">🧩 Exposure</div>
          <div class="text-[0.8rem] tabular-nums text-faint">
            <span class="text-text font-semibold">{{ (assetExposure.stableShare * 100).toFixed(0) }}%</span> stablecoins
            <span class="text-faint">· <span class="balance">{{ usd(assetExposure.stableVal) }}</span> dry powder</span>
          </div>
        </div>
        <div class="flex h-2.5 rounded-full overflow-hidden mb-4 bg-surface2">
          <div class="h-full bg-pos" :style="{ width: (assetExposure.stableShare * 100) + '%' }" :title="`Stablecoins ${(assetExposure.stableShare * 100).toFixed(0)}%`" />
          <div class="h-full" style="background: var(--accent)" :style="{ width: ((1 - assetExposure.stableShare) * 100) + '%' }" :title="`Volatile ${((1 - assetExposure.stableShare) * 100).toFixed(0)}%`" />
        </div>
        <div class="grid grid-cols-1 lg:grid-cols-2 gap-x-8 gap-y-4">
          <div>
            <div class="text-[0.72rem] font-semibold text-faint mb-2 uppercase tracking-wider">By asset</div>
            <div class="flex flex-col">
              <div v-for="r in assetExposure.top" :key="r.symbol" class="flex items-center justify-between gap-3 py-1.5 border-t border-border first:border-t-0">
                <span class="text-[0.86rem] text-text truncate">{{ r.symbol }}<span v-if="r.stable" class="text-[0.68rem] text-pos ml-1.5">stable</span></span>
                <div class="text-right tabular-nums shrink-0">
                  <span class="text-[0.86rem] text-text balance">{{ usd(r.value) }}</span>
                  <span class="text-[0.72rem] text-faint ml-2">{{ (r.share * 100).toFixed(1) }}%</span>
                </div>
              </div>
            </div>
          </div>
          <div>
            <div class="text-[0.72rem] font-semibold text-faint mb-2 uppercase tracking-wider">By chain</div>
            <div class="flex flex-col">
              <div v-for="c in chainExposure" :key="c.chain" class="flex items-center justify-between gap-3 py-1.5 border-t border-border first:border-t-0">
                <span class="text-[0.86rem] text-text truncate">{{ c.chain }}</span>
                <div class="text-right tabular-nums shrink-0">
                  <span class="text-[0.86rem] text-text balance">{{ usd(c.value) }}</span>
                  <span class="text-[0.72rem] text-faint ml-2">{{ (c.share * 100).toFixed(1) }}%</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      <!-- Projected yield income -->
      <section v-if="yieldProjection.annual > 0" class="bg-surface border border-border rounded-2xl overflow-hidden p-4.5 mb-4">
        <div class="flex items-baseline justify-between gap-3 mb-3 flex-wrap">
          <div class="text-[0.8rem] font-semibold text-muted uppercase tracking-[0.04em]">💰 Projected yield income</div>
          <div v-if="yieldProjection.yearsToRecoup != null" class="text-[0.8rem] tabular-nums text-faint">
            Recoups the <span class="text-neg font-semibold balance">{{ usd(yieldProjection.gap) }}</span> loss in
            <span class="text-text font-semibold">~{{ yieldProjection.yearsToRecoup.toFixed(1) }} yrs</span>
            <span class="text-faint"> · {{ (yieldProjection.coversPerYear * 100).toFixed(0) }}%/yr</span>
          </div>
        </div>
        <div class="grid grid-cols-2 md:grid-cols-4 gap-3 mb-4">
          <div v-for="stat in [
                 { label: 'Annual', val: usd(yieldProjection.annual), bal: true },
                 { label: 'Monthly', val: usd(yieldProjection.monthly), bal: true },
                 { label: 'Daily', val: usd(yieldProjection.daily), bal: true },
                 { label: 'Yield on net worth', val: yieldProjection.onNetWorth != null ? (yieldProjection.onNetWorth * 100).toFixed(2) + '%' : '—' },
               ]" :key="stat.label" class="bg-surface2 rounded-xl p-3">
            <div class="text-faint text-[0.66rem] uppercase tracking-wider">{{ stat.label }}</div>
            <div class="font-semibold tabular-nums mt-1 text-[1rem] text-pos" :class="stat.bal && 'balance'">{{ stat.val }}</div>
          </div>
        </div>
        <div class="text-[0.72rem] font-semibold text-faint mb-2 uppercase tracking-wider">Top earners</div>
        <div class="grid grid-cols-1 md:grid-cols-2 gap-x-8">
          <div v-for="r in yieldProjection.rows" :key="r.key" class="flex items-center justify-between gap-3 py-1.5 border-t border-border">
            <div class="flex items-center gap-2 min-w-0">
              <span class="inline-block w-1.5 h-1.5 rounded-full shrink-0" :style="{ background: r.color }" />
              <span class="text-[0.86rem] text-text truncate">{{ r.title }}</span>
              <span class="text-[0.72rem] text-pos shrink-0">{{ (r.apy * 100).toFixed(1) }}%</span>
            </div>
            <span class="text-[0.86rem] text-pos tabular-nums shrink-0"><span class="balance">{{ usd(r.income) }}</span>/yr</span>
          </div>
        </div>
      </section>

      <!-- Per-app PnL breakdown -->
      <section v-if="perfSummary.byApp.length" class="bg-surface border border-border rounded-2xl overflow-hidden p-4.5 mb-4">
        <div class="text-[0.8rem] font-semibold text-muted mb-3 uppercase tracking-[0.04em]">🗂️ By app</div>
        <div class="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-x-8">
          <div v-for="a in perfSummary.byApp" :key="a.key" class="flex items-center justify-between gap-3 py-1.5 border-t border-border">
            <div class="flex items-center gap-2 min-w-0">
              <span class="inline-block w-2 h-2 rounded-full shrink-0" :style="{ background: a.color }" />
              <span class="text-[0.86rem] text-text truncate">{{ a.name }}</span>
            </div>
            <div class="text-right tabular-nums shrink-0">
              <span class="text-[0.86rem] balance" :class="a.pnl >= 0 ? 'text-pos' : 'text-neg'">{{ a.pnl >= 0 ? '+' : '' }}{{ usd(a.pnl) }}</span>
              <span v-if="a.pct != null" class="text-[0.72rem] text-faint ml-2">{{ a.pct >= 0 ? '+' : '' }}{{ (a.pct * 100).toFixed(1) }}%</span>
            </div>
          </div>
        </div>
      </section>

      <!-- Biggest movers by % -->
      <div v-if="topGainersPct.length || topLosersPct.length" class="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start mb-4">
        <section v-if="topGainersPct.length" class="bg-surface border border-border rounded-2xl overflow-hidden p-4.5">
          <div class="text-[0.8rem] font-semibold text-muted mb-3 uppercase tracking-[0.04em]">📈 Top gainers %</div>
          <div class="flex flex-col">
            <div v-for="r in topGainersPct" :key="r.key" class="flex items-center justify-between gap-3 py-1.5 border-t border-border first:border-t-0">
              <div class="flex items-center gap-2 min-w-0">
                <span class="inline-block w-1.5 h-1.5 rounded-full shrink-0" :style="{ background: r.color }" />
                <span class="text-[0.86rem] text-text truncate">{{ r.title }}</span>
              </div>
              <span class="text-[0.86rem] text-pos tabular-nums shrink-0">+{{ (r.pct * 100).toFixed(1) }}%</span>
            </div>
          </div>
        </section>
        <section v-if="topLosersPct.length" class="bg-surface border border-border rounded-2xl overflow-hidden p-4.5">
          <div class="text-[0.8rem] font-semibold text-muted mb-3 uppercase tracking-[0.04em]">📉 Top losers %</div>
          <div class="flex flex-col">
            <div v-for="r in topLosersPct" :key="r.key" class="flex items-center justify-between gap-3 py-1.5 border-t border-border first:border-t-0">
              <div class="flex items-center gap-2 min-w-0">
                <span class="inline-block w-1.5 h-1.5 rounded-full shrink-0" :style="{ background: r.color }" />
                <span class="text-[0.86rem] text-text truncate">{{ r.title }}</span>
              </div>
              <span class="text-[0.86rem] text-neg tabular-nums shrink-0">{{ (r.pct * 100).toFixed(1) }}%</span>
            </div>
          </div>
        </section>
      </div>

      <!-- Recovery: what's needed to break even -->
      <section v-if="recovery.rows.length" class="bg-surface border border-border rounded-2xl overflow-hidden p-4.5 mb-4">
        <div class="flex items-baseline justify-between gap-3 mb-3 flex-wrap">
          <div class="text-[0.8rem] font-semibold text-muted uppercase tracking-[0.04em]">🩹 Recovery to break even</div>
          <div class="text-[0.8rem] tabular-nums">
            <span class="text-faint">Need </span><span class="text-neg font-semibold balance">{{ usd(recovery.totalGap) }}</span>
            <span v-if="recovery.portfolioGainPct != null" class="text-faint"> · +{{ (recovery.portfolioGainPct * 100).toFixed(1) }}% on net worth</span>
          </div>
        </div>
        <p class="text-[0.76rem] text-faint mb-3 leading-relaxed">
          A loss needs a larger gain to recover: down 20% requires +25%, down 50% requires +100%. The
          <span class="text-pos">+%</span> below is the gain each position must make from its current value to return to break-even; the bar shows how much of the way back it already is.
        </p>
        <div class="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-x-8">
          <div v-for="r in recovery.rows" :key="r.key" class="py-2 border-t border-border">
            <div class="flex items-center justify-between gap-3">
              <div class="flex items-center gap-2 min-w-0">
                <span class="inline-block w-1.5 h-1.5 rounded-full shrink-0" :style="{ background: r.color }" />
                <span class="text-[0.86rem] text-text truncate">{{ r.title }}</span>
                <span class="text-[0.72rem] text-faint shrink-0">{{ r.app }}</span>
              </div>
              <div class="text-right tabular-nums shrink-0">
                <span class="text-[0.86rem] text-neg balance">{{ usd(r.gap) }}</span>
                <span v-if="r.gainPct != null" class="text-[0.78rem] text-pos ml-2">+{{ (r.gainPct * 100).toFixed(1) }}%</span>
              </div>
            </div>
            <div v-if="r.gainPct != null" class="mt-1.5 h-1 rounded-full bg-surface2 overflow-hidden">
              <div class="h-full rounded-full bg-pos" :style="{ width: Math.min(100, (1 / (1 + r.gainPct)) * 100) + '%' }" />
            </div>
          </div>
        </div>
      </section>

      <section class="bg-surface border border-border rounded-2xl overflow-hidden p-4.5 mb-4">
          <div class="text-[0.8rem] font-semibold text-muted mb-3 uppercase tracking-[0.04em]">🏆 Winners</div>
          <div v-if="winners.length" class="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-x-8">
            <div v-for="w in winners" :key="w.key" class="flex items-center justify-between gap-3 py-1.5 border-t border-border">
              <div class="min-w-0">
                <div class="text-[0.86rem] text-text truncate">{{ w.title }}</div>
                <div class="text-[0.72rem] text-faint flex items-center gap-1.5">
                  <span class="inline-block w-1.5 h-1.5 rounded-full" :style="{ background: w.color }" />{{ w.app }}
                </div>
              </div>
              <div class="text-right tabular-nums shrink-0">
                <div class="text-[0.86rem] text-pos balance">+{{ usd(w.pnl) }}</div>
                <div v-if="w.pct != null" class="text-[0.72rem] text-faint">+{{ (w.pct * 100).toFixed(1) }}%</div>
              </div>
            </div>
          </div>
          <div v-else class="text-muted text-[0.85rem] py-4">No winning positions yet.</div>
        </section>

      <section class="bg-surface border border-border rounded-2xl overflow-hidden p-4.5 mb-4">
          <div class="text-[0.8rem] font-semibold text-muted mb-3 uppercase tracking-[0.04em]">🔻 Losers</div>
          <div v-if="losers.length" class="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-x-8">
            <div v-for="l in losers" :key="l.key" class="flex items-center justify-between gap-3 py-1.5 border-t border-border">
              <div class="min-w-0">
                <div class="text-[0.86rem] text-text truncate">{{ l.title }}</div>
                <div class="text-[0.72rem] text-faint flex items-center gap-1.5">
                  <span class="inline-block w-1.5 h-1.5 rounded-full" :style="{ background: l.color }" />{{ l.app }}
                </div>
              </div>
              <div class="text-right tabular-nums shrink-0">
                <div class="text-[0.86rem] text-neg balance">{{ usd(l.pnl) }}</div>
                <div v-if="l.pct != null" class="text-[0.72rem] text-faint">{{ (l.pct * 100).toFixed(1) }}%</div>
              </div>
            </div>
          </div>
          <div v-else class="text-muted text-[0.85rem] py-4">No losing positions.</div>
        </section>
    </template>
  </div>
</template>
