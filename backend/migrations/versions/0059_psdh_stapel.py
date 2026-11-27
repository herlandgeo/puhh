"""Tarif & pembayaran PSDH/DR kayu stapel per No. LHP stapel

Kayu stapel (`t_stapel_meter_lhp`) tidak punya barcode batang, jadi billing/NTPN-nya tidak bisa
memakai `t_dr_psdh` (FK ke `t_lhp_batang.id_barcode`). Satu baris per No. LHP stapel: tarif satuan
(PSDH Rp/m³, DR per m³ IDR|USD + kurs) dan kode billing/NTPN/tanggal bayar PSDH & DR.
Rust (`lap_psdh_stapel.rs`) juga membuat tabel ini bila belum ada (tanpa trigger audit).

Revision ID: 0059
Revises: 0058
Create Date: 2026-11-11
"""
from typing import Sequence, Union
from alembic import op

revision: str = "0059"
down_revision: Union[str, None] = "0058"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

SQL_NAIK = [
    """CREATE TABLE IF NOT EXISTS t_psdh_stapel (
        id                 SERIAL PRIMARY KEY,
        no_lhp             VARCHAR(100)  NOT NULL UNIQUE,
        psdh_rp            NUMERIC(14,2) CHECK (psdh_rp IS NULL OR psdh_rp >= 0),
        dr_nilai           NUMERIC(14,2) CHECK (dr_nilai IS NULL OR dr_nilai >= 0),
        dr_mata_uang       VARCHAR(3)    NOT NULL DEFAULT 'IDR' CHECK (dr_mata_uang IN ('IDR','USD')),
        kurs_usd           NUMERIC(12,2) CHECK (kurs_usd IS NULL OR kurs_usd > 0),
        kode_billing_psdh  VARCHAR(50),
        ntpn_psdh          VARCHAR(50),
        tanggal_psdh       DATE,
        kode_billing_dr    VARCHAR(50),
        ntpn_dr            VARCHAR(50),
        tanggal_dr         DATE,
        updated_by         VARCHAR(100),
        created_at         TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
        updated_at         TIMESTAMPTZ   NOT NULL DEFAULT NOW()
    )""",
    "DROP TRIGGER IF EXISTS trg_audit_t_psdh_stapel ON t_psdh_stapel",
    """CREATE TRIGGER trg_audit_t_psdh_stapel
         AFTER UPDATE OR DELETE ON t_psdh_stapel
         FOR EACH ROW EXECUTE FUNCTION sipuhh_audit_baris('id')""",
]

SQL_TURUN = [
    "DROP TABLE IF EXISTS t_psdh_stapel",
]


def upgrade() -> None:
    for sql in SQL_NAIK:
        op.execute(sql)


def downgrade() -> None:
    for sql in SQL_TURUN:
        op.execute(sql)
