"""
routes/bucking.py - Bucking / Crosscut kayu bulat
Memecah 1 batang LHP menjadi 2+ potongan
"""
import math, io, datetime
from flask import Blueprint, jsonify, request
from utils.galat import ramah
from flask_jwt_extended import jwt_required, get_jwt_identity, get_jwt
from database import query, execute, transaction
from utils.auth_helper import role_required, edit_required
from utils.audit_helper import audit_log
from utils.urutan import sql_urut_blok

bp_bucking = Blueprint("bucking", __name__, url_prefix="/api/bucking")

def _uid():
    try: return int(get_jwt_identity())
    except: return None

def hitung_volume(d_rata_cm, panjang, d_pangkal_cm=None, d_ujung_cm=None):
    """Volume kayu = D_rata² × π / 40000 × Panjang, dibulatkan 2 desimal.
    Jika D_rata tidak ada tapi pangkal+ujung ada, hitung rata-rata dulu."""
    try:
        d = float(d_rata_cm) if d_rata_cm and float(d_rata_cm) > 0 else None
        if not d and d_pangkal_cm and d_ujung_cm:
            d = math.floor((float(d_pangkal_cm) + float(d_ujung_cm)) / 2)
        if not d or d <= 0:
            return 0
        return round(d * d * 0.7854 / 10000 * float(panjang), 2)
    except (TypeError, ValueError):
        return 0


# ═══════════════════════════════════════════════════════
# LIST BUCKING
# ═══════════════════════════════════════════════════════
@bp_bucking.route("", methods=["GET"])
@jwt_required()
def list_bucking():
    page       = max(1, int(request.args.get("page", 1)))
    per_page   = min(200, max(10, int(request.args.get("per_page", 50))))
    search     = request.args.get("q", "").strip()
    blok       = request.args.get("blok", "")
    status     = request.args.get("status", "")
    induk      = request.args.get("induk", "")
    tgl_dari   = request.args.get("tgl_dari", "")
    tgl_sampai = request.args.get("tgl_sampai", "")

    where, params = ["1=1"], []
    if search:
        where.append("(b.id_potongan ILIKE %s OR b.id_batang_induk ILIKE %s OR b.id_barcode_potongan ILIKE %s)")
        like = f"%{search}%"; params += [like, like, like]
    if blok:
        where.append("l.kode_blok=%s"); params.append(blok)
    if status:
        where.append("b.status=%s"); params.append(status)
    if induk:
        where.append("b.id_batang_induk=%s"); params.append(induk)
    if tgl_dari:
        where.append("b.tanggal_bucking>=%s"); params.append(tgl_dari)
    if tgl_sampai:
        where.append("b.tanggal_bucking<=%s"); params.append(tgl_sampai)

    w = " AND ".join(where)
    total = query(f"""
        SELECT COUNT(*) AS n FROM t_bucking b
        LEFT JOIN t_lhp_batang l ON l.id_kayu=b.id_batang_induk
        WHERE {w}
    """, params, one=True)["n"]

    rows = query(f"""
        SELECT b.id, b.id_batang_induk, b.id_potongan, b.id_barcode_potongan,
               b.no_urut_potongan, b.tanggal_bucking, b.panjang_m, b.diameter_pangkal_cm,
               b.diameter_ujung_cm, b.diameter_rata_cm, b.volume_m3,
               b.keterangan, b.status, b.created_at,
               l.jenis, l.kelompok_jenis, l.kode_blok, l.petak,
               l.id_barcode AS barcode_induk
        FROM t_bucking b
        LEFT JOIN t_lhp_batang l ON l.id_kayu=b.id_batang_induk
        WHERE {w}
        ORDER BY b.id_batang_induk, b.no_urut_potongan
        LIMIT %s OFFSET %s
    """, params + [per_page, (page-1)*per_page])

    return jsonify({
        "data": rows,
        "pagination": {
            "page": page, "per_page": per_page,
            "total": total,
            "total_pages": math.ceil(total/per_page) if total else 1,
        }
    })


