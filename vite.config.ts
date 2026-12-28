import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// Root-relative assets so the published app and its share card resolve from any path.
export default defineConfig({
  base: '/',
  plugins: [react()],
  build: { target: 'es2022', chunkSizeWarningLimit: 900 },
  server: {
    watch: { ignored: ['**/claude_build.log', '**/.tmp/**', '**/screenshots/**'] },
    proxy: { '/ws': { target: 'ws://127.0.0.1:8787', ws: true } },
  },
})
