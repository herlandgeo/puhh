-- ================================================================
-- PANDUAN QUERY SIPUHH v2 — PT. ITCI Kartika Utama
-- Database: PostgreSQL 16  |  Skema: public
-- Cara pakai: Buka di pgAdmin / DBeaver / psql, jalankan per blok
-- Untuk menjalankan satu blok: blok teks lalu tekan F5 / Execute
-- ================================================================


-- ================================================================
-- BAGIAN 0 — DIAGRAM RELASI SINGKAT
-- ================================================================
/*
  MASTER DATA (m_)                   TRANSAKSI (t_)
  ─────────────────                  ──────────────────────────────
  m_user           ──────────────→  t_lhp_batang (log kayu LHP)
  m_jenis_kayu                         │   └──→ t_bucking (potongan)
  m_blok_rkt ─→ m_petak               │   └──→ t_penjualan (SKSHHK)
  m_tpk                                │             └──→ t_ba_detail
  m_kontraktor                         │                   └──→ t_berita_acara
  m_customer ─→ m_customer_po         └──→ t_lhc (cruising)
             └→ m_customer_lokasi     └──→ t_lhc_pengukuran
  m_pembeli                          t_dr_psdh
  m_email_config                     t_lmkb / t_lmkb_detail
  m_wa_config                        t_scan_log
  m_email_config                     t_qr_batch
                                     audit_log
*/


-- ================================================================
-- BAGIAN 1 — INFORMASI DATABASE & SKEMA
-- ================================================================

-- 1.1 Daftar semua tabel beserta jumlah baris
SELECT
    t.table_name                                       AS tabel,
    obj_description(c.oid, 'pg_class')                AS keterangan,
    pg_size_pretty(pg_total_relation_size(c.oid))     AS ukuran
FROM information_schema.tables t
JOIN pg_class c ON c.relname = t.table_name
WHERE t.table_schema = 'public'
  AND t.table_type   = 'BASE TABLE'
ORDER BY t.table_name;

-- 1.2 Jumlah baris per tabel (ringkas)
SELECT 'audit_log'        AS tabel, COUNT(*) AS baris FROM audit_log        UNION ALL
SELECT 'm_blok_rkt',                COUNT(*)           FROM m_blok_rkt       UNION ALL
SELECT 'm_customer',                COUNT(*)           FROM m_customer       UNION ALL
SELECT 'm_customer_lokasi',         COUNT(*)           FROM m_customer_lokasi UNION ALL
SELECT 'm_customer_po',             COUNT(*)           FROM m_customer_po    UNION ALL
SELECT 'm_jenis_kayu',              COUNT(*)           FROM m_jenis_kayu     UNION ALL
SELECT 'm_kontraktor',              COUNT(*)           FROM m_kontraktor     UNION ALL
SELECT 'm_pembeli',                 COUNT(*)           FROM m_pembeli        UNION ALL
SELECT 'm_tpk',                     COUNT(*)           FROM m_tpk            UNION ALL
SELECT 'm_user',                    COUNT(*)           FROM m_user           UNION ALL
SELECT 't_ba_detail',               COUNT(*)           FROM t_ba_detail      UNION ALL
SELECT 't_berita_acara',            COUNT(*)           FROM t_berita_acara   UNION ALL
SELECT 't_bucking',                 COUNT(*)           FROM t_bucking        UNION ALL
SELECT 't_dr_psdh',                 COUNT(*)           FROM t_dr_psdh        UNION ALL
SELECT 't_lhc',                     COUNT(*)           FROM t_lhc            UNION ALL
SELECT 't_lhc_pengukuran',          COUNT(*)           FROM t_lhc_pengukuran UNION ALL
SELECT 't_lhp_batang',              COUNT(*)           FROM t_lhp_batang     UNION ALL
SELECT 't_lmkb',                    COUNT(*)           FROM t_lmkb           UNION ALL
SELECT 't_lmkb_detail',             COUNT(*)           FROM t_lmkb_detail    UNION ALL
SELECT 't_penjualan',               COUNT(*)           FROM t_penjualan      UNION ALL
SELECT 't_qr_batch',                COUNT(*)           FROM t_qr_batch       UNION ALL
SELECT 't_scan_log',                COUNT(*)           FROM t_scan_log
ORDER BY baris DESC;

-- 1.3 Kolom lengkap satu tabel (ganti nama tabel sesuai kebutuhan)
SELECT column_name, data_type, is_nullable, column_default
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name   = 't_lhp_batang'   -- ← ganti nama tabel
ORDER BY ordinal_position;


-- ================================================================
-- BAGIAN 2 — MASTER DATA (m_)
-- ================================================================

------------------------------------------------------------
-- 2.1 m_user — Pengguna Sistem
-- Kolom penting: id, username, nama, role, status, last_login
-- Role: superadmin > admin > operator > viewer
------------------------------------------------------------

-- Lihat semua user aktif
SELECT id, username, nama, jabatan, role, status,
       TO_CHAR(last_login, 'DD/MM/YYYY HH24:MI') AS terakhir_login
FROM m_user
WHERE status = 'Aktif'
ORDER BY role, nama;

-- Ganti password user (hash disimpan bcrypt, ganti lewat aplikasi)
-- Untuk reset darurat via SQL (password = 'Admin@12345'):
-- UPDATE m_user
-- SET password_hash = '$2b$12$xxx...'   -- hash bcrypt dari password baru
-- WHERE username = 'admin_op';

