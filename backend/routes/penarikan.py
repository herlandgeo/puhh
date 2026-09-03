"""
routes/penarikan.py
Penarikan Kayu - pencatatan penarikan kayu dari petak LHC
"""
import io
import json
import datetime
from flask import Blueprint, request, jsonify, send_file
from flask_jwt_extended import jwt_required, get_jwt_identity
from database import query, execute, execute_returning
from utils.auth_helper import role_required
import openpyxl
from openpyxl.styles import (Font, PatternFill, Alignment, Border, Side)

bp_penarikan = Blueprint("penarikan", __name__, url_prefix="/api/penarikan")


def _serialize(obj):
    """Make dict JSON-safe for audit log."""
    if isinstance(obj, dict):
        return {k: _serialize(v) for k, v in obj.items()}
    if isinstance(obj, (datetime.date, datetime.datetime)):
        return obj.isoformat()
    return obj


def _audit(aksi, record_id, data_lama=None, data_baru=None):
    try:
        user_id = int(get_jwt_identity())
    except Exception:
        user_id = None
    execute("""
        INSERT INTO audit_log (tabel, record_id, aksi, data_lama, data_baru, user_id, ip_address)
        VALUES (%s, %s, %s, %s, %s, %s, %s)
    """, (
        "t_penarikan_kayu",
        str(record_id),
        aksi,
        json.dumps(_serialize(data_lama)) if data_lama else None,
        json.dumps(_serialize(data_baru))  if data_baru  else None,
        user_id,
        request.remote_addr,
    ))


# ── LIST ──────────────────────────────────────────────────────────────
@bp_penarikan.route("", methods=["GET"])
@jwt_required()
def list_penarikan():
    kode_blok = request.args.get("kode_blok", "")
    id_petak  = request.args.get("id_petak", "")
    tgl_dari  = request.args.get("tgl_dari", "")
    tgl_ke    = request.args.get("tgl_ke", "")
    bulan     = request.args.get("bulan", "")
    tahun     = request.args.get("tahun", "")
    page      = int(request.args.get("page", 1))
    per_page  = int(request.args.get("per_page", 50))

    where, params = ["1=1"], []
    if kode_blok: where.append("p.kode_blok = %s");            params.append(kode_blok)
    if id_petak:  where.append("p.id_petak = %s");             params.append(id_petak)
    if tgl_dari:  where.append("p.tanggal >= %s");             params.append(tgl_dari)
    if tgl_ke:    where.append("p.tanggal <= %s");             params.append(tgl_ke)
    if bulan:     where.append("EXTRACT(MONTH FROM p.tanggal) = %s"); params.append(bulan)
    if tahun:     where.append("EXTRACT(YEAR  FROM p.tanggal) = %s"); params.append(tahun)
    w = " AND ".join(where)

    total = query(f"SELECT COUNT(*) AS n FROM t_penarikan_kayu p WHERE {w}", params, one=True)["n"]
    rows  = query(f"""
        SELECT p.*, b.nama_blok, k.nama_kontraktor
        FROM t_penarikan_kayu p
        LEFT JOIN m_blok_rkt b ON b.kode_blok = p.kode_blok
        LEFT JOIN m_kontraktor k ON k.kode_kontraktor = p.kode_kontraktor
        WHERE {w}
        ORDER BY p.tanggal DESC, p.kode_blok, p.id_petak
        LIMIT %s OFFSET %s
    """, params + [per_page, (page - 1) * per_page])

    return jsonify({"total": total, "page": page, "per_page": per_page, "data": rows})


# ── LHC SUMMARY untuk sugesti input ──────────────────────────────────
@bp_penarikan.route("/lhc-summary", methods=["GET"])
@jwt_required()
def lhc_summary():
    """Ringkasan LHC per blok+petak untuk mengisi form penarikan."""
    kode_blok = request.args.get("kode_blok", "")
    where, params = ["1=1"], []
    if kode_blok:
        where.append("l.kode_blok = %s")
        params.append(kode_blok)
    w = " AND ".join(where)

    rows = query(f"""
        SELECT
            l.kode_blok,
            l.id_petak,
            b.nama_blok,
            b.luas_ha,
            COUNT(*)                   AS jumlah_pohon,
            ROUND(SUM(l.volume_m3)::numeric, 4) AS volume_m3
        FROM t_lhc l
        LEFT JOIN m_blok_rkt b ON b.kode_blok = l.kode_blok
        WHERE {w}
        GROUP BY l.kode_blok, l.id_petak, b.nama_blok, b.luas_ha
        ORDER BY l.kode_blok, l.id_petak
    """, params)
    return jsonify(rows)


