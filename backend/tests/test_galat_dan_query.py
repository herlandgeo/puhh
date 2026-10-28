"""Pesan galat ramah pengguna + penjaga Query Editor (tanpa DB)."""
import psycopg2
import pytest

from routes.admin import _safe_sql, _bersihkan_sql
from utils.galat import alasan, ramah


class _PgGalat(psycopg2.Error):
    def __init__(self, kode):
        super().__init__("detail internal: relation t_x violates ...")
        self._kode = kode

    @property
    def pgcode(self):
        return self._kode


def test_galat_pg_tidak_membocorkan_teks_asli():
    teks = ramah(_PgGalat("23505"), "Gagal menyimpan")
    assert teks == "Gagal menyimpan. Data yang sama sudah ada."
    assert "relation" not in teks


def test_galat_pg_tak_dikenal_generik():
    assert "relation" not in alasan(_PgGalat("XX000"))


def test_valueerror_validasi_diteruskan():
    assert alasan(ValueError("Bulan harus 1-12")) == "Bulan harus 1-12"


def test_valueerror_bawaan_python_diganti():
    assert "invalid literal" not in alasan(ValueError("invalid literal for int() with base 10: 'x'"))


def test_galat_tak_terduga_tak_menyebut_kelas():
    teks = ramah(KeyError("rahasia"), "Gagal generate BAP")
    assert "KeyError" not in teks and "rahasia" not in teks
    assert teks.startswith("Gagal generate BAP. ")


def test_filenotfound_tanpa_jalur():
    assert "C:" not in alasan(FileNotFoundError("C:/app/templates/x.docx"))


@pytest.mark.parametrize("sql", [
    "SELECT 1",
    "select * from t_lhp_batang where jenis like '%meranti%'",
    "SELECT current_user",
])
def test_select_biasa_lolos(sql):
    assert _safe_sql(sql) is None


@pytest.mark.parametrize("sql", [
    "SELECT pg_sleep(9999)",
    "SELECT pg_terminate_backend(1)",
    "SELECT * INTO baru FROM t_lhc",
    "SELECT 1; DROP TABLE t_lhc",
    "SELECT set_config('a','b',false)",
    "SELECT nextval('t_lhc_id_seq')",
    "SELECT pg_read_file('/etc/passwd')",
    "DELETE FROM t_lhc",
    "",
])
def test_sql_berbahaya_ditolak(sql):
    assert _safe_sql(_bersihkan_sql(sql)) is not None


def test_titik_koma_penutup_dibuang():
    sql = _bersihkan_sql("SELECT 1;  ")
    assert sql == "SELECT 1" and _safe_sql(sql) is None