-- Nonaktifkan user
UPDATE m_user SET status = 'Nonaktif', updated_at = NOW()
WHERE username = 'nama_user';   -- ← ganti username

-- Lihat riwayat login (dari audit_log)
SELECT u.username, u.nama, al.created_at, al.ip_address
FROM audit_log al
JOIN m_user u ON u.id = al.user_id
WHERE al.aksi = 'LOGIN'
ORDER BY al.created_at DESC
LIMIT 50;

------------------------------------------------------------
-- 2.2 m_jenis_kayu — Jenis & Kelompok Kayu
-- Kolom: kode_jenis, nama_jenis, kelompok, tarif_psdh, tarif_dr
-- Kelompok: Meranti / Rimba Campuran / Kayu Indah
------------------------------------------------------------

SELECT kode_jenis, nama_jenis, kelompok, tarif_psdh, tarif_dr, status
FROM m_jenis_kayu
ORDER BY kelompok, nama_jenis;

-- Tambah jenis kayu baru
INSERT INTO m_jenis_kayu (kode_jenis, nama_jenis, kelompok, tarif_psdh, tarif_dr)
VALUES ('MR001', 'Meranti Merah', 'Meranti', 27000, 22);

-- Update tarif PSDH/DR
UPDATE m_jenis_kayu
SET tarif_psdh = 30000, tarif_dr = 24
WHERE kode_jenis = 'MR001';

------------------------------------------------------------
-- 2.3 m_blok_rkt — Blok RKT & m_petak — Petak
------------------------------------------------------------

-- Daftar blok aktif beserta jumlah petak
SELECT b.kode_blok, b.nama_blok, b.tahun_rkt, b.luas_ha,
       b.jenis_hutan, COUNT(p.id_petak) AS jml_petak
FROM m_blok_rkt b
LEFT JOIN m_petak p ON p.kode_blok = b.kode_blok
WHERE b.status = 'Aktif'
GROUP BY b.kode_blok, b.nama_blok, b.tahun_rkt, b.luas_ha, b.jenis_hutan
ORDER BY b.tahun_rkt DESC, b.kode_blok;

-- Tambah blok baru
INSERT INTO m_blok_rkt (kode_blok, nama_blok, tahun_rkt, luas_ha, jenis_hutan)
VALUES ('BLK-2026-A', 'Blok A RKT 2026', '2026', 450.50, 'HPH');

------------------------------------------------------------
-- 2.4 m_tpk — Tempat Penimbunan Kayu
------------------------------------------------------------

SELECT kode_tpk, nama_tpk, jenis_tpk, lokasi, kapasitas_m3, status
FROM m_tpk ORDER BY kode_tpk;

------------------------------------------------------------
-- 2.5 m_customer — Customer / Pembeli
-- Tabel utama untuk pembeli kayu (lebih lengkap dari m_pembeli)
------------------------------------------------------------

-- Daftar customer aktif dengan ringkasan kontrak
SELECT
    c.kode_customer,
    c.nama_customer,
    c.kota,
    c.no_iui,
    c.no_kontrak,
    c.status,
    COUNT(DISTINCT p.id) AS jml_po_aktif,
    ROUND(COALESCE(SUM(p.volume_meranti_m3),0),2) AS kontrak_meranti_m3,
    ROUND(COALESCE(SUM(p.volume_rc_m3),0),2)      AS kontrak_rc_m3
FROM m_customer c
LEFT JOIN m_customer_po p ON p.id_customer = c.id AND p.status = 'Aktif'
GROUP BY c.id
ORDER BY c.nama_customer;

-- Detail satu customer beserta semua PO dan lokasi
SELECT c.*,
       json_agg(DISTINCT po) AS po_list,
       json_agg(DISTINCT lok) AS lokasi_list
FROM m_customer c
LEFT JOIN m_customer_po po ON po.id_customer = c.id
LEFT JOIN m_customer_lokasi lok ON lok.id_customer = c.id
WHERE c.nama_customer ILIKE '%nama_customer%'   -- ← ganti kata kunci
GROUP BY c.id;

------------------------------------------------------------
-- 2.6 m_customer_po — PO / Kontrak per Customer
------------------------------------------------------------

-- Realisasi volume per PO dibanding kontrak
SELECT
    c.nama_customer,
    p.no_po_kontrak,
    p.volume_meranti_m3  AS kontrak_meranti,
    p.volume_rc_m3       AS kontrak_rc,
    p.tgl_mulai, p.tgl_berakhir, p.status AS status_po,
    ROUND(COALESCE(SUM(pj.volume_jual) FILTER (
        WHERE COALESCE(lb.kelompok_jenis, l.kelompok_jenis) ILIKE '%meranti%'
    ), 0), 4) AS realisasi_meranti,
    ROUND(COALESCE(SUM(pj.volume_jual) FILTER (
        WHERE COALESCE(lb.kelompok_jenis, l.kelompok_jenis) NOT ILIKE '%meranti%'
          AND COALESCE(lb.kelompok_jenis, l.kelompok_jenis) NOT ILIKE '%indah%'
    ), 0), 4) AS realisasi_rc
