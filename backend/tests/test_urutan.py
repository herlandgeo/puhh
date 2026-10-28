"""Urutan baku blok RKT & nomor LHP: ekspresi SQL, dan dipakai di Rekap Daftar LHP."""
import routes.lhp as lhp
from utils.urutan import sql_urut_blok, sql_urut_sortimen_lhp


def test_sortimen_lhp_urut_kb_kbs_kbk():
    sql = sql_urut_sortimen_lhp("x.no_lhp")
    # KBK/KBS harus dicek sebelum KB (awalan yang sama), KB lebih dulu dalam urutan hasil
    assert sql.index("LHP-KB/") < sql.index("LHP-KBS") < sql.index("LHP-KBK")
    assert "COALESCE(x.no_lhp, '')" in sql


def test_blok_dari_kode_dan_dari_kolom_tahun():
    assert "m.tahun_rkt" in sql_urut_blok("m.kode_blok", "m.tahun_rkt")
    assert "tahun_rkt" not in sql_urut_blok("kode_blok")
    assert " DESC, " in sql_urut_blok("kode_blok")


def test_rekap_daftar_lhp_urut_tanggal_asli(client, auth_header, monkeypatch):
    """Dulu ORDER BY memakai alias teks DD/MM/YYYY → 01/02 jatuh sebelum 02/01."""
    kueri = []
    def q(sql, p=None, one=False):
        kueri.append(sql)
        return None if one else []
    monkeypatch.setattr(lhp, "query", q)
    client.get("/api/lhp/export-rekap-daftar", headers=auth_header("operator"))
    sql = next(s for s in kueri if "FROM base" in s)
    assert "ORDER BY base.tanggal_lhp NULLS LAST" in sql
    assert "LHP-KBS" in sql and "base.no_lhp" in sql
