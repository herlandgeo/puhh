"""
routes/pengukuran.py - Upload & Manajemen Data Pengukuran (LHC)
Template: Excel (.xlsx) dengan 13 kolom sesuai urutan permintaan
Upload  : bisa .xlsx atau .csv (semicolon/comma auto-detect)
"""
import csv, io, math, json, datetime, re
from flask import Blueprint, jsonify, request, Response, send_file
from utils.galat import ramah
from flask_jwt_extended import jwt_required, get_jwt_identity
from database import query, execute
from utils.auth_helper import role_required
from utils.audit_helper import audit_log

bp_pengukuran = Blueprint("pengukuran", __name__, url_prefix="/api/pengukuran")

def _uid():
    try: return int(get_jwt_identity())
    except: return None

# ── Urutan kolom PERSIS sesuai permintaan ────────────────
COLUMNS = [
    # (key_internal,        label_excel,          contoh_1,              contoh_2)
    ("id_batang",           "ID Batang",           "BTG-2025-001",        "BTG-2025-002"),
    ("tanggal_pengukuran",  "Tanggal Pengukuran",  "2025-01-15",          "2025-01-15"),
    ("blok_rkt",            "Blok RKT",            "THPB-KUKAR-RKT 2026","THPB-KUKAR-RKT 2026"),
    ("petak",               "Petak",               "001",                 "002"),
    ("kode_tpn",            "TPn",                 "TPN-001",             ""),
    ("jenis",               "Jenis",               "Meranti Merah",       "Bangkirai"),
    ("id_barcode",          "ID Barcode",          "BC-001",              "BC-002"),
    ("no_pohon",            "Nomor Pohon",         "101",                 "201"),
    ("panjang",             "Panjang (m)",         "6.50",                "5.00"),
    ("diameter_pangkal",    "Diameter Pangkal (cm)","48.0",               "52.0"),
    ("diameter_ujung",      "Diameter Ujung (cm)", "44.0",                "48.0"),
    ("diameter_rata",       "Diameter Rata-Rata (cm)","46.0",             "50.0"),
    ("volume",              "Volume (m³)",         "",                    ""),   # kosong = auto-hitung
    ("keterangan",          "Keterangan",          "",                    "Contoh data"),
    ("kontraktor",          "Kontraktor",          "PT. Contoh Jaya",     ""),
    ("gr",                  "GR (m³)",             "0.2500",              ""),
    ("pct_gr",              "Persen GR (%)",       "10.00",               ""),
    ("vol_gr",              "Volume GR (m³)",      "",                    ""),  # kosong = auto-hitung dari volume × pct_gr/100
]

KEYS    = [c[0] for c in COLUMNS]
LABELS  = [c[1] for c in COLUMNS]
WAJIB   = ["id_batang","tanggal_pengukuran","blok_rkt","petak","jenis","id_barcode",
           "no_pohon","panjang","diameter_pangkal","diameter_ujung","diameter_rata"]

# ── Alias untuk toleransi variasi nama kolom ─────────────
ALIAS = {
    "id batang":"id_batang","id_kayu":"id_batang","id kayu":"id_batang",
    "tanggal":"tanggal_pengukuran","tgl":"tanggal_pengukuran","tgl pengukuran":"tanggal_pengukuran",
    "tanggal pengukuran":"tanggal_pengukuran",
    "blok":"blok_rkt","blok rkt":"blok_rkt","kode blok":"blok_rkt","kode_blok":"blok_rkt",
    "jenis kayu":"jenis",
    "id barcode":"id_barcode","barcode":"id_barcode","id_barcode":"id_barcode",
    "nomor pohon":"no_pohon","no pohon":"no_pohon","no_pohon":"no_pohon",
    "panjang (m)":"panjang","panjang m":"panjang",
    "diameter pangkal (cm)":"diameter_pangkal","diameter pangkal":"diameter_pangkal","d pangkal":"diameter_pangkal","d.pangkal":"diameter_pangkal",
    "diameter ujung (cm)":"diameter_ujung","diameter ujung":"diameter_ujung","d ujung":"diameter_ujung","d.ujung":"diameter_ujung",
    "diameter rata-rata (cm)":"diameter_rata","diameter rata rata (cm)":"diameter_rata",
    "diameter rata-rata":"diameter_rata","diameter rata rata":"diameter_rata",
    "diameter rata":"diameter_rata","d rata":"diameter_rata","d.rata":"diameter_rata",
    "volume (m³)":"volume","volume m3":"volume","volume m³":"volume","vol":"volume","volume_m3":"volume",
    "kontraktor pelaksana":"kontraktor","nama kontraktor":"kontraktor","nama_kontraktor":"kontraktor","contractor":"kontraktor",
    "gr":"gr","gr (m³)":"gr","gr m3":"gr","gr m³":"gr",
    "persen gr":"pct_gr","persen gr (%)":"pct_gr","% gr":"pct_gr","pct gr":"pct_gr","pct_gr":"pct_gr",
    "volume gr":"vol_gr","volume gr (m³)":"vol_gr","vol gr":"vol_gr","vol gr m3":"vol_gr","vol_gr":"vol_gr",
    "tpn":"kode_tpn","kode tpn":"kode_tpn","kode_tpn":"kode_tpn","tempat pengumpulan":"kode_tpn",
    "tpn (kode)":"kode_tpn","nama tpn":"kode_tpn",
}

def norm_key(raw):
    return ALIAS.get(raw.strip().lower(), raw.strip().lower().replace(" ","_").replace("-","_").replace("(","").replace(")","").replace("³","3").strip("_"))

# ── Jenis → Kelompok ─────────────────────────────────────
_JENIS_MAP = None
def get_jenis_map():
    global _JENIS_MAP
    if _JENIS_MAP is None:
        rows = query("SELECT LOWER(nama_jenis) AS nama, kelompok FROM m_jenis_kayu WHERE status='Aktif'")
        _JENIS_MAP = {r["nama"]: r["kelompok"] for r in rows}
    return _JENIS_MAP

def detect_kelompok(jenis_str):
    if not jenis_str: return "RC"
    jm  = get_jenis_map()
    key = jenis_str.strip().lower()
    if key in jm: return jm[key]
    for nama, kel in jm.items():
        if nama in key or key in nama: return kel
    meranti_kw = ["meranti","bangkirai","kapur","keruing","kulim","kenuar",
                  "jelutung","merawan","mersawa","nyatoh","palapi","resak"]
    for kw in meranti_kw:
        if kw in key: return "Meranti"
    return "RC"

def detect_kontraktor(id_kayu):
    """Auto-detect kontraktor dari prefix id_kayu: L → Lubrisindo, selainnya → Esindo."""
    if id_kayu and id_kayu.strip().upper().startswith("L"):
        return "PT Lubrisindo Jaya Gemilang"
    return "PT Esindo Rizky Buana"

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

def hitung_vol(panjang, d_rata):
    """Volume kayu bulat rumus SNI (Brereton): V = 0,7854 × D² × P / 10.000.

    D = diameter rata-rata (cm), P = panjang (m), hasil m³ dibulatkan 2 desimal
    secara setengah-ke-atas (sama dengan ROUND di Excel). round() bawaan Python
    tidak dipakai karena membulatkan ke bilangan genap (mis. 0,125 -> 0,12).
    """
    from decimal import Decimal, ROUND_HALF_UP
    try:
        d = math.floor(float(d_rata) * 100) / 100  # rounddown 2 desimal sesuai ketentuan
        v = Decimal("0.7854") * Decimal(str(d)) ** 2 * Decimal(str(float(panjang))) / Decimal(10000)
        return float(v.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP))
    except Exception:
        return 0.0

def parse_tgl(s):
    if s is None or s == "": return None
    # openpyxl mengembalikan date / datetime object langsung
    if isinstance(s, (datetime.date, datetime.datetime)):
        return s.date().isoformat() if isinstance(s, datetime.datetime) else s.isoformat()
    # Excel serial number (float/int) - openpyxl kadang kirim ini
    if isinstance(s, (int, float)):
        try:
            base = datetime.date(1899, 12, 30)
            return (base + datetime.timedelta(days=int(s))).isoformat()
        except: return None
    s = str(s).strip()
    if not s or s.lower() in ("none","nat","-","nan"): return None
    # Coba berbagai format string
    for fmt in ("%Y-%m-%d", "%d/%m/%Y", "%d-%m-%Y", "%Y/%m/%d",
                "%d.%m.%Y", "%m/%d/%Y", "%d %b %Y", "%d %B %Y"):
        try: return datetime.datetime.strptime(s, fmt).date().isoformat()
        except ValueError: pass
    return None


