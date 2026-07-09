"""
routes/industri.py — Portal Industri (IUI PT. ITCI Kartika Utama).

Akun role 'industri' login & lihat HANYA kayu yang masuk ke industri mereka
(penjualan dengan pembeli industri). Semua endpoint @industri_required() dan
WHERE di-scope via utils.industri.industri_where — scope tak bisa di-bypass
oleh query param.
"""
import io
import math
import datetime

from flask import Blueprint, jsonify, request, send_file

from database import query, execute_returning, execute
from utils.auth_helper import industri_required, get_current_user
from utils.industri import industri_where, INDUSTRI_NAMA
from utils.diameter import enrich_row

JENIS_PRODUKSI = ("gergajian", "chipper", "serpih")

bp_industri = Blueprint("industri", __name__, url_prefix="/api/industri")


@bp_industri.route("/summary", methods=["GET"])
@industri_required()
def summary():
    clause, params = industri_where("pembeli")
    s = query(f"""
        SELECT COUNT(DISTINCT no_skshhk)        AS total_skshhk,
               COUNT(*)                          AS total_batang,
               ROUND(COALESCE(SUM(volume_jual),0)::numeric,4)::float AS total_volume,
               MAX(tanggal_skshhk)               AS tanggal_terakhir
        FROM t_penjualan
        WHERE {clause}
    """, params, one=True) or {}
    clause_p, params_p = industri_where("p.pembeli")
    per_jenis = query(f"""
        SELECT COALESCE(l.kelompok_jenis,'?') AS kelompok,
               ROUND(COALESCE(SUM(p.volume_jual),0)::numeric,4)::float AS volume,
               COUNT(*) AS batang
        FROM t_penjualan p
        LEFT JOIN t_lhp_batang l ON l.id_kayu=p.id_kayu AND p.is_bucking=FALSE
        WHERE {clause_p}
        GROUP BY 1 ORDER BY volume DESC
    """, params_p)
    return jsonify({"nama": INDUSTRI_NAMA, "summary": s, "per_jenis": per_jenis})


@bp_industri.route("/penjualan", methods=["GET"])
@industri_required()
def list_penjualan():
    page     = max(1, int(request.args.get("page", 1)))
    per_page = min(200, max(10, int(request.args.get("per_page", 50))))
    clause, params = industri_where("pembeli")

    total = query(f"""
        SELECT COUNT(*) AS n FROM (
            SELECT 1 FROM t_penjualan WHERE {clause} AND no_skshhk IS NOT NULL
            GROUP BY no_skshhk,no_dkb,tanggal_skshhk
        ) x
    """, params, one=True)["n"]

    rows = query(f"""
        SELECT no_skshhk, no_dkb, tanggal_skshhk,
               COUNT(*) AS batang,
               ROUND(SUM(volume_jual)::numeric,4)::float AS volume
        FROM t_penjualan
        WHERE {clause} AND no_skshhk IS NOT NULL
        GROUP BY no_skshhk, no_dkb, tanggal_skshhk
        ORDER BY tanggal_skshhk DESC, no_skshhk DESC
        LIMIT %s OFFSET %s
    """, params + [per_page, (page-1)*per_page])

    return jsonify({"data": rows, "pagination": {
        "page": page, "per_page": per_page, "total": total,
        "total_pages": math.ceil(total/per_page) if total else 1}})


@bp_industri.route("/trend", methods=["GET"])
@industri_required()
def trend():
    clause, params = industri_where("pembeli")
    rows = query(f"""
        SELECT TO_CHAR(tanggal_skshhk,'YYYY-MM') AS bulan,
               ROUND(SUM(volume_jual)::numeric,4)::float AS volume,
               COUNT(DISTINCT no_skshhk) AS skshhk
        FROM t_penjualan
        WHERE {clause} AND tanggal_skshhk IS NOT NULL
        GROUP BY 1 ORDER BY 1
    """, params)
    return jsonify(rows)


