//! Skema migrasi 0064 (alembic `0064_persetujuan_afkir.py` berisi SQL yang sama). Rust juga
//! menjalankannya sendiri saat mulai dan sebelum handler yang memakainya, supaya DB yang belum
//! dimigrasi tetap jalan:
//!   * `m_persetujuan_alur` — per modul: aktif?, peninjau (user id[]), penyetuju (user id[]);
//!   * `t_persetujuan` — permintaan tulis yang ditahan menunggu review/persetujuan + riwayatnya;
//!   * `t_penjualan_olahan` / `t_dkds` — identitas alat angkut & nama pengemudi; `t_dkds.jenis_dokumen`
//!     (DKDS | AFKIR: kayu olahan afkir dicatat lewat dokumen yang sama, ikut mengurangi stok);
//!   * `t_afkir_kb` (+ `_batang`) — DKDS / Afkir kayu bulat di aplikasi utama; batang/potongannya
//!     berstatus `AFKIR` (nilai baru enum `status_batang`) sehingga keluar dari stok.

use sqlx::PgPool;
use std::sync::atomic::{AtomicBool, Ordering};

pub const SQL: &[&str] = &[
    crate::mutasi_kontrak::SQL_SKEMA,
    // 0074: penjualan lama tanpa id_customer diberi id dari nama pembeli yang cocok TEPAT SATU customer
    // (aturan `penjualan::resolve_customer`), supaya terjual per PO tetap terhitung bila nama customer
    // diganti. Idempoten: setelah sekali jalan tak ada baris yang cocok lagi.
    "UPDATE t_penjualan p
   SET id_customer = c.id, kode_pembeli = COALESCE(NULLIF(TRIM(p.kode_pembeli), ''), c.kode_customer)
  FROM (SELECT LOWER(TRIM(nama_customer)) AS n, MIN(id) AS id, MIN(kode_customer) AS kode_customer
          FROM m_customer GROUP BY 1 HAVING COUNT(*) = 1) c
 WHERE p.id_customer IS NULL AND LOWER(TRIM(p.pembeli)) = c.n",
    "CREATE TABLE IF NOT EXISTS m_persetujuan_alur (
        modul        TEXT PRIMARY KEY,
        aktif        BOOLEAN NOT NULL DEFAULT FALSE,
        peninjau     INTEGER[] NOT NULL DEFAULT '{}',
        penyetuju    INTEGER[] NOT NULL DEFAULT '{}',
        diubah_oleh  INTEGER,
        diubah_pada  TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )",
    // PSDH/DR (tarif & billing pajak) wajib menunggu persetujuan secara bawaan; superadmin tetap bisa
    // mematikan / menentukan peninjau-penyetuju di Master → Alur Persetujuan (baris yang ada tak diubah)
    "INSERT INTO m_persetujuan_alur (modul, aktif) VALUES ('psdh', TRUE) ON CONFLICT (modul) DO NOTHING",
    "CREATE TABLE IF NOT EXISTS t_persetujuan (
        id             SERIAL PRIMARY KEY,
        modul          TEXT NOT NULL,
        ringkasan      TEXT NOT NULL,
        metode         TEXT NOT NULL,
        jalur          TEXT NOT NULL,
        content_type   TEXT,
        badan          BYTEA,
        badan_json     JSONB,
        berkas         TEXT,
        status         TEXT NOT NULL DEFAULT 'menunggu'
                       CHECK (status IN ('menunggu','ditinjau','diproses','disetujui','ditolak','dibatalkan','gagal')),
        diajukan_oleh  INTEGER,
        diajukan_nama  TEXT,
        diajukan_pada  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        ditinjau_oleh  INTEGER,
        ditinjau_nama  TEXT,
        ditinjau_pada  TIMESTAMPTZ,
        diputus_oleh   INTEGER,
        diputus_nama   TEXT,
        diputus_pada   TIMESTAMPTZ,
        catatan        TEXT,
        hasil_status   INTEGER,
        hasil          JSONB,
        riwayat        JSONB NOT NULL DEFAULT '[]'::jsonb
    )",
    // input admin ditahan dan hanya superadmin yang memutusnya (lihat persetujuan::tahan)
    "ALTER TABLE t_persetujuan ADD COLUMN IF NOT EXISTS diajukan_role TEXT",
    // pembatasan akses per user (akses.rs): akses_terbatas = hanya modul di m_user_modul yang boleh
    "ALTER TABLE m_user ADD COLUMN IF NOT EXISTS akses_terbatas BOOLEAN NOT NULL DEFAULT FALSE",
    // token yang terbit sebelum saat ini tidak berlaku (diisi saat ganti sandi, lihat akses.rs)
    "ALTER TABLE m_user ADD COLUMN IF NOT EXISTS sesi_sejak TIMESTAMPTZ",
    "CREATE TABLE IF NOT EXISTS m_user_modul (
        user_id INTEGER NOT NULL REFERENCES m_user(id) ON DELETE CASCADE,
        modul   TEXT NOT NULL,
        PRIMARY KEY (user_id, modul))",
    // bagian/departemen: modul yang boleh dibuka seluruh anggotanya (akses.rs). Bawaan tanpa batas.
    "CREATE TABLE IF NOT EXISTS m_bagian (
        nama     TEXT PRIMARY KEY,
        terbatas BOOLEAN NOT NULL DEFAULT FALSE,
        modul    TEXT[] NOT NULL DEFAULT '{}')",
    "INSERT INTO m_bagian (nama) VALUES ('PUHH & PHH'), ('Pemasaran'), ('Pemanfaatan Hasil Hutan'),
        ('Management'), ('Perencanaan Hutan') ON CONFLICT (nama) DO NOTHING",
    "ALTER TABLE m_user ADD COLUMN IF NOT EXISTS bagian TEXT REFERENCES m_bagian(nama) ON UPDATE CASCADE ON DELETE SET NULL",
    // hak tulis Portal Industri (input/ubah/hapus); bawaan admin & superadmin. DO NOTHING: pilihan matriks tak ditimpa
    "INSERT INTO m_role_permission
       (feature_key, feature_label, feature_group, viewer, operator, admin_role, superadmin,
        is_locked, lock_note, sort_order)
     VALUES ('portal_industri_tulis', 'Input, Ubah & Hapus Portal Industri', 'Portal Industri',
             FALSE, FALSE, TRUE, TRUE, FALSE, NULL, 79)
     ON CONFLICT (feature_key) DO NOTHING",
    // ubah/hapus massal SIPASHUT (salah input tanggal dsb.): bawaan hanya superadmin, role lain dicentang di Hak Akses
    "INSERT INTO m_role_permission
       (feature_key, feature_label, feature_group, viewer, operator, admin_role, superadmin,
        is_locked, lock_note, sort_order)
     VALUES ('sipashut_massal', 'Ubah & Hapus Massal SIPASHUT', 'Laporan & Export',
             FALSE, FALSE, FALSE, TRUE, FALSE, NULL, 80)
     ON CONFLICT (feature_key) DO NOTHING",
    // status 'diproses' (kunci penyetuju, lihat persetujuan::setujui) belum ada di CHECK versi lama:
    // database yang sudah ada diperbarui di sini (idempoten; tabel plugin bila sudah dibuat)
    "DO $$ BEGIN
       IF to_regclass('t_persetujuan') IS NOT NULL AND NOT EXISTS (SELECT 1 FROM pg_constraint
            WHERE conname = 't_persetujuan_status_check' AND pg_get_constraintdef(oid) LIKE '%diproses%') THEN
         ALTER TABLE t_persetujuan DROP CONSTRAINT IF EXISTS t_persetujuan_status_check;
         ALTER TABLE t_persetujuan ADD CONSTRAINT t_persetujuan_status_check CHECK (status IN
            ('menunggu','ditinjau','diproses','disetujui','ditolak','dibatalkan','gagal'));
       END IF;
       IF to_regclass('t_plugin_pengajuan') IS NOT NULL AND NOT EXISTS (SELECT 1 FROM pg_constraint
            WHERE conname = 't_plugin_pengajuan_status_check' AND pg_get_constraintdef(oid) LIKE '%diproses%') THEN
         ALTER TABLE t_plugin_pengajuan DROP CONSTRAINT IF EXISTS t_plugin_pengajuan_status_check;
         ALTER TABLE t_plugin_pengajuan ADD CONSTRAINT t_plugin_pengajuan_status_check CHECK (status IN
            ('diajukan','ditinjau','diproses','disetujui','ditolak'));
       END IF;
     END $$",
    "CREATE INDEX IF NOT EXISTS ix_persetujuan_status ON t_persetujuan (status, modul)",
    "CREATE INDEX IF NOT EXISTS ix_persetujuan_pengaju ON t_persetujuan (diajukan_oleh, diajukan_pada DESC)",
    // isi unggahan foto/audio landing & TTD rekap untuk semua komputer (admin_berkas::pastikan_lokal)
    "CREATE TABLE IF NOT EXISTS t_berkas_bersama (nama TEXT PRIMARY KEY, isi BYTEA NOT NULL, diubah TIMESTAMPTZ NOT NULL DEFAULT NOW())",
    "ALTER TABLE t_penjualan_olahan ADD COLUMN IF NOT EXISTS identitas_alat_angkut TEXT",
    "ALTER TABLE t_penjualan_olahan ADD COLUMN IF NOT EXISTS nama_driver TEXT",
    // penjualan kayu olahan terhubung ke PO/Kontrak pembeli (Master → Pembeli, plugin Pemasaran);
    // no_po_customer = salinan nomor saat transaksi
    "ALTER TABLE t_penjualan_olahan ADD COLUMN IF NOT EXISTS id_po_customer INTEGER REFERENCES m_customer_po(id) ON DELETE SET NULL",
    "ALTER TABLE t_penjualan_olahan ADD COLUMN IF NOT EXISTS no_po_customer TEXT",
    "CREATE INDEX IF NOT EXISTS ix_penjualan_olahan_po_customer ON t_penjualan_olahan (id_po_customer)",
    // harga baru per perpanjangan, berlaku untuk volume tambahannya (lap_nominal::hitung)
    "ALTER TABLE m_customer_perpanjangan ADD COLUMN IF NOT EXISTS harga_meranti_rp NUMERIC(16,2) CHECK (harga_meranti_rp >= 0)",
    "ALTER TABLE m_customer_perpanjangan ADD COLUMN IF NOT EXISTS harga_rc_rp NUMERIC(16,2) CHECK (harga_rc_rp >= 0)",
    "ALTER TABLE t_dkds ADD COLUMN IF NOT EXISTS identitas_alat_angkut TEXT",
    "ALTER TABLE t_dkds ADD COLUMN IF NOT EXISTS nama_driver TEXT",
    // petak lapangan: isian manual (Data Ukur / unggah Pengukuran), terpisah dari `petak` yang diambil dari LHC
    "ALTER TABLE t_lhc_pengukuran ADD COLUMN IF NOT EXISTS petak_lapangan TEXT",
    "ALTER TABLE t_dkds ADD COLUMN IF NOT EXISTS jenis_dokumen TEXT NOT NULL DEFAULT 'DKDS'",
    "ALTER TYPE status_batang ADD VALUE IF NOT EXISTS 'AFKIR'",
    "ALTER TYPE role_user ADD VALUE IF NOT EXISTS 'monitor'",
    "CREATE TABLE IF NOT EXISTS t_ba_skshhk (
        no_skshhk TEXT PRIMARY KEY,
        sk_nomor TEXT NOT NULL DEFAULT '',
        sk_tanggal DATE,
        tpk TEXT NOT NULL DEFAULT '',
        tgl_pemeriksaan DATE,
        tgl_diterima DATE,
        sesuai BOOLEAN NOT NULL DEFAULT TRUE,
        ganisph_id INTEGER REFERENCES m_petugas(id) ON DELETE SET NULL,
        petugas_id INTEGER REFERENCES m_petugas(id) ON DELETE SET NULL,
        diubah TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )",
    "CREATE TABLE IF NOT EXISTS t_afkir_kb (
        id                     SERIAL PRIMARY KEY,
        jenis_dokumen          TEXT NOT NULL DEFAULT 'AFKIR' CHECK (jenis_dokumen IN ('DKDS','AFKIR')),
        no_dokumen             TEXT NOT NULL UNIQUE,
        tanggal                DATE NOT NULL,
        kode_tpk               TEXT,
        penerima               TEXT,
        tujuan                 TEXT,
        alat_angkut            TEXT,
        jenis_kendaraan        TEXT,
        identitas_alat_angkut  TEXT,
        nama_driver            TEXT,
        alasan                 TEXT,
        keterangan             TEXT,
        created_by             TEXT,
        created_at             TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )",
    "CREATE TABLE IF NOT EXISTS t_afkir_kb_batang (
        id                SERIAL PRIMARY KEY,
        afkir_id          INTEGER NOT NULL REFERENCES t_afkir_kb(id) ON DELETE CASCADE,
        id_kayu           TEXT NOT NULL,
        is_bucking        BOOLEAN NOT NULL DEFAULT FALSE,
        id_barcode        TEXT,
        no_lhp            TEXT,
        jenis             TEXT,
        kelompok_jenis    TEXT,
        diameter_rata_cm  NUMERIC(10,2),
        panjang_m         NUMERIC(10,2),
        volume_m3         NUMERIC(14,4) NOT NULL DEFAULT 0,
        UNIQUE (id_kayu, is_bucking)
    )",
    "CREATE INDEX IF NOT EXISTS ix_afkir_kb_batang ON t_afkir_kb_batang (afkir_id)",
    // Batang LHP baru wajib sudah ada di Buku Ukur (LHP lama dibiarkan: hanya INSERT yang diperiksa).
    // Pesan P0001 diteruskan apa adanya ke pengguna oleh `db::galat_db` / `galat::ramah_sqlx`.
    "CREATE OR REPLACE FUNCTION sipuhh_lhp_wajib_bu() RETURNS trigger LANGUAGE plpgsql AS $f$
     BEGIN
       IF NOT EXISTS (SELECT 1 FROM t_buku_ukur WHERE id_batang = NEW.id_kayu OR UPPER(id_batang) = UPPER(NEW.id_kayu)) THEN
         RAISE EXCEPTION 'Batang % belum diinput di Buku Ukur. Input Buku Ukur dulu sebelum masuk LHP.', NEW.id_kayu
           USING ERRCODE = 'P0001';
       END IF;
       RETURN NEW;
     END $f$",
    "DROP TRIGGER IF EXISTS trg_lhp_wajib_bu ON t_lhp_batang",
    "CREATE TRIGGER trg_lhp_wajib_bu BEFORE INSERT ON t_lhp_batang FOR EACH ROW EXECUTE FUNCTION sipuhh_lhp_wajib_bu()",
    // Sortimen LHP selalu dari diameter (≤19 KBK, ≤29 KBS, selebihnya KB), apa pun jalur input-nya:
    // beberapa jalur dulu menyimpan bawaan 'KB' sehingga batang 10-19 cm tercetak KB.
    "CREATE OR REPLACE FUNCTION sipuhh_lhp_sortimen() RETURNS trigger LANGUAGE plpgsql AS $f$
     BEGIN
       IF NEW.diameter_rata_cm IS NOT NULL THEN
         NEW.sortimen := CASE WHEN NEW.diameter_rata_cm <= 19 THEN 'KBK' WHEN NEW.diameter_rata_cm <= 29 THEN 'KBS' ELSE 'KB' END;
       END IF;
       RETURN NEW;
     END $f$",
    "DROP TRIGGER IF EXISTS trg_lhp_sortimen ON t_lhp_batang",
    "CREATE TRIGGER trg_lhp_sortimen BEFORE INSERT OR UPDATE OF diameter_rata_cm, sortimen ON t_lhp_batang
       FOR EACH ROW EXECUTE FUNCTION sipuhh_lhp_sortimen()",
    // rapikan data lama (idempoten: hanya baris yang berbeda)
    "UPDATE t_lhp_batang SET sortimen = CASE WHEN diameter_rata_cm <= 19 THEN 'KBK' WHEN diameter_rata_cm <= 29 THEN 'KBS' ELSE 'KB' END
      WHERE diameter_rata_cm IS NOT NULL
        AND sortimen IS DISTINCT FROM CASE WHEN diameter_rata_cm <= 19 THEN 'KBK' WHEN diameter_rata_cm <= 29 THEN 'KBS' ELSE 'KB' END",
    // trigger di atas mencari id_batang = x OR UPPER(id_batang) = UPPER(x): tanpa indeks ini setiap batang LHP membaca seluruh Buku Ukur
    "CREATE INDEX IF NOT EXISTS ix_buku_ukur_id_batang_upper ON t_buku_ukur (UPPER(id_batang))",
    // status_lhp Pengukuran selalu mengikuti LHP, apa pun jalur input LHP-nya (dulu input LHP
    // manual/batch tidak menandai pengukurannya → batang tampil 'belum LHP' padahal ada di LHP & stok).
    "CREATE OR REPLACE FUNCTION sipuhh_lhp_sinkron_ukur() RETURNS trigger LANGUAGE plpgsql AS $f$
     BEGIN
       IF NEW.status_baris <> 'VOID' THEN
         UPDATE t_lhc_pengukuran SET status_lhp = 'SUDAH_LHP',
                id_lhp_kayu = COALESCE(id_lhp_kayu, NEW.id_kayu), tgl_lhp = COALESCE(tgl_lhp, NEW.tanggal_lhp)
          WHERE (id_kayu = NEW.id_kayu OR id_barcode = NEW.id_barcode) AND status_lhp IS DISTINCT FROM 'SUDAH_LHP';
       ELSIF TG_OP = 'UPDATE' AND OLD.status_baris <> 'VOID' THEN
         UPDATE t_lhc_pengukuran p SET status_lhp = 'BELUM_LHP', id_lhp_kayu = NULL, tgl_lhp = NULL
          WHERE (p.id_kayu = NEW.id_kayu OR p.id_barcode = NEW.id_barcode) AND p.status_lhp = 'SUDAH_LHP'
            AND NOT EXISTS (SELECT 1 FROM t_lhp_batang l WHERE l.status_baris <> 'VOID' AND l.id_kayu <> NEW.id_kayu
                              AND (l.id_kayu = p.id_kayu OR l.id_barcode = p.id_barcode));
       END IF;
       RETURN NULL;
     END $f$",
    "DROP TRIGGER IF EXISTS trg_lhp_sinkron_ukur ON t_lhp_batang",
    "CREATE TRIGGER trg_lhp_sinkron_ukur AFTER INSERT OR UPDATE OF status_baris ON t_lhp_batang
       FOR EACH ROW EXECUTE FUNCTION sipuhh_lhp_sinkron_ukur()",
    // pengukuran yang diinput SETELAH batangnya ada di LHP
    "CREATE OR REPLACE FUNCTION sipuhh_ukur_ikut_lhp() RETURNS trigger LANGUAGE plpgsql AS $f$
     DECLARE l record;
     BEGIN
       SELECT id_kayu, tanggal_lhp INTO l FROM t_lhp_batang
        WHERE status_baris <> 'VOID' AND (id_kayu = NEW.id_kayu OR id_barcode = NEW.id_barcode) LIMIT 1;
       IF FOUND THEN
         NEW.status_lhp := 'SUDAH_LHP';
         NEW.id_lhp_kayu := COALESCE(NEW.id_lhp_kayu, l.id_kayu);
         NEW.tgl_lhp := COALESCE(NEW.tgl_lhp, l.tanggal_lhp);
       END IF;
       RETURN NEW;
     END $f$",
    "DROP TRIGGER IF EXISTS trg_ukur_ikut_lhp ON t_lhc_pengukuran",
    "CREATE TRIGGER trg_ukur_ikut_lhp BEFORE INSERT ON t_lhc_pengukuran FOR EACH ROW EXECUTE FUNCTION sipuhh_ukur_ikut_lhp()",
    // perbaiki data lama yang terlanjur tidak sinkron (idempoten, hanya baris yang berbeda)
    "UPDATE t_lhc_pengukuran p SET status_lhp = 'SUDAH_LHP',
            id_lhp_kayu = COALESCE(p.id_lhp_kayu, l.id_kayu), tgl_lhp = COALESCE(p.tgl_lhp, l.tanggal_lhp)
       FROM t_lhp_batang l
      WHERE l.status_baris <> 'VOID' AND (l.id_kayu = p.id_kayu OR l.id_barcode = p.id_barcode)
        AND p.status_lhp IS DISTINCT FROM 'SUDAH_LHP'",
    // Angka stok/volume tak boleh negatif atau NaN, apa pun jalur tulisnya (layar, unggah Excel, plugin).
    // Dipasang sekali per kolom, dan hanya bila data lama sudah bersih: kalau tidak, mengubah baris lama
    // akan ditolak. Gagal tidak fatal (dicoba lagi saat server mulai berikutnya).
    "DO $$
     DECLARE r RECORD; ada BOOLEAN;
     BEGIN
       PERFORM set_config('lock_timeout', '5s', true); -- jangan menahan antrean bila tabel sedang dipakai
       FOR r IN SELECT * FROM (VALUES
         ('t_lhp_batang','volume_m3',1e9), ('t_lhp_batang','panjang_m',1e9), ('t_lhp_batang','diameter_rata_cm',1e9),
         ('t_lhc_pengukuran','volume_m3',1e9), ('t_lhc_pengukuran','panjang_m',1e9), ('t_lhc_pengukuran','diameter_rata_cm',1e9),
         ('t_bucking','volume_m3',1e9), ('t_bucking','panjang_m',1e9), ('t_bucking','diameter_rata_cm',1e9),
         ('t_penjualan','volume_jual',1e9),
         ('t_stapel_meter','volume_konversi',1e9), ('t_stapel_meter','konversi',1e9),
         ('t_stapel_meter_lhp','total_volume',1e9), ('t_penjualan_stapel','volume',1e9),
         ('t_dkds_item','volume_m3',1e9), ('t_dkds_item','berat_ton',1e9), ('t_dkds_item','jumlah_keping',1e6),
         ('t_produksi_hasil','volume_olahan_m3',1e9), ('t_produksi_hasil','berat_ton',1e9), ('t_produksi_hasil','jumlah_keping',1e6),
         ('t_penjualan_olahan','volume_m3',1e9), ('t_penjualan_olahan','berat_ton',1e9), ('t_penjualan_olahan','harga_satuan',1e15),
         ('t_penjualan_olahan_item','volume_m3',1e9), ('t_penjualan_olahan_item','berat_ton',1e9), ('t_penjualan_olahan_item','jumlah_keping',1e6),
         ('t_penjualan_olahan_po','volume_m3',1e9)) AS x(tabel, kolom, maks)
       LOOP
         BEGIN
           CONTINUE WHEN NOT EXISTS (SELECT 1 FROM information_schema.columns
                                      WHERE table_schema='public' AND table_name=r.tabel AND column_name=r.kolom)
             OR EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = to_regclass(r.tabel)
                                      AND conname = 'ck_wajar_' || r.tabel || '_' || r.kolom);
           -- NaN di PostgreSQL lebih besar dari semua angka, jadi batas atas sekaligus menolaknya
           EXECUTE format('SELECT EXISTS (SELECT 1 FROM %I WHERE NOT (%I >= 0 AND %I <= %s))', r.tabel, r.kolom, r.kolom, r.maks) INTO ada;
           IF ada THEN
             RAISE WARNING 'ck_wajar %.%: data lama belum bersih', r.tabel, r.kolom;
             CONTINUE;
           END IF;
           EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I CHECK (%I >= 0 AND %I <= %s)',
                          r.tabel, 'ck_wajar_' || r.tabel || '_' || r.kolom, r.kolom, r.kolom, r.maks);
         EXCEPTION WHEN OTHERS THEN
           RAISE WARNING 'ck_wajar %.%: %', r.tabel, r.kolom, SQLERRM;
         END;
       END LOOP;
       -- tanggal 'infinity' atau di luar jangkauan membuat setiap pembaca baris itu gagal
       FOR r IN SELECT c.table_name AS tabel, c.column_name AS kolom FROM information_schema.columns c
                  JOIN information_schema.tables t ON t.table_schema=c.table_schema AND t.table_name=c.table_name
                 WHERE c.table_schema='public' AND c.data_type='date' AND t.table_type='BASE TABLE' AND c.table_name ~ '^[mt]_'
       LOOP
         BEGIN
           CONTINUE WHEN EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = to_regclass(quote_ident(r.tabel))
                                    AND conname = left('ck_tgl_' || r.tabel || '_' || r.kolom, 63));
           EXECUTE format('SELECT EXISTS (SELECT 1 FROM %I WHERE NOT (%I BETWEEN ''1900-01-01'' AND ''2200-12-31''))', r.tabel, r.kolom) INTO ada;
           CONTINUE WHEN ada;
           EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I CHECK (%I BETWEEN ''1900-01-01'' AND ''2200-12-31'')',
                          r.tabel, left('ck_tgl_' || r.tabel || '_' || r.kolom, 63), r.kolom);
         EXCEPTION WHEN OTHERS THEN
           RAISE WARNING 'ck_tgl %.%: %', r.tabel, r.kolom, SQLERRM;
         END;
       END LOOP;
     END $$",
    // Supabase Advisor: "Function Search Path Mutable" (fungsi trigger aplikasi) dan "SECURITY DEFINER
    // Function" (rls_auto_enable buatan Supabase, bisa dipanggil anon/authenticated lewat REST RPC).
    // Fungsi trigger tetap jalan: hak EXECUTE tak diperiksa untuk trigger/event trigger.
    "DO $$ DECLARE f record; BEGIN
       FOR f IN SELECT p.oid::regprocedure AS sig FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
                WHERE n.nspname = 'public' AND (p.proname LIKE 'sipuhh\\_%' OR p.proname = 'fn_set_updated_at')
                  AND NOT EXISTS (SELECT 1 FROM unnest(COALESCE(p.proconfig, '{}')) c WHERE c LIKE 'search_path=%')
       LOOP
         BEGIN
           EXECUTE format('ALTER FUNCTION %s SET search_path = public, pg_temp', f.sig);
         EXCEPTION WHEN OTHERS THEN RAISE WARNING 'search_path %: %', f.sig, SQLERRM;
         END;
       END LOOP;
       IF to_regprocedure('public.rls_auto_enable()') IS NOT NULL THEN
         BEGIN
           REVOKE EXECUTE ON FUNCTION public.rls_auto_enable() FROM PUBLIC;
           IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
             REVOKE EXECUTE ON FUNCTION public.rls_auto_enable() FROM anon, authenticated;
           END IF;
         EXCEPTION WHEN OTHERS THEN RAISE WARNING 'rls_auto_enable: %', SQLERRM;
         END;
       END IF;
       -- \"Duplicate Index\": ux_klaim_id_kayu (migrasi 0035) = constraint UNIQUE t_klaim_penarikan_id_kayu_key
       IF to_regclass('public.ux_klaim_id_kayu') IS NOT NULL
          AND to_regclass('public.t_klaim_penarikan_id_kayu_key') IS NOT NULL THEN
         DROP INDEX public.ux_klaim_id_kayu;
       END IF;
     END $$",
];

