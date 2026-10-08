"""Trigger audit: tabel ringkas tetap menyimpan kolom yang berubah

Pada migrasi 0046, tabel bervolume besar (t_lhc, t_lhc_pengukuran) hanya
menyimpan kolom kunci. Akibatnya perubahan pada kolom di luar daftar itu —
misalnya TPn pada pengukuran — tercatat sebagai "tidak ada yang berubah",
justru menghilangkan informasi yang dicari.

Sekarang baris ringkas berisi kolom kunci DITAMBAH setiap kolom yang nilainya
benar-benar berubah, sehingga ukurannya tetap kecil tanpa kehilangan isi.

Revision ID: 0047
Revises: 0046
Create Date: 2026-10-08
"""
from typing import Sequence, Union
from alembic import op

revision: str = "0047"
down_revision: Union[str, None] = "0046"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

FUNGSI_BARU = """
CREATE OR REPLACE FUNCTION sipuhh_audit_baris() RETURNS trigger
LANGUAGE plpgsql AS $fn$
DECLARE
    lama jsonb;
    baru jsonb;
    simpan text[];
    kolom text;
    kunci text;
    uid integer;
    rahasia text[] := ARRAY['password', 'password_hash', 'token', 'github_token',
                            'secret', 'validator', 'validator_hash', 'smtp_password',
                            'remember_token'];
BEGIN
    lama := to_jsonb(OLD);
    IF TG_OP = 'UPDATE' THEN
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

    -- Tabel besar: kolom kunci + kolom yang nilainya berubah saja
    IF TG_NARGS > 1 AND TG_ARGV[1] <> '' THEN
        simpan := string_to_array(TG_ARGV[1], ',');
        IF baru IS NOT NULL THEN
            SELECT simpan || COALESCE(array_agg(k), ARRAY[]::text[])
              INTO simpan
              FROM jsonb_each(lama) AS t(k, v)
             WHERE baru -> k IS DISTINCT FROM v;
        END IF;

        SELECT jsonb_object_agg(k, v) INTO lama
          FROM jsonb_each(lama) AS t(k, v) WHERE k = ANY(simpan);
        IF baru IS NOT NULL THEN
            SELECT jsonb_object_agg(k, v) INTO baru
              FROM jsonb_each(baru) AS t(k, v) WHERE k = ANY(simpan);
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

FUNGSI_LAMA = FUNGSI_BARU.replace("""        simpan := string_to_array(TG_ARGV[1], ',');
        IF baru IS NOT NULL THEN
            SELECT simpan || COALESCE(array_agg(k), ARRAY[]::text[])
              INTO simpan
              FROM jsonb_each(lama) AS t(k, v)
             WHERE baru -> k IS DISTINCT FROM v;
        END IF;

""", "        simpan := string_to_array(TG_ARGV[1], ',');\n")


def upgrade() -> None:
    op.execute(FUNGSI_BARU)


def downgrade() -> None:
    op.execute(FUNGSI_LAMA)
