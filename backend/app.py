"""
app.py — SIPUHH v2 Flask Application
PT. ITCI Kartika Utama
"""
import logging

import os
from flask import Flask, jsonify, send_from_directory, send_file, request
from flask_jwt_extended import get_jwt_identity, JWTManager, verify_jwt_in_request, get_jwt, jwt_required
from flask_cors import CORS
from dotenv import load_dotenv

# Load .env
load_dotenv()

# ── Inisialisasi app ───────────────────────────────────────
# SIPUHH_DIST di-set oleh run_server.py saat bundle PyInstaller/Tauri
app = Flask(__name__)

_secret = os.environ.get("SECRET_KEY", "")
_jwt_secret = os.environ.get("JWT_SECRET_KEY", "")
if not _secret or not _jwt_secret:
    raise RuntimeError("SECRET_KEY dan JWT_SECRET_KEY wajib di-set di .env — jangan pakai default!")

app.config.update(
    SECRET_KEY            = _secret,
    JWT_SECRET_KEY        = _jwt_secret,
    JWT_ACCESS_TOKEN_EXPIRES  = __import__("datetime").timedelta(hours=8),
    JWT_REFRESH_TOKEN_EXPIRES = __import__("datetime").timedelta(days=30),
    JWT_TOKEN_LOCATION    = ["headers", "cookies"],
    JWT_COOKIE_SECURE     = os.environ.get("JWT_COOKIE_SECURE", "false").lower() == "true",
    JWT_COOKIE_SAMESITE   = os.environ.get("JWT_COOKIE_SAMESITE", "Lax"),
    # CSRF double-submit aktif default. Frontend kirim header X-CSRF-TOKEN dari
    # cookie csrf_access_token (mutating req) / csrf_refresh_token (/auth/refresh).
    JWT_COOKIE_CSRF_PROTECT = os.environ.get("JWT_CSRF_PROTECT", "true").lower() == "true",
    MAX_CONTENT_LENGTH    = 50 * 1024 * 1024,  # 50MB upload
)

# ── Extensions ─────────────────────────────────────────────
jwt  = JWTManager(app)
cors_origins = os.environ.get("CORS_ORIGINS", "http://localhost:3000").split(",")
# Origin WebView aplikasi Android/iOS (Tauri v2) — agar app lapangan bisa panggil
# API (auth Bearer). Selalu diizinkan, tak bergantung env CORS_ORIGINS.
cors_origins += ["http://tauri.localhost", "https://tauri.localhost", "tauri://localhost"]
CORS(app, resources={r"/api/*": {"origins": cors_origins}},
     supports_credentials=True)

from extensions import limiter
limiter.init_app(app)

# ── Database pool init ─────────────────────────────────────
_db_ok = False
from database import init_pool
with app.app_context():
    try:
        init_pool(os.environ.get("DATABASE_URL"))
        _db_ok = True
        app.logger.info("✓ PostgreSQL pool terhubung")
    except Exception as e:
        app.logger.error(f"✗ PostgreSQL gagal: {e}")

# ── Register Blueprints ────────────────────────────────────
from routes.auth      import bp_auth
from routes.dashboard import bp_dashboard
from routes.lhp       import bp_lhp
from routes.penjualan import bp_penjualan
from routes.laporan   import bp_laporan
import routes.bap                      # endpoint BAP, blueprint sama (bp_laporan)
from routes.laporan_harian import bp_laporan_harian
from routes.master    import bp_master
from routes.qr        import bp_qr
from routes.pengukuran import bp_pengukuran
from routes.lhc        import bp_lhc
from routes.customer      import bp_customer
from routes.bucking       import bp_bucking
from routes.email_laporan import bp_email
from routes.template      import bp_template
from routes.audit         import bp_audit
from routes.admin         import bp_admin
from routes.gis           import bp_gis
from routes.stapel_meter  import bp_stapel
from routes.penarikan     import bp_penarikan
from routes.industri      import bp_industri
from routes.mobile        import bp_mobile
from routes.preview       import bp_preview

