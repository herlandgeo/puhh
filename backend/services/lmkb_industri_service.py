"""
services/lmkb_industri_service.py - Laporan mutasi Portal Industri.

Tiga dokumen Excel (template di backend/templates/lmkb_industri/):
  · LMKB TPK Industri   - mutasi KAYU BULAT per kelompok jenis × kelas diameter
  · LMHHOK TPK Industri - mutasi HASIL OLAHAN (pcs / m³ / ton)
  · LMHHOK TP-KO        - mutasi hasil olahan di TP-KO

Pola sama dengan services/lmkb_excel_service.py: load template → hapus sheet
lain → timpa sel data lewat peta ROW/COL → return bytes.

Sumber data (semua di-scope industri):
  Penerimaan KB  = t_penjualan (pembeli industri) pada bulan berjalan
  Diproduksi KB  = t_produksi_bahan JOIN t_produksi (tanggal bulan berjalan)
  Hasil olahan   = t_produksi_hasil JOIN t_produksi
  Penjualan olahan = t_penjualan_olahan
Persediaan Awal = kumulatif s/d akhir bulan sebelumnya; Akhir = Awal + masuk − keluar.

Kelas diameter WAJIB diturunkan dari diameter_rata_cm (utils/diameter.py),
bukan kolom tersimpan yang bisa stale.
"""
import logging
import calendar
import datetime
import io
from pathlib import Path

import copy

import openpyxl
from openpyxl.styles import Alignment, Font

from database import query
from utils.diameter import sql_kelas_expr
from utils.industri import industri_where, INDUSTRI_NAMA

TEMPLATE_DIR = Path(__file__).resolve().parent.parent / "templates" / "lmkb_industri"

BULAN_ID = ["", "Januari", "Februari", "Maret", "April", "Mei", "Juni",
            "Juli", "Agustus", "September", "Oktober", "November", "Desember"]

# ── LMKB Kayu Bulat ─────────────────────────────────────────────────────────
# Baris awal tiap kelompok + baris Total; Grand Total di 38.
KB_ROW_GROUP = {"Meranti": 14, "RC": 22, "KI": 30}
KB_ROW_TOTAL = {"Meranti": 21, "RC": 29, "KI": 37}
KB_ROW_GRAND = 38
# offset baris 0..6 dalam satu kelompok (0 = "Non Btg perbtg", selalu 0)
KB_KELAS_OFFSET = {
    "10-19 cm": 1, "20-29 cm": 2, "30-39 cm": 3,
    "40-49 cm": 4, "50-59 cm": 5, "60 cm Up": 6,
}
# (kolom Btg, kolom Volume)
KB_KET_COL = 20          # kolom T = Keterangan
KB_KET_RUMUS = "Akhir = (Awal + Penerimaan) − (Diproduksi + Penjualan + Lain + WO)"
HHOK_KET_RUMUS = "Akhir = (Awal + Perolehan) − Pengurangan"
KB_COL = {
    "awal": (6, 7), "terima": (8, 9), "produksi": (10, 11), "jual": (12, 13),
    "lain": (14, 15), "wo": (16, 17), "akhir": (18, 19),
}

# ── LMHHOK ──────────────────────────────────────────────────────────────────
# key baris = (jenis_olahan, sub) → nomor baris pada tiap template
HHOK_ROW_IND = {
    ("gergajian", "Meranti"): 16, ("gergajian", "RC"): 17, ("gergajian", "KI"): 18,
    ("gergajian", "_jumlah"): 19,
    ("serpih", "Kayu Bulat"): 21, ("serpih", "_jumlah"): 22,
    ("veneer", "Meranti"): 24, ("veneer", "RC"): 25, ("veneer", "KI"): 26,
    ("veneer", "_jumlah"): 27,
}
HHOK_ROW_TPKO = {
    ("gergajian", "Meranti"): 17, ("gergajian", "RC"): 18, ("gergajian", "KI"): 19,
    ("gergajian", "_jumlah"): 20,
    ("serpih", "Kayu Bulat"): 22, ("serpih", "_jumlah"): 23,
    ("veneer", "Meranti"): 25, ("veneer", "RC"): 26, ("veneer", "KI"): 27,
    ("veneer", "_jumlah"): 28,
}
# LMHHOK TPK Industri: triplet (pcs, m3, ton)
HHOK_KET_COL_IND = 34      # AH:AI = KET
HHOK_KET_COL_TPKO = 20     # T:U  = KET
HHOK_COL_IND = {
    "awal": (4, 5, 6), "produksi": (7, 8, 9), "beli": (10, 11, 12),
    "tpko": (13, 14, 15), "diproduksi": (16, 17, 18), "pdn": (19, 20, 21),
    "ekspor": (22, 23, 24), "lain": (25, 26, 27), "wo": (28, 29, 30),
    "akhir": (31, 32, 33),
}
# LMHHOK TP-KO: pasangan (pcs, vol)
HHOK_COL_TPKO = {
    "awal": (4, 5), "dari_industri": (6, 7), "diproduksi": (8, 9), "pdn": (10, 11),
    "ekspor": (12, 13), "lain": (14, 15), "wo": (16, 17), "akhir": (18, 19),
}

