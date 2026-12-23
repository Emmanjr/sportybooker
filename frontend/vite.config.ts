import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

// `npm run dev` serves the UI on :5173 with hot reload and forwards /api to the FastAPI server
// (`python -m booker web --no-browser`, :8000). `npm run build` writes the finished app into
// booker/static/app/, which `python -m booker web` serves on its own, so Node is only needed to change the UI.
export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    proxy: { '/api': 'http://127.0.0.1:8000' },
  },
  build: {
    outDir: '../booker/static/app',
    emptyOutDir: true,
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.{ts,tsx}'],
  },
})
