/**
 * Pilihan No. Po.KO untuk satu set ukuran penjualan produk olahan (Portal Industri) + ringkasan
 * stok Po.KO per kelompok jenis.
 *
 * Daftar = Po.KO yang ada di hasil produksi (GET /industri/po-ko, jenis produk + TPK penjualan).
 * Stok Po.KO dicatat PER KELOMPOK JENIS: tiap Po.KO menampilkan produksi/terjual/sisa per kelompok,
 * dan hanya Po.KO yang memproduksi kelompok set ukuran itu yang bisa dipilih. Boleh memilih
 * beberapa; urutan pilih = urutan alokasi (nomor 1, 2, …). Aturan sama dengan server
 * (`backend-rs/src/industri_poko.rs`): pilihan pertama dihabiskan dulu; kelompok wajib bila Po.KO
 * dicatat per kelompok; sisa kurang = tidak bisa disimpan.
 */
import { useEffect, useRef, useState } from 'react'
import { ChevronDown, X } from 'lucide-react'
import { fmtVol4 as fmtV } from '../../utils/fmt'

export interface PoKoKelompok { kelompok_jenis: string; produksi: number; terjual: number; sisa: number }
export interface PoKo { no_po_ko: string; produksi: number; terjual: number; sisa: number; per_kelompok: PoKoKelompok[] }

const r4 = (x: number) => Math.round(x * 1e4) / 1e4
export const namaKel = (k: string) => (k === 'RC' ? 'Rimba Campuran' : k || '-')

/** Angka Po.KO untuk satu kelompok ('' = semua kelompok). */
export function angkaPo(po: PoKo | undefined, kel: string) {
  const rows = (po?.per_kelompok || []).filter(x => !kel || x.kelompok_jenis === kel)
  const j = (k: 'produksi' | 'terjual' | 'sisa') => r4(rows.reduce((a, x) => a + (x[k] || 0), 0))
  return { produksi: j('produksi'), terjual: j('terjual'), sisa: j('sisa'), ada: rows.length > 0 }
}

export interface HasilAlokasi {
  alokasi: [string, number][]
  tersedia: number
  kurang: number
  kosong: boolean
  /** pelanggaran aturan kelompok (Po.KO tak memproduksi kelompok ini / kelompok belum dipilih) */
  salah: string | null
}

export interface ItemPo { po: string[]; kel: string; vol: number }

/** Alokasi semua set ukuran berurutan (set sebelumnya mengurangi sisa set berikutnya). */
export function alokasiSemua(daftar: PoKo[], items: ItemPo[]): HasilAlokasi[] {
  const pakai = new Map<string, number>()          // `${po}|${kel}`
  const peta = new Map(daftar.map(p => [p.no_po_ko, p]))
  const sisa = (po: string, kel: string) => {
    let dipakai = 0
    pakai.forEach((v, k) => {
      const [p, kk] = k.split('|')
      if (p === po && (!kel || kk === kel || kk === '')) dipakai += v
    })
    return r4(angkaPo(peta.get(po), kel).sisa - dipakai)
  }
  return items.map(it => {
    const dasar = { alokasi: [] as [string, number][], tersedia: 0, kurang: 0, kosong: it.po.length === 0, salah: null as string | null }
    const perKel = (po: string) => (peta.get(po)?.per_kelompok || []).filter(k => k.kelompok_jenis)
    if (!it.kel) {
      const po = it.po.find(p => perKel(p).length > 0)
      if (po) dasar.salah = `Pilih Kelompok Jenis — stok ${po} dicatat per kelompok`
    } else {
      const po = it.po.find(p => !perKel(p).some(k => k.kelompok_jenis === it.kel))
      if (po) dasar.salah = `${po} tidak memproduksi ${namaKel(it.kel)}`
    }
    if (it.vol <= 0 || dasar.salah) return dasar
    const ada = it.po.map(po => [po, Math.max(0, sisa(po, it.kel))] as [string, number])
    const tersedia = r4(ada.reduce((a, x) => a + x[1], 0))
    let butuh = it.vol
    const alokasi: [string, number][] = []
    for (const [po, v] of ada) {
      if (butuh <= 1e-9) break
      const ambil = r4(Math.min(v, butuh))
      if (ambil <= 0) continue
      alokasi.push([po, ambil])
      pakai.set(`${po}|${it.kel}`, (pakai.get(`${po}|${it.kel}`) || 0) + ambil)
      butuh = r4(butuh - ambil)
    }
    return { ...dasar, alokasi, tersedia, kurang: butuh > 1e-6 ? butuh : 0 }
  })
}