# Produk olahan bervolume kecil (per keping) - 4 angka di belakang koma
FMT_V = r'_(* #,##0.0000_);_(* (#,##0.0000);_(* "-"??_);_(@_)'
# Kayu bulat (LMKB) cukup 2 angka di belakang koma
FMT_V_KB = r'_(* #,##0.00_);_(* (#,##0.00);_(* "-"??_);_(@_)'
FMT_B = r'_ * #,##0_ ;_ * -#,##0_ ;_ * "-"??_ ;_ @_ '


def _rentang(tahun: int, bulan: int):
    """(awal_bulan, akhir_bulan) sebagai date."""
    first = datetime.date(tahun, bulan, 1)
    last = datetime.date(tahun, bulan, calendar.monthrange(tahun, bulan)[1])
    return first, last


def _nomor(jenis: str, bulan: int, tahun: int) -> str:
    """Pola nomor mengikuti template: NN/<KODE>/DDMM/YYYY."""
    _, last = _rentang(tahun, bulan)
    ddmm = f"{last.day:02d}{bulan:02d}"
    kode = {
        "kb":   "LMKB-TPK INDUSTRI",
        "hhok": "LMHHOK-TPK INDUSTRI",
        "tpko": "LMHHOK-TPKO",
    }.get(jenis, "LMKB-TPK INDUSTRI")
    return f"{bulan:02d}/{kode}/{ddmm}/{tahun}"


def _petugas(pid):
    if not pid:
        return None
    try:
        return query("SELECT nama, jabatan, no_reg FROM m_petugas WHERE id=%s",
                     (int(pid),), one=True)
    except (TypeError, ValueError):
        return None


# ─────────────────────────────────────────────────────────────────────────────
# Query - Kayu Bulat
# ─────────────────────────────────────────────────────────────────────────────

def _agg_kb(sampai=None, first=None, last=None):
    """Penerimaan & Diproduksi per (kelompok, kelas diameter).

    Bila `sampai` diisi → akumulasi s/d tanggal itu (untuk Persediaan Awal).
    Bila first/last diisi → hanya dalam rentang bulan tsb.
    Return (terima, produksi) - dict {(kelompok, kelas): {"b": n, "v": vol}}.
    """
    kelas = sql_kelas_expr("COALESCE(lb.diameter_rata_cm, bk.diameter_rata_cm)")
    clause, sp = industri_where("p.pembeli")

    if sampai is not None:
        wh_terima, par_terima = "p.tanggal_skshhk <= %s", [sampai]
        wh_prod, par_prod = "pr.tanggal <= %s", [sampai]
    else:
        wh_terima, par_terima = "p.tanggal_skshhk BETWEEN %s AND %s", [first, last]
        wh_prod, par_prod = "pr.tanggal BETWEEN %s AND %s", [first, last]

    terima = query(f"""
        SELECT COALESCE(lb.kelompok_jenis, lbi.kelompok_jenis) AS kelompok,
               ({kelas}) AS kelas,
               COUNT(*) AS b,
               ROUND(COALESCE(SUM(p.volume_jual),0)::numeric,4)::float AS v
        FROM t_penjualan p
        LEFT JOIN t_lhp_batang lb  ON lb.id_kayu = p.id_kayu AND p.is_bucking = FALSE
        LEFT JOIN t_bucking    bk  ON bk.id_potongan = p.id_kayu AND p.is_bucking = TRUE
        LEFT JOIN t_lhp_batang lbi ON lbi.id_kayu = bk.id_batang_induk
        WHERE {clause} AND {wh_terima} AND p.tanggal_skshhk IS NOT NULL
        GROUP BY 1, 2
    """, sp + par_terima)

    produksi = query(f"""
        SELECT COALESCE(pb.kelompok_jenis, lb.kelompok_jenis, lbi.kelompok_jenis) AS kelompok,
               ({kelas}) AS kelas,
               COUNT(*) AS b,
               ROUND(COALESCE(SUM(pb.volume_m3),0)::numeric,4)::float AS v
        FROM t_produksi_bahan pb
        JOIN t_produksi pr ON pr.id = pb.produksi_id
        LEFT JOIN t_lhp_batang lb  ON lb.id_kayu = pb.id_kayu AND pb.is_bucking = FALSE
        LEFT JOIN t_bucking    bk  ON bk.id_potongan = pb.id_kayu AND pb.is_bucking = TRUE
        LEFT JOIN t_lhp_batang lbi ON lbi.id_kayu = bk.id_batang_induk
        WHERE pb.industri_nama = %s AND {wh_prod}
        GROUP BY 1, 2
    """, [INDUSTRI_NAMA] + par_prod)

    def _d(rows):
        out = {}
        for r in rows:
            kel = r.get("kelompok") or "RC"
            out[(kel, r.get("kelas"))] = {"b": r["b"] or 0, "v": r["v"] or 0.0}
        return out

    return _d(terima), _d(produksi)


