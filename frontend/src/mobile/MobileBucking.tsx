import { useState, type CSSProperties } from 'react'
import api from '../utils/api'
import { batangFind, outboxAdd, potonganByInduk } from './store'
import { hitungVolume, diameterRata } from './volume'

import { fmtVol as nf } from '../utils/fmt'
import type { Rec } from '../types/data'
const emptyPot = () => ({ dPangkal: '', dUjung: '', panjang: '', keterangan: '' })

// Bucking lapangan: cari batang di cache, tambah potongan (volume auto), simpan ke outbox.
export default function MobileBucking({ online, afterQueue }: { online: boolean; afterQueue?: () => void }) {
  const [idInduk, setIdInduk] = useState('')
  const [batang,  setBatang]  = useState<Rec | null>(null)
  const [volAda,  setVolAda]  = useState(0)      // volume potongan existing (dari server bila online)
  const [pots,    setPots]    = useState([emptyPot()])
  const [tgl,     setTgl]     = useState(new Date().toISOString().slice(0, 10))
  const [msg,     setMsg]     = useState('')
  const [busy,    setBusy]    = useState(false)

  const cari = async () => {
    setMsg(''); setBatang(null); setVolAda(0)
    const b = await batangFind(idInduk)
    if (!b) { setMsg('Batang tidak ada di cache. Sinkron dulu saat online.'); return }
    if (b.status_baris === 'POTONGAN') {
      setMsg('ID ini adalah potongan bucking, bukan batang utuh. Masukkan ID batang induk.'); return
    }
    setBatang(b)
    // Volume potongan yang sudah ada — dari cache (offline), di-override server bila online.
    const pc = await potonganByInduk(b.id_kayu)
    let va = pc.total
    if (online) {
      try {
        const { data } = await api.get(`/bucking/batang/${encodeURIComponent(b.id_kayu)}`)
        const sum = (data?.potongan || data?.potongan_list || []).reduce((a: number, p: Rec) => a + Number(p.volume_m3 || 0), 0)
        va = Math.round(sum * 100) / 100
      } catch { /* pakai cache */ }
    }
    setVolAda(va)
    if (b.status_baris === 'DIBUCKING' && (Number(b.volume_m3 || 0) - va) <= 0.01) {
      setMsg(`Batang ini sudah dibucking (${pc.count || ''} potongan, sisa ± 0). Tak bisa dibucking lagi.`)
    }
  }

  const setPot = (i: number, k: string, v: any) => setPots(ps => ps.map((p, j) => j === i ? { ...p, [k]: v } : p))
  const addPot = () => setPots(ps => [...ps, emptyPot()])
  const delPot = (i: number) => setPots(ps => ps.length > 1 ? ps.filter((_, j) => j !== i) : ps)

  const volPot = (p: Rec) => hitungVolume(null, p.panjang, p.dPangkal, p.dUjung)
  const totalBaru = pots.reduce((a, p) => a + volPot(p), 0)
  const volInduk = Number(batang?.volume_m3 || 0)
  const sisa = Math.round((volInduk - volAda - totalBaru) * 100) / 100
  const lebih = sisa < -0.01

  const simpan = async () => {
    if (!batang) { setMsg('Cari batang induk dulu'); return }
    const valid = pots.filter(p => volPot(p) > 0)
    if (!valid.length) { setMsg('Isi minimal 1 potongan (diameter + panjang)'); return }
    if (lebih) { setMsg('Total volume potongan melebihi volume induk'); return }
    setBusy(true); setMsg('')
    try {
      const payload = {
        id_batang_induk: batang.id_kayu,
        potongan: valid.map(p => ({
          diameter_pangkal_cm: Number(p.dPangkal) || 0,
          diameter_ujung_cm:   Number(p.dUjung) || 0,
          diameter_rata_cm:    diameterRata(null, p.dPangkal, p.dUjung),
          panjang_m:           Number(p.panjang) || 0,
          volume_m3:           volPot(p),
          tanggal_bucking:     tgl || null,
          keterangan:          p.keterangan || null,
        })),
      }
      await outboxAdd('bucking', payload)
      setMsg(online ? '✓ Tersimpan, dikirim…' : '✓ Tersimpan ke antrean (offline)')
      setBatang(null); setIdInduk(''); setPots([emptyPot()]); setVolAda(0)
      afterQueue?.()
    } catch (e) {
      setMsg('Gagal simpan: ' + (e?.message || 'error'))
    } finally { setBusy(false) }
  }

  return (
    <div style={{ padding: 14, paddingBottom: 40 }}>
      <h2 style={s.h}>Bucking</h2>
      <div style={s.row}>
        <input style={s.input} placeholder="ID / Barcode batang induk" aria-label="ID atau barcode batang induk" autoCapitalize="characters"
          value={idInduk} onChange={e => setIdInduk(e.target.value)}
          onKeyDown={e => e.key === 'Enter' && cari()} />
        <button style={s.btn} onClick={cari}>Cari</button>
      </div>
      {msg && <div style={s.msg}>{msg}</div>}

      {batang && (
        <>
          <div style={s.card}>
            <div style={s.bTitle}>{batang.id_kayu} · {batang.jenis}</div>
            <div style={s.bMeta}>{batang.kelompok_jenis} · Ø rata {batang.diameter_rata_cm}</div>
            <div style={s.bMeta}>Panjang: {batang.panjang_m} m · Ø Pangkal: {batang.diameter_pangkal_cm} · Ø Ujung: {batang.diameter_ujung_cm}</div>
            <div style={s.bMeta}>Status: {batang.status_baris}</div>
            <div style={s.volRow}>
              <span>Vol induk: <b>{nf(volInduk)}</b></span>
              <span>Terpakai: <b>{nf(volAda)}</b></span>
              <span style={{ color: lebih ? 'var(--c-danger)' : 'var(--c-success)' }}>Sisa: <b>{nf(sisa)}</b></span>
            </div>
          </div>

          <label style={s.dateLbl}>Tanggal Bucking
            <input style={s.dateInput} type="date" value={tgl} onChange={e => setTgl(e.target.value)} />
          </label>

          {pots.map((p, i) => (
            <div key={i} style={s.pot}>
              <div style={s.potHead}>
                <b>Potongan {i + 1}</b>
                <span style={s.potVol}>{nf(volPot(p))} m³</span>
                <button style={s.del} onClick={() => delPot(i)} aria-label={`Hapus potongan ${i + 1}`} title="Hapus potongan">✕</button>
              </div>
              <div style={s.potGrid}>
                <label style={s.lbl}>Ø Pangkal
                  <input style={s.in2} type="number" inputMode="decimal" value={p.dPangkal} onChange={e => setPot(i, 'dPangkal', e.target.value)} /></label>
                <label style={s.lbl}>Ø Ujung
                  <input style={s.in2} type="number" inputMode="decimal" value={p.dUjung} onChange={e => setPot(i, 'dUjung', e.target.value)} /></label>
                <label style={s.lbl}>Ø Rata
                  <input style={{ ...s.in2, background: 'var(--t-abu-bg)' }} aria-label="Diameter rata (otomatis)" value={diameterRata(null, p.dPangkal, p.dUjung) || ''} readOnly /></label>
                <label style={s.lbl}>Panjang (m)
                  <input style={s.in2} type="number" inputMode="decimal" value={p.panjang} onChange={e => setPot(i, 'panjang', e.target.value)} /></label>
              </div>
            </div>
          ))}
          <button style={s.addBtn} onClick={addPot}>+ Tambah Potongan</button>

          <div style={s.footer}>
            <span>Total baru: <b style={{ color: lebih ? 'var(--c-danger)' : 'var(--c-text)' }}>{nf(totalBaru)} m³</b></span>
            <button style={{ ...s.saveBtn, opacity: busy || lebih ? .5 : 1 }} disabled={busy || lebih} onClick={simpan}>
              {busy ? 'Menyimpan…' : 'Simpan Bucking'}
            </button>
          </div>
        </>
      )}
    </div>
  )
}

