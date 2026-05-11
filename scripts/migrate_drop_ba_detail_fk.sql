-- migrate_drop_ba_detail_fk.sql
-- Drop FK t_ba_detail.id_kayu → t_lhp_batang.id_kayu
-- Alasan: id_kayu di t_ba_detail bisa berisi id_lhp_batang (batang utuh)
-- ATAU id_potongan (hasil bucking). FK ini menyebabkan insert gagal untuk
-- batang hasil bucking. Pattern sama dengan t_penjualan.id_kayu.
--
-- Jalankan jika DB dibuat dari init_db.sql versi lama.

ALTER TABLE t_ba_detail DROP CONSTRAINT IF EXISTS t_ba_detail_id_kayu_fkey;
