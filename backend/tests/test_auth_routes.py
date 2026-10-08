"""
Test alur login (/api/auth/login) dengan DB di-mock.
check_password tetap bcrypt asli — hanya layer query/execute yang di-patch.
"""
import pytest

from utils.auth_helper import hash_password


@pytest.fixture()
def fake_user():
    return {
        "id": 1,
        "username": "operator1",
        "nama": "Operator Satu",
        "jabatan": "Staff",
        "role": "operator",
        "status": "Aktif",
        "password_hash": hash_password("benar123"),
    }


def _patch_db(monkeypatch, user):
    # login: query(...one=True) → user; execute(update last_login) → no-op
    monkeypatch.setattr("routes.auth.query", lambda *a, **k: user)
    monkeypatch.setattr("routes.auth.execute", lambda *a, **k: 1)
    # Jawaban login menyertakan daftar izin dari m_role_permission; tanpa
    # mock ini pengujian ikut menyentuh DB sungguhan dan gagal tersambung.
    monkeypatch.setattr("utils.permission.query",
                        lambda *a, **k: [{"feature_key": "lhp_lihat"}])


def test_login_missing_fields_400(client):
    r = client.post("/api/auth/login", json={"username": "", "password": ""})
    assert r.status_code == 400


def test_login_wrong_password_401(client, monkeypatch, fake_user):
    _patch_db(monkeypatch, fake_user)
    r = client.post("/api/auth/login", json={"username": "operator1", "password": "salah"})
    assert r.status_code == 401


def test_login_unknown_user_401(client, monkeypatch):
    _patch_db(monkeypatch, None)  # user tidak ditemukan
    r = client.post("/api/auth/login", json={"username": "hantu", "password": "x"})
    assert r.status_code == 401


def test_login_success_returns_token_and_sets_cookie(client, monkeypatch, fake_user):
    _patch_db(monkeypatch, fake_user)
    r = client.post("/api/auth/login", json={"username": "operator1", "password": "benar123"})
    assert r.status_code == 200
    body = r.get_json()
    assert body["ok"] is True
    assert body["user"]["role"] == "operator"
    assert body["access_token"]
    # Cookie JWT di-set
    set_cookie = " ".join(r.headers.get_all("Set-Cookie"))
    assert "access_token_cookie" in set_cookie


def test_login_password_not_leaked_in_response(client, monkeypatch, fake_user):
    _patch_db(monkeypatch, fake_user)
    r = client.post("/api/auth/login", json={"username": "operator1", "password": "benar123"})
    assert "password_hash" not in (r.get_data(as_text=True))