# ── LIST PETAK per BLOK ───────────────────────────────────────────────
@bp_penarikan.route("/petak-list", methods=["GET"])
@jwt_required()
def petak_list():
    kode_blok = request.args.get("kode_blok", "")
    if not kode_blok:
        rows = query("""
            SELECT DISTINCT kode_blok, id_petak
            FROM t_lhc WHERE id_petak IS NOT NULL
            ORDER BY kode_blok, id_petak
        """)
    else:
        rows = query("""
            SELECT DISTINCT id_petak
            FROM t_lhc WHERE kode_blok=%s AND id_petak IS NOT NULL
            ORDER BY id_petak
        """, (kode_blok,))
    return jsonify(rows)


# ── CREATE ────────────────────────────────────────────────────────────
@bp_penarikan.route("", methods=["POST"])
@jwt_required()
@role_required("operator")
def create_penarikan():
    d = request.get_json() or {}
    if not d.get("tanggal"):
        return jsonify({"error": "Tanggal wajib diisi"}), 400
    if not d.get("kode_blok") or not d.get("id_petak"):
        return jsonify({"error": "Blok dan Petak wajib diisi"}), 400

    def _num(v):
        try: return float(v) if v not in (None, "") else None
        except: return None
    def _int(v):
        try: return int(v) if v not in (None, "") else None
        except: return None

    from flask_jwt_extended import get_jwt
    claims     = get_jwt()
    created_by = claims.get("username") or get_jwt_identity()
    r = execute_returning("""
        INSERT INTO t_penarikan_kayu
            (kode_blok, id_petak, tanggal, luas_ha, jumlah_pohon, volume_m3,
             keterangan, no_bap, kode_kontraktor, created_by)
        VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
        RETURNING *
    """, (
        d["kode_blok"], d["id_petak"],
        d["tanggal"],
        _num(d.get("luas_ha")),
        _int(d.get("jumlah_pohon")),
        _num(d.get("volume_m3")),
        d.get("keterangan") or None,
        d.get("no_bap") or None,
        d.get("kode_kontraktor") or None,
        created_by,
    ))
    _audit("INSERT", r["id"], data_baru=r)
    return jsonify({"ok": True, "data": r}), 201


# ── UPDATE ────────────────────────────────────────────────────────────
@bp_penarikan.route("/<int:id_rec>", methods=["PUT"])
@jwt_required()
@role_required("operator")
def update_penarikan(id_rec):
    d = request.get_json() or {}
    old = query("SELECT * FROM t_penarikan_kayu WHERE id=%s", (id_rec,), one=True)
    if not old:
        return jsonify({"error": "Tidak ditemukan"}), 404

    fields = ["kode_blok", "id_petak", "tanggal", "luas_ha",
              "jumlah_pohon", "volume_m3", "keterangan", "no_bap", "kode_kontraktor"]
    sets, vals = [], []
    for f in fields:
        if f in d:
            sets.append(f"{f}=%s")
            vals.append(d[f])
    if not sets:
        return jsonify({"error": "Tidak ada perubahan"}), 400
    sets.append("updated_at=NOW()")
    vals.append(id_rec)
    execute(f"UPDATE t_penarikan_kayu SET {','.join(sets)} WHERE id=%s", vals)
    _audit("UPDATE", id_rec, data_lama=old, data_baru=d)
    return jsonify({"ok": True})


# ── DELETE ────────────────────────────────────────────────────────────
@bp_penarikan.route("/<int:id_rec>", methods=["DELETE"])
@jwt_required()
@role_required("operator")
def delete_penarikan(id_rec):
    old = query("SELECT * FROM t_penarikan_kayu WHERE id=%s", (id_rec,), one=True)
    if not old:
        return jsonify({"error": "Tidak ditemukan"}), 404
    execute("DELETE FROM t_penarikan_kayu WHERE id=%s", (id_rec,))
    _audit("DELETE", id_rec, data_lama=old)
    return jsonify({"ok": True})


# ── KLAIM PEMBAYARAN PENARIKAN (per batang kayu) ──────────────────────
# Input ID batang / ID barcode → resolve batang dari t_lhp_batang → tandai
# sudah klaim penarikan. Status: sudah / belum klaim.

