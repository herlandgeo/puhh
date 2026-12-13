// Format angka Indonesia: 1.234,56
// unknown: nilai datang dari API/recharts apa adanya; semua dilewatkan Number()
type Angka = unknown
type Waktu = string | number | Date | null | undefined

export const fmtAngka = (n: Angka, d = 2): string => {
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
export const fmtVol  = (n: Angka) => fmtAngka(n, 2)
export const fmtVol4 = (n: Angka) => fmtAngka(n, 4)
/** Angka dengan jumlah desimal bebas; default tanpa desimal (jumlah batang, keping). */
export const fmtNum = (n: Angka, d = 0) => fmtAngka(n, d)

/**
 * Diameter (cm): satu desimal wajib, dua bila datanya memang dua.
 * Dipakai di LHC, pengukuran, LHP, dan bucking — diameter ditulis 31,5 bukan 31,50.
 */
export const fmtDiam = (n: Angka): string => {
  if (n == null || n === '') return '-'
  return Number(n).toLocaleString('id-ID', { minimumFractionDigits: 1, maximumFractionDigits: 2 })
}

export const fmtInt = (n: Angka): string => {
  if (n == null) return '-'
  return Number(n).toLocaleString('id-ID', { maximumFractionDigits: 0 })
}

// Format Rp
export const fmtRp = (n: Angka): string => {
  if (n == null) return '-'
  return 'Rp ' + Number(n).toLocaleString('id-ID', { maximumFractionDigits: 0 })
}

// Format tanggal pendek: 10 Mar 2026
const BLN = ['','Jan','Feb','Mar','Apr','Mei','Jun',
             'Jul','Agu','Sep','Okt','Nov','Des']
export const fmtTgl = (str: Waktu): string => {
  if (!str) return '-'
  try {
    const d = new Date(str)
    return `${d.getDate()} ${BLN[d.getMonth()+1]} ${d.getFullYear()}`
  } catch { return String(str) }
}

// Format bulan dari 'YYYY-MM' (TO_CHAR SQL): 'Nov 2026'
export const fmtBulan = (ym: Waktu): string => {
  const m = /^(\d{4})-(\d{2})/.exec(String(ym ?? ''))
  return m ? `${BLN[+m[2]]} ${m[1]}` : (ym ? String(ym) : '-')
}

const BLN_PANJANG = ['','Januari','Februari','Maret','April','Mei','Juni',
                     'Juli','Agustus','September','Oktober','November','Desember']
// Nama bulan panjang untuk pilihan periode: 'Maret 2026'
export const fmtBulanPanjang = (d: Date): string => `${BLN_PANJANG[d.getMonth() + 1]} ${d.getFullYear()}`

// Format tanggal+jam: 10 Mar 2026 14:32
export const fmtTglJam = (str: Waktu): string => {
  if (!str) return '-'
  try {
    const d = new Date(str)
    return `${fmtTgl(str)} ${String(d.getHours()).padStart(2,'0')}:${String(d.getMinutes()).padStart(2,'0')}`
  } catch { return String(str) }
}

// Tanggal bergaris miring: 10/03/2026. Dipakai di tabel transaksi yang padat,
// di mana nama bulan membuat kolom melebar.
export const fmtTglSlash = (str: Waktu): string => {
  if (!str) return '-'
  try {
    const d = new Date(str)
    const dd = String(d.getDate()).padStart(2, '0')
    const mm = String(d.getMonth() + 1).padStart(2, '0')
    return `${dd}/${mm}/${d.getFullYear()}`
  } catch { return String(str) }
}

// 10/03/2026 14:32 — untuk log pemindaian dan riwayat.
export const fmtTglSlashJam = (str: Waktu): string => {
  if (!str) return '-'
  try {
    const d = new Date(str)
    return `${fmtTglSlash(str)} ${String(d.getHours()).padStart(2,'0')}:${String(d.getMinutes()).padStart(2,'0')}`
  } catch { return String(str) }
}

// Sen, 10 Mar 2026 — laporan harian menyebut hari supaya mudah dicek.
export const fmtTglHari = (str: Waktu): string => {
  if (!str) return '-'
  try {
    const d = new Date(String(str).length === 10 ? str + 'T00:00:00' : str)
    return d.toLocaleDateString('id-ID',
      { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' })
  } catch { return String(str) }
}

// Koordinat desimal, 6 angka di belakang koma (≈0,1 m).
export const fmtKoord = (n: Angka): string => (n == null || n === '' ? '-' : Number(n).toFixed(6))

// Kelompok diameter warna
export const kelDiamBadge = (kd: string): string => {
  const m: Record<string, string> = {
    KBK:       'badge-gray',
    KBS:       'badge-green',
    KB_SEDANG: 'badge-amber',
    KB_BESAR:  'badge-red',
  }
  return m[kd] || 'badge-gray'
}

// Status batang badge
export const statusBadge = (s: string): string => ({
  AKTIF:   'badge-green',
  TERJUAL: 'badge-amber',
  VOID:    'badge-gray',
} as Record<string, string>)[s] || 'badge-gray'

/** Tanggal kalender LOKAL (YYYY-MM-DD) dari jam perangkat. Jangan pakai `toISOString().slice(0,10)`
 *  untuk "hari ini": itu tanggal UTC, sebelum 08.00 WITA masih tanggal kemarin. */
export function tglLokal(d: Date = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** Tanggal dari server ("Fri, 05 Dec 2025 00:00:00 GMT" atau ISO) → YYYY-MM-DD untuk input date. */
export function tglInput(s?: string | null): string {
  if (!s) return ''
  if (/^\d{4}-/.test(s)) return s.slice(0, 10)
  const d = new Date(s)
  return Number.isNaN(d.getTime()) ? '' : d.toISOString().slice(0, 10)
}

/** Tanggal hari ini (zona waktu perangkat) sebagai YYYY-MM-DD; toISOString() memakai UTC → kemarin sebelum 07:00 WIB. */
export function hariIni(d: Date = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}
