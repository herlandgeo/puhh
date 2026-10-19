/**
 * utils/loginHistory.ts - Riwayat akun yang pernah login di perangkat ini.
 *
 * KEAMANAN: yang disimpan HANYA identitas tampilan (username, nama, role,
 * waktu login terakhir). Password TIDAK PERNAH disimpan - memilih akun hanya
 * mengisi field username, user tetap wajib mengetik password.
 */

/** Satu akun di riwayat perangkat. selector/validator = token login instan (bukan password). */
export interface AkunTersimpan {
  username: string
  nama: string
  role: string
  last_login: number
  selector: string | null
  validator: string | null
}

const KEY = 'sipuhh_login_history'
const MAX = 5

export function getLoginHistory(): AkunTersimpan[] {
  try {
    const raw = localStorage.getItem(KEY)
    const arr: unknown = raw ? JSON.parse(raw) : []
    if (!Array.isArray(arr)) return []
    return arr
      .filter((u): u is AkunTersimpan => !!u && typeof (u as AkunTersimpan).username === 'string')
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
export function rememberLogin(
  user: { username?: string; nama?: string; role?: string } | null | undefined,
  remember?: { selector?: string; validator?: string } | null,
): void {
  if (!user?.username) return
  try {
    const lama = getLoginHistory().find(u => u.username === user.username)
    const list = getLoginHistory().filter(u => u.username !== user.username)
    list.unshift({
      username:   user.username as string,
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
export function clearToken(username: string): void {
  try {
    const list = getLoginHistory().map(u =>
      u.username === username ? { ...u, selector: null, validator: null } : u)
    localStorage.setItem(KEY, JSON.stringify(list))
  } catch { /* abaikan */ }
}

export function forgetLogin(username: string): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(
      getLoginHistory().filter(u => u.username !== username)))
  } catch { /* abaikan */ }
}

/** Inisial untuk avatar, mis. "Herlan Saputra" → "HS" */
export function inisial(nama: string | null = ''): string {
  const p = String(nama).trim().split(/\s+/).filter(Boolean)
  if (!p.length) return '?'
  return ((p[0][0] || '') + (p.length > 1 ? p[p.length - 1][0] : '')).toUpperCase()
}

/** "Terakhir masuk: hari ini / 3 hari lalu / 12 Jul 2026" */
export function waktuRelatif(ts: number | null | undefined): string {
  if (!ts) return ''
  const hari = Math.floor((Date.now() - ts) / 86400000)
  if (hari <= 0) return 'hari ini'
  if (hari === 1) return 'kemarin'
  if (hari < 30) return `${hari} hari lalu`
  return new Date(ts).toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' })
}
