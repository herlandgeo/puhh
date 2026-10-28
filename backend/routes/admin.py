"""
routes/admin.py - Superadmin: Query Editor + Landing Config
"""
import logging
import os, re, io
from flask import Blueprint, jsonify, request, send_from_directory
from utils.galat import ramah
from flask_jwt_extended import jwt_required, get_jwt_identity
from database import query, execute, execute_returning
from utils.auth_helper import role_required
from utils.permission import permission_required
from werkzeug.utils import secure_filename

bp_admin = Blueprint("admin", __name__, url_prefix="/api/admin")
logger = logging.getLogger(__name__)

UPLOAD_DIR = os.path.join(os.path.dirname(__file__), "..", "uploads")
os.makedirs(UPLOAD_DIR, exist_ok=True)

ALLOWED_IMG   = {"jpg", "jpeg", "png", "webp", "gif"}
ALLOWED_AUDIO = {"mp3", "ogg", "wav", "m4a"}

def _ext(filename):
    return filename.rsplit(".", 1)[-1].lower() if "." in filename else ""

# ─────────────────────────────────────────────────────────
# SERVE UPLOADS
# ─────────────────────────────────────────────────────────
@bp_admin.route("/uploads/<path:filename>", methods=["GET"])
def serve_upload(filename):
    return send_from_directory(UPLOAD_DIR, filename)


# ─────────────────────────────────────────────────────────
# LANDING CONFIG
# ─────────────────────────────────────────────────────────
@bp_admin.route("/landing-config", methods=["GET"])
def landing_config():
    rows = query("SELECT key, value FROM t_app_config WHERE key LIKE 'landing_%%'") or []
    cfg  = {r["key"]: r["value"] for r in rows}
    return jsonify({
        "photo_url":     cfg.get("landing_photo_url", ""),
        "audio_url":     cfg.get("landing_audio_url", ""),
        "audio_enabled": cfg.get("landing_audio_enabled", "true") == "true",
    })


@bp_admin.route("/landing-photo", methods=["POST"])
@jwt_required()
@role_required("superadmin")
def upload_landing_photo():
    if "file" not in request.files:
        return jsonify({"error": "File tidak ada"}), 400
    f = request.files["file"]
    if _ext(f.filename) not in ALLOWED_IMG:
        return jsonify({"error": "Format gambar tidak didukung (jpg/png/webp/gif)"}), 400

    filename = "landing_photo." + _ext(f.filename)
    # Remove old photos with different extension
    for fn in os.listdir(UPLOAD_DIR):
        if fn.startswith("landing_photo."):
            try: os.remove(os.path.join(UPLOAD_DIR, fn))
            except Exception:
                logger.warning("Gagal hapus foto lama '%s'", fn, exc_info=True)
    f.save(os.path.join(UPLOAD_DIR, filename))

    url = f"/api/admin/uploads/{filename}"
    execute("UPDATE t_app_config SET value=%s, updated_at=NOW() WHERE key='landing_photo_url'", (url,))
    return jsonify({"ok": True, "url": url})


@bp_admin.route("/landing-audio", methods=["POST"])
@jwt_required()
@role_required("superadmin")
def upload_landing_audio():
    if "file" not in request.files:
        return jsonify({"error": "File tidak ada"}), 400
    f = request.files["file"]
    if _ext(f.filename) not in ALLOWED_AUDIO:
        return jsonify({"error": "Format audio tidak didukung (mp3/ogg/wav/m4a)"}), 400

    filename = "landing_audio." + _ext(f.filename)
    for fn in os.listdir(UPLOAD_DIR):
        if fn.startswith("landing_audio."):
            try: os.remove(os.path.join(UPLOAD_DIR, fn))
            except Exception:
                logger.warning("Gagal hapus audio lama '%s'", fn, exc_info=True)
    f.save(os.path.join(UPLOAD_DIR, filename))

    url = f"/api/admin/uploads/{filename}"
    execute("UPDATE t_app_config SET value=%s, updated_at=NOW() WHERE key='landing_audio_url'", (url,))
    return jsonify({"ok": True, "url": url})


@bp_admin.route("/landing-audio-toggle", methods=["POST"])
@jwt_required()
@role_required("superadmin")
def toggle_landing_audio():
    enabled = (request.get_json() or {}).get("enabled", True)
    execute("UPDATE t_app_config SET value=%s, updated_at=NOW() WHERE key='landing_audio_enabled'",
            ("true" if enabled else "false",))
    return jsonify({"ok": True, "enabled": enabled})


