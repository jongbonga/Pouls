import { ref } from 'vue'

const STORAGE_KEY = 'tracker-hide-balance'

function readStored() {
  try {
    return localStorage.getItem(STORAGE_KEY) === '1'
  } catch {
    // localStorage may be unavailable (e.g. SSR / privacy mode)
  }
  return false
}

// Shared singleton state so every caller sees the same setting.
const hidden = ref(readStored())

function apply(value) {
  document.documentElement.classList.toggle('hide-balance', value)
  try {
    localStorage.setItem(STORAGE_KEY, value ? '1' : '0')
  } catch {
    // ignore persistence errors
  }
}

// Apply the saved setting on module init.
apply(hidden.value)

function setHidden(value) {
  hidden.value = !!value
  apply(hidden.value)
}

function toggle() {
  setHidden(!hidden.value)
}

export function useHideBalance() {
  return { hidden, toggle, setHidden }
}
