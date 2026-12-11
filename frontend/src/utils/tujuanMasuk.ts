/** Tujuan setelah masuk. ?ke=/lhp dari halaman depan = kembali ke modul yang diklik; hanya jalur internal (bukan //host). */
export function tujuanSetelahMasuk(role: string | undefined, ke: string | null, bawaan = '/') {
  if (role === 'industri') return '/industri'
  return ke && /^\/(?![/\\])/.test(ke) ? ke : bawaan
}
