<script setup>
import { ref, computed } from 'vue'
import Panel from 'primevue/panel'
import { usd, pct, token, tokenAmt, chainLogo, assetLogo, isStable } from '../lib/format.js'

defineProps({
  app: { type: Object, required: true },
})
const emit = defineEmits(['select'])

const logoBroken = ref(false)
const collapsed = ref(false)
const toggle = () => { collapsed.value = !collapsed.value }
const onHeaderKey = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle() } }
const signed = (v) => `${v >= 0 ? '+' : '−'}${usd(Math.abs(v))}`
const signedPct = (v) => `${v >= 0 ? '+' : ''}${(v * 100).toFixed(1)}%`
const rowIcon = (r) => assetLogo(r.assetSymbol) || chainLogo(r.chainLabel)
// On a missing asset icon, fall back to the chain logo.
function onIconErr(e, r) {
  const cl = chainLogo(r.chainLabel)
  if (cl && e.target.src !== cl) e.target.src = cl
}

// Unstyled Panel so the card matches the rest of the dashboard's custom tokens.
// The whole header toggles (role=button + keyboard); Panel supplies collapsed
// state and the region/aria-labelledby on the content. computed() keeps
// aria-expanded reactive.
const panelPt = computed(() => ({
  root: { class: 'block bg-surface border border-border rounded-2xl overflow-hidden' },
  header: {
    class: 'flex items-center gap-3 px-4.5 py-4 cursor-pointer select-none transition-colors hover:bg-surface2',
    role: 'button',
    tabindex: '0',
    'aria-expanded': String(!collapsed.value),
    onClick: toggle,
    onKeydown: onHeaderKey,
  },
  headerActions: { class: 'flex-none flex items-center' },
  contentContainer: { class: 'border-t border-border' },
}))
</script>

