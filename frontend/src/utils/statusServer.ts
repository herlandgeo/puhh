// Status sambungan ke server, dipakai bersama oleh bar status dan pita peringatan.
// Satu pemeriksa untuk seluruh aplikasi: periksa /api/health tiap 30 detik, dan
// segera saat peramban melaporkan online/offline.
import { useSyncExternalStore } from 'react'

export type StatusServer = 'cek' | 'tersambung' | 'basisdata' | 'putus'

let status: StatusServer = 'cek'
const pendengar = new Set<() => void>()
let timer: ReturnType<typeof setInterval> | null = null

function setStatus(s: StatusServer) {
  if (s === status) return
  status = s
  pendengar.forEach(f => f())
}

export async function periksaServer() {
  if (!navigator.onLine) { setStatus('putus'); return }
  try {
    const r = await fetch('/api/health', { cache: 'no-store' })
    const d = await r.json()
    setStatus(d?.db ? 'tersambung' : 'basisdata')
  } catch {
    setStatus('putus')
  }
}

function mulai() {
  periksaServer()
  timer = setInterval(periksaServer, 30000)
  window.addEventListener('online', periksaServer)
  window.addEventListener('offline', periksaServer)
}

function berhenti() {
  if (timer) clearInterval(timer)
  timer = null
  window.removeEventListener('online', periksaServer)
  window.removeEventListener('offline', periksaServer)
}

function langganan(f: () => void) {
  if (pendengar.size === 0) mulai()
  pendengar.add(f)
  return () => {
    pendengar.delete(f)
    if (pendengar.size === 0) berhenti()
  }
}

export function useStatusServer(): StatusServer {
  return useSyncExternalStore(langganan, () => status)
}
