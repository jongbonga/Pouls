import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
  // Project page is served from https://jongbonga.github.io/Pouls/, so assets
  // must be referenced under /Pouls/. Override with VITE_BASE if the repo or
  // hosting path changes (e.g. a custom domain → '/').
  base: process.env.VITE_BASE ?? '/Pouls/',
  plugins: [vue(), tailwindcss()],
  server: { port: 5173 },
})
