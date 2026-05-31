"""
Pytest fixtures SIPUHH v2.

Set env SEBELUM import app (app.py raise RuntimeError jika SECRET_KEY kosong,
dan init_pool() jalan saat import). DATABASE_URL sengaja dikosongkan supaya test
TIDAK menyentuh DB produksi — route test mock `database.query`/`execute`.
Integration test DB nyata pakai env terpisah TEST_DATABASE_URL (auto-skip).
"""
import os
import sys

# Pastikan root backend ada di sys.path (pytest bisa dijalankan dari mana saja)
_BACKEND_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if _BACKEND_ROOT not in sys.path:
    sys.path.insert(0, _BACKEND_ROOT)

# Env dummy — di-set sebelum import app. load_dotenv() di app.py pakai override=False,
# jadi nilai yang sudah ada di os.environ ini menang atas backend/.env.
os.environ.setdefault("SECRET_KEY", "test-secret-key-min-32-chars-aaaaaaaaaaaa")
os.environ.setdefault("JWT_SECRET_KEY", "test-jwt-secret-min-32-chars-bbbbbbbbbbb")
os.environ.setdefault("JWT_CSRF_PROTECT", "false")  # token via header Bearer → CSRF tak relevan
os.environ.setdefault("FLASK_DEBUG", "false")
os.environ["DATABASE_URL"] = ""  # paksa kosong → init_pool gagal & ditangkap, tak sentuh prod

import pytest  # noqa: E402


@pytest.fixture(scope="session")
def app():
    from app import app as flask_app
    flask_app.config.update(TESTING=True)
    # Matikan rate limiter agar test login berulang tidak kena 429
    try:
        from extensions import limiter
        limiter.enabled = False
    except Exception:
        pass
    return flask_app


@pytest.fixture(scope="session", autouse=True)
def _temp_routes(app):
    """Route sintetis untuk menguji decorator role_required / edit_required tanpa DB."""
    from flask import jsonify
    from utils.auth_helper import role_required, edit_required, industri_required

    @app.route("/api/_t/op")
    @role_required("operator")
    def _t_op():
        return jsonify(ok=True)

    # Di bawah /api/industri agar lolos guard before_request (yang membatasi
    # role industri hanya ke prefix /api/industri).
    @app.route("/api/industri/_t_check")
    @industri_required()
    def _t_industri():
        return jsonify(ok=True)

    @app.route("/api/_t/admin")
    @role_required("admin")
    def _t_admin():
        return jsonify(ok=True)

    @app.route("/api/_t/edit", methods=["POST"])
    @edit_required()
    def _t_edit():
        return jsonify(ok=True)

    return True


@pytest.fixture()
def client(app):
    return app.test_client()


@pytest.fixture()
def make_token(app):
    """Buat access token JWT dengan role tertentu (dipakai via header Bearer)."""
    def _make(role="operator", uid="1", username="tester", nama="Tester"):
        from flask_jwt_extended import create_access_token
        with app.app_context():
            return create_access_token(
                identity=str(uid),
                additional_claims={"role": role, "username": username, "nama": nama},
            )
    return _make


@pytest.fixture()
def auth_header(make_token):
    def _h(role="operator"):
        return {"Authorization": f"Bearer {make_token(role)}"}
    return _h
