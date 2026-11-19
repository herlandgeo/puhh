/**
 * Plugin "Data Ukur Kayu Bulat" — dibangun jadi `dist/data-ukur-<versi>.puhhplugin` oleh `build.mjs`.
 *
 * Data ukur disimpan di perangkat (layanan `penyimpanan`, koleksi `ukur`) sehingga bisa diisi offline.
 * Pohon dicocokkan dengan salinan LHC (layanan `lhc`). Baris draf diajukan ke Pengukuran
 * (`pengajuan:pengukuran`); statusnya diperbarui dari daftar pengajuan: ditolak → kembali draf +
 * catatan, disetujui → "Masuk Pengukuran".
 */
import { StrictMode, useCallback, useEffect, useMemo, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { puhh, GalatPuhh, unduhTeks, type Dok, type Pohon, type Pengajuan, type StatusHost } from './puhh'
import { hitung, kelasDiameter, sortimen, angka, ukuranBersih } from './hitung'

type Status = 'draf' | 'diajukan' | 'masuk'
interface Ukur {
  id_batang: string; tanggal: string; potongan?: string; id_barcode?: string
  kode_blok?: string | null; petak?: string | null; no_pohon?: string | null; jenis?: string | null; kelompok_jenis?: string | null
  jenis_lapangan?: string; kode_tpn?: string; kontraktor?: string; catatan?: string
  p_kotor?: string; dp_kotor?: string; du_kotor?: string; gr_kotor?: string
  p_bersih?: string; dp_bersih?: string; du_bersih?: string; gr_bersih?: string
  status: Status; pengajuan_id?: number | null; no_pengajuan?: string | null; catatan_review?: string | null
}
type Baris = Dok<Ukur>
const KOL = 'ukur'

const pesan = (e: unknown) => (e instanceof GalatPuhh ? e.message : String(e))
const fmt = (n: number, d = 2) => n.toLocaleString('id-ID', { minimumFractionDigits: d, maximumFractionDigits: d })
const tglHariIni = () => new Date().toISOString().slice(0, 10)

function barcodeBatang(dasar: string | undefined, potongan: string | undefined) {
  const b = (dasar || '').replace(/\+/g, '').trim()
  const n = Number(potongan)
  return b && Number.isInteger(n) && n >= 1 && n <= 9 ? `${b}.0${n}` : b
}

/** Baris ukur → kolom templat Pengukuran (yang diperiksa ulang server saat review). */
function keBarisPengukuran(u: Ukur) {
  const b = ukuranBersih(u as unknown as Record<string, unknown>)
  const h = hitung(b)
  return {
    id_batang: u.id_batang, tanggal_pengukuran: u.tanggal, blok_rkt: u.kode_blok || '', petak: u.petak || '',
    kode_tpn: u.kode_tpn || '', jenis: u.jenis || '', id_barcode: barcodeBatang(u.id_barcode, u.potongan),
    no_pohon: u.no_pohon || '', panjang: b.p, diameter_pangkal: b.dp, diameter_ujung: b.du, diameter_rata: h.dr,
    volume: h.vol, keterangan: h.ket, kontraktor: u.kontraktor || '', gr: b.gr || '', pct_gr: h.pct_gr, vol_gr: h.vol_gr,
  }
}

// ── komponen kecil ───────────────────────────────────────────

function Modal({ judul, children, tutup, lebar = 720 }: { judul: string; children: React.ReactNode; tutup: () => void; lebar?: number }) {
  return (
    <div className="latar" onMouseDown={e => e.target === e.currentTarget && tutup()}>
      <div className="modal" style={{ maxWidth: lebar }}>
        <div className="modal-kepala"><b>{judul}</b><button className="btn tipis" onClick={tutup}>✕</button></div>
        <div className="modal-isi">{children}</div>
      </div>
    </div>
  )
}

const TAHAP = ['Draf (perangkat)', 'Diajukan', 'Direview superadmin', 'Disetujui · masuk Pengukuran']
function BarProses({ status }: { status: string }) {
  const tolak = status === 'ditolak'
  const idx = tolak ? 3 : ({ draf: 0, diajukan: 1, ditinjau: 2, disetujui: 3 } as Record<string, number>)[status] ?? 0
  return (
    <div className="proses">
      {TAHAP.map((t, i) => {
        const cls = tolak && i === idx ? 'tolak' : i < idx || (i === idx && status === 'disetujui') ? 'selesai' : i === idx ? 'kini' : ''
        return <div key={t} className={`tahap ${cls}`}><div className="garis" /><span>{tolak && i === idx ? 'Ditolak' : t}</span></div>
      })}
    </div>
  )
}

const LABEL: Record<string, string> = { draf: 'Draf', diajukan: 'Diajukan', masuk: 'Masuk Pengukuran', ditinjau: 'Direview', disetujui: 'Disetujui', ditolak: 'Ditolak' }
const Lencana = ({ s }: { s: string }) => <span className={`lencana l-${s}`}>{LABEL[s] || s}</span>

// ── aplikasi ─────────────────────────────────────────────────

function App() {
  const [st, setSt] = useState<StatusHost | null>(null)
  const [baris, setBaris] = useState<Baris[]>([])
  const [pengajuan, setPengajuan] = useState<Pengajuan[] | null>(null)
  const [tab, setTab] = useState<'ukur' | 'pengajuan'>('ukur')
  const [pilih, setPilih] = useState<Set<string>>(new Set())
  const [form, setForm] = useState<{ id?: string; data: Ukur } | null>(null)
  const [sinkron, setSinkron] = useState(false)
  const [info, setInfo] = useState<{ teks: string; galat?: boolean } | null>(null)
  const [cari, setCari] = useState('')

  const kabar = (teks: string, galat = false) => { setInfo({ teks, galat }); setTimeout(() => setInfo(null), 5000) }

  const muat = useCallback(async () => {
    try {
      const [s, d] = await Promise.all([puhh.info.status(), puhh.simpan.daftar<Ukur>(KOL)])
      setSt(s); setBaris(d)
      if (s.online) await selaraskan(d)
    } catch (e) { kabar(pesan(e), true) }
  }, [])

  /** Status pengajuan di server → status baris di perangkat. */
  const selaraskan = async (d: Baris[]) => {
    let daftar: Pengajuan[]
    try { daftar = await puhh.pengajuan.daftar() } catch { return }
    setPengajuan(daftar)
    const peta = new Map(daftar.map(p => [p.id, p]))
    let berubah = false
    for (const b of d) {
      if (b.data.status !== 'diajukan' || !b.data.pengajuan_id) continue
      const p = peta.get(b.data.pengajuan_id)
      const baru: Ukur | null = !p ? { ...b.data, status: 'draf', pengajuan_id: null, no_pengajuan: null }
        : p.status === 'ditolak' ? { ...b.data, status: 'draf', catatan_review: p.catatan }
        : p.status === 'disetujui' ? { ...b.data, status: 'masuk' } : null
      if (baru) { await puhh.simpan.tulis(KOL, baru, b.id); berubah = true }
    }
    if (berubah) setBaris(await puhh.simpan.daftar<Ukur>(KOL))
  }

  useEffect(() => { muat() }, [muat])

  const tampil = useMemo(() => {
    const q = cari.trim().toLowerCase()
    return baris
      .filter(b => !q || [b.data.id_batang, b.data.id_barcode, b.data.petak, b.data.jenis].some(x => (x || '').toLowerCase().includes(q)))
      .sort((a, b) => (b.data.tanggal || '').localeCompare(a.data.tanggal || '') || b.diubah.localeCompare(a.diubah))
  }, [baris, cari])
  const draf = baris.filter(b => b.data.status === 'draf')
  const totalVol = tampil.reduce((s, b) => s + hitung(ukuranBersih(b.data as unknown as Record<string, unknown>)).vol, 0)

  const ajukan = async () => {
    const ids = [...pilih].filter(id => draf.some(b => b.id === id))
    const pilihan = (ids.length ? draf.filter(b => ids.includes(b.id)) : draf).filter(b => b.data.id_barcode)
    if (!pilihan.length) { kabar('Tidak ada baris draf yang sudah dicocokkan dengan LHC', true); return }
    if (!confirm(`Ajukan ${pilihan.length} baris ke Pengukuran? Baris yang diajukan tidak bisa diubah sampai diputus superadmin.`)) return
    try {
      const r = await puhh.pengajuan.kirim('pengukuran', pilihan.map(b => keBarisPengukuran(b.data)), pilihan.map(b => b.id))
      for (const b of pilihan) await puhh.simpan.tulis(KOL, { ...b.data, status: 'diajukan', pengajuan_id: r.id, no_pengajuan: r.no_pengajuan, catatan_review: null }, b.id)
      kabar(`Pengajuan ${r.no_pengajuan} terkirim (${r.jumlah} batang)`)
      setPilih(new Set()); await muat(); setTab('pengajuan')
    } catch (e) { kabar(pesan(e), true) }
  }

  const hapus = async (b: Baris) => {
    if (!confirm(`Hapus baris ${b.data.id_batang} dari perangkat?`)) return
    await puhh.simpan.hapus(KOL, b.id); muat()
  }

  const tarik = async (p: Pengajuan) => {
    if (!confirm(`Tarik pengajuan ${p.no_pengajuan}? Barisnya kembali menjadi draf.`)) return
    try {
      await puhh.pengajuan.tarik(p.id)
      for (const b of baris.filter(x => x.data.pengajuan_id === p.id))
        await puhh.simpan.tulis(KOL, { ...b.data, status: 'draf', pengajuan_id: null, no_pengajuan: null }, b.id)
      kabar('Pengajuan ditarik'); muat()
    } catch (e) { kabar(pesan(e), true) }
  }

  const ekspor = () => {
    const kolom = ['id_batang', 'tanggal', 'potongan', 'id_barcode', 'kode_blok', 'petak', 'no_pohon', 'jenis', 'jenis_lapangan',
      'p_kotor', 'dp_kotor', 'du_kotor', 'gr_kotor', 'p_bersih', 'dp_bersih', 'du_bersih', 'gr_bersih', 'status'] as const
    const sel = (v: unknown) => { const t = String(v ?? ''); return /[;"\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t }
    const isi = [[...kolom, 'd_rata', 'pct_gr', 'volume', 'sortimen'].join(';'),
      ...tampil.map(b => {
        const h = hitung(ukuranBersih(b.data as unknown as Record<string, unknown>))
        return [...kolom.map(k => sel(b.data[k])), h.dr, String(h.pct_gr).replace('.', ','), String(h.vol).replace('.', ','), sortimen(h.dr)].join(';')
      })].join('\r\n')
    unduhTeks(`Data Ukur ${tglHariIni()}.csv`, isi)
  }

  return (
    <div className="hal">
      <div className="kepala">
        <div>
          <div className="judul">Data Ukur Kayu Bulat</div>
          <div className="redup">
            {st ? <>{st.online ? <span className="titik hijau" /> : <span className="titik kuning" />}{st.online ? 'Online' : 'Offline — data tetap tersimpan di perangkat'}
              {' · '}LHC tersimpan {st.lhc.toLocaleString('id-ID')} pohon{st.sinkron_terakhir ? ` (sinkron ${st.sinkron_terakhir})` : ' (belum sinkron)'}</> : 'Memuat…'}
          </div>
        </div>
        <div className="aksi">
          <button className="btn" onClick={() => setSinkron(true)} disabled={!st?.online}>⟳ Sinkron LHC</button>
          <button className="btn" onClick={ekspor} disabled={!tampil.length}>⤓ Ekspor CSV</button>
          <button className="btn" onClick={ajukan} disabled={!st?.online || !draf.length}>➤ {pilih.size ? `Ajukan ${pilih.size} terpilih` : 'Ajukan semua draf'}</button>
          <button className="btn utama" onClick={() => setForm({ data: { id_batang: '', tanggal: tglHariIni(), status: 'draf' } })}>＋ Tambah ukur</button>
        </div>
      </div>
      {info && <div className={`kabar ${info.galat ? 'galat' : ''}`}>{info.teks}</div>}

      <div className="tab">
        <button className={tab === 'ukur' ? 'aktif' : ''} onClick={() => setTab('ukur')}>Data ukur ({baris.length})</button>
        <button className={tab === 'pengajuan' ? 'aktif' : ''} onClick={() => { setTab('pengajuan'); muat() }}>Pengajuan saya</button>
      </div>

      {tab === 'ukur' && (
        <>
          <div className="baris-alat">
            <input className="input" placeholder="Cari no. batang / barcode / petak / jenis" value={cari} onChange={e => setCari(e.target.value)} />
            <span className="redup">{tampil.length} batang · {fmt(totalVol)} m³</span>
          </div>
          <div className="tabel-wadah">
            <table className="tabel">
              <thead><tr>
                <th><input type="checkbox" checked={pilih.size > 0 && pilih.size === draf.length}
                  onChange={e => setPilih(e.target.checked ? new Set(draf.map(b => b.id)) : new Set())} /></th>
                <th>Status</th><th>No. Batang</th><th>Tanggal</th><th>ID Barcode</th><th>Petak</th><th>Pohon</th><th>Jenis (LHC)</th>
                <th className="num">P (m)</th><th className="num">D rata</th><th className="num">% Gr</th><th className="num">Volume (m³)</th><th>Sortimen</th><th>Catatan review</th><th />
              </tr></thead>
              <tbody>
                {tampil.length === 0 && <tr><td colSpan={15} className="kosong">
                  {st?.lhc ? 'Belum ada data. Klik Tambah ukur.' : 'Sinkronkan LHC dulu (butuh koneksi), lalu tambah data ukur.'}</td></tr>}
                {tampil.map(b => {
                  const u = b.data
                  const h = hitung(ukuranBersih(u as unknown as Record<string, unknown>))
                  return (
                    <tr key={b.id} onDoubleClick={() => u.status === 'draf' && setForm({ id: b.id, data: u })}>
                      <td>{u.status === 'draf' && <input type="checkbox" checked={pilih.has(b.id)}
                        onChange={e => setPilih(p => { const n = new Set(p); if (e.target.checked) n.add(b.id); else n.delete(b.id); return n })} />}</td>
                      <td><Lencana s={u.status} /></td>
                      <td>{u.id_batang}</td><td>{u.tanggal}</td>
                      <td className="mono">{u.id_barcode ? barcodeBatang(u.id_barcode, u.potongan) : <span className="lencana l-draf">belum cocok LHC</span>}</td>
                      <td>{u.petak}</td><td>{u.no_pohon}</td><td>{u.jenis}</td>
                      <td className="num">{fmt(h.dr ? ukuranBersih(u as unknown as Record<string, unknown>).p : 0)}</td>
                      <td className="num">{h.dr}</td><td className="num">{h.pct_gr}</td><td className="num">{fmt(h.vol)}</td>
                      <td>{sortimen(h.dr)}</td>
                      <td className="merah">{u.catatan_review}</td>
                      <td className="nowrap">
                        {u.status === 'draf' && <button className="btn tipis" onClick={() => setForm({ id: b.id, data: u })}>Ubah</button>}
                        {u.status !== 'diajukan' && <button className="btn tipis" onClick={() => hapus(b)}>Hapus</button>}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </>
      )}

      {tab === 'pengajuan' && (
        <div className="daftar">
          {!st?.online && <div className="kabar galat">Offline — daftar pengajuan butuh koneksi.</div>}
          {pengajuan?.length === 0 && <div className="redup">Belum ada pengajuan.</div>}
          {(pengajuan || []).map(p => (
            <div key={p.id} className="kartu">
              <div className="kartu-kepala">
                <b className="mono">{p.no_pengajuan}</b><Lencana s={p.status} />
                <span>{p.jumlah} batang · {fmt(Number(p.volume))} m³</span>
                <span className="redup">{new Date(p.diajukan_pada).toLocaleString('id-ID')}</span>
                <span className="isi" />
                {['diajukan', 'ditinjau'].includes(p.status) && <button className="btn tipis" onClick={() => tarik(p)}>Tarik</button>}
              </div>
              <BarProses status={p.status} />
              {p.catatan && <div className="merah">Catatan superadmin: {p.catatan}</div>}
              {p.hasil_pesan && <div className="redup">{p.hasil_pesan}</div>}
            </div>
          ))}
        </div>
      )}

      {form && <FormUkur awal={form} semua={baris} tutup={() => setForm(null)} tersimpan={() => { setForm(null); muat() }} />}
      {sinkron && <ModalSinkron awal={st?.blok || []} tutup={() => setSinkron(false)} selesai={t => { setSinkron(false); kabar(t); muat() }} />}
    </div>
  )
}

// ── formulir ─────────────────────────────────────────────────

function FormUkur({ awal, semua, tutup, tersimpan }: { awal: { id?: string; data: Ukur }; semua: Baris[]; tutup: () => void; tersimpan: () => void }) {
  const [f, setF] = useState<Ukur>({ ...awal.data })
  const [q, setQ] = useState('')
  const [petak, setPetak] = useState(awal.data.petak || '')
  const [hasil, setHasil] = useState<Pohon[]>([])
  const [galat, setGalat] = useState('')
  const set = (k: keyof Ukur, v: string) => setF(x => ({ ...x, [k]: v }))

  useEffect(() => {
    if (!q.trim() && !petak.trim()) { setHasil([]); return }
    const t = setTimeout(() => { puhh.lhc.cari({ cari: q, petak }).then(setHasil).catch(() => {}) }, 250)
    return () => clearTimeout(t)
  }, [q, petak])

  const kotor = hitung({ p: angka(f.p_kotor) ?? 0, dp: angka(f.dp_kotor) ?? 0, du: angka(f.du_kotor) ?? 0, gr: angka(f.gr_kotor) ?? 0 })
  const bersih = hitung(ukuranBersih(f as unknown as Record<string, unknown>))

  const simpan = async () => {
    setGalat('')
    const id = f.id_batang.trim()
    if (!id) return setGalat('No. batang wajib diisi')
    if (!/^\d{4}-\d{2}-\d{2}$/.test(f.tanggal)) return setGalat('Tanggal wajib diisi')
    if (!(angka(f.p_kotor) || angka(f.p_bersih))) return setGalat('Panjang wajib diisi')
    if (!angka(f.dp_kotor) || !angka(f.du_kotor)) return setGalat('Diameter pangkal & ujung (kotor) wajib diisi')
    if ((angka(f.dp_bersih) ?? angka(f.dp_kotor)!) < (angka(f.du_bersih) ?? angka(f.du_kotor)!)) return setGalat('Diameter pangkal lebih kecil dari diameter ujung')
    if (f.potongan && !/^[1-9]$/.test(f.potongan.trim())) return setGalat('Potongan harus 1–9 atau kosong')
    if (semua.some(b => b.id !== awal.id && b.data.status !== 'masuk' && b.data.id_batang.toUpperCase() === id.toUpperCase()))
      return setGalat(`No. batang ${id} sudah ada`)
    let data: Ukur = { ...f, id_batang: id, status: 'draf' }
    if (f.id_barcode?.trim()) {
      const p = await puhh.lhc.ambil(f.id_barcode.trim()).catch(() => null)
      if (!p) return setGalat(`Barcode ${f.id_barcode} tidak ada di LHC tersimpan. Sinkronkan LHC bloknya atau kosongkan barcode.`)
      data = { ...data, id_barcode: p.id_barcode, kode_blok: p.kode_blok, petak: p.petak, no_pohon: p.no_pohon, jenis: p.jenis, kelompok_jenis: p.kelompok_jenis }
    }
    try { await puhh.simpan.tulis(KOL, data, awal.id); tersimpan() } catch (e) { setGalat(pesan(e)) }
  }

  const inp = (k: keyof Ukur, label: string, ph = '') => (
    <label className="isian"><span>{label}</span><input className="input num" inputMode="decimal" value={(f[k] as string) ?? ''} placeholder={ph} onChange={e => set(k, e.target.value)} /></label>
  )
  return (
    <Modal judul={awal.id ? `Ubah ukur ${awal.data.id_batang}` : 'Tambah data ukur'} tutup={tutup} lebar={860}>
      <div className="kisi4">
        <label className="isian"><span>No. Batang *</span><input className="input" value={f.id_batang} placeholder="mis. C1303" onChange={e => set('id_batang', e.target.value)} /></label>
        <label className="isian"><span>Tanggal *</span><input type="date" className="input" value={f.tanggal} onChange={e => set('tanggal', e.target.value)} /></label>
        <label className="isian"><span>Potongan</span><input className="input" value={f.potongan ?? ''} placeholder="kosong / 1–4" onChange={e => set('potongan', e.target.value)} /></label>
        <label className="isian"><span>TPn</span><input className="input" value={f.kode_tpn ?? ''} onChange={e => set('kode_tpn', e.target.value)} /></label>
        <label className="isian"><span>Jenis lapangan</span><input className="input" value={f.jenis_lapangan ?? ''} onChange={e => set('jenis_lapangan', e.target.value)} /></label>
        <label className="isian"><span>Kontraktor</span><input className="input" value={f.kontraktor ?? ''} onChange={e => set('kontraktor', e.target.value)} /></label>
        <label className="isian lebar2"><span>Catatan</span><input className="input" value={f.catatan ?? ''} onChange={e => set('catatan', e.target.value)} /></label>
      </div>
      <fieldset>
        <legend>Pohon LHC</legend>
        <div className="kisi3">
          <label className="isian"><span>Cari barcode / no. pohon</span><input className="input" value={q} onChange={e => setQ(e.target.value)} /></label>
          <label className="isian"><span>Petak</span><input className="input" value={petak} onChange={e => setPetak(e.target.value)} /></label>
          <label className="isian"><span>Barcode terpilih</span><input className="input mono" value={f.id_barcode ?? ''} onChange={e => set('id_barcode', e.target.value)} /></label>
        </div>
        {f.id_barcode && f.jenis && <div className="redup">{f.kode_blok} · petak {f.petak} · pohon {f.no_pohon} · {f.jenis}</div>}
        {hasil.length > 0 && (
          <div className="pilihan">
            {hasil.map(p => (
              <div key={p.id_barcode} className="opsi" onClick={() => { setF(x => ({ ...x, id_barcode: p.id_barcode, kode_blok: p.kode_blok, petak: p.petak, no_pohon: p.no_pohon, jenis: p.jenis, kelompok_jenis: p.kelompok_jenis })); setHasil([]); setQ('') }}>
                <span className="mono">{p.id_barcode}</span><span>{p.petak}</span><span>pohon {p.no_pohon}</span><span>{p.jenis}</span><span>{p.diameter ?? '-'} cm</span>
              </div>
            ))}
          </div>
        )}
      </fieldset>
      <div className="kisi2">
        <fieldset>
          <legend>Ukuran kotor</legend>
          <div className="kisi4">{inp('p_kotor', 'Panjang (m)')}{inp('dp_kotor', 'D pangkal')}{inp('du_kotor', 'D ujung')}{inp('gr_kotor', 'Gerowong')}</div>
          <div className="redup">D rata {kotor.dr} cm · {kotor.ket} · Volume <b>{fmt(kotor.vol)}</b> m³</div>
        </fieldset>
        <fieldset>
          <legend>Ukuran bersih (kosong = ikut kotor)</legend>
          <div className="kisi4">{inp('p_bersih', 'Panjang (m)', f.p_kotor)}{inp('dp_bersih', 'D pangkal', f.dp_kotor)}{inp('du_bersih', 'D ujung', f.du_kotor)}{inp('gr_bersih', 'Gerowong', f.gr_kotor)}</div>
          <div className="redup">D rata {bersih.dr} cm · {kelasDiameter(bersih.dr)} · {sortimen(bersih.dr)} · {bersih.ket} · Volume <b>{fmt(bersih.vol)}</b> m³</div>
        </fieldset>
      </div>
      {galat && <div className="kabar galat">{galat}</div>}
      <div className="kaki"><button className="btn" onClick={tutup}>Batal</button><button className="btn utama" onClick={simpan}>Simpan</button></div>
    </Modal>
  )
}

function ModalSinkron({ awal, tutup, selesai }: { awal: string[]; tutup: () => void; selesai: (t: string) => void }) {
  const [blok, setBlok] = useState<{ kode_blok: string; pohon: number; tahun: string | null }[] | null>(null)
  const [pilih, setPilih] = useState<Set<string>>(new Set(awal))
  const [sibuk, setSibuk] = useState(false)
  const [galat, setGalat] = useState('')
  useEffect(() => { puhh.lhc.blok().then(setBlok).catch(e => setGalat(pesan(e))) }, [])
  const jalan = async () => {
    setSibuk(true)
    try { const r = await puhh.lhc.sinkron([...pilih]); selesai(`LHC tersimpan di perangkat: ${r.lhc.toLocaleString('id-ID')} pohon`) }
    catch (e) { setGalat(pesan(e)) } finally { setSibuk(false) }
  }
  return (
    <Modal judul="Sinkron LHC ke perangkat" tutup={tutup} lebar={560}>
      <div className="redup">Pilih blok yang akan diukur. LHC blok terpilih disimpan di perangkat supaya pencocokan tetap jalan tanpa internet.</div>
      {galat && <div className="kabar galat">{galat}</div>}
      {!blok ? !galat && <div className="redup">Memuat…</div> : (
        <div className="pilihan tinggi">
          {blok.map(b => (
            <label key={b.kode_blok} className="opsi">
              <input type="checkbox" checked={pilih.has(b.kode_blok)} onChange={e => setPilih(p => { const n = new Set(p); if (e.target.checked) n.add(b.kode_blok); else n.delete(b.kode_blok); return n })} />
              <span>{b.kode_blok}</span><span>{b.tahun}</span><span className="num">{Number(b.pohon).toLocaleString('id-ID')} pohon</span>
            </label>
          ))}
        </div>
      )}
      <div className="kaki"><button className="btn" onClick={tutup}>Tutup</button>
        <button className="btn utama" onClick={jalan} disabled={sibuk || !pilih.size}>{sibuk ? 'Menyinkronkan…' : 'Sinkron'}</button></div>
    </Modal>
  )
}

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>)
