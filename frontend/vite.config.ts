/// <reference types="vitest/config" />
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// The frontend only talks to the backend through /api.
// In development Vite proxies /api to the FastAPI server so cookies stay same-origin.
// To point this frontend at a backend elsewhere, set VITE_API_BASE (and add this
// frontend's origin to the backend's ALLOWED_ORIGINS).
const backend = process.env.CK_BACKEND_URL ?? 'http://127.0.0.1:8000'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    proxy: { '/api': { target: backend, changeOrigin: false } },
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    css: false,
  },
})