# ═══════════════════════════════════════════════════════
# DETAIL BATANG INDUK (untuk modal input)
# ═══════════════════════════════════════════════════════
@bp_bucking.route("/batang/<id_kayu>", methods=["GET"])
@jwt_required()
def detail_batang(id_kayu):
    batang = query("""
        SELECT id_kayu, id_barcode, jenis, kelompok_jenis, kode_blok, petak,
               no_pohon, panjang_m, diameter_pangkal_cm, diameter_ujung_cm,
               diameter_rata_cm, volume_m3, status_baris, no_lhp, tanggal_lhp
        FROM t_lhp_batang WHERE id_kayu=%s
    """, (id_kayu,), one=True)

    if not batang:
        return jsonify({"error": "Batang tidak ditemukan"}), 404
    if batang["status_baris"] not in ("AKTIF", "DIBUCKING"):
        return jsonify({"error": f"Batang status {batang['status_baris']}, tidak bisa dibucking"}), 400

    # Potongan yang sudah ada
    potongan = query("""
        SELECT id_potongan, no_urut_potongan, panjang_m,
               diameter_pangkal_cm, diameter_ujung_cm, diameter_rata_cm,
               volume_m3, status, keterangan
        FROM t_bucking WHERE id_batang_induk=%s
        ORDER BY no_urut_potongan
    """, (id_kayu,))

    total_vol_potongan = sum(float(p["volume_m3"] or 0) for p in potongan)

    return jsonify({
        "batang": batang,
        "potongan": potongan,
        "total_vol_potongan": round(total_vol_potongan, 2),
        "sisa_volume": round(float(batang["volume_m3"]) - total_vol_potongan, 2),
    })


# ═══════════════════════════════════════════════════════
# SIMPAN BUCKING (input manual)
# ═══════════════════════════════════════════════════════
@bp_bucking.route("", methods=["POST"])
@jwt_required()
@role_required("operator")
def simpan_bucking():
    uid  = int(get_jwt_identity())
    body = request.get_json() or {}
    id_kayu   = body.get("id_batang_induk", "").strip().upper()
    potongan  = body.get("potongan", [])

    if not id_kayu:
        return jsonify({"error": "ID Batang induk wajib diisi"}), 400
    if not potongan:
        return jsonify({"error": "Minimal 1 potongan"}), 400

    batang = query("SELECT * FROM t_lhp_batang WHERE id_kayu=%s", (id_kayu,), one=True)
    if not batang:
        return jsonify({"error": "Batang tidak ditemukan"}), 404
    if batang["status_baris"] not in ("AKTIF", "DIBUCKING"):
        return jsonify({"error": f"Batang status {batang['status_baris']}"}), 400

    # Ambil urut + total volume potongan existing
    last = query("SELECT COALESCE(MAX(no_urut_potongan),0) AS n, COALESCE(SUM(volume_m3),0) AS vol_ada FROM t_bucking WHERE id_batang_induk=%s", (id_kayu,), one=True)
    start_urut  = last["n"] + 1
    vol_existing = float(last["vol_ada"] or 0)
    vol_induk    = float(batang["volume_m3"])

    inserted, errors = [], []
    barcode_induk = batang.get("id_barcode") or id_kayu
    vol_akumulasi = vol_existing  # track volume yang sudah + yang baru akan dimasukkan

    for i, p in enumerate(potongan):
        urut = start_urut + i
        urut_str = str(urut).zfill(2)
        id_potongan    = f"{id_kayu}.{urut_str}"
        id_barcode_pot = f"{barcode_induk}.{urut_str}"

        try:
            d_pangkal = float(p.get("diameter_pangkal_cm") or 0)
            d_ujung   = float(p.get("diameter_ujung_cm") or 0)
            d_rata    = float(p.get("diameter_rata_cm") or 0) or (math.floor((d_pangkal + d_ujung) / 2) if d_pangkal and d_ujung else 0)
            panjang   = float(p.get("panjang_m") or 0)
            volume    = float(p.get("volume_m3") or 0) or hitung_volume(d_rata, panjang)

            if d_rata <= 0 or panjang <= 0:
                errors.append({"urut": urut, "error": "Diameter dan panjang wajib diisi"}); continue

            # Validasi: cek apakah id_potongan sudah ada
            if query("SELECT 1 FROM t_bucking WHERE id_potongan=%s", (id_potongan,), one=True):
                errors.append({"urut": urut, "error": f"{id_potongan} sudah ada"}); continue

            # Validasi: total volume tidak boleh melebihi volume induk (toleransi 0.01)
            # Superadmin bisa bypass validasi ini
            is_superadmin = get_jwt().get("role") == "superadmin"
            if not is_superadmin and vol_akumulasi + volume > vol_induk + 0.01:
                errors.append({"urut": urut, "error": f"Total volume potongan ({round(vol_akumulasi+volume,2)}) melebihi volume induk ({vol_induk}). Hanya superadmin yang bisa bypass"}); continue

            vol_akumulasi += volume

            execute("""
                INSERT INTO t_bucking(
                    id_batang_induk, id_potongan, id_barcode_potongan,
                    no_urut_potongan, tanggal_bucking, panjang_m, diameter_pangkal_cm,
                    diameter_ujung_cm, diameter_rata_cm, volume_m3,
                    keterangan, status, created_by
                ) VALUES(%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,'AKTIF',%s)
            """, (id_kayu, id_potongan, id_barcode_pot, urut,
                  p.get("tanggal_bucking") or None,
                  panjang, d_pangkal, d_ujung, d_rata, volume,
                  p.get("keterangan"), uid))
            inserted.append(id_potongan)
            audit_log("t_bucking", id_potongan, "INSERT", None,
                      {"id_batang_induk": id_kayu, "id_potongan": id_potongan, "volume_m3": volume}, _uid())
        except Exception as e:
            errors.append({"urut": urut, "error": ramah(e)})

    # Update status batang induk → DIBUCKING
    if inserted:
        execute("UPDATE t_lhp_batang SET status_baris='DIBUCKING', updated_at=now() WHERE id_kayu=%s", (id_kayu,))

    return jsonify({
        "ok": len(inserted) > 0,
        "inserted": len(inserted),
        "inserted_ids": inserted,
        "errors": len(errors),
        "error_detail": errors,
    }), 201 if inserted else 400


