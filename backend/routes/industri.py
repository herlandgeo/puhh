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
from utils.galat import ramah

from database import query, execute_returning, execute, transaction
from utils.auth_helper import industri_required, get_current_user
from utils.industri import industri_where, INDUSTRI_NAMA
from utils.cache_ringan import singgah
from utils.diameter import enrich_row

JENIS_PRODUKSI = ("gergajian", "chipper", "serpih")

bp_industri = Blueprint("industri", __name__, url_prefix="/api/industri")


@bp_industri.route("/summary", methods=["GET"])
@industri_required()
@singgah(detik=20)
def summary():
    tpk = _tpk_arg()
    clause_p, params_p = industri_where("p.pembeli")
    w_tpk = f" AND {_lokasi_bahan('p')} = %s" if tpk else ""
    p_tpk = [tpk] if tpk else []
    s = query(f"""
        SELECT COUNT(DISTINCT p.no_skshhk)      AS total_skshhk,
               COUNT(*)                          AS total_batang,
               ROUND(COALESCE(SUM(p.volume_jual),0)::numeric,4)::float AS total_volume,
               MAX(p.tanggal_skshhk)             AS tanggal_terakhir
        FROM t_penjualan p
        WHERE {clause_p}{w_tpk}
    """, params_p + p_tpk, one=True) or {}
    per_jenis = query(f"""
        SELECT COALESCE(l.kelompok_jenis,'?') AS kelompok,
               ROUND(COALESCE(SUM(p.volume_jual),0)::numeric,4)::float AS volume,
               COUNT(*) AS batang
        FROM t_penjualan p
        LEFT JOIN t_lhp_batang l ON l.id_kayu=p.id_kayu AND p.is_bucking=FALSE
        WHERE {clause_p}{w_tpk}
        GROUP BY 1 ORDER BY volume DESC
    """, params_p + p_tpk)

    # ── KPI operasional: stok, produksi, penjualan ──────────────────────────
    today = datetime.date.today()
    first = today.replace(day=1)

    wp  = " AND pr.kode_tpk = %s" if tpk else ""
    wj  = " AND kode_tpk = %s" if tpk else ""
    # Empat angka KPI diambil sekali jalan. Basis datanya jauh (tiap kueri
    # 0,5-2,5 detik), jadi menggabungkannya menghemat beberapa detik penuh
    # pada layar yang paling sering dibuka.
    kpi = query(f"""
        SELECT
          (SELECT ROUND(COALESCE(SUM(pb.volume_m3),0)::numeric,4)::float
             FROM t_produksi_bahan pb JOIN t_produksi pr ON pr.id = pb.produksi_id
            WHERE pb.industri_nama=%s{wp})                         AS dipakai,
          (SELECT ROUND(COALESCE(SUM(h.volume_olahan_m3)
                        FILTER (WHERE NOT pr.saldo_awal),0)::numeric,4)::float
             FROM t_produksi_hasil h JOIN t_produksi pr ON pr.id=h.produksi_id
            WHERE h.industri_nama=%s{wp})                          AS prod_total,
          (SELECT ROUND(COALESCE(SUM(h.volume_olahan_m3)
                        FILTER (WHERE NOT pr.saldo_awal AND pr.tanggal >= %s),0)::numeric,4)::float
             FROM t_produksi_hasil h JOIN t_produksi pr ON pr.id=h.produksi_id
            WHERE h.industri_nama=%s{wp})                          AS prod_bulan,
          (SELECT ROUND(COALESCE(SUM(h.volume_olahan_m3),0)::numeric,4)::float
             FROM t_produksi_hasil h JOIN t_produksi pr ON pr.id=h.produksi_id
            WHERE h.industri_nama=%s{wp})                          AS prod_saldo,
          (SELECT ROUND(COALESCE(SUM(volume_m3),0)::numeric,4)::float
             FROM t_penjualan_olahan WHERE industri_nama=%s{wj})   AS jual_total,
          (SELECT ROUND(COALESCE(SUM(volume_m3) FILTER (WHERE tanggal >= %s),0)::numeric,4)::float
             FROM t_penjualan_olahan WHERE industri_nama=%s{wj})   AS jual_bulan,
          (SELECT ROUND(COALESCE(SUM(nilai),0)::numeric,2)::float
             FROM t_penjualan_olahan WHERE industri_nama=%s{wj})   AS jual_nilai
    """, ([INDUSTRI_NAMA] + p_tpk + [INDUSTRI_NAMA] + p_tpk
          + [first, INDUSTRI_NAMA] + p_tpk + [INDUSTRI_NAMA] + p_tpk
          + [INDUSTRI_NAMA] + p_tpk + [first, INDUSTRI_NAMA] + p_tpk
          + [INDUSTRI_NAMA] + p_tpk), one=True) or {}

    dipakai = kpi.get("dipakai") or 0
    stok_bahan = round((s.get("total_volume") or 0) - dipakai, 4)
    # Hasil produksi tanpa saldo awal (itu bukan kegiatan produksi), sedangkan
    # stok produk memasukkan saldo awal.
    prod = {"total": kpi.get("prod_total") or 0,
            "bulan_ini": kpi.get("prod_bulan") or 0,
            "dengan_saldo": kpi.get("prod_saldo") or 0}
    jual = {"total": kpi.get("jual_total") or 0,
            "bulan_ini": kpi.get("jual_bulan") or 0,
            "nilai": kpi.get("jual_nilai") or 0}

    total_prod = prod.get("total") or 0
    total_jual = jual.get("total") or 0
    rendemen = round(total_prod / dipakai * 100, 2) if dipakai > 0 else None

    return jsonify({
        "nama": INDUSTRI_NAMA,
        "summary": s,
        "per_jenis": per_jenis,
        "bulan": today.month,
        "stok_bahan_baku": stok_bahan,
        "stok_produk": round((prod.get("dengan_saldo") or 0) - total_jual, 4),
        "tpk": tpk,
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
    clause, params = industri_where("p.pembeli")
    tpk = _tpk_arg()
    lok = _lokasi_bahan("p")
    w_tpk = f" AND {lok} = %s" if tpk else ""
    p_tpk = [tpk] if tpk else []

    total = query(f"""
        SELECT COUNT(*) AS n FROM (
            SELECT 1 FROM t_penjualan p
            WHERE {clause} AND p.no_skshhk IS NOT NULL{w_tpk}
            GROUP BY p.no_skshhk, p.no_dkb, p.tanggal_skshhk
        ) x
    """, params + p_tpk, one=True)["n"]

    # Satu SKSHHK bisa terpencar di beberapa TPK setelah sebagian batangnya
    # dipindah, jadi jumlah batang per TPK ikut dikirim. Bila disaring TPK,
    # batang & volume hanya menghitung yang sedang berada di TPK itu.
    rows = query(f"""
        WITH b AS (
            SELECT p.no_skshhk, p.no_dkb, p.tanggal_skshhk, p.volume_jual,
                   {lok} AS lokasi
            FROM t_penjualan p
            WHERE {clause} AND p.no_skshhk IS NOT NULL
        )
        SELECT b.no_skshhk, b.no_dkb, b.tanggal_skshhk,
               COUNT(*) AS batang,
               ROUND(SUM(b.volume_jual)::numeric,4)::float AS volume,
               (SELECT JSON_OBJECT_AGG(q.lokasi, q.n)
                  FROM (SELECT b2.lokasi, COUNT(*) AS n FROM b b2
                        WHERE b2.no_skshhk = b.no_skshhk GROUP BY b2.lokasi) q) AS per_tpk
        FROM b
        WHERE TRUE{" AND b.lokasi = %s" if tpk else ""}
        GROUP BY b.no_skshhk, b.no_dkb, b.tanggal_skshhk
        ORDER BY b.tanggal_skshhk DESC, b.no_skshhk DESC
        LIMIT %s OFFSET %s
    """, params + p_tpk + [per_page, (page-1)*per_page])

    return jsonify({"data": rows, "pagination": {
        "page": page, "per_page": per_page, "total": total,
        "total_pages": math.ceil(total/per_page) if total else 1}})


# ── Set ukuran hasil produksi dari berkas Excel ───────────────────────
# Kolom template per jenis produksi: (kunci, judul, contoh)
_HASIL_KOLOM = {
    "gergajian": [
        ("no_po_ko",       "No. Po.KO",      "Po-KO/001"),
        ("kelompok_jenis", "Kelompok",       "Meranti"),
        ("jenis_kayu",     "Jenis Kayu",     "Meranti Merah"),
        ("tebal_cm",       "Tebal (cm)",     3),
        ("lebar_cm",       "Lebar (cm)",     20),
        ("panjang_m",      "Panjang (m)",    4),
        ("jumlah_keping",  "Keping",         50),
        ("keterangan",     "Keterangan",     "Contoh, hapus baris ini"),
    ],
    "chipper": [
        ("no_po_ko",         "No. Po.KO",   "Po-KO/001"),
        ("volume_olahan_m3", "Volume (m3)", 12.5),
        ("berat_ton",        "Berat (ton)", 8.4),
        ("keterangan",       "Keterangan",  "Contoh, hapus baris ini"),
    ],
}
_HASIL_KOLOM["serpih"] = _HASIL_KOLOM["chipper"]


# Lokasi stok produk olahan menurut jenisnya.
TPK_INDUSTRI = "TPK-IND-KM41"   # TPK Industri KM 41 -- kayu gergajian
TPK_TPKO     = "TPKO-KM1"       # TPKO KM 1          -- serpih / chipper


TPK_PORTAL   = (TPK_INDUSTRI, TPK_TPKO)
TPK_BAHAN    = TPK_INDUSTRI     # lokasi bawaan kayu masuk yang belum pernah dipindah


def _tpk_jenis(jenis):
    """TPK bawaan untuk jenis produksi tertentu."""
    return TPK_INDUSTRI if (jenis or "").lower() == "gergajian" else TPK_TPKO


def _tpk_pilih(raw, jenis=None):
    """TPK yang dipilih pengguna; tidak dikenal -> bawaan menurut jenis."""
    t = str(raw or "").strip()
    if t in TPK_PORTAL:
        return t
    return _tpk_jenis(jenis) if jenis is not None else None


def _tpk_arg():
    """Filter ?tpk= pada permintaan; None berarti semua TPK."""
    t = (request.args.get("tpk") or "").strip()
    return t if t in TPK_PORTAL else None


def _lokasi_bahan(alias="p", sampai=None):
    """Ekspresi SQL lokasi TPK sebuah baris kayu masuk (t_penjualan).

    Lokasi = TPK tujuan pada mutasi terakhir (s.d tanggal `sampai` bila diisi),
    atau TPK Industri KM 41 bila belum pernah dipindah. `sampai` hanya diisi
    objek tanggal dari server, bukan teks dari pengguna.
    """
    batas = f" AND m.tanggal <= DATE '{sampai.isoformat()}'" if sampai else ""
    return (f"COALESCE((SELECT m.ke_tpk FROM t_mutasi_bahan_tpk m"
            f" WHERE m.id_kayu = {alias}.id_kayu AND m.is_bucking = {alias}.is_bucking"
            f"{batas} ORDER BY m.tanggal DESC, m.id DESC LIMIT 1), '{TPK_BAHAN}')")


def _kelompok(raw):
    """Seragamkan penulisan kelompok jenis.

    Lapangan menulis "Rimba Campuran" maupun "RC" untuk hal yang sama; bila
    dibiarkan, stok produk terbelah menjadi dua kelompok semu.
    """
    t = str(raw or "").strip()
    if not t:
        return None
    baku = {"rc": "RC", "rimba campuran": "RC", "rimba-campuran": "RC",
            "meranti": "Meranti",
            "ki": "KI", "kayu indah": "KI"}
    return baku.get(t.lower(), t)


def _jenis_hasil(raw):
    j = str(raw or "gergajian").strip().lower()
    return j if j in _HASIL_KOLOM else "gergajian"


@bp_industri.route("/produksi/template-hasil", methods=["GET"])
@industri_required()
def template_hasil():
    """Template Excel untuk mengisi set ukuran hasil produksi."""
    from openpyxl import Workbook
    from openpyxl.styles import PatternFill, Font, Alignment, Border, Side
    from openpyxl.utils import get_column_letter

    jenis = _jenis_hasil(request.args.get("jenis"))
    kolom = _HASIL_KOLOM[jenis]

    wb = Workbook()
    ws = wb.active
    ws.title = "Set Ukuran"

    f_hdr  = PatternFill("solid", fgColor="0D7A6E")
    f_isi  = PatternFill("solid", fgColor="E8F8F6")
    font_h = Font(name="DIN Light", bold=True, color="FFFFFF", size=11)
    font_c = Font(name="DIN Light", color="6B7280", size=10, italic=True)
    ctr    = Alignment(horizontal="center", vertical="center", wrap_text=True)
    thin   = Side(style="thin", color="CBD5E1")
    brd    = Border(left=thin, right=thin, top=thin, bottom=thin)

    for i, (_, judul, contoh) in enumerate(kolom, 1):
        c = ws.cell(row=1, column=i, value=judul)
        c.fill, c.font, c.alignment, c.border = f_hdr, font_h, ctr, brd
        e = ws.cell(row=2, column=i, value=contoh)
        e.fill, e.font, e.border = f_isi, font_c, brd
        ws.column_dimensions[get_column_letter(i)].width = max(14, len(judul) + 6)
    ws.row_dimensions[1].height = 28
    ws.freeze_panes = "A2"

    ws2 = wb.create_sheet("Petunjuk")
    ws2.column_dimensions["A"].width = 24
    ws2.column_dimensions["B"].width = 82
    if jenis == "gergajian":
        petunjuk = [
            ("PETUNJUK PENGISIAN", ""),
            ("", ""),
            ("Baris contoh", "Baris ke-2 hanya contoh. Hapus atau timpa sebelum diunggah."),
            ("Satu baris", "Satu set ukuran. Boleh berapa pun banyaknya."),
            ("No. Po.KO", "Nomor Po kayu olahan, diisi per set ukuran karena satu kali"),
            ("", "produksi bisa memenuhi lebih dari satu PO. Boleh dikosongkan."),
            ("Kelompok", "Meranti, RC (Rimba Campuran), atau KI (Kayu Indah)."),
            ("Volume", "Tidak perlu diisi; dihitung otomatis dari tebal x lebar x panjang x keping."),
            ("Angka", "Pakai titik atau koma sebagai desimal, keduanya diterima."),
            ("Setelah diunggah", "Isinya masuk ke daftar set ukuran di layar untuk diperiksa dulu,"),
            ("", "baru disimpan lewat tombol Simpan Produksi."),
        ]
    else:
        petunjuk = [
            ("PETUNJUK PENGISIAN", ""),
            ("", ""),
            ("Baris contoh", "Baris ke-2 hanya contoh. Hapus atau timpa sebelum diunggah."),
            ("Satu baris", "Satu set hasil. Volume wajib diisi, berat boleh dikosongkan."),
            ("Angka", "Pakai titik atau koma sebagai desimal, keduanya diterima."),
            ("Setelah diunggah", "Isinya masuk ke daftar di layar untuk diperiksa dulu,"),
            ("", "baru disimpan lewat tombol Simpan Produksi."),
        ]
    for i, (a, b) in enumerate(petunjuk, 1):
        ca = ws2.cell(row=i, column=1, value=a)
        ca.font = Font(name="DIN Light", bold=True, size=11 if i == 1 else 10)
        ws2.cell(row=i, column=2, value=b).font = Font(name="DIN Light", size=10)

    buf = io.BytesIO(); wb.save(buf); buf.seek(0)
    return send_file(buf, as_attachment=True,
                     download_name=f"PUHH_Template_Set_Ukuran_{jenis}.xlsx",
                     mimetype="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")


@bp_industri.route("/produksi/baca-hasil", methods=["POST"])
@industri_required()
def baca_hasil():
    """Baca set ukuran dari Excel dan kembalikan ke layar.

    Tidak menulis apa pun ke basis data: hasil bacaan ditampilkan lebih dulu
    supaya bisa diperiksa dan disunting sebelum produksi disimpan.
    """
    import openpyxl

    jenis = _jenis_hasil(request.args.get("jenis") or request.form.get("jenis"))
    kolom = _HASIL_KOLOM[jenis]

    f = request.files.get("file")
    if not f:
        return jsonify({"error": "File belum dipilih"}), 400
    try:
        wb = openpyxl.load_workbook(f, data_only=True)
    except Exception:
        return jsonify({"error": "File tidak bisa dibaca. Pastikan berformat .xlsx"}), 400
    ws = wb["Set Ukuran"] if "Set Ukuran" in wb.sheetnames else wb.active

    # Judul dicocokkan longgar: boleh judul template, boleh nama kuncinya.
    judul = {}
    for i, sel in enumerate(ws[1], 1):
        teks = str(sel.value or "").strip().lower()
        for kunci, label, _ in kolom:
            if teks in (label.lower(), kunci):
                judul[kunci] = i
    if not judul:
        return jsonify({"error": "Judul kolom tidak dikenali. Pakai template yang disediakan."}), 400

    def _ambil(row, k):
        i = judul.get(k)
        return row[i - 1].value if i and i <= len(row) else None

    def _angka(v):
        if v in (None, ""):
            return None
        try:
            return float(str(v).strip().replace(",", "."))
        except (TypeError, ValueError):
            return None

    baris, lewat = [], []          # lewat: [{baris, alasan}]
    kosong = 0                     # baris yang benar-benar tanpa isi apa pun

    def _sepi(row):
        """Benar bila seluruh kolom yang dikenali pada baris ini kosong."""
        return all(_ambil(row, k) in (None, "") for k, _, _ in kolom)

    for no, row in enumerate(ws.iter_rows(min_row=2), start=2):
        ket = str(_ambil(row, "keterangan") or "").strip()
        if ket == "Contoh, hapus baris ini":
            lewat.append({"baris": no, "alasan": "baris contoh dari template"})
            continue
        if _sepi(row):
            kosong += 1            # baris kosong tidak perlu dilaporkan satu per satu
            continue

        if jenis == "gergajian":
            tebal   = _angka(_ambil(row, "tebal_cm"))
            lebar   = _angka(_ambil(row, "lebar_cm"))
            panjang = _angka(_ambil(row, "panjang_m"))
            keping  = _angka(_ambil(row, "jumlah_keping"))
            salah = []
            for nama, kunci, nilai in (("Tebal", "tebal_cm", tebal),
                                       ("Lebar", "lebar_cm", lebar),
                                       ("Panjang", "panjang_m", panjang),
                                       ("Keping", "jumlah_keping", keping)):
                mentah = _ambil(row, kunci)
                if mentah in (None, ""):
                    salah.append(f"{nama} kosong")
                elif nilai is None:
                    salah.append(f"{nama} bukan angka ('{mentah}')")
                elif nilai <= 0:
                    salah.append(f"{nama} harus lebih dari 0")
            if salah:
                lewat.append({"baris": no, "alasan": "; ".join(salah)})
                continue
            kel = _kelompok(_ambil(row, "kelompok_jenis")) or "Meranti"
            baris.append({
                "no_po_ko": str(_ambil(row, "no_po_ko") or "").strip(),
                "kelompok_jenis": kel,
                "jenis_kayu": str(_ambil(row, "jenis_kayu") or "").strip(),
                "tebal_cm": tebal, "lebar_cm": lebar,
                "panjang_m": panjang, "jumlah_keping": int(keping),
                "volume_olahan_m3": "",   # dibiarkan otomatis dari dimensi
                "keterangan": ket,
            })
        else:
            mentah = _ambil(row, "volume_olahan_m3")
            vol = _angka(mentah)
            if mentah in (None, ""):
                lewat.append({"baris": no, "alasan": "Volume kosong"})
                continue
            if vol is None:
                lewat.append({"baris": no, "alasan": f"Volume bukan angka ('{mentah}')"})
                continue
            if vol <= 0:
                lewat.append({"baris": no, "alasan": "Volume harus lebih dari 0"})
                continue
            baris.append({
                "no_po_ko": str(_ambil(row, "no_po_ko") or "").strip(),
                "volume_olahan_m3": vol,
                "berat_ton": _angka(_ambil(row, "berat_ton")) or "",
                "keterangan": ket,
            })

    dilewati = len(lewat) + kosong
    galat = [f"Baris {x['baris']}: {x['alasan']}" for x in lewat]
    if kosong:
        galat.append(f"{kosong} baris kosong dilewati")

    if not baris:
        return jsonify({"error": "Tidak ada baris yang bisa dibaca. "
                                 "Lihat rincian baris yang bermasalah.",
                        "dilewati": dilewati, "kosong": kosong,
                        "lewat": lewat, "galat": galat}), 400
    return jsonify({"ok": True, "jenis": jenis, "rows": baris,
                    "dibaca": len(baris), "dilewati": dilewati, "kosong": kosong,
                    "lewat": lewat, "galat": galat})


@bp_industri.route("/trend", methods=["GET"])
@industri_required()
@singgah(detik=20)
def trend():
    """Deret bulanan: kayu masuk, hasil produksi, dan penjualan produk olahan.

    Ketiganya digabung pada sumbu bulan yang sama supaya alurnya terbaca
    berurutan -- bahan baku masuk, diolah, lalu dijual. Bulan yang hanya punya
    salah satu kegiatan tetap muncul dengan nilai nol pada seri lainnya.
    """
    clause, params = industri_where("p.pembeli")
    tpk = _tpk_arg()
    p_tpk = [tpk] if tpk else []

    masuk = query(f"""
        SELECT TO_CHAR(p.tanggal_skshhk,'YYYY-MM') AS bulan,
               ROUND(SUM(p.volume_jual)::numeric,4)::float AS volume,
               COUNT(DISTINCT p.no_skshhk)::int          AS skshhk
        FROM t_penjualan p
        WHERE {clause} AND p.tanggal_skshhk IS NOT NULL
              {f"AND {_lokasi_bahan('p')} = %s" if tpk else ""}
        GROUP BY 1
    """, params + p_tpk) or []

    # Hasil produksi diikat ke tanggal header produksinya, bukan tanggal hasil.
    produksi = query(f"""
        SELECT TO_CHAR(pr.tanggal,'YYYY-MM') AS bulan,
               ROUND(COALESCE(SUM(h.volume_olahan_m3),0)::numeric,4)::float AS volume,
               COUNT(DISTINCT pr.id)::int                AS jumlah
        FROM t_produksi pr
        JOIN t_produksi_hasil h ON h.produksi_id = pr.id
        WHERE pr.industri_nama = %s AND pr.tanggal IS NOT NULL
          AND NOT pr.saldo_awal{" AND pr.kode_tpk = %s" if tpk else ""}
        GROUP BY 1
    """, [INDUSTRI_NAMA] + p_tpk) or []

    jual = query(f"""
        SELECT TO_CHAR(tanggal,'YYYY-MM') AS bulan,
               ROUND(COALESCE(SUM(volume_m3),0)::numeric,4)::float AS volume,
               ROUND(COALESCE(SUM(nilai),0)::numeric,2)::float     AS nilai,
               COUNT(*)::int                                       AS jumlah
        FROM t_penjualan_olahan
        WHERE industri_nama = %s AND tanggal IS NOT NULL{" AND kode_tpk = %s" if tpk else ""}
        GROUP BY 1
    """, [INDUSTRI_NAMA] + p_tpk) or []

    gabung = {}
    for r in masuk:
        g = gabung.setdefault(r["bulan"], {"bulan": r["bulan"]})
        g["masuk"] = r["volume"]; g["skshhk"] = r["skshhk"]
    for r in produksi:
        g = gabung.setdefault(r["bulan"], {"bulan": r["bulan"]})
        g["produksi"] = r["volume"]; g["produksi_kali"] = r["jumlah"]
    for r in jual:
        g = gabung.setdefault(r["bulan"], {"bulan": r["bulan"]})
        g["jual"] = r["volume"]; g["jual_nilai"] = r["nilai"]
        g["jual_kali"] = r["jumlah"]

    bawaan = {"masuk": 0.0, "produksi": 0.0, "jual": 0.0, "jual_nilai": 0.0,
              "skshhk": 0, "produksi_kali": 0, "jual_kali": 0}
    rows = []
    for bulan in sorted(gabung):
        baris = dict(bawaan); baris.update(gabung[bulan])
        # volume tetap dikirim juga dengan nama lama supaya tampilan lain yang
        # masih membaca `volume` tidak ikut rusak
        baris["volume"] = baris["masuk"]
        rows.append(baris)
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
    ws["A1"].font = Font(bold=True, size=12, color=NAVY, name="DIN Light")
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
    ws.cell(row=tr, column=1, value="TOTAL").font = Font(bold=True, size=11, name="DIN Light")
    ws.merge_cells(start_row=tr, start_column=1, end_row=tr, end_column=8)
    # total berupa rumus supaya ikut berubah bila volume disunting
    tc = ws.cell(row=tr, column=9, value=(f"=SUM(I{HR + 1}:I{tr - 1})" if rows else 0))
    tc.font = Font(bold=True, size=11, name="DIN Light"); tc.number_format = "#,##0.00"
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


def _rentang_arg():
    """Rentang tanggal dari query param, bila diisi: (tgl_dari, tgl_ke).

    Dipakai daftar Produksi dan Penjualan Olahan. Satu sisi saja boleh diisi:
    hanya `tgl_dari` berarti sejak tanggal itu, hanya `tgl_ke` berarti sampai
    tanggal itu. Format yang tidak dikenali diabaikan, bukan menggagalkan
    permintaan — penyaringan tanggal bukan hal yang pantas bikin layar kosong.
    """
    def baca(nama):
        teks = (request.args.get(nama) or "").strip()[:10]
        if not teks:
            return None
        try:
            return datetime.date.fromisoformat(teks)
        except ValueError:
            return None
    return baca("tgl_dari"), baca("tgl_ke")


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
               p.no_skshhk, {_lokasi_bahan("p")} AS lokasi_tpk,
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


def _nama_tpk(kode):
    r = query("SELECT nama_tpk FROM m_tpk WHERE kode_tpk=%s", [kode], one=True)
    return (r or {}).get("nama_tpk") or kode or "-"


@bp_industri.route("/tpk-list", methods=["GET"])
@industri_required()
@singgah(detik=300)
def tpk_list():
    """TPK yang dipakai portal industri."""
    ph = ",".join(["%s"] * len(TPK_PORTAL))
    rows = query(f"""SELECT kode_tpk, nama_tpk, lokasi FROM m_tpk
                     WHERE kode_tpk IN ({ph}) ORDER BY nama_tpk""", list(TPK_PORTAL)) or []
    return jsonify(rows)


@bp_industri.route("/bahan-baku/pindah", methods=["POST"])
@industri_required()
def bahan_baku_pindah():
    """Pindahkan kayu masuk antar TPK.

    Terima daftar ID batang/barcode, atau nomor SKSHHK (seluruh batangnya).
    Batang yang sudah dipakai produksi atau sudah berada di TPK tujuan
    dilewati dan dilaporkan alasannya. Semua perpindahan ditulis dalam satu
    transaksi supaya tidak ada yang setengah jalan.
    """
    d = request.get_json(silent=True) or {}
    ke = _tpk_pilih(d.get("ke_tpk"))
    if not ke:
        return jsonify({"error": "TPK tujuan tidak dikenal"}), 400
    tanggal = (d.get("tanggal") or "").strip() or str(datetime.date.today())
    if not re.match(r"^\d{4}-\d{2}-\d{2}$", tanggal):
        return jsonify({"error": "Tanggal harus YYYY-MM-DD"}), 400
    ket = (d.get("keterangan") or "").strip() or None

    ids = d.get("ids") or []
    if isinstance(ids, str):
        ids = [x for x in re.split(r"[\s,;]+", ids) if x]
    skshhk = d.get("no_skshhk") or []
    if isinstance(skshhk, str):
        skshhk = [skshhk]

    # SKSHHK dijabarkan ke seluruh batangnya
    clause, params = industri_where("p.pembeli")
    for no in skshhk:
        for r in query(f"SELECT p.id_kayu FROM t_penjualan p WHERE {clause} AND p.no_skshhk=%s",
                       params + [no]) or []:
            ids.append(r["id_kayu"])

    pindah, lewat, seen = [], [], set()
    for raw in ids:
        i = str(raw or "").strip()
        if not i or i in seen:
            continue
        seen.add(i)
        row = _resolve_batang_scope(i)
        if not row:
            lewat.append({"id": i, "alasan": "tidak ditemukan di kayu masuk"}); continue
        kunci = (row["id_kayu"], row["is_bucking"])
        if kunci in {(p["id_kayu"], p["is_bucking"]) for p in pindah}:
            continue
        if query("""SELECT 1 FROM t_produksi_bahan
                    WHERE industri_nama=%s AND id_kayu=%s AND is_bucking=%s LIMIT 1""",
                 [INDUSTRI_NAMA, row["id_kayu"], row["is_bucking"]], one=True):
            lewat.append({"id": i, "alasan": "sudah dipakai produksi"}); continue
        if row.get("lokasi_tpk") == ke:
            lewat.append({"id": i, "alasan": f"sudah berada di {_nama_tpk(ke)}"}); continue
        pindah.append(row)

    user = get_current_user()
    if pindah:
        with transaction() as conn:
            cur = conn.cursor()
            for r in pindah:
                cur.execute("""INSERT INTO t_mutasi_bahan_tpk
                        (industri_nama, tanggal, id_kayu, is_bucking, dari_tpk, ke_tpk,
                         volume_m3, keterangan, created_by)
                        VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s)""",
                        [INDUSTRI_NAMA, tanggal, r["id_kayu"], r["is_bucking"],
                         r.get("lokasi_tpk") or TPK_BAHAN, ke, r.get("volume") or 0,
                         ket, user.get("username")])

    return jsonify({
        "ok": True, "ke_tpk": ke, "ke_nama": _nama_tpk(ke),
        "dipindah": len(pindah),
        "volume": round(sum(r.get("volume") or 0 for r in pindah), 4),
        "lewat": lewat,
    })


@bp_industri.route("/bahan-baku/mutasi", methods=["GET"])
@industri_required()
def bahan_baku_mutasi():
    """Riwayat perpindahan kayu masuk antar TPK, dikelompokkan per kejadian."""
    rows = query("""
        SELECT m.tanggal, m.dari_tpk, m.ke_tpk, m.keterangan, m.created_by,
               DATE_TRUNC('minute', m.created_at)                 AS waktu,
               COUNT(*)::int                                       AS batang,
               ROUND(COALESCE(SUM(m.volume_m3),0)::numeric,4)::float AS volume,
               td.nama_tpk AS dari_nama, tk.nama_tpk AS ke_nama
        FROM t_mutasi_bahan_tpk m
        LEFT JOIN m_tpk td ON td.kode_tpk = m.dari_tpk
        LEFT JOIN m_tpk tk ON tk.kode_tpk = m.ke_tpk
        WHERE m.industri_nama = %s
        GROUP BY m.tanggal, m.dari_tpk, m.ke_tpk, m.keterangan, m.created_by,
                 DATE_TRUNC('minute', m.created_at), td.nama_tpk, tk.nama_tpk
        ORDER BY waktu DESC LIMIT 100
    """, [INDUSTRI_NAMA]) or []
    return jsonify(rows)


@bp_industri.route("/bahan-baku/resolve", methods=["POST"])
@industri_required()
def bahan_baku_resolve():
    """Validasi daftar ID batang → kelompokkan per kelompok jenis. ID invalid
    ditandai (tidak ditemukan / sudah dipakai produksi / duplikat)."""
    d = request.get_json(silent=True) or {}
    ids = d.get("ids") or []
    if isinstance(ids, str):
        ids = [ids]
    # Bila TPK produksi dikirim, bahan baku harus sedang berada di TPK itu.
    tpk = _tpk_pilih(d.get("kode_tpk"))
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
        if tpk and row.get("lokasi_tpk") != tpk:
            invalid.append({"id": i, "reason": f"berada di {_nama_tpk(row.get('lokasi_tpk'))}, "
                                               "bukan di TPK produksi ini"})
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
@singgah(detik=20)
def produksi_ringkasan():
    """Ringkasan produksi per jenis (bahan baku, olahan, berat, rendemen) dan
    stok produknya. Saldo awal tidak dihitung sebagai produksi, tetapi masuk stok."""
    tpk = _tpk_arg()
    wp = " AND pr.kode_tpk = %s" if tpk else ""
    p_tpk = [tpk] if tpk else []
    rows = query(f"""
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
        WHERE pr.industri_nama = %s AND NOT pr.saldo_awal{wp}
        GROUP BY pr.jenis_produksi
    """, [INDUSTRI_NAMA] + p_tpk)
    saldo = query(f"""
        SELECT pr.jenis_produksi AS jenis,
               ROUND(COALESCE(SUM(h.volume_olahan_m3),0)::numeric,4)::float AS v
        FROM t_produksi pr JOIN t_produksi_hasil h ON h.produksi_id = pr.id
        WHERE pr.industri_nama = %s AND pr.saldo_awal{wp}
        GROUP BY 1
    """, [INDUSTRI_NAMA] + p_tpk) or []
    s_by = {r["jenis"]: r["v"] or 0 for r in saldo}
    by = {r["jenis_produksi"]: r for r in rows}
    stok = _stok_produk_semua(tpk)       # satu kueri untuk semua jenis
    out = {}
    for j in JENIS_PRODUKSI:
        r = dict(by.get(j, {"jenis_produksi": j, "batch": 0, "bahan_baku": 0,
                            "volume_olahan": 0, "berat_ton": 0, "rendemen": None}))
        r["saldo_awal"] = s_by.get(j, 0)
        r["stok"] = stok[j]["total"]
        out[j] = r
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
    tpk = _tpk_arg()
    if tpk:
        where += " AND pr.kode_tpk = %s"
        params.append(tpk)
    tgl_dari, tgl_ke = _rentang_arg()
    if tgl_dari:
        where += " AND pr.tanggal >= %s"
        params.append(tgl_dari)
    if tgl_ke:
        where += " AND pr.tanggal <= %s"
        params.append(tgl_ke)

    total = query(f"SELECT COUNT(*) AS n FROM t_produksi pr WHERE {where}",
                  params, one=True)["n"]
    rows = query(f"""
        SELECT pr.id, pr.jenis_produksi, pr.tanggal, pr.keterangan,
               pr.created_by, pr.created_at, pr.saldo_awal, pr.kode_tpk,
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
                            berat_ton::float AS berat_ton, no_po_ko, keterangan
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
        kel   = _kelompok(h.get("kelompok_jenis"))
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
        # No. Po.KO dicatat per set ukuran: satu kali produksi bisa memenuhi
        # lebih dari satu PO kayu olahan.
        hasil_rows.append((kel, jkayu, tebal, lebar, pjg, keping, vol, berat,
                           (h.get("no_po_ko") or "").strip() or None,
                           (h.get("keterangan") or "").strip() or None))
    if not hasil_rows:
        return jsonify({"error": "Set ukuran hasil tidak valid (volume/berat kosong)"}), 400

    user = get_current_user()
    from psycopg2 import errors as pg_errors
    try:
        with transaction() as conn:
            cur = conn.cursor()
            cur.execute("""INSERT INTO t_produksi
                    (industri_nama, jenis_produksi, tanggal, keterangan, created_by,
                     kode_tpk)
                    VALUES (%s,%s,%s,%s,%s,%s) RETURNING id""",
                    [INDUSTRI_NAMA, jenis, tanggal,
                     (d.get("keterangan") or "").strip() or None, user.get("username"),
                     _tpk_pilih(d.get("kode_tpk"), jenis)])
            pid = cur.fetchone()[0]
            for r in bahan_rows:
                cur.execute("""INSERT INTO t_produksi_bahan
                        (produksi_id, industri_nama, id_kayu, is_bucking,
                         kelompok_jenis, jenis, volume_m3, no_skshhk)
                        VALUES (%s,%s,%s,%s,%s,%s,%s,%s)""",
                        [pid, INDUSTRI_NAMA, r["id_kayu"], r["is_bucking"],
                         r.get("kelompok_jenis"), r.get("jenis"),
                         r.get("volume") or 0, r.get("no_skshhk")])
            for (kel, jkayu, tebal, lebar, pjg, keping, vol, berat, po_ko, ket) in hasil_rows:
                cur.execute("""INSERT INTO t_produksi_hasil
                        (produksi_id, industri_nama, kelompok_jenis, jenis_kayu,
                         tebal_cm, lebar_cm, panjang_m, jumlah_keping,
                         volume_olahan_m3, berat_ton, no_po_ko, keterangan)
                        VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)""",
                        [pid, INDUSTRI_NAMA, kel, jkayu, tebal, lebar, pjg, keping,
                         vol, berat, po_ko, ket])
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
        kel   = _kelompok(h.get("kelompok_jenis"))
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
        # No. Po.KO dicatat per set ukuran: satu kali produksi bisa memenuhi
        # lebih dari satu PO kayu olahan.
        hasil_rows.append((kel, jkayu, tebal, lebar, pjg, keping, vol, berat,
                           (h.get("no_po_ko") or "").strip() or None,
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
        for (kel, jkayu, tebal, lebar, pjg, keping, vol, berat, po_ko, ket) in hasil_rows:
            cur.execute("""INSERT INTO t_produksi_hasil
                    (produksi_id, industri_nama, kelompok_jenis, jenis_kayu,
                     tebal_cm, lebar_cm, panjang_m, jumlah_keping,
                     volume_olahan_m3, berat_ton, no_po_ko, keterangan)
                    VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)""",
                    [pid, INDUSTRI_NAMA, kel, jkayu, tebal, lebar, pjg, keping,
                     vol, berat, po_ko, ket])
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
@singgah(detik=20)
def rekap():
    today = datetime.date.today()
    try:
        tahun = int(request.args.get("tahun") or today.year)
        bulan = int(request.args.get("bulan") or today.month)
    except (TypeError, ValueError):
        tahun, bulan = today.year, today.month
    first, last, pfirst, plast = _period(tahun, bulan)

    # Rentang tanggal bebas menggantikan periode bulanan bila diisi. Periode
    # pembanding ("sebelumnya") dibuat sepanjang rentang itu, tepat sebelumnya,
    # supaya angkanya bisa dibandingkan apa adanya.
    r_dari, r_ke = _rentang_arg()
    pakai_rentang = bool(r_dari or r_ke)
    if pakai_rentang:
        first = r_dari or datetime.date(tahun, 1, 1)
        last  = r_ke or datetime.date.today()
        if last < first:
            first, last = last, first
        panjang = (last - first).days + 1
        plast  = first - datetime.timedelta(days=1)
        pfirst = plast - datetime.timedelta(days=panjang - 1)

    clause, sp = industri_where("p.pembeli")
    tpk = _tpk_arg()
    p_tpk = [tpk] if tpk else []
    wp = " AND pr.kode_tpk = %s" if tpk else ""
    wj = " AND p.kode_tpk = %s" if tpk else ""
    # lokasi kayu masuk pada akhir bulan laporan
    w_lok = f" AND {_lokasi_bahan('p', last)} = %s" if tpk else ""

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
            WHERE {clause} AND p.tanggal_skshhk <= %s{w_lok}
        ) k GROUP BY 1
    """, sp + [last] + p_tpk)
    dipakai = query(f"""
        SELECT COALESCE(pb.kelompok_jenis,'?') AS kelompok,
               ROUND(SUM(pb.volume_m3)::numeric,4)::float AS vol
        FROM t_produksi_bahan pb JOIN t_produksi pr ON pr.id = pb.produksi_id
        WHERE pb.industri_nama=%s AND pr.tanggal <= %s{wp}
        GROUP BY 1
    """, [INDUSTRI_NAMA, last] + p_tpk)
    m_by = {r["kelompok"]: r["vol"] or 0 for r in masuk}
    d_by = {r["kelompok"]: r["vol"] or 0 for r in dipakai}
    stok_bahan = []
    for kel in sorted(set(m_by) | set(d_by)):
        mk, dk = m_by.get(kel, 0), d_by.get(kel, 0)
        stok_bahan.append({"kelompok": kel, "masuk": round(mk, 4),
                           "dipakai": round(dk, 4), "stok": round(mk - dk, 4)})

    # Stok produk per jenis + kelompok = diproduksi − terjual (s.d akhir bulan).
    prod = query(f"""
        SELECT pr.jenis_produksi AS jenis, COALESCE(h.kelompok_jenis,'-') AS kelompok,
               ROUND(COALESCE(SUM(h.volume_olahan_m3),0)::numeric,4)::float AS vol,
               ROUND(COALESCE(SUM(h.berat_ton),0)::numeric,4)::float AS berat
        FROM t_produksi_hasil h JOIN t_produksi pr ON pr.id = h.produksi_id
        WHERE h.industri_nama=%s AND pr.tanggal <= %s{wp}
        GROUP BY 1,2
    """, [INDUSTRI_NAMA, last] + p_tpk)
    # Kelompok jenis dibaca dari rincian set ukuran bila ada -- kepala dokumen
    # sengaja dikosongkan ketika satu penjualan memuat lebih dari satu kelompok.
    # Penjualan lama tanpa rincian tetap dibaca dari kepala dokumennya.
    jual = query(f"""
        SELECT jenis, kelompok,
               ROUND(COALESCE(SUM(vol),0)::numeric,4)::float   AS vol,
               ROUND(COALESCE(SUM(berat),0)::numeric,4)::float AS berat
        FROM (
            SELECT p.jenis_produksi AS jenis,
                   COALESCE(i.kelompok_jenis,'-') AS kelompok,
                   i.volume_m3 AS vol, i.berat_ton AS berat
            FROM t_penjualan_olahan_item i
            JOIN t_penjualan_olahan p ON p.id = i.penjualan_id
            WHERE p.industri_nama=%s AND p.tanggal <= %s{wj}
            UNION ALL
            SELECT p.jenis_produksi, COALESCE(p.kelompok_jenis,'-'),
                   p.volume_m3, p.berat_ton
            FROM t_penjualan_olahan p
            WHERE p.industri_nama=%s AND p.tanggal <= %s{wj}
              AND NOT EXISTS (SELECT 1 FROM t_penjualan_olahan_item i
                              WHERE i.penjualan_id = p.id)
        ) z GROUP BY 1,2
    """, [INDUSTRI_NAMA, last] + p_tpk + [INDUSTRI_NAMA, last] + p_tpk)
    # DKDS = pengeluaran hasil olahan lewat dokumen tersendiri; ikut mengurangi
    # stok, sama dengan kolom "lain-lain" LMHHOK (lmkb_industri_service._agg_hhok).
    dkds = query(f"""
        SELECT i.jenis_produksi AS jenis, COALESCE(i.kelompok_jenis,'-') AS kelompok,
               ROUND(COALESCE(SUM(i.volume_m3),0)::numeric,4)::float AS vol,
               ROUND(COALESCE(SUM(i.berat_ton),0)::numeric,4)::float AS berat
        FROM t_dkds_item i JOIN t_dkds d ON d.id = i.dkds_id
        WHERE d.industri_nama=%s AND d.tanggal <= %s{" AND d.kode_tpk = %s" if tpk else ""}
        GROUP BY 1,2
    """, [INDUSTRI_NAMA, last] + p_tpk) or []
    pk = {(r["jenis"], r["kelompok"]): r for r in prod}
    jk = {(r["jenis"], r["kelompok"]): r for r in jual}
    dk = {(r["jenis"], r["kelompok"]): r for r in dkds}
    stok_produk = []
    for key in sorted(set(pk) | set(jk) | set(dk)):
        p = pk.get(key, {}); j = jk.get(key, {}); x = dk.get(key, {})
        pv, jv, dv = p.get("vol", 0) or 0, j.get("vol", 0) or 0, x.get("vol", 0) or 0
        pb, jb, db = p.get("berat", 0) or 0, j.get("berat", 0) or 0, x.get("berat", 0) or 0
        stok_produk.append({"jenis": key[0], "kelompok": key[1],
                            "produksi": round(pv, 4), "terjual": round(jv, 4),
                            "dkds": round(dv, 4), "stok": round(pv - jv - dv, 4),
                            "berat_produksi": round(pb, 4), "berat_terjual": round(jb, 4),
                            "berat_dkds": round(db, 4), "berat_stok": round(pb - jb - db, 4)})

    # Produksi per jenis: bulan lalu / bulan ini / s.d bulan ini.
    prod_per = query(f"""
        SELECT pr.jenis_produksi AS jenis,
               ROUND(COALESCE(SUM(h.volume_olahan_m3) FILTER (WHERE pr.tanggal BETWEEN %s AND %s),0)::numeric,4)::float AS bulan_ini,
               ROUND(COALESCE(SUM(h.volume_olahan_m3) FILTER (WHERE pr.tanggal BETWEEN %s AND %s),0)::numeric,4)::float AS bulan_lalu,
               ROUND(COALESCE(SUM(h.volume_olahan_m3) FILTER (WHERE pr.tanggal <= %s),0)::numeric,4)::float AS sd_bulan_ini
        FROM t_produksi_hasil h JOIN t_produksi pr ON pr.id = h.produksi_id
        WHERE h.industri_nama=%s AND NOT pr.saldo_awal{wp} GROUP BY 1
    """, [first, last, pfirst, plast, last, INDUSTRI_NAMA] + p_tpk)
    jual_per = query(f"""
        SELECT jenis_produksi AS jenis,
               ROUND(COALESCE(SUM(volume_m3) FILTER (WHERE tanggal BETWEEN %s AND %s),0)::numeric,4)::float AS bulan_ini,
               ROUND(COALESCE(SUM(volume_m3) FILTER (WHERE tanggal BETWEEN %s AND %s),0)::numeric,4)::float AS bulan_lalu,
               ROUND(COALESCE(SUM(volume_m3) FILTER (WHERE tanggal <= %s),0)::numeric,4)::float AS sd_bulan_ini,
               ROUND(COALESCE(SUM(nilai) FILTER (WHERE tanggal <= %s),0)::numeric,2)::float AS nilai_sd
        FROM t_penjualan_olahan
        WHERE industri_nama=%s{" AND kode_tpk = %s" if tpk else ""} GROUP BY 1
    """, [first, last, pfirst, plast, last, last, INDUSTRI_NAMA] + p_tpk)
    pp = {r["jenis"]: r for r in prod_per}
    jp = {r["jenis"]: r for r in jual_per}
    zero = {"bulan_ini": 0, "bulan_lalu": 0, "sd_bulan_ini": 0}
    produksi_periode = {j: pp.get(j, {"jenis": j, **zero}) for j in JENIS_PRODUKSI}
    penjualan_periode = {j: jp.get(j, {"jenis": j, **zero, "nilai_sd": 0})
                         for j in JENIS_PRODUKSI}

    return jsonify({
        "tahun": tahun, "bulan": bulan, "tpk": tpk,
        "periode": {
            "mode": "rentang" if pakai_rentang else "bulan",
            "dari": str(first), "sampai": str(last),
            "pembanding_dari": str(pfirst), "pembanding_sampai": str(plast),
        },
        "stok_bahan_baku": stok_bahan,
        "stok_produk": stok_produk,
        "produksi_periode": list(produksi_periode.values()),
        "penjualan_periode": list(penjualan_periode.values()),
    })


