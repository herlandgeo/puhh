/** Ruang kerja bagian user di atas Dashboard: pintasan layar dan antrean yang menunggu dikerjakan. */
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import api from '../utils/api'
import { useAuth } from '../hooks/useAuth'
import { canSeeNav, NAV_ITEMS } from '../config/nav'
import { RUANG_KERJA, ruangKerja, tugasBagian } from '../config/bagian'
import { fmtInt } from '../utils/fmt'

export default function RuangKerja() {
  const { user, can, hasRole } = useAuth()
  const bagian = user?.bagian
  const dikenal = !!bagian && bagian in RUANG_KERJA
  const [hitung, setHitung] = useState<Record<string, number> | null>(null)
  useEffect(() => {
    if (dikenal) api.get<Record<string, number>>('/tugas', { silent: true }).then(r => setHitung(r.data)).catch(() => {})
  }, [dikenal])

  if (!dikenal) return null
  const boleh = (rute: string) => NAV_ITEMS.some(i => i.to === rute && canSeeNav(i, { user, can, hasRole }))
  const items = ruangKerja(bagian).filter(i => i.to !== '/dashboard' && boleh(i.to))
  const antrean = hitung && tugasBagian(bagian, hitung).filter(x => boleh(x.rute))
  return (
    <section className="card p-3" aria-label={`Ruang kerja ${bagian}`}>
      <div className="text-sm font-semibold" style={{ color: 'var(--c-text)' }}>Ruang kerja {bagian}</div>
      <div className="text-xs mb-2" style={{ color: 'var(--c-text2)' }}>{RUANG_KERJA[bagian].tugas}</div>
      <div className="flex flex-wrap gap-2">
        {items.map(({ to, label, icon: Ikon }) => (
          <Link key={to} to={to} className="btn btn-secondary btn-sm"><Ikon size={13}/> {label}</Link>
        ))}
      </div>
      {antrean && (
        <div className="mt-3">
          <div className="text-xs font-semibold mb-1" style={{ color: 'var(--c-text2)' }}>Menunggu dikerjakan</div>
          {antrean.length === 0 ? <div className="text-xs" style={{ color: 'var(--c-text3)' }}>Tidak ada antrean.</div> : (
            <ul className="space-y-1">
              {antrean.map(x => (
                <li key={x.kunci}>
                  <Link to={x.rute} className="text-sm hover:underline" style={{ color: 'var(--c-accent)' }}>
                    <b className="font-mono">{fmtInt(x.jumlah)}</b> {x.teks}
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  )
}