FROM m_customer_po p
JOIN m_customer c ON c.id = p.id_customer
LEFT JOIN t_penjualan pj ON LOWER(TRIM(pj.pembeli)) = LOWER(TRIM(c.nama_customer))
                        AND LOWER(TRIM(pj.po_perjanjian)) = LOWER(TRIM(p.no_po_kontrak))
LEFT JOIN t_lhp_batang l  ON l.id_kayu = pj.id_kayu AND pj.is_bucking = FALSE
LEFT JOIN t_bucking bk    ON bk.id_potongan = pj.id_kayu AND pj.is_bucking = TRUE
LEFT JOIN t_lhp_batang lb ON lb.id_kayu = bk.id_batang_induk
GROUP BY c.nama_customer, p.id
ORDER BY c.nama_customer, p.tgl_mulai;

------------------------------------------------------------
-- 2.7 m_customer_lokasi — Opsi Lokasi Lampiran BAP
-- Jenis: 'alamat' / 'lokasi_bongkar' / 'tujuan'
------------------------------------------------------------

-- Semua opsi lokasi per customer
SELECT c.nama_customer, l.jenis, l.label, l.nilai, l.aktif
FROM m_customer_lokasi l
JOIN m_customer c ON c.id = l.id_customer
ORDER BY c.nama_customer, l.jenis, l.urutan;

-- Tambah opsi lokasi manual
INSERT INTO m_customer_lokasi (id_customer, jenis, label, nilai, urutan)
VALUES (
    (SELECT id FROM m_customer WHERE nama_customer ILIKE '%nama%' LIMIT 1),
    'alamat',                         -- atau 'lokasi_bongkar' / 'tujuan'
    'Kantor Pusat Jakarta',           -- nama opsi yang tampil di dropdown
    'Jl. Sudirman No. 123, Jakarta'   -- teks yang masuk ke dokumen
);


-- ================================================================
-- BAGIAN 3 — LHP (LAPORAN HASIL PRODUKSI) — t_lhp_batang
-- ================================================================
/*
  Tabel inti: satu baris = satu batang kayu yang diproduksi.
  Kolom kunci:
    id_kayu       — ID unik batang (PK alfanumerik)
    id_barcode    — barcode/QR pada batang fisik
    kode_blok     — blok RKT asal tebangan
    jenis         — nama jenis kayu
    kelompok_jenis — Meranti / Rimba Campuran / Kayu Indah
    diameter_pangkal_cm, diameter_ujung_cm, diameter_rata_cm
    panjang_m, volume_m3
    kode_tpk      — TPK tempat kayu berada
    status_lhp    — LHP / SOLD / BUCKED
*/

-- 3.1 Ringkasan stok kayu di TPK (belum terjual)
SELECT
    l.kode_tpk,
    l.kelompok_jenis,
    COUNT(*)                              AS batang,
    ROUND(SUM(l.volume_m3), 4)           AS volume_m3,
    ROUND(AVG(l.diameter_rata_cm), 1)    AS rata_diameter_cm,
    ROUND(AVG(l.panjang_m), 2)           AS rata_panjang_m
FROM t_lhp_batang l
WHERE l.status_lhp NOT IN ('SOLD')
  AND NOT EXISTS (SELECT 1 FROM t_penjualan p WHERE p.id_kayu = l.id_kayu)
GROUP BY l.kode_tpk, l.kelompok_jenis
ORDER BY l.kode_tpk, l.kelompok_jenis;

-- 3.2 Cari batang berdasarkan ID atau barcode
SELECT id_kayu, id_barcode, jenis, kelompok_jenis,
       diameter_rata_cm, panjang_m, volume_m3,
       kode_blok, kode_tpk, status_lhp, tanggal_lhp
FROM t_lhp_batang
WHERE id_kayu   ILIKE '%kata_kunci%'
   OR id_barcode ILIKE '%kata_kunci%';   -- ← ganti kata kunci

-- 3.3 Produksi per bulan per kelompok
SELECT
    TO_CHAR(tanggal_lhp, 'YYYY-MM') AS bulan,
    kelompok_jenis,
    COUNT(*)                          AS batang,
    ROUND(SUM(volume_m3), 4)          AS volume_m3
FROM t_lhp_batang
WHERE tanggal_lhp >= '2026-01-01'   -- ← sesuaikan periode
GROUP BY TO_CHAR(tanggal_lhp, 'YYYY-MM'), kelompok_jenis
ORDER BY bulan, kelompok_jenis;

-- 3.4 Distribusi kelas diameter
SELECT
    kelompok_jenis,
    CASE
        WHEN diameter_rata_cm < 20 THEN 'Ø < 20'
        WHEN diameter_rata_cm < 30 THEN 'Ø 20–29'
        WHEN diameter_rata_cm < 40 THEN 'Ø 30–39'
        WHEN diameter_rata_cm < 50 THEN 'Ø 40–49'
        ELSE                             'Ø ≥ 50'
    END AS kelas_diameter,
    COUNT(*)              AS batang,
    ROUND(SUM(volume_m3), 4) AS volume_m3
FROM t_lhp_batang
GROUP BY kelompok_jenis, kelas_diameter
ORDER BY kelompok_jenis, kelas_diameter;

-- 3.5 Batang yang sudah terjual (join ke penjualan)
SELECT
    l.id_kayu, l.id_barcode, l.jenis, l.kelompok_jenis,
    l.diameter_rata_cm, l.panjang_m, l.volume_m3,
    p.no_skshhk, p.pembeli, p.tanggal_skshhk, p.volume_jual
