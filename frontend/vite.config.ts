import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: { '@': new URL('./src', import.meta.url).pathname },
  },
  server: {
    port: 5173,
    proxy: { '/api': 'http://127.0.0.1:8000' },
  },
  worker: { format: 'es' },
  // Pre-bundle the map stack up front so the dev server never re-optimises it mid-session.
  optimizeDeps: { include: ['maplibre-gl', 'react-map-gl/maplibre'] },
  build: {
    chunkSizeWarningLimit: 1500,
  },
})