/** Set ukuran bermasalah (Po.KO kosong / aturan kelompok / sisa kurang). */
export const bermasalah = (h: HasilAlokasi, vol: number) => vol > 0 && (h.kosong || !!h.salah || h.kurang > 0)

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

  const toggle = (po: string) => ubah(nilai.includes(po) ? nilai.filter(x => x !== po) : [...nilai, po])
  const bahaya = !!hasil && (hasil.kosong || !!hasil.salah || hasil.kurang > 0)
  // Po.KO yang memproduksi kelompok ini di atas, sisanya di bawah (tidak bisa dipilih)
  const urut = [...daftar].sort((a, b) =>
    Number(!kelompok || b.per_kelompok.some(k => k.kelompok_jenis === kelompok)) -
    Number(!kelompok || a.per_kelompok.some(k => k.kelompok_jenis === kelompok)))

  return (
    <div ref={ref} style={{ position: 'relative' }}>
      <button type="button" className="input text-left flex items-center gap-1 flex-wrap"
        style={{ minHeight: 30, height: 'auto', borderColor: bahaya ? 'var(--c-danger)' : undefined }}
        onClick={() => setBuka(o => !o)} title="Pilih satu atau beberapa No. Po.KO dari produksi">
        {nilai.length === 0
          ? <span style={{ color: 'var(--c-text3)' }}>Pilih No. Po.KO…</span>
          : nilai.map((po, i) => {
            const a = angkaPo(daftar.find(p => p.no_po_ko === po), kelompok)
            return (
              <span key={po} className={`badge ${kelompok && !a.ada ? 'badge-red' : 'badge-blue'} inline-flex items-center gap-1`} style={{ fontSize: 11 }}>
                <b>{i + 1}</b> {po}
                {kelompok && <span style={{ opacity: .75 }}>· sisa {fmtV(a.sisa)}</span>}
                <X size={10} style={{ cursor: 'pointer' }} onClick={e => { e.stopPropagation(); toggle(po) }} />
              </span>
            )
          })}
        <ChevronDown size={12} className="ml-auto" style={{ color: 'var(--c-text3)' }} />
      </button>
      {buka && (
        <div style={{
          position: 'absolute', top: '100%', left: 0, zIndex: 40, marginTop: 4, minWidth: 380, maxHeight: 300, overflowY: 'auto',
          background: 'var(--c-surface)', border: '1px solid var(--c-border)', borderRadius: 6, boxShadow: 'var(--shadow-md)',
        }}>
          <div className="px-2 py-1 text-[11px]" style={{ color: 'var(--c-text3)', borderBottom: '1px solid var(--c-border)' }}>
            Stok per kelompok jenis (m³) · kelompok set ini: <b>{namaKel(kelompok)}</b>
          </div>
          {urut.length === 0 && (
            <div className="p-3 text-xs" style={{ color: 'var(--c-text3)' }}>
              Belum ada No. Po.KO di produksi untuk jenis produk &amp; TPK penjualan ini.
            </div>
          )}
          {urut.map(p => {
            const pilih = nilai.indexOf(p.no_po_ko)
            const cocok = !kelompok || p.per_kelompok.some(k => k.kelompok_jenis === kelompok)
            const bisa = cocok || pilih >= 0
            return (
              <label key={p.no_po_ko} className="flex items-start gap-2 px-2 py-1.5 text-xs"
                title={cocok ? '' : `Po.KO ini tidak memproduksi ${namaKel(kelompok)}`}
                style={{ borderBottom: '1px solid var(--c-border)', cursor: bisa ? 'pointer' : 'not-allowed',
                  background: pilih >= 0 ? 'var(--c-surface2)' : undefined, opacity: cocok ? 1 : 0.5 }}>
                <input type="checkbox" className="mt-0.5" checked={pilih >= 0} disabled={!bisa} onChange={() => toggle(p.no_po_ko)} />
                <div className="flex-1 min-w-0">
                  <div className="font-mono">{pilih >= 0 && <b className="mr-1">{pilih + 1}.</b>}{p.no_po_ko}
                    {!cocok && <span className="ml-1" style={{ color: 'var(--c-danger)', fontSize: 11 }}>tidak ada {namaKel(kelompok)}</span>}
                  </div>
                  <div className="flex flex-wrap gap-x-3 mt-0.5">
                    {p.per_kelompok.map(k => {
                      const aktif = k.kelompok_jenis === kelompok
                      return (
                        <span key={k.kelompok_jenis} style={{ fontSize: 11, color: aktif ? 'var(--c-text)' : 'var(--c-text3)', fontWeight: aktif ? 600 : 400 }}>
                          {namaKel(k.kelompok_jenis)}: produksi {fmtV(k.produksi)} · terjual {fmtV(k.terjual)} ·{' '}
                          <span style={{ color: k.sisa <= 0 ? 'var(--c-danger)' : aktif ? 'var(--c-accent)' : undefined }}>sisa {fmtV(k.sisa)}</span>
                        </span>
                      )
                    })}
                  </div>
                </div>
              </label>
            )
          })}
        </div>
      )}
      {hasil?.salah && <div className="mt-0.5" style={{ fontSize: 11, color: 'var(--c-danger)' }}>⚠ {hasil.salah}</div>}
      {hasil && !hasil.salah && nilai.length > 0 && (
        <div className="mt-0.5" style={{ fontSize: 11, color: hasil.kurang > 0 ? 'var(--c-danger)' : 'var(--c-text3)' }}>
          {hasil.kurang > 0
            ? `⚠ Sisa ${namaKel(kelompok)} di Po.KO terpilih ${fmtV(hasil.tersedia)} m³ — kurang ${fmtV(hasil.kurang)} m³`
            : hasil.alokasi.length > 0 && `Alokasi ${namaKel(kelompok)}: ${hasil.alokasi.map(([po, v]) => `${po} ${fmtV(v)}`).join(' · ')} m³`}
        </div>
      )}
      {hasil?.kosong && <div className="mt-0.5" style={{ fontSize: 11, color: 'var(--c-danger)' }}>No. Po.KO wajib dipilih</div>}
    </div>
  )
}