# --- Formulir cetak: penggunaan kayu bulat & kayu diterima -------------------
# ITCI.FRM.IND.01.09.00  Laporan Harian Penggunaan Kayu Bulat  (per tanggal)
# ITCI.FRM.IND.01.07.00  Daftar Kayu Diterima dan Diperiksa    (per SKSHHK)
# Tata letak formulirnya ada di services/industri_form_service.py.

XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"


def _petugas_ttd(pid):
    """Satu baris m_petugas untuk blok tanda tangan; id kosong -> None."""
    if not pid:
        return None
    return query("SELECT id, nama, jabatan, no_reg FROM m_petugas WHERE id=%s",
                 [pid], one=True)


def _tanggal_arg(nama="tanggal"):
    raw = (request.args.get(nama) or "").strip()
    if not raw:
        return datetime.date.today()
    try:
        return datetime.date.fromisoformat(raw[:10])
    except ValueError:
        return None


def _baris_penggunaan_kb(tanggal, tpk=None):
    """Batang yang dipakai produksi pada satu tanggal, urut waktu input.

    Nomor kayu memakai id_barcode aslinya (potongan bucking memakai barcode
    potongan); bila batangnya sudah tak ada di LHP, id_kayu yang dipakai.
    """
    where = "pr.industri_nama = %s AND pr.tanggal = %s"
    params = [INDUSTRI_NAMA, tanggal]
    if tpk:
        where += " AND pr.kode_tpk = %s"
        params.append(tpk)
    return query(f"""
        SELECT b.id_kayu                                                 AS nomor_kayu,
               COALESCE(bk.id_barcode_potongan, l.id_barcode)            AS id_barcode,
               COALESCE(l.no_pohon, lb.no_pohon)                         AS no_pohon,
               b.id_kayu, b.is_bucking,
               COALESCE(l.jenis, lb.jenis, b.jenis)                     AS jenis,
               COALESCE(b.kelompok_jenis, l.kelompok_jenis)             AS kelompok_jenis,
               b.volume_m3::float                                       AS volume_m3,
               b.no_skshhk, pr.jenis_produksi, pr.tanggal::text AS tanggal,
               pr.kode_tpk
        FROM t_produksi_bahan b
        JOIN t_produksi pr        ON pr.id = b.produksi_id
        LEFT JOIN t_lhp_batang l  ON l.id_kayu = b.id_kayu AND b.is_bucking = FALSE
        LEFT JOIN t_bucking bk    ON bk.id_potongan = b.id_kayu AND b.is_bucking = TRUE
        LEFT JOIN t_lhp_batang lb ON lb.id_kayu = bk.id_batang_induk
        WHERE {where}
        ORDER BY pr.id, b.id
    """, params) or []


