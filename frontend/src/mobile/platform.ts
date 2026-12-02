// Deteksi mode mobile (Android) + helper token Bearer.
// Web/desktop: IS_MOBILE=false → pakai UI biasa (cookie auth).
// Build Android: set VITE_MOBILE=1 (.env.mobile) → render MobileApp, auth Bearer.
// HANYA aktif di build mobile (VITE_MOBILE=1 via .env.mobile). JANGAN deteksi via
// User-Agent — bikin web/localhost yang dibuka dari HP Android salah tampil mobile,
// dan dist mobile/web pakai folder berbeda supaya tak saling menimpa.
export const IS_MOBILE = import.meta.env.VITE_MOBILE === '1'

const TOKEN_KEY = 'sipuhh_token'
const USER_KEY  = 'sipuhh_user'
// Token perangkat dari login (selector + validator, 90 hari, diputar tiap dipakai). Dipakai api.ts
// untuk menukar token akses yang habis (8 jam) tanpa meminta sandi lagi.
const INGAT_KEY = 'sipuhh_ingat'
export interface Ingat { selector: string; validator: string }
export function getIngat(): Ingat | null {
  try { const s = localStorage.getItem(INGAT_KEY); return s ? JSON.parse(s) : null } catch { return null }
}
export function setIngat(r: Ingat | null | undefined) {
  try { if (r?.selector && r?.validator) localStorage.setItem(INGAT_KEY, JSON.stringify(r)) } catch {}
}

export function getToken()  { try { return localStorage.getItem(TOKEN_KEY) } catch { return null } }
export function setToken(t: string | null | undefined) { try { if (t) localStorage.setItem(TOKEN_KEY, t) } catch {} }
export function clearAuth() { try { localStorage.removeItem(TOKEN_KEY); localStorage.removeItem(USER_KEY); localStorage.removeItem(INGAT_KEY) } catch {} }

export function getUser() {
  try { const s = localStorage.getItem(USER_KEY); return s ? JSON.parse(s) : null } catch { return null }
}
export function setUser(u: unknown) { try { localStorage.setItem(USER_KEY, JSON.stringify(u)) } catch {} }
