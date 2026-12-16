import axios, { type AxiosError, type AxiosResponse, type InternalAxiosRequestConfig } from 'axios'
import toast from 'react-hot-toast'
import { playSuccessSound, playErrorSound, playPendingSound } from './sound'
import { IS_MOBILE, getIngat, setIngat } from '../mobile/platform'
import { nasibRefresh } from './sesi'
import { pesanGalat } from './galat'
import { teksProgres, type Arah } from './progres'

export { pesanGalat }

// Opsi tambahan per permintaan, mis. api.get(url, { silent: true }).
declare module 'axios' {
  interface AxiosRequestConfig {
    /** tanpa toast sama sekali (sukses maupun galat) */
    silent?: boolean
    /** tanpa toast sukses; toast galat tetap tampil */
    noSuccessToast?: boolean
    /** tampilkan persen unduh walau `silent` (mis. berkas plugin) */
    progres?: boolean
    /** internal: id toast persen unggah/unduh */
    _toastProgres?: string
    /** internal: permintaan ini sudah dicoba ulang setelah refresh token */
    _retry?: boolean
  }
}

/** Galat buatan sendiri saat menulis data tanpa koneksi. */
type GalatOffline = Error & { isOfflineBlock?: boolean }
/** Badan jawaban galat: JSON dari Flask, atau Blob bila permintaannya unduhan. */
type DataGalat = { error?: string; message?: string } | Blob
type Antrian = { resolve: () => void; reject: (e: Error) => void }

const TOKEN_KEY = 'sipuhh_token'

// Backend publik untuk app Android (dipakai bila VITE_API_URL tak ter-bake).
// Web/desktop tetap same-origin ('').
const MOBILE_API_URL = 'https://herlan96-puhh.hf.space'
export const API_ORIGIN: string = import.meta.env.VITE_API_URL || (IS_MOBILE ? MOBILE_API_URL : '')

const api = axios.create({
  baseURL: API_ORIGIN + '/api',
  // Mobile pakai Bearer (bukan cookie). withCredentials:true bikin request jadi
  // "credentialed" → preflight WAJIB balikan Allow-Credentials:true; server tak
  // mengirimnya di preflight → POST gagal ERR_NETWORK. Non-kredensial di mobile.
  withCredentials: !IS_MOBILE,
  timeout: 60000,
})

// Flag untuk mencegah multiple refresh sekaligus
let refreshing = false
let waitQueue: Antrian[] = []

// ── CSRF double-submit: baca cookie non-httponly yang di-set flask-jwt-extended ──
const MUTATING = ['post', 'put', 'patch', 'delete']
function getCookie(name: string): string | null {
  const m = document.cookie.match(new RegExp('(^|;)\\s*' + name + '\\s*=\\s*([^;]+)'))
  return m ? decodeURIComponent(m[m.length - 1]) : null
}

// ── Persen unggah/unduh: berlaku untuk semua berkas (blob = unduh, FormData = unggah) ──
let _nomorProgres = 0
function _pasangProgres(config: InternalAxiosRequestConfig) {
  // permintaan yang diulang setelah token diperbarui memakai toast & pendengar yang sudah terpasang
  if (config._toastProgres) return
  const unggah = typeof FormData !== 'undefined' && config.data instanceof FormData
  if (!config.progres && (config.silent || (!unggah && config.responseType !== 'blob'))) return
  const arah: Arah = unggah ? 'unggah' : 'unduh'
  const id = `progres-${++_nomorProgres}`
  config._toastProgres = id
  // unduhan: server menyusun berkasnya dulu, belum ada byte yang bisa dihitung
  toast.loading(unggah ? 'Mengunggah… 0%' : 'Menyiapkan berkas…', { id })
  const lapor = (e: { loaded: number; total?: number }) => { toast.loading(teksProgres(arah, e.loaded, e.total), { id }) }
  // pemanggil boleh membawa pendengar sendiri (mis. tab pratinjau): keduanya dijalankan
  const kunci = unggah ? 'onUploadProgress' : 'onDownloadProgress'
  const milikPemanggil = config[kunci]
  config[kunci] = e => { lapor(e); milikPemanggil?.(e) }
}
function _tutupProgres(config?: { _toastProgres?: string }) {
  if (config?._toastProgres) toast.dismiss(config._toastProgres)
}