# ─────────────────────────────────────────────────────────
# TEMPLATE EXCEL
# ─────────────────────────────────────────────────────────
@bp_pengukuran.route("/template", methods=["GET"])
@jwt_required()
def download_template():
    try:
        from openpyxl import Workbook
        from openpyxl.styles import (PatternFill, Font, Alignment,
                                     Border, Side, numbers)
        from openpyxl.utils import get_column_letter

        wb = Workbook()
        ws = wb.active
        ws.title = "Data Pengukuran"

        # ── Style ──
        fill_header   = PatternFill("solid", fgColor="0D7A6E")   # teal gelap
        fill_wajib    = PatternFill("solid", fgColor="E8F8F6")   # teal muda
        fill_opsional = PatternFill("solid", fgColor="FFF8E7")   # kuning muda
        fill_contoh   = PatternFill("solid", fgColor="F8FFFE")   # sangat muda
        font_header   = Font(name="DIN Light", bold=True, color="FFFFFF", size=11)
        font_wajib    = Font(name="DIN Light", bold=True, color="0D7A6E", size=10)
        font_opsional = Font(name="DIN Light", color="92400E", size=10)
        font_contoh   = Font(name="DIN Light", color="374151", size=10)
        align_center  = Alignment(horizontal="center", vertical="center", wrap_text=True)
        align_left    = Alignment(horizontal="left",   vertical="center")
        thin_border   = Border(
            left=Side(style="thin",color="CBD5E1"),
            right=Side(style="thin",color="CBD5E1"),
            top=Side(style="thin",color="CBD5E1"),
            bottom=Side(style="thin",color="CBD5E1"),
        )
        thick_bottom  = Border(
            left=Side(style="thin",color="CBD5E1"),
            right=Side(style="thin",color="CBD5E1"),
            top=Side(style="thin",color="CBD5E1"),
            bottom=Side(style="medium",color="0D7A6E"),
        )

        OPSIONAL = {"volume","keterangan","kontraktor","gr","pct_gr","vol_gr","kode_tpn"}

        # ── Baris 1: Judul ──
        ws.merge_cells("A1:Q1")
        c = ws["A1"]
        c.value = "TEMPLATE DATA PENGUKURAN - PT. ITCI Kartika Utama"
        c.font  = Font(name="DIN Light", bold=True, size=12, color="0D7A6E")
        c.alignment = Alignment(horizontal="center", vertical="center")
        ws.row_dimensions[1].height = 28

        # ── Baris 2: Sub-judul ──
        ws.merge_cells("A2:Q2")
        c = ws["A2"]
        c.value = "Isi data mulai baris 5. Kolom berwarna HIJAU wajib diisi. Kolom KUNING boleh kosong (Volume dihitung otomatis)."
        c.font  = Font(name="DIN Light", italic=True, size=9, color="6B7280")
        c.alignment = Alignment(horizontal="center", vertical="center")
        ws.row_dimensions[2].height = 18

        ws.row_dimensions[3].height = 6  # spacer

        # ── Baris 4: Header ──
        ws.row_dimensions[4].height = 36
        for col_idx, (key, label, _, _) in enumerate(COLUMNS, start=1):
            c = ws.cell(row=4, column=col_idx, value=label)
            c.font      = font_header
            c.fill      = fill_header
            c.alignment = align_center
            c.border    = thick_bottom

        TGL_COL = KEYS.index("tanggal_pengukuran") + 1  # nomor kolom tanggal (1-based)
        DATE_FMT = "DD/MM/YYYY"  # format tampilan di Excel - user tinggal klik date picker

        # ── Baris 5-6: Contoh data ──
        for row_i, ex_idx in [(5, 2), (6, 3)]:
            ws.row_dimensions[row_i].height = 18
            for col_idx, col in enumerate(COLUMNS, start=1):
                val = col[ex_idx]
                if col_idx == TGL_COL and val:
                    # Simpan sebagai date object agar Excel tampilkan calendar picker
                    try:
                        val = datetime.datetime.strptime(val, "%Y-%m-%d").date()
                    except (ValueError, TypeError): pass
                c   = ws.cell(row=row_i, column=col_idx, value=val)
                c.font      = font_contoh
                c.fill      = fill_contoh
                c.alignment = align_left
                c.border    = thin_border
                if col_idx == TGL_COL:
                    c.number_format = DATE_FMT

        # ── Baris 7+: Area isi (30 baris kosong bergaris) ──
        for row_i in range(7, 37):
            ws.row_dimensions[row_i].height = 18
            for col_idx, (key,_,_,_) in enumerate(COLUMNS, start=1):
                c = ws.cell(row=row_i, column=col_idx, value="")
                c.fill   = fill_wajib if key not in OPSIONAL else fill_opsional
                c.font   = Font(name="DIN Light", size=10)
                c.border = thin_border
                c.alignment = align_left
                if col_idx == TGL_COL:
                    c.number_format = DATE_FMT

        # ── Lebar kolom ──
        col_widths = [18,18,26,8,22,16,13,10,20,18,22,12,22,26,12,13,15]
        for i, w in enumerate(col_widths, start=1):
            ws.column_dimensions[get_column_letter(i)].width = w

        # ── Freeze header ──
        ws.freeze_panes = "A5"

        # ── Sheet petunjuk ──
        ws2 = wb.create_sheet("Petunjuk")
        petunjuk = [
            ("PETUNJUK PENGISIAN", True, "0D7A6E"),
            ("","",""),
            ("Kolom Wajib Diisi (latar HIJAU):", True, "0D7A6E"),
            ("• ID Batang       - Kode unik batang, contoh: BTG-2025-001","",""),
            ("• Tanggal Pengukuran - Format: YYYY-MM-DD, contoh: 2025-01-15","",""),
            ("• Blok RKT        - Tulis sama persis dengan Master Blok RKT, mis. THPB-KUKAR-RKT 2026","",""),
            ("• Petak           - Nomor petak, contoh: 001","",""),
            ("• Jenis           - Nama jenis kayu, contoh: Meranti Merah","",""),
            ("• Nomor Pohon     - Nomor urut pohon","",""),
            ("• Panjang (m)     - Panjang batang dalam meter, contoh: 6.50","",""),
            ("• Diameter Pangkal (cm) - Diameter pangkal dalam cm","",""),
            ("• Diameter Ujung (cm)  - Diameter ujung dalam cm","",""),
            ("• Diameter Rata-Rata (cm) - Rata-rata diameter pangkal & ujung","",""),
            ("","",""),
            ("Kolom Opsional (latar KUNING):", True, "92400E"),
            ("• ID Barcode      - Nomor barcode/QR, boleh dikosongkan","",""),
            ("• Volume (m³)     - Jika dikosongkan, dihitung OTOMATIS rumus SNI: V = 0,7854 × D² × P / 10.000 (D cm, P m), dibulatkan 2 desimal","",""),
            ("• Keterangan      - Catatan tambahan, boleh dikosongkan","",""),
            ("• Kontraktor      - Nama kontraktor pelaksana pengukuran, boleh dikosongkan","",""),
            ("• GR (m³)        - Nilai Gross Reduction dalam m³, boleh dikosongkan","",""),
            ("• Persen GR (%)  - Persentase GR (0-100), boleh dikosongkan","",""),
            ("• Volume GR (m³) - Jika dikosongkan, dihitung OTOMATIS dari Volume × Persen GR / 100","",""),
            ("","",""),
            ("Auto-Generate oleh Sistem:", True, "1D4ED8"),
            ("• Kelompok Jenis  - Otomatis dari nama jenis (Meranti / RC)","",""),
            ("• Kelompok Diameter - Otomatis dari diameter rata-rata:","",""),
            ("  10-19 cm  |  20-29 cm  |  30-39 cm  |  40-49 cm  |  50-59 cm  |  60 cm Up","",""),
        ]
        ws2.column_dimensions["A"].width = 70
        for ri, (text, bold, color) in enumerate(petunjuk, start=1):
            c = ws2.cell(row=ri, column=1, value=text)
            c.font = Font(name="DIN Light", bold=bool(bold),
                          color=color if color else "374151", size=10)
            ws2.row_dimensions[ri].height = 16

        # ── Simpan ke buffer ──
        buf = io.BytesIO()
        wb.save(buf)
        buf.seek(0)
        return send_file(
            buf,
            mimetype="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            as_attachment=True,
            download_name="PUHH_Template_Pengukuran.xlsx"
        )
    except ImportError:
        return jsonify({"error": "openpyxl belum terinstall. Jalankan: pip install openpyxl"}), 500


# ─────────────────────────────────────────────────────────
# UPLOAD - terima .xlsx DAN .csv (semicolon/comma)
# ─────────────────────────────────────────────────────────
def _norm_teks(v):
    """Huruf besar, spasi rapat: 'Meranti  merah ' == 'MERANTI MERAH'."""
    return re.sub(r"\s+", " ", str(v or "").strip()).upper()