FROM t_lhp_batang l
JOIN t_penjualan p ON p.id_kayu = l.id_kayu AND p.is_bucking = FALSE
ORDER BY p.tanggal_skshhk DESC;

-- 3.6 Batang belum terjual dan belum di-bucking
SELECT l.id_kayu, l.id_barcode, l.jenis, l.kelompok_jenis,
       l.diameter_rata_cm, l.panjang_m, l.volume_m3, l.kode_tpk
FROM t_lhp_batang l
WHERE NOT EXISTS (SELECT 1 FROM t_penjualan   p  WHERE p.id_kayu = l.id_kayu AND NOT p.is_bucking)
  AND NOT EXISTS (SELECT 1 FROM t_bucking     bk WHERE bk.id_batang_induk = l.id_kayu)
ORDER BY l.tanggal_lhp;


-- ================================================================
-- BAGIAN 4 — PENJUALAN (SKSHHK) — t_penjualan
-- ================================================================
/*
  Kolom kunci:
    id_kayu        — FK ke t_lhp_batang (atau t_bucking.id_potongan)
    is_bucking     — TRUE jika kayu ini hasil bucking
    no_skshhk      — Nomor dokumen SKSHHK
    pembeli        — Nama pembeli
    kode_pembeli   — Kode pembeli (link ke m_pembeli)
    po_perjanjian  — Nomor PO/Perjanjian
    volume_jual    — Volume aktual yang dijual (m³)
    tanggal_skshhk — Tanggal dokumen SKSHHK
    no_dkb         — Nomor DKB
*/

-- 4.1 Rekap penjualan per SKSHHK
SELECT
    no_skshhk,
    pembeli,
    po_perjanjian,
    tanggal_skshhk,
    no_dkb,
    COUNT(*)                    AS batang,
    ROUND(SUM(volume_jual), 4)  AS volume_m3
FROM t_penjualan
GROUP BY no_skshhk, pembeli, po_perjanjian, tanggal_skshhk, no_dkb
ORDER BY tanggal_skshhk DESC;

-- 4.2 Penjualan periode tertentu per pembeli
SELECT
    pembeli,
    COUNT(DISTINCT no_skshhk)   AS jml_skshhk,
    COUNT(*)                    AS batang,
    ROUND(SUM(volume_jual), 4)  AS volume_m3
FROM t_penjualan
WHERE tanggal_skshhk BETWEEN '2026-01-01' AND '2026-12-31'   -- ← periode
GROUP BY pembeli
ORDER BY volume_m3 DESC;

-- 4.3 Detail satu SKSHHK (batang utuh + bucking)
-- Batang utuh
SELECT
    'BATANG' AS tipe,
    p.id_kayu, l.id_barcode, l.jenis, l.kelompok_jenis,
    l.diameter_pangkal_cm, l.diameter_ujung_cm, l.diameter_rata_cm,
    l.panjang_m, p.volume_jual AS volume_m3
FROM t_penjualan p
JOIN t_lhp_batang l ON l.id_kayu = p.id_kayu
WHERE p.no_skshhk = 'KB.C.XXXXXXX'   -- ← ganti no SKSHHK
  AND p.is_bucking = FALSE

UNION ALL

-- Potongan bucking
SELECT
    'BUCKING' AS tipe,
    p.id_kayu, b.id_barcode_potongan AS id_barcode,
    lp.jenis, lp.kelompok_jenis,
    b.diameter_pangkal_cm, b.diameter_ujung_cm, b.diameter_rata_cm,
    b.panjang_m, p.volume_jual AS volume_m3
FROM t_penjualan p
JOIN t_bucking b     ON b.id_potongan    = p.id_kayu
JOIN t_lhp_batang lp ON lp.id_kayu      = b.id_batang_induk
WHERE p.no_skshhk = 'KB.C.XXXXXXX'   -- ← ganti no SKSHHK
  AND p.is_bucking = TRUE
ORDER BY kelompok_jenis, id_kayu;

-- 4.4 Penjualan bulan ini vs bulan lalu
SELECT
    TO_CHAR(tanggal_skshhk, 'YYYY-MM')  AS bulan,
    pembeli,
    ROUND(SUM(volume_jual), 4)           AS volume_m3
FROM t_penjualan
WHERE tanggal_skshhk >= DATE_TRUNC('month', NOW()) - INTERVAL '1 month'
GROUP BY TO_CHAR(tanggal_skshhk, 'YYYY-MM'), pembeli
ORDER BY bulan, volume_m3 DESC;


-- ================================================================
-- BAGIAN 5 — BUCKING (PEMBELAHAN) — t_bucking
-- ================================================================
/*
  Satu batang induk bisa dipotong jadi beberapa potongan.
  Kolom kunci:
    id_batang_induk    — FK ke t_lhp_batang.id_kayu
    id_potongan        — ID potongan baru (dipakai di t_penjualan)
    id_barcode_potongan — barcode QR potongan baru
    no_urut_potongan   — urutan potongan (1, 2, 3…)
    diameter_rata_cm, panjang_m, volume_m3 — dimensi potongan baru
*/