def _resolve_batang(id_input):
    """Cari batang di t_lhp_batang by id_kayu ATAU id_barcode. Return dict/None.
    Kontraktor diambil dari data pengukuran (t_lhc_pengukuran) - di t_lhp_batang
    kolomnya kosong. Utama via sumber_pengukuran_id, fallback cocok barcode."""
    return query(r"""
        SELECT l.id_kayu, l.id_barcode, l.kelompok_jenis, l.jenis,
               l.kode_blok, l.petak, l.volume_m3::float AS volume_m3,
               COALESCE(l.kontraktor,
                 (SELECT kontraktor FROM t_lhc_pengukuran WHERE id = l.sumber_pengukuran_id),
                 (SELECT kontraktor FROM t_lhc_pengukuran
                  WHERE regexp_replace(id_barcode, '\.\d+$', '') = l.id_barcode LIMIT 1)
               ) AS kontraktor
        FROM t_lhp_batang l
        WHERE l.id_kayu = %s OR l.id_barcode = %s
        LIMIT 1
    """, (id_input, id_input), one=True)


@bp_penarikan.route("/klaim/resolve", methods=["POST"])
@jwt_required()
def klaim_resolve():
    """Validasi daftar ID batang/barcode + status klaim (sudah/belum)."""
    d = request.get_json(silent=True) or {}
    ids = d.get("ids") or []
    if isinstance(ids, str):
        ids = [ids]
    out, seen = [], set()
    for raw in ids:
        i = str(raw or "").strip()
        if not i or i in seen:
            continue
        seen.add(i)
        b = _resolve_batang(i)
        if not b:
            out.append({"input": i, "found": False,
                        "status": None, "pesan": "Tidak ditemukan di LHP"})
            continue
        sudah = query("SELECT tanggal_klaim FROM t_klaim_penarikan WHERE id_kayu=%s",
                      (b["id_kayu"],), one=True)
        out.append({
            "input": i, "found": True,
            "id_kayu": b["id_kayu"], "id_barcode": b["id_barcode"],
            "kelompok_jenis": b["kelompok_jenis"], "jenis": b["jenis"],
            "kode_blok": b["kode_blok"], "petak": b["petak"],
            "kontraktor": b["kontraktor"], "volume_m3": b["volume_m3"],
            "status": "sudah" if sudah else "belum",
            "tanggal_klaim": str(sudah["tanggal_klaim"]) if sudah else None,
        })
    return jsonify({"data": out})


@bp_penarikan.route("/klaim", methods=["GET"])
@jwt_required()
def klaim_list():
    """Daftar batang yang SUDAH klaim penarikan (+filter blok/tanggal/cari)."""
    blok    = request.args.get("kode_blok", "")
    q       = request.args.get("q", "").strip()
    tgl_dr  = request.args.get("tgl_dari", "").strip()
    tgl_ke  = request.args.get("tgl_ke", "").strip()
    wheres, params = [], []
    if blok:   wheres.append("kode_blok=%s");        params.append(blok)
    if tgl_dr: wheres.append("tanggal_klaim>=%s");   params.append(tgl_dr)
    if tgl_ke: wheres.append("tanggal_klaim<=%s");   params.append(tgl_ke)
    if q:
        wheres.append("(id_kayu ILIKE %s OR id_barcode ILIKE %s OR jenis ILIKE %s)")
        params += [f"%{q}%"]*3
    w = ("WHERE " + " AND ".join(wheres)) if wheres else ""
    rows = query(f"""
        SELECT id, id_kayu, id_barcode, kelompok_jenis, jenis, kode_blok, petak,
               kontraktor, volume_m3::float AS volume_m3, tanggal_klaim, keterangan, created_at
        FROM t_klaim_penarikan {w}
        ORDER BY tanggal_klaim DESC, id DESC LIMIT 1000
    """, params)
    tot = query(f"""SELECT COUNT(*) n,
                    ROUND(COALESCE(SUM(volume_m3),0)::numeric,4)::float AS vol
                    FROM t_klaim_penarikan {w}""", params, one=True)
    return jsonify({"data": rows, "total": tot["n"], "total_volume": tot["vol"]})