def _ket_penggunaan_kb(tanggal, tpk):
    """Keterangan dokumen laporan harian satu tanggal (+TPK), atau None."""
    return query("""SELECT d.*, d.tanggal::text AS tanggal, p.nama AS ttd_nama,
                           p.no_reg AS ttd_no_reg
                      FROM t_penggunaan_kb_dok d
                      LEFT JOIN m_petugas p ON p.id = d.ttd_id
                     WHERE d.industri_nama = %s AND d.tanggal = %s
                       AND d.kode_tpk = %s""",
                 [INDUSTRI_NAMA, tanggal, tpk or ""], one=True)


@bp_industri.route("/penggunaan-kb", methods=["GET"])
@industri_required()
def penggunaan_kb():
    """Isi laporan harian penggunaan kayu bulat, untuk ditampilkan di layar."""
    tanggal = _tanggal_arg()
    if tanggal is None:
        return jsonify({"error": "Tanggal tidak valid"}), 400
    rows = _baris_penggunaan_kb(tanggal, _tpk_arg())
    total_vol = round(sum(r["volume_m3"] or 0 for r in rows), 4)
    per_jenis = {}
    for r in rows:
        k = r.get("jenis_produksi") or "-"
        d = per_jenis.setdefault(k, {"jenis_produksi": k, "batang": 0,
                                     "volume_m3": 0.0})
        d["batang"] += 1
        d["volume_m3"] = round(d["volume_m3"] + (r["volume_m3"] or 0), 4)
    return jsonify({
        "tanggal": str(tanggal),
        "data": rows,
        # keterangan dokumen yang pernah disimpan; kosong = belum pernah diisi
        "dokumen": _ket_penggunaan_kb(tanggal, _tpk_arg()),
        "ringkasan": {"batang": len(rows), "volume_m3": total_vol,
                      "per_jenis": list(per_jenis.values())},
    })