@bp_industri.route("/skshhk/<no_skshhk>/download", methods=["GET"])
@industri_required()
def download_skshhk(no_skshhk):
    # Pastikan SKSHHK ini memang milik industri (scope tak bisa di-bypass).
    clause, params = industri_where("pembeli")
    own = query(f"SELECT 1 FROM t_penjualan WHERE no_skshhk=%s AND {clause} LIMIT 1",
                [no_skshhk] + params, one=True)
    if not own:
        return jsonify({"error": "SKSHHK tidak ditemukan"}), 404

    rows = query("""
        SELECT p.id_kayu, p.volume_jual, p.tanggal_skshhk, p.no_dkb, p.pembeli,
               l.jenis, l.kelompok_jenis, l.diameter_rata_cm, l.panjang_m, l.kode_blok
        FROM t_penjualan p
        LEFT JOIN t_lhp_batang l ON l.id_kayu=p.id_kayu AND p.is_bucking=FALSE
        WHERE p.no_skshhk=%s ORDER BY p.id
    """, (no_skshhk,))
    for r in rows:
        enrich_row(r)

    return _build_skshhk_excel(no_skshhk, rows)


def _build_skshhk_excel(no_skshhk, rows):
    from openpyxl import Workbook
    from openpyxl.styles import Font, PatternFill, Alignment, Border, Side

    NAVY = "1E3A5F"
    thin = Side(style="thin", color="C0C0C0")
    bd   = Border(left=thin, right=thin, top=thin, bottom=thin)
    ctr  = Alignment(horizontal="center", vertical="center", wrap_text=True)

    wb = Workbook(); ws = wb.active; ws.title = "Daftar Kayu"
    info = rows[0] if rows else {}
    ws["A1"] = "DAFTAR KAYU MASUK INDUSTRI"
    ws["A1"].font = Font(bold=True, size=13, color=NAVY, name="DIN Light")
    ws["A2"] = f"{INDUSTRI_NAMA}"
    ws["A2"].font = Font(size=10, name="DIN Light")
    ws["A3"] = f"No. SKSHHK: {no_skshhk}   |   No. DKB: {info.get('no_dkb') or '-'}   |   Tanggal: {info.get('tanggal_skshhk') or '-'}"
    ws["A3"].font = Font(size=9, italic=True, color="666666", name="DIN Light")

    headers = ["No", "ID Kayu", "Jenis", "Kelompok", "Sortimen",
               "Blok/Petak", "Panjang (m)", "Diameter (cm)", "Volume (m³)"]
    HR = 5
    for ci, h in enumerate(headers, 1):
        c = ws.cell(row=HR, column=ci, value=h)
        c.font = Font(bold=True, color="FFFFFF", size=10, name="DIN Light")
        c.fill = PatternFill("solid", fgColor=NAVY)
        c.alignment = ctr; c.border = bd

    total_v = 0.0
    for i, r in enumerate(rows, 1):
        rn = HR + i
        vol = float(r.get("volume_jual") or 0); total_v += vol
        vals = [i, r.get("id_kayu"), r.get("jenis") or "-", r.get("kelompok_jenis") or "-",
                r.get("sortimen") or "-", r.get("kode_blok") or "-",
                r.get("panjang_m"), r.get("diameter_rata_cm"), round(vol, 4)]
        for ci, v in enumerate(vals, 1):
            c = ws.cell(row=rn, column=ci, value=v)
            c.font = Font(size=9, name="DIN Light"); c.border = bd
            if ci >= 7:
                c.number_format = "#,##0.0000" if ci == 9 else "#,##0.00"
                c.alignment = Alignment(horizontal="right")

    tr = HR + len(rows) + 1
    ws.cell(row=tr, column=1, value="TOTAL").font = Font(bold=True, name="DIN Light")
    ws.merge_cells(start_row=tr, start_column=1, end_row=tr, end_column=8)
    tc = ws.cell(row=tr, column=9, value=round(total_v, 4))
    tc.font = Font(bold=True, name="DIN Light"); tc.number_format = "#,##0.0000"
    tc.fill = PatternFill("solid", fgColor="E0F2F1")

    widths = [5, 16, 16, 12, 10, 16, 11, 13, 13]
    for ci, w in enumerate(widths, 1):
        ws.column_dimensions[chr(64 + ci)].width = w

    buf = io.BytesIO(); wb.save(buf); buf.seek(0)
    safe = no_skshhk.replace("/", "_").replace("\\", "_")
    return send_file(buf, as_attachment=True,
                     download_name=f"DKB_{safe}.xlsx",
                     mimetype="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")