# ═══════════════════════════════════════════════════════
# TEMPLATE DOWNLOAD
# ═══════════════════════════════════════════════════════
@bp_bucking.route("/template", methods=["GET"])
@jwt_required()
def template_bucking():
    import openpyxl
    from flask import send_file
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "Template Bucking"
    ws.append(["No. Batang Induk", "Tanggal Bucking", "Panjang (m)", "D. Pangkal (cm)", "D. Ujung (cm)", "D. Rata (cm)", "Volume (m³)", "Keterangan"])
    ws.append(["K1", "2024-09-29", 4.0, 58.0, 52.0, 55.0, 0.95, "Volume kosong = hitung otomatis"])
    ws.append(["K1", "2024-09-29", 3.5, 52.0, 46.0, 49.0, "", "D.Rata kosong = auto dari Pangkal+Ujung"])
    for col, w in zip("ABCDEFGH", [20, 15, 12, 15, 15, 15, 15, 30]):
        ws.column_dimensions[col].width = w
    buf = io.BytesIO()
    wb.save(buf); buf.seek(0)
    return send_file(buf, mimetype="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                     as_attachment=True, download_name="PUHH_Template_Bucking.xlsx")


# ═══════════════════════════════════════════════════════
# EXPORT EXCEL BUCKING
# ═══════════════════════════════════════════════════════
@bp_bucking.route("/export", methods=["GET"])
@jwt_required()
def export_bucking():
    import openpyxl
    from openpyxl.styles import Font, PatternFill, Alignment, Border, Side
    from flask import send_file

    search     = request.args.get("q", "").strip()
    blok       = request.args.get("blok", "")
    status     = request.args.get("status", "")
    induk      = request.args.get("induk", "")
    tgl_dari   = request.args.get("tgl_dari", "")
    tgl_sampai = request.args.get("tgl_sampai", "")

    where, params = ["1=1"], []
    if search:
        where.append("(b.id_potongan ILIKE %s OR b.id_batang_induk ILIKE %s OR b.id_barcode_potongan ILIKE %s)")
        like = f"%{search}%"; params += [like, like, like]
    if blok:
        where.append("l.kode_blok=%s"); params.append(blok)
    if status:
        where.append("b.status=%s"); params.append(status)
    if induk:
        where.append("b.id_batang_induk=%s"); params.append(induk)
    if tgl_dari:
        where.append("b.tanggal_bucking>=%s"); params.append(tgl_dari)
    if tgl_sampai:
        where.append("b.tanggal_bucking<=%s"); params.append(tgl_sampai)

    w = " AND ".join(where)
    rows = query(f"""
        SELECT b.id_potongan, b.id_batang_induk, b.id_barcode_potongan,
               b.no_urut_potongan, b.tanggal_bucking, b.panjang_m,
               b.diameter_pangkal_cm, b.diameter_ujung_cm, b.diameter_rata_cm,
               b.volume_m3, b.keterangan, b.status, b.created_at,
               l.jenis, l.kelompok_jenis, l.kode_blok, l.petak, l.no_lhp
        FROM t_bucking b
        LEFT JOIN t_lhp_batang l ON l.id_kayu=b.id_batang_induk
        WHERE {w}
        ORDER BY b.id_batang_induk, b.no_urut_potongan
    """, params)

    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "Data Bucking"

    H_FILL  = PatternFill("solid", fgColor="1E3A5F")
    H_FONT  = Font(name="DIN Light", color="FFFFFF", bold=True, size=10)
    C_ALIGN = Alignment(horizontal="center", vertical="center", wrap_text=True)
    thin    = Border(
        left=Side(style="thin"), right=Side(style="thin"),
        top=Side(style="thin"), bottom=Side(style="thin")
    )

    # Info baris filter
    filter_parts = []
    if tgl_dari:   filter_parts.append(f"Dari: {tgl_dari}")
    if tgl_sampai: filter_parts.append(f"Sampai: {tgl_sampai}")
    if status:     filter_parts.append(f"Status: {status}")
    if search:     filter_parts.append(f"Cari: {search}")
    info_str = "  |  ".join(filter_parts) if filter_parts else "Semua data"

    ws.cell(row=1, column=1, value="DATA BUCKING - SIPUHH")
    ws.cell(row=1, column=1).font = Font(name="DIN Light", bold=True, size=12, color="1E3A5F")
    ws.cell(row=2, column=1, value=f"Dicetak: {datetime.date.today().strftime('%d-%m-%Y')}  |  Filter: {info_str}")
    ws.cell(row=2, column=1).font = Font(name="DIN Light", size=9, italic=True, color="666666")
    ws.cell(row=3, column=1, value=f"Total: {len(rows)} potongan")
    ws.cell(row=3, column=1).font = Font(name="DIN Light", size=9, color="444444")
    ws.merge_cells("A1:S1")
    ws.merge_cells("A2:S2")
    ws.merge_cells("A3:S3")
    ws.row_dimensions[1].height = 20
    ws.row_dimensions[2].height = 14
    ws.row_dimensions[3].height = 14

    headers = [
        "No", "ID Potongan", "Batang Induk", "No. LHP", "ID Barcode",
        "Jenis", "Kel. Jenis", "Blok / RKT", "Petak",
        "Tgl Bucking", "Urut",
        "Panjang (m)", "D.Pangkal (cm)", "D.Ujung (cm)", "D.Rata (cm)",
        "Volume (m³)", "Status", "Keterangan", "Dibuat",
    ]
    for col, h in enumerate(headers, 1):
        cell = ws.cell(row=5, column=col, value=h)
        cell.fill = H_FILL; cell.font = H_FONT
        cell.alignment = C_ALIGN; cell.border = thin
    ws.row_dimensions[5].height = 28

    STATUS_FILL = {
        "AKTIF":   PatternFill("solid", fgColor="DCFCE7"),
        "TERJUAL": PatternFill("solid", fgColor="DBEAFE"),
        "VOID":    PatternFill("solid", fgColor="FEE2E2"),
    }

    for i, r in enumerate(rows, 1):
        blok_val = r.get("kode_blok") or ""  # blok ditulis utuh sesuai Master Blok RKT
        vals = [
            i,
            r.get("id_potongan"),
            r.get("id_batang_induk"),
            r.get("no_lhp") or "",
            r.get("id_barcode_potongan") or "",
            r.get("jenis") or "",
            r.get("kelompok_jenis") or "",
            blok_val,
            r.get("petak") or "",
            str(r.get("tanggal_bucking") or ""),
            r.get("no_urut_potongan"),
            r.get("panjang_m"),
            r.get("diameter_pangkal_cm"),
            r.get("diameter_ujung_cm"),
            r.get("diameter_rata_cm"),
            r.get("volume_m3"),
            r.get("status") or "",
            r.get("keterangan") or "",
            str(r.get("created_at") or "")[:19],
        ]
        row_num = i + 5
        for col, v in enumerate(vals, 1):
            cell = ws.cell(row=row_num, column=col, value=v)
            cell.border = thin
            if col in (12, 13, 14, 15, 16):
                cell.alignment = Alignment(horizontal="right")
            elif col in (1, 9, 10, 11):
                cell.alignment = Alignment(horizontal="center")
        # Highlight status
        st = r.get("status")
        if st in STATUS_FILL:
            ws.cell(row=row_num, column=17).fill = STATUS_FILL[st]
            ws.cell(row=row_num, column=17).alignment = Alignment(horizontal="center")
        # Bold volume
        ws.cell(row=row_num, column=16).font = Font(name="DIN Light", bold=True, size=11)
        ws.cell(row=row_num, column=2).font = Font(name="DIN Light", bold=True, size=11, color="0A7566")

    # Totals row
    tot_row = len(rows) + 6
    ws.cell(row=tot_row, column=1, value="TOTAL").font = Font(name="DIN Light", bold=True, size=11)
    # total volume berupa rumus supaya ikut berubah bila angka disunting
    ws.cell(row=tot_row, column=16,
            value=(f"=SUM(P6:P{tot_row - 1})" if rows else 0)).font = Font(name="DIN Light", bold=True, size=11)
    for col in range(1, 20):
        ws.cell(row=tot_row, column=col).fill = PatternFill("solid", fgColor="E0F2F1")
        ws.cell(row=tot_row, column=col).border = thin

    # Column widths
    col_widths = [5, 18, 14, 15, 22, 18, 12, 24, 8, 13, 6, 11, 13, 11, 11, 12, 10, 25, 20]
    for col_idx, cw in enumerate(col_widths, 1):
        ws.column_dimensions[ws.cell(row=5, column=col_idx).column_letter].width = cw

    ws.freeze_panes = "A6"

    buf = io.BytesIO()
    wb.save(buf); buf.seek(0)
    fname = f"PUHH_Data_Bucking_{datetime.date.today().strftime('%Y%m%d')}.xlsx"
    return send_file(buf,
                     mimetype="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                     as_attachment=True,
                     download_name=fname)


# ═══════════════════════════════════════════════════════
# UPLOAD EXCEL BUCKING
# ═══════════════════════════════════════════════════════
@bp_bucking.route("/upload", methods=["POST"])
@jwt_required()
@role_required("operator")
def upload_bucking():
    import openpyxl
    uid = int(get_jwt_identity())
    f = request.files.get("file")
    if not f: return jsonify({"error": "File tidak ditemukan"}), 400
    try:
        wb = openpyxl.load_workbook(f)
        ws = wb.active
    except Exception as e:
        return jsonify({"error": ramah(e, "File tidak valid")}), 400

    # Baca semua baris
    excel_rows = []
    for i, row in enumerate(ws.iter_rows(min_row=2, values_only=True), 2):
        if not any(row): continue
        id_induk = str(row[0]).strip().upper() if row[0] else None
        if not id_induk or id_induk.lower() in ('none','nan','no. batang induk'):
            continue
        # Handle tanggal dari Excel
        tgl_raw = row[1]
        if isinstance(tgl_raw, datetime.datetime):
            tgl_bucking = tgl_raw.strftime('%Y-%m-%d')
        elif tgl_raw:
            tgl_bucking = str(tgl_raw).strip()[:10]
        else:
            tgl_bucking = None
        excel_rows.append({
            "id_induk":     id_induk,
            "tgl_bucking":  tgl_bucking,
            "panjang":      float(row[2]) if row[2] else None,
            "d_pangkal":    float(row[3]) if row[3] else None,
            "d_ujung":      float(row[4]) if row[4] else None,
            "d_rata":       float(row[5]) if row[5] else None,
            "volume":       float(row[6]) if row[6] else None,
            "keterangan":   str(row[7]).strip() if len(row)>7 and row[7] else None,
            "baris":        i,
        })

    if not excel_rows:
        return jsonify({"error": "Tidak ada data valid"}), 400

    # Load semua batang induk sekaligus
    all_ids = list(set(r["id_induk"] for r in excel_rows))
    batang_map = {b["id_kayu"]: b for b in query(
        "SELECT * FROM t_lhp_batang WHERE id_kayu=ANY(%s)", (all_ids,)
    )}

    # Load urut terakhir + total volume existing per batang
    urut_map = {}
    vol_existing_map = {}
    for row in query("SELECT id_batang_induk, MAX(no_urut_potongan) AS n, COALESCE(SUM(volume_m3),0) AS vol FROM t_bucking WHERE id_batang_induk=ANY(%s) GROUP BY id_batang_induk", (all_ids,)):
        urut_map[row["id_batang_induk"]] = row["n"]
        vol_existing_map[row["id_batang_induk"]] = float(row["vol"])

    # Load semua id_potongan yang sudah ada (untuk cek duplikat)
    existing_potongan = set()
    for row in query("SELECT id_potongan FROM t_bucking WHERE id_batang_induk=ANY(%s)", (all_ids,)):
        existing_potongan.add(row["id_potongan"])

    inserted, errors = [], []
    counter = {}       # track urut per batang dalam batch ini
    vol_counter = {}   # track akumulasi volume per batang dalam batch ini

    for r in excel_rows:
        kid = r["id_induk"]
        batang = batang_map.get(kid)
        if not batang:
            errors.append({"baris": r["baris"], "id_induk": kid, "error": "Batang tidak ditemukan di LHP"}); continue
        if batang["status_baris"] != "AKTIF":
            errors.append({"baris": r["baris"], "id_induk": kid,
                           "error": f"Batang status '{batang['status_baris']}' - hanya batang AKTIF yang bisa di-upload bucking"}); continue
        if not r["panjang"] or (not r["d_rata"] and not (r["d_pangkal"] and r["d_ujung"])):
            errors.append({"baris": r["baris"], "id_induk": kid, "error": "Panjang dan Diameter wajib diisi"}); continue

        # Hitung urut
        base_urut = urut_map.get(kid, 0)
        counter[kid] = counter.get(kid, 0) + 1
        urut = base_urut + counter[kid]
        urut_str = str(urut).zfill(2)
        id_potongan    = f"{kid}.{urut_str}"
        barcode_induk  = batang.get("id_barcode") or kid
        id_barcode_pot = f"{barcode_induk}.{urut_str}"

        d_pangkal = r["d_pangkal"] or 0
        d_ujung   = r["d_ujung"] or 0
        d_rata    = r["d_rata"] or (math.floor((d_pangkal + d_ujung) / 2) if d_pangkal and d_ujung else 0)
        panjang   = r["panjang"]
        volume    = r["volume"] or hitung_volume(d_rata, panjang)

        # Validasi duplikat id_potongan
        id_potongan_cek = f"{kid}.{str(urut).zfill(2)}"
        if id_potongan_cek in existing_potongan:
            errors.append({"baris": r["baris"], "id_induk": kid, "error": f"{id_potongan_cek} sudah ada, data duplikat"}); continue

        # Validasi volume tidak melebihi induk (superadmin bisa bypass)
        vol_induk   = float(batang["volume_m3"])
        vol_ada     = vol_existing_map.get(kid, 0)
        vol_tambahan = vol_counter.get(kid, 0)
        is_superadmin = get_jwt().get("role") == "superadmin"
        if not is_superadmin and vol_ada + vol_tambahan + volume > vol_induk + 0.01:
            errors.append({"baris": r["baris"], "id_induk": kid,
                "error": f"Total volume ({round(vol_ada+vol_tambahan+volume,2)}) melebihi volume induk ({vol_induk})"}); continue

        vol_counter[kid] = vol_tambahan + volume
        existing_potongan.add(id_potongan_cek)  # track dalam batch ini

        try:
            execute("""
                INSERT INTO t_bucking(
                    id_batang_induk, id_potongan, id_barcode_potongan,
                    no_urut_potongan, tanggal_bucking, panjang_m, diameter_pangkal_cm,
                    diameter_ujung_cm, diameter_rata_cm, volume_m3,
                    keterangan, status, created_by
                ) VALUES(%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,'AKTIF',%s)
            """, (kid, id_potongan, id_barcode_pot, urut,
                  r.get("tgl_bucking"), panjang, d_pangkal, d_ujung, d_rata, volume,
                  r["keterangan"], uid))
            inserted.append(id_potongan)
        except Exception as e:
            errors.append({"baris": r["baris"], "id_induk": kid, "error": ramah(e)})

    # Update status batang yang berhasil
    if inserted:
        bucked_ids = list(set(p.split(".")[0] for p in inserted))
        execute("UPDATE t_lhp_batang SET status_baris='DIBUCKING', updated_at=now() WHERE id_kayu=ANY(%s)", (bucked_ids,))

    return jsonify({
        "ok": len(inserted) > 0,
        "inserted": len(inserted),
        "errors": len(errors),
        "error_detail": errors[:20],
    })


# ═══════════════════════════════════════════════════════
# HAPUS POTONGAN
# ═══════════════════════════════════════════════════════
@bp_bucking.route("/<int:id_pot>", methods=["DELETE"])
@jwt_required()
@edit_required()
def hapus_potongan(id_pot):
    pot = query("SELECT * FROM t_bucking WHERE id=%s", (id_pot,), one=True)
    if not pot: return jsonify({"error": "Potongan tidak ditemukan"}), 404
    if pot["status"] == "TERJUAL": return jsonify({"error": "Potongan sudah terjual"}), 400

    with transaction() as conn:
        cur = conn.cursor()
        cur.execute("DELETE FROM t_bucking WHERE id=%s", (id_pot,))
        cur.execute("SELECT COUNT(*) FROM t_bucking WHERE id_batang_induk=%s", (pot["id_batang_induk"],))
        if cur.fetchone()[0] == 0:
            cur.execute("UPDATE t_lhp_batang SET status_baris='AKTIF', updated_at=now() WHERE id_kayu=%s", (pot["id_batang_induk"],))
    audit_log("t_bucking", pot["id_potongan"], "DELETE", dict(pot), None, _uid())
    return jsonify({"ok": True, "pesan": f"Potongan {pot['id_potongan']} dihapus"})


# ═══════════════════════════════════════════════════════
# REKAPITULASI
# ═══════════════════════════════════════════════════════
@bp_bucking.route("/rekap", methods=["GET"])
@jwt_required()
def rekap_bucking():
    bulan      = request.args.get("bulan","")
    tgl_dari   = request.args.get("tgl_dari","")
    tgl_sampai = request.args.get("tgl_sampai","")

    bwhere, bparams = ["1=1"], []
    if bulan:      bwhere.append("to_char(b.tanggal_bucking,'YYYY-MM')=%s"); bparams.append(bulan)
    if tgl_dari:   bwhere.append("b.tanggal_bucking>=%s"); bparams.append(tgl_dari)
    if tgl_sampai: bwhere.append("b.tanggal_bucking<=%s"); bparams.append(tgl_sampai)
    bw = " AND ".join(bwhere)

    # Summary - volume induk dihitung per batang unik (bukan di-join langsung)
    summary = query(f"""
        WITH induk AS (
            SELECT id_batang_induk, SUM(volume_m3) AS vol_pot, COUNT(*) AS jml
            FROM t_bucking b WHERE {bw} GROUP BY id_batang_induk
        )
        SELECT
            COUNT(*) AS total_batang_dibucking,
            SUM(i.jml) AS total_potongan,
            ROUND(SUM(i.vol_pot)::numeric,2) AS total_volume_potongan,
            ROUND(SUM(l.volume_m3)::numeric,2) AS total_volume_induk,
            ROUND((SUM(i.vol_pot) - SUM(l.volume_m3))::numeric,2) AS selisih_volume,
            (SELECT COUNT(*) FROM t_bucking WHERE status='AKTIF') AS potongan_aktif,
            (SELECT COUNT(*) FROM t_bucking WHERE status='TERJUAL') AS potongan_terjual
        FROM induk i
        LEFT JOIN t_lhp_batang l ON l.id_kayu=i.id_batang_induk
    """, bparams, one=True)

    per_batang = query(f"""
        SELECT b.id_batang_induk,
               l.jenis, l.kelompok_jenis, l.kode_blok,
               l.kelompok_diameter,
               ROUND(l.volume_m3::numeric,2) AS volume_induk,
               COUNT(*) AS jml_potongan,
               ROUND(SUM(b.volume_m3)::numeric,2) AS volume_potongan,
               ROUND((SUM(b.volume_m3) - l.volume_m3)::numeric,2) AS selisih,
               MIN(b.tanggal_bucking) AS tgl_bucking
        FROM t_bucking b
        LEFT JOIN t_lhp_batang l ON l.id_kayu=b.id_batang_induk
        WHERE {bw}
        GROUP BY b.id_batang_induk, l.jenis, l.kelompok_jenis, l.kode_blok,
                 l.kelompok_diameter, l.volume_m3
        ORDER BY b.id_batang_induk
    """, bparams)

    per_kelompok = query("""
        SELECT l.kelompok_jenis,
               COUNT(DISTINCT b.id_batang_induk) AS batang,
               COUNT(*) AS potongan,
               ROUND(SUM(b.volume_m3)::numeric,2) AS volume_potongan,
               ROUND(SUM(l.volume_m3) / COUNT(DISTINCT b.id_batang_induk) *
                     COUNT(DISTINCT b.id_batang_induk)::numeric,2) AS volume_induk
        FROM t_bucking b
        LEFT JOIN t_lhp_batang l ON l.id_kayu=b.id_batang_induk
        GROUP BY l.kelompok_jenis ORDER BY l.kelompok_jenis
    """, [])

    # Rekap gabungan: Kelompok Jenis x Kelompok Diameter
    # Menggunakan diameter aktual potongan untuk breakdown lebih detail
    per_kelompok_diameter = query(f"""
        WITH base AS (
            SELECT DISTINCT ON (b.id_batang_induk)
                b.id_batang_induk,
                l.kelompok_jenis,
                l.volume_m3 AS vol_induk,
                CASE
                    WHEN l.diameter_rata_cm < 20 THEN '10-19 cm'
                    WHEN l.diameter_rata_cm < 30 THEN '20-29 cm'
                    WHEN l.diameter_rata_cm < 40 THEN '30-39 cm'
                    WHEN l.diameter_rata_cm < 50 THEN '40-49 cm'
                    WHEN l.diameter_rata_cm < 60 THEN '50-59 cm'
                    ELSE '60 cm Up'
                END AS kel_diam,
                CASE
                    WHEN l.diameter_rata_cm < 20 THEN 1
                    WHEN l.diameter_rata_cm < 30 THEN 2
                    WHEN l.diameter_rata_cm < 40 THEN 3
                    WHEN l.diameter_rata_cm < 50 THEN 4
                    WHEN l.diameter_rata_cm < 60 THEN 5
                    ELSE 6
                END AS urut_diam
            FROM t_bucking b
            LEFT JOIN t_lhp_batang l ON l.id_kayu=b.id_batang_induk
            WHERE {bw}
        ),
        pot AS (
            SELECT b.id_batang_induk, SUM(b.volume_m3) AS vol_pot
            FROM t_bucking b WHERE {bw} GROUP BY b.id_batang_induk
        )
        SELECT
            base.kelompok_jenis,
            base.kel_diam,
            base.urut_diam,
            COUNT(*) AS batang,
            ROUND(SUM(base.vol_induk)::numeric,2) AS volume_induk,
            ROUND(SUM(pot.vol_pot)::numeric,2) AS volume_potongan,
            ROUND((SUM(pot.vol_pot) - SUM(base.vol_induk))::numeric,2) AS selisih
        FROM base
        JOIN pot ON pot.id_batang_induk=base.id_batang_induk
        GROUP BY base.kelompok_jenis, base.kel_diam, base.urut_diam
        ORDER BY base.kelompok_jenis, base.urut_diam
    """, bparams + bparams)

    per_blok = query(f"""
        WITH induk_blok AS (
            SELECT DISTINCT ON (b.id_batang_induk)
                b.id_batang_induk, l.kode_blok, l.volume_m3 AS vol_induk
            FROM t_bucking b
            LEFT JOIN t_lhp_batang l ON l.id_kayu=b.id_batang_induk
        )
        SELECT ib.kode_blok AS blok,
               COUNT(DISTINCT ib.id_batang_induk) AS batang,
               (SELECT COUNT(*) FROM t_bucking b2
                LEFT JOIN t_lhp_batang l2 ON l2.id_kayu=b2.id_batang_induk
                WHERE l2.kode_blok=ib.kode_blok) AS potongan,
               ROUND(SUM(ib.vol_induk)::numeric,2) AS volume_induk,
               ROUND((SELECT SUM(b2.volume_m3) FROM t_bucking b2
                LEFT JOIN t_lhp_batang l2 ON l2.id_kayu=b2.id_batang_induk
                WHERE l2.kode_blok=ib.kode_blok)::numeric,2) AS volume_potongan
        FROM induk_blok ib
        GROUP BY ib.kode_blok ORDER BY {sql_urut_blok("ib.kode_blok")}
    """, bparams)

    per_bulan = query(f"""
        SELECT to_char(b.tanggal_bucking,'YYYY-MM') AS bulan,
               COUNT(DISTINCT b.id_batang_induk) AS batang,
               COUNT(*) AS potongan,
               ROUND(SUM(b.volume_m3)::numeric,2) AS volume
        FROM t_bucking b WHERE {bw} AND b.tanggal_bucking IS NOT NULL
        GROUP BY bulan ORDER BY bulan DESC
    """, bparams)

    return jsonify({
        "summary":      summary,
        "per_batang":   per_batang,
        "per_kelompok_diameter": per_kelompok_diameter,
        "per_blok":     per_blok,
        "per_bulan":    per_bulan,
    })


# ═══════════════════════════════════════════════════════
# STATISTIK
# ═══════════════════════════════════════════════════════
@bp_bucking.route("/stats", methods=["GET"])
@jwt_required()
def stats_bucking():
    s = query("""
        SELECT COUNT(DISTINCT id_batang_induk) AS total_batang_dibucking,
               COUNT(*) AS total_potongan,
               ROUND(SUM(volume_m3)::numeric, 2) AS total_volume,
               COUNT(*) FILTER(WHERE status='AKTIF') AS potongan_aktif,
               COUNT(*) FILTER(WHERE status='TERJUAL') AS potongan_terjual
        FROM t_bucking
    """, [], one=True)
    return jsonify(s)
