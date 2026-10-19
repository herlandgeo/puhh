import { useEffect, useState } from 'react'

export type Tema = 'light' | 'dark'

// Tema light/dark. Disimpan di localStorage, di-set ke <html data-theme>.
// Init awal sudah dilakukan inline di index.html (anti flash).
export function useTheme() {
  const [theme, setTheme] = useState<Tema>(() =>
    document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light')

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme)
    try { localStorage.setItem('sipuhh_theme', theme) } catch {}
  }, [theme])

  const toggle = () => setTheme(t => (t === 'dark' ? 'light' : 'dark'))
  return { theme, setTheme, toggle }
}
