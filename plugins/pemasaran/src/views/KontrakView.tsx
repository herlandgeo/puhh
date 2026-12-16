/**
 * Pembeli (master buyers) & kontrak. Semua input di sini DIAJUKAN, bukan langsung tersimpan:
 * tiap pengajuan menunggu persetujuan superadmin / penyetuju yang ditentukan (Manager Pemasaran).
 * Sama dengan Master Data → Pembeli: buyer & PO bisa diubah, perpanjangan/addendum ditampilkan & bisa dibuat/diubah.
 */
import { Fragment, useMemo, useState, type FormEvent, type ReactNode } from 'react'
import { api, type Buyer, type Diajukan, type MutasiKontrak, type Po, type TahapKontrak } from '../api'
import {
  KOLOM_BLOK, angka, badanPerpanjangan, badanBlok, blokKeInput, blokKosong, tglInput, validasiBlok, blokTanpaHarga, badanPo, fmtAngka, fmtRp, fmtTgl, poKeInput, ppKeInput, validasiBuyer, validasiPerpanjangan, validasiPo,
  type BlokPpInput, type BuyerInput, type Galat, type Perpanjangan, type PerpanjanganInput, type PoInput,
} from '../domain/pemasaran'
import { Kosong, Pesan, useMuat } from '../ui'

type Mode =
  | { tipe: 'buyer-baru' } | { tipe: 'buyer-ubah' } | { tipe: 'po-baru' } | { tipe: 'po-ubah'; po: Po }
  | { tipe: 'po-blok'; po: Po }
  | { tipe: 'pp'; po: Po; pp?: Perpanjangan }
  | { tipe: 'mutasi' } | { tipe: 'mutasi-batal'; m: MutasiKontrak }
  | null

const KUNCI_BUYER: (keyof BuyerInput)[] = [
  'kode_customer', 'nama_customer', 'alamat', 'kota', 'provinsi', 'nama_pic', 'jabatan_pic', 'hp_pic', 'email',
  'no_npwp', 'no_siup', 'no_iui', 'no_kontrak', 'tgl_kontrak', 'tgl_kontrak_berakhir',
]

