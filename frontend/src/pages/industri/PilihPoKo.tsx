/**
 * Pilihan No. Po.KO untuk satu set ukuran penjualan produk olahan (Portal Industri).
 * Daftar = Po.KO yang ada di hasil produksi (GET /industri/po-ko, jenis produk + TPK penjualan),
 * tiap baris menampilkan produksi, terjual, dan sisa untuk kelompok set ukuran ini. Boleh memilih
 * beberapa; urutan pilih = urutan alokasi (nomor 1, 2, …). Aturan alokasi sama dengan server
 * (`backend-rs/src/industri_poko.rs`): pilihan pertama dihabiskan dulu.
 */
import { useEffect, useRef, useState } from 'react'
import { ChevronDown, X } from 'lucide-react'
import { fmtVol4 as fmtV } from '../../utils/fmt'

export interface PoKoKelompok { kelompok_jenis: string; produksi: number; terjual: number; sisa: number }
export interface PoKo { no_po_ko: string; produksi: number; terjual: number; sisa: number; per_kelompok: PoKoKelompok[] }

/** Angka Po.KO untuk satu kelompok ('' = semua kelompok). */
export function angkaPo(po: PoKo | undefined, kel: string) {
  const rows = (po?.per_kelompok || []).filter(x => !kel || x.kelompok_jenis === kel)
  const j = (k: 'produksi' | 'terjual' | 'sisa') => Math.round(rows.reduce((a, x) => a + (x[k] || 0), 0) * 1e4) / 1e4
  return { produksi: j('produksi'), terjual: j('terjual'), sisa: j('sisa') }
}

export interface HasilAlokasi { alokasi: [string, number][]; tersedia: number; kurang: number; kosong: boolean }

/**
 * Alokasi semua set ukuran berurutan (set sebelumnya mengurangi sisa set berikutnya).
 * `items[i]` = { po: daftar terpilih, kel, vol }.
 */
export function alokasiSemua(daftar: PoKo[], items: { po: string[]; kel: string; vol: number }[]): HasilAlokasi[] {
  const pakai = new Map<string, number>()          // `${po}|${kel}`
  const peta = new Map(daftar.map(p => [p.no_po_ko, p]))
  const sisa = (po: string, kel: string) => {
    const dasar = angkaPo(peta.get(po), kel).sisa
    let dipakai = 0
    pakai.forEach((v, k) => {
      const [p, kk] = k.split('|')
      if (p === po && (!kel || kk === kel || kk === '')) dipakai += v
    })
    return Math.round((dasar - dipakai) * 1e4) / 1e4
  }
  return items.map(it => {
    if (it.vol <= 0) return { alokasi: [], tersedia: 0, kurang: 0, kosong: it.po.length === 0 }
    const ada = it.po.map(po => [po, Math.max(0, sisa(po, it.kel))] as [string, number])
    const tersedia = Math.round(ada.reduce((a, x) => a + x[1], 0) * 1e4) / 1e4
    let butuh = it.vol
    const alokasi: [string, number][] = []
    for (const [po, v] of ada) {
      if (butuh <= 1e-9) break
      const ambil = Math.round(Math.min(v, butuh) * 1e4) / 1e4
      if (ambil <= 0) continue
      alokasi.push([po, ambil])
      pakai.set(`${po}|${it.kel}`, (pakai.get(`${po}|${it.kel}`) || 0) + ambil)
      butuh = Math.round((butuh - ambil) * 1e4) / 1e4
    }
    return { alokasi, tersedia, kurang: butuh > 1e-6 ? butuh : 0, kosong: it.po.length === 0 }
  })
}

