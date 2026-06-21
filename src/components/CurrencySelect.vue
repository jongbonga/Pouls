<script setup>
import Select from 'primevue/select'
import { currency, setCurrency, CURRENCIES } from '../lib/currency.js'

function onChange(e) {
  setCurrency(e.value)
}
</script>

<template>
  <Select
    :modelValue="currency.code"
    :options="CURRENCIES"
    optionLabel="code"
    optionValue="code"
    @change="onChange"
  />
</template>
