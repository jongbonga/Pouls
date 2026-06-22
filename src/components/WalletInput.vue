<script setup>
import { ref, computed } from 'vue'
import InputText from 'primevue/inputtext'
import Button from 'primevue/button'
import IconField from 'primevue/iconfield'
import InputIcon from 'primevue/inputicon'
import { detectAddressType, shortAddr, chainLogo } from '../lib/format.js'

const props = defineProps({
  wallets: { type: Array, default: () => [] }, // [{ address, type }]
  loading: Boolean,
})
const emit = defineEmits(['add', 'remove'])

const draft = ref('')

const TYPE_META = {
  evm: { label: 'EVM', color: '#6ea8fe', chain: 'Ethereum' },
  solana: { label: 'Solana', color: '#14f195', chain: 'Solana' },
  tron: { label: 'Tron', color: '#ff060a', chain: 'Tron' },
  cardano: { label: 'Cardano', color: '#0d6efd', chain: 'Cardano' },
  cosmos: { label: 'Cosmos', color: '#6f7390', chain: 'Cosmos' },
  polkadot: { label: 'Polkadot', color: '#e6007a', chain: 'Polkadot' },
}
const FALLBACK = { label: 'Unknown', color: '#8b9398' }
const metaFor = (t) => TYPE_META[t] || FALLBACK
const typeLogo = (t) => chainLogo(metaFor(t).chain)

const detected = computed(() => detectAddressType(draft.value))
const isDup = computed(() =>
  props.wallets.some((w) => w.address.toLowerCase() === draft.value.trim().toLowerCase()),
)
const canAdd = computed(() => detected.value && !isDup.value)

function add() {
  if (!canAdd.value) return
  emit('add', { address: draft.value.trim(), type: detected.value })
  draft.value = ''
}
</script>

<template>
  <div>
    <div v-if="wallets.length" class="flex flex-wrap gap-2 mb-3">
      <span v-for="w in wallets" :key="w.address" class="inline-flex items-center gap-1.75 pl-1.5 pr-2 py-1.25 rounded-full bg-surface border border-border text-[0.8rem]">
        <img v-if="typeLogo(w.type)" :src="typeLogo(w.type)" :alt="metaFor(w.type).label" :title="metaFor(w.type).label"
             class="w-4.5 h-4.5 rounded-full object-cover" />
        <span v-else class="w-4.5 h-4.5 rounded-full" :style="{ background: metaFor(w.type).color }" />
        <span class="tabular-nums balance">{{ shortAddr(w.address, 4) }}</span>
        <span class="cursor-pointer text-faint grid place-items-center hover:text-neg" @click="emit('remove', w.address)"><i class="pi pi-times" style="font-size:0.7rem" /></span>
      </span>
    </div>

    <div style="display:flex; gap:8px">
      <IconField style="flex:1">
        <InputIcon class="pi pi-wallet" />
        <InputText
          v-model="draft"
          placeholder="Add a wallet — EVM (0x…), Solana, or Tron (T…)"
          fluid
          @keyup.enter="add"
        />
      </IconField>
      <Button
        :label="loading ? '' : 'Add'"
        :icon="loading ? 'pi pi-spin pi-spinner' : 'pi pi-plus'"
        :disabled="!canAdd"
        @click="add"
      />
    </div>
    <small v-if="draft && !detected" class="text-neg" style="font-size:0.74rem">Unrecognized address format</small>
    <small v-else-if="draft && isDup" class="text-muted" style="font-size:0.74rem">Already tracking this wallet</small>
    <small v-else-if="detected" class="text-muted" style="font-size:0.74rem">
      Detected: {{ metaFor(detected).label }} address
    </small>
  </div>
</template>
