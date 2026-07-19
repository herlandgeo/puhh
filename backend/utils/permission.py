"""
utils/permission.py — Hak akses berbasis matrix m_role_permission.

Matrix (migration 0008) adalah SUMBER KEBENARAN akses fitur non-transaksi
(Master Data, Customer, User, Audit, App Config). Superadmin selalu bypass
supaya tak bisa mengunci dirinya sendiri.

Pakai:
    from utils.permission import permission_required
    @bp.route(...)
    @jwt_required()
    @permission_required("master_data")
    def ...

CATATAN: endpoint matrix itu sendiri (/api/admin/permissions) TETAP memakai
role_required("admin") — jangan diganti, agar operator tak bisa menaikkan
haknya sendiri (privilege escalation).
"""

from functools import wraps
from flask import jsonify
from flask_jwt_extended import get_jwt, verify_jwt_in_request

from database import query

# role user → nama kolom di m_role_permission
ROLE_COL = {
    "viewer":     "viewer",
    "operator":   "operator",
    "admin":      "admin_role",
    "superadmin": "superadmin",
}


def user_permissions(role: str) -> set:
    """Set feature_key yang boleh diakses role. Superadmin → semua key."""
    if role == "superadmin":
        rows = query("SELECT feature_key FROM m_role_permission")
        return {r["feature_key"] for r in rows}
    col = ROLE_COL.get(role)
    if not col:
        return set()          # role di luar matrix (mis. 'industri')
    rows = query(f"SELECT feature_key FROM m_role_permission WHERE {col} = TRUE")
    return {r["feature_key"] for r in rows}


def has_permission(role: str, feature_key: str) -> bool:
    if role == "superadmin":
        return True
    col = ROLE_COL.get(role)
    if not col:
        return False
    row = query(
        f"SELECT 1 AS ok FROM m_role_permission WHERE feature_key=%s AND {col} = TRUE",
        (feature_key,), one=True)
    return bool(row)


def permission_required(feature_key: str):
    """Decorator — tolak 403 bila role user tak punya izin feature_key di matrix."""
    def decorator(fn):
        @wraps(fn)
        def wrapper(*args, **kwargs):
            verify_jwt_in_request()
            role = get_jwt().get("role", "viewer")
            if not has_permission(role, feature_key):
                return jsonify({
                    "error": "Akses ditolak. Hak akses fitur ini belum diberikan.",
                    "butuh_izin": feature_key,
                    "role_anda": role,
                }), 403
            return fn(*args, **kwargs)
        return wrapper
    return decorator
