/**
 * Pembeli (master buyers) & kontrak. Semua input di sini DIAJUKAN, bukan langsung tersimpan:
 * tiap pengajuan menunggu persetujuan superadmin / penyetuju yang ditentukan (Manager Pemasaran).
 * Sama dengan Master Data → Pembeli: buyer & PO bisa diubah, perpanjangan/addendum ditampilkan & bisa dibuat/diubah.
 */
import { Fragment, useMemo, useState, type FormEvent, type ReactNode } from 'react'
import { api, type Buyer, type Diajukan, type Po } from '../api'
import {
  angka, badanPerpanjangan, badanPo, fmtAngka, fmtRp, fmtTgl, poKeInput, ppKeInput, validasiBuyer, validasiPerpanjangan, validasiPo,
  type BuyerInput, type Galat, type Perpanjangan, type PerpanjanganInput, type PoInput,
} from '../domain/pemasaran'
import { Kosong, Pesan, useMuat } from '../ui'

type Mode =
  | { tipe: 'buyer-baru' } | { tipe: 'buyer-ubah' } | { tipe: 'po-baru' } | { tipe: 'po-ubah'; po: Po }
  | { tipe: 'pp'; po: Po; pp?: Perpanjangan }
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
                <button className="btn utama" onClick={() => buka({ tipe: 'po-baru' })}>+ PO / kontrak</button>
              </div>
            </div>

            {mode?.tipe === 'buyer-ubah' && <FormBuyer awal={pilih} onSelesai={setelahAjuan} onBatal={() => setMode(null)} />}

            <dl className="info-buyer">
              <Info label="PIC" nilai={[pilih.nama_pic, pilih.jabatan_pic, pilih.hp_pic].filter(Boolean).join(' · ')} />
              <Info label="NPWP" nilai={pilih.no_npwp} />
              <Info label="SIUP / IUI" nilai={[pilih.no_siup, pilih.no_iui].filter(Boolean).join(' / ')} />
              <Info label="No. kontrak" nilai={pilih.no_kontrak} />
              <Info label="Masa kontrak" nilai={`${fmtTgl(pilih.tgl_kontrak)} – ${fmtTgl(pilih.tgl_kontrak_berakhir)}`} />
              <Info label="Volume kontrak" nilai={`Meranti ${fmtAngka(pilih.volume_kontrak_meranti_m3)} · RC ${fmtAngka(pilih.volume_kontrak_rc_m3)} m³`} />
            </dl>

            {mode?.tipe === 'po-baru' && <FormPo onSelesai={setelahAjuan} onBatal={() => setMode(null)} idBuyer={pilih.id} />}
            {mode?.tipe === 'po-ubah' && <FormPo po={mode.po} onSelesai={setelahAjuan} onBatal={() => setMode(null)} idBuyer={pilih.id} />}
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
                              <button className="btn tipis" onClick={() => buka({ tipe: 'pp', po: p })}>+ Perpanjangan</button>
                            </td>
                          </tr>
                          {daftarPp.map(x => (
                            <tr key={`pp-${x.id}`}>
                              <td>↳ {x.judul}{x.keterangan ? <span className="redup"> · {x.keterangan}</span> : null}</td>
                              <td>{fmtTgl(x.tgl_mulai)} – {fmtTgl(x.tgl_berakhir)}</td>
                              <td className="num">+{fmtAngka(x.volume_meranti_m3)}</td>
                              <td className="num">+{fmtAngka(x.volume_rc_m3)}</td>
                              <td className="redup" colSpan={3}>{x.blok?.length ? `Blok: ${x.blok.map(b => b.kode_blok).join(', ')}` : ''}</td>
                              <td><button className="btn tipis" onClick={() => buka({ tipe: 'pp', po: p, pp: x })}>Ubah</button></td>
                            </tr>
                          ))}
                          {daftarPp.length > 0 && (
                            <tr className="redup">
                              <td colSpan={2}>Total kontrak (awal + perpanjangan)</td>
                              <td className="num"><b>{fmtAngka(angka(p.volume_meranti_m3) + tm)}</b></td>
                              <td className="num"><b>{fmtAngka(angka(p.volume_rc_m3) + tr)}</b></td>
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
    for (const k of KUNCI_BUYER) o[k] = String(awal[k] ?? '').slice(0, k.startsWith('tgl_') ? 10 : undefined)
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
        <Medan label="No. kontrak"><input className="input" value={i.no_kontrak ?? ''} onChange={ubah('no_kontrak')} /></Medan>
        <Medan label="Tanggal kontrak"><input type="date" className="input" value={i.tgl_kontrak ?? ''} onChange={ubah('tgl_kontrak')} /></Medan>
        <Medan label="Tanggal kontrak berakhir"><input type="date" className="input" value={i.tgl_kontrak_berakhir ?? ''} onChange={ubah('tgl_kontrak_berakhir')} /></Medan>
      </div>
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
  const [galat, setGalat] = useState<Galat>({})
  const { kirim, pesan, ajukan } = useAjukan(onSelesai)
  const ubah = (k: keyof PoInput) => (e: { target: { value: string } }) => setI({ ...i, [k]: e.target.value })

  function submit(e: FormEvent) {
    e.preventDefault()
    const g = validasiPo(i)
    setGalat(g)
    if (Object.keys(g).length) return
    void (po
      ? ajukan('PUT', `/api/customer/${idBuyer}/po/${po.id}`, badanPo(i))
      : ajukan('POST', `/api/customer/${idBuyer}/po`, badanPo(i)))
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
        <Medan label="Harga Meranti (Rp/m³)" galat={galat.harga_meranti_rp}><input className="input" inputMode="decimal" value={i.harga_meranti_rp} onChange={ubah('harga_meranti_rp')} /></Medan>
        <Medan label="Harga RC (Rp/m³)" galat={galat.harga_rc_rp}><input className="input" inputMode="decimal" value={i.harga_rc_rp} onChange={ubah('harga_rc_rp')} /></Medan>
        <Medan label="Harga KI (Rp/m³)" galat={galat.harga_ki_rp}><input className="input" inputMode="decimal" value={i.harga_ki_rp} onChange={ubah('harga_ki_rp')} /></Medan>
        <Medan label="Keterangan"><input className="input" value={i.keterangan ?? ''} onChange={ubah('keterangan')} /></Medan>
      </div>
      <Kirim galat={pesan} kirim={kirim} onBatal={onBatal} teks={po ? 'Ajukan perubahan PO' : 'Ajukan PO'} />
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
  const ubah = (k: keyof PerpanjanganInput) => (e: { target: { value: string } }) => setI({ ...i, [k]: e.target.value })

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
      <p className="catatan">Volume = TAMBAHAN di atas volume PO. Tanggal berakhir ikut memperpanjang masa berlaku PO. Harga per m³ diubah lewat Ubah PO.</p>
      <div className="isi-grid">
        <Medan label="Judul *" galat={galat.judul}><input className="input" value={i.judul} onChange={ubah('judul')} placeholder="Addendum I" /></Medan>
        <Medan label="Tanggal mulai"><input type="date" className="input" value={i.tgl_mulai} onChange={ubah('tgl_mulai')} /></Medan>
        <Medan label="Tanggal berakhir" galat={galat.tgl_berakhir}><input type="date" className="input" value={i.tgl_berakhir} onChange={ubah('tgl_berakhir')} /></Medan>
        <Medan label="Tambahan Meranti (m³)" galat={galat.volume_meranti_m3}><input className="input" inputMode="decimal" value={i.volume_meranti_m3} onChange={ubah('volume_meranti_m3')} /></Medan>
        <Medan label="Tambahan RC (m³)" galat={galat.volume_rc_m3}><input className="input" inputMode="decimal" value={i.volume_rc_m3} onChange={ubah('volume_rc_m3')} /></Medan>
        <Medan label="Keterangan"><input className="input" value={i.keterangan} onChange={ubah('keterangan')} /></Medan>
      </div>
      <Kirim galat={pesan} kirim={kirim} onBatal={onBatal} teks={pp ? 'Ajukan perubahan perpanjangan' : 'Ajukan perpanjangan'} />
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
