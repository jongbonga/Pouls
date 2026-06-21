import { defineStore } from 'pinia'

const KEY = 'tracker-portfolios-v1'

const newId = () =>
  (globalThis.crypto?.randomUUID?.() || `p_${Math.random().toString(36).slice(2)}`)

function loadState() {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) || 'null')
    if (saved?.portfolios?.length) {
      return {
        portfolios: saved.portfolios,
        activeId: saved.activeId && saved.portfolios.some((p) => p.id === saved.activeId)
          ? saved.activeId
          : saved.portfolios[0].id,
        history: saved.history || {},
        baselines: saved.baselines || {},
      }
    }
  } catch {}
  const first = { id: newId(), name: 'My Portfolio', wallets: [] }
  return { portfolios: [first], activeId: first.id, history: {}, baselines: {} }
}

export const usePortfolioStore = defineStore('portfolio', {
  state: () => loadState(),

  getters: {
    active: (s) => s.portfolios.find((p) => p.id === s.activeId) || s.portfolios[0],
    wallets() {
      return this.active.wallets
    },
    series() {
      return this.history[this.activeId] || []
    },
    baselineMap() {
      return this.baselines[this.activeId] || {}
    },
  },

  actions: {
    persist() {
      localStorage.setItem(KEY, JSON.stringify({ portfolios: this.portfolios, activeId: this.activeId, history: this.history }))
    },
    addWallet(wallet) {
      if (this.active.wallets.some((w) => w.address.toLowerCase() === wallet.address.toLowerCase())) return
      this.active.wallets.push(wallet)
      this.persist()
    },
    removeWallet(address) {
      this.active.wallets = this.active.wallets.filter((w) => w.address !== address)
      this.persist()
    },
    rename(name) {
      const n = (name || '').trim()
      if (n) this.active.name = n
      this.persist()
    },
    createPortfolio(name) {
      const p = { id: newId(), name: (name || '').trim() || 'New Portfolio', wallets: [] }
      this.portfolios.push(p)
      this.activeId = p.id
      this.persist()
    },
    deletePortfolio(id) {
      if (this.portfolios.length <= 1) return
      this.portfolios = this.portfolios.filter((p) => p.id !== id)
      if (this.activeId === id) this.activeId = this.portfolios[0].id
      this.persist()
    },
    setActive(id) {
      this.activeId = id
      this.persist()
    },
    // Append a net-worth datapoint for the active portfolio. Used to build the
    // performance graph and 24h change over time (no historical API needed).
    recordSnapshot(total, ts) {
      if (!this.history[this.activeId]) this.history[this.activeId] = []
      const series = this.history[this.activeId]
      const last = series[series.length - 1]
      // De-dupe rapid reloads: replace the last point if it's < 2 min old.
      if (last && ts - last.t < 120000) last.total = total
      else series.push({ t: ts, total })
      if (series.length > 720) series.splice(0, series.length - 720)
      this.persist()
    },
  },
})