def petak_cocok(a, b):
    """Petak sama, atau salah satunya turunan dari yang lain.

    Turunan = petak induk + akhiran huruf/pemisah (B05 -> B05A, B05B, B05.1). Akhiran ANGKA
    berarti petak lain (B05 bukan induk B051), jadi tidak dianggap cocok.
    """
    a, b = _norm_teks(a), _norm_teks(b)
    if a == b:
        return True
    pendek, panjang = sorted((a, b), key=len)
    return bool(pendek) and panjang.startswith(pendek) and not panjang[len(pendek)].isdigit()


def cocokkan_lhc(isian, lhc):
    """Bandingkan isian baris pengukuran dengan pohon yang sama di LHC.

    Mengembalikan [(kolom, pesan)] untuk tiap perbedaan; kosong = cocok.
    Hanya dibandingkan bila kedua sisi terisi (sisi kosong sudah dilaporkan sebagai kolom wajib).
    """
    beda = []
    if isian["blok"] and lhc["blok"] and _norm_teks(isian["blok"]) != _norm_teks(lhc["blok"]):
        beda.append(("Blok", f"Blok '{isian['blok']}' tidak cocok dengan blok LHC '{lhc['blok']}'"))
    if isian["petak"] and lhc["petak"] and not petak_cocok(isian["petak"], lhc["petak"]):
        beda.append(("Petak", f"Petak '{isian['petak']}' tidak cocok dengan petak LHC '{lhc['petak']}' "
                              f"(anak petak boleh, asal induknya sama)"))
    if isian["jenis"] and lhc["jenis"] and _norm_teks(isian["jenis"]) != _norm_teks(lhc["jenis"]):
        beda.append(("Jenis", f"Jenis '{isian['jenis']}' tidak cocok dengan jenis LHC '{lhc['jenis']}'"))
    p_pohon, l_pohon = str(isian["no_pohon"] or "").strip(), str(lhc["no_pohon"] or "").strip()
    if p_pohon and l_pohon:
        sama = p_pohon == l_pohon
        if not sama:
            try:
                sama = int(float(p_pohon)) == int(float(l_pohon))
            except (TypeError, ValueError):
                sama = False
        if not sama:
            beda.append(("No. Pohon", f"No. Pohon '{p_pohon}' tidak cocok dengan No. Pohon LHC '{l_pohon}'"))
    return beda