# ─────────────────────────────────────────────────────────
# TTD SIGNATURE - gambar tanda tangan untuk Rekap Bulanan
# ─────────────────────────────────────────────────────────
@bp_admin.route("/rekap-ttd-signature", methods=["GET"])
@jwt_required()
def get_rekap_ttd_signature():
    row = query("SELECT value FROM t_app_config WHERE key='rekap_ttd_signature'", one=True)
    return jsonify({"url": (row["value"] if row and row.get("value") else "")})


@bp_admin.route("/rekap-ttd-signature", methods=["POST"])
@jwt_required()
@role_required("admin")
def upload_rekap_ttd_signature():
    if "file" not in request.files:
        return jsonify({"error": "File tidak ada"}), 400
    f = request.files["file"]
    if _ext(f.filename) not in ALLOWED_IMG:
        return jsonify({"error": "Format gambar tidak didukung (jpg/png/webp/gif)"}), 400
    filename = "rekap_ttd_signature." + _ext(f.filename)
    for fn in os.listdir(UPLOAD_DIR):
        if fn.startswith("rekap_ttd_signature."):
            try: os.remove(os.path.join(UPLOAD_DIR, fn))
            except Exception:
                logger.warning("Gagal hapus TTD lama '%s'", fn, exc_info=True)
    f.save(os.path.join(UPLOAD_DIR, filename))
    url = f"/api/admin/uploads/{filename}"
    execute("INSERT INTO t_app_config (key, value) VALUES ('rekap_ttd_signature', %s) "
            "ON CONFLICT (key) DO UPDATE SET value=%s, updated_at=NOW()", (url, url))
    return jsonify({"ok": True, "url": url})


@bp_admin.route("/rekap-ttd-signature", methods=["DELETE"])
@jwt_required()
@role_required("admin")
def delete_rekap_ttd_signature():
    for fn in os.listdir(UPLOAD_DIR):
        if fn.startswith("rekap_ttd_signature."):
            try: os.remove(os.path.join(UPLOAD_DIR, fn))
            except Exception:
                logger.warning("Gagal hapus TTD '%s'", fn, exc_info=True)
    execute("DELETE FROM t_app_config WHERE key='rekap_ttd_signature'")
    return jsonify({"ok": True})


# ─────────────────────────────────────────────────────────
# APP CONFIG - GitHub repo untuk update check
# ─────────────────────────────────────────────────────────
@bp_admin.route("/config/github", methods=["GET", "POST"])
@jwt_required()
@permission_required("view_app_config")
def config_github():
    if request.method == "GET":
        rows = query("SELECT key, value FROM t_app_config WHERE key IN ('github_repo','github_token')") or []
        cfg  = {r["key"]: r["value"] for r in rows}
        return jsonify({"github_repo": cfg.get("github_repo",""), "github_token": cfg.get("github_token","")})
    data  = request.get_json() or {}
    repo  = (data.get("github_repo")  or "").strip()
    token = (data.get("github_token") or "").strip()
    for key, val in [("github_repo", repo), ("github_token", token)]:
        execute(
            "INSERT INTO t_app_config (key, value) VALUES (%s, %s) "
            "ON CONFLICT (key) DO UPDATE SET value=%s, updated_at=NOW()",
            (key, val, val)
        )
    return jsonify({"ok": True})


# ─────────────────────────────────────────────────────────
# QUERY EDITOR - Superadmin only, SELECT only
# ─────────────────────────────────────────────────────────
_FORBIDDEN = re.compile(
    r"\b(INSERT|UPDATE|DELETE|DROP|TRUNCATE|ALTER|CREATE|GRANT|REVOKE|EXEC|EXECUTE|"
    r"COPY|VACUUM|ANALYZE|REINDEX|CLUSTER|COMMENT|RULE|TRIGGER|FUNCTION|PROCEDURE|"
    r"SEQUENCE|SCHEMA|DATABASE|ROLE|USER|INDEX|VIEW|MATERIALIZED|"
    r"INTO|LOCK|SET|DO|CALL|LISTEN|NOTIFY|PREPARE|DEALLOCATE|"
    r"PG_SLEEP\w*|PG_TERMINATE_BACKEND|PG_CANCEL_BACKEND|PG_READ_\w+|PG_LS_DIR|"
    r"PG_RELOAD_CONF|PG_ADVISORY\w*|SET_CONFIG|LO_\w+|DBLINK\w*|NEXTVAL|SETVAL)\b",
    re.IGNORECASE
)