@bp_industri.route("/penggunaan-kb", methods=["POST"])
@industri_required()
def penggunaan_kb_simpan():
    """Simpan atau ubah keterangan dokumen laporan harian (penanda tangan,
    catatan) untuk satu tanggal, supaya tak dipilih ulang tiap kali dicetak."""
    d = request.get_json(silent=True) or {}
    raw = (d.get("tanggal") or "").strip()
    try:
        tanggal = datetime.date.fromisoformat(raw[:10]) if raw else datetime.date.today()
    except ValueError:
        return jsonify({"error": "Tanggal tidak valid"}), 400
    tpk = _tpk_pilih(d.get("tpk")) or ""

    execute("""
        INSERT INTO t_penggunaan_kb_dok
            (industri_nama, tanggal, kode_tpk, ttd_id, catatan, created_by)
        VALUES (%s,%s,%s,%s,%s,%s)
        ON CONFLICT (industri_nama, tanggal, kode_tpk) DO UPDATE SET
            ttd_id = EXCLUDED.ttd_id, catatan = EXCLUDED.catatan,
            updated_at = NOW()
    """, [INDUSTRI_NAMA, tanggal, tpk, _int(d.get("ttd_id")),
          (d.get("catatan") or "").strip() or None,
          (get_current_user() or {}).get("id")])
    return jsonify({"ok": True, "dokumen": _ket_penggunaan_kb(tanggal, tpk)})


@bp_industri.route("/penggunaan-kb/tersimpan", methods=["GET"])
@industri_required()
@singgah(detik=20)
def penggunaan_kb_tersimpan():
    """Laporan harian yang sudah disimpan, terbaru dulu, beserta jumlah
    batang dan volume yang dipakai pada tanggal itu."""
    tpk = _tpk_arg()
    w_tpk = " AND d.kode_tpk = %s" if tpk else ""
    p_tpk = [tpk] if tpk else []
    rows = query(f"""
        SELECT d.id, d.tanggal::text AS tanggal, d.kode_tpk, d.catatan,
               d.updated_at, p.nama AS ttd_nama, p.jabatan AS ttd_jabatan,
               COALESCE(x.batang, 0)        AS batang,
               COALESCE(x.volume, 0)::float AS volume_m3
          FROM t_penggunaan_kb_dok d
          LEFT JOIN m_petugas p ON p.id = d.ttd_id
          LEFT JOIN LATERAL (
               SELECT COUNT(*) AS batang, SUM(b.volume_m3) AS volume
                 FROM t_produksi_bahan b
                 JOIN t_produksi pr ON pr.id = b.produksi_id
                WHERE pr.industri_nama = d.industri_nama
                  AND pr.tanggal = d.tanggal
                  AND (d.kode_tpk = '' OR pr.kode_tpk = d.kode_tpk)
          ) x ON TRUE
         WHERE d.industri_nama = %s{w_tpk}
         ORDER BY d.tanggal DESC
         LIMIT 50
    """, [INDUSTRI_NAMA] + p_tpk) or []
    return jsonify({"data": rows})


@bp_industri.route("/penggunaan-kb/tersimpan/<int:did>", methods=["DELETE"])
@industri_required()
def penggunaan_kb_hapus(did):
    """Hapus keterangan tersimpan (datanya sendiri tetap, ini hanya dokumennya)."""
    ada = query("""SELECT id FROM t_penggunaan_kb_dok
                    WHERE id=%s AND industri_nama=%s""",
                [did, INDUSTRI_NAMA], one=True)
    if not ada:
        return jsonify({"error": "Data tidak ditemukan"}), 404
    execute("DELETE FROM t_penggunaan_kb_dok WHERE id=%s", [did])
    return jsonify({"ok": True})


