"""
Endpoint kirim email laporan - dipanggil dari /api/laporan/kirim-email
Diregistrasi terpisah agar mudah dikelola
"""
import datetime
from flask import Blueprint, jsonify, request
from flask_jwt_extended import jwt_required
from database import query
from utils.auth_helper import role_required
from services.lmkb_service import hitung_lmkb
from services.lmkb_excel_service import buat_lmkb_xlsx
from services.template_renderer import (
    render_bap_bastk, render_bap_bapb,
    render_rekap_skshhk, render_rekap_penjualan,
)
from services.email_service import kirim_email, config_tersedia

bp_email = Blueprint("email_laporan", __name__, url_prefix="/api/laporan")

BULAN_ID = ["","Januari","Februari","Maret","April","Mei","Juni",
            "Juli","Agustus","September","Oktober","November","Desember"]

FOOTER = """<br><p style="color:#64748b;font-size:12px">&#8212;<br>
Dikirim otomatis oleh Sistem SIPUHH v2<br>PT. ITCI Kartika Utama</p>"""


def _body(rows_html, catatan=""):
    cat = f"<p><b>Catatan:</b> {catatan}</p>" if catatan else ""
    return (
        '<html><body style="font-family:Arial,sans-serif;color:#1e293b;font-size:14px">'
        + rows_html + cat + FOOTER
        + "</body></html>"
    )


def _tbl(*rows):
    inner = "".join(
        f'<tr><td style="padding:4px 12px 4px 0;color:#64748b">{l}</td>'
        f'<td style="padding:4px 0">{v}</td></tr>'
        for l, v in rows
    )
    return f'<table style="border-collapse:collapse;margin:12px 0">{inner}</table>'


