"""
routes/template.py - Manajemen Template & Konfigurasi Laporan SIPUHH v2

GET  /api/template/files                     - daftar semua template
GET  /api/template/files/<key>/download      - download file template
POST /api/template/files/<key>/upload        - upload/replace file template
POST /api/template/files/<key>/generate      - generate template dasar baru
GET  /api/template/config                    - semua konfigurasi laporan
PUT  /api/template/config                    - update konfigurasi laporan
GET  /api/template/email-config              - SMTP config
PUT  /api/template/email-config              - update SMTP config
POST /api/template/email-config/test         - test kirim email
"""

import io
import smtplib
import ssl
from pathlib import Path
from flask import Blueprint, jsonify, request, send_file
from utils.galat import ramah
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

    "lmkb/REKAP_MUTASI.xlsx": {
        "label":      "Rekap Mutasi Kayu Bulat (12 bulan)",
        "tipe":       "xlsx",
        "jenis":      "LMKB",
        "mode":       "file",
        "keterangan": "Template Excel rekap mutasi (sheet 01-12 per bulan); dipakai rekap_excel_service",
    },
    "lmkb/SURAT_PENGANTAR_LMKB.docx": {
        "label":      "Surat Pengantar LMKB",
        "tipe":       "docx",
        "jenis":      "LMKB",
        "mode":       "file",
        "keterangan": "Surat pengantar yang menyertai LMKB TPK",
    },

    # ── Portal Industri ────────────────────────────────────
    "lmkb_industri/LMKB_INDUSTRI.xlsx": {
        "label":      "LMKB Industri",
        "tipe":       "xlsx",
        "jenis":      "Industri",
        "mode":       "file",
        "keterangan": "Template LMKB Portal Industri (IUI)",
    },
    "lmkb_industri/LMHHOK_INDUSTRI.xlsx": {
        "label":      "LMHHOK Industri",
        "tipe":       "xlsx",
        "jenis":      "Industri",
        "mode":       "file",
        "keterangan": "Template laporan mutasi hasil hutan olahan (industri)",
    },
    "lmkb_industri/LMHHOK_TPKO.xlsx": {
        "label":      "LMHHOK TPK Olahan",
        "tipe":       "xlsx",
        "jenis":      "Industri",
        "mode":       "file",
        "keterangan": "Template laporan mutasi hasil hutan olahan (TPK olahan)",
    },
    "lmkb_industri/SURAT_PENGANTAR_INDUSTRI.docx": {
        "label":      "Surat Pengantar Industri",
        "tipe":       "docx",
        "jenis":      "Industri",
        "mode":       "file",
        "keterangan": "Surat pengantar laporan Portal Industri",
    },

    # ── BAP ────────────────────────────────────────────────
    "bap/BAP_BASTK.docx": {
        "label":      "BAP Serah Terima Kayu (BASTK)",
        "tipe":       "docx",
        "jenis":      "BAP",
        "mode":       "hybrid",
        "keterangan": "Template Word BAP BASTK - edit di Word lalu upload. Fallback ke kode jika belum ada file.",
        "form_no":    "ITCI.FRM.PUH.01.09.00",
        "generator":  "bap_bastk",
    },
    "bap/BAP_BAPB.docx": {
        "label":      "BAP Pengukuran Bersama (BAPB)",
        "tipe":       "docx",
        "jenis":      "BAP",
        "mode":       "hybrid",
        "keterangan": "Template Word BAP BAPB - edit di Word lalu upload. Fallback ke kode jika belum ada file.",
        "form_no":    "ITCI.FRM.PUH.01.10.00",
        "generator":  "bap_bapb",
    },
    "bap/Lampiran_BAPB.xlsx": {
        "label":      "Lampiran BAPB (Daftar Batang)",
        "tipe":       "xlsx",
        "jenis":      "BAP",
        "mode":       "hybrid",
        "keterangan": "Template Excel Lampiran BAPB - edit di Excel lalu upload. Fallback ke kode jika belum ada file.",
        "form_no":    "ITCI.FRM.PUH.01.10.00",
        "generator":  "lampiran_bapb",
    },

    # ── Rekap ──────────────────────────────────────────────
    "rekap/Rekap_Penjualan.xlsx": {
        "label":      "Rekap Penjualan Kayu Bulat",
        "tipe":       "xlsx",
        "jenis":      "Rekap",
        "mode":       "hybrid",
        "keterangan": "Template Excel Rekap Penjualan - edit styling di Excel lalu upload. Fallback ke kode jika belum ada file.",
        "generator":  "rekap_penjualan",
    },
    "rekap/Rekap_SKSHHK.docx": {
        "label":      "Rekap SKSHHK (Word)",
        "tipe":       "docx",
        "jenis":      "Rekap",
        "mode":       "hybrid",
        "keterangan": "Template Word Rekap SKSHHK - edit di Word lalu upload. Fallback ke kode jika belum ada file.",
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
    # Pastikan browser/proxy tidak cache file template - selalu ambil versi terbaru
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
        return jsonify({"error": ramah(e, "Gagal generate template")}), 500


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

    # Auto-konversi marker [NAMA] → {{ var }} untuk .docx
    convert_stats = None
    if ext == '.docx':
        try:
            from services.template_marker_converter import convert_docx_markers
            convert_stats = convert_docx_markers(target)
        except Exception as e:
            from flask import current_app
            current_app.logger.warning(ramah(e, "Marker conversion failed"))

    msg = f"Template '{target.name}' berhasil diperbarui"
    if convert_stats and (convert_stats['paragraphs'] or convert_stats['cells'] or convert_stats['loop_rows']):
        msg += (f" - marker dikonversi: {convert_stats['paragraphs']} paragraf, "
                f"{convert_stats['cells']} sel, {convert_stats['loop_rows']} baris loop")
    return jsonify({
        "ok": True, "key": key, "nama": target.name,
        "ukuran_kb": round(stat.st_size / 1024, 1),
        "pesan": msg,
        "konversi": convert_stats,
    })


@bp_template.route("/files/<path:nama>/convert-markers", methods=["POST"])
@jwt_required()
@role_required("superadmin")
def convert_markers_endpoint(nama):
    """Manual trigger konversi marker [NAMA] → {{ var }} pada file template yang sudah ada."""
    key = _safe_key(nama)
    if not key:
        return jsonify({"error": "Key file tidak dikenal"}), 400
    meta = MANAGED_FILES[key]
    if meta["tipe"] != "docx":
        return jsonify({"error": "Konversi marker hanya untuk .docx"}), 400
    target = TEMPLATE_DIR / key
    if not target.exists():
        return jsonify({"error": f"File '{target.name}' tidak ada"}), 404
    try:
        from services.template_marker_converter import convert_docx_markers
        stats = convert_docx_markers(target)
        return jsonify({
            "ok": True,
            "key": key,
            "pesan": (f"Konversi selesai - {stats['paragraphs']} paragraf, "
                      f"{stats['cells']} sel, {stats['loop_rows']} baris loop"),
            "stats": stats,
        })
    except Exception as e:
        return jsonify({"error": ramah(e, "Gagal konversi")}), 500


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
        return jsonify({"error": ramah(e, "Gagal konversi HTML ke DOCX")}), 500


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
        # mammoth tidak tersedia - kembalikan placeholder
        return jsonify({"ada": True, "html": "<p>Konversi docx→HTML memerlukan mammoth. Silakan edit langsung.</p>"})
    except Exception as e:
        return jsonify({"error": ramah(e, "Gagal membaca template")}), 500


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
        msg["Subject"] = "Test Email - SIPUHH v2"
        msg["From"]    = f"{cfg['from_name']} <{cfg['from_email']}>"
        msg["To"]      = to_email
        msg.attach(MIMEText(
            "<html><body><p>Ini adalah <b>email test</b> dari sistem SIPUHH v2.</p>"
            "<p>Konfigurasi SMTP berhasil dan email dapat terkirim.</p>"
            "<p style='color:#64748b;font-size:12px'>- PT. ITCI Kartika Utama</p>"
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
        return jsonify({"error": "Autentikasi gagal - cek username/password SMTP"}), 502
    except smtplib.SMTPConnectError:
        return jsonify({"error": f"Tidak dapat terhubung ke {cfg['smtp_host']}:{cfg['smtp_port']}"}), 502
    except Exception as e:
        return jsonify({"error": ramah(e)}), 502


# ══════════════════════════════════════════════════════════
# STYLE EDITOR - GET / PUT style per template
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


# ══════════════════════════════════════════════════════════
# VARIABLE METADATA & PREVIEW - untuk Variable Builder UI
# ══════════════════════════════════════════════════════════

# Metadata variabel BAP (BASTK/BAPB) - kategori, tag, deskripsi
VAR_METADATA_BAP = [
    # (kategori, tag, desc, contoh)
    ('Tanggal', 'tanggal_text',  'Tanggal bhs Indonesia',            '10 April 2026'),
    ('Tanggal', 'tanggal_angka', 'Tanggal angka DD/MM/YYYY',          '10/04/2026'),
    ('Tanggal', 'tanggal_kata',  'Tanggal terbilang lengkap',         'Rabu Tanggal Sepuluh Bulan April Tahun Dua Ribu Dua Puluh Enam'),
    ('Tanggal', 'nama_hari',     'Nama hari',                          'Rabu'),
    ('Tanggal', 'hari_ba',       'Tanggal (angka)',                   '10'),
    ('Tanggal', 'bulan_ba',      'Bulan (nama)',                       'April'),
    ('Tanggal', 'tahun_ba',      'Tahun',                              '2026'),

    ('Dokumen', 'nomor_ba',      'Nomor urut BA',                      '125'),
    ('Dokumen', 'nomor_ba_full', 'Nomor BA lengkap',                   '125/BASTK-KB/0804/2026'),
    ('Dokumen', 'no_ba',         'ID BA (alternatif)',                 '125-BA-10042026'),
    ('Dokumen', 'no_skshhk',     'Nomor SKSHHK',                       'KB.B.2641423'),
    ('Dokumen', 'no_dkb',        'Nomor DKB',                          'DKB-2026-0125'),
    ('Dokumen', 'po_perjanjian', 'Nomor PO / perjanjian',              '001/PO/2026'),

    ('Pembeli', 'pembeli',        'Nama pembeli',                      'PT. ABC Sentosa'),
    ('Pembeli', 'alamat_pembeli', 'Alamat pembeli',                    'Jln. ...'),
    ('Pembeli', 'tujuan_pembeli', 'Tujuan kirim',                       'Surabaya'),
    ('Pembeli', 'lokasi_bongkar', 'Lokasi bongkar',                     'TPK Sby'),

    ('TPK',      'kode_tpk',      'Kode TPK',                          'TPK-ANT-KM0'),
    ('TPK',      'nama_tpk',      'Nama TPK',                          'TPK Antara KM 0'),

    ('TTD',      'pihak_pertama',  'Nama GANISPH (TTD kiri)',         'Budi Santoso'),
    ('TTD',      'pihak_kedua',    'Nama pembeli (TTD kanan)',        'Andi Wijaya'),
    ('TTD',      'no_reg_ganisph', 'No. Register GANISPH',             '00123-13/PKB-R/XX/2024'),
    ('TTD',      'gm_operasi',     'Nama GM Operasi (pimpinan)',       'Jurianto'),
    ('TTD',      'gm_jabatan',     'Jabatan pimpinan',                  'GM Operasi'),

    ('Total',    'total_batang',           'Jumlah batang (angka)',           '15'),
    ('Total',    'total_batang_terbilang', 'Jumlah batang (terbilang)',       'Lima Belas'),
    ('Total',    'total_volume',           'Total volume m³ (2 desimal)',     '12,35'),
    ('Total',    'total_volume_4d',        'Total volume m³ (4 desimal)',     '12,3456'),
    ('Total',    'total_volume_angka',     'Total volume polos',              '12.35'),
    ('Total',    'total_volume_terbilang', 'Total volume (terbilang)',        'Dua Belas Koma ...'),

    # Per kelompok jenis
    ('Kel. Jenis', 'batang_meranti',           'Batang Meranti (angka)',     '8'),
    ('Kel. Jenis', 'batang_meranti_terbilang', 'Batang Meranti (terbilang)', 'Delapan'),
    ('Kel. Jenis', 'volume_meranti',           'Volume Meranti (m³, 2d)',    '6,12'),
    ('Kel. Jenis', 'batang_rc',                'Batang Rimba Campuran',      '5'),
    ('Kel. Jenis', 'batang_rc_terbilang',      'Batang RC (terbilang)',      'Lima'),
    ('Kel. Jenis', 'volume_rc',                'Volume RC (m³, 2d)',          '4,12'),
    ('Kel. Jenis', 'batang_ki',                'Batang Kayu Indah',          '2'),
    ('Kel. Jenis', 'batang_ki_terbilang',      'Batang KI (terbilang)',      'Dua'),
    ('Kel. Jenis', 'volume_ki',                'Volume KI (m³, 2d)',          '2,12'),

    # Per kelompok diameter
    ('Kel. Diameter', 'batang_d10',           'Batang Ø 10-19 cm',           '3'),
    ('Kel. Diameter', 'batang_d10_terbilang', 'Batang Ø 10-19 (terbilang)',  'Tiga'),
    ('Kel. Diameter', 'volume_d10',           'Volume Ø 10-19 (m³)',          '0,45'),
    ('Kel. Diameter', 'batang_d20',           'Batang Ø 20-29 cm',           '4'),
    ('Kel. Diameter', 'batang_d20_terbilang', 'Batang Ø 20-29 (terbilang)',  'Empat'),
    ('Kel. Diameter', 'volume_d20',           'Volume Ø 20-29 (m³)',          '1,23'),
    ('Kel. Diameter', 'batang_d30',           'Batang Ø 30-39 cm',           '5'),
    ('Kel. Diameter', 'batang_d30_terbilang', 'Batang Ø 30-39 (terbilang)',  'Lima'),
    ('Kel. Diameter', 'volume_d30',           'Volume Ø 30-39 (m³)',          '2,67'),
    ('Kel. Diameter', 'batang_d40',           'Batang Ø 40-49 cm',           '2'),
    ('Kel. Diameter', 'batang_d40_terbilang', 'Batang Ø 40-49 (terbilang)',  'Dua'),
    ('Kel. Diameter', 'volume_d40',           'Volume Ø 40-49 (m³)',          '3,15'),
    ('Kel. Diameter', 'batang_d50',           'Batang Ø 50-59 cm',           '1'),
    ('Kel. Diameter', 'batang_d50_terbilang', 'Batang Ø 50-59 (terbilang)',  'Satu'),
    ('Kel. Diameter', 'volume_d50',           'Volume Ø 50-59 (m³)',          '2,45'),
    ('Kel. Diameter', 'batang_d60',           'Batang Ø ≥ 60 (Up)',          '0'),
    ('Kel. Diameter', 'batang_d60_terbilang', 'Batang Ø ≥ 60 (terbilang)',   'Nol'),
    ('Kel. Diameter', 'volume_d60',           'Volume Ø ≥ 60 (m³)',          '0,00'),
]

# Generate cross-combos (jenis × diameter)
_KEL_JENIS = [('meranti','Meranti'), ('rc','Rimba Campuran'), ('ki','Kayu Indah')]
_KEL_DIAM  = [('d10','Ø 10-19'), ('d20','Ø 20-29'), ('d30','Ø 30-39'),
              ('d40','Ø 40-49'), ('d50','Ø 50-59'), ('d60','Ø ≥ 60')]
for jk, jl in _KEL_JENIS:
    for dk, dl in _KEL_DIAM:
        VAR_METADATA_BAP.append(('Custom (Jenis × Diameter)',
            f'batang_{jk}_{dk}',           f'Batang {jl} {dl} (angka)',     '0'))
        VAR_METADATA_BAP.append(('Custom (Jenis × Diameter)',
            f'batang_{jk}_{dk}_terbilang', f'Batang {jl} {dl} (terbilang)', 'Nol'))
        VAR_METADATA_BAP.append(('Custom (Jenis × Diameter)',
            f'volume_{jk}_{dk}',           f'Volume {jl} {dl} (m³, 2d)',     '0,00'))
        VAR_METADATA_BAP.append(('Custom (Jenis × Diameter)',
            f'volume_{jk}_{dk}_4d',        f'Volume {jl} {dl} (m³, 4d)',     '0,0000'))


@bp_template.route("/aliases")
@jwt_required()
def get_aliases():
    """Daftar alias custom yang user definisikan."""
    row = query("SELECT nilai FROM m_konfigurasi_laporan WHERE kunci='custom_aliases'", one=True)
    if not row or not row["nilai"]:
        return jsonify({})
    try:
        return jsonify(_json.loads(row["nilai"]))
    except Exception:
        return jsonify({})


@bp_template.route("/aliases", methods=["PUT"])
@jwt_required()
@role_required("superadmin")
def update_aliases():
    """
    Body: { "total_btg_10d": "batang_d10", "total_grp_kayu": "batang_d50_n + batang_d60_n", ... }
    Nama alias: hanya huruf/angka/underscore, mulai dengan huruf.
    Sumber: nama variable yang sudah ada, atau ekspresi Jinja2 (pakai _n untuk math).
    """
    import re as _re
    data = request.get_json() or {}
    if not isinstance(data, dict):
        return jsonify({"error": "Body harus dict {nama: sumber}"}), 400
    for k in data.keys():
        if not _re.match(r'^[a-zA-Z][a-zA-Z0-9_]*$', k):
            return jsonify({"error": f"Nama alias '{k}' tidak valid (hanya huruf/angka/underscore)"}), 400

    existing = query("SELECT kunci FROM m_konfigurasi_laporan WHERE kunci='custom_aliases'", one=True)
    nilai_json = _json.dumps(data, ensure_ascii=False)
    if existing:
        execute(
            "UPDATE m_konfigurasi_laporan SET nilai=%s, updated_at=NOW() WHERE kunci='custom_aliases'",
            (nilai_json,)
        )
    else:
        execute(
            "INSERT INTO m_konfigurasi_laporan(kunci, nilai, label, grup, urutan, tipe) "
            "VALUES('custom_aliases', %s, 'Alias Variabel Custom', 'Template', 99, 'json')",
            (nilai_json,)
        )
    return jsonify({"ok": True, "count": len(data), "pesan": f"{len(data)} alias disimpan"})


@bp_template.route("/variables/metadata")
@jwt_required()
def variables_metadata():
    """Daftar semua variabel template tersedia, dikelompokkan per kategori."""
    groups = {}
    for kat, tag, desc, contoh in VAR_METADATA_BAP:
        groups.setdefault(kat, []).append({
            'tag':    '{{ ' + tag + ' }}',
            'name':   tag,
            'desc':   desc,
            'contoh': contoh,
        })
    return jsonify({
        'kategori': list(groups.keys()),
        'variables': groups,
        'loops': [{
            'name': 'batang',
            'syntax_start': '{%tr for b in batang %}',
            'syntax_end':   '{%tr endfor %}',
            'fields': [
                {'tag': '{{ b.no }}',         'desc': 'No urut'},
                {'tag': '{{ b.id_barcode }}', 'desc': 'ID Barcode'},
                {'tag': '{{ b.jenis }}',      'desc': 'Jenis kayu'},
                {'tag': '{{ b.kelompok }}',   'desc': 'Kelompok jenis'},
                {'tag': '{{ b.panjang_m }}',  'desc': 'Panjang (m)'},
                {'tag': '{{ b.dp }}',         'desc': 'Ø pangkal (cm)'},
                {'tag': '{{ b.du }}',         'desc': 'Ø ujung (cm)'},
                {'tag': '{{ b.dr }}',         'desc': 'Ø rata (cm)'},
                {'tag': '{{ b.volume }}',     'desc': 'Volume (m³, 2d)'},
                {'tag': '{{ b.volume_4d }}',  'desc': 'Volume (m³, 4d)'},
                {'tag': '{{ b.keterangan }}', 'desc': 'Keterangan'},
            ],
        }],
    })


@bp_template.route("/variables/preview")
@jwt_required()
def variables_preview():
    """
    Cek data real: ambil BA terbaru (atau dengan no_ba=?), bangun context,
    return nilai semua variabel. Untuk validasi "data tersedia?" di UI.
    Query param:
      no_ba=<no>   - opsional, default ambil BA terbaru
    """
    no_ba = request.args.get('no_ba', '').strip()
    if no_ba:
        ba = query("SELECT * FROM t_berita_acara WHERE no_ba=%s", (no_ba,), one=True)
    else:
        ba = query("SELECT * FROM t_berita_acara ORDER BY tanggal_ba DESC, id DESC LIMIT 1", one=True)
    if not ba:
        return jsonify({'error': 'Tidak ada BA tersedia untuk preview'}), 404

    # Reuse fetch logic dari routes/laporan.py
    from routes.laporan import _fetch_bap_data
    batang, sk, tpk, pembeli_info = _fetch_bap_data(ba)

    nama_tpk = tpk["nama_tpk"] if tpk else ba.get("kode_tpk", "TPK Antara KM 0")
    no_reg   = ba.get("keterangan", "")
    gm = query("SELECT nama, jabatan FROM m_petugas WHERE jenis='pimpinan' AND status='Aktif' ORDER BY id LIMIT 1", one=True)

    common = {
        "no_ba":          ba["no_ba"],
        "nomor_ba":       ba.get("nomor_ba", ba["no_ba"]),
        "tanggal_ba":     str(ba["tanggal_ba"]),
        "no_skshhk":      sk["no_skshhk"]     if sk else "-",
        "no_dkb":         sk["no_dkb"]         if sk else "-",
        "pembeli":        sk["pembeli"]         if sk else "",
        "po_perjanjian":  sk["po_perjanjian"]  if sk else "-",
        "kode_tpk":       ba.get("kode_tpk", ""),
        "nama_tpk":       nama_tpk,
        "pihak_pertama":  ba["pihak_pertama"],
        "pihak_kedua":    ba["pihak_kedua"],
        "no_reg_ganisph": no_reg,
        "gm_operasi":     gm["nama"]    if gm else "-",
        "gm_jabatan":     gm["jabatan"] if gm else "-",
        "alamat_pembeli": ba.get("alamat_pembeli"),
        "lokasi_bongkar": ba.get("lokasi_bongkar"),
        "tujuan_pembeli": ba.get("tujuan_pembeli"),
        "batang":         [dict(b) for b in batang],
    }

    # Hitung context lengkap pakai logika _render_bap_docx
    from services.template_renderer import _compute_bap_context
    ctx = _compute_bap_context(common, jenis='bastk')

    # Filter agar tidak return batang list (terlalu besar)
    flat = {k: v for k, v in ctx.items() if k != 'batang' and not isinstance(v, (list, dict))}
    return jsonify({
        'no_ba':      ba['no_ba'],
        'tanggal_ba': str(ba['tanggal_ba']),
        'values':     flat,
        'jumlah_batang': len(batang),
    })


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
