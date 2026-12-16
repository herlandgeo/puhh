# backend/ — migrasi, backup, masalah yang diketahui

### Migrasi (Alembic langsung — bukan Flask-Migrate)

`backend/migrations/` pakai Alembic murni (raw SQL via `op.execute()`, tanpa SQLAlchemy ORM/model). **Tidak** terinstal Flask-Migrate, jadi `flask db <cmd>` akan error `No such command 'db'`.

```bash
# Jalankan semua migrasi pending
cd backend && alembic upgrade head

# Buat file migrasi baru (kosong, isi manual di upgrade()/downgrade())
alembic revision -m "deskripsi singkat"

# Rollback satu versi
alembic downgrade -1

# Cek versi terkini di DB
alembic current
```

| Versi | Isi |
|---|---|
| 0001 | Baseline schema lengkap |
| 0002 | Unique partial index penjualan-stok |
| 0003 | Tabel app_config |
| 0004 | Tabel stapel_meter |
| 0005 | Label kelompok_diameter |
| 0006 | Kolom gr/vol_gr di t_lhp_batang |
| 0007 | Drop FK t_ba_detail.id_kayu (sama pattern dengan t_penjualan, support bucking) |
| 0008 | Tabel m_role_permission + seed 75 fitur (matrix hak akses superadmin) |
| 0009 | Tag TPK Hutan KM88 |
| 0010 | Link t_penjualan ↔ t_stapel_meter |
| 0011 | Tambah nilai `industri` ke enum `role_user` (Portal Industri) |
| 0012 | Tabel `t_produksi_olahan` (produksi kayu olahan Portal Industri — legacy) |
| 0013 | `t_produksi` + `t_produksi_bahan` + `t_produksi_hasil` + `t_penjualan_olahan` (produksi flow header/detail + penjualan produk) |
| 0014 | `m_tarif_psdh_dr` (tarif PSDH/DR per jenis × sortimen × tahun) |
| 0015–0048 | lihat berkasnya di `backend/migrations/versions/` (mis. 0042 laporan harian, 0043 kode TPn, 0046–0047 trigger audit, 0048 indeks relasi) |
| 0049 | `t_daftar_kayu_terima` (keterangan Daftar Kayu Diterima & Diperiksa per SKSHHK) |
| 0050 | `t_penggunaan_kb_dok` (penanda tangan Laporan Harian Penggunaan Kayu Bulat per tanggal) |
| 0051 | Penanda user online (`m_user.last_seen`/`last_halaman`) |
| 0052 | Satukan Pembeli & Customer: `t_penjualan.id_customer`, `m_pembeli` jadi VIEW, FK penjualan olahan → `m_customer` |
| 0053 | `m_customer_po_blok`: rincian PO/Kontrak per blok (volume + harga Meranti/RC/KI per blok, FK `m_blok_rkt`) |
| 0054 | `m_customer_perpanjangan_blok`: volume tambahan per blok pada perpanjangan kontrak |
| 0055 | Harga Meranti/RC/KI per blok pada perpanjangan (`m_customer_perpanjangan_blok.harga_*`, CHECK ≥ 0) |
| 0056 | Izin `portal_industri` ("Buka Portal Industri") di `m_role_permission`; bawaan hanya superadmin |
| 0057 | `t_tarif_psdh_lhp`: tarif PSDH/DR per No. LHP × spesies × sortimen (sumber satu-satunya estimasi laporan PSDH/DR) |
| 0058 | `t_ba_stok_opname`: isian manual BA Stok Opname per tahun (JSONB: tanggal/tempat BA, surat tugas, SK RKT, target RKTPH, tim, pimpinan, kesimpulan) |
| 0059 | `t_psdh_stapel`: tarif + billing/NTPN PSDH/DR kayu stapel per No. LHP stapel (`t_dr_psdh` ber-FK ke barcode batang, jadi stapel butuh tabel sendiri; Rust juga membuatnya bila belum ada) |
| 0064 | Alur persetujuan + DKDS/Afkir KB + angkutan: `m_persetujuan_alur` (per modul lhc/pengukuran/lhp/stapel/penarikan/plugin/sipashut/master: aktif, peninjau INT[], penyetuju INT[]; Master → **Alur Persetujuan**, superadmin), `t_persetujuan` (tulis yang DITAHAN: metode, jalur, badan mentah — JSON maupun multipart — status menunggu/ditinjau/disetujui/ditolak/dibatalkan/gagal, `riwayat` JSONB). `t_penjualan_olahan`/`t_dkds` + `identitas_alat_angkut`, `nama_driver`; `t_dkds.jenis_dokumen` DKDS\|AFKIR (kayu olahan afkir = dokumen yang sama, ikut mengurangi stok). `t_afkir_kb(_batang)` + enum `status_batang` nilai `AFKIR` (DKDS/Afkir kayu bulat aplikasi utama). SQL sumber = `backend-rs/src/skema_tambahan.rs` (Rust menjalankannya saat mulai) |
| 0063 | Penjualan produk olahan Portal Industri: `t_penjualan_olahan.no_dko` (No. DKO), `t_penjualan_olahan_item.no_po_ko` → TEXT, tabel `t_penjualan_olahan_po` (alokasi volume set ukuran per No. Po.KO). Tiap set ukuran WAJIB memilih ≥ 1 Po.KO dari produksi (`GET /api/industri/po-ko?jenis_produksi=&kode_tpk=` → produksi/terjual/sisa per Po.KO × kelompok); stok Po.KO dicatat PER KELOMPOK JENIS: Po.KO yang tidak memproduksi kelompok set ukuran ditolak, kelompok wajib bila Po.KO punya kelompok, volume dialokasikan berurutan ke Po.KO terpilih, sisa kelompok kurang = 400. Form menampilkan ringkasan Po.KO terpilih × kelompok (Produksi · Terjual · Input ini · Sisa setelah input; `RingkasanPoKo`, uji `src/utils/__tests__/poko.test.ts`). Diperiksa di dalam transaksi + `pg_advisory_xact_lock` (`backend-rs/src/industri_poko.rs`, UI `pages/industri/PilihPoKo.tsx` dengan aturan alokasi yang sama). Terjual = alokasi + penjualan lama yang hanya punya teks `no_po_ko`. DKDS tidak per Po.KO; pemeriksaan stok total (produksi − jual − DKDS) tetap berlaku lebih dulu. Rust juga menjalankan skemanya (`SQL_SKEMA`) |
| 0062 | `m_dokumen_iso`: master Dokumen ISO (No. Register, nama dokumen, revisi, tanggal terbit, tanggal revisi) per laporan, tab Master → Dokumen ISO. **SEMUA kode formulir ITCI.FRM.\* dibaca dari sini** (`backend-rs/src/dokumen_iso.rs`, daftar & tempat cetak di `BAWAAN`): kop baris 1 Rekap Daftar LHP (O:R), Penjualan DKB (L:O), Laporan Rekap Penjualan (M:S); blok kop templat LMKB X2:X4 (+ halaman stapel X45:X47, kunci `lmkb_hutan`/`lmkb_antara`/`lmkb_stapel`) & Rekap Mutasi L3:L6 ditimpa `isi_kop_templat`; header BAP .docx diganti `ganti_teks_docx` (teks bawaan templat → master); BA Stok Opname, formulir industri 01.09/01.07, daftar templat (`form_no`), dan nama berkas unduhan/lampiran email. No. Register kosong = tidak dicetak; tanggal/revisi kosong = nilai templat dibiarkan. Rust membuat tabel + baris bawaan bila belum ada. Kop berbagi baris judul + register (`industri_xlsx::kop_judul_register`): rentang judul dipilih simetris dari lebar kolom (`dokumen_iso::rentang_tengah`, min 34 satuan) supaya nama perusahaan tetap di tengah halaman. Superadmin bisa menambah (`POST`, kunci `dok_<waktu>`) & menghapus (`DELETE`) dokumen; baris `BAWAAN` (dipakai laporan) tidak bisa dihapus, hanya diubah/dikosongkan. **Jangan tulis kode ITCI.FRM baru di kode** — tambah baris `BAWAAN` + panggil `dokumen_iso::ambil/no_register` |
| 0061 | Nama kontraktor baku: trigger `sipuhh_rapikan_kontraktor` di `t_lhc_pengukuran`/`t_klaim_penarikan`/`t_lhp_batang` (cocokkan ke `m_kontraktor` tanpa peduli huruf/spasi/tanda baca; kosong di Pengukuran/Klaim = `PT ITCI KARTIKA UTAMA`, master `KTR-ITCI`), ganti nama master ikut memperbarui data, data lama dirapikan. SQL sumber = `backend-rs/src/kontraktor_baku.rs` (Rust memasangnya saat mulai bila trigger belum ada) |
| 0060 | Plugin aplikasi: `m_plugin_app` (paket .puhhplugin), `m_plugin_akses` (izin per user), `t_plugin_pengajuan(_baris)` (pengajuan dari plugin; Rust juga membuatnya bila belum ada) |
| 0065 | Role Viewer/Monitor = baca semua data + riwayat (audit log, daftar user), tanpa tulis |
| 0066 | `t_ba_skshhk`: isian BA SKSHHK per No. SKSHHK (SK Direksi, TPK, tanggal, GANISPH/Petugas) |
| 0067 | Hak monitor bisa dicentang superadmin per fitur (matriks hak akses) |
| 0068 | Izin `portal_industri_tulis` (Input/Ubah/Hapus Portal Industri; bawaan admin & superadmin) |
| 0069 | `m_user.akses_terbatas`: user hanya membuka modul yang dicentang superadmin |
| 0071 | `t_mutasi_kontrak`: mutasi sisa volume kontrak Meranti/RC ke PO lain pembeli yang sama (`backend-rs/src/mutasi_kontrak.rs`, Rust juga membuatnya saat mulai). Kuota efektif PO = awal + perpanjangan + masuk − keluar (`customer::mutasi_bersih`, dipakai `rekap_po`, `po-alerts`, nominal/rencana); hanya sisa belum terjual yang boleh dipindah, jadi nominal penjualan lama tak berubah, volume pindahan berharga kontrak tujuan. Batal = ditandai (`dibatalkan_pada` + alasan), tidak dihapus. `GET/POST /api/customer/{id}/mutasi`, `POST …/mutasi/{mid}/batal` |
| 0072 | Izin `sipashut_massal` ("Ubah & Hapus Massal SIPASHUT"; bawaan hanya superadmin): `POST /api/laporan/sipashut/lapor/massal` & `…/luas-petak/realisasi/massal` {aksi: hapus\|ubah, ids, tanggal…}; tanpa izin ditolak 403 sebelum masuk alur persetujuan. Realisasi luas wajib petak dari Master → Luas Petak (`PUT …/realisasi/{id}` untuk ubah). Rust juga mengisinya (`skema_tambahan.rs`) |
| 0073 | Mutasi sisa kontrak per TAHAP: `t_mutasi_kontrak.id_pp_asal`/`id_pp_tujuan` (FK perpanjangan, NULL = kontrak awal; ON DELETE SET NULL), CHECK diganti `t_mutasi_kontrak_tahap_beda` (PO sama boleh bila tahap beda). `POST /api/customer/{id}/mutasi` menerima `id_pp_asal` + `tujuan_jenis` ada\|perpanjangan_baru\|kontrak_baru (+ `baru` {nomor, tgl_mulai, tgl_berakhir, harga_meranti_rp, harga_rc_rp, keterangan}); addendum = perpanjangan, yang baru dibuat dalam transaksi yang sama. `GET …/mutasi/tahap` = kuota ± mutasi, terjual (alokasi berurutan `bagi_tahap`), sisa per tahap. Kuota & harga nominal ikut tahap (`customer::mutasi_tahap` di `lap_nominal`), perpanjangan membawa `mutasi_meranti/rc`. Rust juga memasangnya (`SQL_SKEMA`) |
| 0074 | Isi `t_penjualan.id_customer` (+ `kode_pembeli` bila kosong) pada penjualan lama dari nama pembeli yang cocok TEPAT SATU customer (aturan `resolve_customer`). Terjual per PO di Pembeli (`rekap_po`) mencocokkan `id_customer` lebih dulu, jadi ganti nama customer tak lagi menghapus realisasi. Data saja, tanpa downgrade; Rust juga menjalankannya saat mulai (`skema_tambahan::SQL`, idempoten) |
| 0075 | Mutasi sisa kontrak LINTAS KELOMPOK: `t_mutasi_kontrak.kelompok_tujuan` (NULL = sama dengan `kelompok`). `kelompok` dikurangi di tahap asal, `kelompok_tujuan` ditambah di tahap tujuan, 1 m³ = 1 m³ (mis. sisa RC → Meranti); CHECK `t_mutasi_kontrak_beda` membolehkan tahap sama bila kelompok beda. `customer::mutasi_bersih`/`mutasi_tahap` menghitung masuk per `kelompok_tujuan`, keluar per `kelompok`. Server lama di atas skema ini salah menghitung mutasi lintas kelompok → rilis HF & desktop serempak. Rust juga memasangnya (`SQL_SKEMA`) |
| 0070 | Rapikan indeks: buang indeks ganda (`idx_t_lhc_barcode`, `idx_lhc_pengukuran_barcode`, `ix_remember_selector`, `idx_tarif_psdh_dr_lookup`, constraint `t_penjualan_id_kayu_is_bucking_key`), CHECK `t_bucking.status` ∈ AKTIF/TERJUAL/AFKIR, indeks FK `t_penjualan_olahan_po.penjualan_id` & `m_plugin_akses.user_id` |

