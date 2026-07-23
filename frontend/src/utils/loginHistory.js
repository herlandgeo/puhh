/**
 * utils/loginHistory.js - Riwayat akun yang pernah login di perangkat ini.
 *
 * KEAMANAN: yang disimpan HANYA identitas tampilan (username, nama, role,
 * waktu login terakhir). Password TIDAK PERNAH disimpan - memilih akun hanya
 * mengisi field username, user tetap wajib mengetik password.
 */

const KEY = 'sipuhh_login_history'
const MAX = 5

export function getLoginHistory() {
  try {
    const raw = localStorage.getItem(KEY)
    const arr = raw ? JSON.parse(raw) : []
    if (!Array.isArray(arr)) return []
    return arr
      .filter(u => u && typeof u.username === 'string')
      .sort((a, b) => (b.last_login || 0) - (a.last_login || 0))
      .slice(0, MAX)
  } catch {
    return []
  }
}

/**
 * Simpan/segarkan entri akun. `remember` = {selector, validator} dari server -
 * token perangkat untuk login instan. Bukan password: bisa dicabut server-side,
 * kedaluwarsa, dan berotasi tiap dipakai.
 */
export function rememberLogin(user, remember) {
  if (!user?.username) return
  try {
    const lama = getLoginHistory().find(u => u.username === user.username)
    const list = getLoginHistory().filter(u => u.username !== user.username)
    list.unshift({
      username:   user.username,
      nama:       user.nama || user.username,
      role:       user.role || '',
      last_login: Date.now(),
      // pakai token baru bila ada; kalau tidak, pertahankan yang lama
      selector:   remember?.selector  || lama?.selector  || null,
      validator:  remember?.validator || lama?.validator || null,
    })
    localStorage.setItem(KEY, JSON.stringify(list.slice(0, MAX)))
  } catch { /* localStorage penuh/diblokir - riwayat opsional, abaikan */ }
}

/** Hapus token perangkat saja (entri akun tetap, jatuh ke login pakai password). */
export function clearToken(username) {
  try {
    const list = getLoginHistory().map(u =>
      u.username === username ? { ...u, selector: null, validator: null } : u)
    localStorage.setItem(KEY, JSON.stringify(list))
  } catch { /* abaikan */ }
}

export function forgetLogin(username) {
  try {
    localStorage.setItem(KEY, JSON.stringify(
      getLoginHistory().filter(u => u.username !== username)))
  } catch { /* abaikan */ }
}

/** Inisial untuk avatar, mis. "Herlan Saputra" → "HS" */
export function inisial(nama = '') {
  const p = String(nama).trim().split(/\s+/).filter(Boolean)
  if (!p.length) return '?'
  return ((p[0][0] || '') + (p.length > 1 ? p[p.length - 1][0] : '')).toUpperCase()
}

/** "Terakhir masuk: hari ini / 3 hari lalu / 12 Jul 2026" */
export function waktuRelatif(ts) {
  if (!ts) return ''
  const hari = Math.floor((Date.now() - ts) / 86400000)
  if (hari <= 0) return 'hari ini'
  if (hari === 1) return 'kemarin'
  if (hari < 30) return `${hari} hari lalu`
  return new Date(ts).toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' })
}