@bp_penarikan.route("/klaim", methods=["POST"])
@jwt_required()
@role_required("operator")
def klaim_create():
    """Tandai batang sudah klaim penarikan. Batang tak ditemukan/sudah diklaim
    dilewati (dilaporkan di response)."""
    d = request.get_json(silent=True) or {}
    ids = d.get("ids") or []
    if isinstance(ids, str):
        ids = [ids]
    tanggal = (d.get("tanggal_klaim") or "").strip() or str(datetime.date.today())
    keterangan = (d.get("keterangan") or "").strip() or None
    user = get_jwt_identity()

    tersimpan, dilewati = 0, []
    seen = set()
    for raw in ids:
        i = str(raw or "").strip()
        if not i or i in seen:
            continue
        seen.add(i)
        b = _resolve_batang(i)
        if not b:
            dilewati.append({"input": i, "alasan": "tidak ditemukan"}); continue
        n = execute("""INSERT INTO t_klaim_penarikan
                       (id_kayu, id_barcode, kelompok_jenis, jenis, kode_blok, petak,
                        kontraktor, volume_m3, tanggal_klaim, keterangan, created_by)
                       VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
                       ON CONFLICT (id_kayu) DO NOTHING""",
                    (b["id_kayu"], b["id_barcode"], b["kelompok_jenis"], b["jenis"],
                     b["kode_blok"], b["petak"], b["kontraktor"], b["volume_m3"],
                     tanggal, keterangan, str(user)))
        if n:
            tersimpan += 1
        else:
            dilewati.append({"input": i, "alasan": "sudah diklaim"})
    return jsonify({"ok": True, "tersimpan": tersimpan, "dilewati": dilewati})


@bp_penarikan.route("/klaim/<id_kayu>", methods=["DELETE"])
@jwt_required()
@role_required("operator")
def klaim_delete(id_kayu):
    """Batalkan klaim penarikan sebuah batang."""
    n = execute("DELETE FROM t_klaim_penarikan WHERE id_kayu=%s", (id_kayu,))
    if not n:
        return jsonify({"error": "Klaim tidak ditemukan"}), 404
    return jsonify({"ok": True})


# ── HISTORY ───────────────────────────────────────────────────────────
@bp_penarikan.route("/<int:id_rec>/history", methods=["GET"])
@jwt_required()
def history_penarikan(id_rec):
    rows = query("""
        SELECT a.id, a.aksi, a.data_lama, a.data_baru,
               a.ip_address, a.created_at,
               u.username, u.nama AS user_nama
        FROM audit_log a
        LEFT JOIN m_user u ON u.id = a.user_id
        WHERE a.tabel = 't_penarikan_kayu' AND a.record_id = %s
        ORDER BY a.created_at ASC
    """, (str(id_rec),))
    return jsonify(rows)


