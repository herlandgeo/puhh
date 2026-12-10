-- Data contoh SINTETIS untuk uji DB di CI (bukan data produksi). Dijalankan sekali pada basis data
-- kosong setelah init_db.sql + alembic upgrade head + server Rust menyala sekali (DDL Rust terpasang).
-- Cukup untuk uji_jual_banyak, uji_race, dan uji_lhp_pengukuran: batang LHP AKTIF, satu batang
-- DIBUCKING berpotongan, pengukuran berkontraktor, dan stok kayu olahan industri.
INSERT INTO m_kontraktor (kode_kontraktor, nama_kontraktor) VALUES ('KTR-CI', 'CV UJI CI') ON CONFLICT DO NOTHING;

INSERT INTO t_lhc_pengukuran (id_kayu, id_barcode, tanggal_pengukuran, kode_blok, petak, jenis, kelompok_jenis,
                              panjang_m, diameter_rata_cm, volume_m3, kontraktor, status_lhp)
VALUES ('CIUKUR1', 'BCCIUKUR1', '2025-06-01', 'BLOK-CI', '01', 'Meranti Merah', 'Meranti', 10, 40, 1.25, 'CV UJI CI', 'BELUM_LHP');

-- batang LHP baru wajib sudah ada di Buku Ukur (trg_lhp_wajib_bu)
INSERT INTO t_buku_ukur (id_batang, no_buku_ukur, tanggal)
SELECT 'CIB' || g, 'BU-CI', DATE '2025-06-01' FROM generate_series(1, 8) g;

INSERT INTO t_lhp_batang (id_kayu, id_barcode, tahun_produksi, kode_blok, petak, jenis, kelompok_jenis, panjang_m,
                          diameter_rata_cm, volume_m3, status_baris, no_lhp, tanggal_lhp)
SELECT 'CIB' || g, 'BCCIB' || g, 2025, 'BLOK-CI', '01', 'Meranti Merah', 'Meranti', 12, 40 + g,
       ROUND((0.7854 * ((40 + g) / 100.0) ^ 2 * 12)::numeric, 2), 'AKTIF', 'LHP-CI-1', DATE '2025-06-10'
FROM generate_series(1, 8) g;

-- CIB8 sudah dipotong: dua potongan AKTIF
UPDATE t_lhp_batang SET status_baris = 'DIBUCKING' WHERE id_kayu = 'CIB8';
INSERT INTO t_bucking (id_batang_induk, id_potongan, id_barcode_potongan, no_urut_potongan, panjang_m,
                       diameter_rata_cm, volume_m3, status, tanggal_bucking)
VALUES ('CIB8', 'CIB8-1', 'BCCIB8.01', 1, 6, 48, 1.08, 'AKTIF', '2025-06-11'),
       ('CIB8', 'CIB8-2', 'BCCIB8.02', 2, 6, 47, 1.04, 'AKTIF', '2025-06-11');

-- stok kayu olahan industri 10 m³ (uji DKDS ganda), di TPK bawaan gergajian (industri::TPK_INDUSTRI)
WITH p AS (
    INSERT INTO t_produksi (industri_nama, jenis_produksi, tanggal, kode_tpk)
    VALUES ('IUI PT. ITCI Kartika Utama', 'gergajian', '2025-07-01', 'TPK-IND-KM41') RETURNING id
)
INSERT INTO t_produksi_hasil (produksi_id, industri_nama, kelompok_jenis, jenis_kayu, volume_olahan_m3)
SELECT id, 'IUI PT. ITCI Kartika Utama', 'Meranti', 'Meranti', 10 FROM p;
