/**
 * Pencarian perintah (Ctrl+K) — satu kotak untuk menuju layar mana pun.
 *
 * Daftar perintahnya diambil dari config/nav.js, jadi menu yang ditambah di
 * sana otomatis bisa dicari di sini dan hak aksesnya ikut dihormati
 * (canSeeNav). Jangan menulis daftar layar kedua di berkas ini.
 */
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { Search, CornerDownLeft, LogOut, type LucideIcon } from 'lucide-react'
import { ALL_NAV, canSeeNav } from '../config/nav'
import { useAuth } from '../hooks/useAuth'

/** Cocokkan kata kunci secara longgar: "pjl" cocok dengan "Penjualan". */
export interface Perintah {
  kunci: string
  label: string
  jalur: string
  ikon?: LucideIcon
  jalan: () => void
}

function cocok(teks: string, cari: string): boolean {
  const t = teks.toLowerCase()
  const c = cari.trim().toLowerCase()
  if (!c) return true
  if (t.includes(c)) return true
  let i = 0
  for (const huruf of c) {
    i = t.indexOf(huruf, i)
    if (i === -1) return false
    i += 1
  }
  return true
}

/**
 * `daftar` opsional: kalau diisi, perintahnya diambil dari situ (dipakai
 * Portal Industri yang punya tab sendiri, bukan menu aplikasi internal).
 */
export default function CariPerintah({ daftar = null }: { daftar?: Perintah[] | null }) {
  const [buka, setBuka] = useState(false)
  const [q, setQ] = useState('')
  const [pilih, setPilih] = useState(0)
  const daftarRef = useRef<HTMLDivElement>(null)
  const navigate = useNavigate()
  const { user, can, hasRole, logout } = useAuth()

  useEffect(() => {
    const tekan = (e: globalThis.KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setBuka(v => !v)
        setQ(''); setPilih(0)
      }
    }
    // tombol "Cari perintah" di bar judul memakai jalur yang sama
    const dariTombol = () => { setBuka(true); setQ(''); setPilih(0) }
    window.addEventListener('keydown', tekan)
    window.addEventListener('puhh:cari-perintah', dariTombol)
    return () => {
      window.removeEventListener('keydown', tekan)
      window.removeEventListener('puhh:cari-perintah', dariTombol)
    }
  }, [])

  const perintah = useMemo<Perintah[]>(() => {
    if (daftar) return daftar
    const layar = ALL_NAV
      .filter(it => canSeeNav(it, { user, can, hasRole }))
      .map(it => ({
        kunci: 'nav:' + it.to,
        label: it.label,
        jalur: it.group || 'Umum',
        ikon: it.icon,
        jalan: () => navigate(it.to),
      }))
    // Pergantian tema sengaja tidak di sini: ikon tema di bilah atas memegang
    // state-nya sendiri, jadi mengubahnya dari sini membuat ikonnya tertinggal.
    const lain: Perintah[] = [
      { kunci: 'keluar', label: 'Keluar', jalur: 'Akun', ikon: LogOut, jalan: logout },
    ]
    return [...layar, ...lain]
  }, [daftar, user, can, hasRole, navigate, logout])

  const hasil = useMemo(
    () => perintah.filter(p => cocok(p.label + ' ' + p.jalur, q)).slice(0, 12),
    [perintah, q])

  useEffect(() => { setPilih(0) }, [q])

  // gulirkan baris terpilih ke dalam pandangan saat ditelusuri dengan panah
  useEffect(() => {
    const el = daftarRef.current?.children?.[pilih] as HTMLElement | undefined
    if (el?.scrollIntoView) el.scrollIntoView({ block: 'nearest' })
  }, [pilih])

  if (!buka) return null

  const jalankan = (p: Perintah | undefined) => { setBuka(false); setQ(''); p?.jalan?.() }

  const tombol = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') { setBuka(false); return }
    if (e.key === 'ArrowDown') { e.preventDefault(); setPilih(i => Math.min(i + 1, hasil.length - 1)) }
    if (e.key === 'ArrowUp')   { e.preventDefault(); setPilih(i => Math.max(i - 1, 0)) }
    if (e.key === 'Enter')     { e.preventDefault(); jalankan(hasil[pilih]) }
  }

  return (
    <div onMouseDown={() => setBuka(false)}
      style={{ position: 'fixed', inset: 0, zIndex: 10000, background: 'rgba(15,23,42,.35)',
               display: 'flex', alignItems: 'flex-start', justifyContent: 'center', paddingTop: '12vh' }}>
      <div onMouseDown={e => e.stopPropagation()}
        style={{ width: 'min(560px, 92vw)', background: 'var(--c-surface)',
                 border: '1px solid var(--c-border)', borderRadius: 10,
                 boxShadow: '0 16px 40px rgba(15,23,42,.22)', overflow: 'hidden' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '10px 12px',
                      borderBottom: '1px solid var(--c-border)' }}>
          <Search size={16} style={{ color: 'var(--c-text3)' }} />
          <input autoFocus value={q} onChange={e => setQ(e.target.value)} onKeyDown={tombol}
            placeholder="Cari layar atau perintah…"
            style={{ flex: 1, border: 'none', outline: 'none', background: 'transparent',
                     fontSize: 14, color: 'var(--c-text)' }} />
          <kbd style={{ border: '1px solid var(--c-border)', borderRadius: 4, padding: '1px 5px',
                        fontSize: 11, color: 'var(--c-text3)' }}>Esc</kbd>
        </div>

        <div ref={daftarRef} style={{ maxHeight: '48vh', overflow: 'auto' }}>
          {hasil.length === 0 ? (
            <div style={{ padding: '18px 12px', fontSize: 13, color: 'var(--c-text2)' }}>
              Tidak ada yang cocok.
            </div>
          ) : hasil.map((p, i) => {
            const Ikon = p.ikon
            return (
              <button key={p.kunci} onMouseEnter={() => setPilih(i)} onClick={() => jalankan(p)}
                style={{ display: 'flex', alignItems: 'center', gap: 10, width: '100%',
                         padding: '8px 12px', textAlign: 'left', fontSize: 13.5,
                         background: i === pilih ? 'var(--c-surface2)' : 'transparent',
                         color: 'var(--c-text)' }}>
                {Ikon && <Ikon size={15} style={{ color: 'var(--c-accent)' }} />}
                <span style={{ fontWeight: 600 }}>{p.label}</span>
                <span style={{ marginLeft: 'auto', fontSize: 11.5, color: 'var(--c-text3)' }}>{p.jalur}</span>
                {i === pilih && <CornerDownLeft size={13} style={{ color: 'var(--c-text3)' }} />}
              </button>
            )
          })}
        </div>

        <div style={{ display: 'flex', gap: 14, padding: '6px 12px', fontSize: 11,
                      color: 'var(--c-text3)', borderTop: '1px solid var(--c-border)' }}>
          <span>↑↓ pilih</span><span>Enter buka</span><span>Ctrl+K tutup</span>
        </div>
      </div>
    </div>
  )
}