def _query_kb(tahun: int, bulan: int):
    """Return dict {(kelompok, kelas): {awal_b, awal_v, terima_b, ...}}."""
    first, last = _rentang(tahun, bulan)
    sebelum = first - datetime.timedelta(days=1)

    t_awal, p_awal = _agg_kb(sampai=sebelum)
    t_bln, p_bln = _agg_kb(first=first, last=last)

    data = {}
    keys = set(t_awal) | set(p_awal) | set(t_bln) | set(p_bln)
    for k in keys:
        ta, pa = t_awal.get(k, {}), p_awal.get(k, {})
        tb, pb = t_bln.get(k, {}), p_bln.get(k, {})
        awal_b = (ta.get("b", 0) or 0) - (pa.get("b", 0) or 0)
        awal_v = (ta.get("v", 0) or 0) - (pa.get("v", 0) or 0)
        ter_b, ter_v = tb.get("b", 0) or 0, tb.get("v", 0) or 0
        pro_b, pro_v = pb.get("b", 0) or 0, pb.get("v", 0) or 0
        data[k] = {
            "awal_b": awal_b, "awal_v": round(awal_v, 4),
            "terima_b": ter_b, "terima_v": round(ter_v, 4),
            "produksi_b": pro_b, "produksi_v": round(pro_v, 4),
            "akhir_b": awal_b + ter_b - pro_b,
            "akhir_v": round(awal_v + ter_v - pro_v, 4),
        }
    return data


# ─────────────────────────────────────────────────────────────────────────────
# Query - Hasil olahan (LMHHOK)
# ─────────────────────────────────────────────────────────────────────────────

def _jenis_olahan(jenis_produksi: str) -> str:
    """gergajian → gergajian; chipper/serpih → serpih (baris 'Kayu Bulat')."""
    return "gergajian" if (jenis_produksi or "").lower() == "gergajian" else "serpih"


def _sub_olahan(jenis_olahan: str, kelompok: str) -> str:
    if jenis_olahan == "serpih":
        return "Kayu Bulat"
    k = (kelompok or "").strip()
    return k if k in ("Meranti", "RC", "KI") else "RC"


