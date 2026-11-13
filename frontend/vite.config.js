import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['logo.png', 'puhh-logo.png', 'favicon.ico', 'apple-touch-icon.png'],
      manifest: {
        name: 'PUHH&IN',
        short_name: 'PUHH&IN',
        description: 'Sistem Informasi Penatausahaan Hasil Hutan',
        theme_color: '#1E3A5F',
        background_color: '#ffffff',
        display: 'standalone',
        start_url: '/',
        scope: '/',
        lang: 'id',
        icons: [
          { src: 'icon-192x192.png', sizes: '192x192', type: 'image/png' },
          { src: 'logo.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' }
        ]
      },
      workbox: {
        maximumFileSizeToCacheInBytes: 5 * 1024 * 1024, // 5MB — bundle besar karena tiptap/xlsx
        navigateFallback: '/index.html',
        // network-first for API — never serve stale data
        runtimeCaching: [
          {
            // Navigasi HTML — selalu ambil fresh agar SW update langsung aktif
            urlPattern: ({ request }) => request.mode === 'navigate',
            handler: 'NetworkFirst',
            options: {
              networkTimeoutSeconds: 5,
              cacheName: 'sipuhh-nav-cache',
              expiration: { maxEntries: 1, maxAgeSeconds: 60 * 60 * 24 * 7 },
              cacheableResponse: { statuses: [200] },
            }
          },
          {
            // Download endpoints — file biner, jangan di-cache
            urlPattern: /\/api\/.*\/(download|export|bapb|lampiran|rekap-download|surat-download|sipashut\/download|stok|daftar)/i,
            handler: 'NetworkOnly',
          },
          {
            // Data usaha (penjualan, produksi industri, nominal, audit, akun):
            // JANGAN disimpan di peramban pengguna. Dulu ikut tersimpan 24 jam —
            // artinya angka penjualan tertinggal di komputer siapa pun yang
            // pernah membukanya, dan layar bisa menampilkan angka kemarin.
            urlPattern: /^\/api\/(penjualan|industri|produksi|audit|admin|auth|user|laporan\/nominal|persetujuan|notifikasi)/i,
            handler: 'NetworkOnly',
          },
          {
            // Sisanya (master, LHC, pengukuran, LHP, dropdown) NetworkFirst
            // supaya aplikasi tetap terbuka saat jaringan lapangan putus.
            // Masa simpan 1 jam: cukup untuk gangguan jaringan, tidak cukup
            // untuk menyimpan data sehari penuh di komputer pengguna.
            urlPattern: /^\/api\/.*/i,
            handler: 'NetworkFirst',
            options: {
              cacheName: 'sipuhh-api-cache',
              networkTimeoutSeconds: 10,
              expiration: { maxEntries: 60, maxAgeSeconds: 60 * 60 },
              cacheableResponse: { statuses: [0, 200] },
            }
          },
          {
            urlPattern: /^https:\/\/fonts\.(googleapis|gstatic)\.com\/.*/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'google-fonts',
              expiration: { maxEntries: 10, maxAgeSeconds: 60 * 60 * 24 * 365 }
            }
          }
        ]
      }
    })
  ],
  base: '/',
  server: {
    // VITE_POLLING=1 (container Podman): berkas dari disk Windows tak mengirim event inotify
    // src-tauri (target/ Rust ±11 rb berkas) & hasil build tak perlu dipantau — polling-nya memakan CPU.
    watch: process.env.VITE_POLLING
      ? { usePolling: true, interval: 500, ignored: ['**/src-tauri/**', '**/dist/**', '**/dist-mobile/**'] }
      : undefined,
    proxy: {
      // VITE_API_TARGET=http://localhost:5001 -> backend Rust (meneruskan yang belum diporting ke Flask)
      '/api': { target: process.env.VITE_API_TARGET || 'http://localhost:5000', changeOrigin: true }
    }
  },
  build: { outDir: 'dist' }
})
