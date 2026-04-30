import axios from 'axios'
import toast from 'react-hot-toast'

const api = axios.create({
  baseURL: '/api',
  withCredentials: true,   // kirim cookie otomatis di setiap request
  timeout: 30000,
})

// Flag untuk mencegah multiple refresh sekaligus
let refreshing = false
let waitQueue  = []

// Fungsi redirect ke login — bersihkan semua antrian dulu, lalu stop total
function redirectToLogin() {
  refreshing = false
  waitQueue.forEach(p => p.reject(new Error('Session habis')))
  waitQueue = []
  window.location.href = '/login'
}

// ── Ambil pesan error dari response (termasuk blob JSON) ───
async function _extractError(err) {
  const r = err.response
  if (!r) {
    // Network error / timeout
    return err.code === 'ECONNABORTED' ? 'Koneksi timeout, coba lagi' : 'Gagal menghubungi server'
  }
  const d = r.data
  // Response adalah Blob (misal download) — parse JSON
  if (d instanceof Blob) {
    try { return JSON.parse(await d.text()).error || `Error ${r.status}` }
    catch { return `Error ${r.status}` }
  }
  return d?.error || d?.message || `Error ${r.status}`
}

// ── De-duplikasi toast (cegah spam kalau banyak request gagal bareng) ──
let _lastToast = { msg: '', at: 0 }
function _toastError(msg) {
  const now = Date.now()
  if (msg === _lastToast.msg && now - _lastToast.at < 1500) return
  _lastToast = { msg, at: now }
  toast.error(msg)
}

api.interceptors.response.use(
  res => res,
  async err => {
    const orig = err.config || {}

    // Kalau bukan 401, atau request ini sudah pernah dicoba ulang → langsung reject
    if (err.response?.status !== 401 || orig._retry) {
      // Tampilkan toast otomatis kecuali di-opt-out via { silent: true }
      if (!orig.silent) {
        const msg = await _extractError(err)
        _toastError(msg)
      }
      return Promise.reject(err)
    }

    // Kalau URL-nya adalah /auth/refresh itu sendiri yang 401 → refresh token juga expired
    if (orig.url?.includes('/auth/refresh')) {
      redirectToLogin()
      return Promise.reject(err)
    }

    // Kalau sedang ada proses refresh, masukkan antrian
    if (refreshing) {
      return new Promise((resolve, reject) => {
        waitQueue.push({ resolve, reject })
      }).then(() => api(orig)).catch(() => Promise.reject(err))
    }

    orig._retry = true
    refreshing  = true

    try {
      await axios.post('/api/auth/refresh', {}, { withCredentials: true })
      waitQueue.forEach(p => p.resolve())
      waitQueue    = []
      refreshing   = false
      return api(orig)
    } catch {
      redirectToLogin()
      return Promise.reject(err)
    }
  }
)

export default api