def _agg_hhok(sampai=None, first=None, last=None, tpk=None):
    """(produksi, jual) per (jenis_olahan, sub) → {"p": pcs, "m3": vol, "ton": ton}.

    Catatan saldo awal ikut saldo (rentang `sampai`) tetapi tidak dihitung
    sebagai produksi pada rentang bulan berjalan. Bila `tpk` diisi, hanya stok
    di TPK tersebut yang dibaca.
    """
    if sampai is not None:
        wh_p, par_p = "pr.tanggal <= %s", [sampai]
        wh_j, par_j = "tanggal <= %s", [sampai]
    else:
        wh_p, par_p = "NOT pr.saldo_awal AND pr.tanggal BETWEEN %s AND %s", [first, last]
        wh_j, par_j = "tanggal BETWEEN %s AND %s", [first, last]
    if tpk:
        wh_p += " AND pr.kode_tpk = %s"; par_p.append(tpk)
        wh_j += " AND kode_tpk = %s";    par_j.append(tpk)

    prod = query(f"""
        SELECT pr.jenis_produksi, COALESCE(h.kelompok_jenis,'RC') AS kelompok,
               COALESCE(SUM(h.jumlah_keping),0)::int AS pcs,
               ROUND(COALESCE(SUM(h.volume_olahan_m3),0)::numeric,4)::float AS m3,
               ROUND(COALESCE(SUM(h.berat_ton),0)::numeric,4)::float AS ton
        FROM t_produksi_hasil h
        JOIN t_produksi pr ON pr.id = h.produksi_id
        WHERE h.industri_nama = %s AND {wh_p}
        GROUP BY 1, 2
    """, [INDUSTRI_NAMA] + par_p)

    # Penjualan: volume dari kepala dokumen, keping dari rincian set ukuran
    # (kepala tidak menyimpan jumlah keping). Dokumen lama tanpa rincian
    # otomatis berkeping 0 - isi rinciannya bila kolom pcs harus lengkap.
    wh_jj = wh_j.replace("tanggal", "j.tanggal").replace("kode_tpk", "j.kode_tpk")
    jual = query(f"""
        SELECT jenis_produksi, kelompok, SUM(pcs)::int AS pcs,
               ROUND(SUM(m3)::numeric,4)::float AS m3,
               ROUND(SUM(ton)::numeric,4)::float AS ton
        FROM (
            -- dokumen dengan rincian set ukuran: kelompok & keping dari rincian
            SELECT j.jenis_produksi,
                   COALESCE(i.kelompok_jenis, j.kelompok_jenis, 'RC') AS kelompok,
                   COALESCE(i.jumlah_keping,0) AS pcs,
                   COALESCE(i.volume_m3,0)     AS m3,
                   COALESCE(i.berat_ton,0)     AS ton
            FROM t_penjualan_olahan j
            JOIN t_penjualan_olahan_item i ON i.penjualan_id = j.id
            WHERE j.industri_nama = %s AND {wh_jj}
            UNION ALL
            -- dokumen lama tanpa rincian: dari kepala dokumen
            SELECT j.jenis_produksi, COALESCE(j.kelompok_jenis,'RC') AS kelompok,
                   0 AS pcs, COALESCE(j.volume_m3,0), COALESCE(j.berat_ton,0)
            FROM t_penjualan_olahan j
            WHERE j.industri_nama = %s AND {wh_jj}
              AND NOT EXISTS (SELECT 1 FROM t_penjualan_olahan_item i
                              WHERE i.penjualan_id = j.id)
        ) z
        GROUP BY 1, 2
    """, [INDUSTRI_NAMA] + par_j + [INDUSTRI_NAMA] + par_j)

    # DKDS = pengeluaran hasil olahan lewat dokumen tersendiri; ikut mengurangi
    # persediaan (mis. serpih TPKO KM 1 Agustus 2026: 17 m3).
    dkds = query(f"""
        SELECT i.jenis_produksi, COALESCE(i.kelompok_jenis,'RC') AS kelompok,
               COALESCE(SUM(i.jumlah_keping),0)::int AS pcs,
               ROUND(COALESCE(SUM(i.volume_m3),0)::numeric,4)::float AS m3,
               ROUND(COALESCE(SUM(i.berat_ton),0)::numeric,4)::float AS ton
        FROM t_dkds_item i
        JOIN t_dkds d ON d.id = i.dkds_id
        WHERE d.industri_nama = %s
          AND {wh_j.replace("tanggal", "d.tanggal").replace("kode_tpk", "d.kode_tpk")}
        GROUP BY 1, 2
    """, [INDUSTRI_NAMA] + par_j)

    def _d(rows):
        out = {}
        for r in rows:
            jo = _jenis_olahan(r["jenis_produksi"])
            key = (jo, _sub_olahan(jo, r["kelompok"]))
            cur = out.setdefault(key, {"p": 0, "m3": 0.0, "ton": 0.0})
            cur["p"] += r.get("pcs") or 0
            cur["m3"] = round(cur["m3"] + (r.get("m3") or 0), 4)
            cur["ton"] = round(cur["ton"] + (r.get("ton") or 0), 4)
        return out

    return _d(prod), _d(jual), _d(dkds)


