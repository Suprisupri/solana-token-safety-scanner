import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  // GitHub Pages project site: https://Suprisupri.github.io/solana-token-safety-scanner/
  base: '/solana-token-safety-scanner/',
})
