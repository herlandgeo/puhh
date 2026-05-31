"""
Test akses role 'industri' (Portal Industri).
- industri_required: hanya 'industri' + 'superadmin'.
- 'industri' di luar ROLE_LEVEL → role_required/edit_required menolaknya.
- VALID_ROLES menerima 'industri' untuk pembuatan akun.
- Scope keyword industri (utils.industri).
"""
from utils.auth_helper import ROLE_LEVEL
from utils.industri import is_industri, industri_where, INDUSTRI_KEYWORDS


# ── industri_required (route sintetis /api/industri/_t_check) ──
def test_industri_route_allows_industri(client, auth_header):
    assert client.get("/api/industri/_t_check", headers=auth_header("industri")).status_code == 200


def test_industri_route_allows_superadmin(client, auth_header):
    assert client.get("/api/industri/_t_check", headers=auth_header("superadmin")).status_code == 200


def test_industri_route_blocks_operator(client, auth_header):
    assert client.get("/api/industri/_t_check", headers=auth_header("operator")).status_code == 403


def test_industri_route_blocks_admin(client, auth_header):
    assert client.get("/api/industri/_t_check", headers=auth_header("admin")).status_code == 403


def test_industri_route_no_token_401(client):
    assert client.get("/api/industri/_t_check").status_code == 401


# ── industri TIDAK boleh tembus endpoint internal (role_required) ──
def test_industri_blocked_from_operator_endpoint(client, auth_header):
    assert client.get("/api/_t/op", headers=auth_header("industri")).status_code == 403


def test_industri_blocked_from_edit_endpoint(client, auth_header):
    assert client.post("/api/_t/edit", headers=auth_header("industri")).status_code == 403


def test_industri_not_in_role_level():
    # Kunci keamanan: industri di luar hierarki → ROLE_LEVEL.get('industri',0)=0.
    assert "industri" not in ROLE_LEVEL


def test_valid_roles_includes_industri():
    from routes.auth import VALID_ROLES
    assert "industri" in VALID_ROLES
    assert ROLE_LEVEL.keys() <= VALID_ROLES


# ── utils.industri ──
def test_is_industri_matches_iui_name():
    assert is_industri("IUI PT. ITCI Kartika Utama") is True
    assert is_industri("PT. ITCI Kartika Utama") is True


def test_is_industri_rejects_external():
    assert is_industri("CV. Berkah Taka Jaya") is False
    assert is_industri("") is False
    assert is_industri(None) is False


def test_industri_where_parameterized():
    clause, params = industri_where("p.pembeli")
    assert clause.count("%s") == len(INDUSTRI_KEYWORDS)
    assert all(p.startswith("%") and p.endswith("%") for p in params)
    assert "p.pembeli" in clause