def _query_hhok(tahun: int, bulan: int, tpk=None):
    first, last = _rentang(tahun, bulan)
    sebelum = first - datetime.timedelta(days=1)
    p_awal, j_awal, d_awal = _agg_hhok(sampai=sebelum, tpk=tpk)
    p_bln, j_bln, d_bln = _agg_hhok(first=first, last=last, tpk=tpk)

    data = {}
    for k in (set(p_awal) | set(j_awal) | set(d_awal)
              | set(p_bln) | set(j_bln) | set(d_bln)):
        pa, ja, da = p_awal.get(k, {}), j_awal.get(k, {}), d_awal.get(k, {})
        pb, jb, db = p_bln.get(k, {}), j_bln.get(k, {}), d_bln.get(k, {})
        # Persediaan awal = produksi − penjualan − DKDS s/d akhir bulan lalu
        awal = {f: round((pa.get(f, 0) or 0) - (ja.get(f, 0) or 0) - (da.get(f, 0) or 0), 4)
                for f in ("p", "m3", "ton")}
        data[k] = {
            "awal": awal,
            "produksi": {f: pb.get(f, 0) or 0 for f in ("p", "m3", "ton")},
            "jual": {f: jb.get(f, 0) or 0 for f in ("p", "m3", "ton")},
            "dkds": {f: db.get(f, 0) or 0 for f in ("p", "m3", "ton")},
            "akhir": {f: round(awal[f] + (pb.get(f, 0) or 0)
                               - (jb.get(f, 0) or 0) - (db.get(f, 0) or 0), 4)
                      for f in ("p", "m3", "ton")},
        }
    return data


# ─────────────────────────────────────────────────────────────────────────────
# Generator Excel
# ─────────────────────────────────────────────────────────────────────────────

def _open_template(nama: str, bulan: int):
    path = TEMPLATE_DIR / nama
    if not path.exists():
        raise FileNotFoundError(f"Template tidak ditemukan: {path}")
    wb = openpyxl.load_workbook(str(path))
    # Template hanya punya sheet '1'..'4'. Pakai sheet bulan bila ada, else '1'.
    sheet = str(bulan) if str(bulan) in wb.sheetnames else wb.sheetnames[0]
    for sn in list(wb.sheetnames):
        if sn != sheet:
            del wb[sn]
    return wb, wb[sheet]


def _save(wb) -> bytes:
    buf = io.BytesIO()
    wb.save(buf)
    buf.seek(0)
    return buf.read()


def _set(ws, row, col, val, fmt):
    c = ws.cell(row=row, column=col)
    c.value = val
    c.number_format = fmt


def _ket(ws, row, col, teks, lebar=1):
    """Isi kolom KETERANGAN/KET: rumus dalam kata-kata, satu baris, mengecil bila sempit.

    `lebar` > 1 = jumlah kolom template yang disatukan untuk sel ini (KET di
    LMHHOK Industri selebar dua kolom).
    """
    if lebar > 1:
        try:
            ws.merge_cells(start_row=row, start_column=col, end_row=row, end_column=col + lebar - 1)
        except Exception:
            logging.getLogger(__name__).warning("Sel LMKB tidak bisa digabung", exc_info=True)
    c = ws.cell(row=row, column=col)
    c.value = teks
    f = copy.copy(c.font)
    c.font = Font(name=f.name, size=8, bold=False, italic=True, color=f.color)
    c.alignment = Alignment(horizontal="left", vertical="center", shrink_to_fit=True, indent=1)


def _sejajarkan(ws, row, kolom, row_acuan):
    """Angka baris Total/Grand Total mengikuti perataan baris data di atasnya,
    supaya sejajar di semua penampil (Excel memaksa kanan pada format akuntansi,
    penampil lain tidak)."""
    for col in kolom:
        ws.cell(row=row, column=col).alignment = copy.copy(ws.cell(row=row_acuan, column=col).alignment)