_BATAS_WAKTU_MS = 15000


def _safe_sql(sql: str) -> str | None:
    """Return error message if SQL is unsafe, else None."""
    s = sql.strip()
    if not s:
        return "Query kosong"
    # Harus diawali SELECT
    if not re.match(r"^\s*SELECT\b", s, re.IGNORECASE):
        return "Hanya SELECT yang diizinkan"
    if ";" in s:
        return "Hanya satu perintah yang diizinkan (tanpa titik koma di tengah)"
    if _FORBIDDEN.search(s):
        return "Query mengandung kata kunci terlarang"
    return None


def _bersihkan_sql(sql: str) -> str:
    """Buang titik koma penutup supaya LIMIT bisa ditambahkan di belakangnya."""
    return sql.strip().rstrip(";").rstrip()


def _jalankan_baca_saja(sql: str) -> list:
    """Jalankan SELECT dalam transaksi read-only dengan batas waktu.

    Kata kunci terlarang hanya lapis pertama; yang menjaga sungguhan adalah
    transaksi READ ONLY + statement_timeout di sini. `%` ditulis apa adanya
    (mis. LIKE '%x%') karena tidak ada parameter yang dikirim.
    """
    import psycopg2.extras
    from database import get_conn
    with get_conn() as conn:
        cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
        cur.execute("SET TRANSACTION READ ONLY")
        cur.execute(f"SET LOCAL statement_timeout = {_BATAS_WAKTU_MS}")
        cur.execute(sql)
        return [dict(r) for r in cur.fetchall()]


def _pesan_query(e: Exception) -> str:
    """Pesan galat SQL untuk superadmin: cukup alasan utama, tanpa jejak internal."""
    diag = getattr(e, "diag", None)
    utama = getattr(diag, "message_primary", None)
    if getattr(e, "pgcode", None) == "57014":
        return f"Query dihentikan: melewati batas {_BATAS_WAKTU_MS // 1000} detik."
    return utama or ramah(e)


@bp_admin.route("/query", methods=["POST"])
@jwt_required()
@role_required("superadmin")
def run_query():
    d    = request.get_json() or {}
    sql  = _bersihkan_sql(d.get("sql") or "")
    try:
        limit = max(1, min(int(d.get("limit", 5000)), 10000))
    except (TypeError, ValueError):
        return jsonify({"error": "Batas baris harus berupa angka"}), 400

    err = _safe_sql(sql)
    if err:
        return jsonify({"error": err}), 400

    # Tambahkan LIMIT jika belum ada
    if not re.search(r"\bLIMIT\b", sql, re.IGNORECASE):
        sql = f"{sql} LIMIT {limit}"

    try:
        rows = _jalankan_baca_saja(sql)
        return jsonify({
            "ok":    True,
            "rows":  rows,
            "count": len(rows),
            "sql":   sql,
        })
    except Exception as e:
        return jsonify({"error": _pesan_query(e)}), 400


