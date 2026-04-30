"""
routes/template.py — Manajemen Template & Konfigurasi Laporan SIPUHH v2

GET  /api/template/files                     — daftar semua template
GET  /api/template/files/<key>/download      — download file template
POST /api/template/files/<key>/upload        — upload/replace file template
POST /api/template/files/<key>/generate      — generate template dasar baru
GET  /api/template/config                    — semua konfigurasi laporan
PUT  /api/template/config                    — update konfigurasi laporan
GET  /api/template/email-config              — SMTP config
PUT  /api/template/email-config              — update SMTP config
POST /api/template/email-config/test         — test kirim email
"""

import io
import smtplib
import ssl
from pathlib import Path
from flask import Blueprint, jsonify, request, send_file
from flask_jwt_extended import jwt_required
from database import query, execute, execute_returning
from utils.auth_helper import role_required

bp_template = Blueprint("template", __name__, url_prefix="/api/template")

# ── Paths ──────────────────────────────────────────────────
TEMPLATE_DIR = Path(__file__).parent.parent / "templates"
ALLOWED_EXT  = {".xlsx", ".xls", ".docx", ".doc", ".pdf"}

# ── Daftar file template yang dikelola ─────────────────────
# mode: "file"    → file fisik permanen (LMKB), upload/download
# mode: "hybrid"  → bisa pakai template file ATAU fallback ke kode
#                   Tombol: Generate Template, Download, Upload
MANAGED_FILES = {
    # ── LMKB ───────────────────────────────────────────────
    "lmkb/LMKB_ANTARA.xlsx": {
        "label":      "LMKB TPK Antara KM88",
        "tipe":       "xlsx",
        "jenis":      "LMKB",
        "mode":       "file",
        "keterangan": "Template Excel resmi LMKB untuk TPK Antara KM88",
    },
    "lmkb/LMKB_KM88.xlsx": {
        "label":      "LMKB TPK Hutan KM88",
        "tipe":       "xlsx",
        "jenis":      "LMKB",
        "mode":       "file",
        "keterangan": "Template Excel resmi LMKB untuk TPK Hutan KM88",
    },
    "lmkb/LMKB_KM41.xlsx": {
        "label":      "LMKB TPK Hutan KM41",
        "tipe":       "xlsx",
        "jenis":      "LMKB",
        "mode":       "file",
        "keterangan": "Template Excel resmi LMKB untuk TPK Hutan KM41",
    },

    # ── BAP ────────────────────────────────────────────────
    "bap/BAP_BASTK.docx": {
        "label":      "BAP Serah Terima Kayu (BASTK)",
        "tipe":       "docx",
        "jenis":      "BAP",
        "mode":       "hybrid",
        "keterangan": "Template Word BAP BASTK — edit di Word lalu upload. Fallback ke kode jika belum ada file.",
        "form_no":    "ITCI.FRM.PUH.01.09.00",
        "generator":  "bap_bastk",
    },
    "bap/BAP_BAPB.docx": {
        "label":      "BAP Pengukuran Bersama (BAPB)",
        "tipe":       "docx",
        "jenis":      "BAP",
        "mode":       "hybrid",
        "keterangan": "Template Word BAP BAPB — edit di Word lalu upload. Fallback ke kode jika belum ada file.",
        "form_no":    "ITCI.FRM.PUH.01.10.00",
        "generator":  "bap_bapb",
    },
    "bap/Lampiran_BAPB.xlsx": {
        "label":      "Lampiran BAPB (Daftar Batang)",
        "tipe":       "xlsx",
        "jenis":      "BAP",
        "mode":       "hybrid",
        "keterangan": "Template Excel Lampiran BAPB — edit di Excel lalu upload. Fallback ke kode jika belum ada file.",
        "form_no":    "ITCI.FRM.PUH.01.10.00",
        "generator":  "lampiran_bapb",
    },

    # ── Rekap ──────────────────────────────────────────────
    "rekap/Rekap_Penjualan.xlsx": {
        "label":      "Rekap Penjualan Kayu Bulat",
        "tipe":       "xlsx",
        "jenis":      "Rekap",
        "mode":       "hybrid",
        "keterangan": "Template Excel Rekap Penjualan — edit styling di Excel lalu upload. Fallback ke kode jika belum ada file.",
        "generator":  "rekap_penjualan",
    },
    "rekap/Rekap_SKSHHK.docx": {
        "label":      "Rekap SKSHHK (Word)",
        "tipe":       "docx",
        "jenis":      "Rekap",
        "mode":       "hybrid",
        "keterangan": "Template Word Rekap SKSHHK — edit di Word lalu upload. Fallback ke kode jika belum ada file.",
        "generator":  "rekap_skshhk",
    },
}


