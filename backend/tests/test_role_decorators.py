"""
Test decorator role_required & edit_required lewat route sintetis (/api/_t/*).
Token dikirim via header Bearer → tanpa DB, tanpa CSRF.

edit_required: operator + superadmin boleh; admin SENGAJA diblokir (pengawas,
bukan editor); viewer ditolak.
"""


def test_no_token_returns_401(client):
    assert client.get("/api/_t/op").status_code == 401


def test_role_required_blocks_viewer(client, auth_header):
    assert client.get("/api/_t/op", headers=auth_header("viewer")).status_code == 403


def test_role_required_allows_operator(client, auth_header):
    r = client.get("/api/_t/op", headers=auth_header("operator"))
    assert r.status_code == 200
    assert r.get_json() == {"ok": True}


def test_role_required_allows_superadmin(client, auth_header):
    assert client.get("/api/_t/op", headers=auth_header("superadmin")).status_code == 200


def test_admin_route_blocks_operator(client, auth_header):
    assert client.get("/api/_t/admin", headers=auth_header("operator")).status_code == 403


def test_admin_route_allows_admin(client, auth_header):
    assert client.get("/api/_t/admin", headers=auth_header("admin")).status_code == 200


def test_edit_required_blocks_admin(client, auth_header):
    # Inti edit_required: admin diblokir spesifik meski levelnya tinggi.
    assert client.post("/api/_t/edit", headers=auth_header("admin")).status_code == 403


def test_edit_required_allows_operator(client, auth_header):
    assert client.post("/api/_t/edit", headers=auth_header("operator")).status_code == 200


def test_edit_required_allows_superadmin(client, auth_header):
    assert client.post("/api/_t/edit", headers=auth_header("superadmin")).status_code == 200


def test_edit_required_blocks_viewer(client, auth_header):
    assert client.post("/api/_t/edit", headers=auth_header("viewer")).status_code == 403