def buat_lmkb_industri_xlsx(tahun: int, bulan: int,
                            ttd_ganis_id=None, ttd_kasie_id=None) -> bytes:
    wb, ws = _open_template("LMKB_INDUSTRI.xlsx", bulan)
    data = _query_kb(tahun, bulan)

    ws["C7"] = f":  {BULAN_ID[bulan]}"
    ws["C8"] = f":  {tahun}"
    ws["E5"] = f"Nomor :{_nomor('kb', bulan, tahun)}"

    grand = {k: 0 for k in ("awal_b", "awal_v", "terima_b", "terima_v",
                            "produksi_b", "produksi_v", "akhir_b", "akhir_v")}

    for kelompok, start in KB_ROW_GROUP.items():
        tot = {k: 0 for k in grand}
        for kelas, off in KB_KELAS_OFFSET.items():
            d = data.get((kelompok, kelas), {})
            row = start + off
            vals = {k: d.get(k, 0) or 0 for k in grand}
            _set(ws, row, KB_COL["awal"][0], vals["awal_b"], FMT_B)
            _set(ws, row, KB_COL["awal"][1], vals["awal_v"], FMT_V_KB)
            _set(ws, row, KB_COL["terima"][0], vals["terima_b"], FMT_B)
            _set(ws, row, KB_COL["terima"][1], vals["terima_v"], FMT_V_KB)
            _set(ws, row, KB_COL["produksi"][0], vals["produksi_b"], FMT_B)
            _set(ws, row, KB_COL["produksi"][1], vals["produksi_v"], FMT_V_KB)
            for key in ("jual", "lain", "wo"):
                _set(ws, row, KB_COL[key][0], 0, FMT_B)
                _set(ws, row, KB_COL[key][1], 0, FMT_V_KB)
            _set(ws, row, KB_COL["akhir"][0], vals["akhir_b"], FMT_B)
            _set(ws, row, KB_COL["akhir"][1], vals["akhir_v"], FMT_V_KB)
            for k in tot:
                tot[k] += vals[k]
        # baris "Non Btg perbtg" (offset 0) selalu nol
        for key in ("awal", "terima", "produksi", "jual", "lain", "wo", "akhir"):
            _set(ws, start, KB_COL[key][0], 0, FMT_B)
            _set(ws, start, KB_COL[key][1], 0, FMT_V_KB)

        trow = KB_ROW_TOTAL[kelompok]
        _set(ws, trow, KB_COL["awal"][0], tot["awal_b"], FMT_B)
        _set(ws, trow, KB_COL["awal"][1], round(tot["awal_v"], 4), FMT_V_KB)
        _set(ws, trow, KB_COL["terima"][0], tot["terima_b"], FMT_B)
        _set(ws, trow, KB_COL["terima"][1], round(tot["terima_v"], 4), FMT_V_KB)
        _set(ws, trow, KB_COL["produksi"][0], tot["produksi_b"], FMT_B)
        _set(ws, trow, KB_COL["produksi"][1], round(tot["produksi_v"], 4), FMT_V_KB)
        for key in ("jual", "lain", "wo"):
            _set(ws, trow, KB_COL[key][0], 0, FMT_B)
            _set(ws, trow, KB_COL[key][1], 0, FMT_V_KB)
        _set(ws, trow, KB_COL["akhir"][0], tot["akhir_b"], FMT_B)
        _set(ws, trow, KB_COL["akhir"][1], round(tot["akhir_v"], 4), FMT_V_KB)
        for k in grand:
            grand[k] += tot[k]

    g = KB_ROW_GRAND
    _set(ws, g, KB_COL["awal"][0], grand["awal_b"], FMT_B)
    _set(ws, g, KB_COL["awal"][1], round(grand["awal_v"], 4), FMT_V_KB)
    _set(ws, g, KB_COL["terima"][0], grand["terima_b"], FMT_B)
    _set(ws, g, KB_COL["terima"][1], round(grand["terima_v"], 4), FMT_V_KB)
    _set(ws, g, KB_COL["produksi"][0], grand["produksi_b"], FMT_B)
    _set(ws, g, KB_COL["produksi"][1], round(grand["produksi_v"], 4), FMT_V_KB)
    for key in ("jual", "lain", "wo"):
        _set(ws, g, KB_COL[key][0], 0, FMT_B)
        _set(ws, g, KB_COL[key][1], 0, FMT_V_KB)
    _set(ws, g, KB_COL["akhir"][0], grand["akhir_b"], FMT_B)
    _set(ws, g, KB_COL["akhir"][1], round(grand["akhir_v"], 4), FMT_V_KB)

    # Keterangan: rumus persediaan akhir per baris; total & grand total diratakan
    # seperti baris data di atasnya.
    kolom_angka = range(KB_COL["awal"][0], KB_COL["akhir"][1] + 1)
    for kelompok, start in KB_ROW_GROUP.items():
        for off in range(0, 7):
            _ket(ws, start + off, KB_KET_COL, KB_KET_RUMUS)
        trow = KB_ROW_TOTAL[kelompok]
        _ket(ws, trow, KB_KET_COL, "Jumlah kelas diameter di atas")
        _sejajarkan(ws, trow, kolom_angka, trow - 1)
    _ket(ws, KB_ROW_GRAND, KB_KET_COL, "Total Meranti + RC + KI")
    _sejajarkan(ws, KB_ROW_GRAND, kolom_angka, KB_ROW_TOTAL["KI"] - 1)

    ganis, kasie = _petugas(ttd_ganis_id), _petugas(ttd_kasie_id)
    if ganis:
        ws["D44"] = (ganis["nama"] or "").upper()
        ws["D45"] = f"No. Reg {ganis.get('no_reg') or ''}".strip()
    if kasie:
        ws["Q44"] = (kasie["nama"] or "").upper()
    return _save(wb)


