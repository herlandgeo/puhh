/**
 * Fokus keyboard untuk dialog modal (Modal, ConfirmModal): saat terbuka fokus pindah ke dalam
 * (elemen `[data-fokus-awal]`, isian pertama, atau kontrol pertama), Tab/Shift+Tab berputar di dalam dialog,
 * dan saat ditutup fokus kembali ke elemen yang membukanya.
 */
import { useEffect, type RefObject } from 'react'

const BISA_FOKUS = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

/** dialog terbuka, teratas di akhir: hanya dialog teratas yang menjebak Tab (Konfirmasi di atas Modal) */
const tumpukan: HTMLElement[] = []

export function useJebakFokus(ref: RefObject<HTMLElement | null>, aktif: boolean) {
  useEffect(() => {
    const kotak = ref.current
    if (!aktif || !kotak) return
    const pemicu = document.activeElement as HTMLElement | null
    tumpukan.push(kotak)
    const daftar = () => [...kotak.querySelectorAll<HTMLElement>(BISA_FOKUS)].filter(e => e.offsetParent !== null)
    // isian yang sudah memakai autoFocus dibiarkan
    if (!kotak.contains(document.activeElement)) {
      const isian = daftar().find(e => e.matches('input, select, textarea'))
      const awal = kotak.querySelector<HTMLElement>('[data-fokus-awal]') ?? isian ?? daftar()[0] ?? kotak
      awal.focus()
    }
    const tab = (e: KeyboardEvent) => {
      if (e.key !== 'Tab' || tumpukan[tumpukan.length - 1] !== kotak) return
      const d = daftar()
      if (!d.length) { e.preventDefault(); return }
      const pertama = d[0], akhir = d[d.length - 1]
      if (e.shiftKey && (document.activeElement === pertama || !kotak.contains(document.activeElement))) { e.preventDefault(); akhir.focus() }
      else if (!e.shiftKey && (document.activeElement === akhir || !kotak.contains(document.activeElement))) { e.preventDefault(); pertama.focus() }
    }
    document.addEventListener('keydown', tab)
    return () => {
      document.removeEventListener('keydown', tab)
      tumpukan.splice(tumpukan.indexOf(kotak), 1)
      if (pemicu?.isConnected) pemicu.focus()
    }
  }, [ref, aktif])
}