for bp in [bp_auth, bp_dashboard, bp_lhp, bp_penjualan,
           bp_laporan, bp_laporan_harian, bp_master, bp_qr, bp_pengukuran, bp_lhc, bp_customer,
           bp_bucking, bp_email, bp_template, bp_audit, bp_admin, bp_gis,
           bp_stapel, bp_penarikan, bp_industri, bp_mobile, bp_preview]:
    app.register_blueprint(bp)

# ── Guard role 'industri' ──────────────────────────────────
# Akun industri scoped: HANYA boleh /api/industri/* + auth + health/version.
# Banyak endpoint internal hanya @jwt_required() tanpa role_required, jadi tanpa
# guard ini industri bisa baca data internal. Blokir terpusat di sini.
# /api/preview hanya membungkus endpoint lain: permintaan ke endpoint sasaran
# melewati guard ini lagi, jadi industri tetap tak bisa menembus data internal.
_INDUSTRI_ALLOWED = ("/api/industri", "/api/auth", "/api/health", "/api/version",
                     "/api/update-check", "/api/preview")

@app.before_request
def _guard_industri():
    p = request.path
    if not p.startswith("/api/") or p.startswith(_INDUSTRI_ALLOWED):
        return
    try:
        verify_jwt_in_request(optional=True)
        claims = get_jwt()
    except Exception:
        return  # token tak ada/invalid → biar @jwt_required endpoint yang tangani
    if claims and claims.get("role") == "industri":
        return jsonify({"error": "Akses ditolak untuk akun industri"}), 403

# ── Jejak aktivitas ────────────────────────────────────────
# Setiap permintaan yang BERHASIL mengubah data dicatat: siapa, kapan, endpoint
# mana. Pencatatan rinci data lama/baru tetap dilakukan masing-masing endpoint
# yang sudah memilikinya; ini jaring pengamannya supaya tidak ada perubahan
# yang sama sekali tanpa jejak.
@app.after_request
def _buang_singgahan(resp):
    """Jawaban tersimpan dibuang begitu ada perubahan data yang berhasil."""
    try:
        # denyut "saya online" bukan perubahan data: tak boleh membuang singgahan
        if (request.method != "GET" and resp.status_code < 400
                and request.path != "/api/auth/ping"):
            from utils.cache_ringan import tandai_berubah
            tandai_berubah()
    except Exception:
        logging.getLogger(__name__).debug("Gagal membuang singgahan", exc_info=True)
    return resp


@app.after_request
def _catat_aktivitas(resp):
    try:
        from utils.audit_helper import catat_aktivitas
        uid = None
        try:
            verify_jwt_in_request(optional=True)
            ident = get_jwt_identity()
            uid = int(ident) if ident is not None and str(ident).isdigit() else None
        except Exception:
            uid = None
        catat_aktivitas(resp.status_code, uid)
    except Exception:
        logging.getLogger(__name__).warning("Gagal mencatat aktivitas permintaan", exc_info=True)
    return resp

# ── JWT error handlers ─────────────────────────────────────
@jwt.unauthorized_loader
def unauthorized(reason):
    return jsonify({"error": "Token tidak ada", "detail": reason}), 401

@jwt.invalid_token_loader
def invalid_token(reason):
    return jsonify({"error": "Token tidak valid", "detail": reason}), 401

@jwt.expired_token_loader
def expired_token(jwt_header, jwt_payload):
    return jsonify({"error": "Token kedaluwarsa, silakan login ulang"}), 401

# ── Health check ───────────────────────────────────────────
@app.route("/api/ping")
def ping():
    from database import query
    try:
        r = query("SELECT COUNT(*) AS n FROM t_lhp_batang", one=True)
        return jsonify({"status": "ok", "db": "PostgreSQL",
                        "total_batang": r["n"], "version": "3.0"})
    except Exception as e:
        return jsonify({"status": "error", "detail": str(e)}), 500