@bp_industri.route("/penggunaan-kb/download", methods=["GET"])
@industri_required()
def penggunaan_kb_download():
    from services.industri_form_service import buat_penggunaan_kb_xlsx

    tanggal = _tanggal_arg()
    if tanggal is None:
        return jsonify({"error": "Tanggal tidak valid"}), 400
    tpk = _tpk_arg()
    data = _baris_penggunaan_kb(tanggal, tpk)
    baris = [{
        # Nomor kayu = ID batang; pohon tanpa ID batang dicatat nomor pohonnya.
        "nomor_kayu": r.get("nomor_kayu") or r.get("no_pohon"),
        "jenis": r.get("jenis") or r.get("kelompok_jenis") or "-",
        # Keterangan menyebut volume dan jenis produksinya supaya satu lembar
        # ini cukup untuk menelusuri kayu yang terpakai.
        "keterangan": "%s m3 - %s" % (
            ("%.2f" % (r.get("volume_m3") or 0)).replace(".", ","),
            (r.get("jenis_produksi") or "-").capitalize()),
    } for r in data]

    # penanda tangan: parameter di URL → yang tersimpan untuk tanggal itu
    simpan = _ket_penggunaan_kb(tanggal, tpk) or {}
    ganis = _petugas_ttd(request.args.get("ttd_id") or simpan.get("ttd_id"))
    buf = buat_penggunaan_kb_xlsx(tanggal, baris, ganis,
                                  _nama_tpk(tpk) if tpk else "")
    return send_file(io.BytesIO(buf), as_attachment=True,
                     download_name=f"Penggunaan_Kayu_Bulat_{tanggal}.xlsx",
                     mimetype=XLSX_MIME)


def _ket_kayu(teks):
    """Keterangan kondisi batang untuk dicetak; nilai sampah dibuang."""
    t = (teks or "").strip()
    return "" if t.upper() in ("", "#N/A", "-", "NULL") else t


def _baris_kayu_diterima(no_skshhk):
    """Batang satu SKSHHK yang masuk industri, beserta ukuran fisiknya."""
    clause, params = industri_where("p.pembeli")
    rows = query(f"""
        SELECT p.id_kayu, p.is_bucking, p.no_skshhk, p.no_dkb,
               p.tanggal_skshhk::text                                    AS tanggal_skshhk,
               p.pembeli, p.volume_jual::float                           AS volume_m3,
               COALESCE(bk.id_barcode_potongan, l.id_barcode, p.id_kayu) AS id_barcode,
               COALESCE(lb.jenis, l.jenis)                               AS jenis,
               COALESCE(lb.kelompok_jenis, l.kelompok_jenis)             AS kelompok_jenis,
               COALESCE(bk.panjang_m, l.panjang_m)::float                AS panjang_m,
               COALESCE(bk.diameter_rata_cm, l.diameter_rata_cm)::float  AS diameter_rata_cm,
               COALESCE(bk.keterangan, l.keterangan, lb.keterangan)       AS ket_kayu,
               {_lokasi_bahan("p")}                                      AS lokasi
        FROM t_penjualan p
        LEFT JOIN t_lhp_batang l  ON l.id_kayu = p.id_kayu AND p.is_bucking = FALSE
        LEFT JOIN t_bucking bk    ON bk.id_potongan = p.id_kayu AND p.is_bucking = TRUE
        LEFT JOIN t_lhp_batang lb ON lb.id_kayu = bk.id_batang_induk
        WHERE p.no_skshhk = %s AND {clause}
        ORDER BY p.id
    """, [no_skshhk] + params) or []
    for r in rows:
        enrich_row(r)
    return rows


def _ket_daftar_terima(no_skshhk):
    """Keterangan dokumen yang pernah disimpan untuk satu SKSHHK, atau None."""
    # tanggal dikirim sebagai teks ISO (YYYY-MM-DD); kalau dibiarkan objek
    # tanggal, jsonify menulisnya gaya RFC dan isian tanggal di layar kosong
    return query("""SELECT d.*, d.tanggal::text AS tanggal,
                           ps.nama AS staff_nama_master, ps.jabatan AS staff_jabatan_master,
                           ps.no_reg AS staff_no_reg, pt.nama AS ttd_nama
                      FROM t_daftar_kayu_terima d
                      LEFT JOIN m_petugas ps ON ps.id = d.staff_id
                      LEFT JOIN m_petugas pt ON pt.id = d.ttd_id
                     WHERE d.industri_nama = %s AND d.no_skshhk = %s""",
                 [INDUSTRI_NAMA, no_skshhk], one=True)


@bp_industri.route("/kayu-diterima", methods=["GET"])
@industri_required()
def kayu_diterima():
    """Daftar kayu diterima & diperiksa satu SKSHHK, untuk tampilan layar."""
    no_skshhk = (request.args.get("no_skshhk") or "").strip()
    if not no_skshhk:
        return jsonify({"error": "no_skshhk wajib diisi"}), 400
    rows = _baris_kayu_diterima(no_skshhk)
    if not rows:
        return jsonify({"error": "SKSHHK tidak ditemukan"}), 404
    info = rows[0]
    return jsonify({
        "header": {
            "no_skshhk": info["no_skshhk"], "no_dkb": info.get("no_dkb"),
            "tanggal_skshhk": info.get("tanggal_skshhk"),
            "pengirim": info.get("pembeli"),
            "lokasi": _nama_tpk(info.get("lokasi")),
        },
        # keterangan dokumen yang pernah disimpan; kosong = belum pernah diisi
        "dokumen": _ket_daftar_terima(no_skshhk),
        "data": rows,
        "ringkasan": {"batang": len(rows),
                      "volume_m3": round(sum(r["volume_m3"] or 0 for r in rows), 4)},
    })


@bp_industri.route("/kayu-diterima", methods=["POST"])
@industri_required()
def kayu_diterima_simpan():
    """Simpan atau ubah keterangan dokumen satu SKSHHK (satu baris per SKSHHK).

    Nilainya dipakai saat formulir dicetak, jadi petugas tak perlu mengetik
    ulang nomor, tanggal, lokasi, dan penanda tangan tiap kali mencetak.
    """
    d = request.get_json(silent=True) or {}
    no_skshhk = (d.get("no_skshhk") or "").strip()
    if not no_skshhk:
        return jsonify({"error": "no_skshhk wajib diisi"}), 400
    if not _baris_kayu_diterima(no_skshhk):
        return jsonify({"error": "SKSHHK tidak ditemukan"}), 404

    tanggal = (d.get("tanggal") or "").strip() or None
    if tanggal:
        try:
            tanggal = datetime.date.fromisoformat(tanggal[:10])
        except ValueError:
            return jsonify({"error": "Tanggal tidak valid"}), 400

    nilai = [
        INDUSTRI_NAMA, no_skshhk,
        (d.get("nomor") or "").strip() or None,
        tanggal,
        (d.get("lokasi") or "").strip() or None,
        (d.get("pengirim") or "").strip() or None,
        _int(d.get("staff_id")),
        (d.get("staff_nama") or "").strip() or None,
        (d.get("jabatan_staff") or "").strip() or None,
        _int(d.get("ttd_id")),
        (get_current_user() or {}).get("id"),
    ]
    execute("""
        INSERT INTO t_daftar_kayu_terima
            (industri_nama, no_skshhk, nomor, tanggal, lokasi, pengirim,
             staff_id, staff_nama, jabatan_staff, ttd_id, created_by)
        VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
        ON CONFLICT (industri_nama, no_skshhk) DO UPDATE SET
            nomor = EXCLUDED.nomor, tanggal = EXCLUDED.tanggal,
            lokasi = EXCLUDED.lokasi, pengirim = EXCLUDED.pengirim,
            staff_id = EXCLUDED.staff_id, staff_nama = EXCLUDED.staff_nama,
            jabatan_staff = EXCLUDED.jabatan_staff, ttd_id = EXCLUDED.ttd_id,
            updated_at = NOW()
    """, nilai)
    return jsonify({"ok": True, "dokumen": _ket_daftar_terima(no_skshhk)})


@bp_industri.route("/kayu-diterima/download", methods=["GET"])
@industri_required()
def kayu_diterima_download():
    from services.industri_form_service import buat_kayu_diterima_xlsx

    no_skshhk = (request.args.get("no_skshhk") or "").strip()
    if not no_skshhk:
        return jsonify({"error": "no_skshhk wajib diisi"}), 400
    rows = _baris_kayu_diterima(no_skshhk)
    if not rows:
        return jsonify({"error": "SKSHHK tidak ditemukan"}), 404

    pertama = rows[0]
    # Urutan nilai: yang dikirim di alamat unduhan → yang pernah disimpan →
    # bawaan dari data kayunya. Jadi mencetak tanpa parameter pun tetap memakai
    # keterangan yang sudah disimpan petugas.
    simpan = _ket_daftar_terima(no_skshhk) or {}

    def _ambil(*nama, bawaan=None):
        for n in nama:
            v = (request.args.get(n) or "").strip()
            if v:
                return v
        return bawaan

    info = {
        "no_skshhk":      pertama["no_skshhk"],
        "tanggal_skshhk": pertama.get("tanggal_skshhk"),
        # Lokasi pemeriksaan boleh ditimpa pengguna; bawaannya TPK tempat kayunya.
        "lokasi":         _ambil("lokasi", bawaan=simpan.get("lokasi")
                                 or _nama_tpk(pertama.get("lokasi"))),
        # baris "Nomor : ...  Tanggal : ..." di kop formulir
        "nomor_ba":       _ambil("nomor_ba", "nomor", bawaan=simpan.get("nomor") or ""),
        "tanggal_ba":     _ambil("tanggal_ba", "tanggal",
                                 bawaan=simpan.get("tanggal")
                                 or pertama.get("tanggal_skshhk")),
        "pengirim":       _ambil("pengirim", bawaan=simpan.get("pengirim")
                                 or INDUSTRI_NAMA),
    }
    baris = [{
        "jenis":            r.get("jenis") or "-",
        "kelompok_jenis":   r.get("kelompok_jenis") or "-",
        "id_barcode":       r.get("id_barcode"),
        "panjang_m":        r.get("panjang_m"),
        "diameter_rata_cm": r.get("diameter_rata_cm"),
        "volume_m3":        r.get("volume_m3"),
        # Kolom Keterangan formulir = kondisi kayunya (mis. "BAIK : 0",
        # "Growong : 8") sebagaimana dicatat di LHP; "#N/A" dari impor lama
        # tidak ikut dicetak.
        "keterangan":       _ket_kayu(r.get("ket_kayu")),
    } for r in rows]

    # Penanda tangan kiri: dipilih dari master petugas (staff_id) atau diketik
    # sendiri (staff). Jabatannya ikut petugasnya, dan boleh ditimpa.
    pet_staff = _petugas_ttd(request.args.get("staff_id") or simpan.get("staff_id"))
    staff_nama = _ambil("staff", bawaan=simpan.get("staff_nama")
                        or (pet_staff or {}).get("nama"))
    staff_jabatan = _ambil("jabatan_staff", bawaan=simpan.get("jabatan_staff")
                           or (pet_staff or {}).get("jabatan"))
    ganis = _petugas_ttd(request.args.get("ttd_id") or simpan.get("ttd_id"))
    buf = buat_kayu_diterima_xlsx(info, baris, ganis, staff_nama, staff_jabatan,
                                  (pet_staff or {}).get("no_reg"))
    aman = no_skshhk.replace("/", "_").replace("\\", "_")
    return send_file(io.BytesIO(buf), as_attachment=True,
                     download_name=f"Daftar_Kayu_Diterima_{aman}.xlsx",
                     mimetype=XLSX_MIME)


# --- Penjualan Produk Olahan ------------------------------------------------

