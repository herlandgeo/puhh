/**
 * Logika murni palet perintah (Ctrl+K, `components/CariPerintah.tsx`):
 * perintah pita halaman, layar terakhir dibuka, dan pintasan Lacak Kayu.
 */
import type { LucideIcon } from 'lucide-react'
import type { Grup, Tombol } from '../components/PitaPerintah'

export interface ItemPerintah {
  kunci: string
  label: string
  jalur: string
  ikon?: LucideIcon
  jalan: () => void
}

/** Tombol pita halaman yang sedang terbuka → perintah palet (yang nonaktif/tanpa aksi dilewati). */
export function perintahPita(grup: (Grup | false | null | undefined)[]): ItemPerintah[] {
  const out: ItemPerintah[] = []
  for (const g of grup) {
    if (!g) continue
    const tombol = [g.utama, ...(g.kecil || [])].filter((t): t is Tombol => !!t && !!t.aksi && !t.nonaktif)
    for (const t of tombol) {
      const label = t.teks.replace(/\s*\n\s*/g, ' ').trim()
      out.push({ kunci: `pita:${g.label}:${label}`, label, jalur: `Perintah · ${g.label}`, ikon: t.ikon, jalan: t.aksi! })
    }
  }
  return out
}

const KUNCI_TERAKHIR = 'sipuhh_perintah_terakhir'
const MAKS_TERAKHIR = 5

export function bacaTerakhir(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(KUNCI_TERAKHIR) || '[]')
    return Array.isArray(v) ? v.filter(x => typeof x === 'string').slice(0, MAKS_TERAKHIR) : []
  } catch { return [] }
}

/** Taruh `kunci` di depan daftar layar terakhir (tanpa ganda, paling banyak 5). */
export function catatTerakhir(kunci: string, lama: string[] = bacaTerakhir()): string[] {
  const baru = [kunci, ...lama.filter(k => k !== kunci)].slice(0, MAKS_TERAKHIR)
  try { localStorage.setItem(KUNCI_TERAKHIR, JSON.stringify(baru)) } catch { /* penyimpanan penuh/diblokir */ }
  return baru
}

/** Layar yang terakhir dibuka naik ke atas (urutan terbaru dulu) dan diberi tanda di jalurnya. */
export function urutTerakhir(daftar: ItemPerintah[], terakhir: string[]): ItemPerintah[] {
  const atas = terakhir
    .map(k => daftar.find(p => p.kunci === k))
    .filter((p): p is ItemPerintah => !!p)
    .map(p => ({ ...p, jalur: `Terakhir · ${p.jalur}` }))
  return [...atas, ...daftar.filter(p => !terakhir.includes(p.kunci))]
}

/** Teks yang layak dilacak: ≥ 3 karakter dan memuat angka (ID batang, barcode, No. SKSHHK). */
export function layakLacak(q: string): boolean {
  const t = q.trim()
  return t.length >= 3 && /\d/.test(t)
}

/**
 * Peringkat kecocokan (kecil = lebih cocok), `null` = tidak cocok:
 * 0 label diawali kata kunci · 1 label memuat · 2 label+jalur memuat ·
 * 3 huruf-hurufnya berurutan ("pjl" → "Penjualan").
 */
export function skor(label: string, jalur: string, cari: string): number | null {
  const c = cari.trim().toLowerCase()
  if (!c) return 0
  const l = label.toLowerCase(), t = `${l} ${jalur.toLowerCase()}`
  if (l.startsWith(c)) return 0
  if (l.includes(c)) return 1
  if (t.includes(c)) return 2
  let i = 0
  for (const huruf of c) {
    i = t.indexOf(huruf, i)
    if (i === -1) return null
    i += 1
  }
  return 3
}

/** Saring & urutkan menurut `skor`; urutan asli dipertahankan di dalam peringkat yang sama. */
export function saring(daftar: ItemPerintah[], cari: string): ItemPerintah[] {
  return daftar
    .map((p, i) => ({ p, i, s: skor(p.label, p.jalur, cari) }))
    .filter((x): x is { p: ItemPerintah; i: number; s: number } => x.s !== null)
    .sort((a, b) => a.s - b.s || a.i - b.i)
    .map(x => x.p)
}
