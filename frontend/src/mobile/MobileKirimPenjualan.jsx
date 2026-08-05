import { useState } from 'react'
import { outboxAdd } from './store'

// Kirim penjualan (tidak langsung masuk): kumpulkan ID batang -> antre jadi batch
// PENDING di QR & Scan (POST /api/qr/batch-pending saat sinkron).
export default function MobileKirimPenjualan({ online, afterQueue }) {
  const [teks, setTeks] = useState('')
  const [nama, setNama] = useState('')
  const [msg,  setMsg]  = useState('')
  const [busy, setBusy] = useState(false)

  const ids = teks.split(/[\s,;]+/).map(x => x.trim().toUpperCase()).filter(Boolean)
  const unik = [...new Set(ids)]

  const simpan = async () => {
    if (!unik.length) { setMsg('Tempel/ketik minimal 1 ID batang'); return }
    setBusy(true); setMsg('')
    try {
      const namaBatch = nama.trim() || `Lapangan ${new Date().toLocaleString('id-ID')}`
      await outboxAdd('penjualan', { ids: unik, nama: namaBatch, keterangan: 'via app lapangan' })
      setMsg(online ? '✓ Tersimpan, dikirim ke Pending…' : '✓ Tersimpan ke antrean (offline)')
      setTeks(''); setNama('')
      afterQueue?.()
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

      <label style={s.lbl}>ID / Barcode batang (pisah spasi / baris / koma)</label>
      <textarea style={s.area} rows={8} value={teks} onChange={e => setTeks(e.target.value)}
        placeholder={'A1\nA2\n1907A01ITCI0000000000797541'} />

      <div style={s.count}>{unik.length} ID unik{ids.length !== unik.length ? ` (${ids.length - unik.length} duplikat diabaikan)` : ''}</div>
      {msg && <div style={s.msg}>{msg}</div>}

      <button style={{ ...s.saveBtn, opacity: busy || !unik.length ? .5 : 1 }} disabled={busy || !unik.length} onClick={simpan}>
        {busy ? 'Menyimpan…' : 'Simpan ke Pending'}
      </button>
    </div>
  )
}

const s = {
  h: { margin: '4px 0 6px', fontSize: 18 },
  note: { fontSize: 12, color: '#64748b', marginBottom: 12 },
  lbl: { display: 'block', fontSize: 12, color: '#475569', margin: '10px 0 4px', fontWeight: 600 },
  input: { width: '100%', boxSizing: 'border-box', padding: '13px', fontSize: 16, borderRadius: 10, border: '1px solid #cbd5e1' },
  area: { width: '100%', boxSizing: 'border-box', padding: '12px', fontSize: 15, fontFamily: 'monospace', borderRadius: 10, border: '1px solid #cbd5e1' },
  count: { marginTop: 8, fontSize: 13, color: '#0f766e', fontWeight: 700 },
  msg: { marginTop: 10, padding: '8px 10px', background: '#eff6ff', color: '#1e3a5f', borderRadius: 8, fontSize: 13 },
  saveBtn: { width: '100%', marginTop: 16, padding: '15px', borderRadius: 10, border: 'none', background: '#16a34a', color: '#fff', fontWeight: 800, fontSize: 16 },
}