export default function PilihPoKo({ daftar, nilai, ubah, kelompok, hasil }: {
  daftar: PoKo[]
  nilai: string[]
  ubah: (v: string[]) => void
  kelompok: string
  hasil?: HasilAlokasi
}) {
  const [buka, setBuka] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!buka) return
    const tutup = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setBuka(false) }
    document.addEventListener('mousedown', tutup)
    return () => document.removeEventListener('mousedown', tutup)
  }, [buka])

  // hanya Po.KO yang memproduksi kelompok ini (atau yang sudah terpilih)
  const tampil = daftar.filter(p => nilai.includes(p.no_po_ko) || !kelompok || p.per_kelompok.some(k => k.kelompok_jenis === kelompok))
  const toggle = (po: string) => ubah(nilai.includes(po) ? nilai.filter(x => x !== po) : [...nilai, po])
  const bahaya = !!hasil && (hasil.kosong || hasil.kurang > 0)

  return (
    <div ref={ref} style={{ position: 'relative' }}>
      <button type="button" className="input text-left flex items-center gap-1 flex-wrap"
        style={{ minHeight: 30, height: 'auto', borderColor: bahaya ? 'var(--c-danger)' : undefined }}
        onClick={() => setBuka(o => !o)} title="Pilih satu atau beberapa No. Po.KO dari produksi">
        {nilai.length === 0
          ? <span style={{ color: 'var(--c-text3)' }}>Pilih No. Po.KO…</span>
          : nilai.map((po, i) => (
            <span key={po} className="badge badge-blue inline-flex items-center gap-1" style={{ fontSize: 10 }}>
              <b>{i + 1}</b> {po}
              <X size={10} style={{ cursor: 'pointer' }} onClick={e => { e.stopPropagation(); toggle(po) }} />
            </span>
          ))}
        <ChevronDown size={12} className="ml-auto" style={{ color: 'var(--c-text3)' }} />
      </button>
      {buka && (
        <div style={{
          position: 'absolute', top: '100%', left: 0, zIndex: 40, marginTop: 4, minWidth: 340, maxHeight: 280, overflowY: 'auto',
          background: 'var(--c-surface)', border: '1px solid var(--c-border)', borderRadius: 6, boxShadow: 'var(--shadow-md)',
        }}>
          {tampil.length === 0 && (
            <div className="p-3 text-xs" style={{ color: 'var(--c-text3)' }}>
              Belum ada No. Po.KO di produksi untuk {kelompok || 'produk'} ini (jenis produk &amp; TPK penjualan).
            </div>
          )}
          {tampil.map(p => {
            const a = angkaPo(p, kelompok)
            const pilih = nilai.indexOf(p.no_po_ko)
            const habis = a.sisa <= 0
            return (
              <label key={p.no_po_ko} className="flex items-center gap-2 px-2 py-1.5 text-xs cursor-pointer"
                style={{ borderBottom: '1px solid var(--c-border)', background: pilih >= 0 ? 'var(--c-surface2)' : undefined, opacity: habis && pilih < 0 ? 0.55 : 1 }}>
                <input type="checkbox" checked={pilih >= 0} onChange={() => toggle(p.no_po_ko)} />
                <span className="font-mono flex-1">{pilih >= 0 && <b className="mr-1">{pilih + 1}.</b>}{p.no_po_ko}</span>
                <span className="text-right" style={{ color: 'var(--c-text3)', fontSize: 10 }}>
                  produksi {fmtV(a.produksi)} · terjual {fmtV(a.terjual)}
                </span>
                <span className="font-mono font-bold text-right" style={{ minWidth: 78, color: habis ? 'var(--c-danger)' : 'var(--c-accent)' }}>
                  sisa {fmtV(a.sisa)}
                </span>
              </label>
            )
          })}
        </div>
      )}
      {hasil && nilai.length > 0 && (
        <div className="mt-0.5" style={{ fontSize: 10, color: hasil.kurang > 0 ? 'var(--c-danger)' : 'var(--c-text3)' }}>
          {hasil.kurang > 0
            ? `⚠ Sisa Po.KO terpilih ${fmtV(hasil.tersedia)} m³ — kurang ${fmtV(hasil.kurang)} m³`
            : hasil.alokasi.length > 0 && `Alokasi: ${hasil.alokasi.map(([po, v]) => `${po} ${fmtV(v)}`).join(' · ')} m³`}
        </div>
      )}
      {hasil?.kosong && <div className="mt-0.5" style={{ fontSize: 10, color: 'var(--c-danger)' }}>No. Po.KO wajib dipilih</div>}
    </div>
  )
}
