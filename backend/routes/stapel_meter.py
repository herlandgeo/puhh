"""
routes/stapel_meter.py - Modul Stapel Meter (Non-Batang / Kayu Gergajian)
Pengukuran, LHP, dan Penjualan Kayu Stapel (volume dari ukuran tumpukan)
"""
import logging
import io, json, datetime, math
from flask import Blueprint, jsonify, request, send_file
from utils.galat import ramah
from flask_jwt_extended import jwt_required, get_jwt_identity
from database import query, execute, execute_returning
from utils.auth_helper import role_required
import openpyxl
from openpyxl.styles import Font, PatternFill, Alignment

KELOMPOK_VALID = ('Meranti', 'RC')


def _gen_id_stapel(row_id: int, tahun: int) -> str:
    """ID stapel digenerate dari SERIAL id setelah INSERT untuk menghindari race condition."""
    yy = str(tahun)[-2:]
    return f"SM{yy}{row_id:04d}"

bp_stapel = Blueprint("stapel_meter", __name__, url_prefix="/api/stapel-meter")


def _audit(tabel, rid, aksi, lama, baru, uid):
    try:
        execute(
            "INSERT INTO audit_log(tabel,record_id,aksi,data_lama,data_baru,user_id) VALUES(%s,%s,%s,%s,%s,%s)",
            (tabel, str(rid), aksi,
             json.dumps(lama, default=str) if lama else None,
             json.dumps(baru,  default=str) if baru  else None, uid)
        )
    except Exception:
        logging.getLogger(__name__).error("Gagal menulis audit_log stapel", exc_info=True)


# ═══════════════════════════════════════════════════════════
# PENGUKURAN STAPEL METER
# ═══════════════════════════════════════════════════════════