@bp_industri.route("/petugas-list", methods=["GET"])
@industri_required()
@singgah(detik=300)
def petugas_list():
    """Daftar petugas untuk dropdown TTD laporan (akun industri tak boleh /api/master)."""
    rows = query("""SELECT id, nama, jabatan, jenis, no_reg FROM m_petugas
                    WHERE COALESCE(status,'Aktif')='Aktif'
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
        return jsonify({"error": ramah(e)}), 404

    return send_file(io.BytesIO(data), as_attachment=True,
                     download_name=nama, mimetype=mime)


@bp_industri.route("/pembeli-list", methods=["GET"])
@industri_required()
@singgah(detik=300)
def pembeli_list():
    rows = query("""SELECT kode_pembeli, nama_pembeli FROM m_pembeli
                    WHERE status='Aktif' ORDER BY nama_pembeli""")
    return jsonify(rows)


@bp_industri.route("/penjualan-olahan/ringkasan", methods=["GET"])
@industri_required()
def penjualan_olahan_ringkasan():
    tpk = _tpk_arg()
    rows = query(f"""
        SELECT jenis_produksi AS jenis,
               COUNT(DISTINCT COALESCE(NULLIF(TRIM(no_dokumen),''), 'ID:' || id)) AS n,
               ROUND(COALESCE(SUM(volume_m3),0)::numeric,4)::float AS volume,
               ROUND(COALESCE(SUM(berat_ton),0)::numeric,4)::float AS berat,
               ROUND(COALESCE(SUM(nilai),0)::numeric,2)::float AS nilai
        FROM t_penjualan_olahan
        WHERE industri_nama=%s{" AND kode_tpk = %s" if tpk else ""} GROUP BY 1
    """, [INDUSTRI_NAMA] + ([tpk] if tpk else []))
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
    tpk = _tpk_arg()
    if tpk:
        where += " AND kode_tpk = %s"
        params.append(tpk)
    tgl_dari, tgl_ke = _rentang_arg()
    if tgl_dari:
        where += " AND tanggal >= %s"
        params.append(tgl_dari)
    if tgl_ke:
        where += " AND tanggal <= %s"
        params.append(tgl_ke)
    # Kunci gabung: nomor dokumen bila ada, selain itu id-nya sendiri supaya
    # penjualan tanpa nomor dokumen tidak ikut tergabung satu sama lain.
    kunci = "COALESCE(NULLIF(TRIM(p.no_dokumen),''), 'ID:' || p.id)"
    total = query(f"""SELECT COUNT(DISTINCT {kunci}) AS n
                      FROM t_penjualan_olahan p WHERE {where.replace('industri_nama','p.industri_nama').replace('jenis_produksi','p.jenis_produksi').replace('kode_tpk','p.kode_tpk')}""",
                  params, one=True)["n"]
    rows = query(f"""
        SELECT {kunci}                                   AS kunci,
               MIN(p.id)                                 AS id,
               ARRAY_AGG(p.id ORDER BY p.id)             AS ids,
               MAX(p.tanggal)                            AS tanggal,
               MIN(p.jenis_produksi)                     AS jenis_produksi,
               CASE WHEN COUNT(DISTINCT p.kelompok_jenis) = 1
                    THEN MIN(p.kelompok_jenis) END       AS kelompok_jenis,
               MIN(p.kode_pembeli)                       AS kode_pembeli,
               MIN(p.pembeli)                            AS pembeli,
               MAX(p.no_dokumen)                         AS no_dokumen,
               ROUND(SUM(p.volume_m3)::numeric,4)::float AS volume_m3,
               ROUND(SUM(p.berat_ton)::numeric,4)::float AS berat_ton,
               MAX(p.harga_satuan)::float                AS harga_satuan,
               ROUND(SUM(p.nilai)::numeric,2)::float     AS nilai,
               MIN(p.tujuan_bongkar)                     AS tujuan_bongkar,
               MIN(p.alamat_bongkar)                     AS alamat_bongkar,
               STRING_AGG(DISTINCT NULLIF(TRIM(p.keterangan),''), ' | ') AS keterangan,
               MIN(p.created_by)                         AS created_by,
               MIN(p.kode_tpk)                           AS kode_tpk,
               MAX(p.created_at)                         AS created_at,
               COUNT(*)::int                             AS jml_dokumen,
               (COUNT(*) + COALESCE(SUM((SELECT COUNT(*) FROM t_penjualan_olahan_item i
                                          WHERE i.penjualan_id = p.id)),0)
                - COUNT(*) FILTER (WHERE EXISTS (SELECT 1 FROM t_penjualan_olahan_item i
                                                  WHERE i.penjualan_id = p.id)))::int
                                                         AS jml_item
        FROM t_penjualan_olahan p
        WHERE {where.replace('industri_nama','p.industri_nama').replace('jenis_produksi','p.jenis_produksi').replace('kode_tpk','p.kode_tpk')}
        GROUP BY 1
        ORDER BY MAX(p.tanggal) DESC, MIN(p.id) DESC LIMIT %s OFFSET %s
    """, params + [per_page, (page-1)*per_page])
    return jsonify({"data": rows, "pagination": {
        "page": page, "per_page": per_page, "total": total,
        "total_pages": math.ceil(total/per_page) if total else 1}})


def _stok_produk_semua(tpk=None):
    """Stok produk olahan SELURUH jenis sekaligus: {jenis: {per_kelompok, total}}.

    Dipanggil sekali per layar. Versi per-jenis membuat dua kueri untuk tiap
    jenis produksi, dan dengan basis data yang jauh (tiap kueri 1-2 detik)
    itu saja sudah membuat ringkasan menunggu belasan detik.
    """
    prod = query("""
        SELECT p.jenis_produksi AS jenis, COALESCE(h.kelompok_jenis,'-') AS kel,
               COALESCE(SUM(h.volume_olahan_m3),0)::float AS v
        FROM t_produksi_hasil h JOIN t_produksi p ON p.id = h.produksi_id
        WHERE h.industri_nama=%s AND p.industri_nama=%s
          AND (%s::text IS NULL OR p.kode_tpk = %s)
        GROUP BY 1,2""", [INDUSTRI_NAMA, INDUSTRI_NAMA, tpk, tpk]) or []
    sold = query("""
        SELECT jenis, kel, COALESCE(SUM(v),0)::float AS v FROM (
            SELECT p.jenis_produksi AS jenis, COALESCE(i.kelompok_jenis,'-') AS kel,
                   i.volume_m3 AS v
            FROM t_penjualan_olahan_item i
            JOIN t_penjualan_olahan p ON p.id = i.penjualan_id
            WHERE p.industri_nama=%s AND (%s::text IS NULL OR p.kode_tpk = %s)
            UNION ALL
            SELECT p.jenis_produksi, COALESCE(p.kelompok_jenis,'-'), p.volume_m3
            FROM t_penjualan_olahan p
            WHERE p.industri_nama=%s AND (%s::text IS NULL OR p.kode_tpk = %s)
              AND NOT EXISTS (SELECT 1 FROM t_penjualan_olahan_item i
                              WHERE i.penjualan_id = p.id)
        ) z GROUP BY 1,2""",
        [INDUSTRI_NAMA, tpk, tpk, INDUSTRI_NAMA, tpk, tpk]) or []

    hasil = {}
    for r in prod:
        d = hasil.setdefault(r["jenis"], {"prod": {}, "sold": {}})
        d["prod"][r["kel"]] = r["v"] or 0.0
    for r in sold:
        d = hasil.setdefault(r["jenis"], {"prod": {}, "sold": {}})
        d["sold"][r["kel"]] = r["v"] or 0.0

    out = {}
    for jenis in JENIS_PRODUKSI:
        d = hasil.get(jenis, {"prod": {}, "sold": {}})
        pmap, smap = d["prod"], d["sold"]
        out[jenis] = {
            "per_kelompok": {k: round(v - smap.get(k, 0.0), 4)
                             for k, v in pmap.items() if k != "-"},
            "total": round(sum(pmap.values()) - sum(smap.values()), 4),
        }
    return out


def _stok_produk_detail(jenis, tpk=None):
    """Stok produk olahan (diproduksi − terjual) untuk satu jenis_produksi.
    Return {"per_kelompok": {kel: stok}, "total": float}.
    Penjualan tanpa kelompok (NULL) dikurangkan dari TOTAL saja."""
    prod = query("""
        SELECT COALESCE(h.kelompok_jenis,'-') AS kel,
               COALESCE(SUM(h.volume_olahan_m3),0)::float AS v
        FROM t_produksi_hasil h JOIN t_produksi p ON p.id = h.produksi_id
        WHERE h.industri_nama=%s AND p.jenis_produksi=%s AND p.industri_nama=%s
          AND (%s::text IS NULL OR p.kode_tpk = %s)
        GROUP BY 1""", [INDUSTRI_NAMA, jenis, INDUSTRI_NAMA, tpk, tpk]) or []
    # Penjualan yang punya rincian set ukuran dihitung dari rinciannya, karena
    # kelompok jenisnya ada di sana; kepala dokumennya sengaja dikosongkan bila
    # memuat lebih dari satu kelompok. Penjualan lama tanpa rincian tetap
    # dihitung dari kepala dokumen.
    sold = query("""
        SELECT kel, COALESCE(SUM(v),0)::float AS v FROM (
            SELECT COALESCE(i.kelompok_jenis,'-') AS kel, i.volume_m3 AS v
            FROM t_penjualan_olahan_item i
            JOIN t_penjualan_olahan p ON p.id = i.penjualan_id
            WHERE p.industri_nama=%s AND p.jenis_produksi=%s
              AND (%s::text IS NULL OR p.kode_tpk = %s)
            UNION ALL
            SELECT COALESCE(p.kelompok_jenis,'-'), p.volume_m3
            FROM t_penjualan_olahan p
            WHERE p.industri_nama=%s AND p.jenis_produksi=%s
              AND (%s::text IS NULL OR p.kode_tpk = %s)
              AND NOT EXISTS (SELECT 1 FROM t_penjualan_olahan_item i
                              WHERE i.penjualan_id = p.id)
        ) z GROUP BY 1""",
        [INDUSTRI_NAMA, jenis, tpk, tpk, INDUSTRI_NAMA, jenis, tpk, tpk]) or []
    pmap = {r["kel"]: r["v"] or 0.0 for r in prod}
    smap = {r["kel"]: r["v"] or 0.0 for r in sold}
    per = {k: round(v - smap.get(k, 0.0), 4) for k, v in pmap.items() if k != "-"}
    total = round(sum(pmap.values()) - sum(smap.values()), 4)
    return {"per_kelompok": per, "total": total}


@bp_industri.route("/stok-produk", methods=["GET"])
@industri_required()
@singgah(detik=20)
def stok_produk():
    """Stok produk olahan siap jual, per jenis + kelompok (untuk form penjualan)."""
    return jsonify(_stok_produk_semua(_tpk_arg()))


def _item_jual(raw, jenis):
    """Rapikan daftar set ukuran penjualan.

    Volume gergajian dihitung dari dimensi bila tidak diisi manual, memakai
    rumus yang sama dengan hasil produksi: (T/100) x (L/100) x P x keping.
    Kembalikan (daftar, pesan_galat); daftar kosong berarti memakai bentuk lama.
    """
    if not isinstance(raw, list) or not raw:
        return [], None

    keluar = []
    for no, r in enumerate(raw or [], 1):
        if not isinstance(r, dict):
            continue
        kel    = _kelompok(r.get("kelompok_jenis"))
        tebal  = _num(r.get("tebal_cm"))
        lebar  = _num(r.get("lebar_cm"))
        pjg    = _num(r.get("panjang_m"))
        keping = _num(r.get("jumlah_keping"))
        vol    = _num(r.get("volume_m3"))

        if jenis == "gergajian" and not vol:
            if not all((tebal, lebar, pjg, keping)):
                return [], (f"Set ukuran ke-{no}: isi tebal, lebar, panjang, dan "
                            "keping, atau isi volumenya langsung")
            vol = (tebal / 100) * (lebar / 100) * pjg * keping
        if not vol or vol <= 0:
            return [], f"Set ukuran ke-{no}: volume harus lebih dari 0"

        keluar.append({
            "kelompok_jenis": kel,
            "jenis_kayu": (str(r.get("jenis_kayu") or "").strip() or None),
            "tebal_cm": tebal, "lebar_cm": lebar, "panjang_m": pjg,
            "jumlah_keping": int(keping) if keping else None,
            "volume_m3": round(vol, 4),
            "berat_ton": _num(r.get("berat_ton")),
            "no_po_ko": (str(r.get("no_po_ko") or "").strip() or None),
            "keterangan": (str(r.get("keterangan") or "").strip() or None),
        })
    return keluar, None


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

    harga = _num(d.get("harga_satuan"))

    # Bentuk baru: beberapa set ukuran dalam satu dokumen. Bentuk lama (satu
    # kelompok + satu volume) tetap diterima supaya data & alat lama tak rusak.
    items, galat = _item_jual(d.get("items"), jenis)
    if galat:
        return jsonify({"error": galat}), 400

    if items:
        vol   = round(sum(i["volume_m3"] for i in items), 4)
        berat = sum(i["berat_ton"] or 0 for i in items) or None
        kelompok = {i["kelompok_jenis"] for i in items}
        # kelompok pada header hanya diisi bila seluruh set ukurannya sama,
        # supaya laporan lama yang membaca kolom itu tidak salah baca
        kel = kelompok.pop() if len(kelompok) == 1 else None
    else:
        kel   = _kelompok(d.get("kelompok_jenis"))
        vol   = _num(d.get("volume_m3")) or 0.0
        berat = _num(d.get("berat_ton"))
    if vol <= 0:
        return jsonify({"error": "Volume jual harus > 0"}), 400

    # Soft-check stok: diproduksi − terjual ≥ volume.
    # Penjualan tanpa kelompok ("- Semua -") dicek terhadap stok TOTAL jenis tsb.
    # Pesan error menyertakan rincian per kelompok agar mudah dipahami operator.
    tpk_jual = _tpk_pilih(d.get("kode_tpk"), jenis)
    rincian = _stok_produk_detail(jenis, tpk_jual)
    if items:
        # tiap kelompok diperiksa terhadap stoknya sendiri; set ukuran tanpa
        # kelompok diperiksa terhadap stok total jenis tersebut
        per_kel = {}
        for i in items:
            per_kel[i["kelompok_jenis"]] = round(
                per_kel.get(i["kelompok_jenis"], 0.0) + i["volume_m3"], 4)
        for k, v in per_kel.items():
            tersedia = rincian["per_kelompok"].get(k, 0.0) if k else rincian["total"]
            if v > tersedia + 1e-6:
                nama = k or jenis
                return jsonify({"error": (
                    f"Stok {nama} tidak cukup — tersedia {tersedia:,.4f} m³, "
                    f"diminta {v:,.4f} m³."
                )}), 400
    elif kel:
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
             keterangan, created_by, kode_tpk)
        VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s) RETURNING id
    """, [INDUSTRI_NAMA, tanggal, jenis, kel, kode, pb["nama_pembeli"],
          (d.get("no_dokumen") or "").strip() or None,
          (d.get("no_dkds") or "").strip() or None, vol, berat, harga, nilai,
          (d.get("tujuan_bongkar") or "").strip() or None,
          (d.get("alamat_bongkar") or "").strip() or None,
          (d.get("alat_angkut") or "").strip() or None,
          (d.get("jenis_kendaraan") or "").strip() or None,
          (d.get("keterangan") or "").strip() or None, user.get("username"),
          tpk_jual])

    for i in items:
        execute("""INSERT INTO t_penjualan_olahan_item
                    (penjualan_id, industri_nama, kelompok_jenis, jenis_kayu,
                     tebal_cm, lebar_cm, panjang_m, jumlah_keping,
                     volume_m3, berat_ton, no_po_ko, keterangan)
                   VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)""",
                [row["id"], INDUSTRI_NAMA, i["kelompok_jenis"], i["jenis_kayu"],
                 i["tebal_cm"], i["lebar_cm"], i["panjang_m"], i["jumlah_keping"],
                 i["volume_m3"], i["berat_ton"], i["no_po_ko"], i["keterangan"]])

    return jsonify({"ok": True, "id": row["id"], "nilai": nilai,
                    "volume_m3": vol, "item": len(items)}), 201


