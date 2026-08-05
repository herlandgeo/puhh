// Deteksi mode mobile (Android) + helper token Bearer.
// Web/desktop: IS_MOBILE=false → pakai UI biasa (cookie auth).
// Build Android: set VITE_MOBILE=1 (.env.mobile) → render MobileApp, auth Bearer.
export const IS_MOBILE =
  import.meta.env.VITE_MOBILE === '1' ||
  (typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent || ''))

const TOKEN_KEY = 'sipuhh_token'
const USER_KEY  = 'sipuhh_user'

export function getToken()  { try { return localStorage.getItem(TOKEN_KEY) } catch { return null } }
export function setToken(t) { try { if (t) localStorage.setItem(TOKEN_KEY, t) } catch {} }
export function clearAuth() { try { localStorage.removeItem(TOKEN_KEY); localStorage.removeItem(USER_KEY) } catch {} }

export function getUser() {
  try { const s = localStorage.getItem(USER_KEY); return s ? JSON.parse(s) : null } catch { return null }
}
export function setUser(u) { try { localStorage.setItem(USER_KEY, JSON.stringify(u)) } catch {} }
