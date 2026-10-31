"""
routes/preview.py — Pratinjau & cetak untuk SEMUA endpoint unduhan.

Satu endpoint pembungkus: `/api/preview?target=<path endpoint unduhan>`.
Endpoint sasaran dipanggil di dalam aplikasi (token pemanggil diteruskan),
berkas .xlsx/.docx hasilnya dikonversi LibreOffice ke PDF, lalu dikirim
`inline` supaya bisa dibuka di tab browser dan langsung dicetak.

Keuntungannya: tidak ada logika laporan yang digandakan — yang dipratinjau
benar-benar berkas yang sama dengan yang diunduh.

Batas keamanan:
  · hanya path internal yang diawali `/api/` (bukan URL luar, bukan `//`),
  · tidak boleh menunjuk ke `/api/preview` sendiri,
  · hanya metode GET,
  · header Authorization & cookie pemanggil diteruskan, jadi hak akses
    tetap diuji oleh endpoint sasaran (pratinjau tidak menambah hak apa pun).
"""
import io
import mimetypes
import re
from urllib.parse import unquote

from flask import Blueprint, Response, current_app, jsonify, request
from utils.galat import ramah
from flask_jwt_extended import jwt_required

from services.cetak_html_service import buat_halaman as buat_halaman_cetak
from services.office_pdf_service import (
    LibreOfficeTidakAda, office_ke_html, office_ke_html_sederhana,
    office_ke_pdf, tersedia,
)

bp_preview = Blueprint("preview", __name__, url_prefix="/api")

_EXT_OFFICE = (".xlsx", ".xlsm", ".xls", ".docx", ".doc")
_TIPE_OFFICE = (
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "application/vnd.ms-excel",
    "application/msword",
)


def _nama_berkas(resp, fallback="dokumen"):
    cd = resp.headers.get("Content-Disposition", "")
    m = re.search(r'filename\*?=(?:UTF-8\'\')?"?([^";]+)', cd)
    return unquote(m.group(1)).strip() if m else fallback