@bp_email.route("/kirim-email", methods=["POST"])
@jwt_required()
@role_required("operator")   # mengirim dokumen ke luar perusahaan
def kirim_email_laporan():
    d        = request.get_json() or {}
    jenis    = (d.get("jenis") or "").strip()
    to_email = (d.get("email") or "").strip()
    catatan  = (d.get("catatan") or "").strip()

    if not to_email:
        return jsonify({"error": "Alamat email tujuan wajib diisi"}), 400
    if not config_tersedia():
        return jsonify({"error": "Konfigurasi email belum diatur"}), 503

    # ── LMKB ────────────────────────────────────────────
    if jenis == "lmkb":
        tahun = int(d.get("tahun") or datetime.date.today().year)
        bulan = int(d.get("bulan") or datetime.date.today().month)
        tpk   = d.get("tpk") or "TPK-ANT-KM0"
        if not (1 <= bulan <= 12):
            return jsonify({"error": "Bulan tidak valid"}), 400
        buf       = buat_lmkb_xlsx(hitung_lmkb(tahun, bulan, tpk))
        fname     = f"LMKB_{BULAN_ID[bulan]}_{tahun}.xlsx"
        subject   = f"LMKB {BULAN_ID[bulan]} {tahun} - {tpk}"
        body      = _body(
            "<p>Bersama ini kami lampirkan <b>Laporan LMKB</b>:</p>"
            + _tbl(("Periode", f"<b>{BULAN_ID[bulan]} {tahun}</b>"), ("TPK", tpk)),
            catatan
        )
        mime = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"

    # ── REKAP PENJUALAN ──────────────────────────────────
    elif jenis == "rekap-penjualan":
        tgl_dari = (d.get("tgl_dari") or "").strip()
        tgl_ke   = (d.get("tgl_ke")   or "").strip()
        pembeli  = d.get("pembeli") or None
        if not tgl_dari or not tgl_ke:
            return jsonify({"error": "Periode (tgl_dari & tgl_ke) wajib diisi"}), 400
        try:
            datetime.date.fromisoformat(tgl_dari)
            datetime.date.fromisoformat(tgl_ke)
        except ValueError:
            return jsonify({"error": "Format tanggal harus YYYY-MM-DD"}), 400
        buf   = render_rekap_penjualan(tgl_dari, tgl_ke, pembeli)
        safe  = (pembeli or "Semua").replace(" ", "_").replace(".", "").replace("/", "-")[:30]
        fname = f"Rekap_Penjualan_{safe}_{tgl_ke.replace('-','')}.xlsx"
        subject = (
            f"Rekap Penjualan {tgl_dari} s/d {tgl_ke}"
            + (f" - {pembeli}" if pembeli else "")
        )
        body = _body(
            "<p>Bersama ini kami lampirkan <b>Rekap Penjualan</b>:</p>"
            + _tbl(
                ("Periode", f"<b>{tgl_dari} s/d {tgl_ke}</b>"),
                ("Pembeli", pembeli or "Semua"),
            ),
            catatan
        )
        mime = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"

    # ── BAP ──────────────────────────────────────────────
    elif jenis == "bap":
        no_ba = (d.get("no_ba") or "").strip()
        if not no_ba:
            return jsonify({"error": "No. BA wajib diisi"}), 400
        ba = query("SELECT * FROM t_berita_acara WHERE no_ba=%s", (no_ba,), one=True)
        if not ba:
            return jsonify({"error": f"BA '{no_ba}' tidak ditemukan"}), 404
        batang = query(
            "SELECT d.id_kayu, d.volume_m3, d.keterangan,"
            " l.id_barcode, l.jenis, l.kelompok_jenis,"
            " l.diameter_pangkal_cm, l.diameter_ujung_cm, l.diameter_rata_cm,"
            " l.panjang_m"
            " FROM t_ba_detail d JOIN t_lhp_batang l ON l.id_kayu=d.id_kayu"
            " WHERE d.id_ba=%s ORDER BY d.id_kayu",
            (ba["id"],)
        )
        nomor = ba["no_ba"].split("-")[-1]
        common_bap = {**dict(ba), "batang": [dict(b) for b in batang]}
        if ba["jenis_ba"] == "BASTK_BAPB":
            buf   = render_bap_bastk(common_bap)
            fname = f"No. {nomor} - ITCI.FRM.PUH.01.09.00 - Form Berita Acara Serah Terima Kayu.docx"
        else:
            buf   = render_bap_bapb(common_bap)
            fname = f"No. {nomor} - ITCI.FRM.PUH.01.10.00 - Form Berita Acara Pengukuran Bersama.docx"
        subject = f"Berita Acara No. {nomor} - {no_ba}"
        body    = _body(
            "<p>Bersama ini kami lampirkan <b>Berita Acara</b>:</p>"
            + _tbl(
                ("No. BA",    f"<b>{no_ba}</b>"),
                ("Tanggal",   str(ba.get("tanggal_ba", ""))[:10]),
                ("Pihak II",  ba.get("pihak_kedua", "-")),
                ("Jml Batang",f"<b>{len(batang)} batang</b>"),
            ),
            catatan
        )
        mime = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"

    # ── REKAP SKSHHK ─────────────────────────────────────
    elif jenis == "rekap-skshhk":
        no_skshhk = (d.get("no_skshhk") or "").strip()
        if not no_skshhk:
            return jsonify({"error": "No. SKSHHK wajib diisi"}), 400
        rows = query(
            "SELECT p.id_kayu, p.volume_jual, p.pembeli, p.tanggal_skshhk, p.no_dkb,"
            " COALESCE(lb.jenis, l.jenis) AS jenis,"
            " COALESCE(lb.kelompok_jenis, l.kelompok_jenis) AS kelompok_jenis,"
            " COALESCE(bk.diameter_rata_cm, l.diameter_rata_cm) AS diameter_rata_cm,"
            " COALESCE(bk.panjang_m, l.panjang_m) AS panjang_m,"
            " p.volume_jual AS volume_m3"
            " FROM t_penjualan p"
            " LEFT JOIN t_lhp_batang l  ON l.id_kayu=p.id_kayu AND p.is_bucking=FALSE"
            " LEFT JOIN t_bucking bk    ON bk.id_potongan=p.id_kayu AND p.is_bucking=TRUE"
            " LEFT JOIN t_lhp_batang lb ON lb.id_kayu=bk.id_batang_induk"
            " WHERE p.no_skshhk=%s ORDER BY p.id",
            (no_skshhk,)
        )
        if not rows:
            return jsonify({"error": f"SKSHHK '{no_skshhk}' tidak ditemukan"}), 404
        buf = render_rekap_skshhk({
            "no_skshhk": no_skshhk,
            "pembeli":   rows[0]["pembeli"],
            "tanggal":   str(rows[0]["tanggal_skshhk"]),
            "no_dkb":    rows[0]["no_dkb"] or "",
            "batang":    [dict(r) for r in rows],
        })
        total_vol = round(sum(float(r["volume_jual"] or 0) for r in rows), 2)
        fname     = f"Rekap_{no_skshhk.replace('/','_')}.docx"
        subject   = f"Rekap SKSHHK {no_skshhk} - {rows[0]['pembeli']}"
        body      = _body(
            "<p>Bersama ini kami lampirkan <b>Rekap SKSHHK</b>:</p>"
            + _tbl(
                ("No. SKSHHK", f"<b>{no_skshhk}</b>"),
                ("Pembeli",    f"<b>{rows[0]['pembeli']}</b>"),
                ("Total Vol",  f"<b>{total_vol:,.4f} m&sup3;</b>"),
            ),
            catatan
        )
        mime = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"

    else:
        return jsonify({"error": f"Jenis laporan tidak dikenali: {jenis}"}), 400

    hasil = kirim_email(
        to_email         = to_email,
        subject          = subject,
        body_html        = body,
        attachment_bytes = buf,
        attachment_name  = fname,
        attachment_mime  = mime,
    )
    if not hasil["ok"]:
        return jsonify({"error": hasil["error"]}), 502
    return jsonify({"ok": True, "pesan": f"Email berhasil dikirim ke {to_email}"})


@bp_email.route("/email-status")
@jwt_required()
def laporan_email_status():
    return jsonify({"tersedia": config_tersedia()})
