"""
routes/audit.py - Audit Log SIPUHH v2
Endpoints:
  GET  /api/audit           - daftar audit log (admin+), filter & pagination
  GET  /api/audit/<id>      - detail satu entry
  GET  /api/audit/tables    - daftar tabel yang pernah di-audit
  GET  /api/audit/stats     - ringkasan hari ini / minggu ini
  GET  /api/audit/export    - download audit log sebagai Excel
"""
import io, datetime
from flask import Blueprint, jsonify, request, send_file
from flask_jwt_extended import jwt_required
from database import query
from utils.auth_helper import role_required
from utils.permission import permission_required
import openpyxl
from openpyxl.styles import Font, PatternFill, Alignment

bp_audit = Blueprint("audit", __name__, url_prefix="/api/audit")


@bp_audit.route("")
@jwt_required()
@permission_required("lihat_audit")
def list_audit():
    try:
        page     = max(int(request.args.get("page", 1)), 1)
        per_page = min(max(int(request.args.get("per_page", 50)), 1), 200)
    except ValueError:
        page, per_page = 1, 50

    tabel     = request.args.get("tabel")
    aksi      = request.args.get("aksi")
    user_id   = request.args.get("user_id")
    record_id = request.args.get("record_id")
    q         = request.args.get("q")
    tgl_dr    = request.args.get("tgl_dari")
    tgl_sm    = request.args.get("tgl_sampai")

    where = []
    params = []
    if tabel:     where.append("a.tabel = %s");              params.append(tabel)
    if aksi:      where.append("a.aksi = %s");               params.append(aksi)
    if user_id:   where.append("a.user_id = %s");            params.append(user_id)
    if record_id: where.append("a.record_id = %s");          params.append(str(record_id))
    if q:         where.append("(a.record_id ILIKE %s OR a.tabel ILIKE %s)")
    if q:         params.extend([f"%{q}%", f"%{q}%"])
    if tgl_dr:    where.append("a.created_at >= %s");        params.append(tgl_dr)
    if tgl_sm:    where.append("a.created_at < (%s::date + INTERVAL '1 day')")
    if tgl_sm:    params.append(tgl_sm)

    where_sql = ("WHERE " + " AND ".join(where)) if where else ""

    total = query(f"SELECT COUNT(*) AS n FROM audit_log a {where_sql}",
                  tuple(params), one=True)["n"]

    rows = query(f"""
        SELECT a.id, a.tabel, a.record_id, a.aksi,
               a.user_id, u.nama AS user_nama, u.username,
               a.ip_address, a.created_at
        FROM audit_log a
        LEFT JOIN m_user u ON u.id = a.user_id
        {where_sql}
        ORDER BY a.created_at DESC, a.id DESC
        LIMIT %s OFFSET %s
    """, tuple(params) + (per_page, (page - 1) * per_page))

    return jsonify({
        "data": rows,
        "total": total,
        "page": page,
        "per_page": per_page,
        "total_pages": (total + per_page - 1) // per_page if total else 1,
    })


@bp_audit.route("/<int:log_id>")
@jwt_required()
@permission_required("lihat_audit")
def detail_audit(log_id):
    row = query("""
        SELECT a.*, u.nama AS user_nama, u.username
        FROM audit_log a
        LEFT JOIN m_user u ON u.id = a.user_id
        WHERE a.id = %s
    """, (log_id,), one=True)
    if not row:
        return jsonify({"error": "Audit log tidak ditemukan"}), 404
    return jsonify(row)


@bp_audit.route("/tables")
@jwt_required()
@permission_required("lihat_audit")
def list_tables():
    rows = query("""
        SELECT tabel, COUNT(*) AS jumlah
        FROM audit_log
        GROUP BY tabel
        ORDER BY tabel
    """)
    return jsonify(rows)


@bp_audit.route("/stats")
@jwt_required()
@permission_required("lihat_audit")
def audit_stats():
    stats = query("""
        SELECT
            COUNT(*) FILTER(WHERE created_at::date = CURRENT_DATE)                   AS hari_ini,
            COUNT(*) FILTER(WHERE created_at >= CURRENT_DATE - INTERVAL '7 days')    AS minggu_ini,
            COUNT(*) FILTER(WHERE aksi='INSERT')                                      AS total_insert,
            COUNT(*) FILTER(WHERE aksi='UPDATE')                                      AS total_update,
            COUNT(*) FILTER(WHERE aksi='DELETE')                                      AS total_delete,
            COUNT(*)                                                                   AS total
        FROM audit_log
    """, one=True)
    return jsonify(stats)


