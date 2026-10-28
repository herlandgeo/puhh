"""Edit penjualan: volume_jual divalidasi (angka, > 0, tidak melebihi volume batang)."""
import pytest

import routes.penjualan as pj


def _pasang(monkeypatch, is_bucking=False, vol_batang=1.5):
    ada = {"id": 7, "id_kayu": "A1", "is_bucking": is_bucking, "volume_jual": 1.5}
    dipanggil = []

    def fake_query(sql, params=None, one=False):
        if "FROM t_penjualan" in sql:
            return ada
        if "FROM t_bucking" in sql or "FROM t_lhp_batang" in sql:
            return {"volume_m3": vol_batang}
        return None

    monkeypatch.setattr(pj, "query", fake_query)
    monkeypatch.setattr(pj, "execute", lambda sql, vals=None: dipanggil.append((sql, vals)))
    monkeypatch.setattr(pj, "audit", lambda *a, **k: None)
    return dipanggil


@pytest.mark.parametrize("vol", [0, -1, "abc", "nan", 1e12])
def test_volume_tidak_valid_ditolak(client, auth_header, monkeypatch, vol):
    dipanggil = _pasang(monkeypatch)
    r = client.put("/api/penjualan/7", json={"volume_jual": vol}, headers=auth_header("operator"))
    assert r.status_code == 400
    assert not dipanggil


def test_volume_melebihi_batang_ditolak(client, auth_header, monkeypatch):
    dipanggil = _pasang(monkeypatch, vol_batang=1.5)
    r = client.put("/api/penjualan/7", json={"volume_jual": 2.0}, headers=auth_header("operator"))
    assert r.status_code == 400
    assert "melebihi" in r.get_json()["error"]
    assert not dipanggil


def test_volume_wajar_diterima(client, auth_header, monkeypatch):
    dipanggil = _pasang(monkeypatch, vol_batang=1.5)
    r = client.put("/api/penjualan/7", json={"volume_jual": 1.2}, headers=auth_header("operator"))
    assert r.status_code == 200
    assert len(dipanggil) == 1


def test_ubah_tanpa_volume_tak_dicek(client, auth_header, monkeypatch):
    dipanggil = _pasang(monkeypatch, vol_batang=0.1)
    r = client.put("/api/penjualan/7", json={"keterangan": "revisi"}, headers=auth_header("operator"))
    assert r.status_code == 200
    assert len(dipanggil) == 1
