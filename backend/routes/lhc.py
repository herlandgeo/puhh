"""
routes/lhc.py - LHC (Laporan Hasil Cruising)
Kolom: No.Dokumen, Tanggal, Tahun, Blok, ID Petak, ID Barcode,
       No Pohon, Jenis, Diameter, Tinggi, Volume, Faktor Eksploitasi
Rekap: Kelompok Jenis × Kelompok Diameter × Sortimen
"""
import csv, io, math, datetime
from flask import Blueprint, jsonify, request, Response, send_file
from utils.galat import ramah
from flask_jwt_extended import jwt_required, get_jwt_identity
from database import query, execute, execute_many
from utils.auth_helper import role_required, edit_required
from utils.audit_helper import audit_log
from utils.urutan import sql_urut_blok, sql_urut_sortimen_lhp

bp_lhc = Blueprint("lhc", __name__, url_prefix="/api/lhc")

def _uid():
    try: return int(get_jwt_identity())
    except: return None

# ── Urutan kolom PERSIS sesuai permintaan ───────────────
COLUMNS = [
    # (key,                  label_excel,           contoh_1,               contoh_2,       opsional)
    ("no_dokumen",           "No. Dokumen LHC",     "LHC-2025-001",         "LHC-2025-001", True ),
    ("tanggal_lhc",          "Tanggal LHC",         "2025-01-10",           "2025-01-10",   True ),
    ("tahun_rkt",            "Tahun",               "2025",                 "2025",         True ),
    ("kode_blok",            "Blok",                "THPB-KUKAR-RKT 2026",  "THPB-KUKAR-RKT 2026", False),
    ("id_petak",             "ID Petak",            "001",                  "002",          False),
    ("id_barcode",           "ID Barcode",          "BC-LHC-001",           "BC-LHC-002",   True ),
    ("no_pohon",             "Nomor Pohon",         "101",                  "201",          False),
    ("jenis",                "Jenis",               "Meranti Merah",        "Bangkirai",    False),
    ("diameter_cm",          "Diameter Cm",         "48.5",                 "62.0",         False),
    ("tinggi_m",             "Tinggi M",            "22.0",                 "28.5",         False),
    ("volume_m3",            "Volume M3",           "",                     "",             True ),  # auto
    ("faktor_eksploitasi",   "Faktor Exploitasi",   "0.700",                "0.700",        True ),
    ("koordinat_x",          "Koordinat X",         "117.123456",           "117.234567",   True ),
    ("koordinat_y",          "Koordinat Y",         "0.123456",             "0.234567",     True ),
]
KEYS     = [c[0] for c in COLUMNS]
LABELS   = [c[1] for c in COLUMNS]
OPSIONAL = {c[0] for c in COLUMNS if c[4]}
WAJIB    = [c[0] for c in COLUMNS if not c[4]]

SORTIMEN_MAP = {
    "kb": "KB", "kayu bulat": "KB", "bulat": "KB",
    "kbk": "KBK", "kb kecil": "KBK",
    "kbs": "KBS", "kb sedang": "KBS",
    "kb besar": "KB Besar",
    "kayu bakar": "Kayu Bakar",
    "limbah": "Limbah",
}

ALIAS = {
    "no dokumen lhc":"no_dokumen","no. dokumen lhc":"no_dokumen","no dokumen":"no_dokumen",
    "nomor dokumen":"no_dokumen","no_dokumen_lhc":"no_dokumen",
    "tanggal lhc":"tanggal_lhc","tanggal":"tanggal_lhc","tgl":"tanggal_lhc","tgl lhc":"tanggal_lhc",
    "tahun rkt":"tahun_rkt","tahun":"tahun_rkt","year":"tahun_rkt",
    "blok rkt":"kode_blok","blok":"kode_blok","kode blok":"kode_blok","kode_blok":"kode_blok",
    "id petak":"id_petak","id_petak":"id_petak","petak":"id_petak","no petak":"id_petak",
    "id barcode":"id_barcode","id_barcode":"id_barcode","barcode":"id_barcode","kode barcode":"id_barcode",
    "nomor pohon":"no_pohon","no pohon":"no_pohon","no. pohon":"no_pohon","no_pohon":"no_pohon",
    "jenis kayu":"jenis","jenis":"jenis","species":"jenis",
    "diameter cm":"diameter_cm","diameter (cm)":"diameter_cm","diameter":"diameter_cm","d (cm)":"diameter_cm","dbh":"diameter_cm",
    "tinggi m":"tinggi_m","tinggi (m)":"tinggi_m","tinggi":"tinggi_m","t (m)":"tinggi_m","height":"tinggi_m",
    "volume m3":"volume_m3","volume (m³)":"volume_m3","volume m³":"volume_m3","volume":"volume_m3","vol":"volume_m3","volume_m3":"volume_m3",
    "faktor exploitasi":"faktor_eksploitasi","faktor eksploitasi":"faktor_eksploitasi",
    "faktor_eksploitasi":"faktor_eksploitasi","fe":"faktor_eksploitasi","e":"faktor_eksploitasi",
    "koordinat x":"koordinat_x","koordinat_x":"koordinat_x","x":"koordinat_x","long":"koordinat_x",
    "longitude":"koordinat_x","easting":"koordinat_x","bujur":"koordinat_x",
    "koordinat y":"koordinat_y","koordinat_y":"koordinat_y","y":"koordinat_y","lat":"koordinat_y",
    "latitude":"koordinat_y","northing":"koordinat_y","lintang":"koordinat_y",
}

