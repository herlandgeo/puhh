# Jadikan Carry Over (CO)

## Tujuan
Petak RKT yang belum selesai dikerjakan dipindah ke blok CO, supaya sisanya dikerjakan tahun berikutnya
dan Pengukuran, LHP, serta laporan mengikuti blok baru.

## Pilihan yang dipertimbangkan
1. **Petak tanpa Buku Ukur/LHP pindah (dipilih).** Dokumen dan laporan tahun asal tidak berubah.
2. Seluruh petak pindah berikut riwayatnya. Ditolak: laporan yang sudah diserahkan akan berbeda bila dicetak ulang.

## Cara kerja
- Tombol **Jadikan Carry Over** di Master Data → Blok RKT.
- Pilih blok asal → centang petak → tampil per petak: pohon pindah dan pohon tinggal → konfirmasi.
- Blok tujuan: kode asal dengan `-CO` sebelum tahun, mis. `THPB-KUKAR-RKT 2026` → `THPB-KUKAR-RKT-CO 2026`,
  Tahun RKT = tahun asal + 1 (2027), jenis hutan sama. Dibuat otomatis bila belum ada.

## Aturan data
- **Petak ditolak** bila sudah punya data di Buku Ukur atau LHP non-VOID (dicocokkan lewat blok+petak dokumen
  itu atau barcode pohonnya).
- Di petak yang tidak ditolak, **seluruh pohon LHC beserta pengukurannya** pindah
  (diubah 2026-12-19; sebelumnya hanya pohon yang belum diukur).
- Yang diubah: `t_lhc.kode_blok`/`tahun_rkt` dan `t_lhc_pengukuran.kode_blok`, dalam satu transaksi.
- Tidak diubah: LHP, penjualan, penarikan, klaim, SIPASHUT, luas petak, rencana operasional (tahun berikutnya
  dibuat baru), PO, TPn.

## Perbaikan setelah dipindah
- Pindahkan balik: pilih blok CO sebagai blok asal; tujuannya blok asalnya.
- Blok bisa dihapus hanya bila tidak dipakai tabel mana pun.

## Yang mengikuti otomatis
- Unggah Pengukuran mencocokkan Blok dengan LHC: berkas untuk pohon yang pindah harus memakai blok CO,
  blok lama ditolak. LHP dari pengukuran itu otomatis CO.
- Plugin Data Ukur perlu sinkron ulang blok.

## Akses
Sama dengan mengubah Master Blok (operator ke atas + izin master). Alur persetujuan master berlaku bila aktif.
Perubahan tercatat di audit log.

## Tidak termasuk
- Tombol batalkan (perbaikan lewat pindah balik).
- Penyalinan luas petak dan rencana operasional ke blok CO; diisi manual di Master bila diperlukan.

## Uji
Uji unit untuk pembentukan kode CO; uji di DB uji: pohon dan pengukurannya pindah lalu kembali, jumlah total LHC tidak berubah.
