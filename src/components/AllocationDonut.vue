<script setup>
import { computed, ref } from 'vue'
import Chart from 'primevue/chart'
import { usd, usdCompact } from '../lib/format.js'
import { useTheme } from '../composables/useTheme.js'

const props = defineProps({
  segments: { type: Array, default: () => [] },
})

const { isDark } = useTheme()
const hovered = ref(null)

const total = computed(() => props.segments.reduce((s, x) => s + (Number(x.value) || 0), 0))
const hasData = computed(() => props.segments.length > 0 && total.value > 0)

const cssVar = (name, fallback) => {
  try {
    return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback
  } catch {
    return fallback
  }
}

const chartData = computed(() => {
  void isDark.value // re-evaluate border colour on theme change
  return {
    labels: props.segments.map((s) => s.label),
    datasets: [
      {
        data: props.segments.map((s) => Number(s.value) || 0),
        backgroundColor: props.segments.map((s) => s.color),
        borderColor: cssVar('--surface', '#131517'),
        borderWidth: 4,
        borderRadius: 12,
        hoverOffset: 4,
      },
    ],
  }
})

const chartOptions = computed(() => ({
  cutout: '72%',
  responsive: true,
  maintainAspectRatio: true,
  animation: { duration: 300 },
  plugins: {
    legend: { display: false },
    tooltip: { enabled: false },
  },
  onHover: (_e, els) => {
    hovered.value = els && els.length ? els[0].index : null
  },
}))

const legend = computed(() =>
  props.segments.map((s) => {
    const value = Number(s.value) || 0
    return { label: s.label, color: s.color, value, pct: (total.value ? (value / total.value) * 100 : 0).toFixed(1) }
  }),
)
</script>

<template>
  <div>
    <div v-if="!hasData" class="text-muted text-sm py-6 text-center">No allocation yet</div>

    <div v-else class="flex flex-wrap items-center gap-5">
      <div class="relative shrink-0" style="width:172px; height:172px">
        <Chart type="doughnut" :data="chartData" :options="chartOptions" class="w-full h-full" />

        <div class="absolute inset-0 flex flex-col items-center justify-center pointer-events-none text-center px-3">
          <template v-if="hovered !== null && legend[hovered]">
            <span class="text-text text-[0.8rem] font-[650] leading-tight truncate max-w-full">{{ legend[hovered].label }}</span>
            <span class="text-muted text-xs tabular-nums mt-0.5 balance">{{ usdCompact(legend[hovered].value) }}</span>
            <span class="text-faint text-[0.68rem] tabular-nums">{{ legend[hovered].pct }}%</span>
          </template>
          <template v-else>
            <span class="text-faint text-[0.58rem] font-semibold tracking-[0.14em]">TOTAL</span>
            <span class="text-text text-[1.05rem] font-bold tabular-nums leading-tight mt-0.5 balance">{{ usdCompact(total) }}</span>
          </template>
        </div>
      </div>

      <ul class="flex-1 min-w-35 flex flex-col gap-2 m-0 p-0 list-none">
        <li
          v-for="(item, i) in legend" :key="i"
          class="flex items-center gap-2 text-sm cursor-pointer transition-opacity"
          :style="{ opacity: hovered === null || hovered === i ? 1 : 0.4 }"
          @mouseenter="hovered = i" @mouseleave="hovered = null"
        >
          <span class="w-2.5 h-2.5 rounded-full shrink-0" :style="{ backgroundColor: item.color }" />
          <span class="text-text truncate flex-1">{{ item.label }}</span>
          <span class="text-muted tabular-nums shrink-0">{{ item.pct }}%</span>
        </li>
      </ul>
    </div>
  </div>
</template>