@bp_industri.route("/penjualan-olahan/<int:sid>", methods=["GET"])
@industri_required()
def penjualan_olahan_detail(sid):
    """Header penjualan beserta seluruh set ukurannya."""
    head = query("""
        SELECT id, tanggal, jenis_produksi, kelompok_jenis, kode_pembeli, pembeli,
               no_dokumen, no_dkds, volume_m3::float AS volume_m3,
               berat_ton::float AS berat_ton, harga_satuan::float AS harga_satuan,
               nilai::float AS nilai, tujuan_bongkar, alamat_bongkar,
               alat_angkut, jenis_kendaraan, keterangan, created_by, created_at,
               kode_tpk
        FROM t_penjualan_olahan WHERE id=%s AND industri_nama=%s
    """, [sid, INDUSTRI_NAMA], one=True)
    if not head:
        return jsonify({"error": "Penjualan tidak ditemukan"}), 404

    # Satu nomor dokumen bisa tercatat pada beberapa baris (data lama: satu
    # baris per kelompok jenis). Semuanya ditarik lalu ditampilkan menyatu.
    no_dok = (head.get("no_dokumen") or "").strip()
    if no_dok:
        saudara = query("""
            SELECT id, tanggal, kelompok_jenis, volume_m3::float AS volume_m3,
                   berat_ton::float AS berat_ton, harga_satuan::float AS harga_satuan,
                   nilai::float AS nilai, keterangan
            FROM t_penjualan_olahan
            WHERE industri_nama=%s AND TRIM(no_dokumen)=%s
            ORDER BY id
        """, [INDUSTRI_NAMA, no_dok]) or [head]
    else:
        saudara = [head]

    ids = [r["id"] for r in saudara]
    ph = ",".join(["%s"] * len(ids))
    items = query(f"""
        SELECT id, penjualan_id, kelompok_jenis, jenis_kayu,
               tebal_cm::float AS tebal_cm, lebar_cm::float AS lebar_cm,
               panjang_m::float AS panjang_m, jumlah_keping,
               volume_m3::float AS volume_m3, berat_ton::float AS berat_ton,
               no_po_ko, keterangan
        FROM t_penjualan_olahan_item
        WHERE penjualan_id IN ({ph}) ORDER BY penjualan_id, id
    """, ids) or []

    # Baris lama tanpa rincian tetap tampil sebagai satu set ukuran, supaya
    # pemisahan per kelompok jenis tetap terbaca.
    berincian = {i["penjualan_id"] for i in items}
    for r in saudara:
        if r["id"] not in berincian and (r.get("volume_m3") or 0) > 0:
            items.append({
                "id": None, "penjualan_id": r["id"],
                "kelompok_jenis": r.get("kelompok_jenis"),
                "jenis_kayu": None, "tebal_cm": None, "lebar_cm": None,
                "panjang_m": None, "jumlah_keping": None,
                "volume_m3": r.get("volume_m3"), "berat_ton": r.get("berat_ton"),
                "no_po_ko": None, "keterangan": r.get("keterangan"),
                "tanpa_rincian": True,
            })

    # Ringkasan per kelompok jenis
    per_kelompok = {}
    for i in items:
        k = i.get("kelompok_jenis") or "(tanpa kelompok)"
        g = per_kelompok.setdefault(k, {"kelompok_jenis": k, "volume_m3": 0.0,
                                        "berat_ton": 0.0, "jml": 0})
        g["volume_m3"] = round(g["volume_m3"] + (i.get("volume_m3") or 0), 4)
        g["berat_ton"] = round(g["berat_ton"] + (i.get("berat_ton") or 0), 4)
        g["jml"] += 1

    if len(saudara) > 1:
        head = dict(head)
        head["volume_m3"] = round(sum(r.get("volume_m3") or 0 for r in saudara), 4)
        head["berat_ton"] = round(sum(r.get("berat_ton") or 0 for r in saudara), 4) or None
        head["nilai"] = round(sum(r.get("nilai") or 0 for r in saudara), 2) or None
        kel = {r.get("kelompok_jenis") for r in saudara}
        head["kelompok_jenis"] = kel.pop() if len(kel) == 1 else None

    return jsonify({"header": head, "items": items,
                    "per_kelompok": sorted(per_kelompok.values(),
                                           key=lambda x: x["kelompok_jenis"]),
                    "ids": ids, "jml_dokumen": len(saudara)})


# --- DKDS Kayu Olahan (dokumen tersendiri; mengurangi stok produksi) ---------

@bp_industri.route("/dkds", methods=["GET"])
@industri_required()
def dkds_list():
    from services.dkds_service import list_dkds
    return jsonify(list_dkds(request.args.get("tahun"), request.args.get("bulan"),
                             _tpk_arg()))


@bp_industri.route("/dkds/stok", methods=["GET"])
@industri_required()
def dkds_stok():
    """Stok produk olahan siap kirim (produksi - DKDS keluar)."""
    from services.dkds_service import stok_olahan
    return jsonify(stok_olahan(tpk=_tpk_arg()))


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


def _cek_stok_dkds(items, exclude_dkds_id=None, tpk=None):
    """Pastikan volume DKDS tidak melebihi stok olahan di TPK asal pengiriman."""
    from services.dkds_service import stok_olahan, JENIS_LABEL
    butuh = {}
    for (jenis, kel, *_rest) in items:
        vol = _rest[5]
        butuh[(jenis, kel or "-")] = round(butuh.get((jenis, kel or "-"), 0.0) + vol, 4)
    stok = stok_olahan(tpk=tpk)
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
    # TPK asal: pilihan pengguna, atau bawaan menurut jenis produk pertama
    tpk_dkds = _tpk_pilih(d.get("kode_tpk"), items[0][0])
    err = _cek_stok_dkds(items, tpk=tpk_dkds)
    if err:
        return jsonify({"error": err}), 400

    user = get_current_user()
    with transaction() as conn:
        cur = conn.cursor()
        cur.execute("""
            INSERT INTO t_dkds (industri_nama, no_dkds, tanggal, penerima, tujuan,
                                alamat_tujuan, alat_angkut, jenis_kendaraan,
                                no_skshhk, keterangan, created_by, kode_tpk)
            VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s) RETURNING id
        """, [INDUSTRI_NAMA, no, tanggal,
              (d.get("penerima") or "").strip() or None,
              (d.get("tujuan") or "").strip() or None,
              (d.get("alamat_tujuan") or "").strip() or None,
              (d.get("alat_angkut") or "").strip() or None,
              (d.get("jenis_kendaraan") or "").strip() or None,
              (d.get("no_skshhk") or "").strip() or None,
              (d.get("keterangan") or "").strip() or None, user.get("username"),
              tpk_dkds])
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
    head = query("SELECT id, kode_tpk FROM t_dkds WHERE id=%s AND industri_nama=%s",
                 [did, INDUSTRI_NAMA], one=True)
    if not head:
        return jsonify({"error": "DKDS tidak ditemukan"}), 404
    tpk_dkds = _tpk_pilih(d.get("kode_tpk")) or head.get("kode_tpk")

    items, total = _dkds_items(d.get("items"))
    if items:
        err = _cek_stok_dkds(items, exclude_dkds_id=did, tpk=tpk_dkds)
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
    if _tpk_pilih(d.get("kode_tpk")):
        sets.append("kode_tpk=%s"); vals.append(tpk_dkds)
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
    return jsonify(hitung_mutasi_olahan(tahun, max(1, min(12, bulan)), _tpk_arg()))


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
    data = hitung_mutasi_olahan(tahun, max(1, min(12, bulan)), _tpk_arg())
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


# ══════════════════════════════════════════════════════════════════════════
# BAP Penjualan Kayu Olahan
#
# Berita acara serah terima untuk satu penjualan kayu olahan: rinciannya set
# ukuran yang dijual (t_penjualan_olahan_item), bukan batang kayu bulat. Header
# disimpan di t_berita_acara dengan jenis_ba 'BASTK_OLAHAN' dan satu baris
# t_ba_detail berkunci 'OLAHAN-<id penjualan>' — pola yang sama dipakai BAP
# kayu stapel ('STAPEL-<id>').
# ══════════════════════════════════════════════════════════════════════════

JENIS_BA_OLAHAN = "BASTK_OLAHAN"


def _kunci_olahan(penjualan_id) -> str:
    return f"OLAHAN-{int(penjualan_id)}"


def _penjualan_olahan(pid):
    """Satu penjualan olahan milik industri ini, lengkap dengan set ukurannya."""
    p = query("SELECT * FROM t_penjualan_olahan WHERE id=%s AND industri_nama=%s",
              (pid, INDUSTRI_NAMA), one=True)
    if not p:
        return None, []
    item = query("""SELECT kelompok_jenis, jenis_kayu, tebal_cm, lebar_cm, panjang_m,
                           jumlah_keping, volume_m3, berat_ton, no_po_ko, keterangan
                    FROM t_penjualan_olahan_item
                    WHERE penjualan_id=%s AND industri_nama=%s
                    ORDER BY id""", (pid, INDUSTRI_NAMA))
    return p, item


def _bap_olahan(id_ba):
    """BAP olahan + penjualannya; None bila bukan milik industri ini."""
    ba = query("""SELECT b.*, d.id_kayu
                  FROM t_berita_acara b
                  JOIN t_ba_detail d ON d.id_ba = b.id
                  WHERE b.no_ba=%s AND b.jenis_ba=%s AND d.id_kayu LIKE 'OLAHAN-%%'""",
               (id_ba, JENIS_BA_OLAHAN), one=True)
    if not ba:
        return None, None, []
    pid = int(str(ba["id_kayu"]).split("-", 1)[1])
    p, item = _penjualan_olahan(pid)
    if not p:
        return None, None, []        # penjualannya bukan milik industri ini
    return ba, p, item


@bp_industri.route("/bap-olahan", methods=["GET"])
@industri_required()
def bap_olahan_list():
    tpk = _tpk_arg()
    w_tpk = " AND o.kode_tpk = %s" if tpk else ""
    rows = query(f"""
        SELECT b.no_ba AS id_ba, b.nomor_ba, b.tanggal_ba, b.perihal, b.status,
               b.pihak_pertama, b.jabatan_pertama, b.pihak_kedua,
               b.petugas_industri, b.ganis_pkgr, b.no_reg_ganis_pkgr,
               b.tujuan_pembeli AS tujuan_bongkar, b.alamat_pembeli AS alamat_bongkar,
               b.no_kontrak,
               b.total_batang AS jumlah_keping,
               b.total_volume AS volume_m3, b.created_at, b.created_by,
               o.id AS penjualan_id, o.no_dokumen, o.pembeli, o.jenis_produksi,
               o.tanggal AS tanggal_jual, o.tujuan_bongkar, o.kode_tpk
        FROM t_berita_acara b
        JOIN t_ba_detail d ON d.id_ba = b.id AND d.id_kayu LIKE 'OLAHAN-%%'
        JOIN t_penjualan_olahan o
          ON o.id = CAST(SUBSTRING(d.id_kayu FROM 8) AS INTEGER)
        WHERE b.jenis_ba = %s AND o.industri_nama = %s{w_tpk}
        ORDER BY b.tanggal_ba DESC, b.created_at DESC
    """, [JENIS_BA_OLAHAN, INDUSTRI_NAMA] + ([tpk] if tpk else []))
    return jsonify(rows)


@bp_industri.route("/bap-olahan/penjualan-tersedia", methods=["GET"])
@industri_required()
def bap_olahan_penjualan():
    """Penjualan kayu olahan beserta tanda sudah punya BAP atau belum."""
    tpk = _tpk_arg()
    w_tpk = " AND o.kode_tpk = %s" if tpk else ""
    rows = query(f"""
        SELECT o.id, o.tanggal, o.no_dokumen, o.pembeli, o.jenis_produksi,
               o.kelompok_jenis, o.tujuan_bongkar, o.kode_tpk,
               ROUND(COALESCE(o.volume_m3,0)::numeric,4)::float AS volume_m3,
               (SELECT COALESCE(SUM(i.jumlah_keping),0)::int
                  FROM t_penjualan_olahan_item i WHERE i.penjualan_id = o.id) AS keping,
               EXISTS (SELECT 1 FROM t_ba_detail d JOIN t_berita_acara b ON b.id = d.id_ba
                       WHERE d.id_kayu = 'OLAHAN-' || o.id AND b.jenis_ba = %s) AS ada_bap
        FROM t_penjualan_olahan o
        WHERE o.industri_nama = %s{w_tpk}
        ORDER BY o.tanggal DESC, o.id DESC
        LIMIT 300
    """, [JENIS_BA_OLAHAN, INDUSTRI_NAMA] + ([tpk] if tpk else []))
    return jsonify(rows)


