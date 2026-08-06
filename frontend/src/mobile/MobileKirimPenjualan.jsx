import { useEffect, useState } from 'react'
import api from '../utils/api'
import { outboxAdd, metaGet, batangFind } from './store'

const KENDARAAN = ['TRUCK', 'TRUCK FUSO', 'LOGGING']

// Kirim penjualan (tidak langsung masuk): kumpulkan ID batang + identitas angkut ->
// antre jadi batch PENDING di QR & Scan (POST /api/qr/batch-pending saat sinkron).
export default function MobileKirimPenjualan({ online, afterQueue }) {
  const [teks, setTeks]   = useState('')
  const [nama, setNama]   = useState('')
  const [pembeli, setPembeli]     = useState('')
  const [pembeliList, setPembeliList] = useState([])
  const [tujuan, setTujuan]       = useState('')
  const [alat, setAlat]           = useState('')
  const [kendaraan, setKendaraan] = useState('')
  const [msg,  setMsg]  = useState('')
  const [busy, setBusy] = useState(false)

  const [pending, setPending] = useState([])
  const loadPending = async () => {
    try { const { data } = await api.get('/qr/batch-pending', { silent: true }); setPending(data || []) }
    catch { /* offline / gagal → biarkan */ }
  }
  useEffect(() => {
    metaGet('pembeli').then(l => setPembeliList(l || [])).catch(() => {})
    loadPending()
  }, [])

  const ids  = teks.split(/[\s,;]+/).map(x => x.trim().toUpperCase()).filter(Boolean)
  const unik = [...new Set(ids)]

  // Total volume dari cache batang untuk ID yang diinput.
  const [vol, setVol] = useState({ total: 0, found: 0 })
  useEffect(() => {
    let alive = true
    ;(async () => {
      let t = 0, f = 0
      for (const id of unik) {
        const b = await batangFind(id)
        if (b && b.volume_m3 != null) { t += Number(b.volume_m3); f++ }
      }
      if (alive) setVol({ total: Math.round(t * 100) / 100, found: f })
    })()
    return () => { alive = false }
  }, [teks])   // eslint-disable-line

  const simpan = async () => {
    if (!unik.length) { setMsg('Tempel/ketik minimal 1 ID batang'); return }
    setBusy(true); setMsg('')
    try {
      const namaBatch = nama.trim() || `Lapangan ${new Date().toLocaleString('id-ID')}`
      await outboxAdd('penjualan', {
        ids: unik,
        nama: namaBatch,
        pembeli: pembeli.trim() || null,
        tujuan: tujuan.trim() || null,
        alat_angkut: alat.trim() || null,
        jenis_kendaraan: kendaraan || null,
        keterangan: 'via app lapangan',
      })
      setMsg(online ? '✓ Tersimpan, dikirim ke Pending…' : '✓ Tersimpan ke antrean (offline)')
      setTeks(''); setNama(''); setTujuan(''); setAlat(''); setKendaraan(''); setPembeli('')
      afterQueue?.()
      setTimeout(loadPending, 2500)   // setelah sinkron, muat ulang daftar pending
    } catch (e) {
      setMsg('Gagal simpan: ' + (e?.message || 'error'))
    } finally { setBusy(false) }
  }

  return (
    <div style={{ padding: 14, paddingBottom: 40 }}>
      <h2 style={s.h}>Kirim Penjualan</h2>
      <p style={s.note}>Tidak langsung masuk penjualan. Tersimpan sebagai <b>batch PENDING</b> di
        QR &amp; Scan (Generate QR) untuk diproses dari desktop.</p>

      <label style={s.lbl}>Nama batch (opsional)</label>
      <input style={s.input} value={nama} onChange={e => setNama(e.target.value)}
        placeholder="mis. Petak 12 blok CO-2025" />

      <label style={s.lbl}>Pembeli</label>
      <input style={s.input} list="pembeli-list" value={pembeli}
        onChange={e => setPembeli(e.target.value)} placeholder="Pilih / ketik pembeli" />
      <datalist id="pembeli-list">
        {pembeliList.map(p => <option key={p} value={p} />)}
      </datalist>

      <label style={s.lbl}>Tujuan</label>
      <input style={s.input} value={tujuan} onChange={e => setTujuan(e.target.value)}
        placeholder="mis. Industri KM 41 / TPK Antasari" />

      <label style={s.lbl}>Identitas Alat Angkut</label>
      <input style={s.input} value={alat} onChange={e => setAlat(e.target.value)}
        placeholder="No. polisi / nama alat angkut" autoCapitalize="characters" />

      <label style={s.lbl}>Jenis Kendaraan</label>
      <div style={s.chips}>
        {KENDARAAN.map(k => (
          <button key={k} type="button" onClick={() => setKendaraan(kendaraan === k ? '' : k)}
            style={{ ...s.chip, ...(kendaraan === k ? s.chipOn : {}) }}>{k}</button>
        ))}
      </div>

      <label style={s.lbl}>ID / Barcode batang (pisah spasi / baris / koma)</label>
      <textarea style={s.area} rows={7} value={teks} onChange={e => setTeks(e.target.value)}
        placeholder={'A1\nA2\n1907A01ITCI0000000000797541'} />

      <div style={s.count}>{unik.length} ID unik{ids.length !== unik.length ? ` (${ids.length - unik.length} duplikat diabaikan)` : ''}</div>
      {unik.length > 0 && (
        <div style={s.vol}>
          Total volume: <b>{vol.total.toLocaleString('id-ID', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} m³</b>
          {' '}<span style={{ color: '#94a3b8', fontWeight: 400 }}>({vol.found}/{unik.length} batang di cache{vol.found < unik.length ? ' — sisanya potongan/belum sinkron' : ''})</span>
        </div>
      )}
      {msg && <div style={s.msg}>{msg}</div>}

      <button style={{ ...s.saveBtn, opacity: busy || !unik.length ? .5 : 1 }} disabled={busy || !unik.length} onClick={simpan}>
        {busy ? 'Menyimpan…' : 'Simpan ke Pending'}
      </button>

      <div style={s.pHead}>
        <span>Batch Pending ({pending.length})</span>
        <button type="button" style={s.refresh} onClick={loadPending}>↻ Muat</button>
      </div>
      {pending.length === 0
        ? <div style={s.pEmpty}>Belum ada batch pending. Yang sudah masuk penjualan otomatis hilang dari daftar.</div>
        : pending.map((b, i) => (
          <div key={b.id} style={s.pItem}>
            <div style={s.pNum}>{i + 1}</div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={s.pName}>{b.nama}</div>
              <div style={s.pMeta}>{b.jumlah} ID{b.pembeli ? ` · ${b.pembeli}` : ''}{b.jenis_kendaraan ? ` · ${b.jenis_kendaraan}` : ''}</div>
              <div style={s.pMeta}>{b.created_at ? new Date(b.created_at).toLocaleString('id-ID') : ''}</div>
            </div>
          </div>
        ))}
    </div>
  )
}

const s = {
  h: { margin: '4px 0 6px', fontSize: 18 },
  note: { fontSize: 12, color: '#64748b', marginBottom: 12 },
  lbl: { display: 'block', fontSize: 12, color: '#475569', margin: '10px 0 4px', fontWeight: 600 },
  input: { width: '100%', boxSizing: 'border-box', padding: '13px', fontSize: 16, borderRadius: 10, border: '1px solid #cbd5e1' },
  area: { width: '100%', boxSizing: 'border-box', padding: '12px', fontSize: 15, fontFamily: 'monospace', borderRadius: 10, border: '1px solid #cbd5e1' },
  chips: { display: 'flex', gap: 8, flexWrap: 'wrap' },
  chip: { flex: 1, minWidth: 90, padding: '12px 8px', borderRadius: 10, border: '1px solid #cbd5e1', background: '#fff', color: '#334155', fontWeight: 700, fontSize: 13 },
  chipOn: { background: '#2d6a9f', color: '#fff', borderColor: '#2d6a9f' },
  count: { marginTop: 8, fontSize: 13, color: '#0f766e', fontWeight: 700 },
  vol: { marginTop: 4, fontSize: 13, color: '#0f172a' },
  pHead: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', margin: '20px 0 8px', fontSize: 14, fontWeight: 800, color: '#1e293b' },
  refresh: { fontSize: 12, padding: '5px 10px', borderRadius: 8, border: '1px solid #cbd5e1', background: '#fff', color: '#334155' },
  pEmpty: { fontSize: 12, color: '#94a3b8', padding: '8px 2px' },
  pItem: { display: 'flex', gap: 10, alignItems: 'flex-start', background: '#fff', border: '1px solid #e2e8f0', borderRadius: 10, padding: 10, marginBottom: 8 },
  pNum: { flexShrink: 0, width: 26, height: 26, borderRadius: '50%', background: '#2d6a9f', color: '#fff', fontWeight: 800, fontSize: 13, display: 'flex', alignItems: 'center', justifyContent: 'center' },
  pName: { fontWeight: 700, fontSize: 14, color: '#0f172a', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  pMeta: { fontSize: 12, color: '#64748b' },
  msg: { marginTop: 10, padding: '8px 10px', background: '#eff6ff', color: '#1e3a5f', borderRadius: 8, fontSize: 13 },
  saveBtn: { width: '100%', marginTop: 16, padding: '15px', borderRadius: 10, border: 'none', background: '#16a34a', color: '#fff', fontWeight: 800, fontSize: 16 },
}
