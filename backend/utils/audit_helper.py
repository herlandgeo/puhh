"""
utils/audit_helper.py — Centralized audit logging for PUHH v2
"""
import logging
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
        logging.getLogger(__name__).error("Gagal menulis audit_log", exc_info=True)


# ── Jejak aktivitas tingkat permintaan ─────────────────────────────────────
# Pencatatan per-tabel di bawah menyimpan data lama/baru, tetapi hanya dipasang
# di sebagian endpoint. Fungsi ini melengkapi: SETIAP permintaan yang mengubah
# data tercatat siapa, kapan, lewat endpoint mana, dan berhasil atau tidak —
# tanpa perlu menyentuh satu per satu endpoint, termasuk endpoint baru nanti.

# endpoint yang tidak perlu dicatat: tidak mengubah data bisnis atau terlalu sering
_LEWATI = (
    "/api/auth/login", "/api/auth/refresh", "/api/auth/logout", "/api/auth/quick-login", "/api/auth/ping",
    "/api/preview", "/api/qr/generate-batch", "/api/pengukuran/cari-bulk",
    "/api/pengukuran/buku-ukur/lookup", "/api/penarikan/klaim/resolve",
    "/api/laporan/sipashut/lapor/resolve",
)
# kunci yang nilainya tidak boleh ikut tercatat
_RAHASIA = ("password", "password_baru", "password_lama", "token", "validator",
            "secret", "github_token", "fonnte_token")
# kunci yang nilainya membantu penelusuran bila ada di badan permintaan
_PENANDA = ("id", "id_kayu", "no_skshhk", "no_ba", "no_lhp", "kode_blok", "petak",
            "kode_tpk", "kode_tpn", "username", "tanggal", "penjualan_id")


def _ringkas_permintaan(maks=400):
    """Ringkasan isi permintaan: nama kolom + nilai penanda, tanpa nilai rahasia."""
    try:
        data = request.get_json(silent=True)
    except Exception:
        data = None
    if isinstance(data, list):
        data = {"_jumlah_baris": len(data), **(data[0] if data and isinstance(data[0], dict) else {})}
    if not isinstance(data, dict):
        berkas = list(request.files.keys())
        return {"berkas": berkas} if berkas else None
    ringkas = {"kolom": sorted(k for k in data if k not in _RAHASIA)}
    for k in _PENANDA:
        if k in data and data[k] not in (None, "", []):
            ringkas[k] = str(data[k])[:60]
    teks = json.dumps(ringkas, ensure_ascii=False)
    return json.loads(teks[:maks]) if len(teks) <= maks else {"kolom": ringkas["kolom"][:20]}


def catat_aktivitas(status_code, user_id=None):
    """Catat satu permintaan pengubah data ke audit_log (tabel 'api')."""
    if request.method not in ("POST", "PUT", "PATCH", "DELETE"):
        return
    path = request.path
    if not path.startswith("/api/") or path.startswith(_LEWATI):
        return
    if status_code >= 400:
        return                      # permintaan gagal tidak mengubah apa pun
    # kolom aksi dibatasi INSERT/UPDATE/DELETE oleh constraint tabel
    aksi = {"POST": "INSERT", "PUT": "UPDATE", "PATCH": "UPDATE"}.get(request.method, "DELETE")
    ringkas = _ringkas_permintaan() or {}
    ringkas["_metode"] = request.method
    ringkas["_status"] = status_code
    try:
        execute(
            """INSERT INTO audit_log(tabel, record_id, aksi, data_lama, data_baru,
                                     user_id, ip_address)
               VALUES(%s, %s, %s, NULL, %s, %s, %s)""",
            ("api", path[:200], aksi,
             json.dumps(ringkas, ensure_ascii=False),
             user_id, get_client_ip()))
    except Exception:
        # jejak audit tidak boleh menggagalkan permintaan yang sudah berhasil
        pass