@bp_admin.route("/query/export", methods=["POST"])
@jwt_required()
@role_required("superadmin")
def export_query():
    d      = request.get_json() or {}
    sql    = _bersihkan_sql(d.get("sql") or "")
    fmt    = d.get("format", "xlsx")  # xlsx | csv
    try:
        limit = max(1, min(int(d.get("limit", 50000)), 50000))
    except (TypeError, ValueError):
        return jsonify({"error": "Batas baris harus berupa angka"}), 400

    err = _safe_sql(sql)
    if err:
        return jsonify({"error": err}), 400

    if not re.search(r"\bLIMIT\b", sql, re.IGNORECASE):
        sql = f"{sql} LIMIT {limit}"

    try:
        rows = _jalankan_baca_saja(sql)
    except Exception as e:
        return jsonify({"error": _pesan_query(e)}), 400

    if fmt == "csv":
        import csv
        buf = io.StringIO()
        if rows:
            writer = csv.DictWriter(buf, fieldnames=list(rows[0].keys()))
            writer.writeheader()
            writer.writerows(rows)
        from flask import Response
        return Response(
            buf.getvalue().encode("utf-8-sig"),
            mimetype="text/csv",
            headers={"Content-Disposition": "attachment; filename=query_result.csv"}
        )

    # Default: xlsx
    try:
        from openpyxl import Workbook
        from openpyxl.styles import PatternFill, Font, Alignment
        wb = Workbook()
        ws = wb.active
        ws.title = "Query Result"

        if rows:
            headers = list(rows[0].keys())
            # Header row
            hdr_fill = PatternFill("solid", fgColor="0D7A6E")
            hdr_font = Font(name="DIN Light", bold=True, color="FFFFFF", size=10)
            for ci, h in enumerate(headers, 1):
                c = ws.cell(row=1, column=ci, value=h)
                c.fill = hdr_fill
                c.font = hdr_font
                c.alignment = Alignment(horizontal="center")

            # Data rows
            for ri, row in enumerate(rows, 2):
                for ci, h in enumerate(headers, 1):
                    ws.cell(row=ri, column=ci, value=row.get(h))

            # Auto width
            for ci, h in enumerate(headers, 1):
                ws.column_dimensions[ws.cell(1, ci).column_letter].width = max(12, min(40, len(str(h))+4))

        buf = io.BytesIO()
        wb.save(buf)
        buf.seek(0)
        from flask import send_file
        return send_file(buf,
            mimetype="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            as_attachment=True, download_name="PUHH_Query_Result.xlsx")
    except ImportError:
        return jsonify({"error": "openpyxl tidak terinstall"}), 500


# ─────────────────────────────────────────────────────────
# DAFTAR TABEL - untuk autocomplete query editor
# ─────────────────────────────────────────────────────────
@bp_admin.route("/tables", methods=["GET"])
@jwt_required()
@role_required("superadmin")
def list_tables():
    rows = query("""
        SELECT table_name,
               (SELECT COUNT(*) FROM information_schema.columns
                WHERE table_name = t.table_name AND table_schema='public') AS col_count
        FROM information_schema.tables t
        WHERE table_schema='public' AND table_type='BASE TABLE'
        ORDER BY table_name
    """) or []
    cols = query("""
        SELECT table_name, column_name, data_type
        FROM information_schema.columns
        WHERE table_schema='public'
        ORDER BY table_name, ordinal_position
    """) or []
    col_map = {}
    for c in cols:
        col_map.setdefault(c["table_name"], []).append({
            "name": c["column_name"], "type": c["data_type"]
        })
    return jsonify({
        "tables": [{"name": r["table_name"], "col_count": r["col_count"],
                    "columns": col_map.get(r["table_name"], [])} for r in rows]
    })


# ─────────────────────────────────────────────────────────
# MANAJEMEN HAK AKSES (m_role_permission)
# ─────────────────────────────────────────────────────────

@bp_admin.route("/permissions", methods=["GET"])
@jwt_required()
@role_required("admin")
def get_permissions():
    rows = query("""
        SELECT feature_key, feature_label, feature_group,
               viewer, operator, admin_role, superadmin,
               is_locked, lock_note, sort_order
        FROM m_role_permission
        ORDER BY sort_order, id
    """)
    return jsonify(rows or [])


# ─────────────────────────────────────────────────────────
# BACKUP DATA - export semua tabel ke ZIP berisi CSV
# ─────────────────────────────────────────────────────────
@bp_admin.route("/backup", methods=["GET"])
@jwt_required()
@permission_required("backup_database")
def backup_data():
    import csv, datetime as dt, subprocess
    from io import StringIO
    from zipfile import ZipFile, ZIP_DEFLATED
    from flask import send_file as _sf
    from urllib.parse import urlparse, unquote

    # Tabel besar (>50K rows) - batasi CSV agar tidak timeout
    LARGE_TABLE_LIMIT = {
        "t_lhc": 10000,
        "t_lhc_backup": 0,      # skip
        "audit_log": 5000,
    }
    DEFAULT_LIMIT = 50000

    tables = query("""
        SELECT table_name FROM information_schema.tables
        WHERE table_schema='public' AND table_type='BASE TABLE'
        ORDER BY table_name
    """) or []

    today  = dt.date.today().isoformat().replace("-", "")
    db_url = os.environ.get("DATABASE_URL", "")

    buf = io.BytesIO()
    with ZipFile(buf, 'w', compression=ZIP_DEFLATED) as zf:
        # ── Kumpulkan data sekaligus (CSV + SQLite pakai data yg sama) ─
        import sqlite3
        table_cache = {}

        for tbl in tables:
            tname = tbl["table_name"]
            limit = LARGE_TABLE_LIMIT.get(tname, DEFAULT_LIMIT)
            if limit == 0:
                continue
            try:
                rows = query(f'SELECT * FROM "{tname}" LIMIT {limit}') or []
            except Exception:
                continue
            if not rows:
                continue
            table_cache[tname] = rows
            csv_buf = StringIO()
            writer  = csv.DictWriter(csv_buf, fieldnames=list(rows[0].keys()))
            writer.writeheader()
            for r in rows:
                writer.writerow({k: (str(v) if v is not None else '') for k, v in r.items()})
            zf.writestr(f"csv/{tname}.csv", csv_buf.getvalue())

        # ── SQLite .db (in-memory, serialize ke bytes) ────────
        try:
            sc = sqlite3.connect(':memory:')
            for tname, rows in table_cache.items():
                cols     = list(rows[0].keys())
                col_defs = ', '.join(f'"{c}" TEXT' for c in cols)
                sc.execute(f'CREATE TABLE "{tname}" ({col_defs})')
                sc.executemany(
                    f'INSERT INTO "{tname}" VALUES ({", ".join("?" * len(cols))})',
                    [[str(v) if v is not None else None for v in r.values()] for r in rows],
                )
            sc.commit()
            db_bytes = sc.serialize()   # Python 3.11+ - hasilkan binary .db
            sc.close()
            zf.writestr(f"sipuhh_data_{today}.db", db_bytes)
        except Exception as _e:
            import logging
            logging.warning(f"SQLite backup gagal: {_e}")

        # ── SQL dump via pg_dump ───────────────────────────────
        if db_url:
            try:
                # Decode URL untuk pg_dump (handle %40 → @, dll.)
                parsed = urlparse(db_url)
                pg_env = os.environ.copy()
                pg_env["PGPASSWORD"] = unquote(parsed.password or "")
                pg_env["PGSSLMODE"]  = "require"
                pg_args = [
                    "pg_dump",
                    f"--host={parsed.hostname}",
                    f"--port={parsed.port or 5432}",
                    f"--username={unquote(parsed.username or '')}",
                    f"--dbname={parsed.path.lstrip('/')}",
                    "--no-password",
                    "--data-only",
                    "--no-privileges",
                    "--no-owner",
                ]
                result = subprocess.run(
                    pg_args, capture_output=True, timeout=240, env=pg_env
                )
                if result.returncode == 0 and result.stdout:
                    zf.writestr(f"sipuhh_dump_{today}.sql", result.stdout)
                else:
                    logger.warning("pg_dump gagal (kode %s), ZIP backup tanpa dump SQL: %s",
                                   result.returncode, (result.stderr or b"")[:300].decode("utf-8", "replace"))
            except Exception:
                logger.warning("pg_dump tidak bisa dijalankan, ZIP backup tanpa dump SQL", exc_info=True)

    buf.seek(0)
    return _sf(buf, as_attachment=True,
               download_name=f"backup_sipuhh_{today}.zip",
               mimetype="application/zip")


@bp_admin.route("/permissions/<feature_key>", methods=["PUT"])
@jwt_required()
@role_required("superadmin")
def update_permission(feature_key):
    uid = int(get_jwt_identity())
    row = query("SELECT * FROM m_role_permission WHERE feature_key=%s", (feature_key,), one=True)
    if not row:
        return jsonify({"error": "Feature tidak ditemukan"}), 404

    d = request.get_json() or {}
    sets, vals = [], []
    for col in ("viewer", "operator", "admin_role", "superadmin"):
        if col in d:
            sets.append(f"{col}=%s")
            vals.append(bool(d[col]))
    if not sets:
        return jsonify({"ok": True})
    sets += ["updated_at=NOW()", "updated_by=%s"]
    vals += [uid, feature_key]
    execute(f"UPDATE m_role_permission SET {', '.join(sets)} WHERE feature_key=%s", vals)
    return jsonify({"ok": True})
