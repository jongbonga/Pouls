import { ref } from 'vue'

const STORAGE_KEY = 'tracker-theme'

function readStoredTheme() {
  try {
    const saved = localStorage.getItem(STORAGE_KEY)
    if (saved === 'dark' || saved === 'light') return saved
  } catch {
    // localStorage may be unavailable (e.g. SSR / privacy mode)
  }
  return 'dark'
}

// Shared singleton state so every caller sees the same theme.
const theme = ref(readStoredTheme())

function applyTheme(value) {
  const root = document.documentElement
  root.classList.toggle('dark', value === 'dark')
  try {
    localStorage.setItem(STORAGE_KEY, value)
  } catch {
    // ignore persistence errors
  }
}

// Apply the saved theme on module init.
applyTheme(theme.value)

const isDark = ref(theme.value === 'dark')

function setTheme(value) {
  const next = value === 'light' ? 'light' : 'dark'
  theme.value = next
  isDark.value = next === 'dark'
  applyTheme(next)
}

function toggle() {
  setTheme(theme.value === 'dark' ? 'light' : 'dark')
}

export function useTheme() {
  return { theme, isDark, toggle, setTheme }
}