# ── BAP EXCEL ─────────────────────────────────────────────────────────
@bp_penarikan.route("/bap-excel", methods=["GET"])
@jwt_required()
def bap_excel():
    """Export BAP Penarikan Kayu ke Excel."""
    kode_blok = request.args.get("kode_blok", "")
    id_petak  = request.args.get("id_petak", "")
    tgl_dari  = request.args.get("tgl_dari", "")
    tgl_ke    = request.args.get("tgl_ke", "")
    bulan     = request.args.get("bulan", "")
    tahun     = request.args.get("tahun", "")

    where, params = ["1=1"], []
    if kode_blok: where.append("p.kode_blok = %s");                  params.append(kode_blok)
    if id_petak:  where.append("p.id_petak = %s");                   params.append(id_petak)
    if tgl_dari:  where.append("p.tanggal >= %s");                   params.append(tgl_dari)
    if tgl_ke:    where.append("p.tanggal <= %s");                   params.append(tgl_ke)
    if bulan:     where.append("EXTRACT(MONTH FROM p.tanggal) = %s"); params.append(bulan)
    if tahun:     where.append("EXTRACT(YEAR  FROM p.tanggal) = %s"); params.append(tahun)
    w = " AND ".join(where)

    rows = query(f"""
        SELECT p.*, b.nama_blok
        FROM t_penarikan_kayu p
        LEFT JOIN m_blok_rkt b ON b.kode_blok = p.kode_blok
        WHERE {w}
        ORDER BY p.tanggal, p.kode_blok, p.id_petak
    """, params)

    if not rows:
        return jsonify({"error": "Tidak ada data"}), 404

    # ── Build Excel ───────────────────────────────────────────────────
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "BAP Penarikan Kayu"
    ws.sheet_view.showGridLines = False

    C_NAV  = PatternFill("solid", fgColor="1E3A5F")
    C_NAV2 = PatternFill("solid", fgColor="2D5F8A")
    C_TOT  = PatternFill("solid", fgColor="D6E4F0")
    thin   = Border(left=Side(style="thin"), right=Side(style="thin"),
                    top=Side(style="thin"),  bottom=Side(style="thin"))
    CTR = Alignment(horizontal="center", vertical="center")
    RGT = Alignment(horizontal="right",  vertical="center")
    LFT = Alignment(horizontal="left",   vertical="center")

    NCOL   = 9
    col_l  = openpyxl.utils.get_column_letter(NCOL)
    today  = datetime.date.today().strftime('%d-%m-%Y')

    def _hrow(rn, txt, fill, bold, size, h, height):
        ws.merge_cells(f"A{rn}:{col_l}{rn}")
        c = ws.cell(row=rn, column=1, value=txt)
        c.fill = fill
        c.font = Font(bold=bold, size=size, color="FFFFFF", name="DIN Light")
        c.alignment = Alignment(horizontal=h, vertical="center")
        ws.row_dimensions[rn].height = height

    _hrow(1, "PT. ITCI KARTIKA UTAMA",               C_NAV,  True,  12, "center", 22)
    _hrow(2, "BERITA ACARA PENARIKAN KAYU",           C_NAV,  True,  11, "center", 18)
    _hrow(3, f"Cetak: {today}",                       C_NAV2, False, 9,  "right",  13)
    _hrow(4, f"Filter: {kode_blok or 'Semua Blok'} | {id_petak or 'Semua Petak'}", C_NAV2, False, 9, "left", 13)

    hdrs = ["No.", "No. BAP", "Tanggal", "Blok RKT", "Petak",
            "Luas (ha)", "Jml. Pohon", "Volume (m³)", "Keterangan"]
    widths = [5, 18, 14, 32, 12, 12, 12, 14, 35]
    ws.row_dimensions[5].height = 28
    for ci, (h, cw) in enumerate(zip(hdrs, widths), 1):
        c = ws.cell(row=5, column=ci, value=h)
        c.fill = C_NAV
        c.font = Font(bold=True, size=9, color="FFFFFF", name="DIN Light")
        c.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
        c.border = thin
        ws.column_dimensions[openpyxl.utils.get_column_letter(ci)].width = cw
    ws.freeze_panes = "A6"

    total_pohon = 0
    total_vol   = 0.0

    for i, r in enumerate(rows, 1):
        rn = i + 5
        ws.row_dimensions[rn].height = 14
        tgl = r.get("tanggal")
        tgl_str = tgl.strftime('%d/%m/%Y') if hasattr(tgl, 'strftime') else str(tgl or "")
        pohon = r.get("jumlah_pohon") or 0
        vol   = float(r.get("volume_m3") or 0)
        total_pohon += pohon
        total_vol   += vol
        vals = [
            i,
            r.get("no_bap") or "",
            tgl_str,
            r.get("nama_blok") or r.get("kode_blok") or "",
            r.get("id_petak") or "",
            r.get("luas_ha"),
            pohon,
            round(vol, 2),
            r.get("keterangan") or "",
        ]
        for ci, val in enumerate(vals, 1):
            c = ws.cell(row=rn, column=ci, value=val)
            c.border = thin
            c.font = Font(size=9, name="DIN Light")
            if ci == 1:   c.alignment = CTR
            elif ci == 3: c.alignment = CTR
            elif ci in (6, 7, 8): c.alignment = RGT
            else:         c.alignment = LFT
            if ci == 6:   c.number_format = '#,##0.00'
            elif ci == 8: c.number_format = '#,##0.00'

    # Total row
    tr = len(rows) + 6
    ws.row_dimensions[tr].height = 16
    ws.merge_cells(f"A{tr}:{openpyxl.utils.get_column_letter(6)}{tr}")
    ct = ws.cell(row=tr, column=1, value="GRAND TOTAL")
    ct.fill = C_TOT; ct.border = thin
    ct.font = Font(bold=True, size=10, name="DIN Light")
    ct.alignment = Alignment(horizontal="right", vertical="center")
    c7 = ws.cell(row=tr, column=7, value=total_pohon)
    c7.fill = C_TOT; c7.border = thin; c7.alignment = RGT
    c7.font = Font(bold=True, size=10, name="DIN Light")
    c8 = ws.cell(row=tr, column=8, value=round(total_vol, 2))
    c8.fill = C_TOT; c8.border = thin; c8.alignment = RGT
    c8.font = Font(bold=True, size=10, name="DIN Light")
    c8.number_format = '#,##0.00'
    ws.cell(row=tr, column=9).fill = C_TOT
    ws.cell(row=tr, column=9).border = thin

    ws.print_area = f"A1:{col_l}{tr}"
    ws.page_setup.orientation = "landscape"
    ws.page_setup.fitToWidth  = 1

    buf = io.BytesIO()
    wb.save(buf); buf.seek(0)
    safe = (kode_blok or "semua").replace("/", "_")
    fname = f"PUHH_BAP_Penarikan_{safe}_{datetime.date.today().strftime('%Y%m%d')}.xlsx"
    return send_file(buf,
                     mimetype="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                     as_attachment=True, download_name=fname)