# ── Helper ─────────────────────────────────────────────────
def _safe_key(nama: str) -> str | None:
    clean = nama.replace("__", "/", 1)
    if clean in MANAGED_FILES:
        return clean
    for k in MANAGED_FILES:
        if k.endswith("/" + nama) or k == nama:
            return k
    return None

MIME_MAP = {
    ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    ".xls":  "application/vnd.ms-excel",
    ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ".doc":  "application/msword",
    ".pdf":  "application/pdf",
}


# ══════════════════════════════════════════════════════════
# FILE TEMPLATE ENDPOINTS
# ══════════════════════════════════════════════════════════

@bp_template.route("/files")
@jwt_required()
def list_files():
    result = []
    for rel_path, meta in MANAGED_FILES.items():
        full = TEMPLATE_DIR / rel_path
        entry = {
            "key":        rel_path,
            "nama_file":  full.name,
            "label":      meta["label"],
            "tipe":       meta["tipe"],
            "jenis":      meta["jenis"],
            "mode":       meta["mode"],
            "keterangan": meta["keterangan"],
            "form_no":    meta.get("form_no"),
            "generator":  meta.get("generator"),
        }
        if full.exists():
            stat = full.stat()
            entry.update({"ada": True, "ukuran_kb": round(stat.st_size / 1024, 1), "diperbarui": stat.st_mtime})
        else:
            entry.update({"ada": False, "ukuran_kb": None, "diperbarui": None})
        result.append(entry)
    return jsonify(result)


@bp_template.route("/files/<path:nama>/download")
@jwt_required()
def download_file(nama):
    key = _safe_key(nama)
    if not key:
        return jsonify({"error": "File tidak ditemukan"}), 404
    meta = MANAGED_FILES[key]
    if meta["mode"] == "kode":
        return jsonify({"error": "Dokumen ini di-generate dari kode, tidak ada file statis yang bisa diunduh"}), 400
    full = TEMPLATE_DIR / key
    if not full.exists():
        return jsonify({"error": f"File '{full.name}' belum ada di server"}), 404
    resp = send_file(
        io.BytesIO(full.read_bytes()),
        as_attachment=True,
        download_name=full.name,
        mimetype=MIME_MAP.get(full.suffix.lower(), "application/octet-stream"),
    )
    # Pastikan browser/proxy tidak cache file template — selalu ambil versi terbaru
    resp.headers["Cache-Control"] = "no-store, no-cache, must-revalidate, max-age=0"
    resp.headers["Pragma"] = "no-cache"
    resp.headers["Expires"] = "0"
    return resp