-- 5.1 Semua bucking dengan info batang induk
SELECT
    b.id_batang_induk,
    l.jenis, l.kelompok_jenis,
    l.diameter_rata_cm AS dia_induk, l.volume_m3 AS vol_induk,
    b.id_potongan,
    b.no_urut_potongan,
    b.diameter_rata_cm AS dia_potongan,
    b.panjang_m, b.volume_m3 AS vol_potongan,
    b.status
FROM t_bucking b
JOIN t_lhp_batang l ON l.id_kayu = b.id_batang_induk
ORDER BY b.id_batang_induk, b.no_urut_potongan;

-- 5.2 Batang yang sudah di-bucking
SELECT
    l.id_kayu, l.jenis, l.kelompok_jenis,
    l.volume_m3 AS vol_induk,
    COUNT(b.id)             AS jml_potongan,
    ROUND(SUM(b.volume_m3), 4) AS total_vol_potongan
FROM t_lhp_batang l
JOIN t_bucking b ON b.id_batang_induk = l.id_kayu
GROUP BY l.id_kayu, l.jenis, l.kelompok_jenis, l.volume_m3
ORDER BY l.id_kayu;


-- ================================================================
-- BAGIAN 6 — BERITA ACARA — t_berita_acara & t_ba_detail
-- ================================================================
/*
  t_berita_acara: header BAP (BASTK / BAPB)
  t_ba_detail:    daftar batang kayu dalam satu BAP

  Kolom kunci t_berita_acara:
    no_ba, nomor_ba   — nomor dokumen (kode sistem & nomor formal)
    jenis_ba          — 'BASTK_BAPB'
    pihak_pertama     — nama GANISPH / Kepala TPK
    pihak_kedua       — nama pembeli/penerima
    alamat_pembeli    — alamat pembeli (opsional, untuk lampiran)
    lokasi_bongkar    — lokasi bongkar (opsional, untuk lampiran)
    status            — 'Draft' / 'Final'
*/

-- 6.1 Daftar BAP
SELECT
    ba.no_ba,
    ba.nomor_ba,
    TO_CHAR(ba.tanggal_ba, 'DD/MM/YYYY')  AS tanggal,
    ba.jenis_ba,
    ba.pihak_pertama,
    ba.pihak_kedua,
    ba.total_batang,
    ROUND(ba.total_volume, 4)              AS total_m3,
    ba.status,
    u.username                             AS dibuat_oleh
FROM t_berita_acara ba
LEFT JOIN m_user u ON u.id = ba.created_by
ORDER BY ba.tanggal_ba DESC;

-- 6.2 Detail BAP beserta daftar batangnya
SELECT
    ba.no_ba, ba.pihak_kedua, ba.tanggal_ba,
    d.id_kayu,
    l.id_barcode, l.jenis, l.kelompok_jenis,
    l.diameter_rata_cm, l.panjang_m, d.volume_m3
FROM t_berita_acara ba
JOIN t_ba_detail d   ON d.id_ba = ba.id
JOIN t_lhp_batang l  ON l.id_kayu = d.id_kayu
WHERE ba.no_ba = 'BA-20260101-001'   -- ← ganti no BA
ORDER BY l.kelompok_jenis, d.id_kayu;

-- 6.3 BAP per bulan
SELECT
    TO_CHAR(tanggal_ba, 'YYYY-MM') AS bulan,
    COUNT(*)                        AS jml_bap,
    SUM(total_batang)               AS total_batang,
    ROUND(SUM(total_volume), 4)     AS total_m3
FROM t_berita_acara
GROUP BY TO_CHAR(tanggal_ba, 'YYYY-MM')
ORDER BY bulan DESC;


-- ================================================================
-- BAGIAN 7 — LHC (LAPORAN HASIL CRUISING) — t_lhc
-- ================================================================
/*
  Data pohon sebelum ditebang (cruising/inventarisasi tegakan).
  Kolom kunci:
    no_pohon      — nomor pohon di lapangan
    kode_blok     — blok RKT
    jenis, kelompok_jenis
    diameter_cm, tinggi_m, volume_m3
    faktor_eksploitasi — default 0.70 (70%)
    sortimen      — 'I' / 'II' / 'III'
    koordinat_x, koordinat_y — posisi GPS
*/

-- 7.1 Ringkasan LHC per blok
SELECT
    kode_blok,
    kelompok_jenis,
    COUNT(*)               AS pohon,
    ROUND(SUM(volume_m3), 4) AS volume_m3,
    ROUND(AVG(diameter_cm), 1) AS rata_diameter_cm
FROM t_lhc
GROUP BY kode_blok, kelompok_jenis
ORDER BY kode_blok, kelompok_jenis;

-- 7.2 Efisiensi LHC vs LHP (berapa % pohon LHC masuk LHP)
SELECT
    lhc.kode_blok,
    COUNT(DISTINCT lhc.id)         AS pohon_lhc,
    COUNT(DISTINCT l.id_kayu)      AS batang_lhp,
    ROUND(COUNT(DISTINCT l.id_kayu)::numeric / NULLIF(COUNT(DISTINCT lhc.id),0) * 100, 1)
        AS pct_realisasi
FROM t_lhc lhc
LEFT JOIN t_lhp_batang l ON l.kode_blok = lhc.kode_blok
GROUP BY lhc.kode_blok
ORDER BY lhc.kode_blok;


