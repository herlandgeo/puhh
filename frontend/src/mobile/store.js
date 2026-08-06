// Penyimpanan offline mobile — IndexedDB (jalan di browser & Android WebView,
// kapasitas besar, async). Object store:
//   batang(keyPath id_kayu)  — cache batang LHP untuk bucking offline
//   outbox(keyPath local_id, autoIncrement) — antrean kirim (bucking/penjualan)
//   gis(keyPath tipe)        — cache GeoJSON (points/layers)
//   meta(keyPath key)        — timestamp sinkron dll.
const DB_NAME = 'sipuhh_lapangan'
const DB_VER  = 1
let _dbp

function open() {
  if (_dbp) return _dbp
  _dbp = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VER)
    req.onupgradeneeded = () => {
      const db = req.result
      if (!db.objectStoreNames.contains('batang')) db.createObjectStore('batang', { keyPath: 'id_kayu' })
      if (!db.objectStoreNames.contains('outbox')) db.createObjectStore('outbox', { keyPath: 'local_id', autoIncrement: true })
      if (!db.objectStoreNames.contains('gis'))    db.createObjectStore('gis', { keyPath: 'tipe' })
      if (!db.objectStoreNames.contains('meta'))   db.createObjectStore('meta', { keyPath: 'key' })
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror   = () => reject(req.error)
  })
  return _dbp
}

function tx(store, mode, fn) {
  return open().then(db => new Promise((resolve, reject) => {
    const t = db.transaction(store, mode)
    const s = t.objectStore(store)
    let out
    Promise.resolve(fn(s)).then(v => { out = v })
    t.oncomplete = () => resolve(out)
    t.onerror    = () => reject(t.error)
    t.onabort    = () => reject(t.error)
  }))
}
const reqP = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error) })

// ── BATANG (cache) ──────────────────────────────────────────
export async function batangReplaceAll(rows) {
  await tx('batang', 'readwrite', s => { s.clear(); rows.forEach(r => s.put(r)) })
  await metaSet('batang_synced_at', new Date().toISOString())
  return rows.length
}
export function batangCount() { return tx('batang', 'readonly', s => reqP(s.count())) }
export async function batangFind(idOrBarcode) {
  const key = (idOrBarcode || '').trim().toUpperCase()
  if (!key) return null
  // coba by id_kayu (primary key) dulu
  const byId = await tx('batang', 'readonly', s => reqP(s.get(key)))
  if (byId) return byId
  // fallback: scan by id_barcode
  return tx('batang', 'readonly', s => new Promise((res, rej) => {
    const cur = s.openCursor(); let found = null
    cur.onsuccess = () => {
      const c = cur.result
      if (!c) return res(found)
      if ((c.value.id_barcode || '').toUpperCase() === key) { found = c.value; return res(found) }
      c.continue()
    }
    cur.onerror = () => rej(cur.error)
  }))
}
// Volume + jumlah potongan AKTIF milik satu induk (dari cache).
export function potonganByInduk(id_induk) {
  const key = String(id_induk || '').toUpperCase()
  return tx('batang', 'readonly', s => new Promise((res, rej) => {
    const cur = s.openCursor(); let total = 0, count = 0
    cur.onsuccess = () => {
      const c = cur.result
      if (!c) return res({ total: Math.round(total * 100) / 100, count })
      const v = c.value
      if (v.status_baris === 'POTONGAN' && String(v.id_induk || '').toUpperCase() === key) {
        total += Number(v.volume_m3 || 0); count++
      }
      c.continue()
    }
    cur.onerror = () => rej(cur.error)
  }))
}

export function batangSetStatus(id_kayu, status) {
  return tx('batang', 'readwrite', async s => {
    const r = await reqP(s.get(id_kayu)); if (r) { r.status_baris = status; s.put(r) }
  })
}

// ── OUTBOX (antrean kirim) ──────────────────────────────────
export function outboxAdd(kind, payload) {
  return tx('outbox', 'readwrite', s => reqP(s.add({
    kind, payload, status: 'PENDING', err: null, created_at: new Date().toISOString(),
  })))
}
export function outboxAll() {
  return tx('outbox', 'readonly', s => reqP(s.getAll()))
}
export async function outboxPendingCount() {
  const all = await outboxAll()
  return all.filter(o => o.status !== 'SENT').length
}
export function outboxRemove(local_id) {
  return tx('outbox', 'readwrite', s => reqP(s.delete(local_id)))
}
export function outboxUpdate(local_id, patch) {
  return tx('outbox', 'readwrite', async s => {
    const r = await reqP(s.get(local_id)); if (r) { Object.assign(r, patch); s.put(r) }
  })
}
export function outboxClearSent() {
  return tx('outbox', 'readwrite', s => new Promise((res, rej) => {
    const cur = s.openCursor()
    cur.onsuccess = () => { const c = cur.result; if (!c) return res(); if (c.value.status === 'SENT') c.delete(); c.continue() }
    cur.onerror = () => rej(cur.error)
  }))
}

// ── GIS cache ───────────────────────────────────────────────
export function gisSet(tipe, geojson) {
  return tx('gis', 'readwrite', s => reqP(s.put({ tipe, geojson, synced_at: new Date().toISOString() })))
}
export function gisGet(tipe) { return tx('gis', 'readonly', s => reqP(s.get(tipe))) }

// ── META ────────────────────────────────────────────────────
export function metaSet(key, value) { return tx('meta', 'readwrite', s => reqP(s.put({ key, value }))) }
export async function metaGet(key)   { const r = await tx('meta', 'readonly', s => reqP(s.get(key))); return r ? r.value : null }
