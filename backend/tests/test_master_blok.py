"""Master Blok RKT: validasi input, duplikat tak peka huruf, dan kueri daftar satu kali."""
import pytest

import routes.master as m


@pytest.fixture
def izin(monkeypatch):
    monkeypatch.setattr("utils.permission.has_permission", lambda role, fitur: True)


@pytest.mark.parametrize("v,hasil", [
    (None, None), ("", None), ("   ", None),
    ("12,5", 12.5), ("3", 3.0), (0, 0.0),
])
def test_luas_valid(v, hasil):
    assert m._luas_blok(v) == hasil


@pytest.mark.parametrize("v", ["abc", "-1", "nan", "inf", "1e999"])
def test_luas_tidak_valid(v):
    with pytest.raises(ValueError):
        m._luas_blok(v)


def test_tambah_blok_luas_kosong_tidak_ke_db(client, auth_header, monkeypatch, izin):
    """Dulu luas '' dikirim ke kolom NUMERIC dan gagal; sekarang jadi NULL."""
    dikirim = {}
    monkeypatch.setattr(m, "query", lambda *a, **k: None)
    monkeypatch.setattr(m, "execute_returning", lambda sql, p: dikirim.setdefault("p", p) or {"kode_blok": p[0]})
    r = client.post("/api/master/blok", json={"kode_blok": " X-1 ", "nama_blok": "Blok X",
                                             "luas_ha": "", "jenis_hutan": "THPB"},
                    headers=auth_header("operator"))
    assert r.status_code == 201
    assert dikirim["p"][0] == "X-1" and dikirim["p"][3] is None


def test_tambah_blok_duplikat_tak_peka_huruf(client, auth_header, monkeypatch, izin):
    monkeypatch.setattr(m, "query", lambda sql, p=None, one=False: {"x": 1} if "LOWER(kode_blok)" in sql else None)
    r = client.post("/api/master/blok", json={"kode_blok": "thpb-x", "nama_blok": "Blok"},
                    headers=auth_header("operator"))
    assert r.status_code == 409


def test_tambah_blok_jenis_tak_dikenal_ditolak(client, auth_header, monkeypatch, izin):
    monkeypatch.setattr(m, "query", lambda *a, **k: None)
    r = client.post("/api/master/blok", json={"kode_blok": "A", "nama_blok": "B", "jenis_hutan": "XYZ"},
                    headers=auth_header("operator"))
    assert r.status_code == 400


def test_edit_status_bisa_dinonaktifkan(client, auth_header, monkeypatch, izin):
    tercatat = []
    monkeypatch.setattr(m, "query", lambda *a, **k: {"x": 1})
    monkeypatch.setattr(m, "execute", lambda sql, vals=None: tercatat.append((sql, vals)))
    r = client.put("/api/master/blok/A-1", json={"status": "Nonaktif"}, headers=auth_header("operator"))
    assert r.status_code == 200
    assert "status=%s" in tercatat[0][0] and tercatat[0][1] == ["Nonaktif", "A-1"]


def test_edit_status_di_luar_enum_ditolak(client, auth_header, monkeypatch, izin):
    monkeypatch.setattr(m, "query", lambda *a, **k: {"x": 1})
    r = client.put("/api/master/blok/A-1", json={"status": "Hapus"}, headers=auth_header("operator"))
    assert r.status_code == 400


def test_edit_nama_kosong_ditolak(client, auth_header, monkeypatch, izin):
    monkeypatch.setattr(m, "query", lambda *a, **k: {"x": 1})
    r = client.put("/api/master/blok/A-1", json={"nama_blok": "   "}, headers=auth_header("operator"))
    assert r.status_code == 400


def test_daftar_blok_satu_kueri(client, auth_header, monkeypatch, izin):
    panggilan = []
    def fake(sql, p=None, one=False):
        panggilan.append(sql)
        return [{"kode_blok": "A", "lhc_total": 0}, {"kode_blok": "B", "lhc_total": 0}]
    monkeypatch.setattr(m, "query", fake)
    r = client.get("/api/master/blok", headers=auth_header("viewer"))
    assert r.status_code == 200
    assert len(panggilan) == 1, "daftar blok harus satu kueri, bukan satu per baris"


@pytest.mark.parametrize("kode,tahun", [
    ("THPB-KUKAR-RKT 2026", "2026"),
    ("THPB-KUKAR-RKT-2025", "2025"),
    ("THPB-KUKAR-RKT-CO 2025", "2026"),   # carry over → tahun berikutnya
    ("THPB-KUKAR-RKT-CO-2024", "2025"),
    ("TPTJ-KUKAR-RKT 2024", "2024"),
])
def test_tahun_blok(kode, tahun):
    assert m._tahun_blok(kode) == tahun


def test_jenis_blok():
    assert m._jenis_blok("TPTJ-KUKAR-RKT 2026") == "TPTJ"
    assert m._jenis_blok("BLOK-X") == "THPB"


def test_sync_blok_baca_semua_sumber(client, auth_header, monkeypatch, izin):
    """Blok yang hanya ada di LHC (belum diukur) juga ikut masuk master."""
    kueri, ditulis = {}, []
    def q(sql, p=None, one=False):
        kueri["sql"] = sql
        return [{"kode_blok": "TPTJ-KUKAR-RKT 2026"}]
    monkeypatch.setattr(m, "query", q)
    monkeypatch.setattr(m, "execute", lambda sql, p: ditulis.append(p))
    r = client.post("/api/master/blok/sync", headers=auth_header("operator"))
    assert r.status_code == 200 and r.get_json()["jumlah"] == 1
    for t in ("t_lhc ", "t_lhc_pengukuran", "t_lhp_batang", "m_rencana_operasional"):
        assert f"FROM {t.strip()}" in kueri["sql"]
    assert "LOWER(b.kode_blok)=LOWER(s.kode_blok)" in kueri["sql"]
    assert ditulis == [("TPTJ-KUKAR-RKT 2026", "TPTJ-KUKAR-RKT 2026", "2026", "TPTJ")]
