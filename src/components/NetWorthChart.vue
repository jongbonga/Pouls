<script setup>
import { ref, computed, onMounted, onBeforeUnmount, watch } from 'vue'
import { createChart, BaselineSeries, CrosshairMode, LineStyle } from 'lightweight-charts'
import { useTheme } from '../composables/useTheme.js'
import { usd, token, usdCompact, chainLogo } from '../lib/format.js'
import { currency } from '../lib/currency.js'

const props = defineProps({
  series: { type: Array, default: () => [] },   // [{ t, total }]
  markers: { type: Array, default: () => [] },  // enriched investment events
  height: { type: Number, default: 170 },
  stablesOnly: { type: Boolean, default: false }, // filter: stablecoin value only
})
const emit = defineEmits(['update:range', 'update:stablesOnly'])

const { isDark } = useTheme()
const el = ref(null)
const tooltip = ref(null)
const avg = ref(0)
const eventBadges = ref([]) // HTML icon badges positioned over the chart
let chart, series, ro

const RANGES = [
  { key: '1D', s: 1 * 86400 },
  { key: '1W', s: 7 * 86400 },
  { key: '1M', s: 30 * 86400 },
  { key: '3M', s: 90 * 86400 },
  { key: '6M', s: 180 * 86400 },
  { key: '1Y', s: 365 * 86400 },
]
const range = ref('1W')
const DAY = 86400

// One point per DAY (last value wins) — lightweight-charts spaces points
// ordinally, so multiple same-day points would repeat the axis label.
const points = computed(() => {
  const m = new Map()
  for (const p of props.series) m.set(Math.floor(p.t / 86400000) * DAY, p.total)
  return [...m.entries()].sort((a, b) => a[0] - b[0]).map(([time, value]) => ({ time, value }))
})
const eventsByTime = computed(() => {
  const m = new Map()
  for (const e of props.markers) {
    const t = Math.floor(e.t / 86400000) * DAY
    if (!m.has(t)) m.set(t, [])
    m.get(t).push(e)
  }
  return m
})

const themeColors = () => ({
  text: isDark.value ? '#8b9398' : '#5b636b',
  grid: isDark.value ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.06)',
})

// Average over the visible window — the baseline the line is green above / red below.
function avgOver(from, to) {
  const pts = points.value.filter((p) => p.time >= from && p.time <= to)
  const src = pts.length ? pts : points.value
  return src.length ? src.reduce((s, p) => s + p.value, 0) / src.length : 0
}

function applyBaseline(v) {
  avg.value = v
  series.applyOptions({ baseValue: { type: 'price', price: v } })
}

function update() {
  if (!series) return
  series.setData(points.value)
  setRange(range.value)
}

// Position the HTML event badges over the chart via the time scale.
function recomputeBadges() {
  if (!chart || !series) { eventBadges.value = []; return }
  const ts = chart.timeScale()
  const pts = points.value
  const valueByTime = new Map(pts.map((p) => [p.time, p.value]))
  const H = el.value?.clientHeight || props.height
  const valueAt = (time) => {
    let value = valueByTime.get(time)
    if (value == null && pts.length) {
      let best = null, bd = Infinity
      for (const p of pts) { const d = Math.abs(p.time - time); if (d < bd) { bd = d; best = p } }
      value = best?.value
    }
    return value
  }

  // Project each day-cluster to an x coord, then merge clusters within ~22px so
  // badges don't pile up.
  const raw = []
  for (const [time, items] of eventsByTime.value) {
    const x = ts.timeToCoordinate(time)
    if (x != null) raw.push({ x, time, items })
  }
  raw.sort((a, b) => a.x - b.x)

  const merged = []
  for (const r of raw) {
    const last = merged[merged.length - 1]
    if (last && r.x - last.x <= 22) { last.items.push(...r.items); last.x = (last.x + r.x) / 2 }
    else merged.push({ x: r.x, time: r.time, items: [...r.items] })
  }

  eventBadges.value = merged.map((m) => {
    const v = valueAt(m.time)
    let y = v != null ? series.priceToCoordinate(v) : null
    if (y != null) y = Math.min(Math.max(y, 11), H - 11) // keep inside the chart
    return { x: m.x, y, time: m.time, items: m.items, logo: chainLogo(m.items[0]?.chain) }
  })
}

