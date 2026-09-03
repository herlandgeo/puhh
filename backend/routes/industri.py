"""
routes/industri.py - Portal Industri (IUI PT. ITCI Kartika Utama).

Akun role 'industri' login & lihat HANYA kayu yang masuk ke industri mereka
(penjualan dengan pembeli industri). Semua endpoint @industri_required() dan
WHERE di-scope via utils.industri.industri_where - scope tak bisa di-bypass
oleh query param.
"""
import io
import math
import re
import datetime

from flask import Blueprint, jsonify, request, send_file

from database import query, execute_returning, execute, transaction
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

    # ── KPI operasional: stok, produksi, penjualan ──────────────────────────
    today = datetime.date.today()
    first = today.replace(day=1)

    dipakai = query("""SELECT ROUND(COALESCE(SUM(volume_m3),0)::numeric,4)::float AS v
                       FROM t_produksi_bahan WHERE industri_nama=%s""",
                    [INDUSTRI_NAMA], one=True)["v"] or 0
    stok_bahan = round((s.get("total_volume") or 0) - dipakai, 4)

    prod = query("""
        SELECT ROUND(COALESCE(SUM(h.volume_olahan_m3),0)::numeric,4)::float AS total,
               ROUND(COALESCE(SUM(h.volume_olahan_m3) FILTER (WHERE pr.tanggal >= %s),0)::numeric,4)::float AS bulan_ini
        FROM t_produksi_hasil h JOIN t_produksi pr ON pr.id=h.produksi_id
        WHERE h.industri_nama=%s
    """, [first, INDUSTRI_NAMA], one=True) or {}
    jual = query("""
        SELECT ROUND(COALESCE(SUM(volume_m3),0)::numeric,4)::float AS total,
               ROUND(COALESCE(SUM(volume_m3) FILTER (WHERE tanggal >= %s),0)::numeric,4)::float AS bulan_ini,
               ROUND(COALESCE(SUM(nilai),0)::numeric,2)::float AS nilai
        FROM t_penjualan_olahan WHERE industri_nama=%s
    """, [first, INDUSTRI_NAMA], one=True) or {}

    total_prod = prod.get("total") or 0
    total_jual = jual.get("total") or 0
    rendemen = round(total_prod / dipakai * 100, 2) if dipakai > 0 else None

    return jsonify({
        "nama": INDUSTRI_NAMA,
        "summary": s,
        "per_jenis": per_jenis,
        "bulan": today.month,
        "stok_bahan_baku": stok_bahan,
        "stok_produk": round(total_prod - total_jual, 4),
        "produksi": {"total": total_prod, "bulan_ini": prod.get("bulan_ini") or 0,
                     "dipakai": dipakai, "rendemen": rendemen},
        "penjualan": {"total_volume": total_jual, "bulan_ini": jual.get("bulan_ini") or 0,
                      "total_nilai": jual.get("nilai") or 0},
    })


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
                c.number_format = "#,##0.00"
                c.alignment = Alignment(horizontal="right")

    tr = HR + len(rows) + 1
    ws.cell(row=tr, column=1, value="TOTAL").font = Font(bold=True, name="DIN Light")
    ws.merge_cells(start_row=tr, start_column=1, end_row=tr, end_column=8)
    tc = ws.cell(row=tr, column=9, value=round(total_v, 4))
    tc.font = Font(bold=True, name="DIN Light"); tc.number_format = "#,##0.00"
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
# Produksi Kayu Olahan (gergajian / chipper / serpih) - flow header/detail:
#   t_produksi (header) · t_produksi_bahan (batang bahan baku) · t_produksi_hasil
#   (set ukuran output). Bahan baku = ID batang yang masuk industri (t_penjualan),
#   habis sekali pakai. Semua di-scope industri_nama = INDUSTRI_NAMA.
# ─────────────────────────────────────────────────────────────────────────────

def _num(v):
    if v in (None, ""):
        return None
    try:
        return float(v)
    except (TypeError, ValueError):
        return None


def _int(v):
    s = str(v if v is not None else "").strip()
    try:
        return int(float(s)) if s else None
    except (TypeError, ValueError):
        return None


def _period(tahun, bulan):
    """(awal_bulan, akhir_bulan, awal_bulan_lalu, akhir_bulan_lalu) sebagai date."""
    import calendar
    first = datetime.date(tahun, bulan, 1)
    last  = datetime.date(tahun, bulan, calendar.monthrange(tahun, bulan)[1])
    py, pm = (tahun - 1, 12) if bulan == 1 else (tahun, bulan - 1)
    pfirst = datetime.date(py, pm, 1)
    plast  = datetime.date(py, pm, calendar.monthrange(py, pm)[1])
    return first, last, pfirst, plast


def _resolve_batang_scope(id_input):
    """Cari 1 batang bahan baku di kayu masuk industri (t_penjualan scope).
    Match by id_kayu langsung ATAU barcode (LHP / potongan bucking).
    Return dict {id_kayu,is_bucking,kelompok_jenis,jenis,volume,no_skshhk} atau None.
    """
    clause, params = industri_where("p.pembeli")
    row = query(f"""
        SELECT p.id_kayu, p.is_bucking,
               ROUND(COALESCE(p.volume_jual,0)::numeric,4)::float AS volume,
               p.no_skshhk,
               COALESCE(lb.kelompok_jenis, lbi.kelompok_jenis) AS kelompok_jenis,
               COALESCE(lb.jenis, lbi.jenis)                   AS jenis
        FROM t_penjualan p
        LEFT JOIN t_lhp_batang lb  ON lb.id_kayu = p.id_kayu AND p.is_bucking = FALSE
        LEFT JOIN t_bucking    bk  ON bk.id_potongan = p.id_kayu AND p.is_bucking = TRUE
        LEFT JOIN t_lhp_batang lbi ON lbi.id_kayu = bk.id_batang_induk
        WHERE {clause} AND (
              p.id_kayu = %s
           OR lb.id_barcode = %s
           OR bk.id_barcode_potongan = %s )
        LIMIT 1
    """, params + [id_input, id_input, id_input], one=True)
    return row


