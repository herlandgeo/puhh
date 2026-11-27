import { useEffect, useRef } from 'react'

// Tumpukan pop-up yang sedang terbuka: Escape hanya menutup yang paling atas (yang terakhir dibuka).
const tumpukan: Array<() => void> = []
let dipasang = false

function tekanEscape(e: KeyboardEvent) {
  if (e.key === 'Escape' && tumpukan.length) tumpukan[tumpukan.length - 1]()
}

/** Pasang di pop-up: tombol Escape menutupnya. `aktif` = false saat pop-up tertutup. */
export function usePopupTutup(tutup: () => void, aktif = true) {
  const ref = useRef(tutup)
  ref.current = tutup
  useEffect(() => {
    if (!aktif) return
    if (!dipasang) { document.addEventListener('keydown', tekanEscape); dipasang = true }
    const f = () => ref.current()
    tumpukan.push(f)
    return () => { const i = tumpukan.indexOf(f); if (i >= 0) tumpukan.splice(i, 1) }
  }, [aktif])
}