@bp_pengukuran.route("/upload", methods=["POST"])
@jwt_required()
@role_required("operator")
def upload_csv():
    global _JENIS_MAP
    _JENIS_MAP = None

    if "file" not in request.files:
        return jsonify({"error": "File tidak ditemukan"}), 400

    f    = request.files["file"]
    name = f.filename.lower()

    # ── Baca rows dari xlsx atau csv ──
    raw_rows = []
    headers  = []

    if name.endswith(".xlsx") or name.endswith(".xls"):
        # ── Baca Excel ──
        try:
            from openpyxl import load_workbook
            content = io.BytesIO(f.read())
            wb = load_workbook(content, read_only=True, data_only=True)
            ws = wb.active

            # Cari baris header (ada teks "ID Batang" / "id_batang")
            header_row = None
            for ri, row in enumerate(ws.iter_rows(values_only=True), start=1):
                vals = [str(v or "").strip() for v in row]
                if any(norm_key(v) in KEYS for v in vals if v):
                    headers   = vals
                    header_row = ri
                    break

            if not headers:
                return jsonify({"error": "Tidak ditemukan baris header di file Excel. Gunakan template yang disediakan."}), 400

            for row in ws.iter_rows(min_row=header_row+1, values_only=True):
                vals = list(row)
                if all(v is None or str(v).strip() == "" for v in vals):
                    continue
                raw_rows.append(dict(zip(headers, vals)))

        except Exception as e:
            return jsonify({"error": f"Gagal membaca Excel: {str(e)}"}), 400

    elif name.endswith(".csv"):
        # ── Baca CSV - auto-detect encoding & delimiter ──
        for enc in ("utf-8-sig","utf-8","latin-1"):
            try:
                f.seek(0)
                content = f.read().decode(enc)
                break
            except UnicodeDecodeError: pass
        else:
            return jsonify({"error": "Gagal membaca CSV. Gunakan encoding UTF-8"}), 400

        # Auto-detect delimiter: semicolon atau comma
        first_line = content.split("\n")[0]
        delimiter  = ";" if first_line.count(";") > first_line.count(",") else ","

        reader = csv.DictReader(io.StringIO(content), delimiter=delimiter)
        if not reader.fieldnames:
            return jsonify({"error": "File CSV kosong"}), 400
        headers = list(reader.fieldnames)
        for row in reader:
            raw_rows.append(dict(row))
    else:
        return jsonify({"error": "Format file tidak didukung. Gunakan .xlsx atau .csv"}), 400

    if not raw_rows:
        return jsonify({"error": "File tidak mengandung data (hanya header)"}), 400

    # ── Normalisasi header ──
    hmap = { h: norm_key(h) for h in headers }

    # Cek header wajib
    mapped_keys = set(hmap.values())
    missing = [k for k in WAJIB if k not in mapped_keys]
    if missing:
        label_missing = [LABELS[KEYS.index(k)] for k in missing if k in KEYS]
        return jsonify({
            "error": f"Kolom wajib tidak ditemukan: {', '.join(label_missing)}",
            "tip": "Pastikan menggunakan template yang didownload dari sistem"
        }), 400

    # Baris dengan ID Barcode yang tidak ada di LHC ditampung terpisah:
    # keberadaannya membatalkan SELURUH upload (lihat pemeriksaan di bawah).
    rows_bc_err = []

    # ── Pre-load set id_barcode dari t_lhc untuk validasi ──
    lhc_pohon = {}          # barcode (huruf besar) -> {blok, petak, no_pohon, jenis} dari LHC
    for r in query("""
            SELECT TRIM(id_barcode) AS bc, TRIM(COALESCE(kode_blok,'')) AS blok,
                   TRIM(COALESCE(id_petak,'')) AS petak,
                   COALESCE(no_pohon::text,'') AS no_pohon,
                   TRIM(COALESCE(jenis,'')) AS jenis
            FROM t_lhc
            WHERE id_barcode IS NOT NULL AND TRIM(id_barcode) <> ''"""):
        lhc_pohon.setdefault(r["bc"].upper(), {"blok": r["blok"], "petak": r["petak"],
                                               "no_pohon": r["no_pohon"], "jenis": r["jenis"]})

    # ── Proses tiap baris ──
    rows_ok  = []
    rows_err = []

    for i, raw in enumerate(raw_rows, start=2):
        # Normalisasi key - tanggal tetap raw, yang lain di-string
        row = {}
        for orig_k, v in raw.items():
            nk = hmap.get(orig_k, norm_key(orig_k))
            if nk == "tanggal_pengukuran":
                row[nk] = v  # biarkan raw (date object / string / number)
            else:
                row[nk] = (str(v) if v is not None else "").strip()

        # Skip baris benar-benar kosong
        if not any(row.get(k,"") for k in WAJIB):
            continue

        errs = []

        def get(k):
            v = row.get(k,"")
            if k == "tanggal_pengukuran": return v  # raw
            return v if isinstance(v, str) else (str(v) if v is not None else "")

        # Validasi wajib
        for k in WAJIB:
            val = get(k)
            is_empty = (val is None or val == "" or str(val).strip() == "")
            if is_empty:
                label = LABELS[KEYS.index(k)] if k in KEYS else k
                errs.append(f"'{label}' kosong")

        # Parse numerik
        def parse_num(k, label):
            v = get(k)
            if not v: return None, f"'{label}' kosong"
            try:
                n = float(v.replace(",","."))
                if n <= 0: return None, f"'{label}' harus > 0"
                return round(n,4), None
            except: return None, f"'{label}' bukan angka (isi: {v!r})"

        panjang,   e1 = parse_num("panjang",          "Panjang")
        d_pangkal, e2 = parse_num("diameter_pangkal",  "Diameter Pangkal")
        d_ujung,   e3 = parse_num("diameter_ujung",    "Diameter Ujung")
        d_rata,    e4 = parse_num("diameter_rata",      "Diameter Rata-Rata")

        for e in [e1,e2,e3,e4]:
            if e and e not in errs: errs.append(e)

        # Diameter pangkal WAJIB >= diameter ujung (batang mengecil ke ujung).
        if d_pangkal is not None and d_ujung is not None and d_pangkal < d_ujung:
            errs.append(
                f"Diameter pangkal ({d_pangkal} cm) lebih kecil dari diameter ujung "
                f"({d_ujung} cm) - tidak valid")

        # Tanggal
        tgl = parse_tgl(get("tanggal_pengukuran"))
        if get("tanggal_pengukuran") and not tgl:
            errs.append(f"Tanggal format salah ({get('tanggal_pengukuran')!r}), gunakan YYYY-MM-DD")

        # Cocokkan dengan pohon yang sama di LHC: ID Barcode (suffix .NN potongan bucking dilepas),
        # Blok, Petak, Jenis, dan Nomor Pohon. Satu saja berbeda = data ini bukan pohon LHC tersebut,
        # jadi seluruh berkas ditolak (lihat pemeriksaan di bawah).
        bc_raw  = get("id_barcode").strip()
        bc_base = re.sub(r'\.\d+$', '', bc_raw) if bc_raw else ""
        if not bc_raw:
            beda = [("ID Barcode", "ID Barcode kosong")]
        elif bc_base.upper() not in lhc_pohon:
            beda = [("ID Barcode", f"ID Barcode '{bc_raw}' tidak terdaftar di LHC")]
        else:
            beda = cocokkan_lhc(
                {"blok": get("blok_rkt"), "petak": get("petak"),
                 "jenis": get("jenis"), "no_pohon": get("no_pohon")},
                lhc_pohon[bc_base.upper()])
        if beda:
            errs.extend(pesan for _, pesan in beda if pesan not in errs)
            rows_bc_err.append({"baris": i,
                                "id_batang": get("id_batang") or "?",
                                "id_barcode": bc_raw or "(kosong)",
                                "kolom": [kolom for kolom, _ in beda],
                                "error": "; ".join(pesan for _, pesan in beda)})

        if errs:
            rows_err.append({"baris":i, "id_batang":get("id_batang") or "?", "error":errs})
            continue

        # Volume auto
        vol_raw = get("volume")
        try:   volume = round(float(vol_raw.replace(",",".")), 2) if vol_raw else hitung_vol(panjang, d_rata)
        except: volume = hitung_vol(panjang, d_rata)

        # GR fields (opsional)
        def parse_opt_gr(k):
            v = get(k)
            if not v: return None
            try:
                n = float(v.replace(",","."))
                return round(n, 4) if n >= 0 else None
            except: return None

        gr_val     = parse_opt_gr("gr")
        pct_gr_val = parse_opt_gr("pct_gr")
        vol_gr_raw = parse_opt_gr("vol_gr")
        # Auto-hitung vol_gr dari volume × pct_gr / 100 jika tidak diisi
        vol_gr_val = vol_gr_raw if vol_gr_raw is not None else (
            round(volume * pct_gr_val / 100, 2) if pct_gr_val is not None and volume else None
        )

        jenis = get("jenis")
        rows_ok.append({
            "id_kayu":             get("id_batang"),
            "id_barcode":          get("id_barcode") or None,
            "tanggal_pengukuran":  tgl,
            "kode_blok":           get("blok_rkt"),
            "petak":               get("petak"),
            "jenis":               jenis,
            "kelompok_jenis":      detect_kelompok(jenis),
            "no_pohon":            get("no_pohon"),
            "panjang_m":           panjang,
            "diameter_pangkal_cm": d_pangkal,
            "diameter_ujung_cm":   d_ujung,
            "diameter_rata_cm":    d_rata,
            "volume_m3":           volume,
            "kelompok_diameter":   kel_diameter(d_rata),
            "keterangan":          get("keterangan") or None,
            "kontraktor":          get("kontraktor") or detect_kontraktor(get("id_batang")),
            "kode_tpn":            (get("kode_tpn") or "").strip() or None,
            "gr":                  gr_val,
            "pct_gr":              pct_gr_val,
            "vol_gr":              vol_gr_val,
        })

    # ── TPn harus terdaftar di master ───────────────────────────────────
    # Kolomnya boleh kosong, tapi kalau diisi harus cocok dengan m_tpn — baik
    # kodenya maupun namanya — supaya TPn di pengukuran bisa dipakai lintas
    # laporan tanpa ejaan bebas.
    tpn_dipakai = {str(r.get("kode_tpn")).strip() for r in rows_ok if r.get("kode_tpn")}
    if tpn_dipakai:
        master = query("SELECT kode_tpn, nama_tpn FROM m_tpn")
        peta = {}
        for m in master:
            peta[str(m["kode_tpn"]).strip().lower()] = m["kode_tpn"]
            if m.get("nama_tpn"):
                peta[str(m["nama_tpn"]).strip().lower()] = m["kode_tpn"]
        asing = sorted({t for t in tpn_dipakai if t.lower() not in peta})
        if asing:
            return jsonify({
                "error": f"TPn tidak terdaftar di master: {', '.join(asing[:10])}"
                         + (f" (+{len(asing)-10} lainnya)" if len(asing) > 10 else ""),
                "tip": "Tambahkan TPn lewat Master > TPn, atau kosongkan kolom TPn.",
            }), 422
        for r in rows_ok:
            if r.get("kode_tpn"):
                r["kode_tpn"] = peta[str(r["kode_tpn"]).strip().lower()]

    # ── ID Barcode asing = batalkan SELURUH upload ──────────────────────
    # Data pengukuran harus bisa ditelusuri ke pohon di LHC. Satu baris pun
    # yang barcode-nya tidak dikenal membuat berkas ditolak seluruhnya supaya
    # tidak ada data separuh masuk yang sulit ditelusuri belakangan.
    if rows_bc_err:
        tak_dikenal = sorted({b["id_barcode"] for b in rows_bc_err
                              if "tidak terdaftar" in b["error"] or b["id_barcode"] == "(kosong)"})
        contoh = "; ".join(f"baris {b['baris']}: {b['error']}" for b in rows_bc_err[:3])
        from collections import Counter
        per_kolom = dict(Counter(k for b in rows_bc_err for k in b["kolom"]))
        return jsonify({
            "error": (f"Upload dibatalkan: {len(rows_bc_err)} baris tidak cocok dengan data LHC. "
                      f"{contoh}{' …' if len(rows_bc_err) > 3 else ''}. "
                      "Tidak ada data yang disimpan."),
            "tip": ("Setiap baris harus merujuk pohon yang sama di LHC: ID Barcode terdaftar, serta Blok, "
                    "Petak, Jenis, dan Nomor Pohon sama. Anak petak (mis. 'B05A' untuk LHC 'B05') boleh "
                    "asal induknya sama; akhiran angka dianggap petak lain."),
            "total_error": len(rows_bc_err),
            "ringkas_kolom": per_kolom,
            "detail_error": rows_bc_err[:20],
            "barcode_tidak_dikenal": tak_dikenal[:50],
        }), 422

    if not rows_ok:
        return jsonify({
            "error": "Tidak ada data valid yang bisa diimport",
            "total_error": len(rows_err),
            "detail_error": rows_err[:10]
        }), 422

    # ── Batch insert ──
    inserted = duplicate = 0
    for r in rows_ok:
        try:
            execute("""
                INSERT INTO t_lhc_pengukuran
                  (id_kayu, id_barcode, tanggal_pengukuran, kode_blok, petak,
                   jenis, kelompok_jenis, no_pohon, panjang_m,
                   diameter_pangkal_cm, diameter_ujung_cm, diameter_rata_cm,
                   volume_m3, kelompok_diameter, keterangan, kontraktor,
                   gr, pct_gr, vol_gr, kode_tpn)
                VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
                ON CONFLICT (id_kayu) DO NOTHING
            """, (
                r["id_kayu"], r["id_barcode"], r["tanggal_pengukuran"],
                r["kode_blok"], r["petak"], r["jenis"], r["kelompok_jenis"],
                r["no_pohon"], r["panjang_m"], r["diameter_pangkal_cm"],
                r["diameter_ujung_cm"], r["diameter_rata_cm"], r["volume_m3"],
                r["kelompok_diameter"], r["keterangan"], r["kontraktor"],
                r["gr"], r["pct_gr"], r["vol_gr"], r.get("kode_tpn")
            ))
            inserted += 1
        except Exception as e:
            if "unique" in str(e).lower() or "duplicate" in str(e).lower():
                duplicate += 1
            else:
                rows_err.append({"baris":"-","id_batang":r["id_kayu"],"error":[str(e)]})

    return jsonify({
        "ok":          True,
        "berhasil":    inserted,
        "duplikat":    duplicate,
        "gagal":       len(rows_err),
        "total_baris": len(rows_ok) + len(rows_err),
        "detail_error":rows_err[:20],
        "pesan": f"{inserted} data berhasil diimport"
                 + (f", {duplicate} duplikat dilewati" if duplicate else "")
                 + (f", {len(rows_err)} baris gagal" if rows_err else "")
    })