def _isi_hhok(ws, data, rowmap, colmap, triplet: bool, ket_col=None, ket_lebar=1):
    """Isi baris LMHHOK. triplet=True → (pcs,m3,ton); False → (pcs,vol)."""
    def put(row, key, pcs, m3, ton):
        cols = colmap[key]
        if triplet:
            _set(ws, row, cols[0], pcs, FMT_B)
            _set(ws, row, cols[1], m3, FMT_V)
            _set(ws, row, cols[2], ton, FMT_V)
        else:
            _set(ws, row, cols[0], pcs, FMT_B)
            _set(ws, row, cols[1], m3, FMT_V)

    # DKDS ditulis di kolom "lain" (pengurangan lain-lain)
    kosong = [k for k in colmap
              if k not in ("awal", "produksi", "pdn", "lain", "akhir")]
    jumlah = {}
    for (jo, sub), row in rowmap.items():
        if sub == "_jumlah":
            continue
        d = data.get((jo, sub), {})
        a = d.get("awal", {"p": 0, "m3": 0, "ton": 0})
        p = d.get("produksi", {"p": 0, "m3": 0, "ton": 0})
        j = d.get("jual", {"p": 0, "m3": 0, "ton": 0})
        k = d.get("akhir", {"p": 0, "m3": 0, "ton": 0})
        put(row, "awal", a["p"], a["m3"], a["ton"])
        if "produksi" in colmap:
            put(row, "produksi", p["p"], p["m3"], p["ton"])
        put(row, "pdn", j["p"], j["m3"], j["ton"])
        dk = d.get("dkds", {"p": 0, "m3": 0, "ton": 0})
        if "lain" in colmap:
            put(row, "lain", dk["p"], dk["m3"], dk["ton"])
        put(row, "akhir", k["p"], k["m3"], k["ton"])
        for key in kosong:
            put(row, key, 0, 0, 0)
        acc = jumlah.setdefault(jo, {x: {"p": 0, "m3": 0.0, "ton": 0.0}
                                     for x in ("awal", "produksi", "pdn", "lain", "akhir")})
        for name, src in (("awal", a), ("produksi", p), ("pdn", j), ("lain", dk), ("akhir", k)):
            for f in ("p", "m3", "ton"):
                acc[name][f] = round(acc[name][f] + (src.get(f) or 0), 4)

    for (jo, sub), row in rowmap.items():
        if sub != "_jumlah":
            continue
        acc = jumlah.get(jo, {x: {"p": 0, "m3": 0, "ton": 0}
                              for x in ("awal", "produksi", "pdn", "lain", "akhir")})
        for name in ("awal", "produksi", "pdn", "lain", "akhir"):
            if name in colmap:
                v = acc[name]
                put(row, name, v["p"], v["m3"], v["ton"])
        for key in kosong:
            put(row, key, 0, 0, 0)

    # Keterangan (KET): rumus persediaan akhir; baris Jumlah diratakan seperti
    # baris data di atasnya.
    if ket_col:
        kolom_angka = range(min(c[0] for c in colmap.values()), max(c[-1] for c in colmap.values()) + 1)
        for (jo, sub), row in rowmap.items():
            if sub == "_jumlah":
                _ket(ws, row, ket_col, "Jumlah baris di atasnya", ket_lebar)
                _sejajarkan(ws, row, kolom_angka, row - 1)
            else:
                _ket(ws, row, ket_col, HHOK_KET_RUMUS, ket_lebar)