# ─────────────────────────────────────────────────────────────────────────────
# Produksi Kayu Olahan (gergajian / chipper / serpih)
# Scope: baris di-stamp industri_nama = INDUSTRI_NAMA saat insert, semua query
# filter kolom itu → industri hanya lihat & kelola produksinya sendiri.
# ─────────────────────────────────────────────────────────────────────────────

def _to_float(v):
    return float(v) if v is not None else None


def _rendemen(olahan, bahan):
    try:
        b = float(bahan or 0)
        return round(float(olahan or 0) / b * 100, 2) if b > 0 else None
    except (TypeError, ValueError, ZeroDivisionError):
        return None


@bp_industri.route("/kayu-masuk-list", methods=["GET"])
@industri_required()
def kayu_masuk_list():
    """SKSHHK kayu masuk (scope industri) untuk dropdown bahan baku produksi."""
    clause, params = industri_where("pembeli")
    rows = query(f"""
        SELECT no_skshhk,
               MAX(tanggal_skshhk) AS tanggal,
               ROUND(SUM(volume_jual)::numeric,4)::float AS volume
        FROM t_penjualan
        WHERE {clause} AND no_skshhk IS NOT NULL
        GROUP BY no_skshhk
        ORDER BY MAX(tanggal_skshhk) DESC, no_skshhk DESC
        LIMIT 500
    """, params)
    return jsonify(rows)


@bp_industri.route("/produksi/ringkasan", methods=["GET"])
@industri_required()
def produksi_ringkasan():
    """Ringkasan produksi per jenis (bahan baku, olahan, berat, rendemen rata2)."""
    rows = query("""
        SELECT jenis_produksi,
               COUNT(*)                                           AS batch,
               ROUND(COALESCE(SUM(bahan_baku_m3),0)::numeric,4)::float    AS bahan_baku,
               ROUND(COALESCE(SUM(volume_olahan_m3),0)::numeric,4)::float AS volume_olahan,
               ROUND(COALESCE(SUM(berat_ton),0)::numeric,4)::float        AS berat_ton,
               CASE WHEN SUM(bahan_baku_m3) > 0
                    THEN ROUND(SUM(volume_olahan_m3)/SUM(bahan_baku_m3)*100,2)
                    ELSE NULL END::float                          AS rendemen
        FROM t_produksi_olahan
        WHERE industri_nama = %s
        GROUP BY jenis_produksi
    """, [INDUSTRI_NAMA])
    by = {r["jenis_produksi"]: r for r in rows}
    out = {j: by.get(j, {"jenis_produksi": j, "batch": 0, "bahan_baku": 0,
                         "volume_olahan": 0, "berat_ton": 0, "rendemen": None})
           for j in JENIS_PRODUKSI}
    return jsonify(out)


@bp_industri.route("/produksi", methods=["GET"])
@industri_required()
def produksi_list():
    jenis    = request.args.get("jenis", "")
    page     = max(1, int(request.args.get("page", 1)))
    per_page = min(200, max(10, int(request.args.get("per_page", 50))))
    where  = "industri_nama = %s"
    params = [INDUSTRI_NAMA]
    if jenis in JENIS_PRODUKSI:
        where += " AND jenis_produksi = %s"
        params.append(jenis)

    total = query(f"SELECT COUNT(*) AS n FROM t_produksi_olahan WHERE {where}",
                  params, one=True)["n"]
    rows = query(f"""
        SELECT id, jenis_produksi, tanggal, no_skshhk,
               bahan_baku_m3::float    AS bahan_baku_m3,
               jenis_kayu, tebal_cm::float AS tebal_cm, lebar_cm::float AS lebar_cm,
               panjang_m::float AS panjang_m, jumlah_keping,
               volume_olahan_m3::float AS volume_olahan_m3,
               berat_ton::float        AS berat_ton,
               rendemen::float         AS rendemen,
               keterangan, created_by, created_at
        FROM t_produksi_olahan
        WHERE {where}
        ORDER BY tanggal DESC, id DESC
        LIMIT %s OFFSET %s
    """, params + [per_page, (page-1)*per_page])
    return jsonify({"data": rows, "pagination": {
        "page": page, "per_page": per_page, "total": total,
        "total_pages": math.ceil(total/per_page) if total else 1}})


