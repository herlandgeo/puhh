// Konfigurasi uji dipisah dari vite.config.js supaya menjalankan uji tidak
// ikut memuat plugin PWA/React (lambat dan tidak dipakai uji fungsi murni).
import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.test.{js,jsx,ts,tsx}'],
  },
})
