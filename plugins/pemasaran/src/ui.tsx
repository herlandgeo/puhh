/** Komponen tampilan bersama (tanpa logika bisnis). */
import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { GalatPuhh } from './puhh'

export function Kartu({ label, nilai, sub }: { label: string; nilai: ReactNode; sub?: ReactNode }) {
  return (
    <div className="kartu">
      <div className="kartu-label">{label}</div>
      <div className="kartu-nilai">{nilai}</div>
      {sub && <div className="kartu-sub">{sub}</div>}
    </div>
  )
}

const LABEL_STATUS: Record<string, string> = {
  menunggu: 'Menunggu', ditinjau: 'Ditinjau', disetujui: 'Disetujui', ditolak: 'Ditolak',
  dibatalkan: 'Dibatalkan', gagal: 'Gagal', diproses: 'Diproses',
}

export function Lencana({ status }: { status: string }) {
  return <span className={`lencana l-${status}`}>{LABEL_STATUS[status] ?? status}</span>
}

export function Pesan({ jenis, children }: { jenis: 'galat' | 'kabar'; children: ReactNode }) {
  return <div className={`pesan pesan-${jenis}`} role={jenis === 'galat' ? 'alert' : 'status'}>{children}</div>
}

/** Pop-up di dalam plugin (overlay); klik latar atau tombol Tutup untuk menutup. */
export function Modal({ judul, onTutup, aksi, children }: { judul: string; onTutup: () => void; aksi?: ReactNode; children: ReactNode }) {
  return (
    <div className="modal-latar" onClick={onTutup}>
      <div className="modal" role="dialog" aria-modal="true" aria-label={judul} onClick={e => e.stopPropagation()}>
        <div className="modal-kepala">
          <b>{judul}</b>
          <div className="dorong" />
          {aksi}
          <button className="btn tipis" onClick={onTutup}>Tutup</button>
        </div>
        <div className="modal-isi">{children}</div>
      </div>
    </div>
  )
}

export function Kosong({ children }: { children: ReactNode }) {
  return <div className="kosong">{children}</div>
}

/** Ambil data sekali saat mulai dan saat `kunci` berubah. Galat offline dibedakan dari galat biasa. */
export function useMuat<T>(ambil: () => Promise<T>, kunci: unknown[]) {
  const [data, setData] = useState<T | null>(null)
  const [galat, setGalat] = useState<string | null>(null)
  const [memuat, setMemuat] = useState(true)
  const [versi, setVersi] = useState(0)

  useEffect(() => {
    let batal = false
    setMemuat(true)
    ambil()
      .then(d => { if (!batal) { setData(d); setGalat(null) } })
      .catch((e: unknown) => {
        if (batal) return
        const offline = e instanceof GalatPuhh && e.offline
        setGalat(offline ? 'Tidak tersambung ke server. Coba lagi saat online.' : (e instanceof Error ? e.message : 'Gagal memuat data'))
      })
      .finally(() => { if (!batal) setMemuat(false) })
    return () => { batal = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...kunci, versi])

  const muatUlang = useCallback(() => setVersi(v => v + 1), [])
  return { data, galat, memuat, muatUlang }
}
