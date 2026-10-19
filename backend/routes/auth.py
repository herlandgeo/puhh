"""
routes/auth.py - Autentikasi SIPUHH v2
Endpoints:
  POST /api/auth/login          - login, dapat JWT
  POST /api/auth/refresh         - refresh access token
  POST /api/auth/logout          - hapus cookie token
  GET  /api/auth/me              - profil user yang login
  POST /api/auth/user            - buat user baru (superadmin)
  GET  /api/auth/users           - daftar semua user (admin+)
  PUT  /api/auth/user/<id>       - edit user
  PUT  /api/auth/user/<id>/password - ganti password
  DELETE /api/auth/user/<id>    - nonaktifkan user
  POST /api/auth/ping           - denyut 'saya online' (tiap ~60 dtk dari aplikasi)
  GET  /api/auth/online         - daftar user yang sedang online (superadmin)
"""

from flask import Blueprint, jsonify, request
from flask_jwt_extended import (
    create_access_token, create_refresh_token,
    jwt_required, get_jwt_identity, get_jwt,
    set_access_cookies, set_refresh_cookies,
    unset_jwt_cookies
)
from database import query, execute, execute_returning
from utils.auth_helper import (
    hash_password, check_password, role_required, get_current_user
)
from utils.permission import permission_required, user_permissions
from extensions import limiter
import datetime

bp_auth = Blueprint("auth", __name__, url_prefix="/api/auth")

# ── Role hierarchy ────────────────────────────────────────
ROLE_LEVEL = {"viewer": 1, "operator": 2, "admin": 3, "superadmin": 4}
# Role valid untuk pembuatan akun. 'industri' role scoped (Portal Industri) -
# sengaja DI LUAR ROLE_LEVEL agar tak lolos role_required di endpoint internal.
VALID_ROLES = set(ROLE_LEVEL) | {"industri"}

# ─────────────────────────────────────────────────────────
# REMEMBER TOKEN - login instan dari akun tersimpan
# Pola selector/validator: selector untuk mencari baris, validator = rahasia
# yang HANYA dikirim sekali ke klien dan disimpan ter-hash (SHA-256) di server.
# Password tidak pernah disimpan di sisi klien.
# ─────────────────────────────────────────────────────────
REMEMBER_HARI = 90


def _hash_validator(validator: str) -> str:
    import hashlib
    return hashlib.sha256(validator.encode()).hexdigest()


def _issue_remember(user_id: int, device: str = None) -> dict:
    """Buat token perangkat baru. Return {selector, validator} (sekali kirim)."""
    import secrets
    selector  = secrets.token_hex(16)
    validator = secrets.token_urlsafe(32)
    execute("""
        INSERT INTO t_remember_token (user_id, selector, validator_hash, device, expires_at)
        VALUES (%s, %s, %s, %s, NOW() + make_interval(days => %s))
    """, (user_id, selector, _hash_validator(validator),
          (device or "")[:200], REMEMBER_HARI))
    return {"selector": selector, "validator": validator}


def _user_payload(user: dict) -> dict:
    return {
        "id":       user["id"],
        "username": user["username"],
        "nama":     user["nama"],
        "jabatan":  user.get("jabatan"),
        "role":     user["role"],
        "permissions": sorted(user_permissions(user["role"])),
    }

# ─────────────────────────────────────────────────────────
# LOGIN
# ─────────────────────────────────────────────────────────
@bp_auth.route("/login", methods=["POST"])
@limiter.limit("10 per 5 minutes",
               error_message="Terlalu banyak percobaan login. Coba lagi dalam 5 menit.")
def login():
    d        = request.get_json() or {}
    username = (d.get("username") or "").strip().lower()
    password = d.get("password") or ""

    if not username or not password:
        return jsonify({"error": "Username dan password wajib diisi"}), 400

    user = query(
        "SELECT * FROM m_user WHERE username=%s AND status='Aktif'",
        (username,), one=True)

    if not user or not check_password(password, user["password_hash"]):
        return jsonify({"error": "Username atau password salah"}), 401

    # Buat token
    identity = str(user["id"])
    additional = {
        "username": user["username"],
        "nama":     user["nama"],
        "role":     user["role"],
    }

    access_token  = create_access_token(identity=identity,
                                        additional_claims=additional)
    refresh_token = create_refresh_token(identity=identity,
                                         additional_claims=additional)

    # Update last_login
    execute("UPDATE m_user SET last_login=NOW() WHERE id=%s", (user["id"],))

    # Token perangkat agar akun bisa dipilih & masuk instan lain kali.
    try:
        remember = _issue_remember(user["id"], request.headers.get("User-Agent"))
    except Exception:
        from flask import current_app
        current_app.logger.warning("Gagal membuat remember token", exc_info=True)
        remember = None

    # Kirim via cookie (lebih aman) DAN header (untuk mobile/React)
    response = jsonify({
        "ok":           True,
        "access_token": access_token,
        "user":         _user_payload(user),
        "remember":     remember,
    })
    set_access_cookies(response, access_token)
    set_refresh_cookies(response, refresh_token)
    return response


