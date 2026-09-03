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
