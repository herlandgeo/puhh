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
from utils.diameter import sql_kelas_expr, KELAS_ORDER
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
    if id_petak:
        # Terima satu petak, beberapa petak dipisah koma, maupun potongan nama.
        # Pencocokan tanpa peduli huruf besar/kecil dan spasi berlebih.
        daftar = [x.strip().upper() for x in str(id_petak).split(",") if x.strip()]
        if len(daftar) > 1:
            ph = ",".join(["%s"] * len(daftar))
            where.append(f"UPPER(TRIM(p.id_petak)) IN ({ph})"); params.extend(daftar)
        elif daftar:
            where.append("UPPER(TRIM(p.id_petak)) LIKE %s"); params.append(f"%{daftar[0]}%")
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


# ── TEMPLATE & UPLOAD PENARIKAN ───────────────────────────────────────
# Hanya kolom di bawah ini yang diisi operator; blok, luas, dan volume
# mengikuti Rencana Operasional petak bersangkutan.
_TARIK_KOLOM = [
    ("id_petak",        "Petak",             "wajib", "AAB43A"),
    ("tanggal_tebang",  "Tanggal Tebang",    "opsi",  "2026-09-01"),
    ("jumlah_tebangan", "Tebangan (Pohon)",  "opsi",  "190"),
    ("tanggal",         "Tanggal Penarikan", "wajib", "2026-09-05"),
    ("jumlah_pohon",    "Penarikan (Pohon)", "opsi",  "175"),
    ("no_bap",          "No. BAP",           "opsi",  "BAP/09/2026"),
    ("kode_kontraktor", "Kontraktor",        "opsi",  "KTR-001"),
    ("keterangan",      "Keterangan",        "opsi",  "Contoh, hapus baris ini"),
]


@bp_penarikan.route("/template", methods=["GET"])
@jwt_required()
def template_penarikan():
    """Template Excel untuk unggah Data Penarikan Kayu."""
    from openpyxl import Workbook
    from openpyxl.styles import PatternFill, Font, Alignment, Border, Side
    from openpyxl.utils import get_column_letter

    wb = Workbook()
    ws = wb.active
    ws.title = "Penarikan"

    f_hdr   = PatternFill("solid", fgColor="0D7A6E")
    f_wajib = PatternFill("solid", fgColor="E8F8F6")
    f_opsi  = PatternFill("solid", fgColor="FFF8E7")
    font_h  = Font(name="DIN Light", bold=True, color="FFFFFF", size=11)
    font_c  = Font(name="DIN Light", color="6B7280", size=10, italic=True)
    ctr     = Alignment(horizontal="center", vertical="center", wrap_text=True)
    thin    = Side(style="thin", color="CBD5E1")
    brd     = Border(left=thin, right=thin, top=thin, bottom=thin)

    for i, (_, label, sifat, contoh) in enumerate(_TARIK_KOLOM, 1):
        c = ws.cell(row=1, column=i, value=label)
        c.fill, c.font, c.alignment, c.border = f_hdr, font_h, ctr, brd
        e = ws.cell(row=2, column=i, value=contoh)
        e.fill = f_wajib if sifat == "wajib" else f_opsi
        e.font, e.border = font_c, brd
        ws.column_dimensions[get_column_letter(i)].width = max(14, len(label) + 4)
    ws.row_dimensions[1].height = 30
    ws.freeze_panes = "A2"

    # daftar petak & kontraktor sebagai rujukan pengisian
    ws2 = wb.create_sheet("Daftar Petak")
    ws2.column_dimensions["A"].width = 16
    ws2.column_dimensions["B"].width = 30
    for i, teks in enumerate(("Petak", "Blok (Rencana Operasional)"), 1):
        c = ws2.cell(row=1, column=i, value=teks)
        c.fill, c.font, c.alignment = f_hdr, font_h, ctr
    petak_rows = query("""
        SELECT UPPER(TRIM(petak)) AS petak, MIN(kode_blok) AS kode_blok
        FROM m_rencana_operasional WHERE petak IS NOT NULL
        GROUP BY UPPER(TRIM(petak)) ORDER BY 1
    """) or []
    if not petak_rows:
        petak_rows = query("""
            SELECT petak, MIN(kode_blok) AS kode_blok FROM (
                SELECT UPPER(TRIM(petak)) AS petak, kode_blok
                FROM t_lhc_pengukuran WHERE petak IS NOT NULL AND TRIM(petak) <> ''
                UNION
                SELECT UPPER(TRIM(id_petak)), kode_blok
                FROM t_lhc WHERE id_petak IS NOT NULL AND TRIM(id_petak) <> ''
            ) x GROUP BY petak ORDER BY 1
        """) or []
    for i, r in enumerate(petak_rows, 2):
        ws2.cell(row=i, column=1, value=r["petak"])
        ws2.cell(row=i, column=2, value=r["kode_blok"])

    ws3 = wb.create_sheet("Daftar Kontraktor")
    ws3.column_dimensions["A"].width = 16
    ws3.column_dimensions["B"].width = 36
    for i, teks in enumerate(("Kode", "Nama Kontraktor"), 1):
        c = ws3.cell(row=1, column=i, value=teks)
        c.fill, c.font, c.alignment = f_hdr, font_h, ctr
    for i, r in enumerate(query("SELECT kode_kontraktor, nama_kontraktor FROM m_kontraktor ORDER BY 1") or [], 2):
        ws3.cell(row=i, column=1, value=r["kode_kontraktor"])
        ws3.cell(row=i, column=2, value=r["nama_kontraktor"])

    ws4 = wb.create_sheet("Petunjuk")
    ws4.column_dimensions["A"].width = 26
    ws4.column_dimensions["B"].width = 80
    petunjuk = [
        ("PETUNJUK PENGISIAN", ""),
        ("", ""),
        ("Baris contoh", "Baris ke-2 hanya contoh. Hapus atau timpa sebelum diunggah."),
        ("Kolom wajib", "Petak dan Tanggal Penarikan. Baris tanpa keduanya dilewati."),
        ("Petak", "Lihat lembar 'Daftar Petak'. Huruf besar/kecil tidak masalah."),
        ("Blok, Luas, Volume", "Tidak perlu diisi. Diambil dari Rencana Operasional petak."),
        ("Tanggal", "Format YYYY-MM-DD, mis. 2026-09-05. Boleh juga tanggal Excel."),
        ("Kontraktor", "Boleh kode atau nama (lihat lembar 'Daftar Kontraktor'). Bila kosong, ikut Rencana Operasional."),
        ("Data yang sudah ada", "Baris dengan Petak + Tanggal Penarikan yang sama akan DIPERBARUI,"),
        ("", "bukan digandakan."),
    ]
    for i, (a, b) in enumerate(petunjuk, 1):
        ca = ws4.cell(row=i, column=1, value=a)
        ca.font = Font(name="DIN Light", bold=True, size=11 if i == 1 else 10)
        ws4.cell(row=i, column=2, value=b).font = Font(name="DIN Light", size=10)

    buf = io.BytesIO(); wb.save(buf); buf.seek(0)
    return send_file(buf, as_attachment=True,
                     download_name="PUHH_Template_Penarikan_Kayu.xlsx",
                     mimetype="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")