> **Catatan:** Jika DB dibuat dari `init_db.sql` (bukan Alembic), jalankan `scripts/migrate_drop_penjualan_fk.sql` terlebih dahulu sebelum `alembic upgrade head`.

---

## Backup Database Terjadwal

DB = Supabase remote (pooler). Backup via `pg_dump` yang terpasang di Windows (PostgreSQL 18; `DATABASE_URL` dari `backend/.env`), output `.sql.gz` di-rotasi.

- Script: `backend/scripts/backup_db.py` — `pg_dump --no-owner --no-privileges` → gzip → simpan `BACKUP_DIR/sipuhh_YYYYMMDD_HHMMSS.sql.gz`, rotasi simpan `BACKUP_KEEP` terbaru (default 14). Exit 0/1/2.
- Persist ke host: compose mount `./backups:/backup` + env `BACKUP_DIR`/`BACKUP_KEEP`. File muncul di `./backups/` (gitignored).
- Manual: `powershell -ExecutionPolicy Bypass -File scripts/backup_db.ps1`
- Terjadwal (Windows host): `scripts/backup_db.ps1` (menjalankan `backup_db.py` tanpa container + log ke `backups/backup.log`). Registrasi sekali via Task Scheduler — perintah `schtasks /Create` ada di header `.ps1` (default harian 02:00).
- **Restore**: `gunzip -c backups/sipuhh/sipuhh_*.sql.gz | psql "<DATABASE_URL>"` (pakai psql ≥15; dump pg_dump 17 berisi `\restrict`/`\unrestrict`). Atau via `podman compose exec`.
- **Catatan:** `pg_dump --data-only` TIDAK dipakai (dump penuh schema+data agar self-contained). Setelah recreate container (`podman compose up -d backend`) mount/env baru aktif.

