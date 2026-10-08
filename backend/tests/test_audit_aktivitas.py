"""
Jejak aktivitas: apa yang dicatat, apa yang dilewati, dan apa yang tidak boleh
ikut tercatat (kata sandi & token).
"""
import json

from app import app
from utils.audit_helper import _ringkas_permintaan, catat_aktivitas


class _Perekam:
    """Pengganti execute() yang hanya menampung parameter INSERT."""

    def __init__(self):
        self.baris = []

    def __call__(self, sql, params=None):
        self.baris.append(params)
        return 1


def _jalankan(monkeypatch, path, method, status, body=None, user_id=7):
    rekam = _Perekam()
    monkeypatch.setattr("utils.audit_helper.execute", rekam)
    with app.test_request_context(path, method=method, json=body):
        catat_aktivitas(status, user_id)
    return rekam.baris


def test_permintaan_tulis_dicatat(monkeypatch):
    baris = _jalankan(monkeypatch, "/api/lhp/123", "DELETE", 200)
    assert len(baris) == 1
    tabel, record_id, aksi, data_baru, user_id, _ip = baris[0]
    assert (tabel, record_id, aksi, user_id) == ("api", "/api/lhp/123", "DELETE", 7)
    assert json.loads(data_baru)["_metode"] == "DELETE"


def test_pembacaan_tidak_dicatat(monkeypatch):
    assert _jalankan(monkeypatch, "/api/lhp", "GET", 200) == []


def test_permintaan_gagal_tidak_dicatat(monkeypatch):
    # 400/403 berarti tidak ada data yang berubah, jadi tidak perlu jejak
    assert _jalankan(monkeypatch, "/api/lhp", "POST", 400, {"a": 1}) == []


def test_login_dan_pratinjau_dilewati(monkeypatch):
    assert _jalankan(monkeypatch, "/api/auth/login", "POST", 200, {"username": "a"}) == []
    assert _jalankan(monkeypatch, "/api/preview", "POST", 200, {}) == []


def test_kata_sandi_dan_token_tidak_ikut_tercatat(monkeypatch):
    rahasia = {"username": "operator1", "password": "rahasia123",
               "github_token": "ghp_xxx", "nama": "Operator"}
    baris = _jalankan(monkeypatch, "/api/admin/users", "POST", 201, rahasia)
    isi = baris[0][3]
    assert "rahasia123" not in isi and "ghp_xxx" not in isi
    assert "password" not in json.loads(isi)["kolom"]
    assert "operator1" in isi          # username berguna untuk penelusuran


def test_ringkasan_hanya_nama_kolom_dan_penanda():
    with app.test_request_context("/api/penjualan", method="POST",
                                  json={"no_skshhk": "KB.C.123", "pembeli": "PT X",
                                        "volume_jual": 12.5}):
        r = _ringkas_permintaan()
    assert r["no_skshhk"] == "KB.C.123"
    assert r["kolom"] == ["no_skshhk", "pembeli", "volume_jual"]
    assert "PT X" not in json.dumps(r)   # nilai non-penanda tidak disalin