# ── Serve React SPA ────────────────────────────────────────
@app.route("/", defaults={"path": ""})
@app.route("/<path:path>")
def serve_react(path):
    dist = os.environ.get('SIPUHH_DIST') or os.path.join(app.root_path, "../frontend/dist")
    dist = os.path.abspath(dist)
    # Static assets (js, css, assets/) — serve langsung pakai send_file
    if path:
        full = os.path.join(dist, path.replace("/", os.sep))
        if os.path.isfile(full):
            return send_file(full)
    # Semua route lain → index.html (React Router handle di client)
    index = os.path.join(dist, "index.html")
    if os.path.isfile(index):
        return send_file(index)
    return jsonify({"status": "SIPUHH v2 Backend", "frontend": "belum di-build"}), 200

# ── Run (development) ──────────────────────────────────────

# ── Health Check ───────────────────────────────────────────
@app.route("/api/health")
def health_check():
    from database import query
    try:
        r = query("SELECT 1 AS ok, NOW() AS ts, COUNT(*) AS batang FROM t_lhp_batang", one=True)
        # induk_diawasi: PID jendela PUHH yang diikuti sidecar (lihat
        # run_server.py). Berguna untuk memastikan sidecar benar-benar akan
        # ikut berhenti saat aplikasinya ditutup.
        return jsonify({"status":"ok","db":"connected","batang":r["batang"],
                        "ts":str(r["ts"]),
                        "induk_diawasi": os.environ.get("SIPUHH_INDUK_DIAWASI")}), 200
    except Exception as e:
        return jsonify({"status":"error","db":str(e)}), 503

@app.route("/api/health/rinci")
def health_rinci():
    """Kesehatan sistem untuk pemantauan: basis data, backup, dan isi pokok.

    Dipakai scripts/pantau.ps1 dan bisa dibuka siapa saja di jaringan lokal —
    jawabannya sengaja tidak memuat data usaha, hanya angka ringkas.
    """
    import datetime as _dt
    import glob as _glob
    import os as _os

    from database import query

    hasil = {"status": "ok", "waktu": _dt.datetime.now().isoformat(timespec="seconds")}

    try:
        r = query("""SELECT (SELECT COUNT(*) FROM t_lhp_batang) AS batang,
                            (SELECT COUNT(*) FROM t_penjualan)  AS penjualan,
                            (SELECT MAX(tanggal_skshhk) FROM t_penjualan) AS jual_terakhir""",
                  one=True)
        hasil["basis_data"] = {"status": "ok", "batang": r["batang"],
                               "penjualan": r["penjualan"],
                               "penjualan_terakhir": str(r["jual_terakhir"] or "")}
    except Exception as e:
        hasil["status"] = "gangguan"
        hasil["basis_data"] = {"status": "gagal", "pesan": str(e)[:200]}

    # Backup dianggap basi bila berkas terbarunya lebih tua dari 36 jam
    # (jadwal harian 02:00 masih dianggap wajar bila komputer sempat mati).
    try:
        # BACKUP_DIR bisa menunjuk ke folder induk (/backup) atau langsung ke
        # folder berkasnya (/backup/sipuhh); keduanya diterima.
        dasar = _os.environ.get("BACKUP_DIR", "/backup")
        berkas = sorted(
            _glob.glob(_os.path.join(dasar, "*.sql.gz"))
            + _glob.glob(_os.path.join(dasar, "sipuhh", "*.sql.gz")),
            key=_os.path.getmtime, reverse=True)
        if berkas:
            umur_jam = (_dt.datetime.now().timestamp() - _os.path.getmtime(berkas[0])) / 3600
            hasil["backup"] = {
                "status": "ok" if umur_jam <= 36 else "basi",
                "berkas": _os.path.basename(berkas[0]),
                "umur_jam": round(umur_jam, 1),
                "ukuran_mb": round(_os.path.getsize(berkas[0]) / 1048576, 1),
                "jumlah_tersimpan": len(berkas),
            }
            if umur_jam > 36:
                hasil["status"] = "gangguan"
        else:
            hasil["backup"] = {"status": "kosong"}
            hasil["status"] = "gangguan"
    except Exception as e:
        hasil["backup"] = {"status": "gagal", "pesan": str(e)[:200]}

    return jsonify(hasil), (200 if hasil["status"] == "ok" else 503)