// ── Request interceptor: CSRF header + timeout blob + blokir write saat offline ──
api.interceptors.request.use(config => {
  if (config.responseType === 'blob') {
    config.timeout = 120000  // 2 menit untuk download file besar
  }
  const method = (config.method || 'get').toLowerCase()
  // ── Mobile (Android): auth via Bearer token tersimpan (bukan cookie) ──
  // Web/desktop tak menyimpan token ini → tetap pakai cookie + CSRF seperti biasa.
  const bearer = (typeof localStorage !== 'undefined') && localStorage.getItem('sipuhh_token')
  if (bearer) {
    config.headers['Authorization'] = `Bearer ${bearer}`
  }
  if (MUTATING.includes(method)) {
    // Android WebView sering salah lapor navigator.onLine=false walau online →
    // blokir ini akan menahan login & sinkron. Di mobile jangan pakai guard ini;
    // biarkan request jalan (gagal alami bila benar offline; tulis olahan via outbox).
    if (!IS_MOBILE && !navigator.onLine) {
      const err: GalatOffline = new Error('Tidak ada koneksi internet. Data tidak dapat disimpan saat offline.')
      err.isOfflineBlock = true
      return Promise.reject(err)
    }
    // Header Bearer sudah exempt CSRF; hanya alur cookie yang butuh CSRF token.
    if (!bearer) {
      const csrf = getCookie('csrf_access_token')
      if (csrf) config.headers['X-CSRF-TOKEN'] = csrf
    }
  }
  _pasangProgres(config)
  return config
})

// App HP tak punya cookie refresh: token akses (8 jam) ditukar dengan token perangkat dari login
// (/auth/quick-login, 90 hari, validator diputar tiap pakai). Tanpa token perangkat = 401 → login ulang.
async function segarkanHp() {
  const ingat = getIngat()
  if (!ingat) throw Object.assign(new Error('Tanpa token perangkat'), { response: { status: 401 } })
  const rf = await axios.post(API_ORIGIN + '/api/auth/quick-login', ingat, { timeout: 15000 })
  setIngat(rf.data?.remember)
  if (rf.data?.user) { try { localStorage.setItem('sipuhh_user', JSON.stringify(rf.data.user)) } catch {} }
  return rf
}

// Fungsi redirect ke login - bersihkan semua antrian dulu, lalu stop total
function redirectToLogin() {
  refreshing = false
  waitQueue.forEach(p => p.reject(new Error('Session habis')))
  waitQueue = []
  let adaSesi = false
  try { adaSesi = !!localStorage.getItem(TOKEN_KEY); localStorage.removeItem(TOKEN_KEY) } catch {}
  if (IS_MOBILE) {
    // App mobile tak punya route /login (shell mandiri) → reload ke root,
    // MobileApp akan menampilkan layar login karena token sudah dihapus.
    try { localStorage.removeItem('sipuhh_user'); localStorage.removeItem('sipuhh_ingat') } catch {}
    // Tanpa sesi = sudah di layar login: reload di sini membuat 401 berikutnya (mis. cek pembaruan)
    // memuat ulang tanpa henti (layar berkedip putih).
    if (adaSesi) window.location.reload()
  } else {
    window.location.href = '/login'
  }
}

// ── Ambil pesan error dari response (termasuk blob JSON) ───
function _pesanStatus(status: number): string {
  if (status === 401) return 'Sesi berakhir. Silakan masuk lagi.'
  if (status === 403) return 'Anda tidak punya izin untuk tindakan ini.'
  if (status === 404) return 'Data yang diminta tidak ditemukan.'
  // 405 = rute belum ada di server yang berjalan (biner backend lama)
  if (status === 405) return 'Fitur ini belum tersedia di server. Perbarui atau mulai ulang server, lalu coba lagi.'
  if (status === 413) return 'Berkas terlalu besar.'
  if (status === 429) return 'Terlalu banyak percobaan. Tunggu sebentar, lalu coba lagi.'
  if (status >= 500) return 'Server sedang bermasalah. Coba lagi sebentar lagi.'
  return 'Permintaan tidak bisa diproses. Periksa isian, lalu coba lagi.'
}

async function _extractError(err: AxiosError<DataGalat>): Promise<string> {
  const r = err.response
  if (!r) {
    // Network error / timeout
    return err.code === 'ECONNABORTED' ? 'Server terlalu lama menjawab. Coba lagi.' : 'Tidak bisa menghubungi server. Periksa internet Anda.'
  }
  const d = r.data
  // Response adalah Blob (misal download) - parse JSON
  if (d instanceof Blob) {
    try { return JSON.parse(await d.text()).error || _pesanStatus(r.status) }
    catch { return _pesanStatus(r.status) }
  }
  return d?.error || d?.message || _pesanStatus(r.status)
}

