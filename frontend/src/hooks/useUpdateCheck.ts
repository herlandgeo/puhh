import { useState, useEffect } from 'react'
import api from '../utils/api'
import { klikTautanLuar } from '../utils/bukaTautan'
import { IS_MOBILE } from '../mobile/platform'
import { version as CURRENT_VERSION } from '../../package.json'

export { CURRENT_VERSION }

/** `unduh` = tautan berkas pemasang untuk perangkat ini (Windows .exe/.msi atau Android .apk); bila rilis tak
 *  melampirkannya, pemakai dibawa ke halaman rilis (`url`). */
export interface InfoPembaruan { version: string; url: string; name: string; unduh?: string; catatan?: string }

export interface JawabanCek {
  terpasang: string
  ada_pembaruan: boolean
  terbaru?: { versi: string; nama: string; url: string; catatan?: string; unduh_windows?: string | null; unduh_android?: string | null }
  /** Hanya pada `?segar=1`: alasan GitHub tak bisa dicek (repo kosong, token salah, belum ada rilis, …). */
  galat?: string
}

/** Hasil cek untuk perangkat ini (null = tidak ada versi lebih baru dari aplikasi terpasang). */
function keInfo(data: JawabanCek | undefined): InfoPembaruan | null {
  const t = data?.terbaru
  return t && t.versi && isNewer(t.versi, CURRENT_VERSION)
    ? { version: t.versi, url: t.url, name: t.nama || t.versi, catatan: t.catatan,
        unduh: (IS_MOBILE ? t.unduh_android : t.unduh_windows) || undefined }
    : null
}

const EVENT_CEK = 'sipuhh:update-cek'

/**
 * Cek pembaruan SEKARANG: server diminta bertanya ulang ke GitHub (`segar=1`, melewati simpanan 6 jam),
 * simpanan & tanda "sudah ditutup" di perangkat dibuang, lalu banner di `Layout` diperbarui tanpa muat ulang.
 */
export async function cekPembaruanSekarang(): Promise<{ data: JawabanCek; info: InfoPembaruan | null }> {
  const { data } = await api.get<JawabanCek>('/update-check', { params: { segar: 1 }, silent: true })
  const info = keInfo(data)
  try {
    localStorage.removeItem(DISMISSED_KEY)
    localStorage.setItem(CACHE_KEY, JSON.stringify({ ts: Date.now(), updateInfo: info }))
  } catch { /* abaikan */ }
  window.dispatchEvent(new CustomEvent(EVENT_CEK, { detail: info }))
  return { data, info }
}

/** Unduh berkas pemasang lewat server (repo privat: token GitHub hanya ada di server, login ikut terkirim). */
export async function unduhPembaruan(path: string): Promise<void> {
  const res = await api.get(path.replace(/^\/api/, ''), { responseType: 'blob' })
  const nama = /filename="([^"]+)"/.exec(res.headers['content-disposition'] || '')?.[1] || 'PUHH&IN-setup.exe'
  const url = URL.createObjectURL(res.data)
  const a = document.createElement('a')
  a.href = url; a.download = nama; a.click()
  URL.revokeObjectURL(url)
}

/** onClick tautan unduh pembaruan: tautan lewat server diunduh dengan login, selain itu dibuka seperti biasa. */
export function klikPembaruan(e: { preventDefault: () => void; currentTarget: HTMLAnchorElement }) {
  const path = e.currentTarget.getAttribute('href') || ''
  if (!path.startsWith('/api/')) return klikTautanLuar(e)
  e.preventDefault()
  unduhPembaruan(path).catch(() => { /* galat sudah ditampilkan api.ts */ })
}

// Terima "owner/repo" atau full URL "https://github.com/owner/repo"
export function normalizeRepo(raw: string | null | undefined): string {
  const s = (raw || '').trim().replace(/\.git$/, '')
  const m = s.match(/github\.com\/([^/]+\/[^/]+)/)
  if (m) return m[1]
  if (/^[^/]+\/[^/]+$/.test(s)) return s
  return ''
}
const CACHE_KEY       = 'sipuhh_update_cache'
const DISMISSED_KEY   = 'sipuhh_update_dismissed'
const CACHE_TTL       = 6 * 60 * 60 * 1000  // 6 jam (server juga menyimpan 6 jam)

function parseSemver(v: string | null | undefined): [number, number, number] {
  const parts = (v || '').replace(/^v/, '').split('.').map(Number)
  return [parts[0] || 0, parts[1] || 0, parts[2] || 0]
}

export function isNewer(latest: string, current: string): boolean {
  const [la, lb, lc] = parseSemver(latest)
  const [ca, cb, cc] = parseSemver(current)
  if (la !== ca) return la > ca
  if (lb !== cb) return lb > cb
  return lc > cc
}

/**
 * Pemberitahuan pembaruan. Pengecekan ke GitHub dilakukan SERVER (`/api/update-check`): token repo privat
 * tidak pernah sampai ke peramban/HP, dan semua pemakai berbagi satu hasil yang disimpan 6 jam.
 * Yang dibandingkan adalah versi server vs versi rilis; versi aplikasi di perangkat dibandingkan
 * di sini juga, karena HP/desktop bisa tertinggal dari server.
 */
export default function useUpdateCheck() {
  const [updateInfo, setUpdateInfo] = useState<InfoPembaruan | null>(null)

  useEffect(() => {
    let cancelled = false
    const tampil = (info: InfoPembaruan | null) => {
      if (cancelled || !info) return
      if (localStorage.getItem(DISMISSED_KEY) !== info.version) setUpdateInfo(info)
    }

    async function check() {
      try {
        const cached = JSON.parse(localStorage.getItem(CACHE_KEY) || 'null')
        if (cached && Date.now() - cached.ts < CACHE_TTL) { tampil(cached.updateInfo); return }
      } catch { /* abaikan */ }

      try {
        const { data } = await api.get<JawabanCek>('/update-check', { silent: true })
        const info = keInfo(data)
        try { localStorage.setItem(CACHE_KEY, JSON.stringify({ ts: Date.now(), updateInfo: info })) } catch { /* abaikan */ }
        tampil(info)
      } catch { /* tanpa jaringan / belum dikonfigurasi: diam */ }
    }

    check()
    // "Cek pembaruan sekarang" di Pengaturan: tampilkan/sembunyikan banner seketika.
    const dariCekManual = (e: Event) => { if (!cancelled) setUpdateInfo((e as CustomEvent<InfoPembaruan | null>).detail) }
    window.addEventListener(EVENT_CEK, dariCekManual)
    return () => { cancelled = true; window.removeEventListener(EVENT_CEK, dariCekManual) }
  }, [])

  const dismiss = () => {
    if (updateInfo) try { localStorage.setItem(DISMISSED_KEY, updateInfo.version) } catch { /* abaikan */ }
    setUpdateInfo(null)
  }

  return { updateInfo, dismiss }
}