def norm_key(raw):
    clean = (raw.strip().lower()
             .replace("(","").replace(")","").replace("³","3")
             .replace("/","_").replace(" ","_").replace("-","_")
             .replace(".","").strip("_"))
    return ALIAS.get(raw.strip().lower(), ALIAS.get(clean, clean))

# ── Kelompok ────────────────────────────────────────────
_JENIS_MAP = None
def get_jenis_map():
    global _JENIS_MAP
    if _JENIS_MAP is None:
        rows = query("SELECT LOWER(nama_jenis) AS nama, kelompok FROM m_jenis_kayu WHERE status='Aktif'")
        _JENIS_MAP = {r["nama"]: r["kelompok"] for r in rows}
    return _JENIS_MAP

def detect_kelompok(j):
    if not j: return "RC"
    jm  = get_jenis_map()
    key = j.strip().lower()
    if key in jm: return jm[key]
    for nama, kel in jm.items():
        if nama in key or key in nama: return kel
    for kw in ["meranti","bangkirai","kapur","keruing","kulim","kenuar","jelutung",
               "merawan","mersawa","nyatoh","palapi","resak"]:
        if kw in key: return "Meranti"
    return "RC"

# kelas & sortimen: satu sumber kebenaran di utils/diameter.py
from utils.diameter import sql_kelas_expr, sql_sortimen_expr


def kel_diameter(d):
    try:
        d = float(d)
        if d < 20:  return "10-19 cm"
        if d < 30:  return "20-29 cm"
        if d < 40:  return "30-39 cm"
        if d < 50:  return "40-49 cm"
        if d < 60:  return "50-59 cm"
        return "60 cm Up"
    except: return "-"

def detect_sortimen(d_cm):
    """Sortimen otomatis dari diameter"""
    try:
        d = float(d_cm)
        if d < 10:  return "Kayu Bakar"
        if d < 20:  return "KBK"
        if d < 30:  return "KBS"
        return "KB"
    except: return "KB"

def hitung_vol(d_cm, t_m, fe=0.700):
    """V = 1/4 × π × D² × T × FE"""
    try:
        r = (float(d_cm)/100)/2
        return round(math.pi * r * r * float(t_m) * float(fe), 2)
    except: return 0.0

def parse_tgl(s):
    if s is None or s == "": return None
    if isinstance(s, (datetime.date, datetime.datetime)):
        return s.date().isoformat() if isinstance(s, datetime.datetime) else s.isoformat()
    if isinstance(s, (int, float)):
        try: return (datetime.date(1899,12,30)+datetime.timedelta(days=int(s))).isoformat()
        except: return None
    s = str(s).strip()
    if not s or s.lower() in ("none","nat","-","nan"): return None
    for fmt in ("%Y-%m-%d","%d/%m/%Y","%d-%m-%Y","%Y/%m/%d","%d.%m.%Y"):
        try: return datetime.datetime.strptime(s, fmt).date().isoformat()
        except ValueError: pass
    return None