-- ================================================================
-- BAGIAN 8 — LMKB (LAPORAN MUTASI KAYU BULAT)
-- t_lmkb & t_lmkb_detail
-- ================================================================
/*
  t_lmkb: header laporan mutasi bulanan per TPK
  t_lmkb_detail: rincian per baris (saldo awal, masuk, keluar, saldo akhir)
*/

-- 8.1 Daftar LMKB yang sudah dibuat
SELECT
    l.id,
    TO_CHAR(MAKE_DATE(l.tahun, l.bulan, 1), 'Month YYYY') AS periode,
    l.kode_tpk,
    l.status,
    l.created_at
FROM t_lmkb l
ORDER BY l.tahun DESC, l.bulan DESC;

-- 8.2 Detail LMKB (rincian per jenis/kelompok)
SELECT
    ld.jenis_kayu, ld.kelompok,
    ld.saldo_awal_batang, ld.saldo_awal_m3,
    ld.masuk_batang,      ld.masuk_m3,
    ld.keluar_batang,     ld.keluar_m3,
    ld.saldo_akhir_batang, ld.saldo_akhir_m3
FROM t_lmkb_detail ld
JOIN t_lmkb l ON l.id = ld.id_lmkb
WHERE l.kode_tpk = 'TPK-ANT-KM88'   -- ← ganti TPK
  AND l.tahun = 2026 AND l.bulan = 1  -- ← ganti periode
ORDER BY ld.kelompok, ld.jenis_kayu;


-- ================================================================
-- BAGIAN 9 — DR/PSDH — t_dr_psdh
-- ================================================================
/*
  Pencatatan pembayaran PSDH dan DR per batang.
  Kolom: id_barcode_ref → t_lhp_batang.id_barcode
         kode_billing_psdh, ntpn_psdh, tanggal_psdh
         kode_billing_dr,   ntpn_dr,   tanggal_dr
*/

-- 9.1 Batang yang belum ada PSDH/DR
SELECT l.id_kayu, l.id_barcode, l.jenis, l.volume_m3
FROM t_lhp_batang l
LEFT JOIN t_dr_psdh dp ON dp.id_barcode_ref = l.id_barcode
WHERE dp.id IS NULL
  AND l.status_lhp NOT IN ('DRAFT')
LIMIT 100;

-- 9.2 Rekapitulasi PSDH/DR yang sudah dibayar bulan ini
SELECT
    COUNT(*)                   AS batang,
    MIN(tanggal_psdh)          AS tgl_pertama,
    MAX(tanggal_psdh)          AS tgl_terakhir
FROM t_dr_psdh
WHERE tanggal_psdh >= DATE_TRUNC('month', NOW());


-- ================================================================
-- BAGIAN 10 — LAPORAN REKAP & ANALITIK
-- ================================================================

-- 10.1 Dashboard ringkasan (seperti halaman Dashboard sistem)
SELECT
    (SELECT COUNT(*) FROM t_lhp_batang WHERE status_lhp != 'DRAFT')    AS total_batang_lhp,
    (SELECT ROUND(SUM(volume_m3),4) FROM t_lhp_batang
     WHERE status_lhp != 'DRAFT')                                        AS total_volume_lhp_m3,
    (SELECT COUNT(DISTINCT no_skshhk) FROM t_penjualan)                 AS total_skshhk,
    (SELECT ROUND(SUM(volume_jual),4) FROM t_penjualan)                 AS total_volume_terjual_m3,
    (SELECT COUNT(*) FROM t_berita_acara)                               AS total_bap,
    (SELECT COUNT(*) FROM m_customer WHERE status='Aktif')              AS customer_aktif,
    (SELECT COUNT(*) FROM t_bucking)                                    AS total_bucking;

-- 10.2 Stok kayu saat ini per TPK dan kelompok (belum terjual)
SELECT
    l.kode_tpk,
    l.kelompok_jenis,
    COUNT(*)                     AS batang,
    ROUND(SUM(l.volume_m3), 4)   AS volume_m3
FROM t_lhp_batang l
WHERE NOT EXISTS (
    SELECT 1 FROM t_penjualan p
    WHERE p.id_kayu = l.id_kayu AND NOT p.is_bucking
)
AND NOT EXISTS (
    SELECT 1 FROM t_bucking bk WHERE bk.id_batang_induk = l.id_kayu
)
GROUP BY l.kode_tpk, l.kelompok_jenis
ORDER BY l.kode_tpk, l.kelompok_jenis;

-- 10.3 Top 5 pembeli berdasarkan volume tahun berjalan
SELECT
    pembeli,
    COUNT(DISTINCT no_skshhk)  AS jml_skshhk,
    COUNT(*)                   AS batang,
    ROUND(SUM(volume_jual),4)  AS volume_m3
FROM t_penjualan
WHERE EXTRACT(YEAR FROM tanggal_skshhk) = EXTRACT(YEAR FROM NOW())
GROUP BY pembeli
ORDER BY volume_m3 DESC
LIMIT 5;

-- 10.4 Tren produksi bulanan (12 bulan terakhir)
SELECT
    TO_CHAR(DATE_TRUNC('month', tanggal_lhp), 'Mon YYYY') AS bulan,
    COUNT(*)                  AS batang,
    ROUND(SUM(volume_m3), 4)  AS volume_m3
FROM t_lhp_batang
WHERE tanggal_lhp >= NOW() - INTERVAL '12 months'
GROUP BY DATE_TRUNC('month', tanggal_lhp)
ORDER BY DATE_TRUNC('month', tanggal_lhp);