APP_VERSION = "3.0.0"


@app.route("/api/version")
def version():
    """Versi terpasang. Publik (dipakai bar status & cek koneksi), jadi TIDAK memuat
    repo/token GitHub — dulu keduanya ikut terkirim ke siapa pun tanpa login."""
    return jsonify({"app": "SIPUHH", "version": APP_VERSION, "company": "PT. ITCI Kartika Utama"})


_UPDATE_TTL = 6 * 3600          # detik; GitHub membatasi permintaan tanpa token
_update_cache = {"ts": 0.0, "data": None}


def _angka_versi(v):
    bagian = (v or "").lstrip("vV").split(".")
    hasil = []
    for b in bagian[:3]:
        digit = "".join(c for c in b if c.isdigit())
        hasil.append(int(digit) if digit else 0)
    return tuple(hasil + [0] * (3 - len(hasil)))


def _cari_rilis_terbaru():
    """Tanya GitHub Releases dari SERVER (token tidak pernah ke peramban). None bila
    belum dikonfigurasi / gagal; galat jaringan tidak boleh mengganggu aplikasi."""
    import json as _json
    import re as _re
    import urllib.request
    rows = query("SELECT key, value FROM t_app_config WHERE key IN ('github_repo','github_token')") or []
    cfg = {r["key"]: (r["value"] or "").strip() for r in rows}
    m = _re.search(r"github\.com/([^/]+/[^/]+)", cfg.get("github_repo", "").replace(".git", ""))
    repo = m.group(1) if m else (cfg.get("github_repo", "") if _re.fullmatch(r"[^/\s]+/[^/\s]+", cfg.get("github_repo", "")) else "")
    if not repo:
        return None
    req = urllib.request.Request(f"https://api.github.com/repos/{repo}/releases/latest",
                                 headers={"Accept": "application/vnd.github+json", "User-Agent": "PUHH-IN"})
    if cfg.get("github_token"):
        req.add_header("Authorization", f"Bearer {cfg['github_token']}")
    with urllib.request.urlopen(req, timeout=8) as r:
        rel = _json.loads(r.read().decode("utf-8"))
    aset = rel.get("assets") or []

    def cari(*akhiran):
        for a in aset:
            if a.get("name", "").lower().endswith(akhiran):
                return a.get("browser_download_url")
        return None
    return {"versi": (rel.get("tag_name") or "").lstrip("vV"), "nama": rel.get("name") or rel.get("tag_name") or "",
            "url": rel.get("html_url"), "catatan": (rel.get("body") or "")[:600],
            "unduh_windows": cari("-setup.exe", ".msi"), "unduh_android": cari(".apk")}


@app.route("/api/update-check")
@jwt_required()
def update_check():
    """Ada versi lebih baru di GitHub Releases? Hasil disimpan 6 jam di memori server."""
    import time
    sekarang = time.time()
    if not _update_cache["data"] or sekarang - _update_cache["ts"] > _UPDATE_TTL or request.args.get("segar") == "1":
        try:
            _update_cache["data"] = _cari_rilis_terbaru() or {}
        except Exception as e:
            app.logger.warning("update-check gagal: %s", e)
            _update_cache["data"] = _update_cache["data"] or {}
        _update_cache["ts"] = sekarang
    d = _update_cache["data"] or {}
    ada = bool(d.get("versi")) and _angka_versi(d["versi"]) > _angka_versi(APP_VERSION)
    return jsonify({"terpasang": APP_VERSION, "ada_pembaruan": ada, **({"terbaru": d} if d else {})})


@app.route("/api/status")
def status():
    """Ringan — dipakai frontend untuk deteksi online/offline."""
    return jsonify({"online": True, "ts": __import__("datetime").datetime.utcnow().isoformat()}), 200

if __name__ == "__main__":
    print("=" * 55)
    print("  SIPUHH v2 — PT. ITCI Kartika Utama")
    print("  http://localhost:5000")
    print("=" * 55)
    debug = os.environ.get("FLASK_DEBUG", "false").lower() == "true"
    app.run(debug=debug, host="0.0.0.0", port=5000)
