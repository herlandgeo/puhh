-- Migration: Drop FK constraint t_penjualan_id_kayu_fkey
-- Alasan: t_penjualan.id_kayu dipakai untuk menyimpan id_potongan (bucking)
-- yang tidak ada di t_lhp_batang — FK tidak sesuai desain penjualan bucking.
-- Integritas data dijaga oleh resolve_stok() di aplikasi, bukan FK DB.

ALTER TABLE t_penjualan DROP CONSTRAINT IF EXISTS t_penjualan_id_kayu_fkey;