---

### ⚠️ Diketahui Bermasalah / Perlu Perhatian

| Issue | Detail | Lokasi |
|---|---|---|
| **`except: pass` sisa** | 6 blok tersisa di `backend-rs/src/pengukuran.rs` dan `backend-rs/src/lhc.rs` — semua pola "try-next" (date format/encoding loop), intentional, bukan bug. Cek services jika perlu. | `backend-rs/src/pengukuran.rs`, `backend-rs/src/lhc.rs` |
| **Template fallback tidak jelas** | Jika file `.docx` corrupt atau hilang, fallback ke kode generasi tanpa warning | `backend-rs/src/docxtpl.rs:40` |
| **QR fallback chain kompleks** | Lookup QR: LHP → Bucking → Stapel meter — 3 fallback tanpa log mana yang match | `backend-rs/src/qr.rs:37-60` |
| **Connection pool min=1** | Pool Rust min 0, max 3, idle 15 dtk demi batas 15 client Supabase — burst request awal bisa membuat koneksi baru yang lambat | `backend-rs/src/main.rs` |
| **JWT cookie secure=false di dev** | `.env` default `JWT_COOKIE_SECURE=false` — pastikan di-set `true` di production web | `.env` |
| **icon.icns tidak diperbarui** | File `.icns` (macOS) masih default Tauri — Pillow tidak support generate `.icns` di Windows | `src-tauri/icons/icon.icns` |
| **Sequence id PK desync setelah restore** | Insert via UI gagal `duplicate key value violates unique constraint "<table>_pkey"`. Sequence tertinggal data hasil restore/import manual. Fix per tabel: `SELECT setval('<tabel>_id_seq', COALESCE((SELECT MAX(id) FROM <tabel>),0)+1, false);` (utamanya `t_lhc_id_seq`, `t_lhp_batang_id_seq`, `t_lhc_pengukuran_id_seq`, `t_penjualan_id_seq`, `t_bucking_id_seq`). | semua `t_*_id_seq` |
