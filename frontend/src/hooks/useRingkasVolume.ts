import { useEffect, useState } from 'react'
import api from '../utils/api'

export interface RingkasVolume {
  jumlah: number
  ditemukan: number
  tidak_ditemukan: string[]
  total_volume: number
}

/**
 * Total volume dari ID yang sedang diketik/ditempel (QR & Scan), sebelum diproses atau disimpan.
 * Ditunda 450 ms supaya server tidak ditembak tiap ketukan; jawaban basi dibuang.
 * mode 'qr' = volume tiap item; 'pindah' = per batang (potongan ikut induknya).
 */
export function useRingkasVolume(ids: string[], mode: 'qr' | 'pindah') {
  const [ringkas, setRingkas] = useState<RingkasVolume | null>(null)
  const [memuat, setMemuat] = useState(false)
  const kunci = ids.join('\n')

  useEffect(() => {
    if (!kunci) { setRingkas(null); setMemuat(false); return }
    let batal = false
    setMemuat(true)
    const t = setTimeout(() => {
      api.post('/qr/ringkas-volume', { ids: kunci.split('\n'), mode }, { silent: true })
        .then(r => { if (!batal) setRingkas(r.data) })
        .catch(() => { if (!batal) setRingkas(null) })
        .finally(() => { if (!batal) setMemuat(false) })
    }, 450)
    return () => { batal = true; clearTimeout(t) }
  }, [kunci, mode])

  return { ringkas, memuat }
}