<template>
  <Panel unstyled toggleable :collapsed="collapsed" :pt="panelPt">
    <template #header>
      <img v-if="app.logo && !logoBroken" :src="app.logo" :alt="app.name" @error="logoBroken = true"
           class="w-7.5 h-7.5 rounded-[9px] flex-none object-cover bg-surface2" />
      <div v-else class="w-7.5 h-7.5 rounded-[9px] flex-none grid place-items-center font-bold text-[0.82rem] text-[#0a0b0d]" :style="{ background: app.color }">{{ app.initials }}</div>
      <div class="flex-1 min-w-0">
        <div class="font-semibold text-[0.96rem]">{{ app.name }}</div>
        <div class="text-muted text-[0.78rem] mt-px">{{ app.scope }}</div>
      </div>
      <div class="text-right">
        <div class="font-[650] text-[0.98rem] tabular-nums balance">{{ usd(app.total) }}</div>
        <div class="text-[0.76rem] mt-px tabular-nums flex items-center justify-end gap-2">
          <span class="text-muted flex items-center gap-1"><i class="pi pi-chart-pie text-[0.6rem]" />{{ (app.share * 100).toFixed(1) }}%</span>
          <span v-if="app.pnlPct != null" class="flex items-center gap-1" :class="app.pnlPct >= 0 ? 'text-pos' : 'text-neg'"><i class="pi pi-chart-line text-[0.6rem]" />{{ signedPct(app.pnlPct) }}</span>
        </div>
      </div>
    </template>
    <!-- Plain chevron (not a button) so the whole header stays the single toggle. -->
    <template #togglebutton="{ collapsed: isCollapsed }">
      <i class="pi pi-chevron-down text-muted text-[0.7rem] flex-none transition-transform duration-200" :class="{ '-rotate-90': isCollapsed }" />
    </template>

    <div>
      <div v-for="(r, i) in app.positions" :key="i"
           role="button" tabindex="0"
           @click="emit('select', { position: r, app })"
           @keydown.enter.prevent="emit('select', { position: r, app })"
           @keydown.space.prevent="emit('select', { position: r, app })"
           class="flex items-start gap-3 px-4.5 py-3 border-t border-border first:border-t-0 transition-colors hover:bg-surface2 no-underline text-text cursor-pointer group">
        <div v-if="r.assetSymbols && r.assetSymbols.length >= 2" class="flex-none flex flex-col -space-y-2 mt-px">
          <img v-for="(s, j) in r.assetSymbols.slice(0, 2)" :key="j" :src="assetLogo(s)" :alt="s" @error="onIconErr($event, r)"
               class="w-5 h-5 rounded-full object-cover bg-surface2 border-2 border-surface" />
        </div>
        <img v-else-if="rowIcon(r)" :src="rowIcon(r)" :alt="r.assetSymbol || r.chainLabel" @error="onIconErr($event, r)"
             class="w-6.5 h-6.5 rounded-full flex-none object-cover bg-surface2 border border-border mt-px" />
        <div v-else class="w-6.5 h-6.5 rounded-full flex-none grid place-items-center text-[0.66rem] font-bold bg-surface2 border border-border mt-px">{{ r.icon }}</div>

        <div class="flex-1 min-w-0">
          <div class="text-[0.9rem] font-medium truncate flex items-center gap-1.5">{{ r.title }}<i class="pi pi-angle-right text-[0.7rem] text-faint opacity-0 group-hover:opacity-100 transition-opacity" /></div>
          <div class="text-muted text-[0.76rem] mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
            <span v-if="r.subtitle">{{ r.subtitle }}</span>
            <span v-if="r.apy" class="text-pos tabular-nums">{{ r.subtitle ? '· ' : '' }}{{ pct(r.apy) }} APY</span>
          </div>
          <!-- Earned (icon, not text); — when unavailable -->
          <div v-if="app.hasCostBasis" class="text-[0.74rem] mt-0.75 flex items-center gap-1" :class="r.yieldUsd ? 'text-[#e0b15a]' : 'text-faint'">
            <span class="text-[0.74rem] leading-none">🌳</span>
            <template v-if="r.yieldUsd != null && Math.abs(r.yieldUsd) >= 0.01">
              <span class="balance">{{ signed(r.yieldUsd) }}<span v-if="r.yieldToken && !isStable(r.yieldSymbol)"> ({{ tokenAmt(r.yieldToken, r.tokenPrice) }} {{ r.yieldSymbol }})</span></span>
            </template>
            <template v-else>—</template>
          </div>
          <!-- LP pair amounts (last line) -->
          <div v-if="r.pair && r.pair.length" class="text-faint text-[0.72rem] mt-0.75 tabular-nums flex flex-wrap gap-x-2 balance">
            <span v-for="(t, j) in r.pair" :key="j">{{ token(t.amount) }} {{ t.symbol }}</span>
          </div>
        </div>

        <div class="text-right flex-none whitespace-nowrap">
          <div class="text-[0.9rem] font-[550] tabular-nums balance">{{ usd(r.value) }}</div>

          <template v-if="app.hasCostBasis">
            <div class="text-[0.78rem] mt-0.5 tabular-nums balance" :class="r.pnl == null ? 'text-faint' : r.pnl >= 0 ? 'text-pos' : 'text-neg'">
              <template v-if="r.pnl != null">
                {{ signed(r.pnl) }} <span v-if="r.invested" class="text-faint">({{ (r.pnl / r.invested * 100).toFixed(1) }}%)</span>
              </template>
              <template v-else>—</template>
            </div>
            <div class="text-[0.72rem] mt-px tabular-nums flex items-center justify-end gap-1" :class="r.invested != null ? 'text-[#7aa0d8]' : 'text-faint'">
              <span class="text-[0.7rem] leading-none">💰</span>
              <span v-if="r.invested != null" class="font-bold balance">{{ usd(r.invested) }}</span><span v-else>—</span><span v-if="r.investedToken && !isStable(r.investedSymbol)" class="opacity-80 balance">({{ tokenAmt(r.investedToken, r.tokenPrice) }} {{ r.investedSymbol }})</span>
            </div>
          </template>
          <template v-else>
            <div v-if="r.rangePnl != null" class="text-[0.78rem] mt-0.5 tabular-nums balance" :class="r.rangePnl >= 0 ? 'text-pos' : 'text-neg'">
              {{ signed(r.rangePnl) }} <span class="text-faint">({{ (r.rangePct * 100).toFixed(1) }}%)</span>
            </div>
            <div v-if="r.amount" class="text-muted text-[0.74rem] mt-px tabular-nums balance">{{ tokenAmt(r.amount, r.value / r.amount) }} {{ r.amountSymbol }}</div>
          </template>
        </div>
      </div>
    </div>
  </Panel>
</template>