// Dipisah dari `SQL`: gagal tetap (akun DB tanpa hak CREATE ROLE) dulu membuat seluruh skema
// dijalankan ulang di setiap permintaan (akses_user/semua_alur), mengunci tabel & menghabiskan pool.
pub const SQL_ASISTEN: &str =
    // Role baca-saja untuk SQL Asisten AI (asisten.rs `baca`): SELECT umum, tanpa tabel rahasia.
    // Tanpa hak CREATE ROLE/GRANT, blok ini tidak berbuat apa-apa dan asisten menolak jalan.
    "DO $$
    DECLARE t TEXT;
    DECLARE rahasia TEXT[] := ARRAY['m_user', 't_app_config', 'm_app_config', 'm_wa_config', 'm_email_config', 't_persetujuan', 't_remember_token', 'audit_log', 't_plugin_pengajuan', 't_plugin_pengajuan_baris'];
    BEGIN
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'asisten_baca') THEN
          CREATE ROLE asisten_baca NOLOGIN;
        END IF;
        GRANT USAGE ON SCHEMA public TO asisten_baca;
        GRANT SELECT ON ALL TABLES IN SCHEMA public TO asisten_baca;
        FOREACH t IN ARRAY rahasia LOOP
          IF to_regclass(t) IS NOT NULL THEN
            EXECUTE format('REVOKE ALL ON %I FROM asisten_baca', t);
          END IF;
        END LOOP;
        GRANT asisten_baca TO CURRENT_USER;
      EXCEPTION WHEN OTHERS THEN
        RAISE WARNING 'asisten_baca belum siap: %', SQLERRM;
        RAISE EXCEPTION 'asisten_baca belum siap';
      END;
      -- RLS di SEMUA tabel public: tanpa RLS, tabel terbuka lewat REST API Supabase (anon key).
      -- Aplikasi tersambung sebagai pemilik/postgres (melewati RLS), jadi tidak terpengaruh.
      -- asisten_baca TIDAK melewati RLS: tanpa policy ia melihat 0 baris (dulu jawaban asisten
      -- untuk t_lhp_batang/t_penjualan selalu kosong) → policy SELECT khusus role itu, kecuali
      -- tabel rahasia. Per tabel & tak fatal: tabel milik role lain cukup dilewati.
      -- pengaman: hanya tabel yang tetap terbaca aplikasi setelah RLS menyala (akun aplikasi
      -- pemiliknya, atau ber-BYPASSRLS/superuser) — selain itu menyalakan RLS = aplikasi lihat 0 baris
      FOR t IN SELECT c.relname FROM pg_class c
               WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r','p')
                 AND (pg_has_role(c.relowner, 'USAGE')
                      OR (SELECT rolbypassrls OR rolsuper FROM pg_roles WHERE rolname = current_user)) LOOP
        BEGIN
          EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
          IF NOT (t = ANY(rahasia)) AND NOT EXISTS (
               SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename=t AND policyname='asisten_baca_lihat') THEN
            EXECUTE format('CREATE POLICY asisten_baca_lihat ON %I FOR SELECT TO asisten_baca USING (true)', t);
          END IF;
        EXCEPTION WHEN OTHERS THEN
          RAISE WARNING 'RLS %: %', t, SQLERRM;
        END;
      END LOOP;
    END $$";

