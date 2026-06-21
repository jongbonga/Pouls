<script setup>
import { ref, nextTick } from 'vue'
import { storeToRefs } from 'pinia'
import InputText from 'primevue/inputtext'
import Button from 'primevue/button'
import Select from 'primevue/select'
import { usePortfolioStore } from '../stores/portfolio.js'

const store = usePortfolioStore()
const { portfolios, activeId, active } = storeToRefs(store)

const editing = ref(false)
const draft = ref('')
const nameInput = ref(null)

async function startEdit() {
  draft.value = active.value.name
  editing.value = true
  await nextTick()
  nameInput.value?.$el?.focus?.()
}
function commitEdit() {
  store.rename(draft.value)
  editing.value = false
}

const NEW = '__new__'
function onSwitch(val) {
  if (val === NEW) {
    store.createPortfolio('New Portfolio')
    startEdit()
  } else {
    store.setActive(val)
  }
}
</script>

<template>
  <div class="flex items-center gap-2.5">
    <div class="w-7.5 h-7.5 rounded-[9px] grid place-items-center text-[#07140d] bg-linear-to-br from-[#34d27f] to-[#6ea8fe]"><i class="pi pi-chart-pie" style="font-size:0.9rem" /></div>

    <InputText
      v-if="editing"
      ref="nameInput"
      v-model="draft"
      class="font-[650] max-w-55"
      @keyup.enter="commitEdit"
      @blur="commitEdit"
    />
    <template v-else>
      <button class="bg-none border-none text-text font-[650] text-[0.96rem] tracking-[-0.01em] cursor-pointer px-0 py-0.5 hover:text-pos" @click="startEdit">{{ active.name }}</button>
      <Button icon="pi pi-pencil" text rounded size="small" aria-label="Rename" @click="startEdit" />
    </template>

    <div style="flex:1" />

    <Select
      :modelValue="activeId"
      :options="[...portfolios, { id: NEW, name: '+ New portfolio' }]"
      optionLabel="name"
      optionValue="id"
      class="min-w-37.5"
      @update:modelValue="onSwitch"
    />
  </div>
</template>