@bp_template.route("/files/<path:nama>/generate", methods=["POST"])
@jwt_required()
@role_required("superadmin")
def generate_template(nama):
    """
    Generate (atau regenerate) file template dasar untuk mode hybrid.
    Jika file sudah ada, parameter overwrite=true diperlukan.
    """
    key = _safe_key(nama)
    if not key:
        return jsonify({"error": "Key file tidak dikenal"}), 400

    meta = MANAGED_FILES[key]
    if meta["mode"] not in ("hybrid",):
        return jsonify({"error": f"File '{key}' tidak mendukung generate (mode: {meta['mode']})"}), 400

    gen_key = meta.get("generator")
    if not gen_key:
        return jsonify({"error": "Tidak ada generator untuk file ini"}), 400

    overwrite = request.get_json(silent=True) or {}
    overwrite  = overwrite.get("overwrite", False)

    target = TEMPLATE_DIR / key
    if target.exists() and not overwrite:
        return jsonify({
            "error": "File template sudah ada. Kirim {\"overwrite\": true} untuk menimpa.",
            "ada": True,
        }), 409

    try:
        from services.template_generator import (
            buat_template_bap_bastk, buat_template_bap_bapb,
            buat_template_rekap_skshhk, buat_template_rekap_penjualan,
            buat_template_lampiran_bapb,
        )
        GEN_MAP = {
            "bap_bastk":      buat_template_bap_bastk,
            "bap_bapb":       buat_template_bap_bapb,
            "rekap_skshhk":   buat_template_rekap_skshhk,
            "rekap_penjualan":buat_template_rekap_penjualan,
            "lampiran_bapb":  buat_template_lampiran_bapb,
        }
        fn = GEN_MAP.get(gen_key)
        if not fn:
            return jsonify({"error": f"Generator '{gen_key}' tidak ditemukan"}), 500

        target.parent.mkdir(parents=True, exist_ok=True)
        buf = fn()
        target.write_bytes(buf)
        stat = target.stat()
        return jsonify({
            "ok":        True,
            "key":       key,
            "nama":      target.name,
            "ukuran_kb": round(stat.st_size / 1024, 1),
            "pesan":     f"Template dasar '{target.name}' berhasil di-generate. Silakan download, edit, lalu upload kembali.",
        })
    except Exception as e:
        return jsonify({"error": f"Gagal generate template: {e}"}), 500


@bp_template.route("/files/<path:nama>/upload", methods=["POST"])
@jwt_required()
@role_required("superadmin")
def upload_file(nama):
    key = _safe_key(nama)
    if not key:
        return jsonify({"error": "Key file tidak dikenal"}), 400
    meta = MANAGED_FILES[key]
    if meta["mode"] not in ("file", "hybrid"):
        return jsonify({"error": "Mode file ini tidak mendukung upload"}), 400
    if "file" not in request.files:
        return jsonify({"error": "Field 'file' tidak ada"}), 400
    f = request.files["file"]
    if not f.filename:
        return jsonify({"error": "File kosong"}), 400
    ext = Path(f.filename).suffix.lower()
    if ext not in ALLOWED_EXT:
        return jsonify({"error": f"Ekstensi '{ext}' tidak diizinkan"}), 400
    target = TEMPLATE_DIR / key
    if ext != target.suffix.lower():
        return jsonify({"error": f"Ekstensi harus '{target.suffix}', dikirim '{ext}'"}), 400
    target.parent.mkdir(parents=True, exist_ok=True)
    f.save(str(target))
    stat = target.stat()
    return jsonify({
        "ok": True, "key": key, "nama": target.name,
        "ukuran_kb": round(stat.st_size / 1024, 1),
        "pesan": f"Template '{target.name}' berhasil diperbarui",
    })


@bp_template.route("/files/<path:nama>/upload-html", methods=["POST"])
@jwt_required()
@role_required("superadmin")
def upload_html(nama):
    """
    Menerima HTML dari editor TipTap dan mengkonversi ke file .docx lalu menyimpan sebagai template.
    Body JSON: { "html": "<html>...</html>" }
    """
    key = _safe_key(nama)
    if not key:
        return jsonify({"error": "Key file tidak dikenal"}), 400
    meta = MANAGED_FILES[key]
    if meta["tipe"] != "docx":
        return jsonify({"error": "Endpoint ini hanya untuk template .docx"}), 400
    if meta["mode"] not in ("hybrid",):
        return jsonify({"error": "Mode file ini tidak mendukung editor HTML"}), 400

    data = request.get_json() or {}
    html_content = data.get("html", "").strip()
    if not html_content:
        return jsonify({"error": "Konten HTML tidak boleh kosong"}), 400

    try:
        from htmldocx import HtmlToDocx
        parser = HtmlToDocx()
        doc    = parser.parse_html_string(html_content)

        target = TEMPLATE_DIR / key
        target.parent.mkdir(parents=True, exist_ok=True)
        doc.save(str(target))

        stat = target.stat()
        return jsonify({
            "ok":        True,
            "key":       key,
            "nama":      target.name,
            "ukuran_kb": round(stat.st_size / 1024, 1),
            "pesan":     f"Template '{target.name}' berhasil disimpan dari editor",
        })
    except Exception as e:
        return jsonify({"error": f"Gagal konversi HTML ke DOCX: {e}"}), 500