-- 10.5 Rata-rata volume per batang per jenis
SELECT
    jenis,
    kelompok_jenis,
    COUNT(*)                      AS batang,
    ROUND(AVG(volume_m3), 4)      AS avg_volume_m3,
    ROUND(AVG(diameter_rata_cm),1) AS avg_diameter_cm,
    ROUND(AVG(panjang_m), 2)      AS avg_panjang_m
FROM t_lhp_batang
GROUP BY jenis, kelompok_jenis
ORDER BY kelompok_jenis, avg_volume_m3 DESC;

-- 10.6 PSDH/DR estimasi (tarif × volume) per penjualan bulan ini
SELECT
    p.no_skshhk,
    p.pembeli,
    p.tanggal_skshhk,
    jk.nama_jenis,
    jk.kelompok,
    ROUND(p.volume_jual, 4)                       AS volume_m3,
    jk.tarif_psdh                                 AS tarif_psdh_rp,
    jk.tarif_dr                                   AS tarif_dr_usd,
    ROUND(p.volume_jual * jk.tarif_psdh)          AS psdh_rp,
    ROUND(p.volume_jual * jk.tarif_dr, 2)         AS dr_usd
FROM t_penjualan p
JOIN t_lhp_batang l  ON l.id_kayu = p.id_kayu AND NOT p.is_bucking
JOIN m_jenis_kayu jk ON LOWER(jk.nama_jenis) = LOWER(l.jenis)
WHERE p.tanggal_skshhk >= DATE_TRUNC('month', NOW())
ORDER BY p.tanggal_skshhk;


-- ================================================================
-- BAGIAN 11 — MONITOR & AUDIT
-- ================================================================

-- 11.1 Log aktivitas terbaru
SELECT
    al.created_at,
    u.username,
    al.tabel,
    al.aksi,
    al.record_id,
    al.ip_address
FROM audit_log al
LEFT JOIN m_user u ON u.id = al.user_id
ORDER BY al.created_at DESC
LIMIT 100;

-- 11.2 Aktivitas per user hari ini
SELECT
    u.username, u.nama,
    COUNT(*) AS aksi_hari_ini
FROM audit_log al
JOIN m_user u ON u.id = al.user_id
WHERE al.created_at >= CURRENT_DATE
GROUP BY u.username, u.nama
ORDER BY aksi_hari_ini DESC;

-- 11.3 Scan log QR (catatan scan barcode)
SELECT
    sl.id_kayu,
    sl.scan_type,
    sl.lokasi,
    sl.keterangan,
    u.username,
    sl.created_at
FROM t_scan_log sl
LEFT JOIN m_user u ON u.id = sl.user_id
ORDER BY sl.created_at DESC
LIMIT 50;

-- 11.4 QR Batch pending (kumpulan ID yang belum diproses)
SELECT id, nama_batch, keterangan, status, created_at,
       jsonb_array_length(id_list::jsonb) AS jumlah_id
FROM t_qr_batch
WHERE status = 'pending'
ORDER BY created_at DESC;

-- 11.5 Cek data duplikat di LHP (id_kayu ganda)
SELECT id_kayu, COUNT(*) AS n
FROM t_lhp_batang
GROUP BY id_kayu
HAVING COUNT(*) > 1;

-- 11.6 Cek penjualan tanpa batang LHP (data orphan)
SELECT p.id_kayu, p.no_skshhk, p.pembeli
FROM t_penjualan p
WHERE p.is_bucking = FALSE
  AND NOT EXISTS (SELECT 1 FROM t_lhp_batang l WHERE l.id_kayu = p.id_kayu);


-- ================================================================
-- BAGIAN 12 — PEMELIHARAAN DATA
-- ================================================================

-- 12.1 Backup (jalankan dari shell Docker, bukan dari sini)
-- docker exec sipuhh_db pg_dump -U sipuhh_user sipuhh > backup_$(date +%Y%m%d).sql

-- 12.2 Hapus BAP status Draft lama (> 30 hari)
-- HATI-HATI: jalankan SELECT dulu sebelum DELETE
SELECT id, no_ba, tanggal_ba, status
FROM t_berita_acara
WHERE status = 'Draft'
  AND created_at < NOW() - INTERVAL '30 days';
-- Setelah konfirmasi, hapus:
-- DELETE FROM t_berita_acara
-- WHERE status = 'Draft' AND created_at < NOW() - INTERVAL '30 days';

-- 12.3 Reset sequence jika ID auto-increment loncat jauh
-- SELECT setval('t_lhp_batang_id_seq', (SELECT MAX(id) FROM t_lhp_batang));

-- 12.4 Update status batang yang sudah terjual semua
UPDATE t_lhp_batang l
SET status_lhp = 'SOLD'
WHERE EXISTS (SELECT 1 FROM t_penjualan p WHERE p.id_kayu = l.id_kayu)
  AND l.status_lhp != 'SOLD';

-- 12.5 Lihat konfigurasi email saat ini (tanpa password)
SELECT id, smtp_host, smtp_port, smtp_user, from_name, from_email, use_tls, aktif
FROM m_email_config;

-- 12.6 Nonaktifkan email config (jika ada masalah pengiriman)
UPDATE m_email_config SET aktif = FALSE WHERE id = 1;

