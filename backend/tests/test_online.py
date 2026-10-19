"""
Penanda user online: POST /api/auth/ping (semua akun) dan
GET /api/auth/online (hanya superadmin). DB di-mock.
"""


def _patch(monkeypatch, baris=None, catat=None):
    monkeypatch.setattr("routes.auth.execute",
                        lambda sql, params=None: (catat.append((sql, params)) if catat is not None else None) or 1)
    monkeypatch.setattr("routes.auth.query", lambda *a, **k: baris if baris is not None else [])
    monkeypatch.setattr("routes.auth._kolom_online_siap", True)


def test_ping_butuh_login(client, monkeypatch):
    _patch(monkeypatch)
    assert client.post("/api/auth/ping", json={}).status_code == 401


def test_ping_mencatat_halaman_untuk_akun_sendiri(client, monkeypatch, auth_header):
    catat = []
    _patch(monkeypatch, catat=catat)
    r = client.post("/api/auth/ping", json={"halaman": "/penjualan"}, headers=auth_header("operator"))
    assert r.status_code == 200 and r.get_json()["ok"] is True
    sql, params = catat[0]
    assert "last_seen" in sql and "25 seconds" in sql        # dibatasi agar tak membanjiri DB
    assert params == ("/penjualan", 1)                        # id dari token, bukan dari body


def test_ping_memotong_halaman_panjang(client, monkeypatch, auth_header):
    catat = []
    _patch(monkeypatch, catat=catat)
    client.post("/api/auth/ping", json={"halaman": "/x" * 500}, headers=auth_header("viewer"))
    assert len(catat[0][1][0]) == 120


def test_online_hanya_superadmin(client, monkeypatch, auth_header):
    _patch(monkeypatch)
    for role in ("viewer", "operator", "admin", "industri"):
        assert client.get("/api/auth/online", headers=auth_header(role)).status_code == 403
    assert client.get("/api/auth/online", headers=auth_header("superadmin")).status_code == 200


def test_online_mengembalikan_daftar_dan_batas(client, monkeypatch, auth_header):
    baris = [{"id": 2, "username": "a", "nama": "A", "role": "operator",
              "last_seen": "x", "last_halaman": "/lhp", "detik_lalu": 12}]
    _patch(monkeypatch, baris=baris)
    body = client.get("/api/auth/online", headers=auth_header("superadmin")).get_json()
    assert body["batas_detik"] == 180
    assert body["online"][0]["username"] == "a"