@bp_industri.route("/bahan-baku/resolve", methods=["POST"])
@industri_required()
def bahan_baku_resolve():
    """Validasi daftar ID batang → kelompokkan per kelompok jenis. ID invalid
    ditandai (tidak ditemukan / sudah dipakai produksi / duplikat)."""
    d = request.get_json(silent=True) or {}
    ids = d.get("ids") or []
    if isinstance(ids, str):
        ids = [ids]
    groups = {}          # kelompok_jenis → {batang:[], total_volume, count}
    invalid = []
    seen = set()
    for raw in ids:
        i = (str(raw or "")).strip()
        if not i:
            continue
        if i in seen:
            invalid.append({"id": i, "reason": "duplikat di input"})
            continue
        seen.add(i)
        row = _resolve_batang_scope(i)
        if not row:
            invalid.append({"id": i, "reason": "tidak ditemukan di kayu masuk Anda"})
            continue
        used = query("""SELECT 1 FROM t_produksi_bahan
                        WHERE industri_nama=%s AND id_kayu=%s AND is_bucking=%s LIMIT 1""",
                     [INDUSTRI_NAMA, row["id_kayu"], row["is_bucking"]], one=True)
        if used:
            invalid.append({"id": i, "reason": "sudah dipakai produksi"})
            continue
        kel = row.get("kelompok_jenis") or "?"
        g = groups.setdefault(kel, {"kelompok_jenis": kel, "batang": [],
                                    "total_volume": 0.0, "count": 0})
        g["batang"].append({"id_kayu": row["id_kayu"], "is_bucking": row["is_bucking"],
                            "volume": row["volume"], "no_skshhk": row["no_skshhk"],
                            "jenis": row.get("jenis")})
        g["total_volume"] = round(g["total_volume"] + (row["volume"] or 0), 4)
        g["count"] += 1
    return jsonify({"groups": list(groups.values()), "invalid": invalid})


