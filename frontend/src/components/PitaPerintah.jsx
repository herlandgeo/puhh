/**
 * Pita perintah — perintah satu layar dikelompokkan menurut tujuannya, dengan
 * label grup di bawahnya (pola aplikasi perkakas: ArcGIS Pro, RustGIS).
 *
 * Alasannya: deretan tombol kecil sejajar memaksa operator membaca satu per
 * satu untuk menemukan perintah. Dikelompokkan dan diberi label, perintah
 * yang jarang dipakai tetap terlihat tanpa mengganggu yang sering dipakai.
 *
 * Pemakaian:
 *   <PitaPerintah grup={[
 *     { label: 'Tambah',
 *       utama: { ikon: Plus, teks: 'Input\nSKSHHK', aksi: () => setModal('tambah') },
 *       kecil: [{ ikon: Upload, teks: 'Upload Excel', aksi: () => setModal('upload') }] },
 *     { label: 'Cetak', render: <TombolPratinjau … /> },
 *   ]}/>
 *
 * Grup dengan `render` menerima elemen apa pun (mis. tombol pratinjau yang
 * punya menu sendiri). Entri bernilai null diabaikan, jadi perintah yang
 * tergantung hak akses cukup ditulis `hasRole('operator') && { … }`.
 */

export default function PitaPerintah({ grup = [] }) {
  const dipakai = grup.filter(Boolean)
  if (!dipakai.length) return null

  return (
    <div className="card" style={{ padding: '6px 4px 0', display: 'flex',
                                   alignItems: 'stretch', flexWrap: 'wrap', gap: 0 }}>
      {dipakai.map((g, i) => (
        <div key={g.label || i}
          style={{ display: 'flex', flexDirection: 'column', padding: '0 10px',
                   borderRight: i === dipakai.length - 1 ? 'none' : '1px solid var(--c-border)' }}>
          <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start', minHeight: 56 }}>
            {g.utama && <TombolBesar {...g.utama} />}
            {g.render}
            {!!g.kecil?.filter(Boolean).length && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
                {g.kecil.filter(Boolean).map(k => <TombolKecil key={k.teks} {...k} />)}
              </div>
            )}
          </div>
          <div style={{ textAlign: 'center', fontSize: 10.5, letterSpacing: '.02em',
                        color: 'var(--c-text3)', padding: '2px 0 4px' }}>
            {g.label}
          </div>
        </div>
      ))}
    </div>
  )
}

function TombolBesar({ ikon: Ikon, teks, aksi, aktif, judul, nonaktif }) {
  return (
    <button onClick={aksi} title={judul || teks.replace('\n', ' ')} disabled={nonaktif}
      style={{ width: 70, display: 'flex', flexDirection: 'column', alignItems: 'center',
               gap: 3, padding: '5px 2px', borderRadius: 6, fontSize: 11, lineHeight: 1.15,
               whiteSpace: 'pre-line', cursor: nonaktif ? 'not-allowed' : 'pointer',
               opacity: nonaktif ? .5 : 1, color: 'var(--c-text)',
               background: aktif ? 'var(--c-surface2)' : 'transparent',
               border: `1px solid ${aktif ? 'var(--c-border)' : 'transparent'}` }}>
      {Ikon && <Ikon size={20} style={{ color: 'var(--c-accent)' }} />}
      {teks}
    </button>
  )
}

function TombolKecil({ ikon: Ikon, teks, aksi, judul, nonaktif }) {
  return (
    <button onClick={aksi} title={judul || teks} disabled={nonaktif}
      style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '3px 6px',
               borderRadius: 5, fontSize: 11.5, color: 'var(--c-text)',
               background: 'transparent', cursor: nonaktif ? 'not-allowed' : 'pointer',
               opacity: nonaktif ? .5 : 1, whiteSpace: 'nowrap' }}>
      {Ikon && <Ikon size={13} style={{ color: 'var(--c-accent2, var(--c-accent))' }} />} {teks}
    </button>
  )
}
