/** Ruang kerja per bagian: layar utama tiap bagian (rute dari config/nav.ts). Hak akses tetap dari canSeeNav. */
import { NAV_ITEMS, type ItemNav } from './nav'

export const RUANG_KERJA: Record<string, { tugas: string; rute: string[] }> = {
  'Perencanaan Hutan': { tugas: 'Cruising, blok RKT, dan peta', rute: ['/lhc', '/map', '/master', '/laporan'] },
  'Pemanfaatan Hasil Hutan': { tugas: 'Pengukuran, penarikan, stapel, dan bucking', rute: ['/pengukuran', '/penarikan', '/stapel', '/lhp', '/scan'] },
  'PUHH & PHH': { tugas: 'LHP, penjualan (SKSHHK), PSDH/DR, dan laporan', rute: ['/lhp', '/penjualan', '/afkir-kb', '/pengukuran', '/laporan', '/lacak-kayu'] },
  'Pemasaran': { tugas: 'Pembeli, kontrak, stok, dan penjualan', rute: ['/customer', '/plugin', '/penjualan', '/lhp', '/industri', '/lacak-kayu'] },
  'Management': { tugas: 'Ringkasan, persetujuan, dan laporan', rute: ['/dashboard', '/persetujuan', '/laporan', '/map', '/lacak-kayu'] },
}

/** Antrean "menunggu" (hitungan dari GET /api/tugas); `rute` = layar untuk mengerjakannya. */
export const TUGAS: Record<string, { teks: string; rute: string }> = {
  petak_belum_ukur: { teks: 'petak LHC belum ada pengukuran', rute: '/lhc' },
  belum_buku_ukur: { teks: 'batang diukur, belum masuk Buku Ukur', rute: '/pengukuran' },
  belum_klaim: { teks: 'batang diukur, belum diklaim penarikan', rute: '/penarikan' },
  siap_lhp: { teks: 'batang sudah di Buku Ukur, belum LHP', rute: '/pengukuran' },
  lhp_tanpa_tarif: { teks: 'LHP belum diisi tarif PSDH/DR', rute: '/laporan' },
  lhp_belum_bayar: { teks: 'LHP belum ada NTPN PSDH', rute: '/laporan' },
  po_segera_berakhir: { teks: 'PO/Kontrak berakhir dalam 30 hari', rute: '/customer' },
  po_lewat: { teks: 'PO/Kontrak lewat masa berlaku tetapi masih Aktif', rute: '/customer' },
  persetujuan: { teks: 'pengajuan menunggu keputusan', rute: '/persetujuan' },
}

const TUGAS_BAGIAN: Record<string, string[]> = {
  'Perencanaan Hutan': ['petak_belum_ukur'],
  'Pemanfaatan Hasil Hutan': ['belum_buku_ukur', 'belum_klaim'],
  'PUHH & PHH': ['siap_lhp', 'belum_buku_ukur', 'lhp_tanpa_tarif', 'lhp_belum_bayar'],
  'Pemasaran': ['po_segera_berakhir', 'po_lewat'],
  'Management': ['persetujuan', 'po_segera_berakhir', 'siap_lhp', 'lhp_belum_bayar'],
}

/** Antrean yang berisi untuk sebuah bagian, urut menurut daftar di atas. */
export function tugasBagian(bagian: string | null | undefined, hitung: Record<string, number>) {
  return (TUGAS_BAGIAN[bagian ?? ''] ?? []).filter(k => hitung[k] > 0).map(k => ({ kunci: k, jumlah: hitung[k], ...TUGAS[k] }))
}

/** Menu ruang kerja sebuah bagian, urut seperti daftar; bagian tanpa daftar = kosong. */
export function ruangKerja(bagian?: string | null): ItemNav[] {
  return (RUANG_KERJA[bagian ?? '']?.rute ?? []).flatMap(r => NAV_ITEMS.filter(i => i.to === r))
}