@bp_stapel.route("", methods=["GET"])
@jwt_required()
def list_stapel():
    page          = max(1, int(request.args.get("page", 1)))
    per_page      = min(200, max(10, int(request.args.get("per_page", 50))))
    q             = request.args.get("q", "").strip()
    kelompok      = request.args.get("kelompok", "").strip()
    bulan         = request.args.get("bulan", "").strip()
    offset        = (page - 1) * per_page

    where, params = ["1=1"], []
    if q:
        where.append("(jenis ILIKE %s OR keterangan ILIKE %s OR id_stapel ILIKE %s)")
        params.extend([f"%{q}%", f"%{q}%", f"%{q}%"])
    if kelompok:
        where.append("kelompok_jenis=%s")
        params.append(kelompok)
    if bulan:
        where.append("TO_CHAR(tanggal,'YYYY-MM')=%s")
        params.append(bulan)

    wstr  = " AND ".join(where)
    total = query(f"SELECT COUNT(*) AS n FROM t_stapel_meter WHERE {wstr}", params, one=True)["n"]
    try:
        rows = query(f"""
            SELECT id, id_stapel, id_barcode, tanggal, kelompok_jenis, jenis,
                   panjang, lebar, tinggi, volume_sm, konversi, volume_konversi,
                   keterangan, created_at
            FROM t_stapel_meter WHERE {wstr}
            ORDER BY tanggal DESC, id DESC
            LIMIT %s OFFSET %s
        """, params + [per_page, offset])
    except Exception:
        # Kolom baru belum ada - jalankan migrate_stapel_kelompok.sql
        rows = query(f"""
            SELECT id, NULL AS id_stapel, NULL AS id_barcode, tanggal,
                   NULL AS kelompok_jenis, jenis,
                   panjang, lebar, tinggi, volume_sm, konversi, volume_konversi,
                   keterangan, created_at
            FROM t_stapel_meter WHERE {wstr}
            ORDER BY tanggal DESC, id DESC
            LIMIT %s OFFSET %s
        """, params + [per_page, offset])

    return jsonify({
        "data": rows,
        "pagination": {
            "page": page, "per_page": per_page, "total": total,
            "total_pages": max(1, -(-total // per_page))
        }
    })


@bp_stapel.route("/rekap", methods=["GET"])
@jwt_required()
def rekap_stapel():
    sm   = query("SELECT COALESCE(SUM(volume_sm),0) AS v FROM t_stapel_meter", one=True)["v"]
    sk   = query("SELECT COALESCE(SUM(volume_konversi),0) AS v FROM t_stapel_meter", one=True)["v"]
    lhp  = query("SELECT COALESCE(SUM(total_volume),0) AS v FROM t_stapel_meter_lhp", one=True)["v"]
    jual = query("SELECT COALESCE(SUM(volume),0) AS v FROM t_penjualan_stapel", one=True)["v"]
    per_jenis = query("""
        SELECT jenis, COUNT(*) AS cacah,
               SUM(volume_sm) AS volume_sm,
               SUM(volume_konversi) AS volume_konversi
        FROM t_stapel_meter GROUP BY jenis ORDER BY volume_sm DESC
    """)
    return jsonify({
        "summary": {
            "total_volume_sm":       float(sm),
            "total_volume_konversi": float(sk),
            "total_lhp_volume":      float(lhp),
            "total_jual_volume":     float(jual),
        },
        "per_jenis": per_jenis
    })


@bp_stapel.route("", methods=["POST"])
@jwt_required()
@role_required("operator")
def create_stapel():
    d              = request.get_json() or {}
    jenis          = (d.get("jenis") or "").strip()
    kelompok_jenis = (d.get("kelompok_jenis") or "").strip()
    tanggal        = d.get("tanggal")
    keterangan     = d.get("keterangan", "")

    errs = []
    if not jenis:   errs.append("Jenis wajib diisi")
    if not tanggal: errs.append("Tanggal wajib diisi")
    if kelompok_jenis and kelompok_jenis not in KELOMPOK_VALID:
        errs.append("Kelompok jenis harus Meranti atau RC")
    try:
        panjang = float(d.get("panjang") or 0)
        if panjang <= 0: errs.append("Panjang harus > 0")
    except Exception: errs.append("Panjang harus angka")
    try:
        lebar = float(d.get("lebar") or 0)
        if lebar <= 0: errs.append("Lebar harus > 0")
    except Exception: errs.append("Lebar harus angka")
    try:
        tinggi = float(d.get("tinggi") or 0)
        if tinggi <= 0: errs.append("Tinggi harus > 0")
    except Exception: errs.append("Tinggi harus angka")
    if errs:
        return jsonify({"error": " · ".join(errs)}), 400

    konversi        = float(d.get("konversi") or 0.63)
    volume_sm       = round(panjang * lebar * tinggi, 2)
    volume_konversi = round(volume_sm * konversi, 2)
    uid             = get_jwt_identity()
    tahun           = datetime.date.today().year

    # INSERT dulu untuk dapat SERIAL id, lalu generate id_stapel dari id tersebut
    row = execute_returning("""
        INSERT INTO t_stapel_meter
            (tanggal, kelompok_jenis, jenis,
             panjang, lebar, tinggi, volume_sm, konversi, volume_konversi,
             keterangan, created_by)
        VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
        RETURNING id
    """, (tanggal, kelompok_jenis or None, jenis,
          panjang, lebar, tinggi, volume_sm, konversi, volume_konversi,
          keterangan, uid))

    id_stapel = _gen_id_stapel(row["id"], tahun)
    try:
        execute("UPDATE t_stapel_meter SET id_stapel=%s, id_barcode=%s WHERE id=%s",
                (id_stapel, id_stapel, row["id"]))
    except Exception:
        # kolom belum ada: abaikan sampai migrasi dijalankan, tapi catat
        logging.getLogger(__name__).warning("Gagal mengisi id_stapel (migrasi belum dijalankan?)", exc_info=True)

    return jsonify({"ok": True, "id": row["id"], "id_stapel": id_stapel}), 201


@bp_stapel.route("/<int:sid>", methods=["PUT"])
@jwt_required()
@role_required("operator")
def update_stapel(sid):
    row = query("SELECT * FROM t_stapel_meter WHERE id=%s", (sid,), one=True)
    if not row:
        return jsonify({"error": "Data tidak ditemukan"}), 404

    d              = request.get_json() or {}
    jenis          = (d.get("jenis") or row["jenis"]).strip()
    kelompok_jenis = d.get("kelompok_jenis") if d.get("kelompok_jenis") is not None else row.get("kelompok_jenis")
    tanggal        = d.get("tanggal") or str(row["tanggal"])
    konversi       = float(d.get("konversi") if d.get("konversi") is not None else row["konversi"])
    keterangan     = d.get("keterangan") if d.get("keterangan") is not None else row.get("keterangan", "")

    if kelompok_jenis and kelompok_jenis not in KELOMPOK_VALID:
        return jsonify({"error": "Kelompok jenis harus Meranti atau RC"}), 400
    try: panjang = float(d["panjang"] if d.get("panjang") is not None else row["panjang"])
    except Exception: return jsonify({"error": "Panjang harus angka"}), 400
    try: lebar   = float(d["lebar"]   if d.get("lebar")   is not None else row["lebar"])
    except Exception: return jsonify({"error": "Lebar harus angka"}), 400
    try: tinggi  = float(d["tinggi"]  if d.get("tinggi")  is not None else row["tinggi"])
    except Exception: return jsonify({"error": "Tinggi harus angka"}), 400

    volume_sm       = round(panjang * lebar * tinggi, 2)
    volume_konversi = round(volume_sm * konversi, 2)

    execute("""
        UPDATE t_stapel_meter
        SET tanggal=%s, kelompok_jenis=%s, jenis=%s, panjang=%s, lebar=%s, tinggi=%s,
            volume_sm=%s, konversi=%s, volume_konversi=%s, keterangan=%s, updated_at=NOW()
        WHERE id=%s
    """, (tanggal, kelompok_jenis or None, jenis, panjang, lebar, tinggi,
          volume_sm, konversi, volume_konversi, keterangan, sid))

    return jsonify({"ok": True})


@bp_stapel.route("/<int:sid>", methods=["DELETE"])
@jwt_required()
@role_required("operator")
def delete_stapel(sid):
    if not query("SELECT 1 FROM t_stapel_meter WHERE id=%s", (sid,), one=True):
        return jsonify({"error": "Data tidak ditemukan"}), 404
    execute("DELETE FROM t_stapel_meter WHERE id=%s", (sid,))
    return jsonify({"ok": True})


@bp_stapel.route("/template", methods=["GET"])
@jwt_required()
def template_stapel():
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "Stapel Meter"

    H_FILL  = PatternFill("solid", fgColor="1E3A5F")
    H_FONT  = Font(name="DIN Light", color="FFFFFF", bold=True, size=10)
    C_ALIGN = Alignment(horizontal="center", vertical="center", wrap_text=True)

    headers = [
        "Tanggal (YYYY-MM-DD)", "Jenis Kayu",
        "Panjang (m)", "Lebar (m)", "Tinggi (m)",
        "Volume SM (auto-hitung)", "Konversi", "Volume Setelah Konversi (auto-hitung)",
        "Keterangan"
    ]
    for col, h in enumerate(headers, 1):
        cell = ws.cell(row=1, column=col, value=h)
        cell.fill = H_FILL; cell.font = H_FONT; cell.alignment = C_ALIGN

    ws.row_dimensions[1].height = 32
    ws.column_dimensions["A"].width = 22
    ws.column_dimensions["B"].width = 20
    for c in "CDEF": ws.column_dimensions[c].width = 15
    ws.column_dimensions["G"].width = 12
    ws.column_dimensions["H"].width = 30
    ws.column_dimensions["I"].width = 25

    SAMPLES = [
        ("2026-04-21", "Meranti Merah", 4.5, 1.2, 1.0, 0.63, ""),
        ("2026-04-21", "Bangkirai",     5.0, 1.5, 0.8, 0.63, "Tumpukkan A"),
        ("2026-04-22", "Ulin",          3.0, 1.0, 0.9, 0.63, ""),
    ]
    for ri, (tgl, jenis, p, l, t, kv, ket) in enumerate(SAMPLES, 2):
        vsm  = round(p * l * t, 2)
        vkv  = round(vsm * kv, 2)
        vals = [tgl, jenis, p, l, t, vsm, kv, vkv, ket]
        for ci, v in enumerate(vals, 1):
            ws.cell(row=ri, column=ci, value=v)

    ws2 = wb.create_sheet("Petunjuk")
    for i, txt in enumerate([
        "PETUNJUK PENGISIAN TEMPLATE STAPEL METER",
        "",
        "1. Tanggal   : Format YYYY-MM-DD (contoh: 2026-04-21)",
        "2. Jenis Kayu: Nama jenis kayu (Meranti Merah, Bangkirai, Ulin, dll)",
        "3. Panjang   : Panjang tumpukan dalam meter",
        "4. Lebar     : Lebar tumpukan dalam meter",
        "5. Tinggi    : Tinggi tumpukan dalam meter",
        "6. Volume SM = ROUND(Panjang × Lebar × Tinggi, 2)  - dihitung otomatis saat upload",
        "7. Konversi  : Nilai konversi (default 0.63)",
        "8. Volume Setelah Konversi = ROUND(Volume SM × Konversi, 2)  - dihitung otomatis",
        "9. Keterangan: Opsional",
        "",
        "Catatan: Kolom Volume SM dan Volume Setelah Konversi di template ini hanya referensi.",
        "Sistem akan menghitung ulang kedua nilai tersebut secara otomatis saat upload.",
    ], 1):
        ws2.cell(row=i, column=1, value=txt)
    ws2.column_dimensions["A"].width = 70

    buf = io.BytesIO()
    wb.save(buf); buf.seek(0)
    return send_file(buf, download_name="PUHH_Template_Stapel_Meter.xlsx",
                     as_attachment=True,
                     mimetype="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")


@bp_stapel.route("/upload", methods=["POST"])
@jwt_required()
@role_required("operator")
def upload_stapel():
    f = request.files.get("file")
    if not f:
        return jsonify({"error": "File tidak ditemukan"}), 400
    if not f.filename.lower().endswith((".xlsx", ".xls")):
        return jsonify({"error": "Hanya file .xlsx/.xls yang didukung"}), 400

    wb = openpyxl.load_workbook(f, data_only=True)
    ws = wb.active

    raw_headers = [str(ws.cell(row=1, column=c).value or "").strip().lower()
                   for c in range(1, ws.max_column + 1)]
    ALIAS = {
        "tanggal (yyyy-mm-dd)": "tanggal", "tanggal": "tanggal",
        "jenis kayu": "jenis", "jenis": "jenis",
        "panjang (m)": "panjang", "panjang": "panjang",
        "lebar (m)": "lebar", "lebar": "lebar",
        "tinggi (m)": "tinggi", "tinggi": "tinggi",
        "konversi (default 0.63)": "konversi", "konversi": "konversi",
        "keterangan": "keterangan",
    }
    col_map = {ALIAS[h]: i for i, h in enumerate(raw_headers) if h in ALIAS}

    def gv(row, key, default=None):
        idx = col_map.get(key)
        return ws.cell(row=row, column=idx + 1).value if idx is not None else default

    uid = get_jwt_identity()
    berhasil, gagal, errors = 0, 0, []

    for ri in range(2, ws.max_row + 1):
        tanggal = gv(ri, "tanggal")
        jenis   = str(gv(ri, "jenis") or "").strip()
        if not tanggal and not jenis:
            continue

        try:
            panjang = float(gv(ri, "panjang") or 0)
            lebar   = float(gv(ri, "lebar")   or 0)
            tinggi  = float(gv(ri, "tinggi")  or 0)
            konversi = float(gv(ri, "konversi") or 0.63)
        except Exception as e:
            gagal += 1; errors.append({"baris": ri, "error": ramah(e, "Nilai angka tidak valid")}); continue

        if not jenis or panjang <= 0 or lebar <= 0 or tinggi <= 0:
            gagal += 1; errors.append({"baris": ri, "error": "Jenis/Panjang/Lebar/Tinggi wajib & > 0"}); continue

        if hasattr(tanggal, "strftime"):
            tanggal = tanggal.strftime("%Y-%m-%d")
        else:
            tanggal = str(tanggal)[:10]

        volume_sm       = round(panjang * lebar * tinggi, 2)
        volume_konversi = round(volume_sm * konversi, 2)
        keterangan      = str(gv(ri, "keterangan") or "")

        try:
            execute("""
                INSERT INTO t_stapel_meter
                    (tanggal, jenis, panjang, lebar, tinggi, volume_sm, konversi, volume_konversi, keterangan, created_by)
                VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
            """, (tanggal, jenis, panjang, lebar, tinggi, volume_sm, konversi, volume_konversi, keterangan, uid))
            berhasil += 1
        except Exception as e:
            gagal += 1; errors.append({"baris": ri, "error": ramah(e)})

    return jsonify({
        "ok": True,
        "pesan": f"{berhasil} data berhasil diimport",
        "berhasil": berhasil, "gagal": gagal,
        "total_baris": berhasil + gagal,
        "detail_error": errors[:10]
    })


# ═══════════════════════════════════════════════════════════
# LHP STAPEL METER
# ═══════════════════════════════════════════════════════════

@bp_stapel.route("/lhp", methods=["GET"])
@jwt_required()
def list_stapel_lhp():
    page     = max(1, int(request.args.get("page", 1)))
    per_page = min(200, max(10, int(request.args.get("per_page", 50))))
    q        = request.args.get("q", "").strip()
    bulan    = request.args.get("bulan", "").strip()
    offset   = (page - 1) * per_page

    where, params = ["1=1"], []
    if q:
        where.append("(no_lhp ILIKE %s OR tumpukkan ILIKE %s OR lokasi_petak ILIKE %s)")
        params.extend([f"%{q}%", f"%{q}%", f"%{q}%"])
    if bulan:
        where.append("TO_CHAR(tanggal,'YYYY-MM')=%s")
        params.append(bulan)

    wstr  = " AND ".join(where)
    total = query(f"SELECT COUNT(*) AS n FROM t_stapel_meter_lhp WHERE {wstr}", params, one=True)["n"]
    rows  = query(f"""
        SELECT id, no_lhp, tanggal, tumpukkan, lokasi_petak, total_volume, keterangan, created_at
        FROM t_stapel_meter_lhp WHERE {wstr}
        ORDER BY tanggal DESC, id DESC
        LIMIT %s OFFSET %s
    """, params + [per_page, offset])

    return jsonify({
        "data": rows,
        "pagination": {
            "page": page, "per_page": per_page, "total": total,
            "total_pages": max(1, -(-total // per_page))
        }
    })


@bp_stapel.route("/lhp", methods=["POST"])
@jwt_required()
@role_required("operator")
def create_stapel_lhp():
    d            = request.get_json() or {}
    no_lhp       = (d.get("no_lhp") or "").strip()
    tanggal      = d.get("tanggal")
    tumpukkan    = (d.get("tumpukkan") or "").strip()
    lokasi_petak = (d.get("lokasi_petak") or "").strip()
    keterangan   = d.get("keterangan", "")

    errs = []
    if not no_lhp:  errs.append("Nomor LHP wajib diisi")
    if not tanggal: errs.append("Tanggal wajib diisi")
    try:
        total_volume = float(d.get("total_volume") or 0)
        if total_volume <= 0: errs.append("Total Volume harus > 0")
    except Exception: errs.append("Total Volume harus angka")
    if errs:
        return jsonify({"error": " · ".join(errs)}), 400

    uid = get_jwt_identity()
    row = execute_returning("""
        INSERT INTO t_stapel_meter_lhp
            (no_lhp, tanggal, tumpukkan, lokasi_petak, total_volume, keterangan, created_by)
        VALUES (%s,%s,%s,%s,%s,%s,%s)
        RETURNING id
    """, (no_lhp, tanggal, tumpukkan, lokasi_petak, total_volume, keterangan, uid))

    return jsonify({"ok": True, "id": row["id"]}), 201


@bp_stapel.route("/lhp/<int:sid>", methods=["PUT"])
@jwt_required()
@role_required("operator")
def update_stapel_lhp(sid):
    row = query("SELECT * FROM t_stapel_meter_lhp WHERE id=%s", (sid,), one=True)
    if not row:
        return jsonify({"error": "Data tidak ditemukan"}), 404

    d            = request.get_json() or {}
    no_lhp       = (d.get("no_lhp") or row["no_lhp"]).strip()
    tanggal      = d.get("tanggal") or str(row["tanggal"])
    tumpukkan    = d.get("tumpukkan")    if d.get("tumpukkan")    is not None else row.get("tumpukkan",    "")
    lokasi_petak = d.get("lokasi_petak") if d.get("lokasi_petak") is not None else row.get("lokasi_petak", "")
    keterangan   = d.get("keterangan")   if d.get("keterangan")   is not None else row.get("keterangan",   "")

    try: total_volume = float(d["total_volume"] if d.get("total_volume") is not None else row["total_volume"])
    except Exception: return jsonify({"error": "Total Volume harus angka"}), 400

    execute("""
        UPDATE t_stapel_meter_lhp
        SET no_lhp=%s, tanggal=%s, tumpukkan=%s, lokasi_petak=%s,
            total_volume=%s, keterangan=%s, updated_at=NOW()
        WHERE id=%s
    """, (no_lhp, tanggal, tumpukkan, lokasi_petak, total_volume, keterangan, sid))

    return jsonify({"ok": True})


@bp_stapel.route("/lhp/<int:sid>", methods=["DELETE"])
@jwt_required()
@role_required("operator")
def delete_stapel_lhp(sid):
    if not query("SELECT 1 FROM t_stapel_meter_lhp WHERE id=%s", (sid,), one=True):
        return jsonify({"error": "Data tidak ditemukan"}), 404
    execute("DELETE FROM t_stapel_meter_lhp WHERE id=%s", (sid,))
    return jsonify({"ok": True})


# ═══════════════════════════════════════════════════════════
# STOK STAPEL METER PER PETAK
# ═══════════════════════════════════════════════════════════

@bp_stapel.route("/stok-petak", methods=["GET"])
@jwt_required()
def stok_petak():
    per_petak = query("""
        SELECT COALESCE(lokasi_petak, '(Tidak dicatat)') AS lokasi_petak,
               COUNT(*) AS jumlah_lhp,
               ROUND(SUM(total_volume)::numeric, 2) AS total_lhp
        FROM t_stapel_meter_lhp
        GROUP BY lokasi_petak
        ORDER BY lokasi_petak
    """)
    totals = query("""
        SELECT
            ROUND(COALESCE(SUM(total_volume),0)::numeric,2) AS total_lhp,
            (SELECT ROUND(COALESCE(SUM(volume),0)::numeric,2) FROM t_penjualan_stapel) AS total_jual
        FROM t_stapel_meter_lhp
    """, one=True)
    total_lhp  = float(totals["total_lhp"]  or 0)
    total_jual = float(totals["total_jual"] or 0)
    return jsonify({
        "per_petak":  per_petak,
        "total_lhp":  total_lhp,
        "total_jual": total_jual,
        "stok_sisa":  round(total_lhp - total_jual, 2),
    })


# ═══════════════════════════════════════════════════════════
# PENJUALAN STAPEL METER
# ═══════════════════════════════════════════════════════════

@bp_stapel.route("/penjualan", methods=["GET"])
@jwt_required()
def list_penjualan_stapel():
    page     = max(1, int(request.args.get("page", 1)))
    per_page = min(200, max(10, int(request.args.get("per_page", 50))))
    q        = request.args.get("q", "").strip()
    bulan    = request.args.get("bulan", "").strip()
    offset   = (page - 1) * per_page

    where, params = ["1=1"], []
    if q:
        where.append("(no_skshhk ILIKE %s OR no_dkb ILIKE %s OR tujuan ILIKE %s OR jenis ILIKE %s OR no_po ILIKE %s)")
        params.extend([f"%{q}%", f"%{q}%", f"%{q}%", f"%{q}%", f"%{q}%"])
    if bulan:
        where.append("TO_CHAR(tanggal,'YYYY-MM')=%s")
        params.append(bulan)

    wstr  = " AND ".join(where)
    total = query(f"SELECT COUNT(*) AS n FROM t_penjualan_stapel WHERE {wstr}", params, one=True)["n"]
    rows  = query(f"""
        SELECT id, no_skshhk, no_dkb, no_po, tanggal, tujuan, alamat, lokasi_bongkar,
               jenis, volume, keterangan, id_stapel_meter, created_at
        FROM t_penjualan_stapel WHERE {wstr}
        ORDER BY tanggal DESC, id DESC
        LIMIT %s OFFSET %s
    """, params + [per_page, offset])

    return jsonify({
        "data": rows,
        "pagination": {
            "page": page, "per_page": per_page, "total": total,
            "total_pages": max(1, -(-total // per_page))
        }
    })


@bp_stapel.route("/penjualan", methods=["POST"])
@jwt_required()
@role_required("operator")
def create_penjualan_stapel():
    d               = request.get_json() or {}
    no_skshhk       = (d.get("no_skshhk") or "").strip()
    no_dkb          = (d.get("no_dkb") or "").strip()
    no_po           = (d.get("no_po") or "").strip()
    tanggal         = d.get("tanggal")
    tujuan          = (d.get("tujuan") or "").strip()
    alamat          = (d.get("alamat") or "").strip()
    lokasi_bongkar  = (d.get("lokasi_bongkar") or "").strip()
    jenis           = (d.get("jenis") or "").strip()
    keterangan      = d.get("keterangan", "")

    errs = []
    if not no_skshhk: errs.append("No SKSHHK wajib diisi")
    if not tanggal:   errs.append("Tanggal wajib diisi")
    if not jenis:     errs.append("Jenis wajib diisi")
    try:
        volume = float(d.get("volume") or 0)
        if volume <= 0: errs.append("Volume harus > 0")
    except Exception: errs.append("Volume harus angka")
    if errs:
        return jsonify({"error": " · ".join(errs)}), 400

    id_customer = d.get("id_customer") or None
    if id_customer:
        try: id_customer = int(id_customer)
        except Exception: id_customer = None

    id_stapel_meter = d.get("id_stapel_meter") or None
    if id_stapel_meter:
        try: id_stapel_meter = int(id_stapel_meter)
        except Exception: id_stapel_meter = None

    uid = get_jwt_identity()
    row = execute_returning("""
        INSERT INTO t_penjualan_stapel
            (no_skshhk, no_dkb, no_po, tanggal, tujuan, alamat, lokasi_bongkar,
             jenis, volume, keterangan, id_customer, id_stapel_meter, created_by)
        VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
        RETURNING id
    """, (no_skshhk, no_dkb, no_po, tanggal, tujuan, alamat, lokasi_bongkar,
          jenis, volume, keterangan, id_customer, id_stapel_meter, uid))

    return jsonify({"ok": True, "id": row["id"]}), 201


@bp_stapel.route("/penjualan/<int:sid>", methods=["PUT"])
@jwt_required()
@role_required("operator")
def update_penjualan_stapel(sid):
    row = query("SELECT * FROM t_penjualan_stapel WHERE id=%s", (sid,), one=True)
    if not row:
        return jsonify({"error": "Data tidak ditemukan"}), 404

    d              = request.get_json() or {}
    no_skshhk      = (d.get("no_skshhk")      or row["no_skshhk"]).strip()
    no_dkb         = d.get("no_dkb")         if d.get("no_dkb")         is not None else row.get("no_dkb", "")
    no_po          = d.get("no_po")          if d.get("no_po")          is not None else row.get("no_po", "")
    tanggal        = d.get("tanggal")        or str(row["tanggal"])
    tujuan         = d.get("tujuan")         if d.get("tujuan")         is not None else row.get("tujuan", "")
    alamat         = d.get("alamat")         if d.get("alamat")         is not None else row.get("alamat", "")
    lokasi_bongkar = d.get("lokasi_bongkar") if d.get("lokasi_bongkar") is not None else row.get("lokasi_bongkar", "")
    jenis          = (d.get("jenis")         or row["jenis"]).strip()
    keterangan     = d.get("keterangan")     if d.get("keterangan")     is not None else row.get("keterangan", "")

    try: volume = float(d["volume"] if d.get("volume") is not None else row["volume"])
    except Exception: return jsonify({"error": "Volume harus angka"}), 400

    id_customer = d.get("id_customer") or row.get("id_customer")
    if id_customer:
        try: id_customer = int(id_customer)
        except Exception: id_customer = None

    id_stapel_meter = d.get("id_stapel_meter") if d.get("id_stapel_meter") is not None else row.get("id_stapel_meter")
    if id_stapel_meter:
        try: id_stapel_meter = int(id_stapel_meter)
        except Exception: id_stapel_meter = None

    execute("""
        UPDATE t_penjualan_stapel
        SET no_skshhk=%s, no_dkb=%s, no_po=%s, tanggal=%s, tujuan=%s,
            alamat=%s, lokasi_bongkar=%s, jenis=%s, volume=%s, keterangan=%s,
            id_customer=%s, id_stapel_meter=%s, updated_at=NOW()
        WHERE id=%s
    """, (no_skshhk, no_dkb, no_po, tanggal, tujuan, alamat, lokasi_bongkar,
          jenis, volume, keterangan, id_customer, id_stapel_meter, sid))

    return jsonify({"ok": True})


@bp_stapel.route("/penjualan/summary", methods=["GET"])
@jwt_required()
def summary_penjualan_stapel():
    s = query("""
        SELECT
            COUNT(*) AS total_transaksi,
            COUNT(DISTINCT no_skshhk) AS total_skshhk,
            COALESCE(SUM(volume), 0) AS total_volume,
            COUNT(DISTINCT tujuan) AS total_pembeli,
            COUNT(DISTINCT jenis) AS total_jenis
        FROM t_penjualan_stapel
    """, one=True)
    per_jenis = query("""
        SELECT jenis, COUNT(*) AS transaksi, SUM(volume) AS volume
        FROM t_penjualan_stapel GROUP BY jenis ORDER BY volume DESC
    """)
    return jsonify({"summary": s, "per_jenis": per_jenis})


@bp_stapel.route("/lhp/summary", methods=["GET"])
@jwt_required()
def summary_stapel_lhp():
    s = query("""
        SELECT
            COUNT(*) AS total_lhp,
            COUNT(DISTINCT no_lhp) AS total_no_lhp,
            COALESCE(SUM(total_volume), 0) AS total_volume
        FROM t_stapel_meter_lhp
    """, one=True)
    per_lhp = query("""
        SELECT no_lhp, COUNT(*) AS tumpukkan, SUM(total_volume) AS volume
        FROM t_stapel_meter_lhp GROUP BY no_lhp ORDER BY volume DESC LIMIT 10
    """)
    return jsonify({"summary": s, "per_lhp": per_lhp})


@bp_stapel.route("/penjualan/<int:sid>", methods=["DELETE"])
@jwt_required()
@role_required("operator")
def delete_penjualan_stapel(sid):
    if not query("SELECT 1 FROM t_penjualan_stapel WHERE id=%s", (sid,), one=True):
        return jsonify({"error": "Data tidak ditemukan"}), 404
    execute("DELETE FROM t_penjualan_stapel WHERE id=%s", (sid,))
    return jsonify({"ok": True})