export default function KontrakView() {
  const [cari, setCari] = useState('')
  const [pilih, setPilih] = useState<Buyer | null>(null)
  const [mode, setMode] = useState<Mode>(null)
  const [kabar, setKabar] = useState<Diajukan | null>(null)
  const buyers = useMuat(() => api.buyers(), [])
  const po = useMuat(() => (pilih ? api.po(pilih.id) : Promise.resolve([] as Po[])), [pilih?.id])
  // semua perpanjangan/addendum tiap PO buyer terpilih
  const pp = useMuat(
    () => (pilih && po.data?.length
      ? Promise.all(po.data.map(p => api.perpanjangan(pilih.id, p.id).then(r => [p.id, r] as const))).then(x => new Map(x))
      : Promise.resolve(new Map<number, Perpanjangan[]>())),
    [po.data],
  )
  const mutasi = useMuat(() => (pilih ? api.mutasiKontrak(pilih.id) : Promise.resolve([] as MutasiKontrak[])), [pilih?.id])
  // volume bersih mutasi (masuk − keluar) per PO, mutasi batal tidak dihitung
  const bersih = (idPo: number, kel: 'Meranti' | 'RC') => (mutasi.data ?? [])
    .filter(m => !m.dibatalkan_pada)
    .reduce((t, m) => t + (m.id_po_tujuan === idPo && (m.kelompok_tujuan ?? m.kelompok) === kel ? m.volume_m3 : 0)
      - (m.id_po_asal === idPo && m.kelompok === kel ? m.volume_m3 : 0), 0)

  const daftar = useMemo(() => {
    const q = cari.trim().toLowerCase()
    const semua = buyers.data ?? []
    return q ? semua.filter(b => `${b.kode_customer} ${b.nama_customer}`.toLowerCase().includes(q)) : semua
  }, [buyers.data, cari])

  const setelahAjuan = (d: Diajukan) => { setKabar(d); setMode(null) }
  const buka = (m: Mode) => { setKabar(null); setMode(m) }

  return (
    <div className="dua-kolom">
      <aside className="panel-kiri">
        <div className="baris-alat">
          <input className="input" placeholder="Cari buyer" value={cari} onChange={e => setCari(e.target.value)} />
          <button className="btn utama" onClick={() => buka({ tipe: 'buyer-baru' })}>+ Buyer</button>
        </div>
        {buyers.galat && <Pesan jenis="galat">{buyers.galat}</Pesan>}
        <ul className="daftar-buyer">
          {daftar.map(b => (
            <li key={b.id} className={pilih?.id === b.id ? 'aktif' : ''} onClick={() => { setPilih(b); setMode(null); setKabar(null) }}>
              <div className="nama">{b.nama_customer}</div>
              <div className="redup mono">{b.kode_customer}{b.kota ? ` · ${b.kota}` : ''}</div>
            </li>
          ))}
          {!buyers.memuat && daftar.length === 0 && <Kosong>Tidak ada buyer.</Kosong>}
        </ul>
      </aside>

      <section className="panel-kanan">
        {kabar && <Pesan jenis="kabar">{kabar.pesan} <span className="redup">Status: menunggu persetujuan.</span></Pesan>}
        {mode?.tipe === 'buyer-baru' && <FormBuyer onSelesai={setelahAjuan} onBatal={() => setMode(null)} />}
        {!pilih && mode?.tipe !== 'buyer-baru' && <Kosong>Pilih buyer di kiri untuk melihat kontrak & harga.</Kosong>}

        {pilih && (
          <>
            <div className="kepala-buyer">
              <div>
                <h2>{pilih.nama_customer}</h2>
                <div className="redup">{pilih.kode_customer} · {[pilih.alamat, pilih.kota, pilih.provinsi].filter(Boolean).join(', ') || 'alamat belum diisi'}</div>
              </div>
              <div className="baris-alat">
                <button className="btn" onClick={() => buka({ tipe: 'buyer-ubah' })}>Ubah buyer</button>
                {(po.data?.length ?? 0) > 0 && <button className="btn" onClick={() => buka({ tipe: 'mutasi' })}>Mutasi sisa kontrak</button>}
                <button className="btn utama" onClick={() => buka({ tipe: 'po-baru' })}>+ PO / kontrak</button>
              </div>
            </div>

            {mode?.tipe === 'buyer-ubah' && <FormBuyer awal={pilih} onSelesai={setelahAjuan} onBatal={() => setMode(null)} />}

            <dl className="info-buyer">
              <Info label="PIC" nilai={[pilih.nama_pic, pilih.jabatan_pic].filter(Boolean).join(' · ')} />
              <Info label="Kontak" nilai={[pilih.hp_pic, pilih.email].filter(Boolean).join(' · ')} />
              <Info label="SIUP" nilai={pilih.no_siup} />
              <Info label="IUI" nilai={pilih.no_iui} />
              <Info label="NPWP" nilai={pilih.no_npwp} />
            </dl>

            {mode?.tipe === 'po-baru' && <FormPo onSelesai={setelahAjuan} onBatal={() => setMode(null)} idBuyer={pilih.id} />}
            {mode?.tipe === 'po-ubah' && <FormPo po={mode.po} onSelesai={setelahAjuan} onBatal={() => setMode(null)} idBuyer={pilih.id} />}
            {mode?.tipe === 'po-blok' && <FormBlokPo po={mode.po} idBuyer={pilih.id} onSelesai={setelahAjuan} onBatal={() => setMode(null)} />}
            {mode?.tipe === 'mutasi' && <FormMutasi idBuyer={pilih.id} pos={po.data ?? []} onSelesai={setelahAjuan} onBatal={() => setMode(null)} />}
            {mode?.tipe === 'mutasi-batal' && <FormBatalMutasi idBuyer={pilih.id} m={mode.m} onSelesai={setelahAjuan} onBatal={() => setMode(null)} />}
            {mode?.tipe === 'pp' && <FormPerpanjangan po={mode.po} pp={mode.pp} idBuyer={pilih.id} onSelesai={setelahAjuan} onBatal={() => setMode(null)} />}

            <h3>PO / kontrak, perpanjangan & harga</h3>
            {po.galat && <Pesan jenis="galat">{po.galat}</Pesan>}
            {pp.galat && <Pesan jenis="galat">Perpanjangan: {pp.galat}</Pesan>}
            {po.data && po.data.length === 0 ? <Kosong>Belum ada PO/kontrak untuk buyer ini.</Kosong> : (
              <div className="tabel-wadah">
                <table className="tabel">
                  <thead>
                    <tr>
                      <th>No. PO/Kontrak</th><th>Masa berlaku</th>
                      <th className="num">Vol. Meranti (m³)</th><th className="num">Vol. RC (m³)</th>
                      <th className="num">Harga Meranti /m³</th><th className="num">Harga RC /m³</th><th className="num">Harga KI /m³</th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody>
                    {(po.data ?? []).map(p => {
                      const daftarPp = pp.data?.get(p.id) ?? []
                      const tm = daftarPp.reduce((s, x) => s + angka(x.volume_meranti_m3), 0)
                      const tr = daftarPp.reduce((s, x) => s + angka(x.volume_rc_m3), 0)
                      const [mm, mr] = [bersih(p.id, 'Meranti'), bersih(p.id, 'RC')]
                      return (
                        <Fragment key={p.id}>
                          <tr>
                            <td className="mono"><b>{p.no_po_kontrak}</b></td>
                            <td>{fmtTgl(p.tgl_mulai)} – {fmtTgl(p.tgl_berakhir)}</td>
                            <td className="num">{fmtAngka(p.volume_meranti_m3)}</td>
                            <td className="num">{fmtAngka(p.volume_rc_m3)}</td>
                            <td className="num">{fmtRp(p.harga_meranti_rp)}</td>
                            <td className="num">{fmtRp(p.harga_rc_rp)}</td>
                            <td className="num">{fmtRp(p.harga_ki_rp)}</td>
                            <td>
                              <button className="btn tipis" onClick={() => buka({ tipe: 'po-ubah', po: p })}>Ubah PO</button>{' '}
                              <button className="btn tipis" onClick={() => buka({ tipe: 'po-blok', po: p })}>Pilih blok</button>{' '}
                              <button className="btn tipis" onClick={() => buka({ tipe: 'pp', po: p })}>+ Perpanjangan</button>
                            </td>
                          </tr>
                          {daftarPp.map(x => (
                            <tr key={`pp-${x.id}`}>
                              <td>↳ {x.judul}{x.keterangan ? <span className="redup"> · {x.keterangan}</span> : null}</td>
                              <td>{fmtTgl(x.tgl_mulai)} – {fmtTgl(x.tgl_berakhir)}</td>
                              <td className="num">+{fmtAngka(x.volume_meranti_m3)}</td>
                              <td className="num">+{fmtAngka(x.volume_rc_m3)}</td>
                              {(['harga_meranti_rp', 'harga_rc_rp', 'harga_ki_rp'] as const).map(k => (
                                <td key={k} className="num">
                                  {k !== 'harga_ki_rp' && (angka(x[k] ?? 0) > 0 ? <div>{fmtRp(x[k] ?? 0)}</div> : <div className="redup">harga awal</div>)}
                                  {x.blok?.map(b => angka(b[k] ?? 0) > 0 && <div key={b.kode_blok}><span className="redup">{b.kode_blok}:</span> {fmtRp(b[k] ?? 0)}</div>)}
                                </td>
                              ))}
                              <td><button className="btn tipis" onClick={() => buka({ tipe: 'pp', po: p, pp: x })}>Ubah</button></td>
                            </tr>
                          ))}
                          {(mm !== 0 || mr !== 0) && (
                            <tr>
                              <td colSpan={2}>↳ Mutasi sisa kontrak (bersih)</td>
                              <td className="num">{mm > 0 ? '+' : ''}{fmtAngka(mm)}</td>
                              <td className="num">{mr > 0 ? '+' : ''}{fmtAngka(mr)}</td>
                              <td colSpan={4} className="redup">masuk berharga kontrak ini</td>
                            </tr>
                          )}
                          {(daftarPp.length > 0 || mm !== 0 || mr !== 0) && (
                            <tr className="redup">
                              <td colSpan={2}>Total kontrak (awal + perpanjangan ± mutasi)</td>
                              <td className="num"><b>{fmtAngka(angka(p.volume_meranti_m3) + tm + mm)}</b></td>
                              <td className="num"><b>{fmtAngka(angka(p.volume_rc_m3) + tr + mr)}</b></td>
                              <td colSpan={4}></td>
                            </tr>
                          )}
                        </Fragment>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )}

            <h3>Riwayat mutasi sisa kontrak</h3>
            {mutasi.galat && <Pesan jenis="galat">{mutasi.galat}</Pesan>}
            {(mutasi.data ?? []).length === 0 ? <Kosong>Belum ada mutasi kontrak.</Kosong> : (
              <div className="tabel-wadah">
                <table className="tabel">
                  <thead>
                    <tr><th>Tanggal</th><th>Dari</th><th>Ke</th><th>Kelompok</th><th className="num">Volume (m³)</th><th>Keterangan</th><th>Dicatat oleh</th><th>Status</th><th></th></tr>
                  </thead>
                  <tbody>
                    {(mutasi.data ?? []).map(m => (
                      <tr key={m.id} className={m.dibatalkan_pada ? 'redup' : ''}>
                        <td>{fmtTgl(m.tanggal)}</td><td className="mono">{namaTahap(m.no_po_asal, m.judul_pp_asal)}</td><td className="mono">{namaTahap(m.no_po_tujuan, m.judul_pp_tujuan)}</td>
                        <td>{namaKelompokMutasi(m)}</td><td className="num">{fmtAngka(m.volume_m3)}</td>
                        <td>{m.keterangan ?? '—'}</td><td>{m.dibuat_nama ?? '—'}</td>
                        <td>{m.dibatalkan_pada ? `Dibatalkan ${m.dibatalkan_oleh ?? ''}${m.alasan_batal ? `: ${m.alasan_batal}` : ''}` : 'Berlaku'}</td>
                        <td>{!m.dibatalkan_pada && <button className="btn tipis" onClick={() => buka({ tipe: 'mutasi-batal', m })}>Batalkan</button>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
      </section>
    </div>
  )
}

function Info({ label, nilai }: { label: string; nilai: ReactNode }) {
  return (
    <div className="info">
      <dt>{label}</dt>
      <dd>{nilai || '—'}</dd>
    </div>
  )
}

/** Tombol kirim + pesan galat, dipakai semua formulir. */
function Kirim({ galat, kirim, onBatal, teks }: { galat: string | null; kirim: boolean; onBatal: () => void; teks: string }) {
  return (
    <div className="kaki-form">
      {galat && <Pesan jenis="galat">{galat}</Pesan>}
      <button type="button" className="btn" onClick={onBatal}>Batal</button>
      <button type="submit" className="btn utama" disabled={kirim}>{kirim ? 'Mengirim…' : teks}</button>
    </div>
  )
}

/** Kirim pengajuan + keadaan kirim/pesan galat yang sama untuk semua formulir. */
function useAjukan(onSelesai: (d: Diajukan) => void) {
  const [kirim, setKirim] = useState(false)
  const [pesan, setPesan] = useState<string | null>(null)
  const ajukan = async (metode: 'POST' | 'PUT', jalur: string, badan: Record<string, unknown>) => {
    setKirim(true); setPesan(null)
    try {
      onSelesai(await api.ajukan(metode, jalur, badan))
    } catch (err) {
      setPesan(err instanceof Error ? err.message : 'Gagal mengajukan')
    } finally { setKirim(false) }
  }
  return { kirim, pesan, ajukan }
}

function FormBuyer({ awal, onSelesai, onBatal }: { awal?: Buyer; onSelesai: (d: Diajukan) => void; onBatal: () => void }) {
  const [i, setI] = useState<BuyerInput>(() => {
    if (!awal) return { kode_customer: '', nama_customer: '' }
    const o: Record<string, string> = {}
    for (const k of KUNCI_BUYER) o[k] = k.startsWith('tgl_') ? tglInput(awal[k] as string | null) : String(awal[k] ?? '')
    return o as unknown as BuyerInput
  })
  const [galat, setGalat] = useState<Galat>({})
  const { kirim, pesan, ajukan } = useAjukan(onSelesai)
  const ubah = (k: keyof BuyerInput) => (e: { target: { value: string } }) => setI({ ...i, [k]: e.target.value })

  function submit(e: FormEvent) {
    e.preventDefault()
    const g = validasiBuyer(i)
    setGalat(g)
    if (Object.keys(g).length) return
    if (awal) {
      // tanggal kosong dikirim null, bukan teks kosong
      const badan: Record<string, unknown> = { ...i }
      for (const k of ['tgl_kontrak', 'tgl_kontrak_berakhir'] as const) badan[k] = i[k] || null
      void ajukan('PUT', `/api/customer/${awal.id}`, badan)
    } else void ajukan('POST', '/api/customer', { ...i })
  }

  return (
    <form className="formulir" onSubmit={submit}>
      <h3>{awal ? `Ubah buyer — ${awal.nama_customer}` : 'Buyer baru'}</h3>
      <div className="isi-grid">
        <Medan label="Kode buyer *" galat={galat.kode_customer}><input className="input" value={i.kode_customer} onChange={ubah('kode_customer')} placeholder="PB-…" /></Medan>
        <Medan label="Nama buyer *" galat={galat.nama_customer}><input className="input" value={i.nama_customer} onChange={ubah('nama_customer')} /></Medan>
        <Medan label="Alamat"><input className="input" value={i.alamat ?? ''} onChange={ubah('alamat')} /></Medan>
        <Medan label="Kota"><input className="input" value={i.kota ?? ''} onChange={ubah('kota')} /></Medan>
        <Medan label="Provinsi"><input className="input" value={i.provinsi ?? ''} onChange={ubah('provinsi')} /></Medan>
        <Medan label="Nama PIC"><input className="input" value={i.nama_pic ?? ''} onChange={ubah('nama_pic')} /></Medan>
        <Medan label="Jabatan PIC"><input className="input" value={i.jabatan_pic ?? ''} onChange={ubah('jabatan_pic')} /></Medan>
        <Medan label="HP PIC"><input className="input" value={i.hp_pic ?? ''} onChange={ubah('hp_pic')} /></Medan>
        <Medan label="Email"><input className="input" value={i.email ?? ''} onChange={ubah('email')} /></Medan>
        <Medan label="NPWP"><input className="input" value={i.no_npwp ?? ''} onChange={ubah('no_npwp')} /></Medan>
        <Medan label="SIUP"><input className="input" value={i.no_siup ?? ''} onChange={ubah('no_siup')} /></Medan>
        <Medan label="IUI"><input className="input" value={i.no_iui ?? ''} onChange={ubah('no_iui')} /></Medan>
      </div>
      {/* no. kontrak, masa & volume diisi lewat + PO/Kontrak; nilai lama buyer tetap terkirim apa adanya saat diubah */}
      <p className="catatan">No. kontrak, masa kontrak, dan volume diisi lewat tombol + PO/Kontrak setelah buyer tersimpan.</p>
      <Kirim galat={pesan} kirim={kirim} onBatal={onBatal} teks={awal ? 'Ajukan perubahan buyer' : 'Ajukan buyer'} />
    </form>
  )
}

/** PO baru, atau ubah PO tersimpan (nomor, masa, volume awal, harga, keterangan). */
function FormPo({ idBuyer, po, onSelesai, onBatal }: { idBuyer: number; po?: Po; onSelesai: (d: Diajukan) => void; onBatal: () => void }) {
  const [i, setI] = useState<PoInput>(() => po ? poKeInput(po) : {
    no_po_kontrak: '', tgl_mulai: '', tgl_berakhir: '', volume_meranti_m3: '', volume_rc_m3: '',
    harga_meranti_rp: '', harga_rc_rp: '', harga_ki_rp: '', keterangan: '',
  })
  const [blok, setBlok] = useState<BlokPpInput[]>([])
  const [galat, setGalat] = useState<Galat>({})
  const { kirim, pesan, ajukan } = useAjukan(onSelesai)
  const ubah = (k: keyof PoInput) => (e: { target: { value: string } }) => setI({ ...i, [k]: e.target.value })

  function submit(e: FormEvent) {
    e.preventDefault()
    const g = validasiPo(i)
    const batas = (s: string) => angka(s.replace(',', '.')) || null
    const galatBlok = validasiBlok(blok, batas(i.volume_meranti_m3), batas(i.volume_rc_m3)) ?? blokTanpaHarga(blok)
    if (galatBlok) g.blok = galatBlok
    setGalat(g)
    if (Object.keys(g).length) return
    void (po
      ? ajukan('PUT', `/api/customer/${idBuyer}/po/${po.id}`, badanPo(i))
      : ajukan('POST', `/api/customer/${idBuyer}/po`, { ...badanPo(i), blok: badanBlok(blok) }))
  }

  return (
    <form className="formulir" onSubmit={submit}>
      <h3>{po ? `Ubah PO / kontrak — ${po.no_po_kontrak}` : 'PO / kontrak baru'}</h3>
      {po && <p className="catatan">Volume di sini = volume AWAL PO. Tambahan volume lewat tombol + Perpanjangan.</p>}
      <div className="isi-grid">
        <Medan label="No. PO/Kontrak *" galat={galat.no_po_kontrak}><input className="input" value={i.no_po_kontrak} onChange={ubah('no_po_kontrak')} /></Medan>
        <Medan label="Tanggal mulai"><input type="date" className="input" value={i.tgl_mulai} onChange={ubah('tgl_mulai')} /></Medan>
        <Medan label="Tanggal berakhir" galat={galat.tgl_berakhir}><input type="date" className="input" value={i.tgl_berakhir} onChange={ubah('tgl_berakhir')} /></Medan>
        <Medan label="Volume Meranti (m³)" galat={galat.volume_meranti_m3}><input className="input" inputMode="decimal" value={i.volume_meranti_m3} onChange={ubah('volume_meranti_m3')} /></Medan>
        <Medan label="Volume RC (m³)" galat={galat.volume_rc_m3}><input className="input" inputMode="decimal" value={i.volume_rc_m3} onChange={ubah('volume_rc_m3')} /></Medan>
        {/* harga gabungan tetap ada: dipakai penjualan dari blok di luar rincian (blok yang dirinci memakai harganya sendiri) */}
        <Medan label={blok.length ? 'Harga Meranti di luar rincian blok (Rp/m³)' : 'Harga Meranti (Rp/m³)'} galat={galat.harga_meranti_rp}><input className="input" inputMode="decimal" value={i.harga_meranti_rp} onChange={ubah('harga_meranti_rp')} /></Medan>
        <Medan label={blok.length ? 'Harga RC di luar rincian blok (Rp/m³)' : 'Harga RC (Rp/m³)'} galat={galat.harga_rc_rp}><input className="input" inputMode="decimal" value={i.harga_rc_rp} onChange={ubah('harga_rc_rp')} /></Medan>
        <Medan label={blok.length ? 'Harga KI di luar rincian blok (Rp/m³)' : 'Harga KI (Rp/m³)'} galat={galat.harga_ki_rp}><input className="input" inputMode="decimal" value={i.harga_ki_rp} onChange={ubah('harga_ki_rp')} /></Medan>
        <Medan label="Keterangan"><input className="input" value={i.keterangan ?? ''} onChange={ubah('keterangan')} /></Medan>
      </div>
      {!po && <><h3>Blok kontrak (boleh lebih dari satu)</h3><EditorBlok blok={blok} setBlok={setBlok} galat={galat.blok} /></>}
      <Kirim galat={pesan} kirim={kirim} onBatal={onBatal} teks={po ? 'Ajukan perubahan PO' : 'Ajukan PO'} />
    </form>
  )
}

// urutan sama dengan KOLOM_BLOK
const LABEL_BLOK = ['Meranti (m³)', 'RC (m³)', 'KI (m³)', 'Harga Meranti /m³', 'Harga RC /m³', 'Harga KI /m³']

/** Daftar baris blok (dari master Blok RKT): dipakai PO dan perpanjangan. */
function EditorBlok({ blok, setBlok, galat }: { blok: BlokPpInput[]; setBlok: (b: BlokPpInput[]) => void; galat?: string }) {
  const master = useMuat(() => api.blok(), [])
  const ubah = (n: number, k: keyof BlokPpInput) => (e: { target: { value: string } }) =>
    setBlok(blok.map((b, j) => (j === n ? { ...b, [k]: e.target.value } : b)))
  const dipilih = new Set(blok.map(b => b.kode_blok))
  // centang = tambah/buang baris blok; isian baris yang sudah ada tidak hilang
  const centang = (kode: string) => setBlok(dipilih.has(kode) ? blok.filter(b => b.kode_blok !== kode) : [...blok, { ...blokKosong(), kode_blok: kode }])
  return (
    <>
      {master.galat && <Pesan jenis="galat">Daftar blok: {master.galat}</Pesan>}
      {master.data && master.data.length > 0 && (
        <fieldset className="pilih-blok">
          <legend>Pilih blok (centang beberapa sekaligus)</legend>
          {master.data.map(m => (
            <label key={m.kode_blok}><input type="checkbox" checked={dipilih.has(m.kode_blok)} onChange={() => centang(m.kode_blok)} /> {m.kode_blok}</label>
          ))}
        </fieldset>
      )}
      <p className="catatan">Volume per blok boleh dikosongkan: blok itu ikut memakai volume dan harga kontrak di atas (mis. 1.000 m³ untuk beberapa blok). Isi volume & harga hanya untuk blok yang dirinci terpisah.</p>
      {blok.map((b, n) => (
        <div className="isi-grid" key={n}>
          <Medan label="Blok">
            <select className="input" value={b.kode_blok} onChange={ubah(n, 'kode_blok')}>
              <option value="">— Pilih blok —</option>
              {b.kode_blok && !master.data?.some(m => m.kode_blok === b.kode_blok) && <option>{b.kode_blok}</option>}
              {master.data?.map(m => <option key={m.kode_blok} value={m.kode_blok}>{m.kode_blok}</option>)}
            </select>
          </Medan>
          {KOLOM_BLOK.map((k, j) => (
            <Medan key={k} label={LABEL_BLOK[j]}><input className="input" inputMode="decimal" value={b[k]} onChange={ubah(n, k)} /></Medan>
          ))}
          <button type="button" className="btn tipis" onClick={() => setBlok(blok.filter((_, j) => j !== n))}>Hapus baris</button>
        </div>
      ))}
      <div><button type="button" className="btn tipis" onClick={() => setBlok([...blok, blokKosong()])}>+ Blok</button></div>
      {galat && <Pesan jenis="galat">{galat}</Pesan>}
    </>
  )
}

/** Blok pada PO tersimpan: seluruh daftar diganti dengan yang tampil. */
function FormBlokPo({ idBuyer, po, onSelesai, onBatal }: { idBuyer: number; po: Po; onSelesai: (d: Diajukan) => void; onBatal: () => void }) {
  const lama = useMuat(() => api.blokPo(idBuyer, po.id), [po.id])
  const [ubahan, setBlok] = useState<BlokPpInput[] | null>(null)
  const blok = ubahan ?? blokKeInput(lama.data ?? [])
  const [galat, setGalat] = useState<string>()
  const { kirim, pesan, ajukan } = useAjukan(onSelesai)

  function submit(e: FormEvent) {
    e.preventDefault()
    // batas volume diperiksa server (memperhitungkan perpanjangan)
    const g = validasiBlok(blok, null, null) ?? blokTanpaHarga(blok)
    setGalat(g)
    if (!g) void ajukan('PUT', `/api/customer/${idBuyer}/po/${po.id}/blok`, { blok: badanBlok(blok) })
  }

  return (
    <form className="formulir" onSubmit={submit}>
      <h3>Blok kontrak — {po.no_po_kontrak}</h3>
      <p className="catatan">Boleh lebih dari satu blok. Blok yang bervolume wajib diisi harganya (harga tiap blok terpisah).</p>
      {lama.galat && <Pesan jenis="galat">{lama.galat}</Pesan>}
      {/* data lama harus termuat dulu: menyimpan daftar kosong akan menghapus blok tersimpan */}
      {lama.data && <EditorBlok blok={blok} setBlok={setBlok} galat={galat} />}
      <Kirim galat={pesan} kirim={kirim || !lama.data} onBatal={onBatal} teks="Ajukan blok" />
    </form>
  )
}

/** Perpanjangan/addendum baru atau ubah: menambah masa & volume kontrak PO. */
function FormPerpanjangan({ idBuyer, po, pp, onSelesai, onBatal }: {
  idBuyer: number; po: Po; pp?: Perpanjangan; onSelesai: (d: Diajukan) => void; onBatal: () => void
}) {
  const [i, setI] = useState<PerpanjanganInput>(() => ppKeInput(pp))
  const [galat, setGalat] = useState<Galat>({})
  const { kirim, pesan, ajukan } = useAjukan(onSelesai)
  const ubah = (k: Exclude<keyof PerpanjanganInput, 'blok'>) => (e: { target: { value: string } }) => setI({ ...i, [k]: e.target.value })

  function submit(e: FormEvent) {
    e.preventDefault()
    const g = validasiPerpanjangan(i)
    setGalat(g)
    if (Object.keys(g).length) return
    void (pp
      ? ajukan('PUT', `/api/customer/${idBuyer}/perpanjangan/${pp.id}`, badanPerpanjangan(i))
      : ajukan('POST', `/api/customer/${idBuyer}/po/${po.id}/perpanjangan`, badanPerpanjangan(i)))
  }

  return (
    <form className="formulir" onSubmit={submit}>
      <h3>{pp ? `Ubah perpanjangan — ${pp.judul}` : `Perpanjangan / addendum baru — ${po.no_po_kontrak}`}</h3>
      <p className="catatan">Volume = TAMBAHAN di atas volume PO. Tanggal berakhir ikut memperpanjang masa berlaku PO. Harga baru berlaku untuk volume tambahan, setelah volume sebelumnya habis terjual; harga kosong = harga awal PO. Blok yang volumenya dirinci diberi harga sendiri; blok tanpa volume ikut volume & harga perpanjangan ini.</p>
      <div className="isi-grid">
        <Medan label="Judul *" galat={galat.judul}><input className="input" value={i.judul} onChange={ubah('judul')} placeholder="Addendum I" /></Medan>
        <Medan label="Tanggal mulai"><input type="date" className="input" value={i.tgl_mulai} onChange={ubah('tgl_mulai')} /></Medan>
        <Medan label="Tanggal berakhir" galat={galat.tgl_berakhir}><input type="date" className="input" value={i.tgl_berakhir} onChange={ubah('tgl_berakhir')} /></Medan>
        <Medan label="Tambahan Meranti (m³)" galat={galat.volume_meranti_m3}><input className="input" inputMode="decimal" value={i.volume_meranti_m3} onChange={ubah('volume_meranti_m3')} /></Medan>
        <Medan label="Tambahan RC (m³)" galat={galat.volume_rc_m3}><input className="input" inputMode="decimal" value={i.volume_rc_m3} onChange={ubah('volume_rc_m3')} /></Medan>
        {/* harga gabungan disembunyikan hanya bila ada blok yang dirinci volumenya (blok tanpa volume ikut harga ini) */}
        {!i.blok.some(b => KOLOM_BLOK.slice(0, 3).some(k => angka(b[k]) > 0)) && <>
        <Medan label="Harga baru Meranti (Rp/m³)" galat={galat.harga_meranti_rp}><input className="input" inputMode="decimal" value={i.harga_meranti_rp} onChange={ubah('harga_meranti_rp')} /></Medan>
        <Medan label="Harga baru RC (Rp/m³)" galat={galat.harga_rc_rp}><input className="input" inputMode="decimal" value={i.harga_rc_rp} onChange={ubah('harga_rc_rp')} /></Medan>
        </>}
        <Medan label="Keterangan"><input className="input" value={i.keterangan} onChange={ubah('keterangan')} /></Medan>
      </div>
      <h3>Rincian blok (opsional)</h3>
      <EditorBlok blok={i.blok} setBlok={blok => setI({ ...i, blok })} galat={galat.blok} />
      <Kirim galat={pesan} kirim={kirim} onBatal={onBatal} teks={pp ? 'Ajukan perubahan perpanjangan' : 'Ajukan perpanjangan'} />
    </form>
  )
}

/** Nama tahap kontrak: No. PO, ditambah judul perpanjangan/addendum bila tahapnya bukan kontrak awal. */
const namaTahap = (noPo: string, judul: string | null) => (judul ? `${noPo} › ${judul}` : noPo)
const namaKel = (k: string) => (k === 'RC' ? 'Rimba Campuran' : 'Meranti')
const namaKelompokMutasi = (m: MutasiKontrak) =>
  (m.kelompok_tujuan && m.kelompok_tujuan !== m.kelompok ? `${namaKel(m.kelompok)} → ${namaKel(m.kelompok_tujuan)}` : namaKel(m.kelompok))
const kunciTahap = (t: { id_po: number; id_pp: number | null }) => `${t.id_po}:${t.id_pp ?? ''}`

type JenisTujuan = 'ada' | 'perpanjangan_baru' | 'kontrak_baru'
const BARU_KOSONG = { nomor: '', tgl_mulai: '', tgl_berakhir: '', harga_meranti_rp: '', harga_rc_rp: '', keterangan: '' }

function FormMutasi({ idBuyer, pos, onSelesai, onBatal }: { idBuyer: number; pos: Po[]; onSelesai: (d: Diajukan) => void; onBatal: () => void }) {
  const tahap = useMuat(() => api.tahapKontrak(idBuyer), [idBuyer])
  const [i, setI] = useState({ asal: '', kelompok: 'Meranti', kelompok_tujuan: 'Meranti', volume_m3: '', tanggal: '', keterangan: '', jenis: 'ada' as JenisTujuan, tujuan: '', po_pp: '' })
  const [baru, setBaru] = useState(BARU_KOSONG)
  const [galat, setGalat] = useState<Galat>({})
  const { kirim, pesan, ajukan } = useAjukan(onSelesai)
  const ubah = (k: keyof typeof i) => (e: { target: { value: string } }) => setI({ ...i, [k]: e.target.value })
  const ubahBaru = (k: keyof typeof baru) => (e: { target: { value: string } }) => setBaru({ ...baru, [k]: e.target.value })
  const k = i.kelompok === 'RC' ? 'rc' : 'meranti'
  const kt = i.kelompok_tujuan === 'RC' ? 'rc' : 'meranti'
  const lintas = i.kelompok !== i.kelompok_tujuan
  const daftar = tahap.data ?? []
  const asal = daftar.find(t => kunciTahap(t) === i.asal)
  const sisa = asal ? Math.max(0, asal[`sisa_${k}`]) : null
  const label = (t: TahapKontrak, kk: 'meranti' | 'rc' = k) =>
    `${namaTahap(t.no_po_kontrak, t.judul ?? (t.id_pp ? '' : 'Kontrak awal'))} · sisa ${kk === 'rc' ? 'RC' : 'Meranti'} ${fmtAngka(Math.max(0, t[`sisa_${kk}`]))} m³`
  const labelBaru = i.jenis === 'kontrak_baru' ? 'kontrak' : 'perpanjangan/addendum'

  function submit(e: FormEvent) {
    e.preventDefault()
    const g: Galat = {}
    if (!asal) g.asal = 'Pilih kontrak/tahap asal'
    if (i.jenis === 'ada' && !i.tujuan) g.tujuan = 'Pilih kontrak/tahap tujuan'
    if (i.jenis === 'ada' && i.tujuan === i.asal && !lintas) g.tujuan = 'Tujuan tidak boleh sama dengan asal (kecuali pindah kelompok)'
    if (i.jenis === 'perpanjangan_baru' && !i.po_pp) g.po_pp = 'Pilih PO yang diperpanjang'
    if (i.jenis !== 'ada') {
      if (!baru.nomor.trim()) g.nomor = `Nomor ${labelBaru} wajib diisi`
      if (baru.tgl_mulai && baru.tgl_berakhir && baru.tgl_berakhir < baru.tgl_mulai) g.tgl_berakhir = 'Sebelum tanggal mulai'
      if (i.jenis === 'kontrak_baru' && !(angka(baru[`harga_${kt}_rp`]) > 0)) g[`harga_${kt}_rp`] = 'Harga kelompok tujuan wajib diisi'
    }
    const v = angka(i.volume_m3)
    if (!(v > 0)) g.volume_m3 = 'Volume harus lebih dari 0'
    else if (sisa != null && v > sisa + 1e-9) g.volume_m3 = `Melebihi sisa tahap asal (${fmtAngka(sisa)} m³)`
    setGalat(g)
    if (Object.keys(g).length || !asal) return
    const tujuan = daftar.find(t => kunciTahap(t) === i.tujuan)
    const harga = (x: string) => (x.trim() ? angka(x) : null)
    void ajukan('POST', `/api/customer/${idBuyer}/mutasi`, {
      id_po_asal: asal.id_po, id_pp_asal: asal.id_pp, kelompok: i.kelompok, kelompok_tujuan: i.kelompok_tujuan, volume_m3: v, tanggal: i.tanggal, keterangan: i.keterangan,
      tujuan_jenis: i.jenis,
      id_po_tujuan: i.jenis === 'ada' ? tujuan?.id_po : i.jenis === 'perpanjangan_baru' ? Number(i.po_pp) : null,
      id_pp_tujuan: i.jenis === 'ada' ? tujuan?.id_pp ?? null : null,
      baru: i.jenis === 'ada' ? null : { ...baru, nomor: baru.nomor.trim(), harga_meranti_rp: harga(baru.harga_meranti_rp), harga_rc_rp: harga(baru.harga_rc_rp) },
    })
  }

  return (
    <form className="formulir" onSubmit={submit}>
      <h3>Mutasi sisa kontrak</h3>
      <p className="catatan">Sisa volume yang belum terjual pada satu tahap kontrak (kontrak awal atau perpanjangan/addendum) dipindah ke tahap lain, ke perpanjangan/addendum baru, atau ke kontrak baru. Kelompok boleh berganti (mis. sisa Rimba Campuran → Meranti, 1 m³ = 1 m³), juga di kontrak yang sama. Volume pindahan dijual dengan harga kelompok tujuan di tahap tujuan; nominal penjualan yang sudah terjadi tidak berubah. Kontrak atau addendum baru dibuat saat mutasi disetujui.</p>
      {tahap.galat && <Pesan jenis="galat">Tahap kontrak: {tahap.galat}</Pesan>}
      <div className="isi-grid">
        <Medan label="Kelompok asal (dikurangi)">
          <select className="input" value={i.kelompok} onChange={e => setI({ ...i, kelompok: e.target.value, kelompok_tujuan: e.target.value })}>
            <option value="Meranti">Meranti</option><option value="RC">Rimba Campuran</option>
          </select>
        </Medan>
        <Medan label="Kelompok tujuan (ditambah)">
          <select className="input" value={i.kelompok_tujuan} onChange={ubah('kelompok_tujuan')}>
            <option value="Meranti">Meranti</option><option value="RC">Rimba Campuran</option>
          </select>
        </Medan>
        <Medan label="Dari kontrak / tahap *" galat={galat.asal}>
          <select className="input" value={i.asal} onChange={ubah('asal')} disabled={!tahap.data}>
            <option value="">{tahap.data ? '— Pilih kontrak / tahap —' : 'Memuat…'}</option>
            {daftar.map(t => <option key={kunciTahap(t)} value={kunciTahap(t)}>{label(t)}</option>)}
          </select>
        </Medan>
        <Medan label={sisa != null ? `Volume (m³) · sisa ${fmtAngka(sisa)}` : 'Volume (m³) *'} galat={galat.volume_m3}>
          <input className="input" inputMode="decimal" value={i.volume_m3} onChange={ubah('volume_m3')} />
        </Medan>
        <Medan label="Tanggal mutasi"><input type="date" className="input" value={i.tanggal} onChange={ubah('tanggal')} /></Medan>
      </div>
      <fieldset className="pilih-blok">
        <legend>Pindah ke</legend>
        {([['ada', 'Kontrak / tahap yang ada'], ['perpanjangan_baru', 'Perpanjangan / addendum baru'], ['kontrak_baru', 'Kontrak baru']] as const).map(([n, t]) => (
          <label key={n}><input type="radio" name="jenis-tujuan" checked={i.jenis === n} onChange={() => setI({ ...i, jenis: n })} /> {t}</label>
        ))}
      </fieldset>
      <div className="isi-grid">
        {i.jenis === 'ada' && (
          <Medan label="Ke kontrak / tahap *" galat={galat.tujuan}>
            <select className="input" value={i.tujuan} onChange={ubah('tujuan')}>
              <option value="">— Pilih kontrak / tahap —</option>
              {daftar.filter(t => lintas || kunciTahap(t) !== i.asal).map(t => <option key={kunciTahap(t)} value={kunciTahap(t)}>{label(t, kt)}</option>)}
            </select>
          </Medan>
        )}
        {i.jenis === 'perpanjangan_baru' && (
          <Medan label="PO yang diperpanjang *" galat={galat.po_pp}>
            <select className="input" value={i.po_pp} onChange={ubah('po_pp')}>
              <option value="">— Pilih PO —</option>
              {pos.map(p => <option key={p.id} value={p.id}>{p.no_po_kontrak}</option>)}
            </select>
          </Medan>
        )}
        {i.jenis !== 'ada' && (<>
          <Medan label={i.jenis === 'kontrak_baru' ? 'No. PO/Kontrak baru *' : 'Judul / No. addendum *'} galat={galat.nomor}>
            <input className="input" value={baru.nomor} onChange={ubahBaru('nomor')} />
          </Medan>
          <Medan label="Tanggal mulai"><input type="date" className="input" value={baru.tgl_mulai} onChange={ubahBaru('tgl_mulai')} /></Medan>
          <Medan label="Tanggal berakhir" galat={galat.tgl_berakhir}><input type="date" className="input" value={baru.tgl_berakhir} onChange={ubahBaru('tgl_berakhir')} /></Medan>
          <Medan label={`Harga Meranti /m³${i.jenis === 'perpanjangan_baru' ? ' (kosong = harga PO)' : ''}`} galat={galat.harga_meranti_rp}>
            <input className="input" inputMode="decimal" value={baru.harga_meranti_rp} onChange={ubahBaru('harga_meranti_rp')} />
          </Medan>
          <Medan label={`Harga RC /m³${i.jenis === 'perpanjangan_baru' ? ' (kosong = harga PO)' : ''}`} galat={galat.harga_rc_rp}>
            <input className="input" inputMode="decimal" value={baru.harga_rc_rp} onChange={ubahBaru('harga_rc_rp')} />
          </Medan>
          <Medan label={`Keterangan ${labelBaru}`}><input className="input" value={baru.keterangan} onChange={ubahBaru('keterangan')} /></Medan>
        </>)}
        <Medan label="Keterangan mutasi"><input className="input" value={i.keterangan} onChange={ubah('keterangan')} placeholder="Mis. dasar addendum No. …" /></Medan>
      </div>
      <Kirim galat={pesan} kirim={kirim} onBatal={onBatal} teks="Ajukan mutasi" />
    </form>
  )
}

function FormBatalMutasi({ idBuyer, m, onSelesai, onBatal }: { idBuyer: number; m: MutasiKontrak; onSelesai: (d: Diajukan) => void; onBatal: () => void }) {
  const [alasan, setAlasan] = useState('')
  const [galat, setGalat] = useState<string>()
  const { kirim, pesan, ajukan } = useAjukan(onSelesai)
  function submit(e: FormEvent) {
    e.preventDefault()
    if (!alasan.trim()) { setGalat('Alasan wajib diisi'); return }
    void ajukan('POST', `/api/customer/${idBuyer}/mutasi/${m.id}/batal`, { alasan: alasan.trim() })
  }
  return (
    <form className="formulir" onSubmit={submit}>
      <h3>Batalkan mutasi {fmtAngka(m.volume_m3)} m³ {namaKelompokMutasi(m)}: {namaTahap(m.no_po_asal, m.judul_pp_asal)} → {namaTahap(m.no_po_tujuan, m.judul_pp_tujuan)}</h3>
      <p className="catatan">Mutasi ditandai batal (riwayat tetap ada); kuota kedua kontrak kembali seperti sebelum mutasi.</p>
      <Medan label="Alasan pembatalan *" galat={galat}><input className="input" value={alasan} onChange={e => setAlasan(e.target.value)} /></Medan>
      <Kirim galat={pesan} kirim={kirim} onBatal={onBatal} teks="Ajukan pembatalan" />
    </form>
  )
}

function Medan({ label, galat, children }: { label: string; galat?: string; children: ReactNode }) {
  return (
    <label className={`medan${galat ? ' ada-galat' : ''}`}>
      <span>{label}</span>
      {children}
      {galat && <small className="galat-teks">{galat}</small>}
    </label>
  )
}
