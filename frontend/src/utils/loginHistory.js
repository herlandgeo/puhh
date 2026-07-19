/**
 * utils/loginHistory.js — Riwayat akun yang pernah login di perangkat ini.
 *
 * KEAMANAN: yang disimpan HANYA identitas tampilan (username, nama, role,
 * waktu login terakhir). Password TIDAK PERNAH disimpan — memilih akun hanya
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

export function rememberLogin(user) {
  if (!user?.username) return
  try {
    const list = getLoginHistory().filter(u => u.username !== user.username)
    list.unshift({
      username:   user.username,
      nama:       user.nama || user.username,
      role:       user.role || '',
      last_login: Date.now(),
    })
    localStorage.setItem(KEY, JSON.stringify(list.slice(0, MAX)))
  } catch { /* localStorage penuh/diblokir — riwayat opsional, abaikan */ }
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