function setRange(key) {
  range.value = key
  emit('update:range', key)
  const r = RANGES.find((x) => x.key === key)
  const d = points.value
  if (!chart || !d.length) return
  const to = d[d.length - 1].time
  const from = r.s ? to - r.s : d[0].time
  if (r.s) chart.timeScale().setVisibleRange({ from, to })
  else chart.timeScale().fitContent()
  applyBaseline(avgOver(from, to))
  recomputeBadges()
}

function onCrosshair(param) {
  if (!param.point || param.time == null) { tooltip.value = null; return }
  const v = param.seriesData.get(series)
  let ev = eventsByTime.value.get(param.time)
  if (!ev) {
    let best = null, bd = 2 * DAY
    for (const [t, list] of eventsByTime.value) {
      const dd = Math.abs(t - param.time)
      if (dd < bd) { bd = dd; best = list }
    }
    ev = best
  }
  if (!v && !ev) { tooltip.value = null; return }
  const w = el.value?.clientWidth || 600
  tooltip.value = { x: Math.min(Math.max(param.point.x, 86), w - 86), value: v ? v.value : null, time: param.time * 1000, events: ev || null }
}

function onBadge(b) {
  const w = el.value?.clientWidth || 600
  tooltip.value = { x: Math.min(Math.max(b.x, 86), w - 86), value: null, time: b.time * 1000, events: b.items }
}

onMounted(() => {
  const c = themeColors()
  chart = createChart(el.value, {
    autoSize: true,
    layout: { background: { color: 'transparent' }, textColor: c.text, attributionLogo: false, fontFamily: 'Inter, system-ui, sans-serif' },
    localization: { priceFormatter: (v) => usdCompact(v) },
    grid: { vertLines: { visible: false }, horzLines: { color: c.grid } },
    rightPriceScale: { borderVisible: false, scaleMargins: { top: 0.18, bottom: 0.08 } },
    timeScale: { borderVisible: false, timeVisible: false, secondsVisible: false },
    crosshair: {
      mode: CrosshairMode.Magnet,
      vertLine: { color: 'rgba(140,140,140,0.5)', width: 1, style: LineStyle.Dotted, labelVisible: false },
      horzLine: { color: 'rgba(140,140,140,0.5)', width: 1, style: LineStyle.Dotted, labelVisible: true },
    },
    handleScale: { axisPressedMouseMove: false },
  })
  series = chart.addSeries(BaselineSeries, {
    baseValue: { type: 'price', price: 0 },
    topLineColor: '#34d27f',
    topFillColor1: 'rgba(52,210,127,0.28)',
    topFillColor2: 'rgba(52,210,127,0.02)',
    bottomLineColor: '#f06363',
    bottomFillColor1: 'rgba(240,99,99,0.02)',
    bottomFillColor2: 'rgba(240,99,99,0.28)',
    lineWidth: 2,
    priceLineVisible: false,
    lastValueVisible: false,
    baseLineVisible: true,
    baseLineColor: 'rgba(150,150,150,0.5)',
    baseLineWidth: 1,
    baseLineStyle: LineStyle.Dotted,
  })
  update()
  chart.subscribeCrosshairMove(onCrosshair)
  chart.timeScale().subscribeVisibleTimeRangeChange(recomputeBadges)
  ro = new ResizeObserver(() => recomputeBadges())
  ro.observe(el.value)
})

watch(() => props.series, update, { deep: true })
watch(() => props.markers, update, { deep: true })
watch(() => currency.code, () => {
  chart?.applyOptions({ localization: { priceFormatter: (v) => usdCompact(v) } })
})
watch(isDark, () => {
  const c = themeColors()
  chart?.applyOptions({ layout: { textColor: c.text }, grid: { horzLines: { color: c.grid } } })
})