@bp_industri.route("/produksi/ringkasan", methods=["GET"])
@industri_required()
def produksi_ringkasan():
    """Ringkasan produksi per jenis (bahan baku, olahan, berat, rendemen)."""
    rows = query("""
        SELECT pr.jenis_produksi,
               COUNT(DISTINCT pr.id)                                    AS batch,
               ROUND(COALESCE(SUM(b.bahan),0)::numeric,4)::float        AS bahan_baku,
               ROUND(COALESCE(SUM(h.olahan),0)::numeric,4)::float       AS volume_olahan,
               ROUND(COALESCE(SUM(h.berat),0)::numeric,4)::float        AS berat_ton,
               CASE WHEN COALESCE(SUM(b.bahan),0) > 0
                    THEN ROUND(SUM(h.olahan)/SUM(b.bahan)*100,2)
                    ELSE NULL END::float                                AS rendemen
        FROM t_produksi pr
        LEFT JOIN (SELECT produksi_id, SUM(volume_m3) AS bahan
                   FROM t_produksi_bahan GROUP BY produksi_id) b ON b.produksi_id = pr.id
        LEFT JOIN (SELECT produksi_id, SUM(volume_olahan_m3) AS olahan,
                          SUM(berat_ton) AS berat
                   FROM t_produksi_hasil GROUP BY produksi_id) h ON h.produksi_id = pr.id
        WHERE pr.industri_nama = %s
        GROUP BY pr.jenis_produksi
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
    where  = "pr.industri_nama = %s"
    params = [INDUSTRI_NAMA]
    if jenis in JENIS_PRODUKSI:
        where += " AND pr.jenis_produksi = %s"
        params.append(jenis)

    total = query(f"SELECT COUNT(*) AS n FROM t_produksi pr WHERE {where}",
                  params, one=True)["n"]
    rows = query(f"""
        SELECT pr.id, pr.jenis_produksi, pr.tanggal, pr.keterangan,
               pr.created_by, pr.created_at,
               COALESCE(b.bahan,0)::float   AS bahan_baku_m3,
               COALESCE(b.batang,0)         AS batang,
               COALESCE(h.olahan,0)::float  AS volume_olahan_m3,
               COALESCE(h.berat,0)::float   AS berat_ton,
               COALESCE(h.hasil_count,0)    AS hasil_count,
               CASE WHEN COALESCE(b.bahan,0) > 0
                    THEN ROUND(COALESCE(h.olahan,0)/b.bahan*100,2)
                    ELSE NULL END::float     AS rendemen
        FROM t_produksi pr
        LEFT JOIN (SELECT produksi_id, SUM(volume_m3) AS bahan, COUNT(*) AS batang
                   FROM t_produksi_bahan GROUP BY produksi_id) b ON b.produksi_id = pr.id
        LEFT JOIN (SELECT produksi_id, SUM(volume_olahan_m3) AS olahan,
                          SUM(berat_ton) AS berat, COUNT(*) AS hasil_count
                   FROM t_produksi_hasil GROUP BY produksi_id) h ON h.produksi_id = pr.id
        WHERE {where}
        ORDER BY pr.tanggal DESC, pr.id DESC
        LIMIT %s OFFSET %s
    """, params + [per_page, (page-1)*per_page])
    return jsonify({"data": rows, "pagination": {
        "page": page, "per_page": per_page, "total": total,
        "total_pages": math.ceil(total/per_page) if total else 1}})


@bp_industri.route("/produksi/<int:pid>", methods=["GET"])
@industri_required()
def produksi_detail(pid):
    head = query("""SELECT id, jenis_produksi, tanggal, keterangan, created_by, created_at
                    FROM t_produksi WHERE id=%s AND industri_nama=%s""",
                 [pid, INDUSTRI_NAMA], one=True)
    if not head:
        return jsonify({"error": "Data tidak ditemukan"}), 404
    bahan = query("""SELECT id, id_kayu, is_bucking, kelompok_jenis, jenis,
                            volume_m3::float AS volume_m3, no_skshhk
                     FROM t_produksi_bahan WHERE produksi_id=%s ORDER BY id""", [pid])
    hasil = query("""SELECT id, kelompok_jenis, jenis_kayu,
                            tebal_cm::float AS tebal_cm, lebar_cm::float AS lebar_cm,
                            panjang_m::float AS panjang_m, jumlah_keping,
                            volume_olahan_m3::float AS volume_olahan_m3,
                            berat_ton::float AS berat_ton, keterangan
                     FROM t_produksi_hasil WHERE produksi_id=%s ORDER BY id""", [pid])
    return jsonify({"header": head, "bahan": bahan, "hasil": hasil})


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

    bahan_in = d.get("bahan_baku") or []
    hasil_in = d.get("hasil") or []
    if not bahan_in:
        return jsonify({"error": "Bahan baku (ID batang) wajib diisi minimal 1"}), 400
    if not hasil_in:
        return jsonify({"error": "Set ukuran hasil wajib diisi minimal 1"}), 400

    # Resolve & validasi tiap batang (scope + belum dikonsumsi). Ambil nilai
    # otoritatif dari DB - jangan percaya volume/kelompok kiriman client.
    bahan_rows = []
    seen = set()
    for b in bahan_in:
        i = str((b.get("id_kayu") if isinstance(b, dict) else b) or "").strip()
        if not i or i in seen:
            continue
        seen.add(i)
        row = _resolve_batang_scope(i)
        if not row:
            return jsonify({"error": f"Batang '{i}' tidak ada di kayu masuk Anda"}), 400
        bahan_rows.append(row)
    if not bahan_rows:
        return jsonify({"error": "Tidak ada batang bahan baku valid"}), 400

    # Bangun baris hasil.
    hasil_rows = []
    total_olahan = 0.0
    for h in hasil_in:
        kel   = (h.get("kelompok_jenis") or "").strip() or None
        jkayu = (h.get("jenis_kayu") or "").strip() or None
        tebal = _num(h.get("tebal_cm")); lebar = _num(h.get("lebar_cm"))
        pjg   = _num(h.get("panjang_m")); keping = _int(h.get("jumlah_keping"))
        berat = _num(h.get("berat_ton"))
        vol   = _num(h.get("volume_olahan_m3"))
        if jenis == "gergajian" and vol is None and all(
                x is not None for x in (tebal, lebar, pjg, keping)):
            vol = round(tebal / 100 * lebar / 100 * pjg * keping, 4)
        vol = vol or 0.0
        if vol <= 0 and not berat:
            continue
        total_olahan += vol
        hasil_rows.append((kel, jkayu, tebal, lebar, pjg, keping, vol, berat,
                           (h.get("keterangan") or "").strip() or None))
    if not hasil_rows:
        return jsonify({"error": "Set ukuran hasil tidak valid (volume/berat kosong)"}), 400

    user = get_current_user()
    from psycopg2 import errors as pg_errors
    try:
        with transaction() as conn:
            cur = conn.cursor()
            cur.execute("""INSERT INTO t_produksi
                    (industri_nama, jenis_produksi, tanggal, keterangan, created_by)
                    VALUES (%s,%s,%s,%s,%s) RETURNING id""",
                    [INDUSTRI_NAMA, jenis, tanggal,
                     (d.get("keterangan") or "").strip() or None, user.get("username")])
            pid = cur.fetchone()[0]
            for r in bahan_rows:
                cur.execute("""INSERT INTO t_produksi_bahan
                        (produksi_id, industri_nama, id_kayu, is_bucking,
                         kelompok_jenis, jenis, volume_m3, no_skshhk)
                        VALUES (%s,%s,%s,%s,%s,%s,%s,%s)""",
                        [pid, INDUSTRI_NAMA, r["id_kayu"], r["is_bucking"],
                         r.get("kelompok_jenis"), r.get("jenis"),
                         r.get("volume") or 0, r.get("no_skshhk")])
            for (kel, jkayu, tebal, lebar, pjg, keping, vol, berat, ket) in hasil_rows:
                cur.execute("""INSERT INTO t_produksi_hasil
                        (produksi_id, industri_nama, kelompok_jenis, jenis_kayu,
                         tebal_cm, lebar_cm, panjang_m, jumlah_keping,
                         volume_olahan_m3, berat_ton, keterangan)
                        VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)""",
                        [pid, INDUSTRI_NAMA, kel, jkayu, tebal, lebar, pjg, keping,
                         vol, berat, ket])
    except pg_errors.UniqueViolation:
        return jsonify({"error": "Salah satu batang sudah dipakai produksi lain"}), 409

    total_bahan = round(sum((r.get("volume") or 0) for r in bahan_rows), 4)
    rendemen = round(total_olahan / total_bahan * 100, 2) if total_bahan > 0 else None
    return jsonify({"ok": True, "id": pid, "bahan_baku_m3": total_bahan,
                    "volume_olahan_m3": round(total_olahan, 4),
                    "rendemen": rendemen}), 201


@bp_industri.route("/produksi/<int:pid>", methods=["PUT"])
@industri_required()
def produksi_edit(pid):
    """Edit riwayat produksi (hasil/tanggal/keterangan). HANYA superadmin.
    Bahan baku tidak diubah - hanya set ukuran hasil di-replace."""
    from flask_jwt_extended import get_jwt
    if (get_jwt().get("role") or "") != "superadmin":
        return jsonify({"error": "Hanya superadmin yang boleh mengubah riwayat produksi"}), 403

    head = query("SELECT jenis_produksi FROM t_produksi WHERE id=%s AND industri_nama=%s",
                 [pid, INDUSTRI_NAMA], one=True)
    if not head:
        return jsonify({"error": "Data tidak ditemukan"}), 404
    jenis = head["jenis_produksi"]

    d = request.get_json(silent=True) or {}
    hasil_in = d.get("hasil") or []
    if not hasil_in:
        return jsonify({"error": "Set ukuran hasil wajib diisi minimal 1"}), 400

    hasil_rows = []
    total_olahan = 0.0
    for h in hasil_in:
        kel   = (h.get("kelompok_jenis") or "").strip() or None
        jkayu = (h.get("jenis_kayu") or "").strip() or None
        tebal = _num(h.get("tebal_cm")); lebar = _num(h.get("lebar_cm"))
        pjg   = _num(h.get("panjang_m")); keping = _int(h.get("jumlah_keping"))
        berat = _num(h.get("berat_ton"))
        vol   = _num(h.get("volume_olahan_m3"))
        if jenis == "gergajian" and vol is None and all(
                x is not None for x in (tebal, lebar, pjg, keping)):
            vol = round(tebal / 100 * lebar / 100 * pjg * keping, 4)
        vol = round(vol or 0.0, 4)
        if vol <= 0 and not berat:
            continue
        total_olahan += vol
        hasil_rows.append((kel, jkayu, tebal, lebar, pjg, keping, vol, berat,
                           (h.get("keterangan") or "").strip() or None))
    if not hasil_rows:
        return jsonify({"error": "Set ukuran hasil tidak valid (volume/berat kosong)"}), 400

    tanggal = (d.get("tanggal") or "").strip() or None
    # Terima hanya YYYY-MM-DD; format lain (mis. GMT string) diabaikan → tak ubah tanggal.
    if tanggal and not re.match(r"^\d{4}-\d{2}-\d{2}$", tanggal):
        tanggal = None
    with transaction() as conn:
        cur = conn.cursor()
        if tanggal:
            cur.execute("""UPDATE t_produksi SET tanggal=%s, keterangan=%s
                           WHERE id=%s AND industri_nama=%s""",
                        [tanggal, (d.get("keterangan") or "").strip() or None,
                         pid, INDUSTRI_NAMA])
        cur.execute("DELETE FROM t_produksi_hasil WHERE produksi_id=%s", [pid])
        for (kel, jkayu, tebal, lebar, pjg, keping, vol, berat, ket) in hasil_rows:
            cur.execute("""INSERT INTO t_produksi_hasil
                    (produksi_id, industri_nama, kelompok_jenis, jenis_kayu,
                     tebal_cm, lebar_cm, panjang_m, jumlah_keping,
                     volume_olahan_m3, berat_ton, keterangan)
                    VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)""",
                    [pid, INDUSTRI_NAMA, kel, jkayu, tebal, lebar, pjg, keping,
                     vol, berat, ket])
    return jsonify({"ok": True, "id": pid,
                    "volume_olahan_m3": round(total_olahan, 4)})


@bp_industri.route("/produksi/<int:pid>", methods=["DELETE"])
@industri_required()
def produksi_delete(pid):
    # CASCADE membebaskan batang bahan baku (bisa dipakai produksi lain lagi).
    n = execute("DELETE FROM t_produksi WHERE id=%s AND industri_nama=%s",
                [pid, INDUSTRI_NAMA])
    if not n:
        return jsonify({"error": "Data tidak ditemukan"}), 404
    return jsonify({"ok": True})


# ─── Rekap ───────────────────────────────────────────────────────────────────

@bp_industri.route("/rekap", methods=["GET"])
@industri_required()
def rekap():
    today = datetime.date.today()
    try:
        tahun = int(request.args.get("tahun") or today.year)
        bulan = int(request.args.get("bulan") or today.month)
    except (TypeError, ValueError):
        tahun, bulan = today.year, today.month
    first, last, pfirst, plast = _period(tahun, bulan)
    clause, sp = industri_where("p.pembeli")

    # Stok bahan baku per kelompok = kayu masuk (s.d akhir bulan) − dikonsumsi.
    masuk = query(f"""
        SELECT COALESCE(k.kelompok,'?') AS kelompok,
               ROUND(SUM(k.vol)::numeric,4)::float AS vol
        FROM (
            SELECT COALESCE(lb.kelompok_jenis, lbi.kelompok_jenis) AS kelompok,
                   COALESCE(p.volume_jual,0) AS vol
            FROM t_penjualan p
            LEFT JOIN t_lhp_batang lb  ON lb.id_kayu = p.id_kayu AND p.is_bucking = FALSE
            LEFT JOIN t_bucking    bk  ON bk.id_potongan = p.id_kayu AND p.is_bucking = TRUE
            LEFT JOIN t_lhp_batang lbi ON lbi.id_kayu = bk.id_batang_induk
            WHERE {clause} AND p.tanggal_skshhk <= %s
        ) k GROUP BY 1
    """, sp + [last])
    dipakai = query("""
        SELECT COALESCE(pb.kelompok_jenis,'?') AS kelompok,
               ROUND(SUM(pb.volume_m3)::numeric,4)::float AS vol
        FROM t_produksi_bahan pb JOIN t_produksi pr ON pr.id = pb.produksi_id
        WHERE pb.industri_nama=%s AND pr.tanggal <= %s
        GROUP BY 1
    """, [INDUSTRI_NAMA, last])
    m_by = {r["kelompok"]: r["vol"] or 0 for r in masuk}
    d_by = {r["kelompok"]: r["vol"] or 0 for r in dipakai}
    stok_bahan = []
    for kel in sorted(set(m_by) | set(d_by)):
        mk, dk = m_by.get(kel, 0), d_by.get(kel, 0)
        stok_bahan.append({"kelompok": kel, "masuk": round(mk, 4),
                           "dipakai": round(dk, 4), "stok": round(mk - dk, 4)})

    # Stok produk per jenis + kelompok = diproduksi − terjual (s.d akhir bulan).
    prod = query("""
        SELECT pr.jenis_produksi AS jenis, COALESCE(h.kelompok_jenis,'-') AS kelompok,
               ROUND(COALESCE(SUM(h.volume_olahan_m3),0)::numeric,4)::float AS vol,
               ROUND(COALESCE(SUM(h.berat_ton),0)::numeric,4)::float AS berat
        FROM t_produksi_hasil h JOIN t_produksi pr ON pr.id = h.produksi_id
        WHERE h.industri_nama=%s AND pr.tanggal <= %s
        GROUP BY 1,2
    """, [INDUSTRI_NAMA, last])
    jual = query("""
        SELECT jenis_produksi AS jenis, COALESCE(kelompok_jenis,'-') AS kelompok,
               ROUND(COALESCE(SUM(volume_m3),0)::numeric,4)::float AS vol,
               ROUND(COALESCE(SUM(berat_ton),0)::numeric,4)::float AS berat
        FROM t_penjualan_olahan
        WHERE industri_nama=%s AND tanggal <= %s
        GROUP BY 1,2
    """, [INDUSTRI_NAMA, last])
    pk = {(r["jenis"], r["kelompok"]): r for r in prod}
    jk = {(r["jenis"], r["kelompok"]): r for r in jual}
    stok_produk = []
    for key in sorted(set(pk) | set(jk)):
        p = pk.get(key, {}); j = jk.get(key, {})
        pv, jv = p.get("vol", 0) or 0, j.get("vol", 0) or 0
        pb, jb = p.get("berat", 0) or 0, j.get("berat", 0) or 0
        stok_produk.append({"jenis": key[0], "kelompok": key[1],
                            "produksi": round(pv, 4), "terjual": round(jv, 4),
                            "stok": round(pv - jv, 4),
                            "berat_produksi": round(pb, 4), "berat_terjual": round(jb, 4),
                            "berat_stok": round(pb - jb, 4)})

    # Produksi per jenis: bulan lalu / bulan ini / s.d bulan ini.
    prod_per = query("""
        SELECT pr.jenis_produksi AS jenis,
               ROUND(COALESCE(SUM(h.volume_olahan_m3) FILTER (WHERE pr.tanggal BETWEEN %s AND %s),0)::numeric,4)::float AS bulan_ini,
               ROUND(COALESCE(SUM(h.volume_olahan_m3) FILTER (WHERE pr.tanggal BETWEEN %s AND %s),0)::numeric,4)::float AS bulan_lalu,
               ROUND(COALESCE(SUM(h.volume_olahan_m3) FILTER (WHERE pr.tanggal <= %s),0)::numeric,4)::float AS sd_bulan_ini
        FROM t_produksi_hasil h JOIN t_produksi pr ON pr.id = h.produksi_id
        WHERE h.industri_nama=%s GROUP BY 1
    """, [first, last, pfirst, plast, last, INDUSTRI_NAMA])
    jual_per = query("""
        SELECT jenis_produksi AS jenis,
               ROUND(COALESCE(SUM(volume_m3) FILTER (WHERE tanggal BETWEEN %s AND %s),0)::numeric,4)::float AS bulan_ini,
               ROUND(COALESCE(SUM(volume_m3) FILTER (WHERE tanggal BETWEEN %s AND %s),0)::numeric,4)::float AS bulan_lalu,
               ROUND(COALESCE(SUM(volume_m3) FILTER (WHERE tanggal <= %s),0)::numeric,4)::float AS sd_bulan_ini,
               ROUND(COALESCE(SUM(nilai) FILTER (WHERE tanggal <= %s),0)::numeric,2)::float AS nilai_sd
        FROM t_penjualan_olahan
        WHERE industri_nama=%s GROUP BY 1
    """, [first, last, pfirst, plast, last, last, INDUSTRI_NAMA])
    pp = {r["jenis"]: r for r in prod_per}
    jp = {r["jenis"]: r for r in jual_per}
    zero = {"bulan_ini": 0, "bulan_lalu": 0, "sd_bulan_ini": 0}
    produksi_periode = {j: pp.get(j, {"jenis": j, **zero}) for j in JENIS_PRODUKSI}
    penjualan_periode = {j: jp.get(j, {"jenis": j, **zero, "nilai_sd": 0})
                         for j in JENIS_PRODUKSI}

    return jsonify({
        "tahun": tahun, "bulan": bulan,
        "stok_bahan_baku": stok_bahan,
        "stok_produk": stok_produk,
        "produksi_periode": list(produksi_periode.values()),
        "penjualan_periode": list(penjualan_periode.values()),
    })


# ─── Penjualan Produk Olahan ─────────────────────────────────────────────────

@bp_industri.route("/petugas-list", methods=["GET"])
@industri_required()
def petugas_list():
    """Daftar petugas untuk dropdown TTD laporan (akun industri tak boleh /api/master)."""
    rows = query("""SELECT id, nama, jabatan, jenis, no_reg FROM m_petugas
                    ORDER BY jenis, nama""")
    return jsonify(rows)


@bp_industri.route("/lmkb/download", methods=["GET"])
@industri_required()
def lmkb_download():
    """Laporan mutasi Portal Industri: LMKB KB · LMHHOK Industri · LMHHOK TP-KO · Surat."""
    from services import lmkb_industri_service as svc

    today = datetime.date.today()
    try:
        tahun = int(request.args.get("tahun") or today.year)
        bulan = int(request.args.get("bulan") or today.month)
    except (TypeError, ValueError):
        return jsonify({"error": "Tahun/bulan tidak valid"}), 400
    if not (1 <= bulan <= 12):
        return jsonify({"error": "Bulan harus 1-12"}), 400

    jenis   = (request.args.get("jenis") or "kb").strip().lower()
    ganis   = request.args.get("ttd_ganis_id")
    ganis2  = request.args.get("ttd_ganis2_id")
    kasie   = request.args.get("ttd_kasie_id")
    bln     = svc.BULAN_ID[bulan]
    XLSX    = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    DOCX    = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"

    try:
        if jenis == "kb":
            data = svc.buat_lmkb_industri_xlsx(tahun, bulan, ganis, kasie)
            nama, mime = f"LMKB_TPK_Industri_{bln}_{tahun}.xlsx", XLSX
        elif jenis == "hhok":
            data = svc.buat_lmhhok_industri_xlsx(tahun, bulan, ganis, ganis2, kasie)
            nama, mime = f"LMHHOK_TPK_Industri_{bln}_{tahun}.xlsx", XLSX
        elif jenis == "tpko":
            data = svc.buat_lmhhok_tpko_xlsx(tahun, bulan, ganis, ganis2, kasie)
            nama, mime = f"LMHHOK_TPKO_{bln}_{tahun}.xlsx", XLSX
        elif jenis == "surat":
            data = svc.buat_surat_pengantar_docx(tahun, bulan)
            nama, mime = f"Surat_Pengantar_LMKB_{bln}_{tahun}.docx", DOCX
        else:
            return jsonify({"error": "jenis harus kb/hhok/tpko/surat"}), 400
    except FileNotFoundError as e:
        return jsonify({"error": str(e)}), 404

    return send_file(io.BytesIO(data), as_attachment=True,
                     download_name=nama, mimetype=mime)


@bp_industri.route("/pembeli-list", methods=["GET"])
@industri_required()
def pembeli_list():
    rows = query("""SELECT kode_pembeli, nama_pembeli FROM m_pembeli
                    WHERE status='Aktif' ORDER BY nama_pembeli""")
    return jsonify(rows)


@bp_industri.route("/penjualan-olahan/ringkasan", methods=["GET"])
@industri_required()
def penjualan_olahan_ringkasan():
    rows = query("""
        SELECT jenis_produksi AS jenis,
               COUNT(*) AS n,
               ROUND(COALESCE(SUM(volume_m3),0)::numeric,4)::float AS volume,
               ROUND(COALESCE(SUM(berat_ton),0)::numeric,4)::float AS berat,
               ROUND(COALESCE(SUM(nilai),0)::numeric,2)::float AS nilai
        FROM t_penjualan_olahan WHERE industri_nama=%s GROUP BY 1
    """, [INDUSTRI_NAMA])
    by = {r["jenis"]: r for r in rows}
    out = {j: by.get(j, {"jenis": j, "n": 0, "volume": 0, "berat": 0, "nilai": 0})
           for j in JENIS_PRODUKSI}
    return jsonify(out)


@bp_industri.route("/penjualan-olahan", methods=["GET"])
@industri_required()
def penjualan_olahan_list():
    jenis    = request.args.get("jenis", "")
    page     = max(1, int(request.args.get("page", 1)))
    per_page = min(200, max(10, int(request.args.get("per_page", 50))))
    where  = "industri_nama = %s"
    params = [INDUSTRI_NAMA]
    if jenis in JENIS_PRODUKSI:
        where += " AND jenis_produksi = %s"
        params.append(jenis)
    total = query(f"SELECT COUNT(*) AS n FROM t_penjualan_olahan WHERE {where}",
                  params, one=True)["n"]
    rows = query(f"""
        SELECT id, tanggal, jenis_produksi, kelompok_jenis, kode_pembeli, pembeli,
               no_dokumen, volume_m3::float AS volume_m3, berat_ton::float AS berat_ton,
               harga_satuan::float AS harga_satuan, nilai::float AS nilai,
               tujuan_bongkar, alamat_bongkar,
               keterangan, created_by, created_at
        FROM t_penjualan_olahan WHERE {where}
        ORDER BY tanggal DESC, id DESC LIMIT %s OFFSET %s
    """, params + [per_page, (page-1)*per_page])
    return jsonify({"data": rows, "pagination": {
        "page": page, "per_page": per_page, "total": total,
        "total_pages": math.ceil(total/per_page) if total else 1}})


def _stok_produk_detail(jenis):
    """Stok produk olahan (diproduksi − terjual) untuk satu jenis_produksi.
    Return {"per_kelompok": {kel: stok}, "total": float}.
    Penjualan tanpa kelompok (NULL) dikurangkan dari TOTAL saja."""
    prod = query("""
        SELECT COALESCE(h.kelompok_jenis,'-') AS kel,
               COALESCE(SUM(h.volume_olahan_m3),0)::float AS v
        FROM t_produksi_hasil h JOIN t_produksi p ON p.id = h.produksi_id
        WHERE h.industri_nama=%s AND p.jenis_produksi=%s AND p.industri_nama=%s
        GROUP BY 1""", [INDUSTRI_NAMA, jenis, INDUSTRI_NAMA]) or []
    sold = query("""
        SELECT COALESCE(kelompok_jenis,'-') AS kel,
               COALESCE(SUM(volume_m3),0)::float AS v
        FROM t_penjualan_olahan
        WHERE industri_nama=%s AND jenis_produksi=%s
        GROUP BY 1""", [INDUSTRI_NAMA, jenis]) or []
    pmap = {r["kel"]: r["v"] or 0.0 for r in prod}
    smap = {r["kel"]: r["v"] or 0.0 for r in sold}
    per = {k: round(v - smap.get(k, 0.0), 4) for k, v in pmap.items() if k != "-"}
    total = round(sum(pmap.values()) - sum(smap.values()), 4)
    return {"per_kelompok": per, "total": total}


@bp_industri.route("/stok-produk", methods=["GET"])
@industri_required()
def stok_produk():
    """Stok produk olahan siap jual, per jenis + kelompok (untuk form penjualan)."""
    out = {}
    for j in JENIS_PRODUKSI:
        out[j] = _stok_produk_detail(j)
    return jsonify(out)


@bp_industri.route("/penjualan-olahan", methods=["POST"])
@industri_required()
def penjualan_olahan_create():
    d = request.get_json(silent=True) or {}
    jenis = (d.get("jenis_produksi") or "").strip().lower()
    if jenis not in JENIS_PRODUKSI:
        return jsonify({"error": "jenis_produksi harus gergajian/chipper/serpih"}), 400
    tanggal = (d.get("tanggal") or "").strip()
    if not tanggal:
        return jsonify({"error": "Tanggal wajib diisi"}), 400
    kode = (d.get("kode_pembeli") or "").strip() or None
    if not kode:
        return jsonify({"error": "Pembeli wajib dipilih"}), 400
    pb = query("SELECT nama_pembeli FROM m_pembeli WHERE kode_pembeli=%s", [kode], one=True)
    if not pb:
        return jsonify({"error": "Pembeli tidak ditemukan"}), 400

    kel   = (d.get("kelompok_jenis") or "").strip() or None
    vol   = _num(d.get("volume_m3")) or 0.0
    berat = _num(d.get("berat_ton"))
    harga = _num(d.get("harga_satuan"))
    if vol <= 0:
        return jsonify({"error": "Volume jual harus > 0"}), 400

    # Soft-check stok: diproduksi − terjual ≥ volume.
    # Penjualan tanpa kelompok ("- Semua -") dicek terhadap stok TOTAL jenis tsb.
    # Pesan error menyertakan rincian per kelompok agar mudah dipahami operator.
    rincian = _stok_produk_detail(jenis)
    if kel:
        tersedia = rincian["per_kelompok"].get(kel, 0.0)
        if vol > tersedia + 1e-6:
            lain = ", ".join(f"{k}: {v:,.4f} m³" for k, v in rincian["per_kelompok"].items()
                             if k != kel and v > 0) or "tidak ada"
            return jsonify({"error": (
                f"Stok {kel} tidak cukup — tersedia {tersedia:,.4f} m³, diminta {vol:,.4f} m³. "
                f"Stok kelompok lain: {lain}. Total stok {jenis}: {rincian['total']:,.4f} m³."
            )}), 400
    else:
        tersedia = rincian["total"]
        if vol > tersedia + 1e-6:
            return jsonify({"error": (
                f"Stok {jenis} tidak cukup — tersedia {tersedia:,.4f} m³, diminta {vol:,.4f} m³."
            )}), 400

    nilai = round(vol * harga, 2) if harga else None
    user = get_current_user()
    row = execute_returning("""
        INSERT INTO t_penjualan_olahan
            (industri_nama, tanggal, jenis_produksi, kelompok_jenis, kode_pembeli,
             pembeli, no_dokumen, no_dkds, volume_m3, berat_ton, harga_satuan, nilai,
             tujuan_bongkar, alamat_bongkar, alat_angkut, jenis_kendaraan,
             keterangan, created_by)
        VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s) RETURNING id
    """, [INDUSTRI_NAMA, tanggal, jenis, kel, kode, pb["nama_pembeli"],
          (d.get("no_dokumen") or "").strip() or None,
          (d.get("no_dkds") or "").strip() or None, vol, berat, harga, nilai,
          (d.get("tujuan_bongkar") or "").strip() or None,
          (d.get("alamat_bongkar") or "").strip() or None,
          (d.get("alat_angkut") or "").strip() or None,
          (d.get("jenis_kendaraan") or "").strip() or None,
          (d.get("keterangan") or "").strip() or None, user.get("username")])
    return jsonify({"ok": True, "id": row["id"], "nilai": nilai}), 201


# --- DKDS Kayu Olahan (dokumen tersendiri; mengurangi stok produksi) ---------

@bp_industri.route("/dkds", methods=["GET"])
@industri_required()
def dkds_list():
    from services.dkds_service import list_dkds
    return jsonify(list_dkds(request.args.get("tahun"), request.args.get("bulan")))


@bp_industri.route("/dkds/stok", methods=["GET"])
@industri_required()
def dkds_stok():
    """Stok produk olahan siap kirim (produksi - DKDS keluar)."""
    from services.dkds_service import stok_olahan
    return jsonify(stok_olahan())


@bp_industri.route("/dkds/<int:did>", methods=["GET"])
@industri_required()
def dkds_detail(did):
    from services.dkds_service import detail_dkds
    d = detail_dkds(did)
    if not d:
        return jsonify({"error": "DKDS tidak ditemukan"}), 404
    return jsonify(d)


def _dkds_items(payload, jenis_default=None):
    """Normalisasi item DKDS; volume gergajian dihitung otomatis bila kosong."""
    from services.dkds_service import hitung_volume_gergajian
    out, total = [], 0.0
    for it in (payload or []):
        jenis = (it.get("jenis_produksi") or jenis_default or "").strip().lower()
        if jenis not in JENIS_PRODUKSI:
            continue
        tebal, lebar = _num(it.get("tebal_cm")), _num(it.get("lebar_cm"))
        pjg, keping = _num(it.get("panjang_m")), _int(it.get("jumlah_keping"))
        vol = _num(it.get("volume_m3"))
        if jenis == "gergajian" and not vol:
            vol = hitung_volume_gergajian(tebal, lebar, pjg, keping)
        vol = round(vol or 0.0, 4)
        berat = _num(it.get("berat_ton"))
        if vol <= 0 and not berat:
            continue
        total += vol
        out.append((jenis, (it.get("kelompok_jenis") or "").strip() or None,
                    (it.get("jenis_kayu") or "").strip() or None,
                    tebal, lebar, pjg, keping, vol, berat,
                    (it.get("keterangan") or "").strip() or None))
    return out, round(total, 4)


def _cek_stok_dkds(items, exclude_dkds_id=None):
    """Pastikan volume DKDS tidak melebihi stok olahan (produksi - DKDS lain)."""
    from services.dkds_service import stok_olahan, JENIS_LABEL
    butuh = {}
    for (jenis, kel, *_rest) in items:
        vol = _rest[5]
        butuh[(jenis, kel or "-")] = round(butuh.get((jenis, kel or "-"), 0.0) + vol, 4)
    stok = stok_olahan()
    # Volume DKDS yang sedang diedit dikembalikan dulu ke stok.
    if exclude_dkds_id:
        rows = query("""SELECT jenis_produksi AS jenis, COALESCE(kelompok_jenis,'-') AS kel,
                               COALESCE(SUM(volume_m3),0)::float AS v
                        FROM t_dkds_item WHERE dkds_id=%s AND industri_nama=%s
                        GROUP BY 1,2""", [exclude_dkds_id, INDUSTRI_NAMA]) or []
        for r in rows:
            j, k = r["jenis"], r["kel"]
            stok.setdefault(j, {"per_kelompok": {}, "total": 0.0})
            if k != "-":
                stok[j]["per_kelompok"][k] = round(
                    stok[j]["per_kelompok"].get(k, 0.0) + (r["v"] or 0), 4)
            stok[j]["total"] = round(stok[j]["total"] + (r["v"] or 0), 4)
    for (jenis, kel), vol in butuh.items():
        sj = stok.get(jenis, {"per_kelompok": {}, "total": 0.0})
        tersedia = sj["per_kelompok"].get(kel, 0.0) if kel != "-" else sj["total"]
        if vol > tersedia + 1e-6:
            nama = JENIS_LABEL.get(jenis, jenis)
            ket = f" kelompok {kel}" if kel != "-" else ""
            return (f"Stok {nama}{ket} tidak cukup - tersedia {tersedia:,.4f} m3, "
                    f"diminta {vol:,.4f} m3.")
    return None


@bp_industri.route("/dkds", methods=["POST"])
@industri_required()
def dkds_create():
    d = request.get_json(silent=True) or {}
    no = (d.get("no_dkds") or "").strip()
    tanggal = (d.get("tanggal") or "").strip()
    if not no:
        return jsonify({"error": "No. DKDS wajib diisi"}), 400
    if not tanggal:
        return jsonify({"error": "Tanggal wajib diisi"}), 400
    if query("SELECT 1 FROM t_dkds WHERE industri_nama=%s AND no_dkds=%s",
             [INDUSTRI_NAMA, no], one=True):
        return jsonify({"error": f"No. DKDS {no} sudah ada"}), 409

    items, total = _dkds_items(d.get("items"))
    if not items:
        return jsonify({"error": "Minimal 1 rincian produk (volume/berat) wajib diisi"}), 400
    err = _cek_stok_dkds(items)
    if err:
        return jsonify({"error": err}), 400

    user = get_current_user()
    with transaction() as conn:
        cur = conn.cursor()
        cur.execute("""
            INSERT INTO t_dkds (industri_nama, no_dkds, tanggal, penerima, tujuan,
                                alamat_tujuan, alat_angkut, jenis_kendaraan,
                                no_skshhk, keterangan, created_by)
            VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s) RETURNING id
        """, [INDUSTRI_NAMA, no, tanggal,
              (d.get("penerima") or "").strip() or None,
              (d.get("tujuan") or "").strip() or None,
              (d.get("alamat_tujuan") or "").strip() or None,
              (d.get("alat_angkut") or "").strip() or None,
              (d.get("jenis_kendaraan") or "").strip() or None,
              (d.get("no_skshhk") or "").strip() or None,
              (d.get("keterangan") or "").strip() or None, user.get("username")])
        did = cur.fetchone()[0]
        for it in items:
            cur.execute("""
                INSERT INTO t_dkds_item (dkds_id, industri_nama, jenis_produksi,
                    kelompok_jenis, jenis_kayu, tebal_cm, lebar_cm, panjang_m,
                    jumlah_keping, volume_m3, berat_ton, keterangan)
                VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
            """, [did, INDUSTRI_NAMA] + list(it))
    return jsonify({"ok": True, "id": did, "volume_m3": total}), 201


@bp_industri.route("/dkds/<int:did>", methods=["PUT"])
@industri_required()
def dkds_update(did):
    d = request.get_json(silent=True) or {}
    head = query("SELECT id FROM t_dkds WHERE id=%s AND industri_nama=%s",
                 [did, INDUSTRI_NAMA], one=True)
    if not head:
        return jsonify({"error": "DKDS tidak ditemukan"}), 404

    items, total = _dkds_items(d.get("items"))
    if items:
        err = _cek_stok_dkds(items, exclude_dkds_id=did)
        if err:
            return jsonify({"error": err}), 400

    sets, vals = [], []
    for f in ("no_dkds", "tanggal", "penerima", "tujuan", "alamat_tujuan",
              "alat_angkut", "jenis_kendaraan", "no_skshhk", "keterangan"):
        if f in d:
            v = (d.get(f) or "").strip() or None
            if f == "tanggal" and not v:
                continue
            sets.append(f"{f}=%s"); vals.append(v)
    with transaction() as conn:
        cur = conn.cursor()
        if sets:
            cur.execute(f"UPDATE t_dkds SET {', '.join(sets)} WHERE id=%s AND industri_nama=%s",
                        vals + [did, INDUSTRI_NAMA])
        if items:
            cur.execute("DELETE FROM t_dkds_item WHERE dkds_id=%s", [did])
            for it in items:
                cur.execute("""
                    INSERT INTO t_dkds_item (dkds_id, industri_nama, jenis_produksi,
                        kelompok_jenis, jenis_kayu, tebal_cm, lebar_cm, panjang_m,
                        jumlah_keping, volume_m3, berat_ton, keterangan)
                    VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
                """, [did, INDUSTRI_NAMA] + list(it))
    return jsonify({"ok": True, "id": did, "volume_m3": total})


@bp_industri.route("/dkds/<int:did>", methods=["DELETE"])
@industri_required()
def dkds_delete(did):
    n = execute("DELETE FROM t_dkds WHERE id=%s AND industri_nama=%s", [did, INDUSTRI_NAMA])
    if not n:
        return jsonify({"error": "DKDS tidak ditemukan"}), 404
    return jsonify({"ok": True})


@bp_industri.route("/dkds/<int:did>/download", methods=["GET"])
@industri_required()
def dkds_download(did):
    from services.dkds_service import detail_dkds, build_dkds_xlsx
    d = detail_dkds(did)
    if not d:
        return jsonify({"error": "DKDS tidak ditemukan"}), 404
    buf = build_dkds_xlsx(d)
    safe = "".join(ch if ch.isalnum() else "_" for ch in (d["header"].get("no_dkds") or ""))[:40]
    return send_file(io.BytesIO(buf), as_attachment=True,
                     download_name=f"PUHH_DKDS_{safe or did}.xlsx",
                     mimetype="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")


@bp_industri.route("/mutasi-olahan", methods=["GET"])
@industri_required()
def mutasi_olahan():
    from services.dkds_service import hitung_mutasi_olahan
    today = datetime.date.today()
    try:
        tahun = int(request.args.get("tahun") or today.year)
        bulan = int(request.args.get("bulan") or today.month)
    except (TypeError, ValueError):
        tahun, bulan = today.year, today.month
    return jsonify(hitung_mutasi_olahan(tahun, max(1, min(12, bulan))))


@bp_industri.route("/mutasi-olahan/download", methods=["GET"])
@industri_required()
def mutasi_olahan_download():
    from services.dkds_service import hitung_mutasi_olahan, build_mutasi_xlsx
    today = datetime.date.today()
    try:
        tahun = int(request.args.get("tahun") or today.year)
        bulan = int(request.args.get("bulan") or today.month)
    except (TypeError, ValueError):
        tahun, bulan = today.year, today.month
    data = hitung_mutasi_olahan(tahun, max(1, min(12, bulan)))
    buf = build_mutasi_xlsx(data)
    return send_file(io.BytesIO(buf), as_attachment=True,
                     download_name=f"PUHH_LMKO_{tahun}_{bulan:02d}.xlsx",
                     mimetype="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")


@bp_industri.route("/penjualan-olahan/<int:sid>", methods=["DELETE"])
@industri_required()
def penjualan_olahan_delete(sid):
    n = execute("DELETE FROM t_penjualan_olahan WHERE id=%s AND industri_nama=%s",
                [sid, INDUSTRI_NAMA])
    if not n:
        return jsonify({"error": "Data tidak ditemukan"}), 404
    return jsonify({"ok": True})
