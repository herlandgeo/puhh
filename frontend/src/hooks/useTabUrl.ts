import { useCallback } from 'react'
import { useSearchParams } from 'react-router-dom'

/**
 * State tab yang ikut tersimpan di URL (`?tab=…`), sehingga refresh tetap di tab yang sama.
 * Nilai di luar `daftar` (URL diketik tangan / kedaluwarsa) jatuh ke `nilaiAwal`.
 * Tab bawaan tidak ditulis ke URL supaya tautan tetap bersih.
 */
export function useTabUrl(
  nilaiAwal: string,
  daftar: readonly string[],
  kunci = 'tab',
): [string, (t: string) => void] {
  const [params, setParams] = useSearchParams()
  const dari = params.get(kunci)
  const tab = dari && daftar.includes(dari) ? dari : nilaiAwal

  const setTab = useCallback((t: string) => {
    setParams(prev => {
      const next = new URLSearchParams(prev)
      if (t === nilaiAwal) next.delete(kunci)
      else next.set(kunci, t)
      return next
    }, { replace: true })
  }, [setParams, nilaiAwal, kunci])

  return [tab, setTab]
}
