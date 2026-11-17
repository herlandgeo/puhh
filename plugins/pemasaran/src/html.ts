/**
 * Bersihkan HTML dari server sebelum ditampilkan di plugin. CSP plugin sudah menolak skrip dan
 * jaringan; ini lapisan tambahan: buang skrip, frame, objek, dan atribut `on*` / `javascript:`.
 */
export function bersihkanHtml(teks: string): string {
  const doc = new DOMParser().parseFromString(teks, 'text/html')
  doc.querySelectorAll('script, iframe, object, embed, link, meta, base, form').forEach(el => el.remove())
  // bar atas pratinjau server (Cetak, Unduh, zoom): tombolnya tak berfungsi di plugin
  doc.querySelectorAll('.bar').forEach(el => el.remove())
  doc.querySelectorAll('*').forEach(el => {
    for (const a of [...el.attributes]) {
      const nilai = a.value.replace(/\s+/g, '').toLowerCase()
      if (a.name.startsWith('on') || ((a.name === 'href' || a.name === 'src') && nilai.startsWith('javascript:'))) {
        el.removeAttribute(a.name)
      }
    }
  })
  const gaya = [...doc.querySelectorAll('style')].map(s => s.outerHTML).join('')
  return gaya + doc.body.innerHTML
}