-- 12.7 Vacuumize tabel besar (optimalkan query setelah banyak INSERT/DELETE)
VACUUM ANALYZE t_lhp_batang;
VACUUM ANALYZE t_penjualan;


-- ================================================================
-- BAGIAN 13 — QUERY CEPAT (COPY-PASTE LANGSUNG)
-- ================================================================

-- A. Cari semua data satu batang (dari LHP → Penjualan → Bucking → BAP)
WITH target AS (SELECT id_kayu FROM t_lhp_batang WHERE id_kayu = 'ISI_ID_KAYU')
SELECT 'LHP'       AS sumber, l.id_kayu, l.jenis, l.volume_m3::text AS info
FROM t_lhp_batang l JOIN target t ON t.id_kayu = l.id_kayu
UNION ALL
SELECT 'PENJUALAN', p.id_kayu, p.no_skshhk, p.volume_jual::text
FROM t_penjualan p JOIN target t ON t.id_kayu = p.id_kayu
UNION ALL
SELECT 'BUCKING',   b.id_potongan, b.id_barcode_potongan, b.volume_m3::text
FROM t_bucking b JOIN target t ON t.id_batang_induk = t.id_kayu
UNION ALL
SELECT 'BAP',       d.id_kayu, ba.no_ba, ba.pihak_kedua
FROM t_ba_detail d
JOIN t_berita_acara ba ON ba.id = d.id_ba
JOIN target t ON t.id_kayu = d.id_kayu;

-- B. Rekap volume per hari (7 hari terakhir) — untuk grafik dashboard
SELECT
    tanggal_skshhk,
    ROUND(SUM(volume_jual), 4) AS volume_m3,
    COUNT(*) AS batang
FROM t_penjualan
WHERE tanggal_skshhk >= CURRENT_DATE - 6
GROUP BY tanggal_skshhk
ORDER BY tanggal_skshhk;

-- C. Cek saldo TPK saat ini (kayu masuk dikurangi yang keluar)
SELECT
    kode_tpk,
    COUNT(*) FILTER (WHERE NOT EXISTS (SELECT 1 FROM t_penjualan p WHERE p.id_kayu = l.id_kayu)) AS stok_batang,
    ROUND(SUM(volume_m3) FILTER (WHERE NOT EXISTS (SELECT 1 FROM t_penjualan p WHERE p.id_kayu = l.id_kayu)), 4) AS stok_m3,
    ROUND(SUM(volume_m3), 4) AS total_masuk_m3
FROM t_lhp_batang l
GROUP BY kode_tpk;

-- D. Daftar SKSHHK belum ada BAP
SELECT DISTINCT p.no_skshhk, p.pembeli, p.tanggal_skshhk,
    COUNT(p.id_kayu) AS batang,
    ROUND(SUM(p.volume_jual),4) AS volume_m3
FROM t_penjualan p
WHERE NOT EXISTS (
    SELECT 1 FROM t_ba_detail d
    JOIN t_berita_acara ba ON ba.id = d.id_ba
    WHERE d.id_kayu = p.id_kayu
)
GROUP BY p.no_skshhk, p.pembeli, p.tanggal_skshhk
ORDER BY p.tanggal_skshhk DESC;

-- E. Jumlah batang dan volume per blok RKT
SELECT
    l.kode_blok,
    b.nama_blok,
    COUNT(*)               AS batang,
    ROUND(SUM(l.volume_m3),4) AS volume_m3
FROM t_lhp_batang l
LEFT JOIN m_blok_rkt b ON b.kode_blok = l.kode_blok
GROUP BY l.kode_blok, b.nama_blok
ORDER BY volume_m3 DESC;


-- ================================================================
-- CARA MENGGUNAKAN PANDUAN INI
-- ================================================================
/*
  TOOLS YANG BISA DIPAKAI:
  ─────────────────────────
  1. pgAdmin 4 (GUI)
     - Buka pgAdmin → Login → Klik kanan database sipuhh → Query Tool
     - Paste query yang diinginkan → F5 atau tombol ▶ Execute

  2. DBeaver (GUI multi-database)
     - Koneksi: Host=localhost Port=5432 DB=sipuhh User=sipuhh_user
     - Buka SQL Editor → Paste → Ctrl+Enter

  3. psql (Command Line lewat Docker)
     docker exec -it sipuhh_db psql -U sipuhh_user sipuhh
     Lalu ketik query langsung

  4. Dari host Windows langsung (jika port 5432 expose):
     psql -h localhost -p 5432 -U sipuhh_user -d sipuhh

  TIPS:
  ─────────────────────────
  • Jalankan SELECT dulu sebelum UPDATE/DELETE untuk konfirmasi data
  • Gunakan LIMIT 10 saat eksplorasi tabel besar
  • Selalu WHERE untuk membatasi scope UPDATE/DELETE
  • Untuk transaksi aman:
      BEGIN;
        UPDATE ... SET ... WHERE ...;
        SELECT * FROM ... WHERE ...;   -- cek hasilnya
      COMMIT;   -- kalau sudah yakin
      -- atau ROLLBACK; kalau ingin batal

  KONEKSI DOCKER:
  ─────────────────────────
  docker exec -it sipuhh_db psql -U sipuhh_user sipuhh

  BACKUP CEPAT:
  ─────────────────────────
  docker exec sipuhh_db pg_dump -U sipuhh_user sipuhh > backup.sql
*/
