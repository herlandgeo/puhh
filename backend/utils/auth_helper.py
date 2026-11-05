"""
utils/auth_helper.py — Helper autentikasi SIPUHH v2
"""

import bcrypt
from functools import wraps
from flask import jsonify
from flask_jwt_extended import get_jwt, verify_jwt_in_request

ROLE_LEVEL = {
    "viewer":     1,
    "operator":   2,
    "admin":      3,
    "superadmin": 4,
}


def hash_password(plain: str) -> str:
    return bcrypt.hashpw(plain.encode(), bcrypt.gensalt(12)).decode()


def check_password(plain: str, hashed: str) -> bool:
    try:
        return bcrypt.checkpw(plain.encode(), hashed.encode())
    except Exception:
        return False


def role_required(min_role: str):
    """
    Decorator — pastikan user yang login punya role minimal min_role.
    Urutan: viewer < operator < admin < superadmin
    """
    def decorator(fn):
        @wraps(fn)
        def wrapper(*args, **kwargs):
            verify_jwt_in_request()
            claims = get_jwt()
            user_role = claims.get("role", "viewer")
            if ROLE_LEVEL.get(user_role, 0) < ROLE_LEVEL.get(min_role, 99):
                return jsonify({
                    "error": f"Akses ditolak. Butuh role minimal: {min_role}",
                    "role_anda": user_role
                }), 403
            return fn(*args, **kwargs)
        return wrapper
    return decorator


def edit_required():
    """
    Decorator khusus untuk endpoint PUT/DELETE data transaksi.
    Hanya operator dan superadmin yang boleh; admin sengaja diblokir
    agar data produksi tidak diubah oleh akun pengawas.
    """
    def decorator(fn):
        @wraps(fn)
        def wrapper(*args, **kwargs):
            verify_jwt_in_request()
            role = get_jwt().get("role", "viewer")
            if role == "admin":
                return jsonify({
                    "error": "Admin tidak diizinkan mengubah atau menghapus data",
                    "role_anda": role
                }), 403
            if ROLE_LEVEL.get(role, 0) < ROLE_LEVEL.get("operator", 99):
                return jsonify({
                    "error": "Butuh minimal role operator",
                    "role_anda": role
                }), 403
            return fn(*args, **kwargs)
        return wrapper
    return decorator


def industri_required():
    """
    Decorator endpoint Portal Industri. Role 'industri' (akun pihak industri) dan
    'superadmin' selalu boleh; role internal lain hanya bila diberi izin
    `portal_industri` di matriks Hak Akses (m_role_permission, migrasi 0056).
    'industri' SENGAJA tidak ada di ROLE_LEVEL, jadi role_required()/edit_required()
    otomatis menolaknya di endpoint internal.
    """
    def decorator(fn):
        @wraps(fn)
        def wrapper(*args, **kwargs):
            verify_jwt_in_request()
            role = get_jwt().get("role", "")
            if role not in ("industri", "superadmin"):
                from utils.permission import has_permission
                if not has_permission(role, "portal_industri"):
                    return jsonify({"error": "Khusus akun industri"}), 403
            return fn(*args, **kwargs)
        return wrapper
    return decorator


def get_current_user():
    """Ambil claims dari token JWT yang aktif."""
    from flask_jwt_extended import get_jwt_identity
    return {
        "id":       int(get_jwt_identity()),
        **get_jwt()
    }
