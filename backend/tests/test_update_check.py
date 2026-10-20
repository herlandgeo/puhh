"""Cek pembaruan: logika banding versi & token GitHub tidak bocor lewat /api/version."""
import app as app_mod


def test_banding_versi():
    f = app_mod._angka_versi
    assert f("v3.1.0") > f("3.0.9") > f("2.99.99")
    assert f("3.0") == (3, 0, 0)
    assert f("3.0.0-beta") == (3, 0, 0)
    assert f("") == (0, 0, 0)


def test_version_publik_tanpa_token(client):
    r = client.get("/api/version")
    assert r.status_code == 200
    body = r.get_json()
    assert "github_token" not in body and "github_repo" not in body
    assert body["version"] == app_mod.APP_VERSION


def test_update_check_butuh_login(client):
    assert client.get("/api/update-check").status_code == 401