@bp_auth.route("/quick-login", methods=["POST"])
@limiter.limit("20 per 5 minutes",
               error_message="Terlalu banyak percobaan. Coba lagi dalam 5 menit.")
def quick_login():
    """Tukar token perangkat (selector+validator) dengan sesi JWT - tanpa password."""
    import hmac
    d         = request.get_json() or {}
    selector  = (d.get("selector") or "").strip()
    validator = d.get("validator") or ""
    if not selector or not validator:
        return jsonify({"error": "Token perangkat tidak lengkap"}), 400

    row = query("""SELECT t.id, t.user_id, t.validator_hash,
                          (t.expires_at <= NOW()) AS kadaluarsa
                   FROM t_remember_token t WHERE t.selector=%s""",
                (selector,), one=True)
    if not row or not hmac.compare_digest(row["validator_hash"], _hash_validator(validator)):
        return jsonify({"error": "Sesi tersimpan tidak valid"}), 401
    if row["kadaluarsa"]:
        execute("DELETE FROM t_remember_token WHERE id=%s", (row["id"],))
        return jsonify({"error": "Sesi tersimpan sudah berakhir"}), 401

    user = query("SELECT * FROM m_user WHERE id=%s AND status='Aktif'",
                 (row["user_id"],), one=True)
    if not user:
        execute("DELETE FROM t_remember_token WHERE id=%s", (row["id"],))
        return jsonify({"error": "Akun tidak aktif"}), 401

    identity   = str(user["id"])
    additional = {"username": user["username"], "nama": user["nama"], "role": user["role"]}
    access_token  = create_access_token(identity=identity, additional_claims=additional)
    refresh_token = create_refresh_token(identity=identity, additional_claims=additional)
    execute("UPDATE m_user SET last_login=NOW() WHERE id=%s", (user["id"],))

    # Rotasi validator tiap dipakai + perpanjang masa berlaku (sliding).
    import secrets
    validator_baru = secrets.token_urlsafe(32)
    execute("""UPDATE t_remember_token
               SET validator_hash=%s, last_used=NOW(),
                   expires_at = NOW() + make_interval(days => %s)
               WHERE id=%s""",
            (_hash_validator(validator_baru), REMEMBER_HARI, row["id"]))

    resp = jsonify({
        "ok": True, "access_token": access_token,
        "user": _user_payload(user),
        "remember": {"selector": selector, "validator": validator_baru},
    })
    set_access_cookies(resp, access_token)
    set_refresh_cookies(resp, refresh_token)
    return resp


@bp_auth.route("/forget-device", methods=["POST"])
def forget_device():
    """Cabut token perangkat (dipakai tombol ✕ pada daftar akun tersimpan)."""
    d = request.get_json() or {}
    selector = (d.get("selector") or "").strip()
    if selector:
        execute("DELETE FROM t_remember_token WHERE selector=%s", (selector,))
    return jsonify({"ok": True})


@bp_auth.route("/refresh", methods=["POST"])
@jwt_required(refresh=True)
def refresh():
    identity = get_jwt_identity()
    claims   = get_jwt()
    access_token = create_access_token(
        identity=identity,
        additional_claims={
            "username": claims.get("username"),
            "nama":     claims.get("nama"),
            "role":     claims.get("role"),
        }
    )
    resp = jsonify({"ok": True, "access_token": access_token})
    set_access_cookies(resp, access_token)
    return resp


@bp_auth.route("/logout", methods=["POST"])
def logout():
    resp = jsonify({"ok": True, "pesan": "Logout berhasil"})
    unset_jwt_cookies(resp)
    return resp


