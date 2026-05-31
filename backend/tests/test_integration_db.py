"""
Integration test yang butuh PostgreSQL nyata.
AUTO-SKIP kecuali env TEST_DATABASE_URL di-set (jangan arahkan ke DB produksi —
test ini read-only, tapi tetap pakai DB khusus test).

    TEST_DATABASE_URL=postgresql://... pytest tests/test_integration_db.py
"""
import os
import pytest

TEST_DB = os.environ.get("TEST_DATABASE_URL")
pytestmark = pytest.mark.skipif(
    not TEST_DB, reason="set TEST_DATABASE_URL untuk menjalankan integration test DB"
)


@pytest.fixture()
def conn():
    import psycopg2
    c = psycopg2.connect(TEST_DB)
    yield c
    c.close()


def test_double_sell_unique_index_present(conn):
    """
    Guard double-sell penjualan (migration 0002) = UNIQUE partial index.
    Tanpa index ini, batang/potongan yang sama bisa terjual dua kali.
    """
    cur = conn.cursor()
    cur.execute(
        "SELECT indexname FROM pg_indexes "
        "WHERE tablename = 't_penjualan' "
        "AND indexname IN ('uq_penjualan_id_kayu_lhp', 'uq_penjualan_id_kayu_bck')"
    )
    found = {r[0] for r in cur.fetchall()}
    assert "uq_penjualan_id_kayu_lhp" in found, "index unique batang utuh hilang"
    assert "uq_penjualan_id_kayu_bck" in found, "index unique potongan bucking hilang"


def test_core_tables_exist(conn):
    cur = conn.cursor()
    cur.execute("SELECT table_name FROM information_schema.tables WHERE table_schema='public'")
    tables = {r[0] for r in cur.fetchall()}
    for t in ("m_user", "t_lhp_batang", "t_penjualan", "t_bucking"):
        assert t in tables, f"tabel inti {t} tidak ada"
