-- Akun basis data khusus aplikasi desktop PUHH&IN (dipakai saat "Aktivasi perangkat").
-- Jalankan SEKALI sebagai pemilik basis data (Supabase: SQL Editor; DB uji: role pemilik sipuhh_uji
-- + superuser untuk CREATE ROLE). Aman diulang. Ganti GANTI_DENGAN_SANDI_KUAT dulu
-- (huruf + angka, >= 24 karakter; BUKAN sandi akun postgres).
--
-- Akibatnya akun ini:
--   BISA   : baca/tambah/ubah/hapus data di skema public (semua fitur aplikasi berjalan).
--   TIDAK  : membuat/mengubah/menghapus tabel, mematikan trigger audit, mengubah/menghapus audit_log.
-- Struktur (migrasi, skema_tambahan.rs) tetap dipasang server (HF) yang tersambung sebagai pemilik;
-- backend Rust melewati langkah itu bila nama akunnya diawali puhh_desktop (db::atur_akun_db).
-- Sambungan lewat pooler Supabase: user = puhh_desktop.<project-ref>.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'puhh_desktop') THEN
    CREATE ROLE puhh_desktop LOGIN NOINHERIT;
  END IF;
END $$;
ALTER ROLE puhh_desktop PASSWORD 'GANTI_DENGAN_SANDI_KUAT';

GRANT USAGE ON SCHEMA public TO puhh_desktop;
REVOKE CREATE ON SCHEMA public FROM puhh_desktop;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO puhh_desktop;
GRANT USAGE, SELECT, UPDATE ON ALL SEQUENCES IN SCHEMA public TO puhh_desktop;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO puhh_desktop;
-- tabel/urutan/fungsi yang nanti dibuat pemilik ikut terbuka untuk akun ini
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO puhh_desktop;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT, UPDATE ON SEQUENCES TO puhh_desktop;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO puhh_desktop;

-- Jejak audit hanya boleh bertambah (trigger audit tetap bisa INSERT).
REVOKE UPDATE, DELETE, TRUNCATE ON audit_log FROM puhh_desktop;

-- Semua tabel public memakai RLS tanpa policy (bawaan Supabase: API anon/authenticated tertutup).
-- Pemilik melewati RLS; akun ini tidak, jadi diberi BYPASSRLS. Bila pemilik tak berhak memberikannya,
-- dibuat policy "semua baris" khusus akun ini per tabel (tabel baru kelak perlu policy yang sama).
DO $$
DECLARE t record;
BEGIN
  BEGIN
    ALTER ROLE puhh_desktop BYPASSRLS;
  EXCEPTION WHEN insufficient_privilege THEN
    FOR t IN SELECT c.relname FROM pg_class c
              WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p') AND c.relrowsecurity LOOP
      EXECUTE format('DROP POLICY IF EXISTS puhh_desktop_semua ON public.%I', t.relname);
      EXECUTE format('CREATE POLICY puhh_desktop_semua ON public.%I FOR ALL TO puhh_desktop USING (true) WITH CHECK (true)', t.relname);
    END LOOP;
    RAISE NOTICE 'BYPASSRLS tidak diizinkan: policy puhh_desktop_semua dibuat per tabel.';
  END;
END $$;

-- Periksa (harapan: bisa_baca_lhp=true, bisa_buat_tabel=false, bisa_hapus_audit=false, bisa_matikan_trigger=false).
SELECT has_table_privilege('puhh_desktop', 'public.t_lhp_batang', 'SELECT')        AS bisa_baca_lhp,
       has_schema_privilege('puhh_desktop', 'public', 'CREATE')                    AS bisa_buat_tabel,
       has_table_privilege('puhh_desktop', 'public.audit_log', 'DELETE')           AS bisa_hapus_audit,
       pg_has_role('puhh_desktop', (SELECT pg_get_userbyid(relowner) FROM pg_class
                                     WHERE oid = 'public.t_lhp_batang'::regclass), 'MEMBER') AS bisa_matikan_trigger,
       (SELECT rolbypassrls FROM pg_roles WHERE rolname = 'puhh_desktop')          AS bypass_rls;