// ── De-duplikasi toast (cegah spam kalau banyak request gagal bareng) ──
let _lastToast = { msg: '', at: 0 }
function _toastError(msg: string) {
  playErrorSound()   // bunyi gagal (input/ekspor/unduh)
  const now = Date.now()
  if (msg === _lastToast.msg && now - _lastToast.at < 1500) return
  _lastToast = { msg, at: now }
  toast.error(msg)
}

/** Toast galat di halaman. Permintaan biasa sudah ditampilkan interceptor → tak perlu diulang. */
export function tampilGalat(e: any, cadangan: string): void {
  if (!e?.config || e.config.silent) _toastError(pesanGalat(e, cadangan))
}

// ── Alur persetujuan (backend persetujuan.rs) ───────────────────────────────
// Tulis ke modul beralur persetujuan dijawab 202 {menunggu_persetujuan:true}: datanya BELUM masuk.
// Halaman yang memanggil biasanya langsung menulis toast "Berhasil disimpan" — toast sukses itu
// diredam sebentar supaya pengguna tidak mengira datanya sudah tersimpan.
let _redamSuksesHingga = 0
const _toastSuksesAsli = toast.success
toast.success = ((pesan: Parameters<typeof toast.success>[0], opsi?: Parameters<typeof toast.success>[1]) =>
  Date.now() < _redamSuksesHingga ? '' : _toastSuksesAsli(pesan, opsi)) as typeof toast.success

/** True bila jawaban berarti "ditahan menunggu persetujuan" (data belum masuk). */
export function menungguPersetujuan(res?: AxiosResponse | null): boolean {
  return res?.status === 202 && !!(res.data as { menunggu_persetujuan?: boolean } | undefined)?.menunggu_persetujuan
}

// ── Notifikasi sukses otomatis: download file & upload file ──────────────────
// Berlaku global supaya konsisten di seluruh halaman. Opt-out per request:
//   { noSuccessToast: true } → tanpa toast sukses (toast error TETAP tampil)
//   { silent: true }         → tanpa toast sama sekali
let _lastOk = { msg: '', at: 0 }
function _toastOk(msg: string) {
  const now = Date.now()
  if (msg === _lastOk.msg && now - _lastOk.at < 1500) return
  _lastOk = { msg, at: now }
  toast.success(msg)
  playSuccessSound()   // bunyi notifikasi sukses (upload/download/export)
}

// POST yang hanya mencari/memeriksa (bukan input) tidak berbunyi
const BUKAN_INPUT = /\/(resolve|lookup|cari-bulk|ringkas-volume|preview|periksa|pratinjau-uji)([/?]|$)|\/auth\/|[?&]uji=1/