# ─────────────────────────────────────────────────────────
# TEMPLATE EXCEL
# ─────────────────────────────────────────────────────────
@bp_lhc.route("/template", methods=["GET"])
@jwt_required()
def download_template():
    try:
        from openpyxl import Workbook
        from openpyxl.styles import PatternFill, Font, Alignment, Border, Side
        from openpyxl.utils import get_column_letter

        wb  = Workbook()
        ws  = wb.active
        ws.title = "Data LHC"

        fill_hdr   = PatternFill("solid", fgColor="0D7A6E")
        fill_wajib = PatternFill("solid", fgColor="E8F8F6")
        fill_ops   = PatternFill("solid", fgColor="FFF8E7")
        fill_cth   = PatternFill("solid", fgColor="F8FFFE")
        f_hdr = Font(name="DIN Light", bold=True, color="FFFFFF", size=11)
        f_cth = Font(name="DIN Light", color="374151", size=10)
        a_ctr = Alignment(horizontal="center", vertical="center", wrap_text=True)
        a_lft = Alignment(horizontal="left",   vertical="center")
        thin  = Border(
            left  =Side(style="thin", color="CBD5E1"), right =Side(style="thin", color="CBD5E1"),
            top   =Side(style="thin", color="CBD5E1"), bottom=Side(style="thin", color="CBD5E1"))
        thick_bot = Border(
            left  =Side(style="thin",   color="CBD5E1"), right =Side(style="thin",   color="CBD5E1"),
            top   =Side(style="thin",   color="CBD5E1"), bottom=Side(style="medium", color="0D7A6E"))

        TGL_COL = KEYS.index("tanggal_lhc") + 1
        VOL_COL = KEYS.index("volume_m3")   + 1

        # Judul
        ncols = len(COLUMNS)
        ws.merge_cells(f"A1:{get_column_letter(ncols)}1")
        c = ws["A1"]
        c.value = "TEMPLATE DATA LHC (Laporan Hasil Cruising) - PT. ITCI Kartika Utama"
        c.font  = Font(name="DIN Light", bold=True, size=12, color="0D7A6E")
        c.alignment = a_ctr; ws.row_dimensions[1].height = 28

        ws.merge_cells(f"A2:{get_column_letter(ncols)}2")
        c = ws["A2"]
        c.value = "Isi data mulai baris 5 · Kolom HIJAU wajib diisi · Kolom KUNING opsional · Volume dihitung otomatis jika kosong"
        c.font  = Font(name="DIN Light", italic=True, size=9, color="6B7280")
        c.alignment = a_ctr; ws.row_dimensions[2].height = 16
        ws.row_dimensions[3].height = 5

        # Header baris 4
        ws.row_dimensions[4].height = 38
        for ci, (key, label, _, _, ops) in enumerate(COLUMNS, 1):
            c = ws.cell(row=4, column=ci, value=label)
            c.font=f_hdr; c.fill=fill_hdr; c.alignment=a_ctr; c.border=thick_bot

        # Contoh baris 5-6
        for ri, ex in [(5,2),(6,3)]:
            ws.row_dimensions[ri].height = 18
            for ci, col in enumerate(COLUMNS, 1):
                val = col[ex]
                if ci == TGL_COL and val:
                    try: val = datetime.datetime.strptime(val, "%Y-%m-%d").date()
                    except (ValueError, TypeError): pass
                c = ws.cell(row=ri, column=ci, value=val if val != "" else None)
                c.font=f_cth; c.fill=fill_cth; c.alignment=a_lft; c.border=thin
                if ci == TGL_COL: c.number_format = "DD/MM/YYYY"
                if ci == VOL_COL: c.number_format = "0.00"

        # Area isi 50 baris
        for ri in range(7, 57):
            ws.row_dimensions[ri].height = 18
            for ci, (key,_,_,_,ops) in enumerate(COLUMNS, 1):
                c = ws.cell(row=ri, column=ci)
                c.fill   = fill_ops if ops else fill_wajib
                c.font   = Font(name="DIN Light", size=10)
                c.border = thin; c.alignment = a_lft
                if ci == TGL_COL: c.number_format = "DD/MM/YYYY"
                if ci == VOL_COL: c.number_format = "0.00"

        # Lebar kolom
        widths = [18, 15, 8, 26, 10, 15, 13, 22, 13, 11, 12, 16, 14, 14]
        for i, w in enumerate(widths, 1):
            ws.column_dimensions[get_column_letter(i)].width = w
        ws.freeze_panes = "A5"

        # Sheet Petunjuk
        ws2 = wb.create_sheet("Petunjuk")
        ws2.column_dimensions["A"].width = 78
        petunjuk = [
            ("PETUNJUK PENGISIAN DATA LHC", True, "0D7A6E"),
            ("LHC = Laporan Hasil Cruising, inventarisasi pohon berdiri di hutan (sebelum penebangan)", False, "374151"),
            ("","",""),
            ("Urutan Kolom:", True, "0D7A6E"),
            ("1.  No. Dokumen LHC   - Nomor dokumen resmi LHC [OPSIONAL]","",""),
            ("2.  Tanggal LHC       - Klik sel untuk date picker [OPSIONAL]","",""),
            ("3.  Tahun             - Tahun RKT, contoh: 2025 [OPSIONAL]","",""),
            ("4.  Blok              - Kode blok RKT [WAJIB]","",""),
            ("5.  ID Petak          - Nomor/kode petak [WAJIB]","",""),
            ("6.  ID Barcode        - Nomor barcode pohon [OPSIONAL]","",""),
            ("7.  Nomor Pohon       - Nomor urut pohon di lapangan [WAJIB]","",""),
            ("8.  Jenis             - Nama jenis kayu [WAJIB]","",""),
            ("9.  Diameter Cm       - Diameter batang (DBH) dalam cm [WAJIB]","",""),
            ("10. Tinggi M          - Tinggi pohon dalam meter [WAJIB]","",""),
            ("11. Volume M3         - Kosongkan, dihitung otomatis: V = ¼πD²T × FE [OPSIONAL]","",""),
            ("12. Faktor Exploitasi - Default 0.700, ubah jika berbeda [OPSIONAL]","",""),
            ("13. Koordinat X       - Longitude/Easting pohon (decimal degrees) [OPSIONAL]","",""),
            ("14. Koordinat Y       - Latitude/Northing pohon (decimal degrees) [OPSIONAL]","",""),
            ("","",""),
            ("Auto-generate setelah upload:", True, "1D4ED8"),
            ("• Kelompok Jenis      - Meranti / RC (deteksi otomatis dari nama jenis)","",""),
            ("• Kelompok Diameter   - 10-19 cm / 20-29 cm / 30-39 cm / 40-49 cm / 50-59 cm / 60 cm Up","",""),
            ("• Sortimen            - KB / KBK / KBS (dari diameter)","",""),
            ("• Volume              - V = ¼ × π × D² × T × Faktor Eksploitasi","",""),
        ]
        for ri, (text, bold, color) in enumerate(petunjuk, 1):
            c = ws2.cell(row=ri, column=1, value=text)
            c.font = Font(name="DIN Light", bold=bool(bold), color=color or "374151", size=10)
            ws2.row_dimensions[ri].height = 16

        buf = io.BytesIO(); wb.save(buf); buf.seek(0)
        return send_file(buf,
            mimetype="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            as_attachment=True, download_name="PUHH_Template_LHC.xlsx")
    except ImportError:
        return jsonify({"error": "openpyxl belum terinstall"}), 500


# ─────────────────────────────────────────────────────────
# UPLOAD EXCEL / CSV
# ─────────────────────────────────────────────────────────
@bp_lhc.route("/upload", methods=["POST"])
@jwt_required()
@role_required("operator")
def upload_lhc():
    global _JENIS_MAP; _JENIS_MAP = None
    if "file" not in request.files:
        return jsonify({"error": "File tidak ditemukan"}), 400
    f    = request.files["file"]
    name = f.filename.lower()
    raw_rows = []; headers = []

    if name.endswith((".xlsx",".xls")):
        try:
            from openpyxl import load_workbook
            wb = load_workbook(io.BytesIO(f.read()), read_only=True, data_only=True)
            ws = wb.active
            header_row = None
            for ri, row in enumerate(ws.iter_rows(values_only=True), 1):
                vals = [str(v or "").strip() for v in row]
                if any(norm_key(v) in KEYS for v in vals if v):
                    headers = [str(v or "").strip() for v in row]
                    header_row = ri; break
            if not headers:
                return jsonify({"error": "Header tidak ditemukan. Gunakan template yang disediakan."}), 400
            for row in ws.iter_rows(min_row=header_row+1, values_only=True):
                vals = list(row)
                if all(v is None or str(v).strip() == "" for v in vals): continue
                raw_rows.append(dict(zip(headers, vals)))
        except Exception as e:
            return jsonify({"error": f"Gagal membaca Excel: {str(e)}"}), 400

    elif name.endswith(".csv"):
        for enc in ("utf-8-sig","utf-8","latin-1"):
            try: f.seek(0); content = f.read().decode(enc); break
            except UnicodeDecodeError: pass
        else: return jsonify({"error": "Gagal baca CSV"}), 400
        first = content.split("\n")[0]
        delim = ";" if first.count(";") > first.count(",") else ","
        reader = csv.DictReader(io.StringIO(content), delimiter=delim)
        if not reader.fieldnames: return jsonify({"error": "File kosong"}), 400
        headers = list(reader.fieldnames)
        for row in reader: raw_rows.append(dict(row))
    else:
        return jsonify({"error": "Format tidak didukung. Gunakan .xlsx atau .csv"}), 400

    if not raw_rows:
        return jsonify({"error": "File tidak mengandung data"}), 400

    hmap    = {h: norm_key(h) for h in headers}
    mapped  = set(hmap.values())
    missing = [LABELS[KEYS.index(k)] for k in WAJIB if k not in mapped and k in KEYS]
    if missing:
        return jsonify({"error": f"Kolom wajib tidak ditemukan: {', '.join(missing)}",
                        "tip": "Gunakan template yang didownload dari sistem"}), 400

    rows_ok = []; rows_err = []
    uid     = int(get_jwt_identity())

    for i, raw in enumerate(raw_rows, 2):
        row = {}
        for orig_k, v in raw.items():
            nk = hmap.get(orig_k, norm_key(orig_k))
            row[nk] = v if nk == "tanggal_lhc" else (str(v) if v is not None else "").strip()

        if not any(str(row.get(k, "") or "").strip() for k in WAJIB):
            continue

        # Skip baris contoh template: hanya jika barcode TEPAT match marker contoh.
        # Validasi sebenarnya lewat cek duplikat barcode di bawah.
        _barcode_val = str(row.get("id_barcode","") or "").strip()
        if _barcode_val in {"BC-LHC-001", "BC-LHC-002"}:
            continue

        errs = []
        def get(k):
            v = row.get(k, "")
            if k == "tanggal_lhc": return v
            return v if isinstance(v, str) else (str(v) if v is not None else "")

        for k in WAJIB:
            if not str(get(k) or "").strip():
                errs.append(f"'{LABELS[KEYS.index(k)] if k in KEYS else k}' kosong")

        def parse_num(k, lbl, required=True):
            v = str(get(k) or "").strip().replace(",",".")
            if not v:
                return (None, f"'{lbl}' kosong") if required else (None, None)
            try:
                n = float(v)
                if n <= 0 and required: return None, f"'{lbl}' harus > 0"
                return round(n, 4), None
            except: return None, f"'{lbl}' bukan angka ({v!r})"

        d_cm, e1 = parse_num("diameter_cm",        "Diameter Cm")
        t_m,  e2 = parse_num("tinggi_m",            "Tinggi M")
        fe,   _  = parse_num("faktor_eksploitasi",  "Faktor Exploitasi", required=False)
        fe = fe if fe is not None else 0.700

        for e in [e1, e2]:
            if e: errs.append(e)

        tgl = parse_tgl(get("tanggal_lhc"))
        if get("tanggal_lhc") and not tgl:
            errs.append(f"Tanggal format salah")

        if errs:
            rows_err.append({"baris": i, "no_pohon": get("no_pohon") or "?", "error": errs})
            continue

        def parse_coord(k):
            v = str(get(k) or "").strip().replace(",",".")
            if not v: return None
            try: return round(float(v), 6)
            except: return None

        coord_x = parse_coord("koordinat_x") or None
        coord_y = parse_coord("koordinat_y") or None

        vol_raw = str(get("volume_m3") or "").strip()
        try:   volume = round(float(vol_raw.replace(",",".")), 2) if vol_raw else hitung_vol(d_cm, t_m, fe)
        except: volume = hitung_vol(d_cm, t_m, fe)

        jenis = get("jenis")
        rows_ok.append({
            "no_dokumen":          get("no_dokumen") or None,
            "tanggal_lhc":         tgl,
            "tahun_rkt":           get("tahun_rkt") or None,
            "kode_blok":           get("kode_blok"),
            "id_petak":            get("id_petak") or None,
            "id_barcode":          get("id_barcode") or None,
            "no_pohon":            get("no_pohon"),
            "jenis":               jenis,
            "kelompok_jenis":      detect_kelompok(jenis),
            "diameter_cm":         d_cm,
            "tinggi_m":            t_m,
            "volume_m3":           volume,
            "faktor_eksploitasi":  fe,
            "kelompok_diameter":   kel_diameter(d_cm),
            "sortimen":            detect_sortimen(d_cm),
            "koordinat_x":         coord_x,
            "koordinat_y":         coord_y,
            "created_by":          uid,
        })

    if not rows_ok:
        return jsonify({"error": "Tidak ada data valid",
                        "total_error": len(rows_err),
                        "detail_error": rows_err[:10]}), 422

    # ── Cek duplikat id_barcode di file (antar baris) ─────
    barcode_in_file = {}
    duplikat_file   = []
    for idx, r in enumerate(rows_ok):
        bc = r.get("id_barcode")
        if bc:
            if bc in barcode_in_file:
                duplikat_file.append({
                    "baris": idx+2,
                    "no_pohon": r["no_pohon"],
                    "id_barcode": bc,
                    "error": [f"ID Barcode '{bc}' duplikat dengan baris {barcode_in_file[bc]+2}"]
                })
            else:
                barcode_in_file[bc] = idx

    if duplikat_file:
        return jsonify({
            "error": f"{len(duplikat_file)} ID Barcode duplikat dalam file",
            "detail_error": duplikat_file[:20],
            "berhasil": 0, "gagal": len(duplikat_file), "total_baris": len(rows_ok),
            "ok": False
        }), 422

    # ── Cek duplikat id_barcode vs database ───────────────
    barcodes_ada = [r["id_barcode"] for r in rows_ok if r.get("id_barcode")]
    duplikat_db  = []
    if barcodes_ada:
        placeholders = ",".join(["%s"] * len(barcodes_ada))
        existing = query(
            f"SELECT id_barcode FROM t_lhc WHERE id_barcode IN ({placeholders})",
            barcodes_ada
        )
        existing_set = {r["id_barcode"] for r in existing}
        if existing_set:
            duplikat_db = [
                {"no_pohon": r["no_pohon"], "id_barcode": r["id_barcode"],
                 "error": [f"ID Barcode '{r['id_barcode']}' sudah ada di database"]}
                for r in rows_ok if r.get("id_barcode") in existing_set
            ]
            return jsonify({
                "error": f"{len(duplikat_db)} ID Barcode sudah ada di database",
                "detail_error": duplikat_db[:20],
                "berhasil": 0, "gagal": len(duplikat_db), "total_baris": len(rows_ok),
                "ok": False
            }), 422

    # ── Batch INSERT menggunakan execute_many ─────────────
    SQL = """
        INSERT INTO t_lhc
          (no_dokumen, tanggal_lhc, tahun_rkt, kode_blok, id_petak, id_barcode,
           no_pohon, jenis, kelompok_jenis, diameter_cm, tinggi_m, volume_m3,
           faktor_eksploitasi, kelompok_diameter, sortimen,
           koordinat_x, koordinat_y, created_by)
        VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
    """
    params_list = [
        (r["no_dokumen"], r["tanggal_lhc"], r["tahun_rkt"], r["kode_blok"],
         r["id_petak"], r["id_barcode"], r["no_pohon"], r["jenis"],
         r["kelompok_jenis"], r["diameter_cm"], r["tinggi_m"], r["volume_m3"],
         r["faktor_eksploitasi"], r["kelompok_diameter"], r["sortimen"],
         r["koordinat_x"], r["koordinat_y"], r["created_by"])
        for r in rows_ok
    ]

    try:
        execute_many(SQL, params_list)
        inserted = len(rows_ok)
    except Exception as e:
        err_msg = str(e)
        if "does not exist" in err_msg:
            ramah(e, "Struktur tabel LHC")
            return jsonify({
                "error": "Struktur tabel belum diperbarui. Minta admin menjalankan migrasi basis data.",
                "ok": False
            }), 500
        return jsonify({
            "error": ramah(e, "Gagal menyimpan data LHC"),
            "ok": False
        }), 500

    return jsonify({
            "error": f"Gagal menyimpan ke database: {err_msg}",
            "detail_db": err_msg, "ok": False
        }), 500

    return jsonify({
        "ok":           True,
        "berhasil":     inserted,
        "gagal":        len(rows_err),
        "total_baris":  len(rows_ok) + len(rows_err),
        "detail_error": rows_err[:20],
        "pesan": f"{inserted} data LHC berhasil diimport"
                 + (f", {len(rows_err)} baris gagal validasi" if rows_err else "")
    })


# ─────────────────────────────────────────────────────────
# LIST
# ─────────────────────────────────────────────────────────
@bp_lhc.route("", methods=["GET"])
@jwt_required()
def list_lhc():
    page     = max(1, int(request.args.get("page", 1)))
    per_page = min(200, max(10, int(request.args.get("per_page", 50))))
    blok     = request.args.get("blok","")
    kelompok = request.args.get("kelompok","")
    kel_d    = request.args.get("kel_diam","")
    sortimen = request.args.get("sortimen","")
    search   = request.args.get("q","").strip()

    wheres, params = [], []
    if blok:     wheres.append("kode_blok=%s");        params.append(blok)
    if kelompok: wheres.append("kelompok_jenis=%s");   params.append(kelompok)
    # filter memakai kelas/sortimen hasil hitung, jadi data lama dengan
    # penulisan berbeda ('KBK', 'KB (30-39)') tetap ikut tersaring
    if kel_d:
        wheres.append(f"({sql_kelas_expr('diameter_cm')})=%s"); params.append(kel_d)
    if sortimen:
        wheres.append(f"({sql_sortimen_expr('diameter_cm')})=%s"); params.append(sortimen)
    if search:
        wheres.append("(jenis ILIKE %s OR id_petak ILIKE %s OR no_pohon ILIKE %s OR kode_blok ILIKE %s OR id_barcode ILIKE %s)")
        params += [f"%{search}%"] * 5

    w     = ("WHERE " + " AND ".join(wheres)) if wheres else ""
    total = query(f"SELECT COUNT(*) AS n FROM t_lhc {w}", params, one=True)["n"]
    rows  = query(f"""
        SELECT id, no_dokumen, tanggal_lhc, tahun_rkt, kode_blok, id_petak, id_barcode,
               no_pohon, jenis, kelompok_jenis, diameter_cm, tinggi_m, volume_m3,
               faktor_eksploitasi,
               -- kelas & sortimen dihitung dari diameter, bukan kolom tersimpan
               -- yang penulisannya bercampur ('KBK' vs '10-19 cm' dst.)
               ({sql_kelas_expr('diameter_cm')})    AS kelompok_diameter,
               ({sql_sortimen_expr('diameter_cm')}) AS sortimen,
               koordinat_x, koordinat_y, created_at
        FROM t_lhc {w}
        ORDER BY tanggal_lhc DESC NULLS LAST, kode_blok, id_petak, no_pohon
        LIMIT %s OFFSET %s
    """, params + [per_page, (page-1)*per_page])

    return jsonify({
        "data": rows, "total": total, "page": page,
        "per_page": per_page,
        "total_pages": math.ceil(total/per_page) if total else 1
    })


# ─────────────────────────────────────────────────────────
# REKAP - Kelompok Jenis × Kelompok Diameter × Sortimen
# ─────────────────────────────────────────────────────────
@bp_lhc.route("/rekap", methods=["GET"])
@jwt_required()
def rekap_lhc():
    blok   = request.args.get("blok", "")
    w      = "WHERE kode_blok=%s" if blok else ""
    params = [blok] if blok else []

    summary = query(f"""
        SELECT
            COUNT(*)                                              AS total_pohon,
            COALESCE(SUM(volume_m3), 0)                          AS total_volume,
            COALESCE(AVG(diameter_cm), 0)                        AS avg_diameter,
            COALESCE(AVG(tinggi_m), 0)                           AS avg_tinggi,
            COUNT(DISTINCT kode_blok)                            AS jumlah_blok,
            COUNT(DISTINCT jenis)                                AS jumlah_jenis,
            COUNT(*) FILTER(WHERE kelompok_jenis='Meranti')      AS meranti_pohon,
            COALESCE(SUM(volume_m3) FILTER(WHERE kelompok_jenis='Meranti'), 0) AS meranti_volume,
            COUNT(*) FILTER(WHERE kelompok_jenis='RC')           AS rc_pohon,
            COALESCE(SUM(volume_m3) FILTER(WHERE kelompok_jenis='RC'), 0)      AS rc_volume,
            COALESCE(AVG(faktor_eksploitasi), 0.700)             AS avg_fe
        FROM t_lhc {w}
    """, params, one=True)

    # ── Rekap per Kelompok Jenis ──
    per_kelompok = query(f"""
        SELECT kelompok_jenis,
               COUNT(*)                    AS pohon,
               COALESCE(SUM(volume_m3),0)  AS volume,
               COALESCE(AVG(diameter_cm),0) AS avg_diameter
        FROM t_lhc {w}
        GROUP BY kelompok_jenis
        ORDER BY kelompok_jenis
    """, params)

    # ── Rekap per Kelompok Diameter ──
    # Kelas diameter dihitung dari diameter_cm, bukan kolom tersimpan yang
    # penulisannya bercampur ('KBK' / '10-19 cm' / 'KB (30-39)' untuk kelas sama).
    kelas_sql = sql_kelas_expr("diameter_cm")
    per_kel_diam = query(f"""
        SELECT ({kelas_sql})            AS kelompok_diameter,
               kelompok_jenis,
               COUNT(*)                    AS pohon,
               COALESCE(SUM(volume_m3),0)  AS volume
        FROM t_lhc {w}
        GROUP BY ({kelas_sql}), kelompok_jenis
        ORDER BY
            CASE ({kelas_sql})
                WHEN '10-19 cm' THEN 1 WHEN '20-29 cm' THEN 2 WHEN '30-39 cm' THEN 3
                WHEN '40-49 cm' THEN 4 WHEN '50-59 cm' THEN 5 WHEN '60 cm Up' THEN 6 ELSE 7 END,
            kelompok_jenis
    """, params)

    # ── Rekap per Sortimen ──
    sortimen_sql = sql_sortimen_expr("diameter_cm")
    per_sortimen = query(f"""
        SELECT ({sortimen_sql})         AS sortimen,
               kelompok_jenis,
               COUNT(*)                    AS pohon,
               COALESCE(SUM(volume_m3),0)  AS volume,
               COALESCE(AVG(diameter_cm),0) AS avg_diameter
        FROM t_lhc {w}
        GROUP BY ({sortimen_sql}), kelompok_jenis
        ORDER BY 1, kelompok_jenis
    """, params)

    # ── Rekap per Blok × Petak ──
    per_blok = query(f"""
        SELECT kode_blok, id_petak,
               COUNT(*)                    AS pohon,
               COALESCE(SUM(volume_m3),0)  AS volume,
               COUNT(DISTINCT jenis)       AS jenis,
               COUNT(*) FILTER(WHERE kelompok_jenis='Meranti') AS meranti,
               COUNT(*) FILTER(WHERE kelompok_jenis='RC')      AS rc
        FROM t_lhc {w}
        GROUP BY kode_blok, id_petak
        ORDER BY kode_blok, id_petak
    """, params)

    # ── Top jenis ──
    per_jenis = query(f"""
        SELECT jenis, kelompok_jenis, ({sortimen_sql}) AS sortimen,
               COUNT(*)                    AS pohon,
               COALESCE(SUM(volume_m3),0)  AS volume,
               COALESCE(AVG(diameter_cm),0) AS avg_diameter
        FROM t_lhc {w}
        GROUP BY jenis, kelompok_jenis, ({sortimen_sql})
        ORDER BY pohon DESC LIMIT 20
    """, params)

    # ── Rekap per Blok (summary level) - selalu tanpa filter blok ──
    per_blok_summary = query(f"""
        SELECT kode_blok,
               COUNT(*)                    AS pohon,
               COALESCE(SUM(volume_m3),0)  AS volume,
               COUNT(DISTINCT id_petak)    AS jumlah_petak,
               COUNT(DISTINCT jenis)       AS jumlah_jenis,
               COUNT(*) FILTER(WHERE kelompok_jenis='Meranti') AS meranti_pohon,
               COALESCE(SUM(volume_m3) FILTER(WHERE kelompok_jenis='Meranti'),0) AS meranti_volume,
               COUNT(*) FILTER(WHERE kelompok_jenis='RC')      AS rc_pohon,
               COALESCE(SUM(volume_m3) FILTER(WHERE kelompok_jenis='RC'),0)      AS rc_volume,
               COUNT(*) FILTER(WHERE ({sortimen_sql}) = 'KBK') AS kbk,
               COUNT(*) FILTER(WHERE ({sortimen_sql}) = 'KBS') AS kbs,
               COUNT(*) FILTER(WHERE ({sortimen_sql}) = 'KB')  AS kb
        FROM t_lhc
        GROUP BY kode_blok ORDER BY {sql_urut_blok("kode_blok")}
    """)

    return jsonify({
        "summary":          summary,
        "per_kelompok":     per_kelompok,
        "per_kel_diam":     per_kel_diam,
        "per_sortimen":     per_sortimen,
        "per_blok":         per_blok,
        "per_blok_summary": per_blok_summary,
        "per_jenis":        per_jenis,
    })


# ─────────────────────────────────────────────────────────
# LIST BLOK (untuk dropdown filter & konfirmasi hapus)
# ─────────────────────────────────────────────────────────
@bp_lhc.route("/blok-list", methods=["GET"])
@jwt_required()
def list_blok():
    rows = query(f"""
        SELECT kode_blok,
               COUNT(*)                   AS pohon,
               COALESCE(SUM(volume_m3),0) AS volume,
               MIN(tanggal_lhc)           AS tgl_awal,
               MAX(tanggal_lhc)           AS tgl_akhir
        FROM t_lhc GROUP BY kode_blok ORDER BY {sql_urut_blok("kode_blok")}
    """)
    return jsonify(rows)


# ─────────────────────────────────────────────────────────
# DELETE
# ─────────────────────────────────────────────────────────
@bp_lhc.route("/<int:id_rec>", methods=["DELETE"])
@jwt_required()
@edit_required()
def delete_lhc(id_rec):
    old = query("SELECT * FROM t_lhc WHERE id=%s", (id_rec,), one=True)
    if not old:
        return jsonify({"error": "Tidak ditemukan"}), 404
    execute("DELETE FROM t_lhc WHERE id=%s", (id_rec,))
    audit_log("t_lhc", id_rec, "DELETE", dict(old), None, _uid())
    return jsonify({"ok": True})

@bp_lhc.route("/hapus-blok", methods=["DELETE"])
@jwt_required()
@edit_required()
def hapus_blok():
    blok = (request.get_json() or {}).get("kode_blok","")
    if not blok: return jsonify({"error": "kode_blok wajib"}), 400
    n = query("SELECT COUNT(*) AS n FROM t_lhc WHERE kode_blok=%s", (blok,), one=True)["n"]
    execute("DELETE FROM t_lhc WHERE kode_blok=%s", (blok,))
    return jsonify({"ok": True, "pesan": f"{n} data dihapus"})
