import { useEffect, useState, type CSSProperties } from 'react'
import toast from 'react-hot-toast'
import { useConfirm } from '../components/ConfirmModal'
import api from '../utils/api'
import { fmtVol, fmtTglSlashJam } from '../utils/fmt'
import { outboxAdd, metaGet, batangFind, potonganByInduk, outboxAll, outboxRemove, outboxUpdate } from './store'

import type { Rec } from '../types/data'
const KENDARAAN = ['TRUCK', 'TRUCK FUSO', 'LOGGING']

// Kirim penjualan (tidak langsung masuk): kumpulkan ID batang + identitas angkut ->
// antre jadi batch PENDING di QR & Scan (POST /api/qr/batch-pending saat sinkron).
export default function MobileKirimPenjualan({ online, afterQueue }: { online: boolean; afterQueue?: () => void }) {
  const konfirmasi = useConfirm()
  const [teks, setTeks]   = useState('')
  const [nama, setNama]   = useState('')
  const [pembeli, setPembeli]     = useState('')
  const [pembeliList, setPembeliList] = useState<string[]>([])
  const [tujuan, setTujuan]       = useState('')
  const [alat, setAlat]           = useState('')
  const [kendaraan, setKendaraan] = useState('')
  const [msg,  setMsg]  = useState('')
  const [busy, setBusy] = useState(false)

  const [pending, setPending] = useState<Rec[]>([])
  const loadPending = async () => {
    // Lokal (outbox belum terkirim) — tampil walau offline.
    let lokal: Rec[] = []
    try {
      lokal = (await outboxAll())
        .filter(o => o.kind === 'penjualan' && o.status !== 'SENT')
        .map(o => ({
          _local: true, local_id: o.local_id, status: o.status,
          nama: o.payload?.nama, ids_kayu: o.payload?.ids || [],
          pembeli: o.payload?.pembeli, tujuan: o.payload?.tujuan,
          alat_angkut: o.payload?.alat_angkut, jenis_kendaraan: o.payload?.jenis_kendaraan,
          created_at: o.created_at,
        }))
    } catch { /* ignore */ }
    // Server (sudah tersinkron, status PENDING)
    let srv: Rec[] = []
    try { const { data } = await api.get('/qr/batch-pending', { silent: true }); srv = data || [] }
    catch { /* offline → hanya lokal */ }
    setPending([...lokal, ...srv])
  }
  useEffect(() => {
    metaGet('pembeli').then(l => setPembeliList(l || [])).catch(() => {})
    loadPending()
  }, [])

  const ids  = teks.split(/[\s,;]+/).map(x => x.trim().toUpperCase()).filter(Boolean)
  const unik = [...new Set(ids)]

  // ID yang sudah ada di batch pending → tak boleh diinput lagi.
  const pendingSet = new Set(pending.flatMap(b => (b.ids_kayu || []).map((x: Rec) => String(x).toUpperCase())))
  const baru = unik.filter(id => !pendingSet.has(id))
  const dupCount = unik.length - baru.length

  // Detail / edit / hapus batch pending
  const [detail, setDetail] = useState<Rec | null>(null)     // batch dibuka
  const [dVol, setDVol] = useState({ total: 0, found: 0 })
  const [edit, setEdit] = useState<Rec | null>(null)          // {nama,pembeli,tujuan,alat_angkut,jenis_kendaraan}
  const [dBusy, setDBusy] = useState(false)

  const sumVol = async (arr: string[] | null | undefined) => {
    let t = 0, f = 0
    for (const id of (arr || [])) { const b = await batangFind(String(id).toUpperCase()); if (b && b.volume_m3 != null) { t += Number(b.volume_m3); f++ } }
    return { total: Math.round(t * 100) / 100, found: f }
  }
  const openDetail = async (b: Rec) => { setDetail(b); setEdit(null); setDVol(await sumVol(b.ids_kayu)) }
  const delBatch = async (b: Rec) => {
    if (!await konfirmasi({ title: 'Hapus batch',
        message: `Hapus batch "${b.nama}" (${(b.ids_kayu || []).length} batang)?`,
        confirmText: 'Ya, hapus' })) return
    setDBusy(true)
    try {
      if (b._local) await outboxRemove(b.local_id)
      else await api.delete(`/qr/batch-pending/${b.id}`)
      setDetail(null); await loadPending()
    } catch (e) { toast.error('Gagal hapus: ' + (e?.response?.data?.error || e.message)) }
    finally { setDBusy(false) }
  }
  const startEdit = (b: Rec) => setEdit({
    nama: b.nama || '', pembeli: b.pembeli || '', tujuan: b.tujuan || '',
    alat_angkut: b.alat_angkut || '', jenis_kendaraan: b.jenis_kendaraan || '',
    ids: (b.ids_kayu || []).join('\n'),
  })
  const saveEdit = async () => {
    if (!edit || !detail) return
    const arr = [...new Set<string>((edit.ids || '').split(/[\s,;]+/).map((x: string) => x.trim().toUpperCase()).filter(Boolean))]
    if (!arr.length) { toast.error('ID batang tidak boleh kosong'); return }
    setDBusy(true)
    try {
      const fields = {
        nama: edit.nama, pembeli: edit.pembeli || null, tujuan: edit.tujuan || null,
        alat_angkut: edit.alat_angkut || null, jenis_kendaraan: edit.jenis_kendaraan || null,
      }
      if (detail._local) {
        await outboxUpdate(detail.local_id, { payload: { ...fields, ids: arr, keterangan: 'via app lapangan' } })
      } else {
        await api.put(`/qr/batch-pending/${detail.id}`, { ...fields, ids: arr })
      }
      await loadPending()
      setDetail(d => ({ ...d, ...fields, ids_kayu: arr })); setEdit(null)
      setDVol(await sumVol(arr))
    } catch (e) { toast.error('Gagal simpan: ' + (e?.response?.data?.error || e.message)) }
    finally { setDBusy(false) }
  }

  // Total volume dari cache batang untuk ID yang diinput.
  const [vol, setVol] = useState({ total: 0, found: 0 })
  useEffect(() => {
    let alive = true
    ;(async () => {
      let t = 0, f = 0
      for (const id of unik) {
        const b = await batangFind(id)
        if (!b) continue
        if (b.status_baris === 'DIBUCKING') { const pc = await potonganByInduk(b.id_kayu); t += pc.total; f++ }
        else if (b.volume_m3 != null) { t += Number(b.volume_m3); f++ }
      }
      if (alive) setVol({ total: Math.round(t * 100) / 100, found: f })
    })()
    return () => { alive = false }
  }, [teks])   // eslint-disable-line

  const simpan = async () => {
    if (!unik.length) { setMsg('Tempel/ketik minimal 1 ID batang'); return }
    if (!baru.length) { setMsg('Semua ID sudah ada di batch pending — tidak bisa diinput lagi'); return }
    setBusy(true); setMsg('')
    try {
      const namaBatch = nama.trim() || `Lapangan ${fmtTglSlashJam(new Date().toISOString())}`
      await outboxAdd('penjualan', {
        ids: baru,
        nama: namaBatch,
        pembeli: pembeli.trim() || null,
        tujuan: tujuan.trim() || null,
        alat_angkut: alat.trim() || null,
        jenis_kendaraan: kendaraan || null,
        keterangan: 'via app lapangan',
      })
      setMsg((online ? '✓ Tersimpan, dikirim ke Pending…' : '✓ Tersimpan ke antrean (offline)') + (dupCount ? ` (${dupCount} ID sudah pending, dilewati)` : ''))
      setTeks(''); setNama(''); setTujuan(''); setAlat(''); setKendaraan(''); setPembeli('')
      afterQueue?.()
      loadPending()                    // langsung tampil (lokal) walau offline
      setTimeout(loadPending, 2500)    // muat ulang setelah sinkron (jadi server PENDING)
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
      <input style={s.input} aria-label="Nama batch" value={nama} onChange={e => setNama(e.target.value)}
        placeholder="mis. Petak 12 blok CO-2025" />

      <label style={s.lbl}>Pembeli</label>
      <input style={s.input} aria-label="Pembeli" list="pembeli-list" value={pembeli}
        onChange={e => setPembeli(e.target.value)} placeholder="Pilih / ketik pembeli" />
      <datalist id="pembeli-list">
        {pembeliList.map(p => <option key={p} value={p} />)}
      </datalist>

      <label style={s.lbl}>Tujuan</label>
      <input style={s.input} aria-label="Tujuan" value={tujuan} onChange={e => setTujuan(e.target.value)}
        placeholder="mis. Industri KM 41 / TPK Antasari" />

      <label style={s.lbl}>Identitas Alat Angkut</label>
      <input style={s.input} aria-label="Identitas alat angkut" value={alat} onChange={e => setAlat(e.target.value)}
        placeholder="No. polisi / nama alat angkut" autoCapitalize="characters" />

      <label style={s.lbl}>Jenis Kendaraan</label>
      <div style={s.chips}>
        {KENDARAAN.map(k => (
          <button key={k} type="button" aria-pressed={kendaraan === k} onClick={() => setKendaraan(kendaraan === k ? '' : k)}
            style={{ ...s.chip, ...(kendaraan === k ? s.chipOn : {}) }}>{k}</button>
        ))}
      </div>

      <label style={s.lbl}>ID / Barcode batang (pisah spasi / baris / koma)</label>
      <textarea style={s.area} rows={7} aria-label="ID atau barcode batang" value={teks} onChange={e => setTeks(e.target.value)}
        placeholder={'A1\nA2\n1907A01ITCI0000000000797541'} />

      <div style={s.count}>{unik.length} ID unik{ids.length !== unik.length ? ` (${ids.length - unik.length} duplikat diabaikan)` : ''}</div>
      {unik.length > 0 && (
        <div style={s.vol}>
          Total volume: <b>{fmtVol(vol.total)} m³</b>
          {' '}<span style={{ color: 'var(--t-abu-tx3)', fontWeight: 400 }}>({vol.found}/{unik.length} batang di cache{vol.found < unik.length ? ' — sisanya potongan/belum sinkron' : ''})</span>
        </div>
      )}
      {dupCount > 0 && <div style={s.dup}>⚠ {dupCount} ID sudah ada di batch pending — akan dilewati saat simpan.</div>}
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
          <div key={b._local ? `L${b.local_id}` : b.id} style={s.pItem} role="button" tabIndex={0} onClick={() => openDetail(b)}
            onKeyDown={e => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), openDetail(b))}>
            <div style={{ ...s.pNum, background: b._local ? 'var(--c-warn)' : '#2d6a9f' }}>{i + 1}</div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={s.pName}>{b.nama}</div>
              <div style={s.pMeta}>{(b.ids_kayu || []).length} batang{b.pembeli ? ` · ${b.pembeli}` : ''}{b.jenis_kendaraan ? ` · ${b.jenis_kendaraan}` : ''}</div>
              <div style={s.pMeta}>
                {b._local
                  ? <span style={s.badgeLocal}>{b.status === 'ERROR' ? '⚠ gagal kirim' : '⏳ antre (belum sinkron)'}</span>
                  : (b.created_at ? fmtTglSlashJam(b.created_at) : '')}
              </div>
            </div>
            <div style={s.pChev}>›</div>
          </div>
        ))}

      {detail && (
        <div style={s.ov} onClick={() => { setDetail(null); setEdit(null) }}>
          <div style={s.modal} onClick={e => e.stopPropagation()} role="dialog" aria-modal="true" aria-label={edit ? 'Ubah batch' : 'Detail batch'}>
            {!edit ? (
              <>
                <div style={s.mTitle}>{detail.nama}</div>
                <div style={s.mMeta}>{detail.pembeli ? `Pembeli: ${detail.pembeli}` : 'Tanpa pembeli'}</div>
                {detail.tujuan && <div style={s.mMeta}>Tujuan: {detail.tujuan}</div>}
                {(detail.jenis_kendaraan || detail.alat_angkut) && <div style={s.mMeta}>Angkut: {detail.jenis_kendaraan || '-'}{detail.alat_angkut ? ` · ${detail.alat_angkut}` : ''}</div>}
                <div style={s.mStat}>
                  <div><div style={s.mStatN}>{(detail.ids_kayu || []).length}</div><div style={s.mStatL}>Total Batang</div></div>
                  <div><div style={s.mStatN}>{fmtVol(dVol.total)}</div><div style={s.mStatL}>Volume (m³)</div></div>
                </div>
                <div style={s.mIdsHead}>ID Batang ({(detail.ids_kayu || []).length})</div>
                <div style={s.mIds}>{(detail.ids_kayu || []).map((id: string) => <div key={id} style={s.mId}>{id}</div>)}</div>
                <div style={s.mBtns}>
                  <button style={s.mEdit} onClick={() => startEdit(detail)} disabled={dBusy}>✎ Ubah</button>
                  <button style={s.mDel} onClick={() => delBatch(detail)} disabled={dBusy}>🗑 Hapus</button>
                  <button style={s.mClose} onClick={() => setDetail(null)}>Tutup</button>
                </div>
              </>
            ) : (
              <>
                <div style={s.mTitle}>Ubah Batch</div>
                <label style={s.lbl}>Nama</label>
                <input style={s.input} aria-label="Nama batch" value={edit.nama} onChange={e => setEdit(v => ({ ...v, nama: e.target.value }))} />
                <label style={s.lbl}>Pembeli</label>
                <input style={s.input} aria-label="Pembeli" list="pembeli-list" value={edit.pembeli} onChange={e => setEdit(v => ({ ...v, pembeli: e.target.value }))} />
                <label style={s.lbl}>Tujuan</label>
                <input style={s.input} aria-label="Tujuan" value={edit.tujuan} onChange={e => setEdit(v => ({ ...v, tujuan: e.target.value }))} />
                <label style={s.lbl}>Identitas Alat Angkut</label>
                <input style={s.input} aria-label="Identitas alat angkut" value={edit.alat_angkut} onChange={e => setEdit(v => ({ ...v, alat_angkut: e.target.value.toUpperCase() }))} />
                <label style={s.lbl}>Jenis Kendaraan</label>
                <div style={s.chips}>{KENDARAAN.map(k => (
                  <button key={k} type="button" aria-pressed={edit.jenis_kendaraan === k} onClick={() => setEdit(v => ({ ...v, jenis_kendaraan: v?.jenis_kendaraan === k ? '' : k }))}
                    style={{ ...s.chip, ...(edit.jenis_kendaraan === k ? s.chipOn : {}) }}>{k}</button>
                ))}</div>
                <label style={s.lbl}>ID / Barcode Batang (pisah spasi / baris / koma)</label>
                <textarea style={s.area} rows={5} aria-label="ID atau barcode batang" value={edit.ids}
                  onChange={e => setEdit(v => ({ ...v, ids: e.target.value }))} />
                <div style={s.count}>{[...new Set((edit.ids || '').split(/[\s,;]+/).map((x: Rec) => x.trim().toUpperCase()).filter(Boolean))].length} ID unik</div>
                <div style={s.mBtns}>
                  <button style={s.mEdit} onClick={saveEdit} disabled={dBusy}>{dBusy ? 'Menyimpan…' : '✓ Simpan'}</button>
                  <button style={s.mClose} onClick={() => setEdit(null)}>Batal</button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

const s: Record<string, CSSProperties> = {
  h: { margin: '4px 0 6px', fontSize: 18 },
  note: { fontSize: 12, color: 'var(--t-abu-tx2)', marginBottom: 12 },
  lbl: { display: 'block', fontSize: 12, color: 'var(--t-abu-tx)', margin: '10px 0 4px', fontWeight: 600 },
  input: { width: '100%', boxSizing: 'border-box', padding: '13px', fontSize: 16, borderRadius: 10, border: '1px solid var(--t-abu-garis)', background: 'var(--c-surface)', color: 'var(--c-text)' },
  area: { width: '100%', boxSizing: 'border-box', padding: '12px', fontSize: 15, fontFamily: 'monospace', borderRadius: 10, border: '1px solid var(--t-abu-garis)', background: 'var(--c-surface)', color: 'var(--c-text)' },
  chips: { display: 'flex', gap: 8, flexWrap: 'wrap' },
  chip: { flex: 1, minWidth: 90, padding: '12px 8px', borderRadius: 10, border: '1px solid var(--t-abu-garis)', background: 'var(--c-surface)', color: 'var(--c-text)', fontWeight: 700, fontSize: 13 },
  chipOn: { background: '#2d6a9f', color: '#fff', borderColor: '#2d6a9f' },
  count: { marginTop: 8, fontSize: 13, color: 'var(--t-teal-kuat)', fontWeight: 700 },
  vol: { marginTop: 4, fontSize: 13, color: 'var(--c-text)' },
  pHead: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', margin: '20px 0 8px', fontSize: 14, fontWeight: 700, color: 'var(--c-text)' },
  refresh: { fontSize: 12, padding: '5px 10px', borderRadius: 8, border: '1px solid var(--t-abu-garis)', background: 'var(--c-surface)', color: 'var(--c-text)' },
  pEmpty: { fontSize: 12, color: 'var(--t-abu-tx3)', padding: '8px 2px' },
  pItem: { display: 'flex', gap: 10, alignItems: 'flex-start', background: 'var(--c-surface)', border: '1px solid var(--t-abu-garis2)', borderRadius: 10, padding: 10, marginBottom: 8 },
  pNum: { flexShrink: 0, width: 26, height: 26, borderRadius: '50%', background: '#2d6a9f', color: '#fff', fontWeight: 700, fontSize: 13, display: 'flex', alignItems: 'center', justifyContent: 'center' },
  pName: { fontWeight: 700, fontSize: 14, color: 'var(--c-text)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  pMeta: { fontSize: 12, color: 'var(--t-abu-tx2)' },
  pChev: { flexShrink: 0, alignSelf: 'center', color: 'var(--t-abu-tx3)', fontSize: 24, fontWeight: 700 },
  badgeLocal: { display: 'inline-block', background: 'var(--t-kuning-bg3)', color: 'var(--t-oranye-tx)', borderRadius: 6, padding: '1px 6px', fontSize: 11, fontWeight: 700 },
  dup: { marginTop: 6, padding: '8px 10px', background: 'var(--t-kuning-bg3)', color: 'var(--t-oranye-tx)', borderRadius: 8, fontSize: 13 },
  ov: { position: 'fixed', inset: 0, background: 'rgba(15,23,42,.55)', zIndex: 2000, display: 'flex', alignItems: 'center', justifyContent: 'center',
        padding: 'calc(env(safe-area-inset-top,0px) + 12px) 12px calc(env(safe-area-inset-bottom,0px) + 12px)', boxSizing: 'border-box' },
  modal: { background: 'var(--c-surface)', width: '100%', maxWidth: 460, maxHeight: '100%', overflowY: 'auto', WebkitOverflowScrolling: 'touch', borderRadius: 16, padding: 18, boxSizing: 'border-box' },
  mTitle: { fontSize: 18, fontWeight: 700, color: 'var(--c-text)', marginBottom: 4 },
  mMeta: { fontSize: 13, color: 'var(--t-abu-tx)' },
  mStat: { display: 'flex', gap: 12, margin: '14px 0' },
  mStatN: { fontSize: 22, fontWeight: 700, color: 'var(--c-blue)' },
  mStatL: { fontSize: 11, color: 'var(--t-abu-tx2)' },
  mIdsHead: { fontSize: 12, fontWeight: 700, color: 'var(--t-abu-tx)', margin: '4px 0 6px' },
  mIds: { display: 'flex', flexWrap: 'wrap', gap: 6, maxHeight: '30vh', overflowY: 'auto' },
  mId: { fontSize: 12, fontFamily: 'monospace', background: 'var(--t-abu-bg)', border: '1px solid var(--t-abu-garis2)', borderRadius: 6, padding: '4px 8px', color: 'var(--c-text)' },
  mBtns: { display: 'flex', gap: 8, marginTop: 16 },
  mEdit: { flex: 1, padding: 13, borderRadius: 10, border: 'none', background: '#2d6a9f', color: '#fff', fontWeight: 700, fontSize: 15 },
  mDel: { flex: 1, padding: 13, borderRadius: 10, border: 'none', background: 'var(--c-danger)', color: '#fff', fontWeight: 700, fontSize: 15 },
  mClose: { flex: 1, padding: 13, borderRadius: 10, border: '1px solid var(--t-abu-garis)', background: 'var(--c-surface)', color: 'var(--c-text)', fontWeight: 700, fontSize: 15 },
  msg: { marginTop: 10, padding: '8px 10px', background: 'var(--t-biru-bg)', color: 'var(--t-biru-tx)', borderRadius: 8, fontSize: 13 },
  saveBtn: { width: '100%', marginTop: 16, padding: '15px', borderRadius: 10, border: 'none', background: 'var(--c-success)', color: '#fff', fontWeight: 700, fontSize: 16 },
}