static SIAP: AtomicBool = AtomicBool::new(false);
static ASISTEN: AtomicBool = AtomicBool::new(false);
// satu pelari saja: permintaan serentak saat mulai tidak ikut menjalankan DDL bersamaan
static KUNCI: std::sync::LazyLock<tokio::sync::Mutex<()>> = std::sync::LazyLock::new(|| tokio::sync::Mutex::new(()));

/// Jalankan skema sekali per proses (pernyataan satu per satu: `ALTER TYPE … ADD VALUE` tidak boleh
/// dipakai dalam transaksi yang sama dengan pemakaiannya).
/// Role baca asisten sudah terpasang (lihat entri `asisten_baca` di `SQL`).
pub fn siap() -> bool {
    ASISTEN.load(Ordering::Relaxed)
}

/// Percobaan gagal terakhir: tanpa jeda, setiap pemanggil (27 handler) mengulang ~49 DDL di belakang satu kunci.
static GAGAL_PADA: std::sync::Mutex<Option<std::time::Instant>> = std::sync::Mutex::new(None);
const JEDA_ULANG: std::time::Duration = std::time::Duration::from_secs(300);

fn masih_jeda(gagal_pada: Option<std::time::Instant>) -> bool {
    gagal_pada.is_some_and(|t| t.elapsed() < JEDA_ULANG)
}

