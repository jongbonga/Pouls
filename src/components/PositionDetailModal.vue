<script setup>
import { computed } from 'vue'
import Dialog from 'primevue/dialog'
import Button from 'primevue/button'
import { usd, pct, token, tokenAmt, assetLogo, chainLogo } from '../lib/format.js'

const props = defineProps({
  visible: Boolean,
  position: { type: Object, default: null },
  app: { type: Object, default: null }, // { name, logo, color }
  events: { type: Array, default: () => [] }, // deposit events matched to this position
})
const emit = defineEmits(['update:visible'])

const p = computed(() => props.position || {})
const pnlPct = computed(() =>
  p.value.invested ? p.value.pnl / p.value.invested : null,
)

// Stat tiles — only the ones that actually have a value for this position.
const stats = computed(() => {
  const r = p.value
  const out = [{ label: 'Value', val: usd(r.value), bal: true }]
  if (r.amount != null && r.amountSymbol)
    out.push({ label: 'Amount', val: `${tokenAmt(r.amount, r.amount ? r.value / r.amount : 0)} ${r.amountSymbol}`, bal: true })
  if (r.invested != null && r.amount)
    out.push({ label: 'Avg buy', val: usd(r.invested / r.amount), sub: `now ${usd(r.value / r.amount)}`, bal: true })
  if (r.invested != null)
    out.push({ label: 'Invested', val: usd(r.invested), bal: true })
  if (r.pnl != null)
    out.push({
      label: 'PnL',
      val: `${r.pnl >= 0 ? '+' : '−'}${usd(Math.abs(r.pnl))}`,
      sub: pnlPct.value != null ? `${pnlPct.value >= 0 ? '+' : ''}${(pnlPct.value * 100).toFixed(1)}%` : null,
      cls: r.pnl >= 0 ? 'text-pos' : 'text-neg',
      bal: true,
    })
  if (r.apy)
    out.push({ label: 'APY', val: pct(r.apy), cls: 'text-pos' })
  if (r.yieldUsd != null && Math.abs(r.yieldUsd) >= 0.01)
    out.push({ label: 'Earned', val: `${r.yieldUsd >= 0 ? '+' : '−'}${usd(Math.abs(r.yieldUsd))}`, cls: r.yieldUsd >= 0 ? 'text-pos' : 'text-neg', bal: true })
  return out
})

const sortedEvents = computed(() =>
  [...props.events].sort((a, b) => b.t - a.t),
)

const fmtDate = (t) =>
  new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })

const rowIcon = computed(() => {
  const r = p.value
  return assetLogo(r.assetSymbol) || chainLogo(r.chainLabel)
})

const dialogPt = {
  mask: { class: 'backdrop-blur-sm' },
  root: { class: 'bg-surface border border-border rounded-2xl shadow-2xl w-[min(94vw,470px)] overflow-hidden' },
  header: { class: 'flex items-start gap-3 px-5 pt-5 pb-4 border-b border-border' },
  content: { class: 'bg-surface text-text px-5 py-4 overflow-y-auto' },
  footer: { class: 'flex justify-end gap-2 px-5 py-3.5 border-t border-border' },
}

function close() {
  emit('update:visible', false)
}
</script>

<template>
  <Dialog
    :visible="visible"
    modal
    dismissable-mask
    :draggable="false"
    :show-header="!!position"
    :pt="dialogPt"
    @update:visible="emit('update:visible', $event)"
  >
    <template #header>
      <img v-if="app?.logo" :src="app.logo" :alt="app?.name" class="w-9 h-9 rounded-[10px] flex-none object-cover bg-surface2" />
      <img v-else-if="rowIcon" :src="rowIcon" :alt="p.title" class="w-9 h-9 rounded-full flex-none object-cover bg-surface2 border border-border" />
      <div v-else class="w-9 h-9 rounded-[10px] flex-none grid place-items-center font-bold text-[0.82rem] text-[#0a0b0d]" :style="{ background: app?.color || 'var(--accent)' }">{{ (p.title || '?').slice(0, 2) }}</div>
      <div class="flex-1 min-w-0">
        <div class="font-semibold text-[1.02rem] leading-tight truncate">{{ p.title }}</div>
        <div class="text-muted text-[0.8rem] mt-0.5 truncate">
          <span v-if="app?.name">{{ app.name }}</span><span v-if="p.subtitle"> · {{ p.subtitle }}</span><span v-if="p.chainLabel"> · {{ p.chainLabel }}</span>
        </div>
      </div>
    </template>

    <div v-if="position">
      <!-- Current snapshot -->
      <div class="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
        <div v-for="s in stats" :key="s.label" class="bg-surface2 rounded-xl p-3">
          <div class="text-faint text-[0.66rem] uppercase tracking-wider">{{ s.label }}</div>
          <div class="font-semibold tabular-nums mt-1 text-[0.98rem]" :class="[s.cls || 'text-text', s.bal && 'balance']">{{ s.val }}</div>
          <div v-if="s.sub" class="text-[0.72rem] tabular-nums mt-0.5" :class="[s.cls, s.bal && 'balance']">{{ s.sub }}</div>
        </div>
      </div>

      <!-- LP composition -->
      <div v-if="p.pair && p.pair.length" class="mt-4">
        <div class="text-[0.72rem] font-semibold text-faint mb-2 uppercase tracking-wider">Composition</div>
        <div class="flex flex-wrap gap-2">
          <span v-for="(t, j) in p.pair" :key="j" class="inline-flex items-center gap-1.5 bg-surface2 rounded-full pl-1.5 pr-3 py-1 text-[0.8rem] tabular-nums balance">
            <img v-if="assetLogo(t.symbol)" :src="assetLogo(t.symbol)" :alt="t.symbol" class="w-4 h-4 rounded-full object-cover" />
            {{ token(t.amount) }} {{ t.symbol }}
          </span>
        </div>
      </div>

      <!-- Deposit history -->
      <div class="mt-4">
        <div class="text-[0.72rem] font-semibold text-faint mb-2 uppercase tracking-wider">Deposit history</div>
        <div v-if="sortedEvents.length" class="flex flex-col">
          <div v-for="(e, i) in sortedEvents" :key="i" class="flex items-center justify-between gap-3 py-2 border-t border-border first:border-t-0">
            <div class="min-w-0">
              <div class="text-[0.86rem] text-text">{{ fmtDate(e.t) }}</div>
              <div v-if="e.amount && e.token" class="text-[0.74rem] text-faint tabular-nums balance">{{ token(e.amount) }} {{ e.token }}</div>
            </div>
            <span class="text-[0.88rem] text-pos font-medium tabular-nums shrink-0 balance">+{{ usd(e.usd) }}</span>
          </div>
        </div>
        <div v-else class="text-muted text-[0.82rem] py-3">
          No on-chain deposit history available for this position.
        </div>
      </div>
    </div>

    <template #footer>
      <a v-if="p.link" :href="p.link" target="_blank" rel="noopener noreferrer" class="no-underline">
        <Button :label="`Open on ${app?.name || 'platform'}`" icon="pi pi-external-link" text size="small" />
      </a>
      <Button label="Close" size="small" @click="close" />
    </template>
  </Dialog>
</template>