/**
 * Ringkasan stok Po.KO terpilih per kelompok jenis: Produksi · Terjual · Input ini · Sisa setelah
 * input. Ikut berubah saat Po.KO, kelompok, atau volume set ukuran diubah. Baris kurang = merah.
 */
export function RingkasanPoKo({ daftar, items, hasil }: { daftar: PoKo[]; items: ItemPo[]; hasil: HasilAlokasi[] }) {
  const peta = new Map(daftar.map(p => [p.no_po_ko, p]))
  // kebutuhan per (po, kelompok): alokasi + kekurangan (dibebankan ke Po.KO terakhir yang dipilih)
  const input = new Map<string, number>()
  const tambah = (k: string, v: number) => input.set(k, r4((input.get(k) || 0) + v))
  items.forEach((it, i) => {
    const h = hasil[i]
    if (!h || it.vol <= 0 || h.salah) return
    h.alokasi.forEach(([po, v]) => tambah(`${po}|${it.kel}`, v))
    if (h.kurang > 0 && it.po.length) tambah(`${it.po[it.po.length - 1]}|${it.kel}`, h.kurang)
  })
  const dipilih = [...new Set(items.flatMap(it => it.po))]
  const baris: { po: string; kel: string; produksi: number; terjual: number; masuk: number; sisa: number; dipakai: boolean }[] = []
  for (const po of dipilih) {
    const p = peta.get(po)
    for (const k of p?.per_kelompok || []) {
      const masuk = input.get(`${po}|${k.kelompok_jenis}`) || 0
      const dipakai = items.some(it => it.po.includes(po) && it.kel === k.kelompok_jenis)
      baris.push({ po, kel: k.kelompok_jenis, produksi: k.produksi, terjual: k.terjual, masuk, sisa: r4(k.sisa - masuk), dipakai })
    }
  }
  if (!baris.length) return null
  const total = (k: 'produksi' | 'terjual' | 'masuk' | 'sisa', kel: string) => r4(baris.filter(b => b.kel === kel).reduce((a, b) => a + b[k], 0))
  const kelompok = [...new Set(baris.map(b => b.kel))]
  return (
    <div className="mt-3 rounded-lg overflow-hidden" style={{ border: '1px solid var(--c-border)' }}>
      <div className="px-2.5 py-1.5 text-xs font-bold uppercase tracking-wide" style={{ background: 'var(--c-surface2)', color: 'var(--c-text2)' }}>
        Stok No. Po.KO terpilih per kelompok jenis (m³)
      </div>
      <table className="tbl text-xs">
        <thead><tr>
          <th>No. Po.KO</th><th>Kelompok Jenis</th><th className="num">Produksi</th><th className="num">Terjual</th>
          <th className="num">Input ini</th><th className="num">Sisa setelah input</th>
        </tr></thead>
        <tbody>
          {baris.map(b => {
            const kurang = b.sisa < -1e-6
            return (
              <tr key={`${b.po}|${b.kel}`} style={{ opacity: b.dipakai ? 1 : 0.55, background: kurang ? 'var(--c-danger-bg,var(--t-merah-bg2))' : undefined }}>
                <td className="font-mono">{b.po}</td>
                <td>{namaKel(b.kel)}</td>
                <td className="num font-mono">{fmtV(b.produksi)}</td>
                <td className="num font-mono">{fmtV(b.terjual)}</td>
                <td className="num font-mono" style={{ fontWeight: b.masuk > 0 ? 700 : 400 }}>{b.masuk > 0 ? fmtV(b.masuk) : '-'}</td>
                <td className="num font-mono font-bold" style={{ color: kurang ? 'var(--c-danger)' : 'var(--c-accent)' }}>
                  {kurang ? `⚠ ${fmtV(b.sisa)}` : fmtV(b.sisa)}
                </td>
              </tr>
            )
          })}
          {kelompok.map(kel => (
            <tr key={`total-${kel}`} style={{ background: 'var(--c-surface2)', fontWeight: 700 }}>
              <td>Jumlah</td><td>{namaKel(kel)}</td>
              <td className="num font-mono">{fmtV(total('produksi', kel))}</td>
              <td className="num font-mono">{fmtV(total('terjual', kel))}</td>
              <td className="num font-mono">{fmtV(total('masuk', kel))}</td>
              <td className="num font-mono" style={{ color: total('sisa', kel) < -1e-6 ? 'var(--c-danger)' : undefined }}>{fmtV(total('sisa', kel))}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
