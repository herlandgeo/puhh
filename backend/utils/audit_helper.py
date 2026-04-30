"""
utils/audit_helper.py — Centralized audit logging for PUHH v2
"""
import json
from flask import request
from database import execute


def get_client_ip():
    """Ambil IP address client dari request (support proxy)."""
    if request.headers.get("X-Forwarded-For"):
        return request.headers["X-Forwarded-For"].split(",")[0].strip()
    if request.headers.get("X-Real-Ip"):
        return request.headers["X-Real-Ip"]
    return request.remote_addr


def audit_log(tabel, record_id, aksi, data_lama, data_baru, user_id):
    """
    Catat perubahan data ke tabel audit_log.

    Args:
        tabel:      nama tabel (e.g. 't_lhp_batang')
        record_id:  ID record yang berubah
        aksi:       'INSERT' | 'UPDATE' | 'DELETE'
        data_lama:  dict data sebelum perubahan (None untuk INSERT)
        data_baru:  dict data setelah perubahan (None untuk DELETE)
        user_id:    ID user yang melakukan perubahan
    """
    try:
        ip = get_client_ip()
        execute(
            """INSERT INTO audit_log(tabel, record_id, aksi, data_lama, data_baru, user_id, ip_address)
               VALUES(%s, %s, %s, %s, %s, %s, %s)""",
            (
                tabel,
                str(record_id),
                aksi,
                json.dumps(data_lama, default=str) if data_lama else None,
                json.dumps(data_baru, default=str) if data_baru else None,
                user_id,
                ip,
            ),
        )
    except Exception:
        pass
