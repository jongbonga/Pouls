<script setup>
import Button from 'primevue/button'
import { useHideBalance } from '../composables/useHideBalance'

const { hidden, toggle } = useHideBalance()
</script>

<template>
  <Button
    text
    rounded
    :icon="hidden ? 'pi pi-eye-slash' : 'pi pi-eye'"
    :aria-label="hidden ? 'Show balances' : 'Hide balances'"
    :title="hidden ? 'Show balances' : 'Hide balances'"
    @click="toggle"
  />
</template>
