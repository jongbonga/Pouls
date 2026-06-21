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
const chartRange = ref('1Y') // selected graph range, drives range-based PnL
const RANGE_DAYS = { '1M': 30, '3M': 90, '6M': 180, '1Y': 365 }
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
  kamino: { name: 'Kamino', scope: 'Solana · Lending & Vaults', color: '#a78bfa', initials: 'K', logo: PROTO('kamino'), chainLabel: 'Solana', chainColor: '#14f195' },
  beefy: { name: 'Beefy', color: '#5fb87a', initials: 'B', logo: PROTO('beefy') },
  eigen: { name: 'EigenLayer', scope: 'Ethereum · Restaking', color: '#8a7cff', initials: 'E', logo: CHAIN('ethereum'), chainLabel: 'Ethereum', chainColor: '#627eea' },
  yala: { name: 'Yala', scope: 'Ethereum · YU Pool', color: '#3ad07f', initials: 'Y', logo: PROTO('yala'), chainLabel: 'Ethereum', chainColor: '#627eea' },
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
  ensureAssetPrices(Object.keys(buildExposures(null)).filter((k) => k !== 'stable' && k !== 'flat'))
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
  return computeSeries(buildExposures(scope), assetPrices.value)
})

// Current USD exposure per priced asset (CoinGecko id / 'stable' / 'flat').
// scopeKey limits it to one app; null = whole portfolio.
function buildExposures(scopeKey) {
  const exp = {}
  const add = (id, u) => { if (u > 0) exp[id] = (exp[id] || 0) + u }
  const groups = scopeKey ? (data.value[scopeKey] ? [data.value[scopeKey]] : []) : Object.values(data.value)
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

function mapRow(key, p) {
  const meta = APP_META[key]
  if (key === 'kamino') {
    const assetAmount = p.deposits?.[0]?.amount
    const investedToken = p.invested != null && p.netValue > 0 && assetAmount ? (p.invested * assetAmount) / p.netValue : null
    const tokenPrice = assetAmount ? p.netValue / assetAmount : 0
    return { title: p.name, subtitle: p.label, chainLabel: meta.chainLabel, chainColor: meta.chainColor, icon: initialsOf(p.name), assetSymbol: p.interestSymbol, assetSymbols: p.interestSymbol ? [p.interestSymbol] : [],
      value: p.netValue, apy: p.apy, invested: p.invested, pnl: p.pnl, investedToken, investedSymbol: p.interestSymbol, tokenPrice,
      yieldUsd: p.interestUsd, yieldToken: p.interestToken, yieldSymbol: p.interestSymbol }
  }
  if (key === 'beefy') {
    return { title: p.name, subtitle: `${p.kind} · ${p.platform}`, chainLabel: p.chain, chainColor: p.chainColor, icon: initialsOf(p.name), assetSymbol: p.assets?.[0], assetSymbols: p.assets || [], pair: p.pair,
      value: p.usd, apy: p.apy, invested: p.invested, pnl: p.pnl, yieldUsd: p.yieldUsd }
  }
  // token-style protocols (eigen, tron, cardano, cosmos, polkadot, wallets)
  const subtitle = p.kind || (p.subtitle ? p.subtitle.split('·').pop().trim() : '')
  const sym = p.amountSymbol || p.symbol
  return { title: p.label || p.title || p.symbol, subtitle, chainLabel: p.chainLabel || meta.chainLabel, chainColor: p.chainColor || meta.chainColor,
    icon: initialsOf(sym || p.title), assetSymbol: sym, assetSymbols: sym ? [sym] : [], value: p.value ?? p.usd, amount: p.amount, amountSymbol: sym,
    invested: p.invested, pnl: p.pnl }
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
const chartMarkers = computed(() =>
  activeTab.value === '__all'
    ? events.value
    : events.value.filter((e) => e.app === APP_META[activeTab.value]?.name),
)

const chartSeries = computed(() => {
  // Dense daily curve from historical prices when available.
  if (historySeries.value.length >= 2) return historySeries.value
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
      <PortfolioBar style="flex:1" />
      <CurrencySelect />
      <span class="relative inline-flex">
        <Button icon="pi pi-bell" text rounded aria-label="Alerts" @click="(e) => alertsRef.toggle(e)" />
        <span v-if="errors.length" class="absolute top-0.5 right-0.5 min-w-3.75 h-3.75 px-1 rounded-full bg-neg text-white text-[0.6rem] font-bold grid place-items-center pointer-events-none">{{ errors.length }}</span>
      </span>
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

    <div class="grid grid-cols-[1.5fr_1fr] max-[980px]:grid-cols-1 gap-4 mb-5.5">
      <section class="bg-surface border border-border rounded-2xl overflow-hidden px-4 sm:px-6 py-5 sm:py-5.5 flex flex-col">
        <div class="text-muted text-[0.82rem] mb-1.5">{{ heroLabel }}</div>
        <div class="text-[2rem] sm:text-[2.9rem] font-bold tracking-[-0.03em] leading-none tabular-nums break-all">
          {{ heroParts.dollars }}<span v-if="heroParts.cents" class="text-faint">.{{ heroParts.cents }}</span>
        </div>
        <div class="text-muted text-[0.84rem] mt-2.5 flex flex-wrap gap-2 items-baseline">
          <span v-if="heroChange" class="tabular-nums" :class="heroChange.delta >= 0 ? 'text-pos' : 'text-neg'">
            {{ heroChange.delta >= 0 ? '▲' : '▼' }} {{ usd(Math.abs(heroChange.delta)) }}
            ({{ (heroChange.pct * 100).toFixed(2) }}%)
          </span>
          <span v-if="heroChange" class="text-faint">· PnL{{ heroChange.date ? ` since last investment ${fmtDate(heroChange.date)}` : '' }}</span>
          <span v-if="!activeApp" class="text-faint">· {{ wallets.length }} wallet{{ wallets.length === 1 ? '' : 's' }} · {{ apps.length }} app{{ apps.length === 1 ? '' : 's' }}</span>
          <span v-else class="text-faint">· {{ activeApp.scope }}</span>
        </div>
        <div class="mt-4.5 flex-1 min-h-0 flex">
          <NetWorthChart :series="chartSeries" :markers="chartMarkers" :height="140" class="flex-1" @update:range="chartRange = $event" />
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

    <div v-if="apps.length" class="flex mb-3">
      <div class="inline-flex gap-0.5 bg-surface2 rounded-lg p-0.5">
        <button v-for="m in [['all', 'All'], ['defi', 'DeFi'], ['assets', 'Assets']]" :key="m[0]"
                class="text-[0.78rem] font-semibold px-3.5 py-1 rounded-md cursor-pointer border-none"
                :class="viewMode === m[0] ? 'bg-[rgba(125,125,125,0.18)] text-text' : 'bg-transparent text-muted'"
                @click="viewMode = m[0]">{{ m[1] }}</button>
      </div>
    </div>

    <Tabs v-if="visibleApps.length" v-model:value="activeTab" scrollable class="apps-tabs">
      <TabList>
        <Tab value="__all">All</Tab>
        <Tab v-for="app in visibleApps" :key="app.key" :value="app.key">
          <span class="tab-dot" :style="{ background: app.color }" /> {{ app.name }}
          <span class="tab-amt mono">{{ usd(app.total) }}</span>
        </Tab>
      </TabList>
      <TabPanels>
        <TabPanel value="__all">
          <div class="flex items-start gap-4">
            <div v-for="(col, ci) in appColumns" :key="ci" class="flex-1 min-w-0 flex flex-col gap-4">
              <AppSection v-for="app in col" :key="app.key" :app="app" />
            </div>
          </div>
        </TabPanel>
        <TabPanel v-for="app in visibleApps" :key="app.key" :value="app.key">
          <div class="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3 mb-4">
            <div v-for="stat in [
                   { label: 'Value', val: usd(analyticsOf(app).value) },
                   { label: 'Invested', val: analyticsOf(app).invested != null ? usd(analyticsOf(app).invested) : '—' },
                   { label: 'PnL', val: analyticsOf(app).pnl != null ? usd(analyticsOf(app).pnl) : '—', cls: analyticsOf(app).pnl == null ? '' : analyticsOf(app).pnl >= 0 ? 'text-pos' : 'text-neg' },
                   { label: 'Earned', val: analyticsOf(app).earned != null ? usd(analyticsOf(app).earned) : '—', cls: analyticsOf(app).earned ? 'text-pos' : '' },
                   { label: 'Avg APY', val: analyticsOf(app).avgApy != null ? (analyticsOf(app).avgApy * 100).toFixed(2) + '%' : '—', cls: analyticsOf(app).avgApy ? 'text-pos' : '' },
                   { label: 'Positions', val: String(analyticsOf(app).count) },
                 ]" :key="stat.label" class="bg-surface border border-border rounded-xl p-3.5">
              <div class="text-faint text-[0.68rem] uppercase tracking-wider">{{ stat.label }}</div>
              <div class="font-semibold tabular-nums mt-1 text-[0.95rem]" :class="stat.cls || 'text-text'">{{ stat.val }}</div>
            </div>
          </div>
          <AppSection :app="app" />
        </TabPanel>
      </TabPanels>
    </Tabs>

    <div v-if="!loading && wallets.length && !apps.length" class="text-center text-muted px-4 py-12.5 text-[0.9rem]">
      <i class="pi pi-inbox block text-[1.6rem] mb-3 opacity-50" /> No tracked positions found for these wallets.
    </div>
    <div v-else-if="!wallets.length" class="text-center text-muted px-4 py-12.5 text-[0.9rem]">
      <i class="pi pi-wallet block text-[1.6rem] mb-3 opacity-50" /> Add a wallet to track Kamino, Beefy, EigenLayer, Tron, Cardano, Cosmos &amp; Polkadot.
    </div>
  </div>
</template>