@bp_penarikan.route("/upload", methods=["POST"])
@jwt_required()
@role_required("operator")
def upload_penarikan():
    """Unggah Data Penarikan Kayu dari Excel.

    Blok, luas, dan volume diambil dari Rencana Operasional petak. Baris dengan
    Petak + Tanggal Penarikan yang sama diperbarui, bukan digandakan.
    """
    import datetime as _dt
    import openpyxl

    f = request.files.get("file")
    if not f:
        return jsonify({"error": "File belum dipilih"}), 400
    try:
        wb = openpyxl.load_workbook(f, data_only=True)
    except Exception:
        return jsonify({"error": "File tidak bisa dibaca. Pastikan berformat .xlsx"}), 400

    ws = wb["Penarikan"] if "Penarikan" in wb.sheetnames else wb.active

    judul = {}
    for i, sel in enumerate(ws[1], 1):
        teks = str(sel.value or "").strip().lower()
        for k, label, _, _ in _TARIK_KOLOM:
            if teks == label.lower() or teks == k:
                judul[k] = i
    kurang = [l for k, l, sifat, _ in _TARIK_KOLOM if sifat == "wajib" and k not in judul]
    if kurang:
        return jsonify({"error": "Kolom wajib tidak ditemukan: " + ", ".join(kurang)}), 400

    def _ambil(row, k):
        i = judul.get(k)
        return row[i - 1].value if i and i <= len(row) else None

    def _tgl(v):
        """Terima tanggal Excel maupun teks YYYY-MM-DD / DD-MM-YYYY."""
        if v in (None, ""):
            return None
        if isinstance(v, (_dt.datetime, _dt.date)):
            return v.strftime("%Y-%m-%d")
        t = str(v).strip()[:10]
        for pola in ("%Y-%m-%d", "%d-%m-%Y", "%d/%m/%Y", "%Y/%m/%d"):
            try:
                return _dt.datetime.strptime(t, pola).strftime("%Y-%m-%d")
            except ValueError:
                continue
        return None

    def _int(v):
        try: return int(float(v)) if v not in (None, "") else None
        except (TypeError, ValueError): return None

    from flask_jwt_extended import get_jwt
    created_by = get_jwt().get("username") or get_jwt_identity()

    baru = diperbarui = dilewati = 0
    galat = []
    for no, row in enumerate(ws.iter_rows(min_row=2), start=2):
        petak = str(_ambil(row, "id_petak") or "").strip().upper()
        tgl   = _tgl(_ambil(row, "tanggal"))
        if not petak or not tgl:
            dilewati += 1
            continue
        if petak == "AAB43A" and str(_ambil(row, "keterangan") or "").strip() == "Contoh, hapus baris ini":
            dilewati += 1
            continue

        ren = _rencana_petak(petak, tgl[:4])
        kode_blok = (ren or {}).get("kode_blok")
        if not kode_blok:
            dilewati += 1
            if len(galat) < 10:
                galat.append(f"Baris {no}: petak {petak} belum ada di Rencana Operasional")
            continue

        ktr = _kode_kontraktor(_ambil(row, "kode_kontraktor")
                               or (ren or {}).get("kode_kontraktor"))
        nilai = (kode_blok, _tgl(_ambil(row, "tanggal_tebang")),
                 _int(_ambil(row, "jumlah_tebangan")), _int(_ambil(row, "jumlah_pohon")),
                 (ren or {}).get("luas_ha"), (ren or {}).get("volume_m3"),
                 str(_ambil(row, "no_bap") or "").strip() or None, ktr or None,
                 str(_ambil(row, "keterangan") or "").strip() or None)
        try:
            ada = query("""SELECT id FROM t_penarikan_kayu
                           WHERE UPPER(TRIM(id_petak))=%s AND tanggal=%s""",
                        (petak, tgl), one=True)
            if ada:
                execute("""UPDATE t_penarikan_kayu
                           SET kode_blok=%s, tanggal_tebang=%s, jumlah_tebangan=%s,
                               jumlah_pohon=%s, luas_ha=%s, volume_m3=%s, no_bap=%s,
                               kode_kontraktor=%s, keterangan=%s, updated_at=NOW()
                           WHERE id=%s""", nilai + (ada["id"],))
                diperbarui += 1
            else:
                execute("""INSERT INTO t_penarikan_kayu
                           (id_petak, tanggal, kode_blok, tanggal_tebang, jumlah_tebangan,
                            jumlah_pohon, luas_ha, volume_m3, no_bap, kode_kontraktor,
                            keterangan, created_by)
                           VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)""",
                        (petak, tgl) + nilai + (created_by,))
                baru += 1
        except Exception as e:
            dilewati += 1
            if len(galat) < 10:
                galat.append(f"Baris {no}: {type(e).__name__}")

    return jsonify({"ok": True, "baru": baru, "diperbarui": diperbarui,
                    "dilewati": dilewati, "galat": galat})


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
            ROUND(SUM(l.volume_m3)::numeric, 2) AS volume_m3
        FROM t_lhc l
        LEFT JOIN m_blok_rkt b ON b.kode_blok = l.kode_blok
        WHERE {w}
        GROUP BY l.kode_blok, l.id_petak, b.nama_blok, b.luas_ha
        ORDER BY l.kode_blok, l.id_petak
    """, params)
    return jsonify(rows)


# ── REKAP PENARIKAN & PENGUKURAN per PETAK ────────────────────────────
@bp_penarikan.route("/rekap-pengukuran/belum-klaim", methods=["GET"])
@jwt_required()
def rekap_belum_klaim_export():
    """Excel daftar batang yang BELUM diklaim, satu baris per batang.

    Bentuk kolomnya sama dengan daftar sudah klaim supaya mudah dibandingkan.
    Sumbernya data pengukuran, mengikuti filter di tab Rekap Penarikan &
    Pengukuran (tahun, blok, petak, kelas diameter).
    """
    from services.klaim_excel_service import build_xlsx, JUDUL_BELUM

    tahun     = request.args.get("tahun", "")
    kode_blok = request.args.get("kode_blok", "")
    petak     = request.args.get("petak", "")
    diameter  = request.args.get("diameter", "")

    w = ["p.petak IS NOT NULL",
         "NOT EXISTS (SELECT 1 FROM t_klaim_penarikan k WHERE k.id_kayu = p.id_lhp_kayu)"]
    p = []
    if tahun:
        w.append("EXTRACT(YEAR FROM p.tanggal_pengukuran) = %s"); p.append(int(tahun))
    if kode_blok:
        # nama blok ditulis berbeda-beda, samakan lewat kunci tanpa tanda baca
        w.append("UPPER(REGEXP_REPLACE(p.kode_blok,'[^A-Za-z0-9]','','g'))"
                 " = UPPER(REGEXP_REPLACE(%s,'[^A-Za-z0-9]','','g'))")
        p.append(kode_blok)
    daftar_petak = [x.strip().upper() for x in str(petak or "").split(",") if x.strip()]
    if len(daftar_petak) > 1:
        ph = ",".join(["%s"] * len(daftar_petak))
        w.append(f"UPPER(TRIM(p.petak)) IN ({ph})")
        p.extend(daftar_petak)
    elif daftar_petak:
        w.append("UPPER(TRIM(p.petak)) LIKE %s")
        p.append(f"%{daftar_petak[0]}%")
    kelas = _kelas_dipilih(diameter)
    if kelas:
        ph = ",".join(["%s"] * len(kelas))
        w.append(f"({sql_kelas_expr('p.diameter_rata_cm')}) IN ({ph})")
        p.extend(kelas)

    # No. Pohon disimpan sebagai teks; diambil angkanya saja agar bisa diurut
    # dan diformat sebagai bilangan di Excel.
    rows = query(f"""
        SELECT p.kode_blok, p.petak, p.id_barcode, p.id_kayu, p.jenis,
               NULLIF(REGEXP_REPLACE(COALESCE(p.no_pohon,''),'[^0-9]','','g'),'')::int AS no_pohon,
               p.volume_m3::float AS volume_m3, p.keterangan
        FROM t_lhc_pengukuran p
        WHERE {' AND '.join(w)}
        ORDER BY p.kode_blok, p.petak,
                 NULLIF(REGEXP_REPLACE(COALESCE(p.no_pohon,''),'[^0-9]','','g'),'')::int,
                 p.id_barcode
    """, p) or []

    bagian = ["belum klaim pembayaran"]
    if tahun:        bagian.append("Tahun " + tahun)
    if kode_blok:    bagian.append("Blok " + kode_blok)
    if daftar_petak: bagian.append("Petak " + ", ".join(daftar_petak))
    if kelas:        bagian.append("Diameter " + ", ".join(kelas))

    buf = build_xlsx(rows, " · ".join(bagian), JUDUL_BELUM)
    tgl = datetime.date.today().strftime("%Y%m%d")
    return send_file(io.BytesIO(buf), as_attachment=True,
                     download_name=f"PUHH_Belum_Klaim_Penarikan_{tgl}.xlsx",
                     mimetype="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")


@bp_penarikan.route("/tidak-diukur", methods=["GET"])
@jwt_required()
def tidak_diukur_list():
    """Daftar kayu yang ditarik tetapi tidak diukur."""
    tahun = request.args.get("tahun", "")
    blok  = request.args.get("kode_blok", "")
    petak = request.args.get("petak", "")

    w, p = ["1=1"], []
    if tahun:
        w.append("EXTRACT(YEAR FROM t.tanggal)=%s"); p.append(int(tahun))
    if blok:
        w.append("UPPER(REGEXP_REPLACE(COALESCE(t.kode_blok,''),'[^A-Za-z0-9]','','g'))"
                 " = UPPER(REGEXP_REPLACE(%s,'[^A-Za-z0-9]','','g'))")
        p.append(blok)
    daftar_petak = [x.strip().upper() for x in str(petak or "").split(",") if x.strip()]
    if len(daftar_petak) > 1:
        ph = ",".join(["%s"] * len(daftar_petak))
        w.append(f"UPPER(TRIM(t.id_petak)) IN ({ph})"); p.extend(daftar_petak)
    elif daftar_petak:
        w.append("UPPER(TRIM(t.id_petak)) LIKE %s"); p.append(f"%{daftar_petak[0]}%")

    rows = query(f"""
        SELECT t.id, t.tanggal, t.kode_blok, t.id_petak, t.jenis, t.jumlah,
               t.keterangan, t.created_by
        FROM t_tidak_diukur t
        WHERE {' AND '.join(w)}
        ORDER BY t.tanggal DESC, t.id DESC
    """, p) or []
    tot = query(f"""SELECT COALESCE(SUM(t.jumlah),0)::int n
                    FROM t_tidak_diukur t WHERE {' AND '.join(w)}""", p, one=True)
    return jsonify({"data": rows, "total_pohon": tot["n"]})


@bp_penarikan.route("/tidak-diukur", methods=["POST"])
@jwt_required()
@role_required("operator")
def tidak_diukur_create():
    d = request.get_json() or {}
    petak = str(d.get("id_petak") or "").strip().upper()
    tgl   = (d.get("tanggal") or "").strip()
    if not petak:
        return jsonify({"error": "Petak wajib diisi"}), 400
    if not tgl:
        return jsonify({"error": "Tanggal wajib diisi"}), 400
    try:
        jumlah = int(d.get("jumlah") or 0)
    except (TypeError, ValueError):
        return jsonify({"error": "Jumlah harus angka"}), 400

    # Blok mengikuti Rencana Operasional petak, sama seperti data penarikan.
    ren = _rencana_petak(petak, tgl[:4])
    kode_blok = (d.get("kode_blok") or (ren or {}).get("kode_blok") or "").strip() or None

    from flask_jwt_extended import get_jwt
    dibuat = get_jwt().get("username") or get_jwt_identity()
    r = execute_returning("""
        INSERT INTO t_tidak_diukur
            (tanggal, kode_blok, id_petak, jenis, jumlah, keterangan, created_by)
        VALUES (%s,%s,%s,%s,%s,%s,%s) RETURNING id
    """, (tgl, kode_blok, petak,
          (d.get("jenis") or "").strip() or None, jumlah,
          (d.get("keterangan") or "").strip() or None, dibuat))
    return jsonify({"ok": True, "id": r["id"]}), 201


@bp_penarikan.route("/tidak-diukur/<int:rid>", methods=["PUT"])
@jwt_required()
@role_required("operator")
def tidak_diukur_update(rid):
    d = request.get_json() or {}
    if not query("SELECT 1 FROM t_tidak_diukur WHERE id=%s", (rid,), one=True):
        return jsonify({"error": "Tidak ditemukan"}), 404
    sets, vals = [], []
    for f in ("tanggal", "kode_blok", "id_petak", "jenis", "jumlah", "keterangan"):
        if f in d:
            v = d[f]
            if isinstance(v, str):
                v = v.strip() or None
                if f == "id_petak" and v:
                    v = v.upper()
            if f == "jumlah":
                try:
                    v = int(v or 0)
                except (TypeError, ValueError):
                    return jsonify({"error": "Jumlah harus angka"}), 400
            sets.append(f"{f}=%s"); vals.append(v)
    if not sets:
        return jsonify({"error": "Tidak ada perubahan"}), 400
    sets.append("updated_at=NOW()")
    execute(f"UPDATE t_tidak_diukur SET {','.join(sets)} WHERE id=%s", vals + [rid])
    return jsonify({"ok": True})


@bp_penarikan.route("/tidak-diukur/<int:rid>", methods=["DELETE"])
@jwt_required()
@role_required("operator")
def tidak_diukur_delete(rid):
    n = execute("DELETE FROM t_tidak_diukur WHERE id=%s", (rid,))
    if not n:
        return jsonify({"error": "Tidak ditemukan"}), 404
    return jsonify({"ok": True})


# Kolom template Kayu Tidak Diukur: (kunci, judul, sifat, contoh)
_TDK_KOLOM = [
    ("tanggal",    "Tanggal",          "wajib", "2026-09-05"),
    ("id_petak",   "Petak",            "wajib", "AAB43A"),
    ("jenis",      "Jenis",            "opsi",  "Meranti Merah"),
    ("jumlah",     "Jumlah (Pohon)",   "opsi",  "12"),
    ("keterangan", "Keterangan",       "opsi",  "Contoh, hapus baris ini"),
]


@bp_penarikan.route("/tidak-diukur/template", methods=["GET"])
@jwt_required()
def template_tidak_diukur():
    """Template Excel untuk unggah Kayu Tidak Diukur."""
    from openpyxl import Workbook
    from openpyxl.styles import PatternFill, Font, Alignment, Border, Side
    from openpyxl.utils import get_column_letter

    wb = Workbook()
    ws = wb.active
    ws.title = "Tidak Diukur"

    f_hdr   = PatternFill("solid", fgColor="0D7A6E")
    f_wajib = PatternFill("solid", fgColor="E8F8F6")
    f_opsi  = PatternFill("solid", fgColor="FFF8E7")
    font_h  = Font(name="DIN Light", bold=True, color="FFFFFF", size=11)
    font_c  = Font(name="DIN Light", color="6B7280", size=10, italic=True)
    ctr     = Alignment(horizontal="center", vertical="center", wrap_text=True)
    thin    = Side(style="thin", color="CBD5E1")
    brd     = Border(left=thin, right=thin, top=thin, bottom=thin)

    for i, (_, label, sifat, contoh) in enumerate(_TDK_KOLOM, 1):
        c = ws.cell(row=1, column=i, value=label)
        c.fill, c.font, c.alignment, c.border = f_hdr, font_h, ctr, brd
        e = ws.cell(row=2, column=i, value=contoh)
        e.fill = f_wajib if sifat == "wajib" else f_opsi
        e.font, e.border = font_c, brd
        ws.column_dimensions[get_column_letter(i)].width = max(14, len(label) + 6)
    ws.row_dimensions[1].height = 30
    ws.freeze_panes = "A2"

    # daftar petak & jenis sebagai rujukan pengisian
    ws2 = wb.create_sheet("Daftar Petak")
    ws2.column_dimensions["A"].width = 16
    ws2.column_dimensions["B"].width = 30
    for i, teks in enumerate(("Petak", "Blok (Rencana Operasional)"), 1):
        c = ws2.cell(row=1, column=i, value=teks)
        c.fill, c.font, c.alignment = f_hdr, font_h, ctr
    petak_rows = query("""
        SELECT UPPER(TRIM(petak)) AS petak, MIN(kode_blok) AS kode_blok
        FROM m_rencana_operasional WHERE petak IS NOT NULL
        GROUP BY UPPER(TRIM(petak)) ORDER BY 1
    """) or []
    if not petak_rows:
        petak_rows = query("""
            SELECT petak, MIN(kode_blok) AS kode_blok FROM (
                SELECT UPPER(TRIM(petak)) AS petak, kode_blok
                FROM t_lhc_pengukuran WHERE petak IS NOT NULL AND TRIM(petak) <> ''
                UNION
                SELECT UPPER(TRIM(id_petak)), kode_blok
                FROM t_lhc WHERE id_petak IS NOT NULL AND TRIM(id_petak) <> ''
            ) x GROUP BY petak ORDER BY 1
        """) or []
    for i, r in enumerate(petak_rows, 2):
        ws2.cell(row=i, column=1, value=r["petak"])
        ws2.cell(row=i, column=2, value=r["kode_blok"])

    ws3 = wb.create_sheet("Daftar Jenis")
    ws3.column_dimensions["A"].width = 30
    ws3.column_dimensions["B"].width = 18
    for i, teks in enumerate(("Nama Jenis", "Kelompok"), 1):
        c = ws3.cell(row=1, column=i, value=teks)
        c.fill, c.font, c.alignment = f_hdr, font_h, ctr
    for i, r in enumerate(query("""SELECT nama_jenis, kelompok
                                   FROM m_jenis_kayu ORDER BY 1""") or [], 2):
        ws3.cell(row=i, column=1, value=r["nama_jenis"])
        ws3.cell(row=i, column=2, value=r["kelompok"])

    ws4 = wb.create_sheet("Petunjuk")
    ws4.column_dimensions["A"].width = 26
    ws4.column_dimensions["B"].width = 80
    petunjuk = [
        ("PETUNJUK PENGISIAN", ""),
        ("", ""),
        ("Isi lembar ini", "Kayu yang sudah ditarik tetapi tidak diukur, mis. gerowong,"),
        ("", "banir, bengkok, patah, atau gubal."),
        ("Baris contoh", "Baris ke-2 hanya contoh. Hapus atau timpa sebelum diunggah."),
        ("Kolom wajib", "Tanggal dan Petak. Baris tanpa keduanya dilewati."),
        ("Petak", "Lihat lembar 'Daftar Petak'. Huruf besar/kecil tidak masalah."),
        ("Blok", "Tidak perlu diisi. Diambil dari Rencana Operasional petak."),
        ("Tanggal", "Format YYYY-MM-DD, mis. 2026-09-05. Boleh juga tanggal Excel."),
        ("Jenis", "Lihat lembar 'Daftar Jenis'. Boleh dikosongkan."),
        ("Jumlah", "Jumlah pohon, angka bulat. Kosong dianggap 0."),
        ("Data yang sudah ada", "Baris dengan Tanggal + Petak + Jenis yang sama akan DIPERBARUI,"),
        ("", "bukan digandakan."),
        ("Pengaruh ke rekap", "Angkanya mengisi kolom TIDAK DIUKUR dan mengurangi Balance pada"),
        ("", "Rekapitulasi Penarikan & Pengukuran."),
    ]
    for i, (a, b) in enumerate(petunjuk, 1):
        ca = ws4.cell(row=i, column=1, value=a)
        ca.font = Font(name="DIN Light", bold=True, size=11 if i == 1 else 10)
        ws4.cell(row=i, column=2, value=b).font = Font(name="DIN Light", size=10)

    buf = io.BytesIO(); wb.save(buf); buf.seek(0)
    return send_file(buf, as_attachment=True,
                     download_name="PUHH_Template_Kayu_Tidak_Diukur.xlsx",
                     mimetype="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")


@bp_penarikan.route("/tidak-diukur/upload", methods=["POST"])
@jwt_required()
@role_required("operator")
def upload_tidak_diukur():
    """Unggah Kayu Tidak Diukur dari Excel.

    Blok diambil dari Rencana Operasional petak. Baris dengan Tanggal + Petak +
    Jenis yang sama diperbarui, bukan digandakan.
    """
    import datetime as _dt
    import openpyxl

    f = request.files.get("file")
    if not f:
        return jsonify({"error": "File belum dipilih"}), 400
    try:
        wb = openpyxl.load_workbook(f, data_only=True)
    except Exception:
        return jsonify({"error": "File tidak bisa dibaca. Pastikan berformat .xlsx"}), 400

    ws = wb["Tidak Diukur"] if "Tidak Diukur" in wb.sheetnames else wb.active

    judul = {}
    for i, sel in enumerate(ws[1], 1):
        teks = str(sel.value or "").strip().lower()
        for k, label, _, _ in _TDK_KOLOM:
            if teks == label.lower() or teks == k:
                judul[k] = i
    kurang = [l for k, l, sifat, _ in _TDK_KOLOM if sifat == "wajib" and k not in judul]
    if kurang:
        return jsonify({"error": "Kolom wajib tidak ditemukan: " + ", ".join(kurang)}), 400

    def _ambil(row, k):
        i = judul.get(k)
        return row[i - 1].value if i and i <= len(row) else None

    def _tgl(v):
        """Terima tanggal Excel maupun teks YYYY-MM-DD / DD-MM-YYYY."""
        if v in (None, ""):
            return None
        if isinstance(v, (_dt.datetime, _dt.date)):
            return v.strftime("%Y-%m-%d")
        t = str(v).strip()[:10]
        for pola in ("%Y-%m-%d", "%d-%m-%Y", "%d/%m/%Y", "%Y/%m/%d"):
            try:
                return _dt.datetime.strptime(t, pola).strftime("%Y-%m-%d")
            except ValueError:
                continue
        return None

    def _int(v):
        try: return int(float(v)) if v not in (None, "") else 0
        except (TypeError, ValueError): return 0

    from flask_jwt_extended import get_jwt
    created_by = get_jwt().get("username") or get_jwt_identity()

    baru = diperbarui = dilewati = 0
    galat = []
    for no, row in enumerate(ws.iter_rows(min_row=2), start=2):
        petak = str(_ambil(row, "id_petak") or "").strip().upper()
        tgl   = _tgl(_ambil(row, "tanggal"))
        if not petak or not tgl:
            dilewati += 1
            continue
        ket = str(_ambil(row, "keterangan") or "").strip()
        if petak == "AAB43A" and ket == "Contoh, hapus baris ini":
            dilewati += 1
            continue

        jenis = str(_ambil(row, "jenis") or "").strip() or None
        # Blok mengikuti Rencana Operasional petak; bila belum terdaftar, baris
        # tetap disimpan tanpa blok supaya catatan lapangan tidak hilang.
        kode_blok = (_rencana_petak(petak, tgl[:4]) or {}).get("kode_blok")
        jumlah = _int(_ambil(row, "jumlah"))
        try:
            ada = query("""SELECT id FROM t_tidak_diukur
                           WHERE UPPER(TRIM(id_petak))=%s AND tanggal=%s
                             AND COALESCE(UPPER(TRIM(jenis)),'')=COALESCE(UPPER(TRIM(%s)),'')""",
                        (petak, tgl, jenis), one=True)
            if ada:
                execute("""UPDATE t_tidak_diukur
                           SET kode_blok=%s, jenis=%s, jumlah=%s, keterangan=%s,
                               updated_at=NOW()
                           WHERE id=%s""",
                        (kode_blok, jenis, jumlah, ket or None, ada["id"]))
                diperbarui += 1
            else:
                execute("""INSERT INTO t_tidak_diukur
                           (tanggal, kode_blok, id_petak, jenis, jumlah, keterangan, created_by)
                           VALUES (%s,%s,%s,%s,%s,%s,%s)""",
                        (tgl, kode_blok, petak, jenis, jumlah, ket or None, created_by))
                baru += 1
        except Exception as e:
            dilewati += 1
            if len(galat) < 10:
                galat.append(f"Baris {no}: {type(e).__name__}")

    return jsonify({"ok": True, "baru": baru, "diperbarui": diperbarui,
                    "dilewati": dilewati, "galat": galat})


def _ambil_neraca(kode_blok="", tahun="", petak=""):
    """Neraca per petak: rencana vs LHC vs penarikan vs pengukuran vs tidak diukur.

    Aturan pencocokan:
      * Petak yang dipakai SELALU petak pada data pengukuran.
      * LHC dicocokkan lewat ID Barcode (akhiran potongan .NN dibuang), bukan
        lewat kode petak, karena LHC tidak memakai anak petak.
      * Jumlah pohon & volume rencana diambil dari Rencana Operasional yang
        sudah memuat anak petak.
    """
    w_uk, p_uk = ["p.petak IS NOT NULL", "TRIM(p.petak) <> ''"], []
    w_tr, p_tr = ["t.id_petak IS NOT NULL"], []
    w_td, p_td = ["1=1"], []
    w_rn, p_rn = ["r.petak IS NOT NULL"], []

    if tahun:
        w_uk.append("EXTRACT(YEAR FROM p.tanggal_pengukuran) = %s"); p_uk.append(int(tahun))
        w_tr.append("EXTRACT(YEAR FROM t.tanggal) = %s");            p_tr.append(int(tahun))
        w_td.append("EXTRACT(YEAR FROM t.tanggal) = %s");            p_td.append(int(tahun))
        w_rn.append("r.tahun = %s");                                 p_rn.append(int(tahun))
    daftar = [x.strip().upper() for x in str(petak or "").split(",") if x.strip()]
    if daftar:
        ph = ",".join(["%s"] * len(daftar))
        w_uk.append("UPPER(TRIM(p.petak)) IN (" + ph + ")");    p_uk.extend(daftar)
        w_tr.append("UPPER(TRIM(t.id_petak)) IN (" + ph + ")"); p_tr.extend(daftar)

    w_luar, p_luar = "", []
    if kode_blok:
        w_luar = ("WHERE UPPER(REGEXP_REPLACE(COALESCE(uk.kode_blok, tr.kode_blok),"
                  "'[^A-Za-z0-9]','','g'))"
                  " = UPPER(REGEXP_REPLACE(%s,'[^A-Za-z0-9]','','g'))")
        p_luar.append(kode_blok)

    rows = query(f"""
        WITH uk AS (
            SELECT UPPER(TRIM(p.petak))   AS petak_key,
                   MAX(TRIM(p.petak))     AS petak,
                   MAX(p.kode_blok)       AS kode_blok,
                   COUNT(*)::int          AS ukur_batang,
                   COUNT(DISTINCT REGEXP_REPLACE(p.id_barcode,'[.][0-9]+$',''))::int
                                          AS ukur_pohon,
                   COUNT(*) FILTER (WHERE p.id_barcode ~ '[.][0-9]+$')::int AS potongan,
                   ROUND(SUM(p.volume_m3)::numeric,2)::float AS ukur_vol,
                   COUNT(*) FILTER (
                       WHERE EXISTS (SELECT 1 FROM t_klaim_penarikan k
                                     WHERE k.id_kayu = p.id_lhp_kayu))::int AS klaim_batang,
                   ROUND(COALESCE(SUM(p.volume_m3) FILTER (
                       WHERE EXISTS (SELECT 1 FROM t_klaim_penarikan k
                                     WHERE k.id_kayu = p.id_lhp_kayu)),0)::numeric,2)::float
                                          AS klaim_vol
            FROM t_lhc_pengukuran p
            WHERE {' AND '.join(w_uk)}
            GROUP BY 1
        ),
        lhcx AS (
            -- Satu baris per pohon terukur supaya volume LHC tidak berlipat
            -- untuk pohon yang dibucking menjadi beberapa batang.
            SELECT pb.petak_key,
                   COUNT(*) FILTER (WHERE l.id_barcode IS NOT NULL)::int AS lhc_pohon,
                   ROUND(COALESCE(SUM(l.volume_m3),0)::numeric,2)::float AS lhc_vol,
                   COUNT(*) FILTER (WHERE l.id_barcode IS NULL)::int     AS tanpa_lhc
            FROM (
                SELECT DISTINCT UPPER(TRIM(p.petak)) AS petak_key,
                       REGEXP_REPLACE(p.id_barcode,'[.][0-9]+$','') AS base
                FROM t_lhc_pengukuran p
                WHERE {' AND '.join(w_uk)}
            ) pb
            LEFT JOIN t_lhc l ON l.id_barcode = pb.base
            GROUP BY 1
        ),
        ren AS (
            SELECT UPPER(TRIM(r.petak))  AS petak_key,
                   SUM(r.pohon)::int     AS ren_pohon,
                   ROUND(COALESCE(SUM(r.volume_m3),0)::numeric,2)::float AS ren_vol,
                   ROUND(COALESCE(SUM(r.luas_ha),0)::numeric,2)::float   AS luas_ha
            FROM m_rencana_operasional r
            WHERE {' AND '.join(w_rn)}
            GROUP BY 1
        ),
        tr AS (
            SELECT UPPER(TRIM(t.id_petak)) AS petak_key,
                   MAX(TRIM(t.id_petak))   AS petak_tarik,
                   MAX(t.kode_blok)        AS kode_blok,
                   SUM(t.jumlah_pohon)::int    AS tarik_pohon,
                   SUM(t.jumlah_tebangan)::int AS tebang_pohon
            FROM t_penarikan_kayu t
            WHERE {' AND '.join(w_tr)}
            GROUP BY 1
        ),
        tdk AS (
            SELECT UPPER(TRIM(t.id_petak)) AS petak_key,
                   SUM(t.jumlah)::int      AS tdk_pohon
            FROM t_tidak_diukur t
            WHERE {' AND '.join(w_td)}
            GROUP BY 1
        )
        SELECT COALESCE(uk.kode_blok, tr.kode_blok)     AS kode_blok,
               COALESCE(uk.petak, tr.petak_tarik)       AS petak,
               ren.luas_ha, ren.ren_pohon, ren.ren_vol,
               COALESCE(lhcx.lhc_pohon,0)               AS lhc_pohon,
               COALESCE(lhcx.lhc_vol,0)::float          AS lhc_vol,
               COALESCE(lhcx.tanpa_lhc,0)               AS tanpa_lhc,
               tr.tebang_pohon, tr.tarik_pohon,
               COALESCE(uk.ukur_batang,0)               AS ukur_batang,
               COALESCE(uk.ukur_pohon,0)                AS ukur_pohon,
               COALESCE(uk.potongan,0)                  AS potongan,
               COALESCE(uk.ukur_vol,0)::float           AS ukur_vol,
               COALESCE(tdk.tdk_pohon,0)                AS tdk_pohon,
               COALESCE(uk.klaim_batang,0)              AS klaim_batang,
               COALESCE(uk.klaim_vol,0)::float          AS klaim_vol,
               (COALESCE(uk.ukur_batang,0) - COALESCE(uk.klaim_batang,0)) AS belum_batang,
               ROUND((COALESCE(uk.ukur_vol,0) - COALESCE(uk.klaim_vol,0))::numeric,2)::float
                                                        AS belum_vol
        FROM uk
        FULL OUTER JOIN tr   ON tr.petak_key   = uk.petak_key
        LEFT JOIN lhcx       ON lhcx.petak_key = uk.petak_key
        LEFT JOIN ren        ON ren.petak_key  = COALESCE(uk.petak_key, tr.petak_key)
        LEFT JOIN tdk        ON tdk.petak_key  = COALESCE(uk.petak_key, tr.petak_key)
        {w_luar}
        ORDER BY 1, 2
    """, p_uk + p_uk + p_rn + p_tr + p_td + p_luar) or []

    for r in rows:
        _nilai_selisih(r)

    kunci = ("luas_ha", "ren_pohon", "ren_vol", "lhc_pohon", "lhc_vol",
             "tebang_pohon", "tarik_pohon", "ukur_batang", "ukur_pohon",
             "potongan", "ukur_vol", "tdk_pohon", "klaim_batang",
             "klaim_vol", "belum_batang", "belum_vol")
    total = {k: round(sum(r[k] or 0 for r in rows), 2) for k in kunci}
    total["petak"] = len(rows)
    return {"rows": rows, "total": total}


def _nilai_selisih(r):
    """Tambahkan kolom selisih dan rambu status pada satu baris neraca."""
    tarik = r.get("tarik_pohon")
    ukur  = r.get("ukur_pohon") or 0
    tdk   = r.get("tdk_pohon") or 0
    ren_p = r.get("ren_pohon")
    ren_v = r.get("ren_vol") or 0

    # Pohon ditarik yang belum berkas sebagai batang terukur maupun sebagai
    # catatan kayu tidak diukur.
    r["selisih_lapangan"] = None if tarik is None else tarik - ukur - tdk
    r["selisih_tebang"]   = (None if tarik is None or r.get("tebang_pohon") is None
                             else tarik - r["tebang_pohon"])
    r["selisih_rencana"]  = None if (tarik is None or ren_p is None) else tarik - ren_p
    r["selisih_ukur_ren"] = None if ren_p is None else ukur - ren_p
    r["persen_vol"]       = (round((r.get("ukur_vol") or 0) / ren_v * 100, 1)
                             if ren_v else None)

    if ukur == 0 and not tarik and not tdk:
        r["status"] = "BELUM MULAI"    # petak belum ditarik maupun diukur
    elif (r["selisih_rencana"] is not None and r["selisih_rencana"] > 0) or \
         (r["selisih_ukur_ren"] is not None and r["selisih_ukur_ren"] > 0):
        r["status"] = "LEBIH"          # melampaui rencana operasional
    elif ren_p is None:
        r["status"] = "DATA KURANG"    # rencana operasional petak ini belum ada
    elif r["selisih_lapangan"] not in (None, 0):
        r["status"] = "PERIKSA"        # penarikan dan pengukuran belum imbang
    else:
        r["status"] = "OK"


@bp_penarikan.route("/neraca", methods=["GET"])
@jwt_required()
def neraca():
    """Neraca petak: rencana, LHC, penarikan, pengukuran, tidak diukur, klaim."""
    return jsonify(_ambil_neraca(request.args.get("kode_blok", ""),
                                 request.args.get("tahun", ""),
                                 request.args.get("petak", "")))


@bp_penarikan.route("/neraca/download", methods=["GET"])
@jwt_required()
def neraca_download():
    """Excel neraca petak, satu sheet, dengan kolom selisih sebagai rumus."""
    from services.neraca_excel_service import build_xlsx

    tahun = request.args.get("tahun", "")
    blok  = request.args.get("kode_blok", "")
    petak = request.args.get("petak", "")
    stat  = (request.args.get("status") or "").upper()

    data = _ambil_neraca(blok, tahun, petak)
    rows = data["rows"]
    if stat:
        rows = [r for r in rows if r.get("status") == stat]

    bagian = []
    if tahun: bagian.append("Tahun " + tahun)
    if blok:  bagian.append("Blok " + blok)
    if petak: bagian.append("Petak " + petak)
    if stat:  bagian.append("Status " + stat)

    buf = build_xlsx(rows, data["total"], " · ".join(bagian))
    tgl = datetime.date.today().strftime("%Y%m%d")
    return send_file(io.BytesIO(buf), as_attachment=True,
                     download_name=f"PUHH_Neraca_Petak_{tgl}.xlsx",
                     mimetype="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")


def _filter_blok(kolom, kode_blok):
    """Klausa pencocokan blok tanpa peduli tanda baca; kembalikan (sql, params)."""
    if not kode_blok:
        return "", []
    return (f"UPPER(REGEXP_REPLACE(COALESCE({kolom},''),'[^A-Za-z0-9]','','g'))"
            " = UPPER(REGEXP_REPLACE(%s,'[^A-Za-z0-9]','','g'))", [kode_blok])


@bp_penarikan.route("/klaim/tracking", methods=["GET"])
@jwt_required()
def klaim_tracking():
    """Pelacakan klaim: per periode, umur kayu belum klaim, dan per kontraktor.

    Sisa belum klaim tiap periode dihitung dari total batang terukur dikurangi
    klaim kumulatif, sehingga selalu sejalan dengan rekap: yang belum klaim
    adalah total pengukuran dikurangi yang sudah diklaim.
    """
    tahun = request.args.get("tahun", "")
    blok  = request.args.get("kode_blok", "")

    # ── total batang terukur dalam cakupan filter ──────────────────────
    w_uk, p_uk = ["1=1"], []
    if tahun:
        w_uk.append("EXTRACT(YEAR FROM p.tanggal_pengukuran) = %s"); p_uk.append(int(tahun))
    kb, pb = _filter_blok("p.kode_blok", blok)
    if kb:
        w_uk.append(kb); p_uk.extend(pb)
    tot = query(f"""SELECT COUNT(*)::int AS batang,
                           ROUND(COALESCE(SUM(p.volume_m3),0)::numeric,2)::float AS volume
                    FROM t_lhc_pengukuran p WHERE {' AND '.join(w_uk)}""",
                p_uk, one=True) or {"batang": 0, "volume": 0}

    # ── klaim per periode ──────────────────────────────────────────────
    w_k, p_k = ["k.periode_klaim IS NOT NULL"], []
    if tahun:
        w_k.append("LEFT(k.periode_klaim,4) = %s"); p_k.append(str(tahun))
    kb, pb = _filter_blok("k.kode_blok", blok)
    if kb:
        w_k.append(kb); p_k.extend(pb)

    periode = query(f"""
        SELECT k.periode_klaim                                    AS periode,
               COUNT(*)::int                                      AS batang,
               ROUND(COALESCE(SUM(k.volume_m3),0)::numeric,2)::float AS volume,
               COUNT(DISTINCT k.petak)::int                       AS petak,
               STRING_AGG(DISTINCT NULLIF(TRIM(k.no_tagihan),''), ', ') AS no_tagihan,
               MIN(k.tanggal_klaim)                               AS tgl_awal,
               MAX(k.tanggal_klaim)                               AS tgl_akhir
        FROM t_klaim_penarikan k
        WHERE {' AND '.join(w_k)}
        GROUP BY 1 ORDER BY 1
    """, p_k) or []

    # kumulatif + sisa belum klaim di akhir tiap periode
    kum_b = kum_v = 0.0
    for r in periode:
        kum_b += r["batang"]; kum_v += r["volume"]
        r["kumulatif_batang"] = int(kum_b)
        r["kumulatif_volume"] = round(kum_v, 2)
        r["sisa_batang"]      = int((tot["batang"] or 0) - kum_b)
        r["sisa_volume"]      = round((tot["volume"] or 0) - kum_v, 2)

    # ── umur kayu yang belum diklaim ───────────────────────────────────
    umur = query(f"""
        SELECT CASE
                 WHEN p.tanggal_pengukuran IS NULL THEN 'Tanpa tanggal'
                 WHEN NOW()::date - p.tanggal_pengukuran <= 30  THEN '0-30 hari'
                 WHEN NOW()::date - p.tanggal_pengukuran <= 60  THEN '31-60 hari'
                 WHEN NOW()::date - p.tanggal_pengukuran <= 90  THEN '61-90 hari'
                 ELSE 'Lebih dari 90 hari'
               END                                                AS kelompok,
               COUNT(*)::int                                      AS batang,
               ROUND(COALESCE(SUM(p.volume_m3),0)::numeric,2)::float AS volume,
               MIN(p.tanggal_pengukuran)                          AS tertua
        FROM t_lhc_pengukuran p
        WHERE {' AND '.join(w_uk)}
          AND NOT EXISTS (SELECT 1 FROM t_klaim_penarikan k
                          WHERE k.id_kayu = p.id_lhp_kayu)
        GROUP BY 1
    """, p_uk) or []
    urut = {"0-30 hari": 1, "31-60 hari": 2, "61-90 hari": 3,
            "Lebih dari 90 hari": 4, "Tanpa tanggal": 5}
    umur.sort(key=lambda x: urut.get(x["kelompok"], 9))

    # ── per kontraktor ─────────────────────────────────────────────────
    kontraktor = query(f"""
        SELECT COALESCE(NULLIF(TRIM(k.kontraktor),''),'(tanpa kontraktor)') AS kontraktor,
               COUNT(*)::int                                      AS batang,
               ROUND(COALESCE(SUM(k.volume_m3),0)::numeric,2)::float AS volume,
               COUNT(DISTINCT k.periode_klaim)::int                AS periode
        FROM t_klaim_penarikan k
        WHERE {' AND '.join(w_k)}
        GROUP BY 1 ORDER BY 2 DESC
    """, p_k) or []

    sudah_b = sum(r["batang"] for r in periode)
    sudah_v = round(sum(r["volume"] for r in periode), 2)
    return jsonify({
        "periode": periode,
        "umur": umur,
        "kontraktor": kontraktor,
        "total": {
            "ukur_batang":  tot["batang"],
            "ukur_volume":  tot["volume"],
            "klaim_batang": sudah_b,
            "klaim_volume": sudah_v,
            "belum_batang": (tot["batang"] or 0) - sudah_b,
            "belum_volume": round((tot["volume"] or 0) - sudah_v, 2),
        },
    })


@bp_penarikan.route("/kelas-diameter", methods=["GET"])
@jwt_required()
def kelas_diameter():
    """Daftar kelas diameter, satu sumber dengan utils.diameter."""
    return jsonify(list(KELAS_ORDER))


@bp_penarikan.route("/petak-rencana", methods=["GET"])
@jwt_required()
def petak_rencana():
    """Daftar petak untuk filter, diambil dari Rencana Operasional.

    Bila master Rencana Operasional masih kosong, daftar diambil dari petak yang
    benar-benar ada datanya (pengukuran + inventarisasi LHC) supaya filter tetap
    bisa dipakai; field `sumber` memberi tahu asalnya.
    """
    tahun     = request.args.get("tahun", "")
    kode_blok = request.args.get("kode_blok", "")

    w, p = ["petak IS NOT NULL", "TRIM(petak) <> ''"], []
    if tahun:
        w.append("tahun = %s"); p.append(int(tahun))
    if kode_blok:
        w.append("UPPER(REGEXP_REPLACE(kode_blok,'[^A-Za-z0-9]','','g'))"
                 " = UPPER(REGEXP_REPLACE(%s,'[^A-Za-z0-9]','','g'))")
        p.append(kode_blok)
    rows = query(f"""
        SELECT UPPER(TRIM(petak)) AS petak, MIN(kode_blok) AS kode_blok
        FROM m_rencana_operasional
        WHERE {' AND '.join(w)}
        GROUP BY UPPER(TRIM(petak))
        ORDER BY 1
    """, p) or []
    if rows:
        return jsonify({"sumber": "rencana_operasional", "rows": rows})

    # cadangan: petak yang ada datanya
    w2, p2 = [], []
    if kode_blok:
        w2.append("UPPER(REGEXP_REPLACE(kode_blok,'[^A-Za-z0-9]','','g'))"
                  " = UPPER(REGEXP_REPLACE(%s,'[^A-Za-z0-9]','','g'))")
        p2.append(kode_blok)
    w2s = ("WHERE " + " AND ".join(w2)) if w2 else ""
    # Satu petak cukup muncul sekali walau nama bloknya ditulis berbeda-beda
    # antar tabel; blok yang ditampilkan diambil salah satu (urut abjad).
    rows = query(f"""
        SELECT UPPER(petak) AS petak, MIN(kode_blok) AS kode_blok
        FROM (
            SELECT kode_blok, TRIM(petak) AS petak
            FROM t_lhc_pengukuran WHERE petak IS NOT NULL AND TRIM(petak) <> ''
            UNION
            SELECT kode_blok, TRIM(id_petak)
            FROM t_lhc WHERE id_petak IS NOT NULL AND TRIM(id_petak) <> ''
        ) x
        {w2s}
        GROUP BY UPPER(petak)
        ORDER BY 1
    """, p2) or []
    return jsonify({"sumber": "data_lapangan", "rows": rows})


def _kode_kontraktor(teks):
    """Terima kode (KTR-001) maupun nama kontraktor, kembalikan kodenya.

    Rencana Operasional kadang diisi nama, sedangkan kolom kontraktor di
    t_penarikan_kayu hanya memuat 20 karakter, jadi nilainya dipetakan ke kode.
    """
    t = str(teks or "").strip()
    if not t:
        return None
    r = query("""SELECT kode_kontraktor FROM m_kontraktor
                 WHERE UPPER(TRIM(kode_kontraktor)) = UPPER(%s)
                    OR UPPER(TRIM(nama_kontraktor))  = UPPER(%s)
                 LIMIT 1""", (t, t), one=True)
    return r["kode_kontraktor"] if r else t[:20].upper()


def _rencana_petak(petak, tahun=None, kode_blok=""):
    """Rencana Operasional untuk sebuah petak (blok, luas, pohon, volume).

    Dipakai untuk mengisi sendiri kolom yang tidak diketik operator. Bila
    tahun tidak diberikan, dipakai rencana terbaru untuk petak tersebut.
    """
    if not petak:
        return None
    w, p = ["UPPER(TRIM(petak)) = UPPER(TRIM(%s))"], [petak]
    if tahun:
        w.append("tahun = %s"); p.append(int(tahun))
    if kode_blok:
        w.append("UPPER(REGEXP_REPLACE(kode_blok,'[^A-Za-z0-9]','','g'))"
                 " = UPPER(REGEXP_REPLACE(%s,'[^A-Za-z0-9]','','g'))")
        p.append(kode_blok)
    return query(f"""
        SELECT r.tahun, r.kode_blok, r.petak, r.luas_ha::float AS luas_ha,
               r.pohon, r.volume_m3::float AS volume_m3,
               r.bulan_penebangan, r.bulan_pengukuran, r.bulan_lhp,
               r.kode_kontraktor, k.nama_kontraktor
        FROM m_rencana_operasional r
        LEFT JOIN m_kontraktor k ON k.kode_kontraktor = r.kode_kontraktor
        WHERE {' AND '.join(w).replace('petak', 'r.petak').replace('tahun', 'r.tahun').replace('kode_blok', 'r.kode_blok')}
        ORDER BY r.tahun DESC LIMIT 1
    """, p, one=True)


@bp_penarikan.route("/rencana-petak", methods=["GET"])
@jwt_required()
def rencana_petak():
    """Detail Rencana Operasional sebuah petak, untuk mengisi form penarikan."""
    r = _rencana_petak(request.args.get("petak", ""),
                       request.args.get("tahun") or None,
                       request.args.get("kode_blok", ""))
    if not r:
        return jsonify({"ada": False})
    return jsonify({"ada": True, **r})


def _ambil_rekap(kode_blok="", tahun="", petak="", klaim="", diameter=""):
    """Rekapitulasi Penarikan & Pengukuran Kayu Bulat per petak.

    Kolom mengikuti berkas lapangan "Penarikan dan Pengukuran":
        Laporan Penarikan (Pohon) | Hasil Pengukuran (Batang, Volume)
        Bucking (Batang) | Tidak Diukur (Pohon, Ket.) | Balance | Keterangan

    Balance = Penarikan - (Batang ukur - Bucking) - Tidak Diukur, karena satu
    pohon yang dibucking tercatat sebagai beberapa batang saat pengukuran.

    Kolom klaim dipecah menjadi Sudah dan Belum, keduanya dihitung dari baris
    pengukuran yang sama sehingga jumlahnya selalu sama dengan total pengukuran.
    Bila tampilan disaring menurut status klaim, Laporan Penarikan dikurangi
    bagian yang tidak ikut tampil supaya Balance tetap sebanding.
    Kolom penarikan dibiarkan kosong bila datanya belum diinput, tetapi balance
    tetap dihitung (penarikan dianggap 0) supaya angkanya sama persis dengan
    rumus =C-(D-F)-G pada file Excel.

    "Tidak Diukur" belum punya tempat penyimpanan sendiri, jadi selalu kosong
    sampai kolomnya disediakan.
    """
    w_uk, p_uk = ["p.petak IS NOT NULL"], []
    if kode_blok:
        w_uk.append("p.kode_blok = %s"); p_uk.append(kode_blok)
    if tahun:
        w_uk.append("EXTRACT(YEAR FROM p.tanggal_pengukuran) = %s"); p_uk.append(int(tahun))

    # Syarat dasar: hanya cakupan blok & tahun, TANPA filter kelas diameter dan
    # status klaim. Dipakai CTE `kls` sebagai pembanding "seluruh isi petak",
    # sehingga bisa diketahui berapa pohon yang tidak ikut tampil.
    w_uk_all, p_uk_all = list(w_uk), list(p_uk)

    # Kelas diameter menyaring baris pengukuran; bucking ikut menyesuaikan
    # karena dihitung dari baris yang sama.
    kelas = _kelas_dipilih(diameter)
    # Dipakai dua kali: menyaring baris pengukuran (w_uk) dan menandai baris
    # pada CTE `kls` supaya kolom Sudah/Belum ikut kelas yang dipilih.
    cond_dia, p_dia = "TRUE", []
    if kelas:
        ph = ",".join(["%s"] * len(kelas))
        cond_dia = f"({sql_kelas_expr('p.diameter_rata_cm')}) IN ({ph})"
        p_dia = list(kelas)
        w_uk.append(cond_dia)
        p_uk.extend(kelas)

    # Filter tahun berlaku juga untuk catatan kayu tidak diukur.
    w_td, p_td = ["1=1"], []
    if tahun:
        w_td.append("EXTRACT(YEAR FROM t.tanggal) = %s"); p_td.append(int(tahun))

    w_tr, p_tr = ["t.id_petak IS NOT NULL"], []
    if tahun:
        w_tr.append("EXTRACT(YEAR FROM t.tanggal) = %s"); p_tr.append(int(tahun))

    # Filter blok diterapkan lagi di hasil akhir supaya baris yang hanya punya
    # data penarikan (belum diukur) ikut tersaring; penamaan blok di
    # t_penarikan_kayu belum tentu sama persis dengan di pengukuran.
    w_luar, p_luar, syarat = "", [], []
    daftar_petak = [x.strip() for x in str(petak or "").split(",") if x.strip()]
    if len(daftar_petak) > 1:
        # beberapa petak dicentang -> cocok persis
        ph = ",".join(["%s"] * len(daftar_petak))
        syarat.append("UPPER(COALESCE(uk.petak, tr.petak_tarik, lhc.petak_lhc))"
                      f" IN ({ph})")
        p_luar.extend(x.upper() for x in daftar_petak)
    elif daftar_petak:
        # satu nilai -> cocok sebagian, biar ketik "C29" dapat C29A..C29E
        syarat.append("UPPER(COALESCE(uk.petak, tr.petak_tarik, lhc.petak_lhc))"
                      " LIKE UPPER(%s)")
        p_luar.append(f"%{daftar_petak[0]}%")
    # Filter klaim menyaring BARIS PENGUKURAN, bukan sekadar petaknya, supaya
    # Batang/Volume/Bucking yang tampil hanya yang sesuai status klaim.
    kl = str(klaim or "").lower()
    sudah_diklaim = ("EXISTS (SELECT 1 FROM t_klaim_penarikan k"
                     " WHERE k.id_kayu = p.id_lhp_kayu)")
    if kl == "sudah":
        w_uk.append(sudah_diklaim)
    elif kl == "belum":
        w_uk.append("NOT " + sudah_diklaim)
    if kl in ("sudah", "belum") or kelas:
        # hanya petak yang masih punya batang dalam cakupan filter
        syarat.append("uk.petak_key IS NOT NULL")
    if kode_blok:
        syarat.append("UPPER(REGEXP_REPLACE(COALESCE(uk.kode_blok, tr.kode_blok_tarik,"
                      " lhc.kode_blok_lhc),'[^A-Za-z0-9]','','g'))"
                      " = UPPER(REGEXP_REPLACE(%s,'[^A-Za-z0-9]','','g'))")
        p_luar.append(kode_blok)
    if syarat:
        w_luar = "WHERE " + " AND ".join(syarat)

    # Petak dicocokkan lewat kode petak yang dinormalkan; nama blok pada
    # t_penarikan_kayu belum tentu sama persis dengan di pengukuran.
    # Bila difilter, tiap baris memang hanya memuat batang berstatus itu.
    ekspr_status = ("'SUDAH'::text" if kl == "sudah"
                    else "'BELUM'::text" if kl == "belum"
                    else "CASE WHEN COALESCE(uk.klaim_batang,0) > 0"
                         " THEN 'SUDAH' ELSE 'BELUM' END")

    # Laporan Penarikan SELALU utuh, tidak pernah dikurangi mengikuti filter:
    # angkanya catatan lapangan per petak dan tidak punya rincian kelas diameter
    # maupun status klaim. Yang sudah ditagihkan dan sisanya dibaca dari kolom
    # klaim di sebelahnya, begitu pula pada sisi pengukuran.
    ekspr_tarik = "tr.tarik_pohon"


    rows = query(f"""
        WITH uk AS (
            -- Bucking dihitung dari data pengukuran itu sendiri: barcode potongan
            -- berakhiran titik + nomor urut (mis. ...0796370.2), bukan dari t_bucking.
            SELECT UPPER(TRIM(p.petak))          AS petak_key,
                   MAX(p.kode_blok)              AS kode_blok,
                   MAX(TRIM(p.petak))            AS petak,
                   COUNT(*)::int                 AS ukur_batang,
                   -- Satu pohon yang dibucking muncul sebagai beberapa baris
                   -- berakhiran .NN. Pohon setara = barcode induk yang unik,
                   -- bukan (batang - potongan) yang menghitungnya terlalu sedikit.
                   COUNT(DISTINCT REGEXP_REPLACE(p.id_barcode,'[.][0-9]+$',''))::int
                                                 AS ukur_pohon,
                   ROUND(SUM(p.volume_m3)::numeric, 2)::float AS ukur_volume,
                   COUNT(*) FILTER (WHERE p.id_barcode ~ '[.][0-9]+$')::int AS bucking_batang,
                   COUNT(*) FILTER (
                       WHERE EXISTS (SELECT 1 FROM t_klaim_penarikan k
                                     WHERE k.id_kayu = p.id_lhp_kayu))::int AS klaim_batang,
                   ROUND(COALESCE(SUM(p.volume_m3) FILTER (
                       WHERE EXISTS (SELECT 1 FROM t_klaim_penarikan k
                                     WHERE k.id_kayu = p.id_lhp_kayu)), 0)::numeric,
                         2)::float AS klaim_volume
            FROM t_lhc_pengukuran p
            WHERE {' AND '.join(w_uk)}
            GROUP BY 1
        ),
        klm AS (
            -- Klaim pembayaran dicatat per batang; di sini dihitung per petak.
            SELECT UPPER(TRIM(petak)) AS petak_key,
                   COUNT(*)::int AS klaim_batang,
                   ROUND(COALESCE(SUM(volume_m3),0)::numeric,2)::float AS klaim_volume,
                   MAX(tanggal_klaim) AS klaim_terakhir
            FROM t_klaim_penarikan
            WHERE petak IS NOT NULL AND TRIM(petak) <> ''
            GROUP BY 1
        ),
        blok AS (
            -- Nama blok ditulis berbeda-beda antar tabel (mis. "RKT-2024" vs
            -- "RKT 2024"). Disatukan lewat kunci tanpa tanda baca, label
            -- kanoniknya diambil dari pengukuran lebih dulu, lalu LHC, lalu
            -- penarikan. Perbedaan yang bukan sekadar tanda baca dibiarkan apa
            -- adanya supaya tidak menggabungkan blok yang memang berbeda.
            SELECT k, (ARRAY_AGG(label ORDER BY prioritas, label))[1] AS label
            FROM (
                SELECT UPPER(REGEXP_REPLACE(kode_blok,'[^A-Za-z0-9]','','g')) AS k,
                       kode_blok AS label, 1 AS prioritas
                FROM t_lhc_pengukuran WHERE kode_blok IS NOT NULL
                UNION ALL
                SELECT UPPER(REGEXP_REPLACE(kode_blok,'[^A-Za-z0-9]','','g')),
                       kode_blok, 2 FROM t_lhc WHERE kode_blok IS NOT NULL
                UNION ALL
                SELECT UPPER(REGEXP_REPLACE(kode_blok,'[^A-Za-z0-9]','','g')),
                       kode_blok, 3 FROM t_penarikan_kayu WHERE kode_blok IS NOT NULL
            ) z GROUP BY k
        ),
        lhc AS (
            -- Petak yang sudah ada di inventarisasi tapi belum diukur sama sekali
            SELECT UPPER(TRIM(l.id_petak)) AS petak_key,
                   MAX(l.kode_blok)        AS kode_blok_lhc,
                   MAX(TRIM(l.id_petak))   AS petak_lhc
            FROM t_lhc l
            WHERE l.id_petak IS NOT NULL
            GROUP BY 1
        ),
        tr AS (
            SELECT UPPER(TRIM(t.id_petak)) AS petak_key,
                   MAX(t.kode_blok)        AS kode_blok_tarik,
                   MAX(TRIM(t.id_petak))   AS petak_tarik,
                   SUM(t.jumlah_pohon)::int AS tarik_pohon,
                   STRING_AGG(NULLIF(TRIM(t.keterangan),''), ' | ') AS keterangan
            FROM t_penarikan_kayu t
            WHERE {' AND '.join(w_tr)}
            GROUP BY 1
        ),
        kls AS (
            -- Sudah & belum klaim per petak. Keduanya TIDAK terpengaruh filter
            -- status klaim -- supaya angka tagihan tetap utuh -- tetapi tetap
            -- mengikuti kelas diameter yang dipilih.
            --
            -- pohon_semua sengaja dihitung atas seluruh isi petak (tanpa kelas
            -- diameter) karena dipakai mencari pohon yang TIDAK ikut tampil.
            SELECT z.petak_key,
                   COUNT(*) FILTER (WHERE z.dlm AND z.sudah)::int     AS sudah_batang,
                   ROUND(COALESCE(SUM(z.volume_m3) FILTER (
                       WHERE z.dlm AND z.sudah),0)::numeric,2)::float AS sudah_volume,
                   COUNT(*) FILTER (WHERE z.dlm AND NOT z.sudah)::int AS belum_batang,
                   ROUND(COALESCE(SUM(z.volume_m3) FILTER (
                       WHERE z.dlm AND NOT z.sudah),0)::numeric,2)::float AS belum_volume,
                   COUNT(DISTINCT z.base) FILTER (WHERE z.dlm AND z.sudah)::int
                                                                      AS sudah_pohon,
                   COUNT(DISTINCT z.base)::int                        AS pohon_semua
            FROM (
                SELECT UPPER(TRIM(p.petak))                       AS petak_key,
                       REGEXP_REPLACE(p.id_barcode,'[.][0-9]+$','') AS base,
                       p.volume_m3,
                       {sudah_diklaim}                            AS sudah,
                       ({cond_dia})                               AS dlm
                FROM t_lhc_pengukuran p
                WHERE {' AND '.join(w_uk_all)}
            ) z
            GROUP BY 1
        ),
        tdk AS (
            -- Kayu ditarik tetapi tidak diukur, dicatat terpisah per petak.
            SELECT UPPER(TRIM(t.id_petak)) AS petak_key,
                   SUM(t.jumlah)::int      AS tidak_diukur_pohon,
                   STRING_AGG(DISTINCT NULLIF(TRIM(t.keterangan),''), ', ')
                                           AS tidak_diukur_ket
            FROM t_tidak_diukur t
            WHERE {' AND '.join(w_td)}
            GROUP BY 1
        )
        SELECT
            COALESCE(blok.label,
                     uk.kode_blok, tr.kode_blok_tarik, lhc.kode_blok_lhc) AS kode_blok,
            COALESCE(uk.petak, tr.petak_tarik, lhc.petak_lhc)             AS petak,
            ({ekspr_tarik})::int                       AS tarik_pohon,
            COALESCE(uk.ukur_batang, 0)                AS ukur_batang,
            COALESCE(uk.ukur_volume, 0)::float         AS ukur_volume,
            COALESCE(uk.bucking_batang, 0)             AS bucking_batang,
            COALESCE(tdk.tidak_diukur_pohon, 0)        AS tidak_diukur_pohon,
            tdk.tidak_diukur_ket,
            (COALESCE(({ekspr_tarik}),0)
                - (COALESCE(uk.ukur_batang,0) - COALESCE(uk.bucking_batang,0))
                - COALESCE(tdk.tidak_diukur_pohon,0))::int  AS balance,
            tr.keterangan,
            -- Sisi penarikan: berapa POHON yang sudah diklaim dan sisanya.
            -- Selalu dihitung dari penarikan asli, bukan angka yang sudah
            -- disesuaikan filter, supaya sisa tagihan tidak ikut menyusut.
            COALESCE(kls.sudah_pohon, 0)               AS klaim_pohon,
            CASE WHEN tr.tarik_pohon IS NULL THEN NULL
                 ELSE tr.tarik_pohon - COALESCE(kls.sudah_pohon,0)
            END::int                                   AS sisa_pohon,
            COALESCE(kls.sudah_batang, 0)              AS klaim_batang,
            COALESCE(kls.sudah_volume, 0)::float       AS klaim_volume,
            COALESCE(kls.belum_batang, 0)              AS belum_batang,
            COALESCE(kls.belum_volume, 0)::float       AS belum_volume,
            klm.klaim_terakhir,
            {ekspr_status}                             AS status_klaim
        FROM uk
        FULL OUTER JOIN tr  ON tr.petak_key = uk.petak_key
        FULL OUTER JOIN lhc ON lhc.petak_key = COALESCE(uk.petak_key, tr.petak_key)
        LEFT JOIN klm ON klm.petak_key = COALESCE(uk.petak_key, tr.petak_key, lhc.petak_key)
        LEFT JOIN kls ON kls.petak_key = COALESCE(uk.petak_key, tr.petak_key, lhc.petak_key)
        LEFT JOIN tdk ON tdk.petak_key = COALESCE(uk.petak_key, tr.petak_key, lhc.petak_key)
        LEFT JOIN blok ON blok.k = UPPER(REGEXP_REPLACE(
            COALESCE(uk.kode_blok, tr.kode_blok_tarik, lhc.kode_blok_lhc),
            '[^A-Za-z0-9]','','g'))
        {w_luar}
        ORDER BY 1, 2
    """, p_uk + p_tr + p_dia + p_uk_all + p_td + p_luar)

    total = {
        "tarik_pohon":   sum(r["tarik_pohon"] or 0 for r in rows),
        "ukur_batang":   sum(r["ukur_batang"] or 0 for r in rows),
        "ukur_volume":   round(sum(r["ukur_volume"] or 0 for r in rows), 2),
        "bucking_batang": sum(r["bucking_batang"] or 0 for r in rows),
        "tidak_diukur_pohon": sum(r["tidak_diukur_pohon"] or 0 for r in rows),
        "balance":       sum(r["balance"] or 0 for r in rows),
    }
    total["klaim_batang"] = sum(r["klaim_batang"] or 0 for r in rows)
    total["klaim_volume"] = round(sum(r["klaim_volume"] or 0 for r in rows), 2)
    total["klaim_pohon"]  = sum(r["klaim_pohon"] or 0 for r in rows)
    total["sisa_pohon"]   = sum(r["sisa_pohon"] or 0 for r in rows)
    total["belum_batang"] = sum(r["belum_batang"] or 0 for r in rows)
    total["belum_volume"] = round(sum(r["belum_volume"] or 0 for r in rows), 2)
    total["petak_sudah_klaim"] = sum(1 for r in rows if r["status_klaim"] == "SUDAH")
    total["petak_belum_klaim"] = sum(1 for r in rows if r["status_klaim"] == "BELUM")
    ada_penarikan = any(r["tarik_pohon"] is not None for r in rows)
    return {"rows": rows, "total": total, "ada_penarikan": ada_penarikan}


@bp_penarikan.route("/rekap-pengukuran", methods=["GET"])
@jwt_required()
def rekap_pengukuran():
    return jsonify(_ambil_rekap(request.args.get("kode_blok", ""),
                                request.args.get("tahun", ""),
                                request.args.get("petak", ""),
                                request.args.get("klaim", ""),
                                request.args.get("diameter", "")))


@bp_penarikan.route("/rekap-pengukuran/download", methods=["GET"])
@jwt_required()
def rekap_pengukuran_download():
    """Excel rekap, satu sheet per blok, mengikuti berkas lapangan."""
    from services.penarikan_rekap_service import build_xlsx

    data = _ambil_rekap(request.args.get("kode_blok", ""),
                        request.args.get("tahun", ""),
                        request.args.get("petak", ""),
                        request.args.get("klaim", ""),
                        request.args.get("diameter", ""))

    def _petugas(param, jabatan_bawaan):
        """Petugas penanda tangan; bila tidak dipilih, ambil dari master
        berdasarkan jabatannya (Staff Produksi / Kasie. PUHH & PHH)."""
        pid = request.args.get(param, "")
        if pid:
            row = query("SELECT nama, jabatan, no_reg FROM m_petugas WHERE id=%s",
                        (pid,), one=True)
            if row:
                return row
        return query("""SELECT nama, jabatan, no_reg FROM m_petugas
                        WHERE jabatan = %s AND COALESCE(status,'Aktif') <> 'Nonaktif'
                        ORDER BY id LIMIT 1""", (jabatan_bawaan,), one=True)                or {"jabatan": jabatan_bawaan}

    # Filter yang dipakai ikut dicetak supaya berkas tidak salah dibaca
    bagian = []
    if request.args.get("tahun"):     bagian.append("Tahun " + request.args["tahun"])
    if request.args.get("kode_blok"): bagian.append("Blok " + request.args["kode_blok"])
    if request.args.get("petak"):     bagian.append("Petak " + request.args["petak"])
    if _kelas_dipilih(request.args.get("diameter", "")):
        bagian.append("Diameter " + ", ".join(_kelas_dipilih(request.args.get("diameter", ""))))
    kl = (request.args.get("klaim") or "").lower()
    if kl == "sudah": bagian.append("hanya yang SUDAH klaim pembayaran")
    elif kl == "belum": bagian.append("hanya yang BELUM klaim pembayaran")

    buf = build_xlsx(data["rows"],
                     _petugas("ttd_dibuat_id", "Staff Produksi"),
                     _petugas("ttd_diperiksa_id", "Kasie. PUHH & PHH"),
                     " · ".join(bagian))
    tgl = datetime.date.today().strftime("%Y%m%d")
    return send_file(io.BytesIO(buf), as_attachment=True,
                     download_name=f"PUHH_Rekap_Penarikan_Pengukuran_{tgl}.xlsx",
                     mimetype="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")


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
    if not d.get("id_petak"):
        return jsonify({"error": "Petak wajib diisi"}), 400
    if not d.get("tanggal"):
        return jsonify({"error": "Tanggal penarikan wajib diisi"}), 400

    def _num(v):
        try: return float(v) if v not in (None, "") else None
        except: return None
    def _int(v):
        try: return int(v) if v not in (None, "") else None
        except: return None

    # Kolom yang tidak diketik operator diambil dari Rencana Operasional.
    ren = _rencana_petak(d.get("id_petak"),
                         d.get("tahun") or (str(d.get("tanggal"))[:4] or None),
                         d.get("kode_blok", ""))
    kode_blok = (d.get("kode_blok") or (ren or {}).get("kode_blok") or "").strip()
    if not kode_blok:
        return jsonify({"error": "Blok tidak ditemukan. Isi Rencana Operasional "
                                 "untuk petak ini lebih dulu, atau pilih blok."}), 400
    luas_ha   = _num(d.get("luas_ha"))   if d.get("luas_ha")   not in (None, "") else (ren or {}).get("luas_ha")
    volume_m3 = _num(d.get("volume_m3")) if d.get("volume_m3") not in (None, "") else (ren or {}).get("volume_m3")

    from flask_jwt_extended import get_jwt
    claims     = get_jwt()
    created_by = claims.get("username") or get_jwt_identity()
    r = execute_returning("""
        INSERT INTO t_penarikan_kayu
            (kode_blok, id_petak, tanggal_tebang, jumlah_tebangan,
             tanggal, jumlah_pohon, luas_ha, volume_m3,
             keterangan, no_bap, kode_kontraktor, created_by)
        VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
        RETURNING id, kode_blok, id_petak, tanggal_tebang, jumlah_tebangan,
                  tanggal, jumlah_pohon, luas_ha::float AS luas_ha,
                  volume_m3::float AS volume_m3, keterangan, no_bap,
                  kode_kontraktor, created_by, created_at
    """, (
        kode_blok, d["id_petak"].strip().upper(),
        d.get("tanggal_tebang") or None,
        _int(d.get("jumlah_tebangan")),
        d["tanggal"],
        _int(d.get("jumlah_pohon")),
        luas_ha,
        volume_m3,
        d.get("keterangan") or None,
        d.get("no_bap") or None,
        _kode_kontraktor(d.get("kode_kontraktor") or (ren or {}).get("kode_kontraktor")),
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

    fields = ["kode_blok", "id_petak", "tanggal_tebang", "jumlah_tebangan",
              "tanggal", "jumlah_pohon", "luas_ha", "volume_m3",
              "keterangan", "no_bap", "kode_kontraktor"]
    sets, vals = [], []
    for f in fields:
        if f in d:
            v = d[f]
            if isinstance(v, str) and not v.strip():
                v = None                      # tanggal/angka kosong -> NULL
            sets.append(f"{f}=%s")
            vals.append(v)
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


def _kelas_dipilih(raw):
    """'20-29 cm,30-39 cm' -> daftar kelas yang sah saja."""
    pilih = [x.strip() for x in str(raw or "").split(",") if x.strip()]
    return [k for k in pilih if k in KELAS_ORDER]


def _filter_klaim(blok="", petak="", q="", tgl_dr="", tgl_ke="", diameter=""):
    """Klausa WHERE daftar klaim, kolomnya beralias "k." (tabel t_klaim_penarikan)."""
    wheres, params = [], []
    if blok:
        wheres.append("k.kode_blok=%s"); params.append(blok)
    # petak boleh beberapa (dipisah koma), daftarnya dari Rencana Operasional
    daftar_petak = [x.strip().upper() for x in str(petak or "").split(",") if x.strip()]
    if len(daftar_petak) > 1:
        ph = ",".join(["%s"] * len(daftar_petak))
        wheres.append(f"UPPER(TRIM(k.petak)) IN ({ph})")
        params.extend(daftar_petak)
    elif daftar_petak:
        wheres.append("UPPER(TRIM(k.petak)) LIKE %s")
        params.append(f"%{daftar_petak[0]}%")
    if tgl_dr:
        wheres.append("k.tanggal_klaim>=%s"); params.append(tgl_dr)
    if tgl_ke:
        wheres.append("k.tanggal_klaim<=%s"); params.append(tgl_ke)
    if q:
        wheres.append("(k.id_kayu ILIKE %s OR k.id_barcode ILIKE %s OR k.jenis ILIKE %s)")
        params += [f"%{q}%"] * 3
    kelas = _kelas_dipilih(diameter)
    if kelas:
        ph = ",".join(["%s"] * len(kelas))
        wheres.append(f"({sql_kelas_expr('l.diameter_rata_cm')}) IN ({ph})")
        params.extend(kelas)
    return wheres, params


@bp_penarikan.route("/klaim", methods=["GET"])
@jwt_required()
def klaim_list():
    """Daftar batang yang SUDAH klaim penarikan (+filter blok/tanggal/cari)."""
    blok    = request.args.get("kode_blok", "")
    petak   = request.args.get("petak", "")
    q       = request.args.get("q", "").strip()
    tgl_dr  = request.args.get("tgl_dari", "").strip()
    tgl_ke  = request.args.get("tgl_ke", "").strip()
    wheres, params = _filter_klaim(blok, petak, q, tgl_dr, tgl_ke,
                                   request.args.get("diameter", ""))
    w = ("WHERE " + " AND ".join(wheres)) if wheres else ""
    # No. Pohon tidak disimpan di tabel klaim, diambil dari batang LHP-nya.
    rows = query(f"""
        SELECT k.id, k.id_kayu, k.id_barcode, k.kelompok_jenis, k.jenis,
               k.kode_blok, k.petak, k.kontraktor, l.no_pohon,
               k.volume_m3::float AS volume_m3, k.tanggal_klaim, k.keterangan, k.created_at
        FROM t_klaim_penarikan k
        LEFT JOIN t_lhp_batang l ON l.id_kayu = k.id_kayu
        {w}
        ORDER BY k.tanggal_klaim DESC, k.id DESC LIMIT 1000
    """, params)
    tot = query(f"""SELECT COUNT(*) n,
                    ROUND(COALESCE(SUM(k.volume_m3),0)::numeric, 2)::float AS vol
                    FROM t_klaim_penarikan k
                    LEFT JOIN t_lhp_batang l ON l.id_kayu = k.id_kayu {w}""",
                params, one=True)
    return jsonify({"data": rows, "total": tot["n"], "total_volume": tot["vol"]})


@bp_penarikan.route("/klaim/export", methods=["GET"])
@jwt_required()
def klaim_export():
    """Excel daftar kayu yang sudah klaim pembayaran, mengikuti filter di layar."""
    from services.klaim_excel_service import build_xlsx

    blok   = request.args.get("kode_blok", "")
    petak  = request.args.get("petak", "")
    q      = request.args.get("q", "").strip()
    tgl_dr = request.args.get("tgl_dari", "").strip()
    tgl_ke = request.args.get("tgl_ke", "").strip()

    diameter = request.args.get("diameter", "")
    wheres, params = _filter_klaim(blok, petak, q, tgl_dr, tgl_ke, diameter)
    w = ("WHERE " + " AND ".join(wheres)) if wheres else ""

    rows = query(f"""
        SELECT k.id_kayu, k.id_barcode, k.kode_blok, k.petak, k.jenis,
               l.no_pohon, k.volume_m3::float AS volume_m3,
               k.tanggal_klaim, k.keterangan
        FROM t_klaim_penarikan k
        LEFT JOIN t_lhp_batang l ON l.id_kayu = k.id_kayu
        {w}
        ORDER BY k.kode_blok, k.petak, l.no_pohon, k.id_kayu
    """, params) or []

    bagian = []
    if blok:   bagian.append("Blok " + blok)
    if petak:  bagian.append("Petak " + petak)
    if tgl_dr or tgl_ke:
        bagian.append("Tanggal klaim " + (tgl_dr or "…") + " s.d " + (tgl_ke or "…"))
    if q:      bagian.append("Pencarian '" + q + "'")
    if _kelas_dipilih(diameter):
        bagian.append("Diameter " + ", ".join(_kelas_dipilih(diameter)))

    buf = build_xlsx(rows, " · ".join(bagian))
    tgl = datetime.date.today().strftime("%Y%m%d")
    return send_file(io.BytesIO(buf), as_attachment=True,
                     download_name=f"PUHH_Klaim_Penarikan_{tgl}.xlsx",
                     mimetype="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")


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
    # Periode dipakai untuk pelacakan bulanan; bila tidak dikirim, diturunkan
    # dari tanggal klaim. No. tagihan menautkan klaim ke berkas penagihan.
    periode = (d.get("periode_klaim") or "").strip() or tanggal[:7]
    no_tagihan = (d.get("no_tagihan") or "").strip() or None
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
                        kontraktor, volume_m3, tanggal_klaim, periode_klaim,
                        no_tagihan, keterangan, created_by)
                       VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
                       ON CONFLICT (id_kayu) DO NOTHING""",
                    (b["id_kayu"], b["id_barcode"], b["kelompok_jenis"], b["jenis"],
                     b["kode_blok"], b["petak"], b["kontraktor"], b["volume_m3"],
                     tanggal, periode, no_tagihan, keterangan, str(user)))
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