# ─────────────────────────────────────────────────────────
# LIST, REKAP, DELETE - sama seperti sebelumnya
# ─────────────────────────────────────────────────────────
@bp_pengukuran.route("", methods=["GET"])
@jwt_required()
def list_pengukuran():
    page     = max(1, int(request.args.get("page",1)))
    per_page = min(200, max(10, int(request.args.get("per_page",50))))
    blok     = request.args.get("blok","")
    kelompok = request.args.get("kelompok","")
    kel_d    = request.args.get("kel_diam","")
    search   = request.args.get("q","").strip()

    kontraktor = request.args.get("kontraktor","")
    tgl_dari   = request.args.get("tgl_dari","").strip()
    tgl_sampai = request.args.get("tgl_sampai","").strip()
    belum_lhp        = request.args.get("belum_lhp","") in ("1","true","True")
    belum_buku_ukur  = request.args.get("belum_buku_ukur","") in ("1","true","True")

    wheres, params = [], []
    if blok:       wheres.append("kode_blok=%s");                          params.append(blok)
    if kelompok:   wheres.append("kelompok_jenis=%s");                     params.append(kelompok)
    if kel_d:      wheres.append("kelompok_diameter=%s");                  params.append(kel_d)
    if kontraktor: wheres.append("COALESCE(TRIM(kontraktor),'')=%s");      params.append(kontraktor)
    tpn = request.args.get("tpn", "")
    if tpn == "-":                                   # "-" = belum ada TPn
        wheres.append("COALESCE(TRIM(kode_tpn),'')=''")
    elif tpn:
        wheres.append("kode_tpn=%s");                                      params.append(tpn)
    if tgl_dari:   wheres.append("tanggal_pengukuran>=%s");                params.append(tgl_dari)
    if tgl_sampai: wheres.append("tanggal_pengukuran<=%s");                params.append(tgl_sampai)
    if belum_lhp:       wheres.append("COALESCE(status_lhp,'BELUM_LHP') <> 'SUDAH_LHP'")
    if belum_buku_ukur: wheres.append("id_kayu NOT IN (SELECT id_batang FROM t_buku_ukur WHERE id_batang IS NOT NULL)")
    if search:
        wheres.append("(jenis ILIKE %s OR petak ILIKE %s OR id_kayu ILIKE %s OR kode_blok ILIKE %s)")
        params += [f"%{search}%"]*4

    w = ("WHERE "+" AND ".join(wheres)) if wheres else ""
    total  = query(f"SELECT COUNT(*) AS n FROM t_lhc_pengukuran {w}", params, one=True)["n"]
    offset = (page-1)*per_page
    rows   = query(f"SELECT * FROM t_lhc_pengukuran {w} ORDER BY tanggal_pengukuran DESC NULLS LAST, id DESC LIMIT %s OFFSET %s",
                   params+[per_page, offset])
    return jsonify({"data":rows,"total":total,"page":page,"per_page":per_page,
                    "total_pages":math.ceil(total/per_page) if total else 1})


@bp_pengukuran.route("/options", methods=["GET"])
@jwt_required()
def pengukuran_options():
    bloks  = query("SELECT DISTINCT kode_blok FROM t_lhc_pengukuran WHERE kode_blok IS NOT NULL ORDER BY kode_blok")
    konts  = query("""SELECT DISTINCT COALESCE(NULLIF(TRIM(kontraktor),''), '(Tidak dicatat)') AS kontraktor
                      FROM t_lhc_pengukuran ORDER BY 1""")
    tahuns = query("""SELECT DISTINCT EXTRACT(YEAR FROM tanggal_pengukuran)::int AS tahun
                      FROM t_lhc_pengukuran WHERE tanggal_pengukuran IS NOT NULL
                      ORDER BY tahun DESC""")
    tpn_master = query("""SELECT kode_tpn, nama_tpn, kode_blok, petak FROM m_tpn
                          WHERE COALESCE(status,'Aktif')='Aktif' ORDER BY kode_tpn""")
    return jsonify({
        "blok":       [r["kode_blok"]   for r in bloks],
        "kontraktor": [r["kontraktor"]  for r in konts],
        "tahun":      [r["tahun"]       for r in tahuns],
        "tpn":        tpn_master,
    })


@bp_pengukuran.route("/rekap", methods=["GET"])
@jwt_required()
def rekap_pengukuran():
    blok       = request.args.get("blok","")
    kelompok   = request.args.get("kelompok","")
    kel_d      = request.args.get("kel_diam","")
    kontraktor = request.args.get("kontraktor","")
    tgl_dari   = request.args.get("tgl_dari","").strip()
    tgl_sampai = request.args.get("tgl_sampai","").strip()

    wheres, params = [], []
    if blok:       wheres.append("kode_blok=%s");                         params.append(blok)
    if kelompok:   wheres.append("kelompok_jenis=%s");                    params.append(kelompok)
    if kel_d:      wheres.append("kelompok_diameter=%s");                 params.append(kel_d)
    if kontraktor: wheres.append("COALESCE(TRIM(kontraktor),'')=%s");     params.append(kontraktor)
    tpn = request.args.get("tpn", "")
    if tpn == "-":                                   # "-" = belum ada TPn
        wheres.append("COALESCE(TRIM(kode_tpn),'')=''")
    elif tpn:
        wheres.append("kode_tpn=%s");                                     params.append(tpn)
    if tgl_dari:   wheres.append("tanggal_pengukuran>=%s");               params.append(tgl_dari)
    if tgl_sampai: wheres.append("tanggal_pengukuran<=%s");               params.append(tgl_sampai)
    w = ("WHERE " + " AND ".join(wheres)) if wheres else ""

    summary  = query(f"""
        SELECT COUNT(*) AS total_batang, COALESCE(SUM(volume_m3),0) AS total_volume,
               COALESCE(AVG(diameter_rata_cm),0) AS avg_diameter,
               COALESCE(AVG(panjang_m),0) AS avg_panjang,
               COUNT(DISTINCT kode_blok) AS jumlah_blok, COUNT(DISTINCT jenis) AS jumlah_jenis,
               COUNT(*) FILTER (WHERE kelompok_jenis='Meranti') AS meranti_batang,
               COALESCE(SUM(volume_m3) FILTER (WHERE kelompok_jenis='Meranti'),0) AS meranti_volume,
               COUNT(*) FILTER (WHERE kelompok_jenis='RC') AS rc_batang,
               COALESCE(SUM(volume_m3) FILTER (WHERE kelompok_jenis='RC'),0) AS rc_volume
        FROM t_lhc_pengukuran {w}""", params, one=True)

    per_kelompok = query(f"""
        SELECT kelompok_jenis,
               COUNT(*) AS batang,
               COALESCE(SUM(volume_m3),0) AS volume,
               COALESCE(AVG(diameter_rata_cm),0) AS avg_diameter
        FROM t_lhc_pengukuran {w}
        GROUP BY kelompok_jenis ORDER BY kelompok_jenis
    """, params)

    kel_diam = query(f"""
        SELECT kelompok_diameter, COUNT(*) AS batang, COALESCE(SUM(volume_m3),0) AS volume
        FROM t_lhc_pengukuran {w}
        GROUP BY kelompok_diameter
        ORDER BY CASE kelompok_diameter
            WHEN '10-19 cm' THEN 1 WHEN '20-29 cm' THEN 2 WHEN '30-39 cm' THEN 3
            WHEN '40-49 cm' THEN 4 WHEN '50-59 cm' THEN 5 WHEN '60 cm Up' THEN 6 ELSE 7 END
    """, params)

    per_blok = query(f"""
        SELECT kode_blok,
               COUNT(*) AS batang,
               COALESCE(SUM(volume_m3),0) AS volume,
               COUNT(DISTINCT jenis) AS jenis
        FROM t_lhc_pengukuran {w} GROUP BY kode_blok ORDER BY batang DESC LIMIT 20
    """, params)

    per_jenis = query(f"""
        SELECT jenis, kelompok_jenis, COUNT(*) AS batang, COALESCE(SUM(volume_m3),0) AS volume
        FROM t_lhc_pengukuran {w}
        GROUP BY jenis, kelompok_jenis ORDER BY batang DESC LIMIT 15
    """, params)

    w_bulan = (w + " AND tanggal_pengukuran IS NOT NULL") if w else "WHERE tanggal_pengukuran IS NOT NULL"
    per_bulan = query(f"""
        SELECT TO_CHAR(tanggal_pengukuran, 'YYYY-MM') AS bulan,
               TO_CHAR(tanggal_pengukuran, 'Mon YYYY') AS bulan_label,
               COUNT(*) AS batang,
               COALESCE(SUM(volume_m3),0) AS volume
        FROM t_lhc_pengukuran {w_bulan}
        GROUP BY TO_CHAR(tanggal_pengukuran,'YYYY-MM'), TO_CHAR(tanggal_pengukuran,'Mon YYYY')
        ORDER BY bulan DESC
    """, params)

    per_kontraktor = query(f"""
        SELECT COALESCE(NULLIF(TRIM(kontraktor),''), '(Tidak dicatat)') AS kontraktor,
               COUNT(*) AS batang,
               COALESCE(SUM(volume_m3),0) AS volume
        FROM t_lhc_pengukuran {w}
        GROUP BY COALESCE(NULLIF(TRIM(kontraktor),''), '(Tidak dicatat)')
        ORDER BY batang DESC
    """, params)

    return jsonify({
        "summary": summary,
        "per_kelompok": per_kelompok,
        "kel_diam": kel_diam,
        "per_blok": per_blok,
        "per_jenis": per_jenis,
        "per_bulan": per_bulan,
        "per_kontraktor": per_kontraktor,
    })


