// Teks galat untuk layar. Modul murni (tanpa efek samping) supaya bisa diuji.

/** Alasan dari server, atau penjelasan bila server tak menjawab (offline). `cadangan` bila tak ada alasan. */
export function pesanGalat(e: any, cadangan: string): string {
  if (!e?.config) return cadangan                       // bukan galat HTTP (galat kode biasa)
  if (e.response) return e.response.data?.error || cadangan
  return e.code === 'ECONNABORTED' ? 'Server terlalu lama menjawab. Coba lagi.' : 'Tidak bisa menghubungi server. Periksa internet Anda.'
}