@bp_template.route("/files/<path:nama>/read-html", methods=["GET"])
@jwt_required()
def read_html(nama):
    """
    Membaca file .docx lalu mengkonversi ke HTML untuk ditampilkan di editor TipTap.
    """
    key = _safe_key(nama)
    if not key:
        return jsonify({"error": "Key file tidak dikenal"}), 404
    meta = MANAGED_FILES[key]
    if meta["tipe"] != "docx":
        return jsonify({"error": "Endpoint ini hanya untuk template .docx"}), 400

    full = TEMPLATE_DIR / key
    if not full.exists():
        return jsonify({"ada": False, "html": ""}), 200

    try:
        import mammoth
        with open(str(full), "rb") as f:
            result = mammoth.convert_to_html(f)
        return jsonify({"ada": True, "html": result.value})
    except ImportError:
        # mammoth tidak tersedia — kembalikan placeholder
        return jsonify({"ada": True, "html": "<p>Konversi docx→HTML memerlukan mammoth. Silakan edit langsung.</p>"})
    except Exception as e:
        return jsonify({"error": f"Gagal membaca template: {e}"}), 500


# ══════════════════════════════════════════════════════════
# KONFIGURASI LAPORAN
# ══════════════════════════════════════════════════════════

@bp_template.route("/config")
@jwt_required()
def get_config():
    rows = query(
        "SELECT kunci, nilai, label, grup, urutan, tipe "
        "FROM m_konfigurasi_laporan ORDER BY grup, urutan"
    )
    grouped = {}
    for r in rows:
        g = r["grup"] or "Umum"
        grouped.setdefault(g, []).append(r)
    return jsonify({"grouped": grouped, "flat": rows})


@bp_template.route("/config", methods=["PUT"])
@jwt_required()
@role_required("superadmin")
def update_config():
    data = request.get_json() or {}
    if not data:
        return jsonify({"error": "Body kosong"}), 400
    updated = 0
    for kunci, nilai in data.items():
        if query("SELECT kunci FROM m_konfigurasi_laporan WHERE kunci=%s", (kunci,), one=True):
            execute(
                "UPDATE m_konfigurasi_laporan SET nilai=%s, updated_at=NOW() WHERE kunci=%s",
                (str(nilai) if nilai is not None else None, kunci)
            )
            updated += 1
    return jsonify({"ok": True, "updated": updated, "pesan": f"{updated} konfigurasi berhasil disimpan"})


# ══════════════════════════════════════════════════════════
# EMAIL CONFIG (SMTP)
# ══════════════════════════════════════════════════════════

@bp_template.route("/email-config")
@jwt_required()
@role_required("superadmin")
def get_email_config():
    cfg = query("SELECT * FROM m_email_config ORDER BY id LIMIT 1", one=True)
    if cfg:
        cfg = dict(cfg)
        cfg.pop("smtp_pass", None)   # jangan kirim password ke frontend
        cfg["smtp_pass"] = ""        # kosong agar form tidak crash
    return jsonify(cfg or {})