const s: Record<string, CSSProperties> = {
  h: { margin: '4px 0 12px', fontSize: 18 },
  row: { display: 'flex', gap: 8, width: '100%' },
  input: { flex: 1, minWidth: 0, boxSizing: 'border-box', padding: '13px', fontSize: 16, borderRadius: 10, border: '1px solid var(--t-abu-garis)', background: 'var(--c-surface)', color: 'var(--c-text)' },
  btn: { flexShrink: 0, whiteSpace: 'nowrap', padding: '0 18px', borderRadius: 10, border: 'none', background: '#2d6a9f', color: '#fff', fontWeight: 700 },
  msg: { marginTop: 10, padding: '8px 10px', background: 'var(--t-biru-bg)', color: 'var(--t-biru-tx)', borderRadius: 8, fontSize: 13 },
  card: { marginTop: 12, background: 'var(--c-surface)', border: '1px solid var(--t-abu-garis2)', borderRadius: 12, padding: 12 },
  dateLbl: { display: 'flex', flexDirection: 'column', gap: 4, marginTop: 12, fontSize: 12, color: 'var(--t-abu-tx)', fontWeight: 600 },
  dateInput: { padding: '12px', fontSize: 16, borderRadius: 10, border: '1px solid var(--t-abu-garis)', boxSizing: 'border-box', background: 'var(--c-surface)', color: 'var(--c-text)' },
  bTitle: { fontWeight: 800, fontSize: 15 },
  bMeta: { fontSize: 12, color: 'var(--t-abu-tx2)' },
  volRow: { display: 'flex', justifyContent: 'space-between', marginTop: 8, fontSize: 13 },
  pot: { marginTop: 10, background: 'var(--c-surface)', border: '1px solid var(--t-abu-garis2)', borderRadius: 12, padding: 10, boxSizing: 'border-box' },
  potHead: { display: 'flex', alignItems: 'center', gap: 8 },
  potVol: { marginLeft: 'auto', fontSize: 13, color: 'var(--t-teal-kuat)', fontWeight: 700 },
  del: { flexShrink: 0, border: 'none', background: 'var(--t-merah-bg2)', color: 'var(--t-merah-tx)', borderRadius: 6, width: 26, height: 26 },
  potGrid: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginTop: 8 },
  lbl: { fontSize: 11, color: 'var(--t-abu-tx2)', display: 'flex', flexDirection: 'column', gap: 3, minWidth: 0 },
  in2: { width: '100%', minWidth: 0, boxSizing: 'border-box', padding: '11px', fontSize: 16, borderRadius: 8, border: '1px solid var(--t-abu-garis)', background: 'var(--c-surface)', color: 'var(--c-text)' },
  addBtn: { width: '100%', marginTop: 10, padding: 12, borderRadius: 10, border: '1px dashed var(--t-abu-tx3)', background: 'var(--t-abu-bg2)', color: 'var(--c-text)', fontWeight: 600 },
  footer: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 16 },
  saveBtn: { padding: '14px 20px', borderRadius: 10, border: 'none', background: 'var(--c-success)', color: '#fff', fontWeight: 800, fontSize: 16 },
}
