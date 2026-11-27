/**
 * Pembeli (master buyers) & kontrak. Semua input di sini DIAJUKAN, bukan langsung tersimpan:
 * tiap pengajuan menunggu persetujuan superadmin / penyetuju yang ditentukan (Manager Pemasaran).
 */
import { useMemo, useState, type FormEvent, type ReactNode } from 'react'
import { api, type Buyer, type Diajukan, type Po } from '../api'
import {
  angka, badanPo, fmtAngka, fmtRp, fmtTgl, validasiBuyer, validasiHarga, validasiPo,
  type BuyerInput, type Galat, type HargaInput, type PoInput,
} from '../domain/pemasaran'
import { Kosong, Pesan, useMuat } from '../ui'

type Mode = { tipe: 'buyer-baru' } | { tipe: 'po-baru' } | { tipe: 'harga'; po: Po } | null

export default function KontrakView() {
  const [cari, setCari] = useState('')
  const [pilih, setPilih] = useState<Buyer | null>(null)
  const [mode, setMode] = useState<Mode>(null)
  const [kabar, setKabar] = useState<Diajukan | null>(null)
  const buyers = useMuat(() => api.buyers(), [])
  const po = useMuat(() => (pilih ? api.po(pilih.id) : Promise.resolve([] as Po[])), [pilih?.id])

  const daftar = useMemo(() => {
    const q = cari.trim().toLowerCase()
    const semua = buyers.data ?? []
    return q ? semua.filter(b => `${b.kode_customer} ${b.nama_customer}`.toLowerCase().includes(q)) : semua
  }, [buyers.data, cari])

  const setelahAjuan = (d: Diajukan) => { setKabar(d); setMode(null) }

  return (
    <div className="dua-kolom">
      <aside className="panel-kiri">
        <div className="baris-alat">
          <input className="input" placeholder="Cari buyer" value={cari} onChange={e => setCari(e.target.value)} />
          <button className="btn utama" onClick={() => { setKabar(null); setMode({ tipe: 'buyer-baru' }) }}>+ Buyer</button>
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
              <button className="btn utama" onClick={() => { setKabar(null); setMode({ tipe: 'po-baru' }) }}>+ PO / kontrak</button>
            </div>

            <dl className="info-buyer">
              <Info label="PIC" nilai={[pilih.nama_pic, pilih.jabatan_pic, pilih.hp_pic].filter(Boolean).join(' · ')} />
              <Info label="NPWP" nilai={pilih.no_npwp} />
              <Info label="SIUP / IUI" nilai={[pilih.no_siup, pilih.no_iui].filter(Boolean).join(' / ')} />
              <Info label="No. kontrak" nilai={pilih.no_kontrak} />
              <Info label="Masa kontrak" nilai={`${fmtTgl(pilih.tgl_kontrak)} – ${fmtTgl(pilih.tgl_kontrak_berakhir)}`} />
              <Info label="Volume kontrak" nilai={`Meranti ${fmtAngka(pilih.volume_kontrak_meranti_m3)} · RC ${fmtAngka(pilih.volume_kontrak_rc_m3)} m³`} />
            </dl>

            {mode?.tipe === 'po-baru' && <FormPo onSelesai={setelahAjuan} onBatal={() => setMode(null)} idBuyer={pilih.id} />}
            {mode?.tipe === 'harga' && <FormHarga po={mode.po} idBuyer={pilih.id} onSelesai={setelahAjuan} onBatal={() => setMode(null)} />}

            <h3>PO / kontrak & harga</h3>
            {po.galat && <Pesan jenis="galat">{po.galat}</Pesan>}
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
                    {(po.data ?? []).map(p => (
                      <tr key={p.id}>
                        <td className="mono">{p.no_po_kontrak}</td>
                        <td>{fmtTgl(p.tgl_mulai)} – {fmtTgl(p.tgl_berakhir)}</td>
                        <td className="num">{fmtAngka(p.volume_meranti_m3)}</td>
                        <td className="num">{fmtAngka(p.volume_rc_m3)}</td>
                        <td className="num">{fmtRp(p.harga_meranti_rp)}</td>
                        <td className="num">{fmtRp(p.harga_rc_rp)}</td>
                        <td className="num">{fmtRp(p.harga_ki_rp)}</td>
                        <td><button className="btn tipis" onClick={() => { setKabar(null); setMode({ tipe: 'harga', po: p }) }}>Ubah harga</button></td>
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

function FormBuyer({ onSelesai, onBatal }: { onSelesai: (d: Diajukan) => void; onBatal: () => void }) {
  const [i, setI] = useState<BuyerInput>({ kode_customer: '', nama_customer: '' })
  const [galat, setGalat] = useState<Galat>({})
  const [kirim, setKirim] = useState(false)
  const [pesan, setPesan] = useState<string | null>(null)
  const ubah = (k: keyof BuyerInput) => (e: { target: { value: string } }) => setI({ ...i, [k]: e.target.value })

  async function submit(e: FormEvent) {
    e.preventDefault()
    const g = validasiBuyer(i)
    setGalat(g)
    if (Object.keys(g).length) return
    setKirim(true); setPesan(null)
    try {
      onSelesai(await api.ajukan('POST', '/api/customer', { ...i }))
    } catch (err) {
      setPesan(err instanceof Error ? err.message : 'Gagal mengajukan')
    } finally { setKirim(false) }
  }

  return (
    <form className="formulir" onSubmit={submit}>
      <h3>Buyer baru</h3>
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
        <Medan label="Tgl kontrak"><input type="date" className="input" value={i.tgl_kontrak ?? ''} onChange={ubah('tgl_kontrak')} /></Medan>
        <Medan label="Tgl kontrak berakhir"><input type="date" className="input" value={i.tgl_kontrak_berakhir ?? ''} onChange={ubah('tgl_kontrak_berakhir')} /></Medan>
      </div>
      <Kirim galat={pesan} kirim={kirim} onBatal={onBatal} teks="Ajukan buyer" />
    </form>
  )
}

function FormPo({ idBuyer, onSelesai, onBatal }: { idBuyer: number; onSelesai: (d: Diajukan) => void; onBatal: () => void }) {
  const [i, setI] = useState<PoInput>({
    no_po_kontrak: '', tgl_mulai: '', tgl_berakhir: '', volume_meranti_m3: '', volume_rc_m3: '',
    harga_meranti_rp: '', harga_rc_rp: '', harga_ki_rp: '', keterangan: '',
  })
  const [galat, setGalat] = useState<Galat>({})
  const [kirim, setKirim] = useState(false)
  const [pesan, setPesan] = useState<string | null>(null)
  const ubah = (k: keyof PoInput) => (e: { target: { value: string } }) => setI({ ...i, [k]: e.target.value })

  async function submit(e: FormEvent) {
    e.preventDefault()
    const g = validasiPo(i)
    setGalat(g)
    if (Object.keys(g).length) return
    setKirim(true); setPesan(null)
    try {
      onSelesai(await api.ajukan('POST', `/api/customer/${idBuyer}/po`, badanPo(i)))
    } catch (err) {
      setPesan(err instanceof Error ? err.message : 'Gagal mengajukan')
    } finally { setKirim(false) }
  }

  return (
    <form className="formulir" onSubmit={submit}>
      <h3>PO / kontrak baru</h3>
      <div className="isi-grid">
        <Medan label="No. PO/Kontrak *" galat={galat.no_po_kontrak}><input className="input" value={i.no_po_kontrak} onChange={ubah('no_po_kontrak')} /></Medan>
        <Medan label="Tgl mulai"><input type="date" className="input" value={i.tgl_mulai} onChange={ubah('tgl_mulai')} /></Medan>
        <Medan label="Tgl berakhir" galat={galat.tgl_berakhir}><input type="date" className="input" value={i.tgl_berakhir} onChange={ubah('tgl_berakhir')} /></Medan>
        <Medan label="Volume Meranti (m³)" galat={galat.volume_meranti_m3}><input className="input" inputMode="decimal" value={i.volume_meranti_m3} onChange={ubah('volume_meranti_m3')} /></Medan>
        <Medan label="Volume RC (m³)" galat={galat.volume_rc_m3}><input className="input" inputMode="decimal" value={i.volume_rc_m3} onChange={ubah('volume_rc_m3')} /></Medan>
        <Medan label="Harga Meranti (Rp/m³)" galat={galat.harga_meranti_rp}><input className="input" inputMode="decimal" value={i.harga_meranti_rp} onChange={ubah('harga_meranti_rp')} /></Medan>
        <Medan label="Harga RC (Rp/m³)" galat={galat.harga_rc_rp}><input className="input" inputMode="decimal" value={i.harga_rc_rp} onChange={ubah('harga_rc_rp')} /></Medan>
        <Medan label="Harga KI (Rp/m³)" galat={galat.harga_ki_rp}><input className="input" inputMode="decimal" value={i.harga_ki_rp} onChange={ubah('harga_ki_rp')} /></Medan>
        <Medan label="Keterangan"><input className="input" value={i.keterangan ?? ''} onChange={ubah('keterangan')} /></Medan>
      </div>
      <Kirim galat={pesan} kirim={kirim} onBatal={onBatal} teks="Ajukan PO" />
    </form>
  )
}

function FormHarga({ po, idBuyer, onSelesai, onBatal }: { po: Po; idBuyer: number; onSelesai: (d: Diajukan) => void; onBatal: () => void }) {
  const [i, setI] = useState<HargaInput>({
    harga_meranti_rp: String(angka(po.harga_meranti_rp)), harga_rc_rp: String(angka(po.harga_rc_rp)), harga_ki_rp: String(angka(po.harga_ki_rp)),
  })
  const [galat, setGalat] = useState<Galat>({})
  const [kirim, setKirim] = useState(false)
  const [pesan, setPesan] = useState<string | null>(null)
  const ubah = (k: keyof HargaInput) => (e: { target: { value: string } }) => setI({ ...i, [k]: e.target.value })

  async function submit(e: FormEvent) {
    e.preventDefault()
    const g = validasiHarga(i)
    setGalat(g)
    if (Object.keys(g).length) return
    setKirim(true); setPesan(null)
    try {
      onSelesai(await api.ajukan('PUT', `/api/customer/${idBuyer}/po/${po.id}`, {
        harga_meranti_rp: angka(i.harga_meranti_rp), harga_rc_rp: angka(i.harga_rc_rp), harga_ki_rp: angka(i.harga_ki_rp),
      }))
    } catch (err) {
      setPesan(err instanceof Error ? err.message : 'Gagal mengajukan')
    } finally { setKirim(false) }
  }

  return (
    <form className="formulir" onSubmit={submit}>
      <h3>Ubah harga — {po.no_po_kontrak}</h3>
      <div className="isi-grid">
        <Medan label="Harga Meranti (Rp/m³)" galat={galat.harga_meranti_rp}><input className="input" inputMode="decimal" value={i.harga_meranti_rp} onChange={ubah('harga_meranti_rp')} /></Medan>
        <Medan label="Harga RC (Rp/m³)" galat={galat.harga_rc_rp}><input className="input" inputMode="decimal" value={i.harga_rc_rp} onChange={ubah('harga_rc_rp')} /></Medan>
        <Medan label="Harga KI (Rp/m³)" galat={galat.harga_ki_rp}><input className="input" inputMode="decimal" value={i.harga_ki_rp} onChange={ubah('harga_ki_rp')} /></Medan>
      </div>
      <Kirim galat={pesan} kirim={kirim} onBatal={onBatal} teks="Ajukan perubahan harga" />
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
