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
            ROUND(SUM(l.volume_m3)::numeric, 4) AS volume_m3
        FROM t_lhc l
        LEFT JOIN m_blok_rkt b ON b.kode_blok = l.kode_blok
        WHERE {w}
        GROUP BY l.kode_blok, l.id_petak, b.nama_blok, b.luas_ha
        ORDER BY l.kode_blok, l.id_petak
    """, params)
    return jsonify(rows)


# ── REKAP PENARIKAN & PENGUKURAN per PETAK ────────────────────────────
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


def _ambil_rekap(kode_blok="", tahun="", petak="", klaim=""):
    """Rekapitulasi Penarikan & Pengukuran Kayu Bulat per petak.

    Kolom mengikuti berkas lapangan "Penarikan dan Pengukuran":
        Laporan Penarikan (Pohon) | Hasil Pengukuran (Batang, Volume)
        Bucking (Batang) | Tidak Diukur (Pohon, Ket.) | Balance | Keterangan

    Balance = Penarikan - (Batang ukur - Bucking) - Tidak Diukur, karena satu
    pohon yang dibucking tercatat sebagai beberapa batang saat pengukuran.
    Petak yang penarikannya belum diinput tampil dengan kolom penarikan &
    balance kosong (bukan nol), supaya jelas datanya memang belum ada.

    "Tidak Diukur" belum punya tempat penyimpanan sendiri, jadi selalu kosong
    sampai kolomnya disediakan.
    """
    w_uk, p_uk = ["p.petak IS NOT NULL"], []
    if kode_blok:
        w_uk.append("p.kode_blok = %s"); p_uk.append(kode_blok)
    if tahun:
        w_uk.append("EXTRACT(YEAR FROM p.tanggal_pengukuran) = %s"); p_uk.append(int(tahun))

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
    if str(klaim or "").lower() in ("sudah", "belum"):
        pembanding = ">" if klaim.lower() == "sudah" else "="
        syarat.append(f"COALESCE(klm.klaim_batang, 0) {pembanding} 0")
    if kode_blok:
        syarat.append("UPPER(REGEXP_REPLACE(COALESCE(uk.kode_blok, tr.kode_blok_tarik,"
                      " lhc.kode_blok_lhc),'[^A-Za-z0-9]','','g'))"
                      " = UPPER(REGEXP_REPLACE(%s,'[^A-Za-z0-9]','','g'))")
        p_luar.append(kode_blok)
    if syarat:
        w_luar = "WHERE " + " AND ".join(syarat)

    # Petak dicocokkan lewat kode petak yang dinormalkan; nama blok pada
    # t_penarikan_kayu belum tentu sama persis dengan di pengukuran.
    rows = query(f"""
        WITH uk AS (
            -- Bucking dihitung dari data pengukuran itu sendiri: barcode potongan
            -- berakhiran titik + nomor urut (mis. ...0796370.2), bukan dari t_bucking.
            SELECT UPPER(TRIM(p.petak))          AS petak_key,
                   MAX(p.kode_blok)              AS kode_blok,
                   MAX(TRIM(p.petak))            AS petak,
                   COUNT(*)::int                 AS ukur_batang,
                   ROUND(SUM(p.volume_m3)::numeric, 2)::float AS ukur_volume,
                   COUNT(*) FILTER (WHERE p.id_barcode ~ '[.][0-9]+$')::int AS bucking_batang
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
        )
        SELECT
            COALESCE(blok.label,
                     uk.kode_blok, tr.kode_blok_tarik, lhc.kode_blok_lhc) AS kode_blok,
            COALESCE(uk.petak, tr.petak_tarik, lhc.petak_lhc)             AS petak,
            tr.tarik_pohon,
            COALESCE(uk.ukur_batang, 0)                AS ukur_batang,
            COALESCE(uk.ukur_volume, 0)::float         AS ukur_volume,
            COALESCE(uk.bucking_batang, 0)             AS bucking_batang,
            NULL::int                                  AS tidak_diukur_pohon,
            NULL::text                                 AS tidak_diukur_ket,
            CASE WHEN tr.tarik_pohon IS NULL THEN NULL
                 ELSE tr.tarik_pohon
                      - (COALESCE(uk.ukur_batang,0) - COALESCE(uk.bucking_batang,0))
            END::int                                   AS balance,
            tr.keterangan,
            COALESCE(klm.klaim_batang, 0)              AS klaim_batang,
            COALESCE(klm.klaim_volume, 0)::float       AS klaim_volume,
            klm.klaim_terakhir,
            CASE WHEN COALESCE(klm.klaim_batang,0) > 0 THEN 'SUDAH' ELSE 'BELUM' END
                                                       AS status_klaim
        FROM uk
        FULL OUTER JOIN tr  ON tr.petak_key = uk.petak_key
        FULL OUTER JOIN lhc ON lhc.petak_key = COALESCE(uk.petak_key, tr.petak_key)
        LEFT JOIN klm ON klm.petak_key = COALESCE(uk.petak_key, tr.petak_key, lhc.petak_key)
        LEFT JOIN blok ON blok.k = UPPER(REGEXP_REPLACE(
            COALESCE(uk.kode_blok, tr.kode_blok_tarik, lhc.kode_blok_lhc),
            '[^A-Za-z0-9]','','g'))
        {w_luar}
        ORDER BY 1, 2
    """, p_uk + p_tr + p_luar)

    total = {
        "tarik_pohon":   sum(r["tarik_pohon"] or 0 for r in rows),
        "ukur_batang":   sum(r["ukur_batang"] or 0 for r in rows),
        "ukur_volume":   round(sum(r["ukur_volume"] or 0 for r in rows), 2),
        "bucking_batang": sum(r["bucking_batang"] or 0 for r in rows),
        "tidak_diukur_pohon": sum(r["tidak_diukur_pohon"] or 0 for r in rows),
        "balance":       sum(r["balance"] or 0 for r in rows),
    }
    total["klaim_batang"] = sum(r["klaim_batang"] or 0 for r in rows)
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
                                request.args.get("klaim", "")))


@bp_penarikan.route("/rekap-pengukuran/download", methods=["GET"])
@jwt_required()
def rekap_pengukuran_download():
    """Excel rekap, satu sheet per blok, mengikuti berkas lapangan."""
    from services.penarikan_rekap_service import build_xlsx

    data = _ambil_rekap(request.args.get("kode_blok", ""),
                        request.args.get("tahun", ""),
                        request.args.get("petak", ""),
                        request.args.get("klaim", ""))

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

    buf = build_xlsx(data["rows"],
                     _petugas("ttd_dibuat_id", "Staff Produksi"),
                     _petugas("ttd_diperiksa_id", "Kasie. PUHH & PHH"))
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


@bp_penarikan.route("/klaim", methods=["GET"])
@jwt_required()
def klaim_list():
    """Daftar batang yang SUDAH klaim penarikan (+filter blok/tanggal/cari)."""
    blok    = request.args.get("kode_blok", "")
    petak   = request.args.get("petak", "")
    q       = request.args.get("q", "").strip()
    tgl_dr  = request.args.get("tgl_dari", "").strip()
    tgl_ke  = request.args.get("tgl_ke", "").strip()
    wheres, params = [], []
    if blok:   wheres.append("kode_blok=%s");        params.append(blok)
    # petak boleh beberapa (dipisah koma), daftarnya diambil dari Rencana Operasional
    daftar_petak = [x.strip().upper() for x in str(petak or "").split(",") if x.strip()]
    if len(daftar_petak) > 1:
        ph = ",".join(["%s"] * len(daftar_petak))
        wheres.append(f"UPPER(TRIM(petak)) IN ({ph})")
        params.extend(daftar_petak)
    elif daftar_petak:
        wheres.append("UPPER(TRIM(petak)) LIKE %s")
        params.append(f"%{daftar_petak[0]}%")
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
