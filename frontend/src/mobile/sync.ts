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

/** Kemajuan sinkron untuk layar: persen keseluruhan (0-100) + keterangan langkah. */
export interface Progres { pct: number; teks: string }
export type LaporProgres = (p: Progres) => void

const mb = (n: number) => (n / 1048576).toLocaleString('id-ID', { maximumFractionDigits: 1 }) + ' MB'

/** GET dengan laporan unduhan. Server sering tak mengirim Content-Length (gzip) → persen langkah
 *  diperkirakan setengah jalan, keterangan tetap menyebut MB yang sudah masuk. */
function ambilBerprogres(url: string, i: number, n: number, nama: string, lapor?: LaporProgres) {
  const kirim = (frac: number, ket: string) => lapor?.({ pct: Math.round(((i + frac) / n) * 100), teks: `${nama} (${i + 1}/${n}) · ${ket}` })
  kirim(0, 'menghubungi server…')
  return api.get(url, {
    onDownloadProgress: e => {
      const frac = e.total ? Math.min(1, e.loaded / e.total) : 0.5
      kirim(frac, e.total ? `${Math.round(frac * 100)}% dari ${mb(e.total)}` : `${mb(e.loaded)} diterima`)
    },
  })
}

// ── Tarik data master ke cache lokal ────────────────────────
export async function pullMasters(lapor?: LaporProgres) {
  const out = { batang: 0, layers: 0, pembeli: 0 }
  const N = 4
  const b = await ambilBerprogres('/mobile/batang-cache', 0, N, 'Data batang', lapor)
  out.batang = await batangReplaceAll(b.data?.batang || [])

  // Peta = sumber yang sama dengan Peta desktop: batas petak + realisasi per petak.
  try {
    const g = await ambilBerprogres('/gis/petak-geojson', 1, N, 'Batas petak', lapor)
    await gisSet('petak', g.data || null)
    out.layers = g.data?.count || 0
    const m = await ambilBerprogres('/gis/monitoring', 2, N, 'Realisasi petak', lapor)
    await gisSet('monitoring', m.data?.petak || {})
  } catch { /* opsional */ }

  try {
    const d = await ambilBerprogres('/master/dropdown', 3, N, 'Daftar pembeli', lapor)
    const pembeli = ((d.data?.pembeli || []) as { label?: string }[]).map(p => p.label).filter(Boolean)
    await metaSet('pembeli', pembeli)
    out.pembeli = pembeli.length
  } catch { /* opsional */ }

  await metaSet('last_pull', new Date().toISOString())
  lapor?.({ pct: 100, teks: 'Selesai' })
  return out
}

// ── Kirim antrean (bucking dulu, lalu penjualan; urut created_at) ──
export async function flushOutbox(lapor?: LaporProgres) {
  const all = (await outboxAll())
    .filter(o => o.status !== 'SENT')
    .sort((a, b) => (a.created_at || '').localeCompare(b.created_at || ''))
  // bucking dulu supaya potongan tersedia sebelum batch penjualan dikirim
  const order: Record<string, number> = { bucking: 0, penjualan: 1 }
  all.sort((a, b) => (order[a.kind] ?? 9) - (order[b.kind] ?? 9))

  let sent = 0, failed = 0
  for (const [i, o] of all.entries()) {
    lapor?.({ pct: Math.round((i / all.length) * 100), teks: `Mengirim antrean ${i + 1}/${all.length}` })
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
export async function syncAll(lapor?: LaporProgres) {
  // Kirim antrean = 0-20 %, tarik data = 20-100 %.
  const flush = await flushOutbox(p => lapor?.({ pct: Math.round(p.pct * 0.2), teks: p.teks }))
  let pull: Awaited<ReturnType<typeof pullMasters>> | { error: string } | null = null
  try { pull = await pullMasters(p => lapor?.({ pct: 20 + Math.round(p.pct * 0.8), teks: p.teks })) } catch (e) { pull = { error: errMsg(e) } }
  return { flush, pull }
}