@bp_auth.route("/me")
@jwt_required()
def me():
    user_id = int(get_jwt_identity())
    user = query(
        "SELECT id, username, nama, jabatan, no_hp, role, status, last_login "
        "FROM m_user WHERE id=%s",
        (user_id,), one=True)
    if not user:
        return jsonify({"error": "User tidak ditemukan"}), 404
    # Daftar izin dari matrix m_role_permission - dipakai frontend utk gating menu.
    try:
        from utils.permission import user_permissions
        user["permissions"] = sorted(user_permissions(user.get("role")))
    except Exception:
        from flask import current_app
        current_app.logger.warning(
            "Gagal memuat permissions user %s", user_id, exc_info=True)
        user["permissions"] = []
    return jsonify(user)


# ─────────────────────────────────────────────────────────
# MANAJEMEN USER
# ─────────────────────────────────────────────────────────
@bp_auth.route("/users")
@jwt_required()
@permission_required("lihat_users")
def list_users():
    users = query("""
        SELECT id, username, nama, jabatan, no_hp, role, status,
               last_login, created_at
        FROM m_user ORDER BY role, nama
    """)
    return jsonify(users)


# ─────────────────────────────────────────────────────────
# ONLINE - siapa yang sedang memakai aplikasi
# Aplikasi mengirim denyut tiap ~60 detik; user dianggap online bila denyut
# terakhirnya < BATAS_ONLINE_DETIK lalu. Kolom dibuat otomatis bila migrasi 0051
# belum dijalankan (idempotent), supaya fitur ini tak merusak layar lain.
# ─────────────────────────────────────────────────────────
BATAS_ONLINE_DETIK = 180
_kolom_online_siap = False


def _pastikan_kolom_online():
    global _kolom_online_siap
    if _kolom_online_siap:
        return
    execute("ALTER TABLE m_user ADD COLUMN IF NOT EXISTS last_seen TIMESTAMPTZ")
    execute("ALTER TABLE m_user ADD COLUMN IF NOT EXISTS last_halaman TEXT")
    _kolom_online_siap = True


@bp_auth.route("/ping", methods=["POST"])
@jwt_required()
def ping():
    _pastikan_kolom_online()
    d = request.get_json(silent=True) or {}
    halaman = str(d.get("halaman") or "")[:120]
    # Tulis hanya bila denyut sebelumnya > 25 detik lalu: tab ganda / denyut
    # beruntun tidak menambah beban tulis ke basis data yang jauh.
    execute("""UPDATE m_user SET last_seen = NOW(), last_halaman = %s
               WHERE id = %s AND (last_seen IS NULL OR last_seen < NOW() - INTERVAL '25 seconds')""",
            (halaman, int(get_jwt_identity())))
    return jsonify({"ok": True})


@bp_auth.route("/online", methods=["GET"])
@jwt_required()
@role_required("superadmin")
def user_online():
    _pastikan_kolom_online()
    rows = query("""
        SELECT id, username, nama, role, last_seen, last_halaman,
               EXTRACT(EPOCH FROM (NOW() - last_seen))::int AS detik_lalu
        FROM m_user
        WHERE status = 'Aktif' AND last_seen > NOW() - make_interval(secs => %s)
        ORDER BY last_seen DESC
    """, (BATAS_ONLINE_DETIK,))
    return jsonify({"batas_detik": BATAS_ONLINE_DETIK, "online": rows})


@bp_auth.route("/user", methods=["POST"])
@jwt_required()
@role_required("superadmin")
def create_user():
    d = request.get_json() or {}

    required = ["username", "nama", "password", "role"]
    missing = [f for f in required if not d.get(f)]
    if missing:
        return jsonify({"error": f"Field wajib: {', '.join(missing)}"}), 400

    role = d["role"]
    if role not in VALID_ROLES:
        return jsonify({"error": f"Role tidak valid. Pilih: {sorted(VALID_ROLES)}"}), 400

    # Cek username unik
    existing = query("SELECT id FROM m_user WHERE username=%s",
                     (d["username"].lower(),), one=True)
    if existing:
        return jsonify({"error": "Username sudah dipakai"}), 409

    user = execute_returning("""
        INSERT INTO m_user (username, nama, jabatan, no_hp, password_hash, role)
        VALUES (%s, %s, %s, %s, %s, %s)
        RETURNING id, username, nama, jabatan, role, status, created_at
    """, (
        d["username"].lower(), d["nama"], d.get("jabatan"),
        d.get("no_hp"), hash_password(d["password"]), role
    ))

    return jsonify({"ok": True, "user": user}), 201