@bp_industri.route("/bap-olahan", methods=["POST"])
@industri_required()
def bap_olahan_buat():
    d = request.get_json() or {}
    for f, lbl in (("penjualan_id", "Penjualan olahan"), ("nomor_urut", "Nomor urut"),
                   ("tanggal_ba", "Tanggal"), ("pihak_pertama", "Diserahkan oleh"),
                   ("pihak_kedua", "Diterima oleh")):
        if not d.get(f):
            return jsonify({"error": f"{lbl} wajib diisi"}), 400
    try:
        pid = int(d["penjualan_id"])
    except (TypeError, ValueError):
        return jsonify({"error": "Penjualan olahan tidak valid"}), 400

    p, item = _penjualan_olahan(pid)
    if not p:
        return jsonify({"error": "Penjualan olahan tidak ditemukan"}), 404

    try:
        tgl_obj = datetime.date.fromisoformat(str(d["tanggal_ba"])[:10])
    except ValueError:
        return jsonify({"error": "Tanggal tidak valid"}), 400

    from services.bap_olahan_docx import nomor_bap_olahan

    urut = str(d["nomor_urut"]).strip()
    no_ba = f"{urut}-BAO-{tgl_obj.strftime('%d%m%Y')}"
    # Nomor memakai singkatan produk: 08/BASTKG/PBPHH-ITCIKU/0110/2026 untuk
    # serah terima dan 08/BAPKG/... untuk pengukuran bersama.
    nomor_ba = d.get("nomor_ba") or nomor_bap_olahan(
        urut, tgl_obj, p.get("jenis_produksi"), awalan="BAST")

    if query("SELECT 1 FROM t_berita_acara WHERE no_ba=%s", (no_ba,), one=True):
        return jsonify({"error": f"Nomor urut {urut} sudah dipakai pada tanggal itu"}), 400
    if query("""SELECT 1 FROM t_ba_detail d JOIN t_berita_acara b ON b.id=d.id_ba
                WHERE d.id_kayu=%s AND b.jenis_ba=%s""",
             (_kunci_olahan(pid), JENIS_BA_OLAHAN), one=True):
        return jsonify({"error": "Penjualan ini sudah punya BAP"}), 400

    keping = sum(int(x.get("jumlah_keping") or 0) for x in item)
    volume = round(float(p.get("volume_m3") or 0), 4)
    perihal = (f"Serah Terima Kayu Olahan - {p.get('no_dokumen') or '-'} - "
               f"{p.get('pembeli') or '-'}")

    with transaction() as conn:
        cur = conn.cursor()
        cur.execute("""
            INSERT INTO t_berita_acara
                (no_ba, nomor_ba, tanggal_ba, jenis_ba, perihal, pihak_pertama,
                 pihak_kedua, total_batang, total_volume, kode_tpk, petugas_p2lhp,
                 keterangan, status, created_by, alamat_pembeli, lokasi_bongkar,
                 tujuan_pembeli, jabatan_pertama, petugas_industri, ganis_pkgr,
                 no_reg_ganis_pkgr, no_kontrak)
            VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,'Draft',%s,%s,%s,%s,%s,%s,%s,%s,%s)
            RETURNING id
        """, (no_ba, nomor_ba, tgl_obj, JENIS_BA_OLAHAN, perihal,
              d["pihak_pertama"], d["pihak_kedua"], keping, volume,
              p.get("kode_tpk"), (d.get("petugas_industri") or "").strip() or None,
              (d.get("no_reg_ganisph") or "").strip() or None,
              get_current_user()["id"],
              d.get("alamat_bongkar") or p.get("alamat_bongkar"),
              d.get("tujuan_bongkar") or p.get("tujuan_bongkar"),
              p.get("pembeli"),
              (d.get("jabatan_pertama") or "").strip() or None,
              (d.get("petugas_industri") or "").strip() or None,
              (d.get("ganis_pkgr") or "").strip() or None,
              (d.get("no_reg_ganis_pkgr") or "").strip() or None,
              (d.get("no_kontrak") or "").strip() or None))
        ba_id = cur.fetchone()[0]
        cur.execute("INSERT INTO t_ba_detail(id_ba,id_kayu,volume_m3,keterangan) "
                    "VALUES (%s,%s,%s,%s)",
                    (ba_id, _kunci_olahan(pid), volume, d.get("keterangan")))

    return jsonify({"ok": True, "id_ba": no_ba, "nomor_ba": nomor_ba,
                    "jumlah_keping": keping, "volume_m3": volume}), 201


@bp_industri.route("/bap-olahan/<id_ba>", methods=["GET"])
@industri_required()
def bap_olahan_detail(id_ba):
    ba, p, item = _bap_olahan(id_ba)
    if not ba:
        return jsonify({"error": "BAP tidak ditemukan"}), 404
    return jsonify({"ba": {k: v for k, v in ba.items() if k != "id_kayu"},
                    "penjualan": p, "item": item})


@bp_industri.route("/bap-olahan/<id_ba>", methods=["PUT"])
@industri_required()
def bap_olahan_sunting(id_ba):
    """Sunting BAP kayu olahan berstatus Draft.

    Nomor dokumen dibentuk ulang bila nomor urut atau tanggalnya diganti; isi
    rincian produk tetap mengikuti penjualannya, tidak disunting di sini.
    """
    from services.bap_olahan_docx import nomor_bap_olahan

    ba, p, _ = _bap_olahan(id_ba)
    if not ba:
        return jsonify({"error": "BAP tidak ditemukan"}), 404
    if ba["status"] != "Draft":
        return jsonify({"error": "Hanya BAP berstatus Draft yang bisa disunting"}), 400

    d = request.get_json() or {}

    def teks(f, lama):
        return ((str(d[f]).strip() or None) if f in d else lama)

    tgl = str(d.get("tanggal_ba") or ba["tanggal_ba"])[:10]
    try:
        tgl_obj = datetime.date.fromisoformat(tgl)
    except ValueError:
        return jsonify({"error": "Tanggal tidak valid"}), 400

    urut_lama = str(ba["no_ba"]).split("-BAO-")[0]
    urut = str(d.get("nomor_urut") or urut_lama).strip()
    no_ba_baru = f"{urut}-BAO-{tgl_obj.strftime('%d%m%Y')}"
    if no_ba_baru != ba["no_ba"] and query(
            "SELECT 1 FROM t_berita_acara WHERE no_ba=%s AND id<>%s",
            (no_ba_baru, ba["id"]), one=True):
        return jsonify({"error": f"Nomor urut {urut} sudah dipakai pada tanggal itu"}), 400
    nomor_ba = (ba["nomor_ba"] if no_ba_baru == ba["no_ba"]
                else nomor_bap_olahan(urut, tgl_obj, p.get("jenis_produksi"), awalan="BAST"))

    execute("""
        UPDATE t_berita_acara SET
            no_ba=%s, nomor_ba=%s, tanggal_ba=%s, pihak_pertama=%s, jabatan_pertama=%s,
            pihak_kedua=%s, petugas_industri=%s, petugas_p2lhp=%s, ganis_pkgr=%s,
            no_reg_ganis_pkgr=%s, tujuan_pembeli=%s, alamat_pembeli=%s, no_kontrak=%s
        WHERE id=%s
    """, (no_ba_baru, nomor_ba, tgl_obj,
          teks("pihak_pertama", ba["pihak_pertama"]),
          teks("jabatan_pertama", ba.get("jabatan_pertama")),
          teks("pihak_kedua", ba["pihak_kedua"]),
          teks("petugas_industri", ba.get("petugas_industri")),
          teks("petugas_industri", ba.get("petugas_p2lhp")),
          teks("ganis_pkgr", ba.get("ganis_pkgr")),
          teks("no_reg_ganis_pkgr", ba.get("no_reg_ganis_pkgr")),
          teks("tujuan_bongkar", ba.get("tujuan_pembeli")),
          teks("alamat_bongkar", ba.get("alamat_pembeli")),
          teks("no_kontrak", ba.get("no_kontrak")),
          ba["id"]))
    return jsonify({"ok": True, "id_ba": no_ba_baru, "nomor_ba": nomor_ba})


@bp_industri.route("/bap-olahan/<id_ba>", methods=["DELETE"])
@industri_required()
def bap_olahan_hapus(id_ba):
    ba, p, _ = _bap_olahan(id_ba)
    if not ba:
        return jsonify({"error": "BAP tidak ditemukan"}), 404
    if ba["status"] != "Draft":
        return jsonify({"error": "Hanya BAP berstatus Draft yang bisa dihapus"}), 400
    with transaction() as conn:
        cur = conn.cursor()
        cur.execute("DELETE FROM t_ba_detail WHERE id_ba=%s", (ba["id"],))
        cur.execute("DELETE FROM t_berita_acara WHERE id=%s", (ba["id"],))
    return jsonify({"ok": True})


def _data_dokumen_bap_olahan(ba, p, item):
    from services.bap_olahan_docx import nomor_bap_olahan
    tpk = query("SELECT nama_tpk FROM m_tpk WHERE kode_tpk=%s",
                (p.get("kode_tpk"),), one=True) if p.get("kode_tpk") else None
    no_po = next((x.get("no_po_ko") for x in item if x.get("no_po_ko")), None)
    return {
        "no_ba":          ba["no_ba"],
        "nomor_ba":       ba.get("nomor_ba") or ba["no_ba"],
        "tanggal_ba":     str(ba["tanggal_ba"]),
        "jenis_produksi": p.get("jenis_produksi"),
        "no_dokumen":     p.get("no_dokumen"),
        "no_po_ko":       ba.get("no_kontrak") or no_po,
        "pembeli":        p.get("pembeli"),
        "tujuan_bongkar": ba.get("tujuan_pembeli") or p.get("tujuan_bongkar"),
        "alamat_bongkar": ba.get("alamat_pembeli") or p.get("alamat_bongkar"),
        "kode_tpk":       p.get("kode_tpk"),
        "nama_tpk":       tpk["nama_tpk"] if tpk else None,
        "pihak_pertama":  ba.get("pihak_pertama"),
        "jabatan_pertama": ba.get("jabatan_pertama"),
        "pihak_kedua":    ba.get("pihak_kedua"),
        "petugas_industri": ba.get("petugas_industri"),
        "ganis_pkgr":     ba.get("ganis_pkgr"),
        "no_reg_ganis_pkgr": ba.get("no_reg_ganis_pkgr") or ba.get("keterangan"),
        "nomor_bapb":     nomor_bap_olahan(
            str(ba["no_ba"]).split("-BAO-")[0], ba["tanggal_ba"],
            p.get("jenis_produksi"), awalan="BAP"),
        "item":           [dict(x) for x in item],
    }


DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"


@bp_industri.route("/bap-olahan/<id_ba>/download", methods=["GET"])
@industri_required()
def bap_olahan_download(id_ba):
    """Berita Acara Serah Terima Kayu Olahan (.docx)."""
    from services.bap_olahan_docx import render_bast_olahan
    ba, p, item = _bap_olahan(id_ba)
    if not ba:
        return jsonify({"error": "BAP tidak ditemukan"}), 404
    buf = render_bast_olahan(_data_dokumen_bap_olahan(ba, p, item))
    nomor = str(ba["no_ba"]).split("-BAO-")[0]
    return send_file(
        io.BytesIO(buf), as_attachment=True,
        download_name=f"No. {nomor} - Berita Acara Serah Terima Kayu Olahan.docx",
        mimetype=DOCX_MIME)


@bp_industri.route("/bap-olahan/<id_ba>/bapb", methods=["GET"])
@industri_required()
def bap_olahan_bapb(id_ba):
    """Berita Acara Pengukuran Bersama Produk Kayu Olahan (.docx)."""
    from services.bap_olahan_docx import render_bapb_olahan
    ba, p, item = _bap_olahan(id_ba)
    if not ba:
        return jsonify({"error": "BAP tidak ditemukan"}), 404
    buf = render_bapb_olahan(_data_dokumen_bap_olahan(ba, p, item))
    nomor = str(ba["no_ba"]).split("-BAO-")[0]
    return send_file(
        io.BytesIO(buf), as_attachment=True,
        download_name=f"No. {nomor} - Berita Acara Pengukuran Bersama Kayu Olahan.docx",
        mimetype=DOCX_MIME)


@bp_industri.route("/bap-olahan/<id_ba>/preview", methods=["GET"])
@industri_required()
def bap_olahan_preview(id_ba):
    """Satu halaman pratinjau berisi KEDUA dokumen (BAST + BAPB).

    Tombol unduhnya ada di dalam halaman pratinjau, mengikuti pola laporan lain.
    """
    from services.bap_olahan_docx import render_bast_olahan, render_bapb_olahan
    from services.cetak_html_service import buat_halaman

    ba, p, item = _bap_olahan(id_ba)
    if not ba:
        return jsonify({"error": "BAP tidak ditemukan"}), 404
    data = _data_dokumen_bap_olahan(ba, p, item)
    dok = [("Berita Acara Serah Terima.docx", render_bast_olahan(data)),
           ("Berita Acara Pengukuran Bersama.docx", render_bapb_olahan(data))]
    unduhan = [
        ("Unduh BAST", f"/api/industri/bap-olahan/{id_ba}/download"),
        ("Unduh BAPB", f"/api/industri/bap-olahan/{id_ba}/bapb"),
    ]
    html = buat_halaman(dok, judul=f"BAP {data['nomor_ba']}", unduhan=unduhan)
    return html, 200, {"Content-Type": "text/html; charset=utf-8"}


@bp_industri.route("/kontrak-list", methods=["GET"])
@industri_required()
def industri_kontrak_list():
    """No. kontrak/PO dari master untuk sebuah pembeli.

    Sumber utama master PO pelanggan (`m_customer_po`, dicocokkan ke nama
    pembeli tanpa memperhatikan tanda baca). Nomor Po.KO yang pernah dipakai di
    data produksi/penjualan olahan ikut ditawarkan sebagai pilihan tambahan.
    """
    pembeli = (request.args.get("pembeli") or "").strip()
    rows = []
    if pembeli:
        rows = query("""
            SELECT po.no_po_kontrak AS no_kontrak, po.status, po.tgl_mulai, po.tgl_berakhir,
                   c.nama_customer AS pemilik
            FROM m_customer_po po
            JOIN m_customer c ON c.id = po.id_customer
            WHERE UPPER(REGEXP_REPLACE(c.nama_customer,'[^A-Za-z0-9]','','g'))
                = UPPER(REGEXP_REPLACE(%s,'[^A-Za-z0-9]','','g'))
            ORDER BY po.tgl_mulai DESC NULLS LAST
        """, (pembeli,))
    dipakai = query("""
        SELECT DISTINCT i.no_po_ko AS no_kontrak
        FROM t_penjualan_olahan_item i
        WHERE i.industri_nama = %s AND COALESCE(TRIM(i.no_po_ko),'') <> ''
        ORDER BY 1
    """, (INDUSTRI_NAMA,))
    ada = {r["no_kontrak"] for r in rows}
    rows += [{"no_kontrak": r["no_kontrak"], "status": None, "tgl_mulai": None,
              "tgl_berakhir": None, "pemilik": "dipakai di data olahan"}
             for r in dipakai if r["no_kontrak"] not in ada]
    return jsonify(rows)


@bp_industri.route("/petugas", methods=["GET"])
@industri_required()
def industri_petugas():
    """Daftar petugas untuk penandatangan BAP (pimpinan & GANISPH)."""
    rows = query("""SELECT id, nama, jabatan, jenis, no_reg FROM m_petugas
                    WHERE COALESCE(status,'Aktif')='Aktif'
                    ORDER BY jenis, nama""")
    return jsonify(rows)