@bp_template.route("/email-config", methods=["PUT"])
@jwt_required()
@role_required("superadmin")
def update_email_config():
    d = request.get_json() or {}
    for f in ["smtp_host", "smtp_port", "smtp_user", "from_email"]:
        if not d.get(f):
            return jsonify({"error": f"Field '{f}' wajib diisi"}), 400

    existing = query("SELECT id FROM m_email_config ORDER BY id LIMIT 1", one=True)
    use_tls  = bool(d.get("use_tls", True))
    aktif    = bool(d.get("aktif", True))
    keterangan = d.get("keterangan", "")
    from_name  = d.get("from_name", "SIPUHH ITCI")

    if existing:
        eid = existing["id"]
        if d.get("smtp_pass"):  # only update password if provided
            execute(
                "UPDATE m_email_config SET smtp_host=%s,smtp_port=%s,smtp_user=%s,smtp_pass=%s,"
                "from_name=%s,from_email=%s,use_tls=%s,aktif=%s,keterangan=%s,updated_at=NOW() WHERE id=%s",
                (d["smtp_host"], int(d["smtp_port"]), d["smtp_user"], d["smtp_pass"],
                 from_name, d["from_email"], use_tls, aktif, keterangan, eid)
            )
        else:
            execute(
                "UPDATE m_email_config SET smtp_host=%s,smtp_port=%s,smtp_user=%s,"
                "from_name=%s,from_email=%s,use_tls=%s,aktif=%s,keterangan=%s,updated_at=NOW() WHERE id=%s",
                (d["smtp_host"], int(d["smtp_port"]), d["smtp_user"],
                 from_name, d["from_email"], use_tls, aktif, keterangan, eid)
            )
    else:
        if not d.get("smtp_pass"):
            return jsonify({"error": "Password SMTP wajib diisi untuk konfigurasi baru"}), 400
        execute_returning(
            "INSERT INTO m_email_config(smtp_host,smtp_port,smtp_user,smtp_pass,from_name,from_email,use_tls,aktif,keterangan)"
            " VALUES(%s,%s,%s,%s,%s,%s,%s,%s,%s) RETURNING id",
            (d["smtp_host"], int(d["smtp_port"]), d["smtp_user"], d["smtp_pass"],
             from_name, d["from_email"], use_tls, aktif, keterangan)
        )
    return jsonify({"ok": True, "pesan": "Konfigurasi email berhasil disimpan"})


@bp_template.route("/email-config/test", methods=["POST"])
@jwt_required()
@role_required("superadmin")
def test_email():
    """Kirim email test menggunakan konfigurasi yang tersimpan."""
    d = request.get_json() or {}
    to_email = (d.get("to_email") or "").strip()
    if not to_email:
        return jsonify({"error": "Alamat email tujuan wajib diisi"}), 400

    cfg = query("SELECT * FROM m_email_config WHERE aktif=TRUE ORDER BY id LIMIT 1", one=True)
    if not cfg:
        return jsonify({"error": "Konfigurasi SMTP belum diatur atau tidak aktif"}), 503

    try:
        from email.mime.multipart import MIMEMultipart
        from email.mime.text import MIMEText

        msg = MIMEMultipart("mixed")
        msg["Subject"] = "Test Email — SIPUHH v2"
        msg["From"]    = f"{cfg['from_name']} <{cfg['from_email']}>"
        msg["To"]      = to_email
        msg.attach(MIMEText(
            "<html><body><p>Ini adalah <b>email test</b> dari sistem SIPUHH v2.</p>"
            "<p>Konfigurasi SMTP berhasil dan email dapat terkirim.</p>"
            "<p style='color:#64748b;font-size:12px'>— PT. ITCI Kartika Utama</p>"
            "</body></html>", "html", "utf-8"
        ))

        context = ssl.create_default_context()
        port = int(cfg["smtp_port"])
        if cfg["use_tls"]:
            with smtplib.SMTP(cfg["smtp_host"], port, timeout=10) as server:
                server.ehlo(); server.starttls(context=context); server.ehlo()
                server.login(cfg["smtp_user"], cfg["smtp_pass"])
                server.sendmail(cfg["from_email"], to_email, msg.as_bytes())
        else:
            with smtplib.SMTP_SSL(cfg["smtp_host"], port, context=context, timeout=10) as server:
                server.login(cfg["smtp_user"], cfg["smtp_pass"])
                server.sendmail(cfg["from_email"], to_email, msg.as_bytes())

        return jsonify({"ok": True, "pesan": f"Email test berhasil dikirim ke {to_email}"})

    except smtplib.SMTPAuthenticationError:
        return jsonify({"error": "Autentikasi gagal — cek username/password SMTP"}), 502
    except smtplib.SMTPConnectError:
        return jsonify({"error": f"Tidak dapat terhubung ke {cfg['smtp_host']}:{cfg['smtp_port']}"}), 502
    except Exception as e:
        return jsonify({"error": str(e)}), 502


