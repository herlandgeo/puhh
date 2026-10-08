"""Trigger audit: catat nilai sebelum & sesudah pada setiap ubah/hapus

Pencatatan di sisi aplikasi hanya terpasang di enam tempat, sehingga 72
endpoint pengubah data lain tidak menyimpan nilai lamanya — justru itu yang
dicari saat ada selisih data. Trigger ini menangkapnya di lapisan basis data,
jadi perubahan lewat jalur mana pun (termasuk skrip perbaikan data dan Query
Editor) tetap berjejak.

Catatan rancangan:
  · hanya UPDATE dan DELETE. INSERT tidak dicatat supaya unggahan massal
    (LHC bisa ratusan ribu baris) tidak menggandakan isi basis data.
  · kolom berisi kata sandi, token, dan hash dibuang sebelum disimpan.
  · UPDATE yang tidak mengubah nilai apa pun dilewati.
  · tabel bervolume besar menyimpan ringkasan kolom kunci saja, bukan
    seluruh baris.
  · user_id diambil dari setelan sesi `sipuhh.user_id` yang dipasang aplikasi
    (lihat database.py); bernilai kosong untuk perubahan dari luar aplikasi.

Revision ID: 0046
Revises: 0045
Create Date: 2026-10-08
"""
from typing import Sequence, Union
from alembic import op

revision: str = "0046"
down_revision: Union[str, None] = "0045"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

# tabel : kolom kunci (dipakai sebagai record_id)
TABEL_PENUH = {
    "t_lhp_batang":              "id_kayu",
    "t_bucking":                 "id_potongan",
    "t_penjualan":               "id",
    "t_penjualan_stapel":        "id",
    "t_stapel_meter":            "id",
    "t_stapel_meter_lhp":        "id",
    "t_berita_acara":            "id",
    "t_ba_detail":               "id",
    "t_penarikan_kayu":          "id",
    "t_klaim_penarikan":         "id",
    "t_tidak_diukur":            "id",
    "t_produksi":                "id",
    "t_produksi_hasil":          "id",
    "t_produksi_bahan":          "id",
    "t_penjualan_olahan":        "id",
    "t_penjualan_olahan_item":   "id",
    "t_dkds":                    "id",
    "t_dkds_item":               "id",
    "t_laporan_harian":          "id",
    "t_buku_ukur":               "id",
    "t_lapor_sipashut":          "id",
    "t_realisasi_luas_petak":    "id",
    "m_user":                    "id",
    "m_pembeli":                 "kode_pembeli",
    "m_blok_rkt":                "kode_blok",
    "m_jenis_kayu":              "kode_jenis",
    "m_tarif_psdh_dr":           "id",
    "m_petugas":                 "id",
    "m_tpk":                     "kode_tpk",
    "m_tpn":                     "kode_tpn",
    "m_kontraktor":              "kode_kontraktor",
    "m_customer":                "id",
    "m_customer_po":             "id",
    "m_customer_perpanjangan":   "id",
    "m_customer_lokasi":         "id",
    "m_luas_petak":              "id",
    "m_rencana_operasional":     "id",
    "m_role_permission":         "feature_key",
    "m_app_config":              "key",
}

# tabel besar: hanya kolom kunci yang disimpan supaya audit tidak membengkak
TABEL_RINGKAS = {
    "t_lhc":             ("id", "id_barcode,kode_blok,petak,no_pohon,jenis,volume_m3"),
    "t_lhc_pengukuran":  ("id", "id_kayu,id_barcode,kode_blok,petak,volume_m3,status_lhp"),
}

