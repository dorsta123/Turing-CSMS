import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 3000,
    proxy: {
      // Plain HTTP, so an SSE stream under /api passes through untouched.
      '/api': { target: 'http://localhost:3001', changeOrigin: true },
    },
  },
})
