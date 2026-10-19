// Format angka Indonesia: 1.234,56
export const fmtAngka = (n, d = 2) => {
  if (n == null || n === '') return '-'
  return Number(n).toLocaleString('id-ID', {
    minimumFractionDigits: d,
    maximumFractionDigits: d,
  })
}

/**
 * STANDAR DESIMAL VOLUME (m3)
 *   layar : 2 desimal  -> fmtVol
 *   Excel : 4 desimal  (diatur di backend)
 * Pengecualian yang tetap 4 desimal di layar, karena dipakai untuk
 * rekonsiliasi angka dengan dokumen resmi:
 *   - Portal Industri (hasil produksi & penjualan olahan)
 *   - LMKB (mutasi kayu bulat)
 */
export const fmtVol  = n => fmtAngka(n, 2)
export const fmtVol4 = n => fmtAngka(n, 4)
/** Angka dengan jumlah desimal bebas; default tanpa desimal (jumlah batang, keping). */
export const fmtNum = (n, d = 0) => fmtAngka(n, d)

/**
 * Diameter (cm): satu desimal wajib, dua bila datanya memang dua.
 * Dipakai di LHC, pengukuran, LHP, dan bucking — diameter ditulis 31,5 bukan 31,50.
 */
export const fmtDiam = n => {
  if (n == null || n === '') return '-'
  return Number(n).toLocaleString('id-ID', { minimumFractionDigits: 1, maximumFractionDigits: 2 })
}

export const fmtInt = n => {
  if (n == null) return '-'
  return Number(n).toLocaleString('id-ID', { maximumFractionDigits: 0 })
}

// Format Rp
export const fmtRp = n => {
  if (n == null) return '-'
  return 'Rp ' + Number(n).toLocaleString('id-ID', { maximumFractionDigits: 0 })
}

// Format tanggal pendek: 10 Mar 2026
const BLN = ['','Jan','Feb','Mar','Apr','Mei','Jun',
             'Jul','Agu','Sep','Okt','Nov','Des']
export const fmtTgl = str => {
  if (!str) return '-'
  try {
    const d = new Date(str)
    return `${d.getDate()} ${BLN[d.getMonth()+1]} ${d.getFullYear()}`
  } catch { return str }
}

// Format tanggal+jam: 10 Mar 2026 14:32
export const fmtTglJam = str => {
  if (!str) return '-'
  try {
    const d = new Date(str)
    return `${fmtTgl(str)} ${String(d.getHours()).padStart(2,'0')}:${String(d.getMinutes()).padStart(2,'0')}`
  } catch { return str }
}

// Tanggal bergaris miring: 10/03/2026. Dipakai di tabel transaksi yang padat,
// di mana nama bulan membuat kolom melebar.
export const fmtTglSlash = str => {
  if (!str) return '-'
  try {
    const d = new Date(str)
    const dd = String(d.getDate()).padStart(2, '0')
    const mm = String(d.getMonth() + 1).padStart(2, '0')
    return `${dd}/${mm}/${d.getFullYear()}`
  } catch { return str }
}

// 10/03/2026 14:32 — untuk log pemindaian dan riwayat.
export const fmtTglSlashJam = str => {
  if (!str) return '-'
  try {
    const d = new Date(str)
    return `${fmtTglSlash(str)} ${String(d.getHours()).padStart(2,'0')}:${String(d.getMinutes()).padStart(2,'0')}`
  } catch { return str }
}

// Sen, 10 Mar 2026 — laporan harian menyebut hari supaya mudah dicek.
export const fmtTglHari = str => {
  if (!str) return '-'
  try {
    const d = new Date(String(str).length === 10 ? str + 'T00:00:00' : str)
    return d.toLocaleDateString('id-ID',
      { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' })
  } catch { return str }
}

// Koordinat desimal, 6 angka di belakang koma (≈0,1 m).
export const fmtKoord = n => (n == null || n === '' ? '-' : Number(n).toFixed(6))

// Kelompok diameter warna
export const kelDiamBadge = kd => {
  const m = {
    KBK:       'badge-gray',
    KBS:       'badge-green',
    KB_SEDANG: 'badge-amber',
    KB_BESAR:  'badge-red',
  }
  return m[kd] || 'badge-gray'
}

// Status batang badge
export const statusBadge = s => ({
  AKTIF:   'badge-green',
  TERJUAL: 'badge-amber',
  VOID:    'badge-gray',
}[s] || 'badge-gray')