onBeforeUnmount(() => { ro?.disconnect(); chart?.remove() })
</script>

<template>
  <div class="w-full flex flex-col h-full">
    <div class="flex justify-between items-center mb-1.5">
      <span class="text-faint text-[0.68rem] tabular-nums">
        avg <span class="text-muted balance">{{ usdCompact(avg) }}</span>
      </span>
      <div class="flex items-center gap-1.5">
        <button class="border-none cursor-pointer text-[0.72rem] font-semibold px-2.25 py-1 rounded-lg"
                :class="stablesOnly ? 'bg-[rgba(52,210,127,0.16)] text-pos' : 'bg-surface2 text-muted'"
                title="Show stablecoin value only"
                @click="emit('update:stablesOnly', !stablesOnly)">Stables</button>
        <div class="inline-flex gap-0.5 bg-surface2 rounded-lg p-0.5">
          <button v-for="r in RANGES" :key="r.key"
                  class="border-none cursor-pointer text-[0.72rem] font-semibold px-2.25 py-0.75 rounded-md"
                  :class="range === r.key ? 'bg-[rgba(125,125,125,0.18)] text-text' : 'bg-transparent text-muted'"
                  @click="setRange(r.key)">{{ r.key }}</button>
        </div>
      </div>
    </div>

    <div class="relative w-full flex-1" :style="{ minHeight: height + 'px' }">
      <div ref="el" class="absolute inset-0" @mouseleave="tooltip = null" />

      <!-- investment event icon badges -->
      <div v-for="(b, i) in eventBadges" :key="i"
           class="absolute -translate-x-1/2 -translate-y-1/2 pointer-events-auto cursor-pointer z-10"
           :style="{ left: b.x + 'px', top: b.y != null ? b.y + 'px' : 'calc(100% - 16px)' }"
           @mouseenter="onBadge(b)" @mouseleave="tooltip = null">
        <div class="relative w-5 h-5 rounded-full bg-bg border-2 border-accent grid place-items-center overflow-hidden shadow">
          <img v-if="b.logo" :src="b.logo" class="w-full h-full object-cover" />
          <i v-else class="pi pi-arrow-down-left text-accent text-[0.55rem]" />
          <span v-if="b.items.length > 1" class="absolute -top-1 -right-1 min-w-3 h-3 px-0.5 rounded-full bg-accent text-[#0a0b0d] text-[0.5rem] font-bold grid place-items-center leading-none">{{ b.items.length }}</span>
        </div>
      </div>

      <div v-if="tooltip" class="absolute -translate-x-1/2 z-20 bg-surface2 border border-border rounded-lg px-3 py-2 shadow-xl pointer-events-none min-w-37.5"
           :style="{ left: tooltip.x + 'px', top: '2px' }">
        <div v-if="tooltip.value != null">
          <span class="text-text text-[0.82rem] font-semibold tabular-nums balance">{{ usd(tooltip.value) }}</span>
        </div>
        <div class="text-faint text-[0.66rem]" :class="{ 'mb-1': tooltip.events }">{{ new Date(tooltip.time).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) }}</div>
        <template v-if="tooltip.events">
          <div v-for="(m, i) in tooltip.events" :key="i" class="pt-1 border-t border-border first:border-t-0">
            <div class="text-text text-[0.74rem] font-medium leading-tight">{{ m.name }}</div>
            <div class="text-[0.72rem]">
              <span class="text-pos tabular-nums balance">+{{ usd(m.usd) }}</span>
              <span v-if="m.amount" class="text-muted tabular-nums balance"> · {{ token(m.amount) }} {{ m.token }}</span>
            </div>
            <div class="text-faint text-[0.64rem]">
              <span v-if="m.chain">{{ m.chain }}</span><span v-if="m.platform"> · {{ m.platform }}</span><span v-if="m.assets && m.assets.length"> · {{ m.assets.join('/') }}</span>
            </div>
          </div>
        </template>
      </div>
    </div>
  </div>
</template>