function _notifySukses(res: AxiosResponse) {
  const cfg: Partial<InternalAxiosRequestConfig> = res.config || {}
  const method = (cfg.method || 'get').toLowerCase()
  if (menungguPersetujuan(res)) {
    _redamSuksesHingga = Date.now() + 3000
    playPendingSound()
    window.dispatchEvent(new Event('sipuhh:tahan'))   // PenundaanSaya memuat ulang daftar
    toast((res.data as { pesan?: string }).pesan || 'Dikirim untuk persetujuan', { icon: '⏳', duration: 6000 })
    return
  }
  // pengajuan diputus/dibatalkan: daftar PenundaanSaya ikut diperbarui
  if (MUTATING.includes(method) && /\/persetujuan\//.test(cfg.url || '')) window.dispatchEvent(new Event('sipuhh:tahan'))
  if (cfg.silent) return
  // bunyi sukses untuk setiap input (simpan/ubah/hapus) — toast-nya urusan halaman
  if (MUTATING.includes(method) && !(typeof FormData !== 'undefined' && cfg.data instanceof FormData)
      && !BUKAN_INPUT.test(cfg.url || '')) playSuccessSound()
  if (cfg.noSuccessToast) {
    if (cfg.responseType === 'blob') playSuccessSound()
    return
  }

  // Download: response bertipe blob & benar-benar berisi file (bukan JSON error)
  if (cfg.responseType === 'blob' && res.data instanceof Blob && res.data.size > 0) {
    const tipe = res.data.type || ''
    if (!tipe.includes('application/json')) {
      _toastOk('Berkas berhasil diunduh')
      return
    }
  }
  // Upload: request mengirim FormData (file)
  if (MUTATING.includes(method) && typeof FormData !== 'undefined'
      && cfg.data instanceof FormData) {
    _toastOk('Berkas berhasil diunggah')
  }
}


// ── Penanda "data tersimpan" ────────────────────────────────────────────────
// Service worker boleh menjawab dari simpanan saat jaringan putus atau lambat.
// Tanpa penanda, layar menampilkan angka lama seolah-olah baru. Umur jawaban
// dihitung dari header Date milik server: lebih dari dua menit berarti jawaban
// itu datang dari simpanan, bukan dari server.
const BATAS_SEGAR_MS = 2 * 60 * 1000
let _tersimpanPada: Date | null = null   // Date jawaban simpanan terakhir, atau null
const _pelangganTersimpan = new Set<(pada: Date | null) => void>()

function _kabarkanTersimpan() {
  _pelangganTersimpan.forEach(fn => { try { fn(_tersimpanPada) } catch {} })
}

/**
 * Daftar untuk tahu kapan layar menampilkan data dari simpanan peramban.
 * `fn` dipanggil dengan waktu data, atau null bila segar; hasilnya fungsi pembatalan.
 */
export function pantauDataTersimpan(fn: (pada: Date | null) => void): () => void {
  _pelangganTersimpan.add(fn)
  fn(_tersimpanPada)
  return () => { _pelangganTersimpan.delete(fn) }
}

function _periksaUsia(res: AxiosResponse) {
  const cfg: Partial<InternalAxiosRequestConfig> = res.config || {}
  if ((cfg.method || 'get').toLowerCase() !== 'get') return
  const tgl = res.headers?.date || res.headers?.Date
  if (!tgl) return
  const pada = new Date(tgl)
  if (isNaN(pada.getTime())) return
  const dariSimpanan = Date.now() - pada.getTime() > BATAS_SEGAR_MS
  const sebelum = _tersimpanPada
  _tersimpanPada = dariSimpanan ? pada : null
  if (String(sebelum) !== String(_tersimpanPada)) _kabarkanTersimpan()
}

api.interceptors.response.use(
  res => {
    _tutupProgres(res.config)
    try { _notifySukses(res) } catch {}
    try { _periksaUsia(res) } catch {}
    return res
  },
  async (err: AxiosError<DataGalat> & GalatOffline) => {
    const orig = (err.config || {}) as InternalAxiosRequestConfig
    _tutupProgres(orig)

    // Offline write block - tampilkan toast, jangan retry
    if (err.isOfflineBlock) {
      _toastError(err.message)
      return Promise.reject(err)
    }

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
      return new Promise<void>((resolve, reject) => {
        waitQueue.push({ resolve, reject })
      }).then(() => api(orig)).catch(() => Promise.reject(err))
    }

    orig._retry = true
    refreshing  = true

    try {
      const rf = IS_MOBILE ? await segarkanHp() : await axios.post('/api/auth/refresh', {}, {
        withCredentials: true,
        headers: { 'X-CSRF-TOKEN': getCookie('csrf_refresh_token') || '' },
      })
      // Simpan access_token baru → retry & request berikutnya pakai Bearer segar.
      if (rf?.data?.access_token) { try { localStorage.setItem(TOKEN_KEY, rf.data.access_token) } catch {} }
      waitQueue.forEach(p => p.resolve())
      waitQueue    = []
      refreshing   = false
      return api(orig)
    } catch (rfErr) {
      if (nasibRefresh(rfErr?.response?.status) === 'login') {
        // Probe "am I logged in?" (/auth/me) tak boleh memaksa redirect - dipakai
        // di halaman publik (landing). Cukup reject → useAuth set user=null.
        if (!orig.url?.includes('/auth/me')) redirectToLogin()
        return Promise.reject(err)
      }
      // Refresh tak terjawab (offline / server tak terjangkau): JANGAN usir ke login.
      // Tandai `sesiTertahan` supaya useAuth tetap memakai sesi tersimpan (plugin offline).
      refreshing = false
      waitQueue.forEach(p => p.reject(err))
      waitQueue = []
      return Promise.reject(Object.assign(err, { sesiTertahan: true }))
    }
  }
)

export default api
