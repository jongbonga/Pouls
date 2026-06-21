<script setup>
import Button from 'primevue/button'
import { useTheme } from '../composables/useTheme'

const { isDark, toggle } = useTheme()
</script>

<template>
  <Button
    text
    rounded
    :icon="isDark ? 'pi pi-moon' : 'pi pi-sun'"
    :aria-label="isDark ? 'Switch to light mode' : 'Switch to dark mode'"
    @click="toggle"
  />
</template>