@bp_pengukuran.route("/<int:id_rec>", methods=["DELETE"])
@jwt_required()
@role_required("operator")
def delete_one(id_rec):
    old = query("SELECT * FROM t_lhc_pengukuran WHERE id=%s",(id_rec,),one=True)
    if not old:
        return jsonify({"error":"Data tidak ditemukan"}),404
    execute("DELETE FROM t_lhc_pengukuran WHERE id=%s",(id_rec,))
    audit_log("t_lhc_pengukuran", id_rec, "DELETE", dict(old), None, _uid())
    return jsonify({"ok":True})

@bp_pengukuran.route("/set-tpn", methods=["PUT"])
@jwt_required()
@role_required("operator")
def set_tpn():
    """Setel TPn untuk beberapa baris pengukuran sekaligus.

    `kode_tpn` kosong berarti menghapus TPn. Kode yang diisi harus ada di master
    `m_tpn` supaya penulisannya seragam dengan laporan lain.
    """
    d = request.get_json() or {}
    ids = [int(x) for x in (d.get("ids") or []) if str(x).strip().isdigit()]
    kode = (d.get("kode_tpn") or "").strip() or None
    if not ids:
        return jsonify({"error": "Tidak ada baris yang dipilih"}), 400
    if kode:
        m = query("SELECT kode_tpn FROM m_tpn WHERE kode_tpn=%s", (kode,), one=True)
        if not m:
            return jsonify({"error": f"TPn '{kode}' tidak ada di master"}), 400
    ph = ",".join(["%s"] * len(ids))
    n = execute(f"UPDATE t_lhc_pengukuran SET kode_tpn=%s WHERE id IN ({ph})",
                [kode] + ids)
    return jsonify({"ok": True, "diubah": n, "kode_tpn": kode})


@bp_pengukuran.route("/cari-bulk", methods=["POST"])
@jwt_required()
def cari_bulk():
    id_list = (request.get_json() or {}).get("id_list", [])
    id_list = [str(x).strip() for x in id_list if str(x).strip()]
    if not id_list:
        return jsonify({"error": "id_list wajib diisi"}), 400
    if len(id_list) > 500:
        return jsonify({"error": "Maksimal 500 ID per request"}), 400
    id_lower = [x.lower() for x in id_list]
    ph = ",".join(["%s"] * len(id_lower))
    rows = query(
        f"""SELECT id_kayu, tanggal_pengukuran, kode_blok, petak,
                   jenis, kelompok_jenis, volume_m3, kelompok_diameter, status_lhp
            FROM t_lhc_pengukuran
            WHERE LOWER(TRIM(id_kayu)) IN ({ph})""",
        tuple(id_lower)
    )
    found_lower = {r["id_kayu"].lower() for r in rows}
    not_found   = [x for x in id_list if x.lower() not in found_lower]
    return jsonify({"found": rows, "not_found": not_found})


@bp_pengukuran.route("/hapus-bulk", methods=["DELETE"])
@jwt_required()
@role_required("operator")
def hapus_bulk():
    id_list = (request.get_json() or {}).get("id_list", [])
    id_list = [str(x).strip() for x in id_list if str(x).strip()]
    if not id_list:
        return jsonify({"error": "id_list wajib diisi"}), 400
    if len(id_list) > 500:
        return jsonify({"error": "Maksimal 500 ID per request"}), 400
    id_lower = [x.lower() for x in id_list]
    ph = ",".join(["%s"] * len(id_lower))
    execute(
        f"DELETE FROM t_lhc_pengukuran WHERE LOWER(TRIM(id_kayu)) IN ({ph})",
        tuple(id_lower)
    )
    return jsonify({"ok": True, "terhapus": len(id_list)})


@bp_pengukuran.route("/hapus-blok", methods=["DELETE"])
@jwt_required()
@role_required("admin")
def delete_by_blok():
    blok = (request.get_json() or {}).get("kode_blok","")
    if not blok: return jsonify({"error":"kode_blok wajib"}),400
    n = query("SELECT COUNT(*) AS n FROM t_lhc_pengukuran WHERE kode_blok=%s",(blok,),one=True)["n"]
    execute("DELETE FROM t_lhc_pengukuran WHERE kode_blok=%s",(blok,))
    return jsonify({"ok":True,"pesan":f"{n} data dihapus"})