FUNGSI = """
CREATE OR REPLACE FUNCTION sipuhh_audit_baris() RETURNS trigger
LANGUAGE plpgsql AS $fn$
DECLARE
    lama jsonb;
    baru jsonb;
    ringkas text[];
    kolom text;
    kunci text;
    uid integer;
    rahasia text[] := ARRAY['password', 'password_hash', 'token', 'github_token',
                            'secret', 'validator', 'validator_hash', 'smtp_password',
                            'remember_token'];
BEGIN
    IF TG_OP = 'DELETE' THEN
        lama := to_jsonb(OLD);
    ELSE
        lama := to_jsonb(OLD);
        baru := to_jsonb(NEW);
    END IF;

    FOREACH kolom IN ARRAY rahasia LOOP
        lama := lama - kolom;
        baru := baru - kolom;
    END LOOP;

    IF TG_OP = 'UPDATE' AND lama IS NOT DISTINCT FROM baru THEN
        RETURN NEW;                       -- tidak ada yang berubah
    END IF;

    kunci := lama ->> TG_ARGV[0];

    -- TG_ARGV[1] (opsional) = daftar kolom yang disimpan untuk tabel besar
    IF TG_NARGS > 1 AND TG_ARGV[1] <> '' THEN
        ringkas := string_to_array(TG_ARGV[1], ',');
        SELECT jsonb_object_agg(k, v) INTO lama
          FROM jsonb_each(lama) AS t(k, v) WHERE k = ANY(ringkas);
        IF baru IS NOT NULL THEN
            SELECT jsonb_object_agg(k, v) INTO baru
              FROM jsonb_each(baru) AS t(k, v) WHERE k = ANY(ringkas);
        END IF;
    END IF;

    uid := NULLIF(current_setting('sipuhh.user_id', true), '')::integer;

    INSERT INTO audit_log(tabel, record_id, aksi, data_lama, data_baru, user_id)
    VALUES (TG_TABLE_NAME, kunci, TG_OP, lama, baru, uid);

    RETURN COALESCE(NEW, OLD);
EXCEPTION WHEN OTHERS THEN
    -- jejak audit tidak boleh menggagalkan transaksi pengguna
    RETURN COALESCE(NEW, OLD);
END;
$fn$;
"""


def _pasang(tabel, kunci, ringkas=""):
    arg = f"'{kunci}'" + (f", '{ringkas}'" if ringkas else "")
    return f"""
        DROP TRIGGER IF EXISTS trg_audit_{tabel} ON {tabel};
        CREATE TRIGGER trg_audit_{tabel}
            AFTER UPDATE OR DELETE ON {tabel}
            FOR EACH ROW EXECUTE FUNCTION sipuhh_audit_baris({arg});
    """


def upgrade() -> None:
    op.execute(FUNGSI)
    for tabel, kunci in TABEL_PENUH.items():
        op.execute(f"""
            DO $$ BEGIN
                IF EXISTS (SELECT 1 FROM information_schema.tables
                           WHERE table_schema='public' AND table_name='{tabel}') THEN
                    EXECUTE $t${_pasang(tabel, kunci)}$t$;
                END IF;
            END $$;
        """)
    for tabel, (kunci, kolom) in TABEL_RINGKAS.items():
        op.execute(f"""
            DO $$ BEGIN
                IF EXISTS (SELECT 1 FROM information_schema.tables
                           WHERE table_schema='public' AND table_name='{tabel}') THEN
                    EXECUTE $t${_pasang(tabel, kunci, kolom)}$t$;
                END IF;
            END $$;
        """)
    op.execute("CREATE INDEX IF NOT EXISTS ix_audit_log_tabel_record "
               "ON audit_log(tabel, record_id)")
    op.execute("CREATE INDEX IF NOT EXISTS ix_audit_log_created ON audit_log(created_at DESC)")


def downgrade() -> None:
    for tabel in list(TABEL_PENUH) + list(TABEL_RINGKAS):
        op.execute(f"DROP TRIGGER IF EXISTS trg_audit_{tabel} ON {tabel}")
    op.execute("DROP FUNCTION IF EXISTS sipuhh_audit_baris()")
    op.execute("DROP INDEX IF EXISTS ix_audit_log_tabel_record")
    op.execute("DROP INDEX IF EXISTS ix_audit_log_created")
