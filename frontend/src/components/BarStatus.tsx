/**
 * Bar status bawah — keterangan yang selalu terlihat tanpa menutupi isi layar:
 * layar aktif, akun & perannya, status jaringan, kesegaran data, dan versi.
 *
 * Isi tambahan dari masing-masing halaman dikirim lewat `setStatusHalaman()`
 * (mis. "4 dari 120 baris · 256,87 m³"), supaya angka yang sedang dilihat
 * operator tidak perlu dicari lagi di tengah tabel.
 */
import { createContext, useContext, useEffect, useMemo, useState,
         type CSSProperties, type DependencyList, type ReactNode } from 'react'
import { useLocation } from 'react-router-dom'
import { Wifi, WifiOff, Clock } from 'lucide-react'
import api, { pantauDataTersimpan } from '../utils/api'
import { useAuth } from '../hooks/useAuth'
import { useStatusServer } from '../utils/statusServer'
import { ALL_NAV } from '../config/nav'

const StatusCtx = createContext<{ pesan: string; setPesan: (p: string) => void }>({ pesan: '', setPesan: () => {} })

export function StatusProvider({ children }: { children: ReactNode }) {
  const [pesan, setPesan] = useState('')
  const nilai = useMemo(() => ({ pesan, setPesan }), [pesan])
  return <StatusCtx.Provider value={nilai}>{children}</StatusCtx.Provider>
}

/**
 * Pasang keterangan halaman ke bar status.
 * Contoh: `useStatusHalaman(`${fmtInt(total)} baris · ${fmtVol(vol)} m³`, [total, vol])`
 */
export function useStatusHalaman(teks: string | false | null | undefined, deps: DependencyList = []) {
  const { setPesan } = useContext(StatusCtx)
  useEffect(() => {
    if (teks === false) return   // tertanam di halaman lain: bar milik induknya
    setPesan(teks || '')
    return () => setPesan('')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)
}

/**
 * `layar` menimpa nama layar (portal tanpa rute sendiri); `kanan` = kontrol tambahan
 * di sisi kanan sebelum status jaringan (mis. penggeser zoom Portal Industri).
 */
export default function BarStatus({ layar: layarPaksa, kanan }: { layar?: string; kanan?: ReactNode } = {}) {
  const { pesan } = useContext(StatusCtx)
  const { user } = useAuth()
  const lokasi = useLocation()
  const statusServer = useStatusServer()
  const [tersimpan, setTersimpan] = useState<Date | null>(null)
  const [versi, setVersi] = useState('')
  const [jam, setJam] = useState(() => new Date())

  useEffect(() => pantauDataTersimpan(setTersimpan), [])

  useEffect(() => {
    api.get('/version', { silent: true })
      .then(r => setVersi(r.data?.version || r.data?.versi || ''))
      .catch(() => {})
  }, [])

  useEffect(() => {
    const t = setInterval(() => setJam(new Date()), 30000)
    return () => clearInterval(t)
  }, [])

  const layar = useMemo(() => {
    const cocok = ALL_NAV
      .filter(i => lokasi.pathname === i.to || lokasi.pathname.startsWith(i.to + '/'))
      .sort((a, b) => b.to.length - a.to.length)[0]
    return layarPaksa || cocok?.label || 'Beranda'
  }, [lokasi.pathname, layarPaksa])

  const gaya: CSSProperties = {
    position: 'fixed', left: 0, right: 0, bottom: 0, height: 24, zIndex: 45,
    display: 'flex', alignItems: 'center', gap: 14, padding: '0 10px',
    background: 'var(--c-surface2)', borderTop: '1px solid var(--c-border)',
    fontSize: 11.5, color: 'var(--c-text2)', whiteSpace: 'nowrap', overflow: 'hidden',
  }

  return (
    <div style={gaya}>
      <span style={{ fontWeight: 700, color: 'var(--c-text)' }}>{layar}</span>
      {pesan && <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{pesan}</span>}

      <span style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 14 }}>{kanan}</span>
      <span style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
        {statusServer === 'tersambung' && <><Wifi size={12} style={{ color: 'var(--t-hijau-tx2)' }} /> Tersambung</>}
        {statusServer === 'cek' && <><Wifi size={12} style={{ color: 'var(--c-text3)' }} /> Memeriksa…</>}
        {statusServer === 'basisdata' && <><WifiOff size={12} style={{ color: 'var(--c-danger)' }} /> Basis data bermasalah</>}
        {statusServer === 'putus' && <><WifiOff size={12} style={{ color: 'var(--c-danger)' }} /> Server tak terjangkau</>}
      </span>
      {tersimpan && (
        <span style={{ display: 'flex', alignItems: 'center', gap: 5, color: 'var(--t-oranye-tx2)' }}>
          <Clock size={12} /> data tersimpan {tersimpan.toLocaleTimeString('id-ID',
            { hour: '2-digit', minute: '2-digit' })}
        </span>
      )}
      {user && (
        <span>{user.nama || user.username} · <b style={{ color: 'var(--c-text)' }}>{user.role}</b></span>
      )}
      {versi && <span className="bs-opsional">v{versi}</span>}
      <span className="bs-opsional">{jam.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}</span>
      <span className="bs-opsional" style={{ color: 'var(--c-text3)' }}>Ctrl+K</span>
    </div>
  )
}