fn perlu_jalan() -> bool {
    !SIAP.load(Ordering::Relaxed)
        && !crate::db::skema_dikelola_server()
        && !masih_jeda(GAGAL_PADA.lock().ok().and_then(|g| *g))
}

pub async fn pastikan(pool: &PgPool) {
    if !perlu_jalan() {
        return;
    }
    let _k = KUNCI.lock().await;
    // yang menunggu kunci tidak mengulang percobaan yang baru saja gagal
    if !perlu_jalan() {
        return;
    }
    let mut gagal = false;
    // Jalur cepat: semua pernyataan dalam SATU perjalanan (basis data jauh; biasanya semuanya sudah
    // terpasang dan hanya no-op IF NOT EXISTS). Satu pesan simple-query = satu transaksi implisit,
    // jadi bila satu gagal semuanya batal dan diulang satu per satu seperti dulu (galat per pernyataan).
    // Kunci semua tabel ditahan sampai batch selesai: jangan menunggu tabel yang sedang dipakai
    // (m_user ikut terkunci = login tertahan); kehabisan waktu = pindah ke jalur satu per satu.
    let batch = format!("SELECT set_config('lock_timeout', '2s', true);\n{}", SQL.join(";\n"));
    let cepat = sqlx::raw_sql(&batch).execute(pool).await.is_ok();
    let satu_per_satu: &[&str] = if cepat { &[] } else { SQL };
    for q in satu_per_satu {
        if let Err(e) = sqlx::raw_sql(q).execute(pool).await {
            gagal = true;
            crate::db::catat_galat(&format!("skema 0064: {e}"));
            // koneksi putus: pernyataan berikutnya pasti gagal juga
            if crate::db::galat_koneksi(&e) {
                break;
            }
        }
    }
    if gagal {
        if let Ok(mut g) = GAGAL_PADA.lock() {
            *g = Some(std::time::Instant::now());
        }
    } else {
        // role asisten dicoba sekali per proses: gagal = hak DB kurang, mengulang tak menolong
        match sqlx::raw_sql(SQL_ASISTEN).execute(pool).await {
            Ok(_) => ASISTEN.store(true, Ordering::Relaxed),
            Err(e) => crate::db::catat_galat(&format!("skema 0064: {e}")),
        }
        SIAP.store(true, Ordering::Relaxed);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{Duration, Instant};

    #[test]
    fn gagal_baru_ditunda_gagal_lama_dicoba_lagi() {
        assert!(!masih_jeda(None));
        assert!(masih_jeda(Some(Instant::now())));
        let lama = Instant::now().checked_sub(JEDA_ULANG + Duration::from_secs(1));
        if let Some(t) = lama {
            assert!(!masih_jeda(Some(t)));
        }
    }
}