@bp_preview.route("/preview")
@jwt_required()
def pratinjau():
    target = request.args.get("target") or ""
    # html = ringan & cepat dibuka (bawaan); pdf = tata letak cetak persis Word/Excel
    bentuk = (request.args.get("format") or "html").lower()
    if not target.startswith("/api/") or target.startswith("/api//"):
        return jsonify({"error": "target harus path internal /api/..."}), 400
    if "://" in target or target.startswith("/api/preview"):
        return jsonify({"error": "target tidak diizinkan"}), 400

    # Tanpa LibreOffice pratinjau tetap dilayani, hanya memakai jalur sederhana
    # (lihat di bawah) — penting untuk aplikasi desktop yang tidak memasangnya.
    ada_lo = tersedia()
    if not ada_lo and bentuk == "pdf":
        return jsonify({
            "error": "LibreOffice belum terpasang, versi PDF tidak tersedia. "
                     "Gunakan pratinjau biasa atau unduh berkasnya."
        }), 503

    # Panggil endpoint unduhan di dalam aplikasi ini, bawa identitas pemanggil.
    teruskan = {}
    if request.headers.get("Authorization"):
        teruskan["Authorization"] = request.headers["Authorization"]
    for h in ("X-CSRF-TOKEN", "Accept-Language"):
        if request.headers.get(h):
            teruskan[h] = request.headers[h]

    resp = _ambil_sumber(target, teruskan)

    if resp.status_code != 200:
        isi = resp.get_data()[:300].decode(errors="replace")
        return jsonify({"error": f"Endpoint sumber menolak ({resp.status_code}): {isi}"}), \
            resp.status_code if resp.status_code in (400, 401, 403, 404) else 502

    data = resp.get_data()
    nama = _nama_berkas(resp)
    tipe = (resp.headers.get("Content-Type") or "").split(";")[0].strip()

    # Sudah PDF / HTML → teruskan apa adanya, tinggal dibuka di tab.
    if tipe == "application/pdf" or data[:4] == b"%PDF":
        return _inline(data, "application/pdf", nama or "dokumen.pdf")
    if tipe.startswith("text/html"):
        return Response(data, mimetype="text/html")

    ext = ("." + nama.rsplit(".", 1)[-1].lower()) if "." in nama else ""
    if ext not in _EXT_OFFICE and tipe not in _TIPE_OFFICE:
        # mis. CSV / JSON: tidak ada tata letak untuk dicetak
        return jsonify({
            "error": f"Jenis berkas ini tidak bisa dipratinjau ({tipe or ext or '?'}). "
                     "Gunakan tombol unduh."
        }), 415

    if ext not in _EXT_OFFICE:
        ext = (".xlsx" if "spreadsheet" in tipe or "ms-excel" in tipe else ".docx")
        nama = f"{nama}{ext}"

    dasar = nama.rsplit(".", 1)[0]
    try:
        label = "Unduh Excel" if ext in (".xlsx", ".xlsm", ".xls") else "Unduh Word"
        if bentuk == "pdf":
            return _inline(office_ke_pdf([(nama, data)]), "application/pdf", f"{dasar}.pdf")
        # Pratinjau HTML SELALU memakai renderer sendiri — ia menyusun halaman
        # dari geometri asli berkasnya (ukuran kertas, margin, lebar kolom, sel
        # gabung, rumus) dan menyematkan font DIN. Dulu server yang punya
        # LibreOffice memakai jalur pdftohtml, sehingga tampilan di peramban
        # berbeda dengan aplikasi desktop yang tidak memasang LibreOffice.
        try:
            return Response(buat_halaman_cetak([(nama, data)], judul=dasar,
                                               unduhan=[(label, target)]),
                            mimetype="text/html")
        except Exception as e:
            current_app.logger.warning("Renderer cetak gagal (%s: %s), pakai jalur cadangan",
                                       type(e).__name__, e)
        if ada_lo:
            from urllib.parse import quote
            tautan_pdf = f"/api/preview?target={quote(target, safe='')}&format=pdf"
            return Response(office_ke_html([(nama, data)], judul=dasar,
                                           tautan_pdf=tautan_pdf,
                                           unduhan=[(label, target)]),
                            mimetype="text/html")
        return Response(office_ke_html_sederhana([(nama, data)], judul=dasar,
                                                 unduhan=[(label, target)]),
                        mimetype="text/html")
    except LibreOfficeTidakAda:
        return jsonify({"error": "LibreOffice belum terpasang di server"}), 503
    except Exception as e:
        current_app.logger.error("Pratinjau %s gagal: %s: %s", target, type(e).__name__, e)
        return jsonify({"error": ramah(e, "Gagal membuat pratinjau")}), 500


class _Jawaban:
    """Meniru bagian respons `test_client` yang dipakai pratinjau."""

    def __init__(self, status_code, headers, data):
        self.status_code = status_code
        self.headers = headers
        self._data = data

    def get_data(self):
        return self._data


def _ambil_sumber(target, teruskan):
    """Ambil berkas sumber pratinjau.

    Bila `SIPUHH_RS_URL` diset (mis. http://127.0.0.1:5000 pada aplikasi terpasang, tempat server Rust
    di depan Flask), berkas diambil dari server Rust supaya pratinjau SAMA dengan unduhan yang
    dilayani Rust — gaya laporan hanya didefinisikan di satu tempat. Tanpa itu, atau bila Rust tidak
    terjangkau, dipakai endpoint Flask di dalam aplikasi ini.
    """
    import os
    import urllib.error
    import urllib.request

    basis = (os.environ.get("SIPUHH_RS_URL") or "").rstrip("/")
    if basis:
        kepala = dict(teruskan)
        if request.cookies:
            kepala["Cookie"] = "; ".join(f"{k}={v}" for k, v in request.cookies.items())
        try:
            with urllib.request.urlopen(urllib.request.Request(basis + target, headers=kepala),
                                        timeout=120) as r:
                return _Jawaban(r.status, r.headers, r.read())
        except urllib.error.HTTPError as e:
            return _Jawaban(e.code, e.headers, e.read())
        except (urllib.error.URLError, OSError):
            current_app.logger.warning("Server Rust (%s) tak terjangkau, pratinjau memakai Flask", basis)

    klien = current_app.test_client()
    for nama, nilai in request.cookies.items():
        klien.set_cookie(nama, nilai)
    return klien.get(target, headers=teruskan)


def _inline(data: bytes, tipe: str, nama: str) -> Response:
    resp = Response(data, mimetype=tipe)
    resp.headers["Content-Disposition"] = f'inline; filename="{nama}"'
    return resp