# ─────────────────────────────────────────────────────────
# EXPORT EXCEL - Daftar Kayu Bulat Pengukuran
# ─────────────────────────────────────────────────────────
@bp_pengukuran.route("/export", methods=["GET"])
@jwt_required()
def export_pengukuran():
    import openpyxl
    from openpyxl.styles import Font, PatternFill, Alignment, Border, Side

    blok       = request.args.get("blok","")
    kelompok   = request.args.get("kelompok","")
    kel_d      = request.args.get("kel_diam","")
    kontraktor = request.args.get("kontraktor","")
    tgl_dari   = request.args.get("tgl_dari","").strip()
    tgl_sampai = request.args.get("tgl_sampai","").strip()
    search     = request.args.get("q","").strip()

    wheres, params = [], []
    if blok:       wheres.append("kode_blok=%s");                         params.append(blok)
    if kelompok:   wheres.append("kelompok_jenis=%s");                    params.append(kelompok)
    if kel_d:      wheres.append("kelompok_diameter=%s");                 params.append(kel_d)
    if kontraktor: wheres.append("COALESCE(TRIM(kontraktor),'')=%s");     params.append(kontraktor)
    tpn = request.args.get("tpn", "")
    if tpn == "-":                                   # "-" = belum ada TPn
        wheres.append("COALESCE(TRIM(kode_tpn),'')=''")
    elif tpn:
        wheres.append("kode_tpn=%s");                                     params.append(tpn)
    if tgl_dari:   wheres.append("tanggal_pengukuran>=%s");               params.append(tgl_dari)
    if tgl_sampai: wheres.append("tanggal_pengukuran<=%s");               params.append(tgl_sampai)
    if search:
        wheres.append("(jenis ILIKE %s OR petak ILIKE %s OR id_kayu ILIKE %s OR kode_blok ILIKE %s)")
        params += [f"%{search}%"] * 4

    w = ("WHERE " + " AND ".join(wheres)) if wheres else ""
    rows = query(f"""
        SELECT id_kayu, id_barcode, tanggal_pengukuran, kode_blok, petak,
               no_pohon, jenis, kelompok_jenis,
               panjang_m, diameter_pangkal_cm, diameter_ujung_cm, diameter_rata_cm,
               volume_m3, kelompok_diameter, gr, pct_gr, vol_gr,
               kontraktor, kode_tpn, keterangan
        FROM t_lhc_pengukuran {w}
        ORDER BY kode_blok, petak, tanggal_pengukuran, id_kayu
    """, params) or []

    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "Pengukuran"

    H_FILL = PatternFill("solid", fgColor="1E3A5F")
    H_FONT = Font(name="DIN Light", color="FFFFFF", bold=True, size=9)
    CTR    = Alignment(horizontal="center", vertical="center", wrap_text=True)
    RGT    = Alignment(horizontal="right",  vertical="center")
    thin   = Border(
        left=Side(style="thin"), right=Side(style="thin"),
        top=Side(style="thin"),  bottom=Side(style="thin"),
    )

    filter_parts = []
    if tgl_dari:   filter_parts.append(f"Dari: {tgl_dari}")
    if tgl_sampai: filter_parts.append(f"Sampai: {tgl_sampai}")
    if blok:       filter_parts.append(f"Blok: {blok}")
    if kelompok:   filter_parts.append(f"Kelompok: {kelompok}")
    if kontraktor: filter_parts.append(f"Kontraktor: {kontraktor}")
    if tpn:        filter_parts.append("TPn: " + ("belum diisi" if tpn == "-" else tpn))
    info_str = "  |  ".join(filter_parts) if filter_parts else "Semua data"

    ws.cell(row=1, column=1, value="DAFTAR KAYU BULAT PENGUKURAN").font = Font(name="DIN Light", bold=True, size=12, color="1E3A5F")
    ws.cell(row=2, column=1, value="PT. ITCI KARTIKA UTAMA").font = Font(name="DIN Light", bold=True, size=10, color="1E3A5F")
    ws.cell(row=3, column=1, value=f"Dicetak: {datetime.date.today().strftime('%d-%m-%Y')}  |  Filter: {info_str}").font = Font(name="DIN Light", size=9, italic=True, color="666666")
    ws.cell(row=4, column=1, value=f"Total: {len(rows)} batang").font = Font(name="DIN Light", size=9, color="444444")
    NCOL = 20
    for r in range(1, 5):
        ws.merge_cells(start_row=r, start_column=1, end_row=r, end_column=NCOL)
    ws.row_dimensions[1].height = 20

    headers = [
        ("No",            4),
        ("ID Batang",    16),
        ("Tgl Ukur",     12),
        ("Blok RKT",     26),
        ("Petak",         7),
        ("TPn",          12),
        ("No Pohon",      8),
        ("Jenis",        18),
        ("Kelompok",     10),
        ("ID Barcode",   18),
        ("Panjang (m)",  10),
        ("D.Pangkal\n(cm)", 11),
        ("D.Ujung\n(cm)",   11),
        ("D.Rata\n(cm)",    11),
        ("Volume\n(m³)",    11),
        ("Kel. Diameter",   13),
        ("GR (m³)",          9),
        ("% GR",             7),
        ("Vol GR\n(m³)",    10),
        ("Keterangan",      20),
    ]
    for ci, (h, w_col) in enumerate(headers, 1):
        c = ws.cell(row=5, column=ci, value=h)
        c.fill = H_FILL; c.font = H_FONT
        c.alignment = CTR; c.border = thin
        ws.column_dimensions[c.column_letter].width = w_col
    ws.row_dimensions[5].height = 32

    for i, r in enumerate(rows, 1):
        # Blok RKT ditulis utuh, sama dengan tabel Rekapitulasi Per Blok RKT
        # di layar (mis. "THPB-KUKAR-RKT 2026"), tidak dipangkas awalannya.
        blok_val = r.get("kode_blok") or ""
        tgl = str(r.get("tanggal_pengukuran") or "")
        # volume kayu bulat: 2 angka di belakang koma, termasuk data lama
        def _v2(x):
            return round(float(x), 2) if x is not None else None
        vals = [
            i,
            r.get("id_kayu") or "",
            tgl,
            blok_val,
            r.get("petak") or "",
            r.get("kode_tpn") or "",
            r.get("no_pohon") or "",
            r.get("jenis") or "",
            r.get("kelompok_jenis") or "",
            r.get("id_barcode") or "",
            r.get("panjang_m"),
            r.get("diameter_pangkal_cm"),
            r.get("diameter_ujung_cm"),
            r.get("diameter_rata_cm"),
            _v2(r.get("volume_m3")),
            r.get("kelompok_diameter") or "",
            r.get("gr"),
            r.get("pct_gr"),
            _v2(r.get("vol_gr")),
            r.get("keterangan") or "",
        ]
        rn = i + 5
        for ci, v in enumerate(vals, 1):
            cell = ws.cell(row=rn, column=ci, value=v)
            cell.border = thin
            cell.font   = Font(name="DIN Light", size=9)
            # TPn disisipkan sesudah Petak, jadi kolom angka mulai dari 11
            if ci in (11, 12, 13, 14, 15, 17, 18, 19):
                cell.alignment = RGT
                cell.number_format = '#,##0.00;-#,##0.00;"-"'
            elif ci in (1, 7):
                cell.alignment = CTR
            if ci == 2:
                cell.font = Font(name="DIN Light", bold=True, color="0A7566", size=9)
            if ci == 15:
                cell.font = Font(name="DIN Light", bold=True, size=9)

    # Grand total: rumus SUM kolom Volume supaya ikut berubah bila angkanya disunting
    tr = len(rows) + 6
    tc = ws.cell(row=tr, column=1, value="TOTAL")
    tc.font = Font(name="DIN Light", bold=True, size=9)
    tv = ws.cell(row=tr, column=15, value=(f"=SUM(O6:O{tr - 1})" if rows else 0))
    tv.font = Font(name="DIN Light", bold=True, size=9)
    tv.number_format = '#,##0.00;-#,##0.00;"-"'
    tv.alignment = RGT
    for c in range(1, NCOL + 1):
        ws.cell(row=tr, column=c).fill   = PatternFill("solid", fgColor="E0F2F1")
        ws.cell(row=tr, column=c).border = thin

    ws.freeze_panes = "A6"
    ws.page_setup.orientation = "landscape"
    ws.page_setup.paperSize   = 9
    ws.page_setup.fitToPage   = True
    ws.page_setup.fitToWidth  = 1
    ws.page_setup.fitToHeight = 0
    ws.print_title_rows       = "1:5"

    buf = io.BytesIO()
    wb.save(buf); buf.seek(0)
    fname = f"PUHH_Daftar_Kayu_Pengukuran_{datetime.date.today().strftime('%Y%m%d')}.xlsx"
    return send_file(buf,
                     mimetype="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                     as_attachment=True, download_name=fname)


# ─────────────────────────────────────────────────────────
# BUKU UKUR
# ─────────────────────────────────────────────────────────
@bp_pengukuran.route("/buku-ukur", methods=["GET"])
@jwt_required()
def list_buku_ukur():
    page       = max(1, int(request.args.get("page", 1)))
    per_page   = min(2000, max(10, int(request.args.get("per_page", 50))))
    q          = request.args.get("q", "").strip()
    status     = request.args.get("status", "")
    tgl_dari   = request.args.get("tgl_dari", "").strip()
    tgl_sampai = request.args.get("tgl_sampai", "").strip()

    wheres, params = [], []
    if q:
        wheres.append("(b.id_batang ILIKE %s OR b.no_buku_ukur ILIKE %s)")
        params += [f"%{q}%", f"%{q}%"]
    if status:
        if status == "sudah_lhp":
            wheres.append("COALESCE(p.status_lhp, 'BELUM_LHP') = 'SUDAH_LHP'")
        else:
            wheres.append("COALESCE(p.status_lhp, 'BELUM_LHP') != 'SUDAH_LHP'")
    if tgl_dari:   wheres.append("b.tanggal>=%s");  params.append(tgl_dari)
    if tgl_sampai: wheres.append("b.tanggal<=%s");  params.append(tgl_sampai)

    w      = ("WHERE " + " AND ".join(wheres)) if wheres else ""
    # DISTINCT ON: satu baris per ID batang (entri terbaru) — abaikan duplikat input.
    base   = f"""FROM t_buku_ukur b
                 LEFT JOIN t_lhc_pengukuran p ON LOWER(p.id_kayu) = LOWER(b.id_batang)"""
    total  = query(f"SELECT COUNT(DISTINCT LOWER(b.id_batang)) AS n {base} {w}",
                   params, one=True)["n"]
    offset = (page - 1) * per_page
    rows   = query(f"""
        SELECT * FROM (
            SELECT DISTINCT ON (LOWER(b.id_batang))
                   b.id, b.id_batang, b.no_buku_ukur, b.tanggal, b.keterangan, b.created_at,
                   CASE WHEN COALESCE(p.status_lhp, 'BELUM_LHP') = 'SUDAH_LHP'
                        THEN 'sudah_lhp' ELSE 'belum_lhp' END AS status
            {base} {w}
            ORDER BY LOWER(b.id_batang), b.id DESC
        ) x
        ORDER BY x.created_at DESC LIMIT %s OFFSET %s
    """, params + [per_page, offset])
    return jsonify({"data": rows, "total": total, "page": page, "per_page": per_page,
                    "total_pages": math.ceil(total / per_page) if total else 1})


@bp_pengukuran.route("/buku-ukur", methods=["POST"])
@jwt_required()
@role_required("operator")
def create_buku_ukur():
    d = request.get_json() or {}
    id_batang    = (d.get("id_batang") or "").strip()
    no_buku_ukur = (d.get("no_buku_ukur") or "").strip()
    tanggal      = d.get("tanggal") or None
    keterangan   = (d.get("keterangan") or "").strip() or None

    if not id_batang or not no_buku_ukur:
        return jsonify({"error": "ID Batang dan No Buku Ukur wajib diisi"}), 400
    if query("SELECT 1 FROM t_buku_ukur WHERE LOWER(id_batang)=LOWER(%s)",
             (id_batang,), one=True):
        return jsonify({"error": f"ID Batang {id_batang} sudah ada di Buku Ukur"}), 409

    if tanggal:
        tanggal = parse_tgl(tanggal)
        if not tanggal:
            return jsonify({"error": "Format tanggal salah, gunakan YYYY-MM-DD"}), 400

    # Status otomatis dari data LHP pengukuran
    peng   = query("SELECT status_lhp FROM t_lhc_pengukuran WHERE id_kayu=%s", (id_batang,), one=True)
    status = "sudah_lhp" if peng and peng.get("status_lhp") == "SUDAH_LHP" else "belum_lhp"

    try:
        row = query("""
            INSERT INTO t_buku_ukur (id_batang, no_buku_ukur, tanggal, status, keterangan)
            VALUES (%s, %s, %s, %s, %s)
            RETURNING *
        """, (id_batang, no_buku_ukur, tanggal, status, keterangan), one=True)
        return jsonify({"ok": True, "data": row}), 201
    except Exception as e:
        return jsonify({"error": ramah(e)}), 400


@bp_pengukuran.route("/buku-ukur/batch", methods=["POST"])
@jwt_required()
@role_required("operator")
def batch_buku_ukur():
    """Tambah banyak ID Batang sekaligus ke Buku Ukur dengan No. BU & Tanggal yang sama."""
    d = request.get_json() or {}
    id_list      = [str(x).strip() for x in (d.get("ids") or []) if str(x).strip()]
    no_buku_ukur = (d.get("no_buku_ukur") or "").strip()
    tanggal      = d.get("tanggal") or None
    keterangan   = (d.get("keterangan") or "").strip() or None

    if not id_list:
        return jsonify({"error": "Minimal 1 ID Batang diperlukan"}), 400
    if not no_buku_ukur:
        return jsonify({"error": "No. Buku Ukur wajib diisi"}), 400
    if len(id_list) > 2000:
        return jsonify({"error": "Maksimal 2000 ID per batch"}), 400

    if tanggal:
        tanggal = parse_tgl(tanggal)
        if not tanggal:
            return jsonify({"error": "Format tanggal salah, gunakan YYYY-MM-DD"}), 400

    inserted, skipped, errors = [], [], []
    for id_batang in id_list:
        # Cegah duplikat: 1 batang cukup 1 entri buku ukur (batch ter-klik ulang
        # dulu menghasilkan ribuan baris kembar karena tak ada unique constraint).
        if query("SELECT 1 FROM t_buku_ukur WHERE LOWER(id_batang)=LOWER(%s)",
                 (id_batang,), one=True):
            skipped.append(id_batang)
            continue
        peng   = query("SELECT status_lhp FROM t_lhc_pengukuran WHERE id_kayu=%s", (id_batang,), one=True)
        status = "sudah_lhp" if peng and peng.get("status_lhp") == "SUDAH_LHP" else "belum_lhp"
        try:
            query("""
                INSERT INTO t_buku_ukur (id_batang, no_buku_ukur, tanggal, status, keterangan)
                VALUES (%s, %s, %s, %s, %s) RETURNING id
            """, (id_batang, no_buku_ukur, tanggal, status, keterangan), one=True)
            inserted.append(id_batang)
        except Exception as e:
            msg = str(e).lower()
            if "unique" in msg or "duplicate" in msg:
                skipped.append(id_batang)
            else:
                errors.append({"id_batang": id_batang, "error": ramah(e)})

    return jsonify({
        "ok": len(errors) == 0,
        "inserted": len(inserted), "skipped": len(skipped), "errors": len(errors),
        "error_detail": errors[:10],
    }), 201 if inserted else 200


@bp_pengukuran.route("/buku-ukur/<int:id_rec>", methods=["PUT"])
@jwt_required()
@role_required("operator")
def update_buku_ukur(id_rec):
    if not query("SELECT id FROM t_buku_ukur WHERE id=%s", (id_rec,), one=True):
        return jsonify({"error": "Data tidak ditemukan"}), 404
    d = request.get_json() or {}
    id_batang    = (d.get("id_batang") or "").strip()
    no_buku_ukur = (d.get("no_buku_ukur") or "").strip()
    tanggal      = d.get("tanggal") or None
    keterangan   = (d.get("keterangan") or "").strip() or None

    if not id_batang or not no_buku_ukur:
        return jsonify({"error": "ID Batang dan No Buku Ukur wajib diisi"}), 400
    if tanggal:
        tanggal = parse_tgl(tanggal)

    # Status selalu diperbarui dari data LHP terbaru
    peng   = query("SELECT status_lhp FROM t_lhc_pengukuran WHERE id_kayu=%s", (id_batang,), one=True)
    status = "sudah_lhp" if peng and peng.get("status_lhp") == "SUDAH_LHP" else "belum_lhp"

    execute("""
        UPDATE t_buku_ukur
        SET id_batang=%s, no_buku_ukur=%s, tanggal=%s, status=%s, keterangan=%s
        WHERE id=%s
    """, (id_batang, no_buku_ukur, tanggal, status, keterangan, id_rec))
    return jsonify({"ok": True})


@bp_pengukuran.route("/buku-ukur/<int:id_rec>", methods=["DELETE"])
@jwt_required()
@role_required("operator")
def delete_buku_ukur(id_rec):
    if not query("SELECT id FROM t_buku_ukur WHERE id=%s", (id_rec,), one=True):
        return jsonify({"error": "Data tidak ditemukan"}), 404
    execute("DELETE FROM t_buku_ukur WHERE id=%s", (id_rec,))
    return jsonify({"ok": True})


@bp_pengukuran.route("/buku-ukur/rekap", methods=["GET"])
@jwt_required()
def rekap_buku_ukur():
    # Hitung per BATANG UNIK — baris duplikat (input batch terulang) tidak digandakan.
    r = query("""
        WITH bu AS (
            SELECT DISTINCT LOWER(id_batang) AS idb FROM t_buku_ukur
        )
        SELECT
            COUNT(*) AS total,
            COUNT(*) FILTER (
                WHERE COALESCE(p.status_lhp, 'BELUM_LHP') = 'SUDAH_LHP'
            ) AS sudah_lhp,
            COUNT(*) FILTER (
                WHERE COALESCE(p.status_lhp, 'BELUM_LHP') != 'SUDAH_LHP'
            ) AS belum_lhp
        FROM bu
        LEFT JOIN t_lhc_pengukuran p ON LOWER(p.id_kayu) = bu.idb
    """, one=True)
    # Info kualitas data: jumlah baris mentah vs unik (selisih = duplikat).
    d = query("""
        SELECT COUNT(*) AS baris, COUNT(DISTINCT LOWER(id_batang)) AS unik
        FROM t_buku_ukur
    """, one=True)
    lhp = query("SELECT COUNT(*) AS n FROM t_lhp_batang WHERE status_baris <> 'VOID'",
                one=True)["n"]
    return jsonify({"total": r["total"], "sudah_lhp": r["sudah_lhp"],
                    "belum_lhp": r["belum_lhp"],
                    "baris_tersimpan": d["baris"], "batang_unik": d["unik"],
                    "duplikat": (d["baris"] or 0) - (d["unik"] or 0),
                    "total_lhp": lhp})


@bp_pengukuran.route("/buku-ukur/lookup", methods=["POST"])
@jwt_required()
def lookup_buku_ukur():
    """Cari banyak ID Batang sekaligus di data pengukuran (t_lhc_pengukuran)."""
    ids = (request.get_json() or {}).get("ids", [])
    if not ids:
        return jsonify([])
    ids = [str(x).strip() for x in ids if str(x).strip()]

    results = []
    for raw_id in ids:
        # Strip suffix .01/.02/dst → base ID
        base_id = re.sub(r'\.\d+$', '', raw_id)
        row = query("""
            SELECT id_kayu, id_barcode, jenis, kelompok_jenis, kode_blok, petak,
                   ROUND(volume_m3::numeric, 2) AS volume_m3,
                   ROUND(diameter_rata_cm::numeric,2) AS diameter_rata_cm,
                   panjang_m, status_lhp, tanggal_pengukuran, kontraktor
            FROM t_lhc_pengukuran
            WHERE id_kayu = %s OR id_kayu = %s
               OR id_barcode = %s OR id_barcode = %s
            LIMIT 1
        """, (raw_id, base_id, raw_id, base_id), one=True)
        results.append({
            "id_cari":    raw_id,
            "ditemukan":  row is not None,
            "data":       row,
        })
    return jsonify(results)