# ══════════════════════════════════════════════════════════
# STYLE EDITOR — GET / PUT style per template
# ══════════════════════════════════════════════════════════

import json as _json

STYLE_KEYS = {
    "lampiran_bapb":   "style_lampiran_bapb",
    "rekap_penjualan": "style_rekap_penjualan",
    "bap_bastk":       "style_bap_bastk",
    "bap_bapb":        "style_bap_bapb",
    "rekap_skshhk":    "style_rekap_skshhk",
}

CONTENT_KEYS = {
    "lampiran_bapb":   "content_lampiran_bapb",
    "rekap_penjualan": "content_rekap_penjualan",
    "bap_bastk":       "content_bap_bastk",
    "bap_bapb":        "content_bap_bapb",
    "rekap_skshhk":    "content_rekap_skshhk",
}


@bp_template.route("/style/<doc_type>")
@jwt_required()
def get_style(doc_type):
    kunci = STYLE_KEYS.get(doc_type)
    if not kunci:
        return jsonify({"error": f"Tipe template '{doc_type}' tidak dikenal"}), 404
    row = query(
        "SELECT nilai FROM m_konfigurasi_laporan WHERE kunci=%s", (kunci,), one=True
    )
    if not row or not row["nilai"]:
        return jsonify({}), 200
    try:
        return jsonify(_json.loads(row["nilai"]))
    except Exception:
        return jsonify({}), 200


@bp_template.route("/style/<doc_type>", methods=["PUT"])
@jwt_required()
@role_required("superadmin")
def update_style(doc_type):
    kunci = STYLE_KEYS.get(doc_type)
    if not kunci:
        return jsonify({"error": f"Tipe template '{doc_type}' tidak dikenal"}), 404
    style = request.get_json()
    if not style:
        return jsonify({"error": "Body kosong"}), 400
    execute(
        "UPDATE m_konfigurasi_laporan SET nilai=%s, updated_at=NOW() WHERE kunci=%s",
        (_json.dumps(style, ensure_ascii=False), kunci)
    )
    return jsonify({"ok": True, "pesan": "Style berhasil disimpan"})


@bp_template.route("/content/<doc_type>")
@jwt_required()
def get_content(doc_type):
    kunci = CONTENT_KEYS.get(doc_type)
    if not kunci:
        return jsonify({"error": f"Tipe template '{doc_type}' tidak dikenal"}), 404
    row = query(
        "SELECT nilai FROM m_konfigurasi_laporan WHERE kunci=%s", (kunci,), one=True
    )
    if not row or not row["nilai"]:
        return jsonify({}), 200
    try:
        return jsonify(_json.loads(row["nilai"]))
    except Exception:
        return jsonify({}), 200


@bp_template.route("/content/<doc_type>", methods=["PUT"])
@jwt_required()
@role_required("superadmin")
def update_content(doc_type):
    kunci = CONTENT_KEYS.get(doc_type)
    if not kunci:
        return jsonify({"error": f"Tipe template '{doc_type}' tidak dikenal"}), 404
    content = request.get_json()
    if not content:
        return jsonify({"error": "Body kosong"}), 400
    execute(
        "UPDATE m_konfigurasi_laporan SET nilai=%s, updated_at=NOW() WHERE kunci=%s",
        (_json.dumps(content, ensure_ascii=False), kunci)
    )
    return jsonify({"ok": True, "pesan": "Konten berhasil disimpan"})
