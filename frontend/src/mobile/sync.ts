// Mesin sinkron mobile: tarik master (batang + GeoJSON) & kirim antrean outbox.
// Semua panggilan api hanya saat online (dipanggil dari UI setelah cek navigator.onLine).
import api from '../utils/api'
import {
  batangReplaceAll, batangSetStatus,
  outboxAll, outboxUpdate, outboxClearSent,
  gisSet, metaSet,
} from './store'

function errMsg(e: any): string {
  return e?.response?.data?.error || e?.response?.data?.message || e?.message || 'Gagal'
}

// ── Tarik data master ke cache lokal ────────────────────────
export async function pullMasters() {
  const out = { batang: 0, points: 0, layers: 0, pembeli: 0 }
  const b = await api.get('/mobile/batang-cache')
  out.batang = await batangReplaceAll(b.data?.batang || [])

  // Titik pohon (10000) tak dipakai di peta → tak ditarik (hemat kuota).
  try {
    const l = await api.get('/gis/layers')
    await gisSet('layers', l.data?.layers || [])
    out.layers = (l.data?.layers || []).length
  } catch { /* opsional */ }

  try {
    const d = await api.get('/master/dropdown')
    const pembeli = ((d.data?.pembeli || []) as { label?: string }[]).map(p => p.label).filter(Boolean)
    await metaSet('pembeli', pembeli)
    out.pembeli = pembeli.length
  } catch { /* opsional */ }

  await metaSet('last_pull', new Date().toISOString())
  return out
}

// ── Kirim antrean (bucking dulu, lalu penjualan; urut created_at) ──
export async function flushOutbox() {
  const all = (await outboxAll())
    .filter(o => o.status !== 'SENT')
    .sort((a, b) => (a.created_at || '').localeCompare(b.created_at || ''))
  // bucking dulu supaya potongan tersedia sebelum batch penjualan dikirim
  const order: Record<string, number> = { bucking: 0, penjualan: 1 }
  all.sort((a, b) => (order[a.kind] ?? 9) - (order[b.kind] ?? 9))

  let sent = 0, failed = 0
  for (const o of all) {
    try {
      if (o.kind === 'bucking') {
        const res = await api.post('/bucking', o.payload)
        // backend balikan {ok, inserted, errors, error_detail}
        if (res.data?.ok || (res.data?.inserted ?? 0) > 0) {
          await outboxUpdate(o.local_id, { status: 'SENT', err: null })
          await batangSetStatus((o.payload.id_batang_induk || '').toUpperCase(), 'DIBUCKING')
          sent++
        } else {
          const d = res.data?.error_detail?.[0]?.error || 'Bucking ditolak server'
          await outboxUpdate(o.local_id, { status: 'ERROR', err: d }); failed++
        }
      } else if (o.kind === 'penjualan') {
        await api.post('/qr/batch-pending', o.payload)
        await outboxUpdate(o.local_id, { status: 'SENT', err: null }); sent++
      }
    } catch (e) {
      await outboxUpdate(o.local_id, { status: 'ERROR', err: errMsg(e) }); failed++
    }
  }
  await outboxClearSent()
  return { sent, failed }
}

// ── Sinkron penuh: kirim antrean lalu tarik master ──────────
export async function syncAll() {
  const flush = await flushOutbox()
  let pull: Awaited<ReturnType<typeof pullMasters>> | { error: string } | null = null
  try { pull = await pullMasters() } catch (e) { pull = { error: errMsg(e) } }
  return { flush, pull }
}
