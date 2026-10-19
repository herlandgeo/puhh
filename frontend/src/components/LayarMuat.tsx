/**
 * Layar menunggu bergaya modern: logo, cincin berputar, dan batang tipis yang
 * mengalir di tepi atas. Dipakai sebagai fallback Suspense dan saat sesi dicek.
 * Tampilan pertama sebelum React siap ada di index.html (sama persis).
 *
 *   <LayarMuat />                 layar penuh
 *   <LayarMuat ringkas />         di dalam halaman (tinggi 60vh, tanpa latar)
 */
export default function LayarMuat({ ringkas = false, teks = 'Memuat' }: { ringkas?: boolean; teks?: string }) {
  return (
    <div className={`ld-layar ${ringkas ? 'ld-ringkas' : ''}`} role="status" aria-live="polite">
      {!ringkas && <div className="ld-bar" />}
      <div className="ld-isi">
        <img className="ld-logo" src="/puhh-logo.png" alt="" />
        <div className="ld-cincin" />
        <div className="ld-teks">{teks}</div>
      </div>
    </div>
  )
}

/** Kerangka isi untuk kartu/tab yang sedang memuat data. */
export function KartuMuat({ judul = 'Memuat data' }: { judul?: string }) {
  return (
    <div className="ld-kartu" role="status" aria-live="polite">
      <div className="ld-judul"><span className="ld-cincin" style={{ ['--s' as string]: '16px', ['--t' as string]: '2px' }} />{judul}</div>
      <div className="ld-baris" /><div className="ld-baris" /><div className="ld-baris" /><div className="ld-baris" />
    </div>
  )
}
