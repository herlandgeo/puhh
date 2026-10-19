// Replika hitung_volume backend (bucking.py): D_rata² × 0.7854 / 10000 × panjang.
// D_rata dari pangkal/ujung = floor((pangkal+ujung)/2) bila D_rata kosong.
type Angka = number | string | null | undefined

export function diameterRata(dRata: Angka, dPangkal?: Angka, dUjung?: Angka): number {
  const d = Number(dRata)
  if (d && d > 0) return d
  const p = Number(dPangkal), u = Number(dUjung)
  if (p && u) return Math.floor((p + u) / 2)
  return 0
}
export function hitungVolume(dRata: Angka, panjang: Angka, dPangkal?: Angka, dUjung?: Angka): number {
  const d = diameterRata(dRata, dPangkal, dUjung)
  const L = Number(panjang)
  if (!d || d <= 0 || !L || L <= 0) return 0
  return Math.round(d * d * 0.7854 / 10000 * L * 100) / 100
}