def buat_lmhhok_industri_xlsx(tahun: int, bulan: int, ttd_pkg_id=None,
                              ttd_pchip_id=None, ttd_kasie_id=None) -> bytes:
    wb, ws = _open_template("LMHHOK_INDUSTRI.xlsx", bulan)
    data = _query_hhok(tahun, bulan, tpk="TPK-IND-KM41")   # TPK Industri KM 41

    ws["D7"] = f":   {BULAN_ID[bulan]}"
    ws["D8"] = f":   {tahun}"
    ws["E5"] = f"Nomor : {_nomor('hhok', bulan, tahun)}"

    _isi_hhok(ws, data, HHOK_ROW_IND, HHOK_COL_IND, triplet=True, ket_col=HHOK_KET_COL_IND, ket_lebar=2)
    if ws["AE33"].value == "perkiraan STOK":     # catatan lepas; isinya kini ada di kolom KET
        ws["AE33"].value = None

    pkg, pchip, kasie = _petugas(ttd_pkg_id), _petugas(ttd_pchip_id), _petugas(ttd_kasie_id)
    if pkg:
        ws["C34"] = (pkg["nama"] or "").upper()
        ws["C35"] = f"No. Reg : {pkg.get('no_reg') or ''}".strip()
    if pchip:
        ws["H34"] = (pchip["nama"] or "").upper()
        ws["H35"] = f"No. Reg : {pchip.get('no_reg') or ''}".strip()
    if kasie:
        ws["AC34"] = (kasie["nama"] or "").upper()
    return _save(wb)


def buat_lmhhok_tpko_xlsx(tahun: int, bulan: int, ttd_pkg_id=None,
                          ttd_pchip_id=None, ttd_kasie_id=None) -> bytes:
    wb, ws = _open_template("LMHHOK_TPKO.xlsx", bulan)
    data = _query_hhok(tahun, bulan, tpk="TPKO-KM1")       # TPKO KM 1

    ws["C7"] = f":   {BULAN_ID[bulan]} {tahun}"
    ws["C8"] = f":   {tahun}"
    ws["E5"] = f"Nomor :  {_nomor('tpko', bulan, tahun)}"

    # Di TP-KO tak ada kolom "Hasil Produksi"; perolehan datang dari TPK Industri.
    colmap = dict(HHOK_COL_TPKO)
    colmap["produksi"] = colmap.pop("dari_industri")
    _isi_hhok(ws, data, HHOK_ROW_TPKO, colmap, triplet=False, ket_col=HHOK_KET_COL_TPKO, ket_lebar=2)

    pkg, pchip, kasie = _petugas(ttd_pkg_id), _petugas(ttd_pchip_id), _petugas(ttd_kasie_id)
    if pkg:
        ws["C35"] = (pkg["nama"] or "").upper()
        ws["C36"] = f"No. Reg : {pkg.get('no_reg') or ''}".strip()
    if pchip:
        ws["G35"] = (pchip["nama"] or "").upper()
        ws["G36"] = f"No. Reg : {pchip.get('no_reg') or ''}".strip()
    if kasie:
        ws["Q35"] = (kasie["nama"] or "").upper()
    return _save(wb)


def buat_surat_pengantar_docx(tahun: int, bulan: int) -> bytes:
    """Surat pengantar: ganti bulan/tahun/tanggal pada teks template."""
    import re
    from docx import Document

    path = TEMPLATE_DIR / "SURAT_PENGANTAR_INDUSTRI.docx"
    if not path.exists():
        raise FileNotFoundError(f"Template tidak ditemukan: {path}")
    doc = Document(str(path))
    _, last = _rentang(tahun, bulan)
    nama_bulan = BULAN_ID[bulan]

    def ganti(teks: str) -> str:
        for bn in BULAN_ID[1:]:
            teks = re.sub(rf'\b{bn}\b', nama_bulan, teks)
        teks = re.sub(r'\b20\d{2}\b', str(tahun), teks)
        # nomor surat: NN/PH-PUHH/DDMM/YYYY
        teks = re.sub(r'\d{1,2}\s*/PH-PUHH/\s*\d{3,4}\s*/\s*20\d{2}',
                      f"{bulan:02d}/PH-PUHH/{last.day:02d}{bulan:02d}/{tahun}", teks)
        return teks

    def proses(paragraf):
        for p in paragraf:
            full = "".join(r.text for r in p.runs)
            if not full.strip():
                continue
            baru = ganti(full)
            if baru != full and p.runs:
                p.runs[0].text = baru
                for r in p.runs[1:]:
                    r.text = ""

    proses(doc.paragraphs)
    for tbl in doc.tables:
        for row in tbl.rows:
            for cell in row.cells:
                proses(cell.paragraphs)

    buf = io.BytesIO()
    doc.save(buf)
    buf.seek(0)
    return buf.read()
