/**
 * Tinggi area gulir yang mengisi sisa layar dan tetap benar saat isi halaman di-zoom.
 *
 * `offset` = ruang (px, pada zoom 100 %) yang dipakai kepala layar + isi di atas area itu,
 * yaitu angka yang dulu ditulis `calc(100vh - 330px)`.
 *
 * Kenapa bukan `calc(100vh - N)` lagi: di dalam elemen ber-`zoom` SEMUA panjang (px maupun vh) ikut
 * diskalakan. Pada zoom 50 % area itu hanya setinggi separuhnya dan tabel tidak menampung baris lebih
 * banyak, sehingga zoom keluar tidak membuat isi lebih terbaca. Di sini bagian kepala layar
 * (`--kepala`, yang tidak ikut zoom) dibagi faktor zoom (`--zm`) dan isi di atas area tidak, sehingga
 * area selalu menutup sisa layar: zoom keluar = lebih banyak baris, gulir muncul hanya bila memang
 * perlu. Pada zoom 100 % hasilnya persis `calc(100vh - offset)`.
 * Variabel diisi `Layout.tsx` pada <main>; di luar itu dipakai nilai bawaan.
 */
export const tinggiVh = (offset: number): string =>
  `calc((100vh - var(--kepala, 150px) - 24px) / var(--zm, 1) - (${offset}px - var(--kepala, 150px) - 24px))`