@bp_auth.route("/user/<int:user_id>", methods=["PUT"])
@jwt_required()
@permission_required("tambah_user")
def update_user(user_id):
    d = request.get_json() or {}
    me_id = int(get_jwt_identity())

    # Hanya superadmin yang bisa edit user lain selevel atau lebih tinggi
    target = query("SELECT * FROM m_user WHERE id=%s", (user_id,), one=True)
    if not target:
        return jsonify({"error": "User tidak ditemukan"}), 404

    current_user = query("SELECT role FROM m_user WHERE id=%s", (me_id,), one=True)
    if ROLE_LEVEL.get(current_user["role"],0) <= ROLE_LEVEL.get(target["role"],0) \
       and me_id != user_id:
        return jsonify({"error": "Tidak boleh edit user dengan role sama atau lebih tinggi"}), 403

    fields = []
    values = []
    allowed = ["nama", "jabatan", "no_hp", "status"]
    if get_jwt()["role"] in ("superadmin",):
        allowed += ["role"]
        if "role" in d and d["role"] not in VALID_ROLES:
            return jsonify({"error": f"Role tidak valid. Pilih: {sorted(VALID_ROLES)}"}), 400

    for f in allowed:
        if f in d:
            fields.append(f"{f}=%s")
            values.append(d[f])

    if not fields:
        return jsonify({"error": "Tidak ada field yang diubah"}), 400

    values.append(user_id)
    execute(f"UPDATE m_user SET {', '.join(fields)}, updated_at=NOW() WHERE id=%s", values)
    updated = query("SELECT id, username, nama, jabatan, no_hp, role, status FROM m_user WHERE id=%s",
                    (user_id,), one=True)
    return jsonify({"ok": True, "user": updated})


@bp_auth.route("/user/<int:user_id>/password", methods=["PUT"])
@jwt_required()
def change_password(user_id):
    me_id = int(get_jwt_identity())
    d = request.get_json() or {}

    # Hanya bisa ganti password sendiri, kecuali superadmin
    claims = get_jwt()
    if me_id != user_id and claims["role"] != "superadmin":
        return jsonify({"error": "Hanya superadmin yang bisa ganti password orang lain"}), 403

    # Verifikasi password lama (hanya untuk ganti password sendiri)
    if me_id == user_id:
        old_pw = d.get("password_lama")
        if not old_pw:
            return jsonify({"error": "Password lama wajib diisi"}), 400
        user = query("SELECT password_hash FROM m_user WHERE id=%s", (user_id,), one=True)
        if not check_password(old_pw, user["password_hash"]):
            return jsonify({"error": "Password lama salah"}), 401

    new_pw = d.get("password_baru")
    if not new_pw or len(new_pw) < 8:
        return jsonify({"error": "Password baru minimal 8 karakter"}), 400

    execute("UPDATE m_user SET password_hash=%s, updated_at=NOW() WHERE id=%s",
            (hash_password(new_pw), user_id))
    return jsonify({"ok": True, "pesan": "Password berhasil diubah"})


@bp_auth.route("/user/<int:user_id>", methods=["DELETE"])
@jwt_required()
@role_required("superadmin")
def delete_user(user_id):
    me_id = int(get_jwt_identity())
    if me_id == user_id:
        return jsonify({"error": "Tidak bisa menonaktifkan diri sendiri"}), 400
    execute("UPDATE m_user SET status='Nonaktif', updated_at=NOW() WHERE id=%s",
            (user_id,))
    return jsonify({"ok": True, "pesan": "User dinonaktifkan"})


# ─────────────────────────────────────────────────────────
# SETUP ADMIN AWAL (hanya jika belum ada user aktif)
# ─────────────────────────────────────────────────────────
@bp_auth.route("/setup", methods=["POST"])
def setup_admin():
    """
    Endpoint setup awal - hanya bisa dipakai jika belum ada user di database.
    Setelah ada user, endpoint ini otomatis ditolak.
    """
    existing = query("SELECT COUNT(*) AS n FROM m_user WHERE status='Aktif'", one=True)
    if existing["n"] > 0:
        return jsonify({"error": "Setup sudah dilakukan. Gunakan login."}), 403

    d = request.get_json() or {}
    required = ["username", "nama", "password"]
    if any(not d.get(f) for f in required):
        return jsonify({"error": "Isi username, nama, dan password"}), 400

    if len(d["password"]) < 8:
        return jsonify({"error": "Password minimal 8 karakter"}), 400

    user = execute_returning("""
        INSERT INTO m_user (username, nama, jabatan, password_hash, role)
        VALUES (%s, %s, 'Administrator', %s, 'superadmin')
        RETURNING id, username, nama, role
    """, (d["username"].lower(), d["nama"], hash_password(d["password"])))

    return jsonify({"ok": True, "pesan": "Admin berhasil dibuat", "user": user}), 201