@bp_audit.route("/export")
@jwt_required()
@permission_required("lihat_audit")
def export_audit():
    tabel   = request.args.get("tabel")
    aksi    = request.args.get("aksi")
    tgl_dr  = request.args.get("tgl_dari")
    tgl_sm  = request.args.get("tgl_sampai")
    q       = request.args.get("q")

    where, params = [], []
    if tabel:  where.append("a.tabel = %s");       params.append(tabel)
    if aksi:   where.append("a.aksi = %s");        params.append(aksi)
    if q:      where.append("(a.record_id ILIKE %s OR a.tabel ILIKE %s)"); params.extend([f"%{q}%", f"%{q}%"])
    if tgl_dr: where.append("a.created_at >= %s"); params.append(tgl_dr)
    if tgl_sm: where.append("a.created_at < (%s::date + INTERVAL '1 day')"); params.append(tgl_sm)
    where_sql = ("WHERE " + " AND ".join(where)) if where else ""

    rows = query(f"""
        SELECT a.id, a.created_at, u.username, u.nama AS user_nama,
               a.tabel, a.record_id, a.aksi, a.ip_address
        FROM audit_log a
        LEFT JOIN m_user u ON u.id = a.user_id
        {where_sql}
        ORDER BY a.created_at DESC
        LIMIT 5000
    """, tuple(params))

    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "Audit Log"

    header = ["ID", "Waktu", "Username", "Nama User", "Tabel", "Record ID", "Aksi", "IP Address"]
    header_fill = PatternFill("solid", fgColor="0D7A6E")
    header_font = Font(name="DIN Light", bold=True, color="FFFFFF", size=10)
    for ci, h in enumerate(header, 1):
        c = ws.cell(row=1, column=ci, value=h)
        c.fill = header_fill
        c.font = header_font
        c.alignment = Alignment(horizontal="center")

    AKSI_COLORS = {"INSERT": "DCFCE7", "UPDATE": "DBEAFE", "DELETE": "FEE2E2"}
    for ri, r in enumerate(rows, 2):
        ts = r["created_at"]
        vals = [
            r["id"],
            ts.strftime("%d/%m/%Y %H:%M:%S") if hasattr(ts, "strftime") else str(ts),
            r["username"] or "-",
            r["user_nama"] or "-",
            r["tabel"],
            r["record_id"] or "-",
            r["aksi"],
            r["ip_address"] or "-",
        ]
        for ci, v in enumerate(vals, 1):
            c = ws.cell(row=ri, column=ci, value=v)
            if r["aksi"] in AKSI_COLORS:
                c.fill = PatternFill("solid", fgColor=AKSI_COLORS[r["aksi"]])

    for ci, w in zip(range(1,9), [8, 18, 14, 20, 20, 20, 10, 15]):
        ws.column_dimensions[ws.cell(row=1, column=ci).column_letter].width = w

    buf = io.BytesIO()
    wb.save(buf)
    buf.seek(0)
    fname = f"PUHH_Audit_Log_{datetime.date.today().strftime('%Y%m%d')}.xlsx"
    return send_file(buf, mimetype="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                     as_attachment=True, download_name=fname)


# ── Riwayat perubahan satu dokumen ─────────────────────────────────────────
# Dipakai tombol "Riwayat" di layar detail LHP, SKSHHK, BAP, dan lainnya:
# menampilkan siapa mengubah apa pada dokumen itu, bukan seluruh audit log.

# nama tabel → label yang dikenal pengguna
_LABEL_TABEL = {
    "t_lhp_batang":       "Batang LHP",
    "t_penjualan":        "Penjualan (SKSHHK)",
    "t_berita_acara":     "Berita Acara",
    "t_ba_detail":        "Rincian Berita Acara",
    "t_bucking":          "Bucking",
    "t_lhc":              "LHC",
    "t_lhc_pengukuran":   "Pengukuran",
    "t_penarikan_kayu":   "Penarikan",
    "t_stapel_meter":     "Stapel Meter",
    "t_penjualan_stapel": "Penjualan Stapel",
    "t_produksi":         "Produksi Olahan",
    "t_penjualan_olahan": "Penjualan Olahan",
    "t_laporan_harian":   "Catatan Harian",
}

# kolom yang tidak perlu ditampilkan sebagai perubahan
_KOLOM_DIABAIKAN = {"updated_at", "created_at", "created_by"}


def _bandingkan(lama, baru):
    """Daftar (kolom, nilai lama, nilai baru) yang benar-benar berubah."""
    lama = lama or {}
    baru = baru or {}
    hasil = []
    for kolom in sorted(set(lama) | set(baru)):
        if kolom in _KOLOM_DIABAIKAN:
            continue
        a, b = lama.get(kolom), baru.get(kolom)
        if a == b:
            continue
        hasil.append({"kolom": kolom, "lama": a, "baru": b})
    return hasil


@bp_audit.route("/riwayat")
@jwt_required()
def riwayat_dokumen():
    """Riwayat perubahan satu dokumen: /api/audit/riwayat?tabel=..&record_id=..

    Sengaja TANPA permission_required('lihat_audit'): ini riwayat satu dokumen
    yang memang sedang dibuka pengguna, bukan jendela ke seluruh audit log.
    """
    tabel = (request.args.get("tabel") or "").strip()
    record_id = (request.args.get("record_id") or "").strip()
    if not tabel or not record_id:
        return jsonify({"error": "Parameter tabel dan record_id wajib diisi"}), 400
    if tabel not in _LABEL_TABEL and not tabel.startswith(("t_", "m_")):
        return jsonify({"error": "Nama tabel tidak dikenal"}), 400

    rows = query("""
        SELECT a.id, a.aksi, a.data_lama, a.data_baru, a.created_at, a.ip_address,
               COALESCE(u.nama, u.username, '—') AS oleh
        FROM audit_log a
        LEFT JOIN m_user u ON u.id = a.user_id
        WHERE a.tabel = %s AND a.record_id = %s
        ORDER BY a.id DESC
        LIMIT 200
    """, (tabel, record_id))

    riwayat = [{
        "id":          r["id"],
        "aksi":        r["aksi"],
        "oleh":        r["oleh"],
        "waktu":       r["created_at"],
        "ip":          r["ip_address"],
        "perubahan":   _bandingkan(r["data_lama"], r["data_baru"]),
        "data_lama":   r["data_lama"],
    } for r in rows]

    return jsonify({
        "tabel":      tabel,
        "label":      _LABEL_TABEL.get(tabel, tabel),
        "record_id":  record_id,
        "jumlah":     len(riwayat),
        "riwayat":    riwayat,
    })
