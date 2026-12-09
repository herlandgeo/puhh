export type Arah = 'unduh' | 'unggah'

/** Teks toast proses unggah/unduh. `total` tak diketahui (server tak mengirim panjangnya) = tulis MB diterima. */
export function teksProgres(arah: Arah, sudah: number, total?: number): string {
  const kata = arah === 'unggah' ? 'Mengunggah' : 'Mengunduh'
  if (total && total > 0) {
    const persen = Math.min(100, Math.floor((sudah / total) * 100))
    // unggahan 100% belum selesai: server masih memeriksa & menyimpan
    if (arah === 'unggah' && persen >= 100) return 'Terunggah 100% — diproses server…'
    return `${kata}… ${persen}%`
  }
  return `${kata}… ${(sudah / 1048576).toLocaleString('id-ID', { maximumFractionDigits: 1 })} MB`
}