@bp_industri.route("/produksi", methods=["POST"])
@industri_required()
def produksi_create():
    d = request.get_json(silent=True) or {}
    jenis = (d.get("jenis_produksi") or "").strip().lower()
    if jenis not in JENIS_PRODUKSI:
        return jsonify({"error": "jenis_produksi harus gergajian/chipper/serpih"}), 400
    tanggal = (d.get("tanggal") or "").strip()
    if not tanggal:
        return jsonify({"error": "Tanggal wajib diisi"}), 400

    def num(k):
        v = d.get(k)
        if v in (None, ""):
            return None
        try:
            return float(v)
        except (TypeError, ValueError):
            return None

    no_skshhk = (d.get("no_skshhk") or "").strip() or None
    # Validasi SKSHHK milik industri (scope tak bisa di-bypass).
    if no_skshhk:
        clause, sp = industri_where("pembeli")
        own = query(f"SELECT ROUND(SUM(volume_jual)::numeric,4)::float AS vol "
                    f"FROM t_penjualan WHERE no_skshhk=%s AND {clause}",
                    [no_skshhk] + sp, one=True)
        if not own or own.get("vol") is None:
            return jsonify({"error": "SKSHHK tidak ditemukan di kayu masuk Anda"}), 400
        bahan_baku = num("bahan_baku_m3")
        if bahan_baku is None:
            bahan_baku = own["vol"]          # default: seluruh volume SKSHHK
    else:
        bahan_baku = num("bahan_baku_m3") or 0.0

    tebal   = num("tebal_cm")
    lebar   = num("lebar_cm")
    panjang = num("panjang_m")
    keping  = d.get("jumlah_keping")
    keping  = int(keping) if str(keping or "").strip().isdigit() else None
    berat   = num("berat_ton")

    volume_olahan = num("volume_olahan_m3")
    if jenis == "gergajian" and volume_olahan is None and all(
            x is not None for x in (tebal, lebar, panjang, keping)):
        # m3 = (tebal cm/100) * (lebar cm/100) * panjang m * jumlah keping
        volume_olahan = round(tebal / 100 * lebar / 100 * panjang * keping, 4)
    volume_olahan = volume_olahan or 0.0

    rendemen = _rendemen(volume_olahan, bahan_baku)
    user = get_current_user()

    row = execute_returning("""
        INSERT INTO t_produksi_olahan
            (jenis_produksi, tanggal, industri_nama, no_skshhk, bahan_baku_m3,
             jenis_kayu, tebal_cm, lebar_cm, panjang_m, jumlah_keping,
             volume_olahan_m3, berat_ton, rendemen, keterangan, created_by)
        VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
        RETURNING id
    """, [jenis, tanggal, INDUSTRI_NAMA, no_skshhk, bahan_baku,
          (d.get("jenis_kayu") or "").strip() or None, tebal, lebar, panjang, keping,
          volume_olahan, berat, rendemen,
          (d.get("keterangan") or "").strip() or None, user.get("username")])
    return jsonify({"ok": True, "id": row["id"], "rendemen": rendemen,
                    "volume_olahan_m3": volume_olahan, "bahan_baku_m3": bahan_baku}), 201


@bp_industri.route("/produksi/<int:pid>", methods=["DELETE"])
@industri_required()
def produksi_delete(pid):
    n = execute("DELETE FROM t_produksi_olahan WHERE id=%s AND industri_nama=%s",
                [pid, INDUSTRI_NAMA])
    if not n:
        return jsonify({"error": "Data tidak ditemukan"}), 404
    return jsonify({"ok": True})
