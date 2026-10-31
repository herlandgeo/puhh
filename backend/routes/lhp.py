"""
routes/lhp.py - LHP (Laporan Hasil Produksi)
Bisa input manual ATAU generate dari data LHC (t_lhc_pengukuran)
"""
import logging
import math, csv, io, datetime, json
from flask import Blueprint, jsonify, request, Response, send_file
from utils.galat import ramah
from flask_jwt_extended import jwt_required, get_jwt, get_jwt_identity
import psycopg2.extras
from database import query, execute, execute_returning, transaction
from utils.auth_helper import role_required, edit_required
from utils.diameter import sql_kelas_expr, KELAS_ORDER
from utils.urutan import sql_urut_blok, sql_urut_sortimen_lhp
import openpyxl
from openpyxl.styles import Font, PatternFill, Alignment
from services.excel_print import seragamkan_font

bp_lhp = Blueprint("lhp", __name__, url_prefix="/api/lhp")
logger = logging.getLogger(__name__)

KELOMPOK_VALID = {"Meranti", "RC"}
SORT_COLS = {"id_kayu","jenis","kode_blok","volume_m3","diameter_rata_cm",
             "created_at","status_baris","kelompok_jenis"}

def hitung_volume(d_cm, panjang):
    r = (d_cm / 100) / 2
    return round(math.pi * r * r * panjang, 2)

def validasi(d, partial=False):
    errs = []
    if not partial:
        for f,lbl in [("id_kayu","ID Kayu"),("jenis","Jenis"),
                      ("kelompok_jenis","Kelompok"),
                      ("panjang_m","Panjang"),("diameter_rata_cm","Diameter")]:
            if not d.get(f): errs.append(f"{lbl} wajib diisi")
    if d.get("kelompok_jenis") and d["kelompok_jenis"] not in KELOMPOK_VALID:
        errs.append("Kelompok harus: Meranti atau RC")
    for f in ["panjang_m","diameter_rata_cm","diameter_pangkal_cm",
              "diameter_ujung_cm","volume_m3"]:
        if d.get(f) is not None:
            try:
                if float(d[f]) < 0: errs.append(f"{f} tidak boleh negatif")
            except: errs.append(f"{f} harus angka")
    return errs

def audit(tabel, rid, aksi, lama, baru, uid):
    try:
        execute("INSERT INTO audit_log(tabel,record_id,aksi,data_lama,data_baru,user_id) VALUES(%s,%s,%s,%s,%s,%s)",
                (tabel, str(rid), aksi,
                 json.dumps(lama) if lama else None,
                 json.dumps(baru)  if baru  else None, uid))
    except Exception:
        logger.error("Gagal insert audit_log tabel=%s rid=%s aksi=%s", tabel, rid, aksi, exc_info=True)


# ═══════════════════════════════════════════════════════
# LIST
# ═══════════════════════════════════════════════════════
def _kelas_diameter_terpilih(raw):
    """'10-19 cm,40-49 cm' -> ['10-19 cm', '40-49 cm'] (hanya kelas yang sah)."""
    if not raw:
        return []
    pilih = [x.strip() for x in str(raw).split(",") if x.strip()]
    return [k for k in pilih if k in KELAS_ORDER]


def _peta_kontraktor():
    """id_kayu -> nama kontraktor, diambil dari t_lhc_pengukuran.

    Kontraktor tidak pernah terisi di t_lhp_batang; sumber sebenarnya adalah
    pengukuran (kolom kontraktor). Dipakai untuk mengisi kolom Kontraktor pada
    export Excel agar sama dengan rekap Stok Kayu per kontraktor.
    """
    rows = query("""
        SELECT id_lhp_kayu, MAX(TRIM(kontraktor)) AS kontraktor
        FROM t_lhc_pengukuran
        WHERE id_lhp_kayu IS NOT NULL
          AND COALESCE(NULLIF(TRIM(kontraktor),''),'') <> ''
        GROUP BY id_lhp_kayu
    """) or []
    return {r["id_lhp_kayu"]: r["kontraktor"] for r in rows}


@bp_lhp.route("", methods=["GET"])
@jwt_required()
def list_lhp():
    page     = max(1, int(request.args.get("page", 1)))
    per_page = min(200, max(10, int(request.args.get("per_page", 50))))
    search   = request.args.get("q","").strip()
    blok     = request.args.get("blok","")
    jenis    = request.args.get("jenis","")
    kelompok = request.args.get("kelompok","")
    kel_d    = request.args.get("kelompok_diameter","")
    status     = request.args.get("status","AKTIF")
    sort_by    = request.args.get("sort","id_kayu")
    sort_dir   = "DESC" if request.args.get("dir","asc").lower()=="desc" else "ASC"
    tgl_dari   = request.args.get("tgl_dari","")
    tgl_sampai = request.args.get("tgl_sampai","")

    if sort_by not in SORT_COLS: sort_by = "id_kayu"

    where, params = ["1=1"], []
    if search:
        where.append("(id_kayu ILIKE %s OR jenis ILIKE %s OR petak ILIKE %s)")
        like = f"%{search}%"; params += [like,like,like]
    if blok:     where.append("kode_blok=%s");        params.append(blok)
    if jenis:    where.append("jenis ILIKE %s");       params.append(f"%{jenis}%")
    if kelompok: where.append("kelompok_jenis=%s");    params.append(kelompok)
    if kel_d:
        # boleh beberapa kelas dipisah koma; kelas diderive dari diameter asli
        _kl = _kelas_diameter_terpilih(kel_d)
        if _kl:
            _ph = ",".join(["%s"] * len(_kl))
            where.append(f"({sql_kelas_expr('diameter_rata_cm')}) IN ({_ph})")
            params.extend(_kl)
    if status and status != "semua":
        where.append("status_baris=%s"); params.append(status.upper())
    if tgl_dari:   where.append("tanggal_lhp>=%s"); params.append(tgl_dari)
    if tgl_sampai: where.append("tanggal_lhp<=%s"); params.append(tgl_sampai)

    w = " AND ".join(where)
    total = query(f"SELECT COUNT(*) AS n FROM t_lhp_batang WHERE {w}", params, one=True)["n"]
    if sort_by == 'id_kayu':
        order_clause = f"lpad(regexp_replace(id_kayu, '[^0-9]', '', 'g') || '0', 10, '0') {sort_dir}, id_kayu {sort_dir}"
    else:
        order_clause = f"{sort_by} {sort_dir}"

    rows  = query(f"""
        SELECT id_kayu, id_barcode, tahun_produksi, kode_blok, petak,
               jenis, kelompok_jenis, no_pohon, panjang_m,
               diameter_pangkal_cm, diameter_ujung_cm, diameter_rata_cm,
               volume_m3, gr, pct_gr, vol_gr, kelompok_diameter,
               sortimen, kontraktor, status_baris, keterangan,
               no_lhp, tanggal_lhp, sumber_pengukuran_id,
               created_at, updated_at
        FROM t_lhp_batang WHERE {w}
        ORDER BY {order_clause}
        LIMIT %s OFFSET %s
    """, params + [per_page, (page-1)*per_page])

    return jsonify({
        "data": rows,
        "pagination": {
            "page": page, "per_page": per_page,
            "total": total,
            "total_pages": math.ceil(total/per_page) if total else 1,
        },
    })


# ═══════════════════════════════════════════════════════
# STATISTIK
# ═══════════════════════════════════════════════════════
@bp_lhp.route("/stats", methods=["GET"])
@jwt_required()
def stats_lhp():
    blok = request.args.get("blok","")
    w    = "WHERE kode_blok=%s" if blok else ""
    p    = [blok] if blok else []

    s = query(f"""
        SELECT
            COUNT(*) AS total_batang,
            ROUND(SUM(volume_m3)::numeric, 2)  AS total_volume,
            COUNT(*) FILTER(WHERE status_baris='AKTIF')    AS stok_batang,
            ROUND(SUM(volume_m3) FILTER(WHERE status_baris='AKTIF')::numeric, 2) AS stok_volume,
            COUNT(*) FILTER(WHERE status_baris='TERJUAL')  AS terjual_batang,
            ROUND(SUM(volume_m3) FILTER(WHERE status_baris='TERJUAL')::numeric, 2) AS terjual_volume,
            COUNT(*) FILTER(WHERE sumber_pengukuran_id IS NOT NULL) AS dari_lhc,
            ROUND(AVG(diameter_rata_cm)::numeric,1) AS rata_diameter
        FROM t_lhp_batang {w}
    """, p, one=True)

    per_blok = query(f"""
        SELECT kode_blok AS blok,
               COUNT(*) AS batang, ROUND(SUM(volume_m3)::numeric, 2) AS volume,
               COUNT(*) FILTER(WHERE status_baris='AKTIF')   AS stok,
               COUNT(*) FILTER(WHERE status_baris='TERJUAL') AS terjual
        FROM t_lhp_batang {w} GROUP BY kode_blok ORDER BY {sql_urut_blok("kode_blok")}
    """, p)

    per_kel = query(f"""
        SELECT kelompok_jenis, COUNT(*) AS batang,
               ROUND(SUM(volume_m3)::numeric, 2) AS volume
        FROM t_lhp_batang {w} GROUP BY kelompok_jenis
    """, p)

    per_diam = query(f"""
        SELECT kelompok_diameter,
               COUNT(*) AS batang, ROUND(SUM(volume_m3)::numeric, 2) AS volume
        FROM t_lhp_batang {w} GROUP BY kelompok_diameter
        ORDER BY CASE kelompok_diameter
            WHEN '10-19 cm' THEN 1 WHEN '20-29 cm' THEN 2
            WHEN '30-39 cm' THEN 3 WHEN '40-49 cm' THEN 4
            WHEN '50-59 cm' THEN 5 WHEN '60 cm Up' THEN 6
            ELSE 7 END
    """, p)

    return jsonify({"summary":s,"per_blok":per_blok,"per_kelompok":per_kel,"per_diameter":per_diam})


# ═══════════════════════════════════════════════════════
# STOK KAYU - dihitung dari LHP + Bucking
# ═══════════════════════════════════════════════════════
@bp_lhp.route("/stok", methods=["GET"])
@jwt_required()
def stok_kayu():
    blok     = request.args.get("blok","")
    kelompok = request.args.get("kelompok","")
    kel_d    = request.args.get("kelompok_diameter","")   # boleh dipisah koma
    kel_list = _kelas_diameter_terpilih(kel_d)
    no_lhp   = request.args.get("no_lhp","")
    bulan    = request.args.get("bulan","")        # format YYYY-MM
    tgl_dari = request.args.get("tgl_dari","")
    tgl_sampai = request.args.get("tgl_sampai","")
    page_b   = max(1, int(request.args.get("page_b", 1)))
    page_p   = max(1, int(request.args.get("page_p", 1)))
    per_page = 50

    # ── filter batang utuh (LHP AKTIF) ──────────────────
    # Dua bentuk dibangun sekaligus dengan urutan parameter yang sama:
    #   wb_str   -> tanpa alias, untuk query yang hanya menyentuh t_lhp_batang
    #   wb_l_str -> beralias "l.", WAJIB untuk query yang JOIN t_lhc_pengukuran
    #               (19 nama kolom sama di kedua tabel; tanpa alias -> AmbiguousColumn)
    wb,  pb = ["status_baris='AKTIF'"], []
    wb_l    = ["l.status_baris='AKTIF'"]

    def _fb(tanpa_alias, dengan_alias, nilai=None):
        wb.append(tanpa_alias)
        wb_l.append(dengan_alias)
        if nilai is not None:
            pb.append(nilai)

    if blok:      _fb("kode_blok=%s",      "l.kode_blok=%s",      blok)
    if kelompok:  _fb("kelompok_jenis=%s", "l.kelompok_jenis=%s", kelompok)
    if kel_list:
        # Kelas diameter diderive dari diameter_rata_cm (kolom kelompok_diameter
        # bisa basi bila diameter pernah disunting) - sama dengan rekap di bawah.
        # Boleh lebih dari satu kelas (checkbox) -> IN (...).
        ph = ",".join(["%s"] * len(kel_list))
        wb.append(f"({sql_kelas_expr('diameter_rata_cm')}) IN ({ph})")
        wb_l.append(f"({sql_kelas_expr('l.diameter_rata_cm')}) IN ({ph})")
        pb.extend(kel_list)
    if no_lhp:    _fb("no_lhp=%s",         "l.no_lhp=%s",         no_lhp)
    if bulan:     _fb("TO_CHAR(tanggal_lhp,'YYYY-MM')=%s",
                      "TO_CHAR(l.tanggal_lhp,'YYYY-MM')=%s", bulan)
    if tgl_dari:  _fb("tanggal_lhp>=%s",   "l.tanggal_lhp>=%s",   tgl_dari)
    if tgl_sampai:_fb("tanggal_lhp<=%s",   "l.tanggal_lhp<=%s",   tgl_sampai)
    wb_str   = " AND ".join(wb)
    wb_l_str = " AND ".join(wb_l)

    # ── filter potongan bucking (status AKTIF) ──────────
    wp, pp = ["b.status='AKTIF'"], []
    if blok:      wp.append("l.kode_blok=%s");                     pp.append(blok)
    if kelompok:  wp.append("l.kelompok_jenis=%s");                pp.append(kelompok)
    if kel_list:
        # Potongan memakai diameter potongan itu sendiri, tetap lewat helper
        # yang sama agar batas kelas tidak ditulis ulang di sini.
        ph = ",".join(["%s"] * len(kel_list))
        wp.append(f"({sql_kelas_expr('b.diameter_rata_cm')}) IN ({ph})")
        pp.extend(kel_list)
    if no_lhp:    wp.append("l.no_lhp=%s");                        pp.append(no_lhp)
    if bulan:     wp.append("TO_CHAR(b.tanggal_bucking,'YYYY-MM')=%s"); pp.append(bulan)
    if tgl_dari:  wp.append("b.tanggal_bucking>=%s");              pp.append(tgl_dari)
    if tgl_sampai:wp.append("b.tanggal_bucking<=%s");              pp.append(tgl_sampai)
    wp_str = " AND ".join(wp)

    # ── Summary (cast ke float agar JSON tidak jadi string) ─
    sum_b = query(f"""
        SELECT COUNT(*) AS total_batang,
               COALESCE(SUM(volume_m3),0)::float AS total_volume
        FROM t_lhp_batang WHERE {wb_str}
    """, pb, one=True)

    sum_p = query(f"""
        SELECT COUNT(*) AS total_potongan,
               COALESCE(SUM(b.volume_m3),0)::float AS total_volume
        FROM t_bucking b
        LEFT JOIN t_lhp_batang l ON l.id_kayu=b.id_batang_induk
        WHERE {wp_str}
    """, pp, one=True)

    # ── Per kelompok jenis ───────────────────────────────
    per_jenis_b = query(f"""
        SELECT kelompok_jenis,
               COUNT(*) AS batang,
               ROUND(COALESCE(SUM(volume_m3),0)::numeric, 2)::float AS volume
        FROM t_lhp_batang WHERE {wb_str}
        GROUP BY kelompok_jenis ORDER BY kelompok_jenis
    """, pb)

    per_jenis_p = query(f"""
        SELECT l.kelompok_jenis,
               COUNT(*) AS potongan,
               ROUND(COALESCE(SUM(b.volume_m3),0)::numeric, 2)::float AS volume
        FROM t_bucking b
        LEFT JOIN t_lhp_batang l ON l.id_kayu=b.id_batang_induk
        WHERE {wp_str}
        GROUP BY l.kelompok_jenis ORDER BY l.kelompok_jenis
    """, pp)

    # ── Per blok (cast float agar tidak jadi Decimal string) ─
    per_blok = query(f"""
        SELECT x.kode_blok,
               COALESCE(m.nama_blok, x.kode_blok) AS nama_blok,
               SUM(CASE WHEN src='batang'   THEN batang ELSE 0 END)::int   AS batang_utuh,
               SUM(CASE WHEN src='batang'   THEN volume ELSE 0 END)::float AS vol_batang,
               SUM(CASE WHEN src='potongan' THEN batang ELSE 0 END)::int   AS potongan,
               SUM(CASE WHEN src='potongan' THEN volume ELSE 0 END)::float AS vol_potongan
        FROM (
            SELECT kode_blok, COUNT(*) AS batang,
                   COALESCE(SUM(volume_m3),0) AS volume, 'batang' AS src
            FROM t_lhp_batang WHERE {wb_str} GROUP BY kode_blok
            UNION ALL
            SELECT l.kode_blok, COUNT(*) AS batang,
                   COALESCE(SUM(b.volume_m3),0) AS volume, 'potongan' AS src
            FROM t_bucking b
            LEFT JOIN t_lhp_batang l ON l.id_kayu=b.id_batang_induk
            WHERE {wp_str} GROUP BY l.kode_blok
        ) x
        LEFT JOIN m_blok_rkt m ON m.kode_blok = x.kode_blok
        GROUP BY x.kode_blok, m.nama_blok
        ORDER BY {sql_urut_blok("x.kode_blok")}
    """, pb + pp)

    # ── Per kontraktor × blok × jenis ───────────────────────
    # Kontraktor diambil dari t_lhc_pengukuran via join id_lhp_kayu = id_kayu
    per_kontraktor = query(f"""
        SELECT
            kontraktor,
            x.kode_blok,
            COALESCE(m.nama_blok, x.kode_blok) AS nama_blok,
            kelompok_jenis,
            SUM(CASE WHEN src='batang'   THEN cnt ELSE 0 END)::int   AS batang_utuh,
            SUM(CASE WHEN src='batang'   THEN vol ELSE 0 END)::float AS vol_batang,
            SUM(CASE WHEN src='potongan' THEN cnt ELSE 0 END)::int   AS potongan,
            SUM(CASE WHEN src='potongan' THEN vol ELSE 0 END)::float AS vol_potongan
        FROM (
            SELECT
                COALESCE(NULLIF(TRIM(pk.kontraktor),''), '(Tidak dicatat)') AS kontraktor,
                l.kode_blok, l.kelompok_jenis,
                COUNT(*) AS cnt, COALESCE(SUM(l.volume_m3),0) AS vol, 'batang' AS src
            FROM t_lhp_batang l
            LEFT JOIN t_lhc_pengukuran pk ON pk.id_lhp_kayu = l.id_kayu
            WHERE {wb_l_str}
            GROUP BY COALESCE(NULLIF(TRIM(pk.kontraktor),''), '(Tidak dicatat)'), l.kode_blok, l.kelompok_jenis
            UNION ALL
            SELECT
                COALESCE(NULLIF(TRIM(pk.kontraktor),''), '(Tidak dicatat)') AS kontraktor,
                l.kode_blok, l.kelompok_jenis,
                COUNT(*) AS cnt, COALESCE(SUM(b.volume_m3),0) AS vol, 'potongan' AS src
            FROM t_bucking b
            LEFT JOIN t_lhp_batang l   ON l.id_kayu = b.id_batang_induk
            LEFT JOIN t_lhc_pengukuran pk ON pk.id_lhp_kayu = l.id_kayu
            WHERE {wp_str}
            GROUP BY COALESCE(NULLIF(TRIM(pk.kontraktor),''), '(Tidak dicatat)'), l.kode_blok, l.kelompok_jenis
        ) x
        LEFT JOIN m_blok_rkt m ON m.kode_blok = x.kode_blok
        GROUP BY kontraktor, x.kode_blok, m.nama_blok, kelompok_jenis
        ORDER BY kontraktor, {sql_urut_blok("x.kode_blok")}, kelompok_jenis
    """, pb + pp)

    # ── Per kontraktor x kelas diameter ─────────────────────
    # Kelas diameter DIDERIVE dari diameter_rata_cm (kolom kelompok_diameter bisa basi).
    # Potongan memakai diameter potongan, batang memakai diameter batang.
    per_kontraktor_diameter = query(f"""
        SELECT
            kontraktor,
            kelompok_jenis,
            kelas_diameter,
            SUM(CASE WHEN src='batang'   THEN cnt ELSE 0 END)::int   AS batang_utuh,
            SUM(CASE WHEN src='batang'   THEN vol ELSE 0 END)::float AS vol_batang,
            SUM(CASE WHEN src='potongan' THEN cnt ELSE 0 END)::int   AS potongan,
            SUM(CASE WHEN src='potongan' THEN vol ELSE 0 END)::float AS vol_potongan,
            SUM(cnt)::int   AS total_batang,
            SUM(vol)::float AS total_volume
        FROM (
            SELECT
                COALESCE(NULLIF(TRIM(pk.kontraktor),''), '(Tidak dicatat)') AS kontraktor,
                COALESCE(NULLIF(TRIM(l.kelompok_jenis),''), '-') AS kelompok_jenis,
                ({sql_kelas_expr('l.diameter_rata_cm')}) AS kelas_diameter,
                COUNT(*) AS cnt, COALESCE(SUM(l.volume_m3),0) AS vol, 'batang' AS src
            FROM t_lhp_batang l
            LEFT JOIN t_lhc_pengukuran pk ON pk.id_lhp_kayu = l.id_kayu
            WHERE {wb_l_str}
            GROUP BY 1, 2, 3
            UNION ALL
            SELECT
                COALESCE(NULLIF(TRIM(pk.kontraktor),''), '(Tidak dicatat)') AS kontraktor,
                COALESCE(NULLIF(TRIM(l.kelompok_jenis),''), '-') AS kelompok_jenis,
                ({sql_kelas_expr('b.diameter_rata_cm')}) AS kelas_diameter,
                COUNT(*) AS cnt, COALESCE(SUM(b.volume_m3),0) AS vol, 'potongan' AS src
            FROM t_bucking b
            LEFT JOIN t_lhp_batang l      ON l.id_kayu = b.id_batang_induk
            LEFT JOIN t_lhc_pengukuran pk ON pk.id_lhp_kayu = l.id_kayu
            WHERE {wp_str}
            GROUP BY 1, 2, 3
        ) x
        GROUP BY kontraktor, kelompok_jenis, kelas_diameter
        ORDER BY kontraktor, kelompok_jenis, kelas_diameter
    """, pb + pp)

    # ── Data rows ────────────────────────────────────────
    total_b = sum_b["total_batang"] or 0
    batang_rows = query(f"""
        SELECT id_kayu, jenis, kelompok_jenis, kode_blok, petak,
               no_lhp, tanggal_lhp, panjang_m, diameter_rata_cm,
               volume_m3, kelompok_diameter
        FROM t_lhp_batang WHERE {wb_str}
        ORDER BY kode_blok,
                 lpad(regexp_replace(id_kayu,'[^0-9]','','g')||'0',10,'0'), id_kayu
        LIMIT %s OFFSET %s
    """, pb + [per_page, (page_b-1)*per_page])

    total_p = sum_p["total_potongan"] or 0
    potongan_rows = query(f"""
        SELECT b.id_potongan, b.id_batang_induk, b.panjang_m,
               b.diameter_rata_cm, b.volume_m3, b.status, b.tanggal_bucking,
               l.jenis, l.kelompok_jenis, l.kode_blok, l.no_lhp, l.kelompok_diameter
        FROM t_bucking b
        LEFT JOIN t_lhp_batang l ON l.id_kayu=b.id_batang_induk
        WHERE {wp_str}
        ORDER BY b.id_batang_induk, b.no_urut_potongan
        LIMIT %s OFFSET %s
    """, pp + [per_page, (page_p-1)*per_page])

    # ── Per kelompok jenis × diameter (batang utuh + potongan) ──
    per_kelompok_diameter = query(f"""
        SELECT kelompok_jenis, kel_diam,
               SUM(CASE WHEN src='batang'   THEN cnt ELSE 0 END)::int   AS batang,
               ROUND(SUM(CASE WHEN src='batang'   THEN vol ELSE 0 END)::numeric, 2)::float AS vol_batang,
               SUM(CASE WHEN src='potongan' THEN cnt ELSE 0 END)::int   AS potongan,
               ROUND(SUM(CASE WHEN src='potongan' THEN vol ELSE 0 END)::numeric, 2)::float AS vol_potongan
        FROM (
            SELECT kelompok_jenis, kelompok_diameter AS kel_diam,
                   COUNT(*) AS cnt, COALESCE(SUM(volume_m3),0) AS vol, 'batang' AS src
            FROM t_lhp_batang WHERE {wb_str}
            GROUP BY kelompok_jenis, kelompok_diameter
            UNION ALL
            SELECT l.kelompok_jenis,
                   CASE WHEN b.diameter_rata_cm <= 19 THEN '10-19 cm'
                        WHEN b.diameter_rata_cm <= 29 THEN '20-29 cm'
                        WHEN b.diameter_rata_cm <= 39 THEN '30-39 cm'
                        WHEN b.diameter_rata_cm <= 49 THEN '40-49 cm'
                        WHEN b.diameter_rata_cm <= 59 THEN '50-59 cm'
                        ELSE '60 cm Up' END AS kel_diam,
                   COUNT(*) AS cnt, COALESCE(SUM(b.volume_m3),0) AS vol, 'potongan' AS src
            FROM t_bucking b
            LEFT JOIN t_lhp_batang l ON l.id_kayu = b.id_batang_induk
            WHERE {wp_str}
            GROUP BY l.kelompok_jenis,
                   CASE WHEN b.diameter_rata_cm <= 19 THEN '10-19 cm'
                        WHEN b.diameter_rata_cm <= 29 THEN '20-29 cm'
                        WHEN b.diameter_rata_cm <= 39 THEN '30-39 cm'
                        WHEN b.diameter_rata_cm <= 49 THEN '40-49 cm'
                        WHEN b.diameter_rata_cm <= 59 THEN '50-59 cm'
                        ELSE '60 cm Up' END
        ) x
        GROUP BY kelompok_jenis, kel_diam
        ORDER BY kelompok_jenis,
                 CASE kel_diam
                   WHEN '10-19 cm' THEN 1 WHEN '20-29 cm' THEN 2
                   WHEN '30-39 cm' THEN 3 WHEN '40-49 cm' THEN 4
                   WHEN '50-59 cm' THEN 5 WHEN '60 cm Up' THEN 6
                   ELSE 99 END
    """, pb + pp)

    # ── No LHP list (untuk dropdown filter) ─────────────
    no_lhp_list = query(f"""
        SELECT * FROM (
            SELECT DISTINCT no_lhp, tanggal_lhp FROM t_lhp_batang
            WHERE no_lhp IS NOT NULL
        ) x ORDER BY tanggal_lhp DESC NULLS LAST, {sql_urut_sortimen_lhp('no_lhp')}, no_lhp
    """)

    return jsonify({
        "summary": {
            "batang_utuh": sum_b,
            "potongan":    sum_p,
            "grand_total_batang": int(sum_b["total_batang"] or 0) + int(sum_p["total_potongan"] or 0),
            "grand_total_volume": float(sum_b["total_volume"] or 0) + float(sum_p["total_volume"] or 0),
        },
        "per_jenis_batang":        per_jenis_b,
        "per_jenis_potongan":      per_jenis_p,
        "per_kelompok_diameter":   per_kelompok_diameter,
        "per_blok":                per_blok,
        "per_kontraktor":          per_kontraktor,
        "per_kontraktor_diameter": per_kontraktor_diameter,
        "kelas_diameter_urut":     list(KELAS_ORDER),
        "batang":                  batang_rows,
        "potongan":                potongan_rows,
        "pagination": {
            "batang":   {"total": total_b, "total_pages": math.ceil(total_b/per_page) if total_b else 1, "page": page_b},
            "potongan": {"total": total_p, "total_pages": math.ceil(total_p/per_page) if total_p else 1, "page": page_p},
        },
        "no_lhp_list": no_lhp_list,
    })


# ═══════════════════════════════════════════════════════
# LHC → LHP: Preview data yang bisa di-LHP-kan
# ═══════════════════════════════════════════════════════
@bp_lhp.route("/lhc-pending", methods=["GET"])
@jwt_required()
def lhc_pending():
    """Ambil data LHC yang belum dibuatkan LHP (status_lhp = BELUM_LHP)"""
    blok   = request.args.get("blok","")
    petak  = request.args.get("petak","")
    page   = max(1, int(request.args.get("page",1)))
    per_page = min(500, max(10, int(request.args.get("per_page",100))))

    where, params = ["status_lhp='BELUM_LHP'"], []
    if blok:  where.append("kode_blok=%s");  params.append(blok)
    if petak: where.append("petak=%s");       params.append(petak)

    w     = "WHERE " + " AND ".join(where)
    total = query(f"SELECT COUNT(*) AS n FROM t_lhc_pengukuran {w}", params, one=True)["n"]
    rows  = query(f"""
        SELECT id, id_kayu, id_barcode, tanggal_pengukuran, kode_blok, petak,
               jenis, kelompok_jenis, no_pohon, panjang_m,
               diameter_pangkal_cm, diameter_ujung_cm, diameter_rata_cm,
               volume_m3, kelompok_diameter, keterangan, status_lhp
        FROM t_lhc_pengukuran {w}
        ORDER BY kode_blok, petak, no_pohon
        LIMIT %s OFFSET %s
    """, params + [per_page, (page-1)*per_page])

    # Ringkasan per blok
    summary = query(f"""
        SELECT kode_blok, petak,
               COUNT(*) AS batang,
               COALESCE(SUM(volume_m3),0) AS volume,
               COUNT(*) FILTER(WHERE status_lhp='BELUM_LHP') AS belum_lhp,
               COUNT(*) FILTER(WHERE status_lhp='SUDAH_LHP') AS sudah_lhp
        FROM t_lhc_pengukuran
        GROUP BY kode_blok, petak
        ORDER BY kode_blok, petak
    """)

    return jsonify({
        "data": rows, "total": total,
        "page": page, "per_page": per_page,
        "total_pages": math.ceil(total/per_page) if total else 1,
        "summary_blok": summary,
    })


# ═══════════════════════════════════════════════════════
# LHC → LHP: Generate LHP dari LHC (batch)
# ═══════════════════════════════════════════════════════
@bp_lhp.route("/generate-dari-lhc", methods=["POST"])
@jwt_required()
@role_required("operator")
def generate_dari_lhc():
    """
    Buat t_lhp_batang dari t_lhc_pengukuran yang dipilih.
    Body: {
      "lhc_ids": [1,2,3,...],         -- list id t_lhc_pengukuran
      "tahun_produksi": 2025,
      "kode_blok": "...",             -- opsional override
      "tpk_hutan": "TPK-HTN-KM88",
      "kontraktor": "...",
      "prefix_id": "A25",             -- prefix untuk auto-generate id_kayu
    }
    """
    d      = request.get_json() or {}
    uid    = int(get_jwt_identity())
    lhc_ids = d.get("lhc_ids", [])

    if not lhc_ids:
        return jsonify({"error": "lhc_ids tidak boleh kosong"}), 400
    if len(lhc_ids) > 500:
        return jsonify({"error": "Maksimum 500 batang per proses"}), 400

    tahun      = int(d.get("tahun_produksi", datetime.date.today().year))
    tpk_hutan  = d.get("tpk_hutan", "TPK-HTN-KM88")
    kontraktor = d.get("kontraktor", "")
    prefix     = d.get("prefix_id", f"A{str(tahun)[2:]}")

    # Ambil data LHC yang dipilih & belum jadi LHP
    placeholders = ",".join(["%s"] * len(lhc_ids))
    lhc_rows = query(f"""
        SELECT * FROM t_lhc_pengukuran
        WHERE id IN ({placeholders}) AND status_lhp='BELUM_LHP'
        ORDER BY kode_blok, petak, no_pohon
    """, lhc_ids)

    if not lhc_rows:
        return jsonify({"error": "Tidak ada data LHC valid (sudah jadi LHP atau tidak ditemukan)"}), 400

    inserted, errors = [], []
    now = datetime.datetime.now()

    # Seluruh batch diproses dalam satu transaksi.
    # SELECT FOR UPDATE pada baris prefix terakhir mencegah dua request
    # concurrent mengambil nomor urut yang sama.
    with transaction() as conn:
        cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)

        # Kunci advisory per prefix: FOR UPDATE di bawah tidak mengunci apa pun bila belum
        # ada baris berprefix itu, sehingga dua request bersamaan mengambil nomor yang sama.
        cur.execute("SELECT pg_advisory_xact_lock(hashtext(%s))", (prefix,))
        # Lock baris terakhir dengan prefix ini agar nomor urut diambil serial
        cur.execute(
            "SELECT id_kayu FROM t_lhp_batang WHERE id_kayu LIKE %s "
            "ORDER BY id_kayu DESC LIMIT 1 FOR UPDATE",
            (f"{prefix}%",)
        )
        last = cur.fetchone()
        nomor = 1
        if last:
            try: nomor = int(last["id_kayu"][len(prefix):]) + 1
            except Exception:
                logger.warning("Gagal parse suffix ID '%s', fallback nomor=1", last["id_kayu"], exc_info=True)

        for lhc in lhc_rows:
            # Pilih nomor yang benar-benar belum terpakai
            id_kayu = f"{prefix}{nomor:04d}"
            nomor  += 1
            cur.execute("SELECT 1 FROM t_lhp_batang WHERE id_kayu=%s", (id_kayu,))
            while cur.fetchone():
                id_kayu = f"{prefix}{nomor:04d}"
                nomor  += 1
                cur.execute("SELECT 1 FROM t_lhp_batang WHERE id_kayu=%s", (id_kayu,))

            d_rata  = float(lhc["diameter_rata_cm"] or 0)
            panjang = float(lhc["panjang_m"] or 0)
            volume  = float(lhc["volume_m3"] or 0) or hitung_volume(d_rata, panjang)

            # Savepoint per-item agar satu kegagalan tidak batalkan seluruh batch
            cur.execute("SAVEPOINT sp_lhc_item")
            try:
                cur.execute("""
                    INSERT INTO t_lhp_batang
                      (id_kayu, id_barcode, tahun_produksi, kode_blok, tahun_rkt,
                       tpk_hutan, petak, jenis, kelompok_jenis, no_pohon,
                       panjang_m, diameter_pangkal_cm, diameter_ujung_cm,
                       diameter_rata_cm, volume_m3, gr, pct_gr, vol_gr,
                       keterangan, sortimen, kontraktor,
                       status_baris, sumber_pengukuran_id, created_by)
                    VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,0,0,0,%s,'KB',%s,'AKTIF',%s,%s)
                """, (
                    id_kayu,
                    lhc.get("id_barcode"),
                    tahun,
                    lhc["kode_blok"],
                    str(tahun),
                    tpk_hutan,
                    lhc["petak"],
                    lhc["jenis"],
                    lhc["kelompok_jenis"],
                    lhc.get("no_pohon"),
                    panjang,
                    float(lhc.get("diameter_pangkal_cm") or 0),
                    float(lhc.get("diameter_ujung_cm")   or 0),
                    d_rata, volume,
                    lhc.get("keterangan"),
                    kontraktor,
                    lhc["id"], uid
                ))
                cur.execute("""
                    UPDATE t_lhc_pengukuran
                    SET status_lhp='SUDAH_LHP', id_lhp_kayu=%s, tgl_lhp=%s,
                        created_by_lhp=%s
                    WHERE id=%s
                """, (id_kayu, now, uid, lhc["id"]))
                cur.execute("RELEASE SAVEPOINT sp_lhc_item")
                inserted.append({"lhc_id": lhc["id"], "id_kayu": id_kayu, "jenis": lhc["jenis"]})

            except Exception as e:
                cur.execute("ROLLBACK TO SAVEPOINT sp_lhc_item")
                errors.append({"lhc_id": lhc["id"], "id_batang": lhc.get("id_kayu"), "error": ramah(e)})

    return jsonify({
        "ok":      len(errors) == 0,
        "berhasil": len(inserted),
        "gagal":    len(errors),
        "data":     inserted[:50],
        "errors":   errors[:10],
        "pesan":    f"{len(inserted)} batang LHP berhasil dibuat dari data LHC"
                    + (f", {len(errors)} gagal" if errors else ""),
    }), 201 if inserted else 400


# ═══════════════════════════════════════════════════════
# NEXT ID
# ═══════════════════════════════════════════════════════
@bp_lhp.route("/next-id", methods=["GET"])
@jwt_required()
def next_id():
    prefix = request.args.get("prefix","A").upper()
    last   = query("SELECT id_kayu FROM t_lhp_batang WHERE id_kayu LIKE %s ORDER BY id_kayu DESC LIMIT 1",
                   (f"{prefix}%",), one=True)
    n = 1
    if last:
        try: n = int(last["id_kayu"][len(prefix):])+1
        except Exception:
            logger.warning("Gagal parse suffix ID '%s' di next_id, fallback n=1", last["id_kayu"], exc_info=True)
    return jsonify({"next_id": f"{prefix}{n:04d}", "prefix": prefix, "nomor": n})


# ═══════════════════════════════════════════════════════
# DETAIL
# ═══════════════════════════════════════════════════════
@bp_lhp.route("/<id_kayu>", methods=["GET"])
@jwt_required()
def detail_lhp(id_kayu):
    batang = query("""
        SELECT l.*,
               p.no_skshhk, p.tanggal_skshhk, p.pembeli, p.volume_jual,
               s.aksi AS scan_terakhir, s.scan_at, s.kode_tpk,
               lhc.id_kayu AS lhc_id_batang, lhc.tanggal_pengukuran,
               lhc.kode_blok AS lhc_blok
        FROM t_lhp_batang l
        LEFT JOIN t_penjualan p ON p.id_kayu=l.id_kayu AND p.is_bucking=FALSE
        LEFT JOIN LATERAL(
            SELECT aksi,scan_at,kode_tpk FROM t_scan_log
            WHERE id_kayu=l.id_kayu ORDER BY id DESC LIMIT 1
        ) s ON TRUE
        LEFT JOIN t_lhc_pengukuran lhc ON lhc.id=l.sumber_pengukuran_id
        WHERE l.id_kayu=%s
    """, (id_kayu.upper(),), one=True)
    if not batang:
        return jsonify({"error": f"ID '{id_kayu}' tidak ditemukan"}), 404
    scans = query("SELECT aksi,kode_tpk,petugas,scan_at,wa_sent FROM t_scan_log WHERE id_kayu=%s ORDER BY id DESC LIMIT 10",
                  (id_kayu.upper(),))
    return jsonify({**batang, "riwayat_scan": scans})


# ═══════════════════════════════════════════════════════
# TAMBAH MANUAL
# ═══════════════════════════════════════════════════════
@bp_lhp.route("", methods=["POST"])
@jwt_required()
@role_required("operator")
def tambah_lhp():
    d   = request.get_json() or {}
    errs = validasi(d)
    if errs: return jsonify({"error":"Validasi gagal","detail":errs}), 400

    id_kayu = d["id_kayu"].strip().upper()
    if query("SELECT 1 FROM t_lhp_batang WHERE id_kayu=%s",(id_kayu,),one=True):
        return jsonify({"error":f"ID '{id_kayu}' sudah ada"}), 409

    d_rata  = float(d["diameter_rata_cm"])
    panjang = float(d["panjang_m"])
    volume  = float(d.get("volume_m3") or 0) or hitung_volume(d_rata, panjang)
    gr      = float(d.get("gr") or 0)
    pct_gr  = float(d.get("pct_gr") or 0)
    vol_gr  = round(volume*pct_gr/100, 2)
    uid     = int(get_jwt_identity())

    batang = execute_returning("""
        INSERT INTO t_lhp_batang(id_kayu,id_barcode,tahun_produksi,kode_blok,tahun_rkt,
            tpk_hutan,no_urut,petak,jenis,kelompok_jenis,no_pohon,panjang_m,
            diameter_pangkal_cm,diameter_ujung_cm,diameter_rata_cm,volume_m3,
            gr,pct_gr,vol_gr,keterangan,sortimen,kontraktor,no_skshhk_asal,
            status_baris,created_by)
        VALUES(%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,'AKTIF',%s)
        RETURNING id_kayu,jenis,kelompok_jenis,volume_m3,diameter_rata_cm,
                  kelompok_diameter,status_baris,created_at
    """, (id_kayu,d.get("id_barcode"),d.get("tahun_produksi",2024),
          d.get("kode_blok"),d.get("tahun_rkt"),d.get("tpk_hutan"),d.get("no_urut"),
          d.get("petak"),d["jenis"],d["kelompok_jenis"],d.get("no_pohon"),
          panjang,float(d.get("diameter_pangkal_cm") or 0),
          float(d.get("diameter_ujung_cm") or 0),d_rata,volume,gr,pct_gr,vol_gr,
          d.get("keterangan"),d.get("sortimen","KB"),d.get("kontraktor"),
          d.get("no_skshhk_asal"),uid))

    audit("t_lhp_batang",id_kayu,"INSERT",None,batang,uid)
    return jsonify({"ok":True,"batang":batang}), 201


# ═══════════════════════════════════════════════════════
# EDIT & VOID
# ═══════════════════════════════════════════════════════
@bp_lhp.route("/<id_kayu>", methods=["PUT"])
@jwt_required()
@edit_required()
def edit_lhp(id_kayu):
    id_kayu  = id_kayu.upper()
    d        = request.get_json() or {}
    existing = query("SELECT * FROM t_lhp_batang WHERE id_kayu=%s",(id_kayu,),one=True)
    if not existing: return jsonify({"error":"ID tidak ditemukan"}), 404
    if existing["status_baris"]=="TERJUAL":
        if get_jwt().get("role") not in ("admin","superadmin"):
            return jsonify({"error":"Batang sudah terjual, butuh role admin"}), 403
    errs = validasi(d, partial=True)
    if errs: return jsonify({"error":"Validasi gagal","detail":errs}), 400
    if "diameter_rata_cm" in d or "panjang_m" in d:
        if "volume_m3" not in d:
            d["volume_m3"] = hitung_volume(
                float(d.get("diameter_rata_cm", existing["diameter_rata_cm"])),
                float(d.get("panjang_m",        existing["panjang_m"])))
    if "pct_gr" in d or "volume_m3" in d:
        vol = float(d.get("volume_m3", existing["volume_m3"]))
        pct = float(d.get("pct_gr",    existing["pct_gr"] or 0))
        d["vol_gr"] = round(vol*pct/100, 2)
    editable = ["jenis","kelompok_jenis","petak","kode_blok","tahun_rkt","panjang_m",
                "diameter_pangkal_cm","diameter_ujung_cm","diameter_rata_cm",
                "volume_m3","gr","pct_gr","vol_gr","keterangan","sortimen",
                "kontraktor","tpk_hutan","no_urut","no_pohon","id_barcode","tahun_produksi"]
    sets, vals = [], []
    for f in editable:
        if f in d: sets.append(f"{f}=%s"); vals.append(d[f])
    if not sets: return jsonify({"error":"Tidak ada field yang diubah"}), 400
    vals.append(id_kayu)
    execute(f"UPDATE t_lhp_batang SET {','.join(sets)}, updated_at=NOW() WHERE id_kayu=%s", vals)
    updated = query("SELECT * FROM t_lhp_batang WHERE id_kayu=%s",(id_kayu,),one=True)
    audit("t_lhp_batang",id_kayu,"UPDATE",existing,updated,int(get_jwt_identity()))
    return jsonify({"ok":True,"batang":updated})


@bp_lhp.route("/<id_kayu>", methods=["DELETE"])
@jwt_required()
@edit_required()
def void_lhp(id_kayu):
    id_kayu  = id_kayu.upper()
    existing = query("SELECT * FROM t_lhp_batang WHERE id_kayu=%s",(id_kayu,),one=True)
    if not existing: return jsonify({"error":"ID tidak ditemukan"}), 404
    if existing["status_baris"]=="TERJUAL":
        return jsonify({"error":"Batang sudah terjual, tidak bisa dihapus"}), 400
    alasan = (request.get_json() or {}).get("alasan","")
    execute("""UPDATE t_lhp_batang SET status_baris='VOID',
               keterangan=COALESCE(keterangan,'')||' [VOID: '||%s||']',
               updated_at=NOW() WHERE id_kayu=%s""", (alasan, id_kayu))
    # Kalau dari LHC, kembalikan status LHC ke BELUM_LHP
    if existing.get("sumber_pengukuran_id"):
        execute("""UPDATE t_lhc_pengukuran
                   SET status_lhp='BELUM_LHP', id_lhp_kayu=NULL, tgl_lhp=NULL
                   WHERE id=%s""", (existing["sumber_pengukuran_id"],))
    audit("t_lhp_batang",id_kayu,"DELETE",existing,{"status":"VOID"},int(get_jwt_identity()))
    return jsonify({"ok":True,"pesan":f"Batang {id_kayu} di-void"})


# ═══════════════════════════════════════════════════════
# EXPORT EXCEL - DATA LHP
# ═══════════════════════════════════════════════════════
@bp_lhp.route("/export", methods=["GET"])
@jwt_required()
def export_lhp():
    from openpyxl.styles import Border, Side

    search     = request.args.get("q","").strip()
    blok       = request.args.get("blok","")
    kelompok   = request.args.get("kelompok","")
    status     = request.args.get("status","AKTIF")
    tgl_dari   = request.args.get("tgl_dari","")
    tgl_sampai = request.args.get("tgl_sampai","")

    where, params = ["1=1"], []
    if search:
        where.append("(id_kayu ILIKE %s OR jenis ILIKE %s OR petak ILIKE %s)")
        like = f"%{search}%"; params += [like, like, like]
    if blok:     where.append("kode_blok=%s");     params.append(blok)
    if kelompok: where.append("kelompok_jenis=%s"); params.append(kelompok)
    if status and status != "semua":
        where.append("status_baris=%s"); params.append(status.upper())
    if tgl_dari:   where.append("tanggal_lhp>=%s"); params.append(tgl_dari)
    if tgl_sampai: where.append("tanggal_lhp<=%s"); params.append(tgl_sampai)

    rows = query(f"""
        SELECT id_kayu, id_barcode, tahun_produksi, kode_blok, petak,
               jenis, kelompok_jenis, no_pohon, panjang_m,
               diameter_pangkal_cm, diameter_ujung_cm, diameter_rata_cm,
               volume_m3, gr, pct_gr, vol_gr, kelompok_diameter,
               sortimen, kontraktor, no_lhp, tanggal_lhp,
               status_baris, keterangan, created_at
        FROM t_lhp_batang WHERE {" AND ".join(where)}
        ORDER BY kode_blok,
                 lpad(regexp_replace(id_kayu,'[^0-9]','','g')||'0',10,'0'), id_kayu
    """, params)

    peta_ktr = _peta_kontraktor()
    for r in rows:
        if not (r.get("kontraktor") or "").strip():
            r["kontraktor"] = peta_ktr.get(r.get("id_kayu"), "")

    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "Data LHP"

    H_FILL  = PatternFill("solid", fgColor="1E3A5F")
    H_FONT  = Font(name="DIN Light", color="FFFFFF", bold=True, size=10)
    C_ALIGN = Alignment(horizontal="center", vertical="center", wrap_text=True)
    thin    = Border(
        left=Side(style="thin"), right=Side(style="thin"),
        top=Side(style="thin"),  bottom=Side(style="thin")
    )

    filter_parts = []
    if tgl_dari:   filter_parts.append(f"Dari: {tgl_dari}")
    if tgl_sampai: filter_parts.append(f"Sampai: {tgl_sampai}")
    if status and status != "semua": filter_parts.append(f"Status: {status.upper()}")
    if kelompok:   filter_parts.append(f"Kelompok: {kelompok}")
    if blok:       filter_parts.append(f"Blok: {blok}")
    info_str = "  |  ".join(filter_parts) if filter_parts else "Semua data"

    ws.cell(row=1, column=1, value="DATA LHP - SIPUHH").font = Font(name="DIN Light", bold=True, size=12, color="1E3A5F")
    ws.cell(row=2, column=1, value=f"Dicetak: {datetime.date.today().strftime('%d-%m-%Y')}  |  Filter: {info_str}").font = Font(name="DIN Light", size=9, italic=True, color="666666")
    ws.cell(row=3, column=1, value=f"Total: {len(rows)} batang").font = Font(name="DIN Light", size=9, color="444444")
    for r in range(1, 4):
        ws.merge_cells(f"A{r}:X{r}")
    ws.row_dimensions[1].height = 20

    headers = [
        "No", "ID Batang", "ID Barcode", "Tahun", "Blok", "Petak",
        "Jenis", "Kel. Jenis", "No. Pohon",
        "Panjang (m)", "D.Pangkal (cm)", "D.Ujung (cm)", "D.Rata (cm)",
        "Volume (m³)", "GR", "%GR", "Vol GR",
        "Kel. Diameter", "Sortimen", "Kontraktor",
        "No. LHP", "Tgl LHP", "Status", "Keterangan",
    ]
    for col, h in enumerate(headers, 1):
        cell = ws.cell(row=5, column=col, value=h)
        cell.fill = H_FILL; cell.font = H_FONT
        cell.alignment = C_ALIGN; cell.border = thin
    ws.row_dimensions[5].height = 28

    STATUS_FILL = {
        "AKTIF":     PatternFill("solid", fgColor="DCFCE7"),
        "TERJUAL":   PatternFill("solid", fgColor="DBEAFE"),
        "DIBUCKING": PatternFill("solid", fgColor="FEF9C3"),
        "VOID":      PatternFill("solid", fgColor="FEE2E2"),
    }

    for i, r in enumerate(rows, 1):
        blok_val = r.get("kode_blok") or ""  # blok ditulis utuh sesuai Master Blok RKT
        vals = [
            i, r.get("id_kayu"), r.get("id_barcode") or "",
            r.get("tahun_produksi"), blok_val, r.get("petak") or "",
            r.get("jenis") or "", r.get("kelompok_jenis") or "", r.get("no_pohon") or "",
            r.get("panjang_m"), r.get("diameter_pangkal_cm"), r.get("diameter_ujung_cm"),
            r.get("diameter_rata_cm"), r.get("volume_m3"),
            r.get("gr"), r.get("pct_gr"), r.get("vol_gr"),
            r.get("kelompok_diameter") or "", r.get("sortimen") or "", r.get("kontraktor") or "",
            r.get("no_lhp") or "", str(r.get("tanggal_lhp") or ""),
            r.get("status_baris") or "", r.get("keterangan") or "",
        ]
        rn = i + 5
        for col, v in enumerate(vals, 1):
            cell = ws.cell(row=rn, column=col, value=v)
            cell.border = thin
            if col in (10, 11, 12, 13, 14, 15, 16, 17):
                cell.alignment = Alignment(horizontal="right")
            elif col in (1, 4, 9, 23):
                cell.alignment = Alignment(horizontal="center")
        st = r.get("status_baris")
        if st in STATUS_FILL:
            ws.cell(row=rn, column=23).fill = STATUS_FILL[st]
            ws.cell(row=rn, column=23).alignment = Alignment(horizontal="center")
        ws.cell(row=rn, column=2).font = Font(name="DIN Light", bold=True, size=9, color="0A7566")
        ws.cell(row=rn, column=14).font = Font(name="DIN Light", bold=True, size=9)

    # Total
    tr = len(rows) + 6
    ws.cell(row=tr, column=1, value="TOTAL").font = Font(name="DIN Light", bold=True, size=9)
    # total volume berupa rumus supaya ikut berubah bila angka disunting
    ws.cell(row=tr, column=14,
            value=(f"=SUM(N6:N{tr - 1})" if rows else 0)).font = Font(name="DIN Light", bold=True, size=9)
    for c in range(1, len(headers)+1):
        ws.cell(row=tr, column=c).fill = PatternFill("solid", fgColor="E0F2F1")
        ws.cell(row=tr, column=c).border = thin

    col_widths = [5,16,18,7,24,8,18,12,10,11,13,11,11,12,8,7,10,14,10,16,16,13,12,22]
    for ci, cw in enumerate(col_widths, 1):
        ws.column_dimensions[ws.cell(row=5,column=ci).column_letter].width = cw
    ws.freeze_panes = "A6"

    seragamkan_font(wb)          # semua sel memakai DIN Light
    buf = io.BytesIO()
    wb.save(buf); buf.seek(0)
    fname = f"PUHH_Data_LHP_{datetime.date.today().strftime('%Y%m%d')}.xlsx"
    return send_file(buf,
                     mimetype="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                     as_attachment=True, download_name=fname)


# ═══════════════════════════════════════════════════════
# EXPORT EXCEL - STOK KAYU (Batang + Potongan)
# ═══════════════════════════════════════════════════════
@bp_lhp.route("/export-stok", methods=["GET"])
@jwt_required()
def export_stok():
    from openpyxl.styles import Border, Side

    blok       = request.args.get("blok","")
    kelompok   = request.args.get("kelompok","")
    kel_d      = request.args.get("kelompok_diameter","")   # boleh dipisah koma
    kel_list   = _kelas_diameter_terpilih(kel_d)
    no_lhp     = request.args.get("no_lhp","")
    bulan      = request.args.get("bulan","")
    tgl_dari   = request.args.get("tgl_dari","")
    tgl_sampai = request.args.get("tgl_sampai","")

    # Batang utuh filter
    wb_c, pb = ["status_baris='AKTIF'"], []
    if blok:     wb_c.append("kode_blok=%s");                    pb.append(blok)
    if kelompok: wb_c.append("kelompok_jenis=%s");               pb.append(kelompok)
    if kel_list:
        ph = ",".join(["%s"] * len(kel_list))
        wb_c.append(f"({sql_kelas_expr('diameter_rata_cm')}) IN ({ph})")
        pb.extend(kel_list)
    if no_lhp:   wb_c.append("no_lhp=%s");                      pb.append(no_lhp)
    if bulan:    wb_c.append("TO_CHAR(tanggal_lhp,'YYYY-MM')=%s"); pb.append(bulan)
    if tgl_dari: wb_c.append("tanggal_lhp>=%s");                 pb.append(tgl_dari)
    if tgl_sampai: wb_c.append("tanggal_lhp<=%s");               pb.append(tgl_sampai)

    # Potongan filter
    wp_c, pp = ["b.status='AKTIF'"], []
    if blok:     wp_c.append("l.kode_blok=%s");                      pp.append(blok)
    if kelompok: wp_c.append("l.kelompok_jenis=%s");                 pp.append(kelompok)
    if kel_list:
        ph = ",".join(["%s"] * len(kel_list))
        wp_c.append(f"({sql_kelas_expr('b.diameter_rata_cm')}) IN ({ph})")
        pp.extend(kel_list)
    if no_lhp:   wp_c.append("l.no_lhp=%s");                        pp.append(no_lhp)
    if bulan:    wp_c.append("TO_CHAR(b.tanggal_bucking,'YYYY-MM')=%s"); pp.append(bulan)
    if tgl_dari: wp_c.append("b.tanggal_bucking>=%s");               pp.append(tgl_dari)
    if tgl_sampai: wp_c.append("b.tanggal_bucking<=%s");             pp.append(tgl_sampai)

    batang_rows = query(f"""
        SELECT id_kayu, id_barcode, tahun_produksi, kode_blok, petak,
               jenis, kelompok_jenis, no_pohon,
               panjang_m, diameter_pangkal_cm, diameter_ujung_cm, diameter_rata_cm,
               volume_m3, gr, pct_gr, vol_gr, kelompok_diameter,
               sortimen, kontraktor, no_lhp, tanggal_lhp,
               status_baris, keterangan
        FROM t_lhp_batang WHERE {" AND ".join(wb_c)}
        ORDER BY kode_blok, lpad(regexp_replace(id_kayu,'[^0-9]','','g')||'0',10,'0'), id_kayu
    """, pb)

    potongan_rows = query(f"""
        SELECT b.id_potongan, b.id_barcode_potongan, b.id_batang_induk,
               b.no_urut_potongan, b.panjang_m,
               b.diameter_pangkal_cm, b.diameter_ujung_cm, b.diameter_rata_cm,
               b.volume_m3, b.status, b.tanggal_bucking, b.keterangan,
               l.jenis, l.kelompok_jenis, l.kode_blok, l.petak,
               l.no_lhp, l.no_pohon, l.kelompok_diameter, l.id_barcode AS barcode_induk
        FROM t_bucking b
        LEFT JOIN t_lhp_batang l ON l.id_kayu=b.id_batang_induk
        WHERE {" AND ".join(wp_c)}
        ORDER BY b.id_batang_induk, b.no_urut_potongan
    """, pp)

    # Kontraktor: batang lewat id_kayu, potongan mewarisi dari batang induknya.
    peta_ktr = _peta_kontraktor()
    for r in batang_rows:
        if not (r.get("kontraktor") or "").strip():
            r["kontraktor"] = peta_ktr.get(r.get("id_kayu"), "")
    for r in potongan_rows:
        r["kontraktor"] = peta_ktr.get(r.get("id_batang_induk"), "")

    H_FILL  = PatternFill("solid", fgColor="1E3A5F")
    H_FONT  = Font(name="DIN Light", color="FFFFFF", bold=True, size=10)
    C_ALIGN = Alignment(horizontal="center", vertical="center")
    thin    = Border(
        left=Side(style="thin"), right=Side(style="thin"),
        top=Side(style="thin"),  bottom=Side(style="thin")
    )

    filter_parts = []
    if tgl_dari:   filter_parts.append(f"Dari: {tgl_dari}")
    if tgl_sampai: filter_parts.append(f"Sampai: {tgl_sampai}")
    if bulan:      filter_parts.append(f"Bulan: {bulan}")
    if kelompok:   filter_parts.append(f"Kelompok: {kelompok}")
    if blok:       filter_parts.append(f"Blok: {blok}")
    info_str = "  |  ".join(filter_parts) if filter_parts else "Semua data"

    C_NAV1 = PatternFill("solid", fgColor="1E3A5F")
    C_NAV2 = PatternFill("solid", fgColor="2D5F8A")
    W_BOLD = Font(bold=True, color="FFFFFF", size=11, name="DIN Light")
    W_REG  = Font(color="FFFFFF", size=9,  name="DIN Light")

    def write_info(ws, ncols, title, total_str):
        col_l = chr(64 + ncols)
        def _hrow(r, txt, fill, font, h, height):
            c = ws.cell(row=r, column=1, value=txt)
            c.fill = fill; c.font = font
            c.alignment = Alignment(horizontal=h, vertical="center")
            ws.merge_cells(f"A{r}:{col_l}{r}")
            ws.row_dimensions[r].height = height
        _hrow(1, "PT. ITCI KARTIKA UTAMA",
              C_NAV1, Font(bold=True, color="FFFFFF", size=12, name="DIN Light"), "center", 22)
        _hrow(2, title,                   C_NAV1, W_BOLD, "center", 18)
        _hrow(3, f"Filter  :  {info_str}", C_NAV2, W_REG,  "left",   14)
        _hrow(4, f"Total  :  {total_str}  |  Dicetak : {datetime.date.today().strftime('%d-%m-%Y')}",
              C_NAV2, W_REG, "left", 13)

    wb = openpyxl.Workbook()

    # ── Sheet 1: Batang Utuh (kolom lengkap) ─────────────
    ws1 = wb.active
    ws1.title = "Batang Utuh"
    N1 = 24   # jumlah kolom (No + 23 kolom data)
    tv1 = sum(float(r.get("volume_m3") or 0) for r in batang_rows)
    write_info(ws1, N1, "LAPORAN STOK KAYU BULAT - BATANG UTUH",
               f"{len(batang_rows)} batang  |  Volume : {round(tv1, 2)} m³")

    STATUS_FILL1 = {
        "AKTIF":     PatternFill("solid", fgColor="DCFCE7"),
        "TERJUAL":   PatternFill("solid", fgColor="DBEAFE"),
        "DIBUCKING": PatternFill("solid", fgColor="FEF9C3"),
        "VOID":      PatternFill("solid", fgColor="FEE2E2"),
    }

    hdr1 = [
        "No", "ID Batang", "ID Barcode", "Tahun",
        "Blok", "Petak", "Jenis", "Kel. Jenis", "No. Pohon",
        "Panjang (m)", "D.Pangkal (cm)", "D.Ujung (cm)", "D.Rata (cm)",
        "Volume (m³)", "GR", "%GR", "Vol GR",
        "Kel. Diameter", "Sortimen", "Kontraktor",
        "No. LHP", "Tgl LHP", "Status", "Keterangan",
    ]
    for ci, h in enumerate(hdr1, 1):
        cell = ws1.cell(row=5, column=ci, value=h)
        cell.fill = H_FILL; cell.font = H_FONT
        cell.alignment = C_ALIGN; cell.border = thin
    ws1.row_dimensions[5].height = 28

    for i, r in enumerate(batang_rows, 1):
        blok_v = r.get("kode_blok") or ""  # blok ditulis utuh sesuai Master Blok RKT
        vals = [
            i,
            r.get("id_kayu"),
            r.get("id_barcode") or "",
            r.get("tahun_produksi"),
            blok_v,
            r.get("petak") or "",
            r.get("jenis") or "",
            r.get("kelompok_jenis") or "",
            r.get("no_pohon") or "",
            r.get("panjang_m"),
            r.get("diameter_pangkal_cm"),
            r.get("diameter_ujung_cm"),
            r.get("diameter_rata_cm"),
            r.get("volume_m3"),
            r.get("gr"),
            r.get("pct_gr"),
            r.get("vol_gr"),
            r.get("kelompok_diameter") or "",
            r.get("sortimen") or "",
            r.get("kontraktor") or "",
            r.get("no_lhp") or "",
            str(r.get("tanggal_lhp") or ""),
            r.get("status_baris") or "",
            r.get("keterangan") or "",
        ]
        rn = i + 5
        for ci, v in enumerate(vals, 1):
            cell = ws1.cell(row=rn, column=ci, value=v)
            cell.border = thin
            # Kolom angka: rata kanan
            if ci in (10, 11, 12, 13, 14, 15, 16, 17):
                cell.alignment = Alignment(horizontal="right")
            elif ci in (1, 4, 9, 23):
                cell.alignment = Alignment(horizontal="center")
        # Highlight status
        st = r.get("status_baris")
        if st in STATUS_FILL1:
            ws1.cell(row=rn, column=23).fill = STATUS_FILL1[st]
            ws1.cell(row=rn, column=23).alignment = Alignment(horizontal="center")
        ws1.cell(row=rn, column=2).font = Font(name="DIN Light", bold=True, size=9, color="0A7566")
        ws1.cell(row=rn, column=14).font = Font(name="DIN Light", bold=True, size=9)

    tr1 = len(batang_rows) + 6
    ws1.cell(row=tr1, column=1, value="TOTAL").font = Font(name="DIN Light", bold=True, size=9)
    ws1.cell(row=tr1, column=14,
             value=(f"=SUM(N6:N{tr1 - 1})" if batang_rows else 0)).font = Font(name="DIN Light", bold=True, size=9)
    for c in range(1, N1 + 1):
        ws1.cell(row=tr1, column=c).fill = PatternFill("solid", fgColor="E0F2F1")
        ws1.cell(row=tr1, column=c).border = thin

    col_widths1 = [5, 16, 18, 7, 24, 8, 18, 12, 10, 11, 13, 11, 11, 12, 8, 7, 10, 14, 10, 16, 18, 13, 12, 22]
    for ci, cw in enumerate(col_widths1, 1):
        ws1.column_dimensions[ws1.cell(row=5, column=ci).column_letter].width = cw
    ws1.freeze_panes = "A6"

    # ── Sheet 2: Potongan Bucking ─────────────────────────
    ws2 = wb.create_sheet("Potongan Bucking")
    tv2_pre = round(sum(float(r.get("volume_m3") or 0) for r in potongan_rows), 2)
    write_info(ws2, 21, "LAPORAN STOK KAYU BULAT - POTONGAN BUCKING",
               f"{len(potongan_rows)} potongan  |  Volume : {tv2_pre} m³")

    hdr2 = [
        "No", "ID Potongan", "ID Barcode", "No. Urut", "Batang Induk",
        "No. LHP", "Blok", "Petak", "Jenis", "Kel. Jenis",
        "No. Pohon", "Panjang (m)", "D.Pangkal (cm)", "D.Ujung (cm)", "D.Rata (cm)",
        "Volume (m³)", "Kel. Diameter", "Status", "Tgl Bucking", "Keterangan",
        "Kontraktor",
    ]
    for ci, h in enumerate(hdr2, 1):
        cell = ws2.cell(row=5, column=ci, value=h)
        cell.fill = H_FILL; cell.font = H_FONT
        cell.alignment = C_ALIGN; cell.border = thin
    ws2.row_dimensions[5].height = 28

    for i, r in enumerate(potongan_rows, 1):
        blok_v = r.get("kode_blok") or ""  # blok ditulis utuh sesuai Master Blok RKT
        vals = [
            i,
            r.get("id_potongan"),
            r.get("id_barcode_potongan") or "",
            r.get("no_urut_potongan"),
            r.get("id_batang_induk"),
            r.get("no_lhp") or "",
            blok_v,
            r.get("petak") or "",
            r.get("jenis") or "",
            r.get("kelompok_jenis") or "",
            r.get("no_pohon") or "",
            r.get("panjang_m"),
            r.get("diameter_pangkal_cm"),
            r.get("diameter_ujung_cm"),
            r.get("diameter_rata_cm"),
            r.get("volume_m3"),
            r.get("kelompok_diameter") or "",
            r.get("status") or "",
            str(r.get("tanggal_bucking") or ""),
            r.get("keterangan") or "",
            r.get("kontraktor") or "",   # diwarisi dari batang induk
        ]
        rn = i + 5
        for ci, v in enumerate(vals, 1):
            cell = ws2.cell(row=rn, column=ci, value=v)
            cell.border = thin
            if ci in (12, 13, 14, 15, 16): cell.alignment = Alignment(horizontal="right")
            elif ci in (1, 4, 18):          cell.alignment = Alignment(horizontal="center")
        ws2.cell(row=rn, column=2).font = Font(name="DIN Light", bold=True, size=9, color="0A7566")
        ws2.cell(row=rn, column=16).font = Font(name="DIN Light", bold=True, size=9)

    tr2 = len(potongan_rows) + 6
    ws2.cell(row=tr2, column=1, value="TOTAL").font = Font(name="DIN Light", bold=True, size=9)
    ws2.cell(row=tr2, column=16,
             value=(f"=SUM(P6:P{tr2 - 1})" if potongan_rows else 0)).font = Font(name="DIN Light", bold=True, size=9)
    for c in range(1, 22):
        ws2.cell(row=tr2, column=c).fill = PatternFill("solid", fgColor="E0F2F1")
        ws2.cell(row=tr2, column=c).border = thin

    for ci, cw in enumerate([5,18,18,8,16,16,24,8,18,12,10,10,13,13,12,12,13,10,13,22,26], 1):
        ws2.column_dimensions[ws2.cell(row=5,column=ci).column_letter].width = cw
    ws2.freeze_panes = "A6"

    seragamkan_font(wb)          # semua sel memakai DIN Light
    buf = io.BytesIO()
    wb.save(buf); buf.seek(0)
    fname = f"PUHH_Stok_Kayu_{datetime.date.today().strftime('%Y%m%d')}.xlsx"
    return send_file(buf,
                     mimetype="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                     as_attachment=True, download_name=fname)


# ═══════════════════════════════════════════════════════
# BATCH INSERT (manual)
# ═══════════════════════════════════════════════════════
@bp_lhp.route("/export-rekap-kontraktor", methods=["GET"])
@jwt_required()
def export_rekap_kontraktor():
    """Excel rekap stok per kontraktor x kelas diameter.

    Dua sheet: rincian per kelompok jenis, dan per jenis kayu.
    Memakai filter yang sama dengan halaman Stok Kayu.
    """
    from services.rekap_kontraktor_service import ambil_data, buat_rekap_kontraktor_xlsx

    blok       = request.args.get("blok", "")
    kelompok   = request.args.get("kelompok", "")
    kel_list   = _kelas_diameter_terpilih(request.args.get("kelompok_diameter", ""))
    no_lhp     = request.args.get("no_lhp", "")
    bulan      = request.args.get("bulan", "")
    tgl_dari   = request.args.get("tgl_dari", "")
    tgl_sampai = request.args.get("tgl_sampai", "")

    # Filter batang: kolom beralias "l." karena query mem-JOIN t_lhc_pengukuran.
    wb_l, pb = ["l.status_baris='AKTIF'"], []
    if blok:       wb_l.append("l.kode_blok=%s");      pb.append(blok)
    if kelompok:   wb_l.append("l.kelompok_jenis=%s"); pb.append(kelompok)
    if kel_list:
        ph = ",".join(["%s"] * len(kel_list))
        wb_l.append(f"({sql_kelas_expr('l.diameter_rata_cm')}) IN ({ph})")
        pb.extend(kel_list)
    if no_lhp:     wb_l.append("l.no_lhp=%s");         pb.append(no_lhp)
    if bulan:      wb_l.append("TO_CHAR(l.tanggal_lhp,'YYYY-MM')=%s"); pb.append(bulan)
    if tgl_dari:   wb_l.append("l.tanggal_lhp>=%s");   pb.append(tgl_dari)
    if tgl_sampai: wb_l.append("l.tanggal_lhp<=%s");   pb.append(tgl_sampai)

    # Filter potongan bucking
    wp, pp = ["b.status='AKTIF'"], []
    if blok:       wp.append("l.kode_blok=%s");        pp.append(blok)
    if kelompok:   wp.append("l.kelompok_jenis=%s");   pp.append(kelompok)
    if kel_list:
        ph = ",".join(["%s"] * len(kel_list))
        wp.append(f"({sql_kelas_expr('b.diameter_rata_cm')}) IN ({ph})")
        pp.extend(kel_list)
    if no_lhp:     wp.append("l.no_lhp=%s");           pp.append(no_lhp)
    if bulan:      wp.append("TO_CHAR(b.tanggal_bucking,'YYYY-MM')=%s"); pp.append(bulan)
    if tgl_dari:   wp.append("b.tanggal_bucking>=%s"); pp.append(tgl_dari)
    if tgl_sampai: wp.append("b.tanggal_bucking<=%s"); pp.append(tgl_sampai)

    rows = ambil_data(" AND ".join(wb_l), " AND ".join(wp), pb + pp)

    bagian = []
    if blok:       bagian.append(f"Blok: {blok}")
    if kelompok:   bagian.append(f"Kelompok: {kelompok}")
    if kel_list:   bagian.append("Kelas: " + ", ".join(kel_list))
    if no_lhp:     bagian.append(f"No. LHP: {no_lhp}")
    if bulan:      bagian.append(f"Bulan: {bulan}")
    if tgl_dari:   bagian.append(f"Dari: {tgl_dari}")
    if tgl_sampai: bagian.append(f"Sampai: {tgl_sampai}")

    buf = buat_rekap_kontraktor_xlsx(rows, "  |  ".join(bagian) if bagian else "Semua data")
    fname = f"PUHH_Rekap_Kontraktor_Kelas_Diameter_{datetime.date.today().strftime('%Y%m%d')}.xlsx"
    return send_file(io.BytesIO(buf), as_attachment=True, download_name=fname,
                     mimetype="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")


@bp_lhp.route("/batch", methods=["POST"])
@jwt_required()
@role_required("operator")
def batch_lhp():
    items = (request.get_json() or {}).get("data",[])
    if not items: return jsonify({"error":"Field 'data' kosong"}), 400
    if len(items) > 1000: return jsonify({"error":"Maks 1000 batang per request"}), 400
    uid = int(get_jwt_identity())
    inserted, skipped, errors = [], [], []
    for i, item in enumerate(items):
        errs = validasi(item)
        if errs:
            errors.append({"index":i,"id_kayu":item.get("id_kayu"),"detail":errs}); continue
        id_kayu = item["id_kayu"].strip().upper()
        if query("SELECT 1 FROM t_lhp_batang WHERE id_kayu=%s",(id_kayu,),one=True):
            skipped.append(id_kayu); continue
        d_rata  = float(item["diameter_rata_cm"])
        panjang = float(item["panjang_m"])
        volume  = float(item.get("volume_m3") or 0) or hitung_volume(d_rata, panjang)
        pct_gr  = float(item.get("pct_gr") or 0)
        vol_gr  = round(volume*pct_gr/100, 2)
        try:
            execute("""
                INSERT INTO t_lhp_batang(id_kayu,id_barcode,tahun_produksi,kode_blok,tahun_rkt,
                    tpk_hutan,no_urut,petak,jenis,kelompok_jenis,no_pohon,panjang_m,
                    diameter_pangkal_cm,diameter_ujung_cm,diameter_rata_cm,volume_m3,
                    gr,pct_gr,vol_gr,keterangan,sortimen,kontraktor,status_baris,created_by)
                VALUES(%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,'AKTIF',%s)
            """, (id_kayu,item.get("id_barcode"),item.get("tahun_produksi",2024),
                  item.get("kode_blok"),item.get("tahun_rkt"),item.get("tpk_hutan"),
                  item.get("no_urut"),item.get("petak"),item["jenis"],item["kelompok_jenis"],
                  item.get("no_pohon"),panjang,float(item.get("diameter_pangkal_cm") or 0),
                  float(item.get("diameter_ujung_cm") or 0),d_rata,volume,
                  float(item.get("gr") or 0),pct_gr,vol_gr,
                  item.get("keterangan"),item.get("sortimen","KB"),item.get("kontraktor"),uid))
            inserted.append(id_kayu)
        except Exception as e:
            errors.append({"index":i,"id_kayu":id_kayu,"detail":str(e)})
    return jsonify({
        "ok":len(errors)==0,"inserted":len(inserted),"skipped":len(skipped),"errors":len(errors),
        "inserted_ids":inserted[:20],"skipped_ids":skipped[:20],"error_detail":errors[:10],
    }), 201 if inserted else 400


# ═══════════════════════════════════════════════════════
# REKAPITULASI LHP
# ═══════════════════════════════════════════════════════
@bp_lhp.route("/rekap", methods=["GET"])
@jwt_required()
def rekap_lhp():
    no_lhp    = request.args.get("no_lhp", "")
    blok      = request.args.get("blok", "")
    bulan     = request.args.get("bulan", "")   # format: YYYY-MM
    tgl_dari  = request.args.get("tgl_dari", "")
    tgl_sampai = request.args.get("tgl_sampai", "")

    status     = request.args.get("status", "semua")

    where, params = ["1=1"], []
    if status and status != "semua":
        where.append("status_baris = %s"); params.append(status.upper())
    else:
        where.append("status_baris != 'VOID'")
    if no_lhp:    where.append("no_lhp = %s");      params.append(no_lhp)
    if blok:      where.append("kode_blok = %s");   params.append(blok)
    if bulan:     where.append("TO_CHAR(tanggal_lhp,'YYYY-MM') = %s"); params.append(bulan)
    if tgl_dari:  where.append("tanggal_lhp >= %s"); params.append(tgl_dari)
    if tgl_sampai: where.append("tanggal_lhp <= %s"); params.append(tgl_sampai)

    w = " AND ".join(where)

    summary = query(f"""
        SELECT
            COUNT(*) AS total_batang,
            ROUND(COALESCE(SUM(volume_m3),0)::numeric, 2) AS total_volume,
            COUNT(DISTINCT no_lhp) FILTER(WHERE no_lhp IS NOT NULL AND no_lhp != '') AS jumlah_lhp,
            ROUND(COALESCE(SUM(volume_m3) FILTER(WHERE kelompok_jenis='Meranti'),0)::numeric, 2) AS meranti_volume,
            ROUND(COALESCE(SUM(volume_m3) FILTER(WHERE kelompok_jenis='RC'),0)::numeric, 2) AS rc_volume
        FROM t_lhp_batang WHERE {w}
    """, params, one=True)

    per_no_lhp = query(f"""
        SELECT
            COALESCE(no_lhp,'-') AS no_lhp,
            TO_CHAR(tanggal_lhp,'YYYY-MM-DD') AS tanggal_lhp,
            COUNT(*) AS batang,
            ROUND(COALESCE(SUM(volume_m3),0)::numeric, 2) AS volume,
            ROUND(COALESCE(SUM(volume_m3) FILTER(WHERE kelompok_jenis='Meranti'),0)::numeric, 2) AS meranti_volume,
            ROUND(COALESCE(SUM(volume_m3) FILTER(WHERE kelompok_jenis='RC'),0)::numeric, 2) AS rc_volume,
            COUNT(DISTINCT kode_blok) AS jumlah_blok
        FROM t_lhp_batang WHERE {w}
        GROUP BY no_lhp, tanggal_lhp
        ORDER BY tanggal_lhp DESC NULLS LAST, {sql_urut_sortimen_lhp('no_lhp')}, no_lhp
    """, params)

    per_blok = query(f"""
        SELECT
            kode_blok AS blok,
            COUNT(*) AS batang,
            ROUND(COALESCE(SUM(volume_m3),0)::numeric, 2) AS volume,
            COUNT(DISTINCT no_lhp) FILTER(WHERE no_lhp IS NOT NULL) AS jumlah_lhp,
            ROUND(COALESCE(SUM(volume_m3) FILTER(WHERE kelompok_jenis='Meranti'),0)::numeric, 2) AS meranti_volume,
            ROUND(COALESCE(SUM(volume_m3) FILTER(WHERE kelompok_jenis='RC'),0)::numeric, 2) AS rc_volume
        FROM t_lhp_batang WHERE {w}
        GROUP BY kode_blok ORDER BY {sql_urut_blok("kode_blok")}
    """, params)

    per_kelompok = query(f"""
        SELECT
            kelompok_jenis,
            COUNT(*) AS batang,
            ROUND(COALESCE(SUM(volume_m3),0)::numeric, 2) AS volume,
            ROUND(AVG(diameter_rata_cm)::numeric,1) AS avg_diameter
        FROM t_lhp_batang WHERE {w}
        GROUP BY kelompok_jenis
    """, params)

    per_diameter = query(f"""
        SELECT
            kelompok_diameter,
            COUNT(*) AS batang,
            ROUND(COALESCE(SUM(volume_m3),0)::numeric, 2) AS volume
        FROM t_lhp_batang WHERE {w}
        GROUP BY kelompok_diameter
        ORDER BY CASE kelompok_diameter
            WHEN '10-19 cm' THEN 1 WHEN '20-29 cm' THEN 2
            WHEN '30-39 cm' THEN 3 WHEN '40-49 cm' THEN 4
            WHEN '50-59 cm' THEN 5 WHEN '60 cm Up' THEN 6
            ELSE 7 END
    """, params)

    per_bulan = query(f"""
        SELECT
            TO_CHAR(tanggal_lhp,'YYYY-MM') AS bulan,
            COUNT(*) AS batang,
            ROUND(COALESCE(SUM(volume_m3),0)::numeric, 2) AS volume,
            COUNT(DISTINCT no_lhp) FILTER(WHERE no_lhp IS NOT NULL) AS jumlah_lhp
        FROM t_lhp_batang WHERE {w} AND tanggal_lhp IS NOT NULL
        GROUP BY TO_CHAR(tanggal_lhp,'YYYY-MM')
        ORDER BY bulan DESC
    """, params)

    # Kontraktor diambil dari t_lhc_pengukuran via JOIN id_lhp_kayu = id_kayu
    # (kolom t_lhp_batang.kontraktor umumnya kosong)
    wkon = w.replace("status_baris", "l.status_baris") \
            .replace("no_lhp", "l.no_lhp") \
            .replace("kode_blok", "l.kode_blok") \
            .replace("tanggal_lhp", "l.tanggal_lhp")
    per_kontraktor = query(f"""
        SELECT
            COALESCE(
                NULLIF(TRIM(pk.kontraktor),''),
                NULLIF(TRIM(l.kontraktor),''),
                '(Tidak dicatat)'
            ) AS kontraktor,
            COUNT(*) AS batang,
            ROUND(COALESCE(SUM(l.volume_m3),0)::numeric, 2) AS volume,
            ROUND(COALESCE(SUM(l.volume_m3) FILTER(WHERE l.kelompok_jenis='Meranti'),0)::numeric, 2) AS meranti_volume,
            ROUND(COALESCE(SUM(l.volume_m3) FILTER(WHERE l.kelompok_jenis='RC'),0)::numeric, 2) AS rc_volume,
            ROUND(COALESCE(SUM(l.volume_m3) FILTER(WHERE l.kelompok_jenis='KI'),0)::numeric, 2) AS ki_volume,
            COUNT(*) FILTER(WHERE l.kelompok_jenis='Meranti') AS meranti_batang,
            COUNT(*) FILTER(WHERE l.kelompok_jenis='RC') AS rc_batang,
            COUNT(*) FILTER(WHERE l.kelompok_jenis='KI') AS ki_batang,
            COUNT(DISTINCT l.no_lhp) FILTER(WHERE l.no_lhp IS NOT NULL AND l.no_lhp != '') AS jumlah_lhp,
            COUNT(DISTINCT l.kode_blok) FILTER(WHERE l.kode_blok IS NOT NULL) AS jumlah_blok,
            ROUND(AVG(l.diameter_rata_cm)::numeric,1) AS avg_diameter
        FROM t_lhp_batang l
        LEFT JOIN t_lhc_pengukuran pk ON pk.id_lhp_kayu = l.id_kayu
        WHERE {wkon}
        GROUP BY COALESCE(
                NULLIF(TRIM(pk.kontraktor),''),
                NULLIF(TRIM(l.kontraktor),''),
                '(Tidak dicatat)'
            )
        ORDER BY volume DESC
    """, params)

    no_lhp_list = query(f"""
        SELECT * FROM (
            SELECT DISTINCT no_lhp, TO_CHAR(tanggal_lhp,'YYYY-MM-DD') AS tanggal_lhp
            FROM t_lhp_batang
            WHERE no_lhp IS NOT NULL AND no_lhp != '' AND status_baris != 'VOID'
        ) x ORDER BY tanggal_lhp DESC NULLS LAST, {sql_urut_sortimen_lhp('no_lhp')}, no_lhp
    """)

    return jsonify({
        "summary": summary,
        "per_no_lhp": per_no_lhp,
        "per_blok": per_blok,
        "per_kelompok": per_kelompok,
        "per_diameter": per_diameter,
        "per_bulan": per_bulan,
        "per_kontraktor": per_kontraktor,
        "no_lhp_list": no_lhp_list,
    })


# ═══════════════════════════════════════════════════════
# EXPORT REKAP DAFTAR LHP TAHUN
# ═══════════════════════════════════════════════════════
@bp_lhp.route("/export-rekap-daftar", methods=["GET"])
@jwt_required()
def export_rekap_daftar():
    from openpyxl.styles import Border, Side
    from openpyxl.utils import get_column_letter as CL

    no_lhp_f   = request.args.get("no_lhp", "")
    blok       = request.args.get("blok", "")
    bulan      = request.args.get("bulan", "")
    tgl_dari   = request.args.get("tgl_dari", "")
    tgl_sampai = request.args.get("tgl_sampai", "")
    status     = request.args.get("status", "semua")

    where, params = ["1=1"], []
    if status and status != "semua":
        where.append("status_baris = %s"); params.append(status.upper())
    else:
        where.append("status_baris != 'VOID'")
    if no_lhp_f:   where.append("no_lhp = %s");                          params.append(no_lhp_f)
    if blok:       where.append("kode_blok = %s");                        params.append(blok)
    if bulan:      where.append("TO_CHAR(tanggal_lhp,'YYYY-MM') = %s");   params.append(bulan)
    if tgl_dari:   where.append("tanggal_lhp >= %s");                     params.append(tgl_dari)
    if tgl_sampai: where.append("tanggal_lhp <= %s");                     params.append(tgl_sampai)

    w = " AND ".join(where)

    rows = query(f"""
        WITH base AS (
            SELECT
                COALESCE(no_lhp,'-') AS no_lhp,
                tanggal_lhp,
                COALESCE(kelompok_jenis,'-') AS kelompok_jenis,
                SUM(CASE WHEN diameter_rata_cm >= 10 AND diameter_rata_cm < 20 THEN 1 ELSE 0 END) AS b_10,
                ROUND(SUM(CASE WHEN diameter_rata_cm >= 10 AND diameter_rata_cm < 20
                    THEN COALESCE(volume_m3,0) ELSE 0 END)::numeric, 2) AS v_10,
                SUM(CASE WHEN diameter_rata_cm >= 20 AND diameter_rata_cm < 30 THEN 1 ELSE 0 END) AS b_20,
                ROUND(SUM(CASE WHEN diameter_rata_cm >= 20 AND diameter_rata_cm < 30
                    THEN COALESCE(volume_m3,0) ELSE 0 END)::numeric, 2) AS v_20,
                SUM(CASE WHEN diameter_rata_cm >= 30 AND diameter_rata_cm < 40 THEN 1 ELSE 0 END) AS b_30,
                ROUND(SUM(CASE WHEN diameter_rata_cm >= 30 AND diameter_rata_cm < 40
                    THEN COALESCE(volume_m3,0) ELSE 0 END)::numeric, 2) AS v_30,
                SUM(CASE WHEN diameter_rata_cm >= 40 AND diameter_rata_cm < 50 THEN 1 ELSE 0 END) AS b_40,
                ROUND(SUM(CASE WHEN diameter_rata_cm >= 40 AND diameter_rata_cm < 50
                    THEN COALESCE(volume_m3,0) ELSE 0 END)::numeric, 2) AS v_40,
                SUM(CASE WHEN diameter_rata_cm >= 50 AND diameter_rata_cm < 60 THEN 1 ELSE 0 END) AS b_50,
                ROUND(SUM(CASE WHEN diameter_rata_cm >= 50 AND diameter_rata_cm < 60
                    THEN COALESCE(volume_m3,0) ELSE 0 END)::numeric, 2) AS v_50,
                SUM(CASE WHEN diameter_rata_cm >= 60 THEN 1 ELSE 0 END) AS b_60,
                ROUND(SUM(CASE WHEN diameter_rata_cm >= 60
                    THEN COALESCE(volume_m3,0) ELSE 0 END)::numeric, 2) AS v_60,
                COUNT(*) AS total_batang,
                ROUND(COALESCE(SUM(volume_m3),0)::numeric, 2) AS total_volume
            FROM t_lhp_batang
            WHERE {w}
            GROUP BY no_lhp, tanggal_lhp, kelompok_jenis
        )
        SELECT
            no_lhp, TO_CHAR(tanggal_lhp,'DD/MM/YYYY') AS tanggal_lhp,
            kelompok_jenis,
            b_10, v_10, b_20, v_20, b_30, v_30, b_40, v_40, b_50, v_50, b_60, v_60,
            total_batang, total_volume
        FROM base
        ORDER BY base.tanggal_lhp NULLS LAST, {sql_urut_sortimen_lhp('base.no_lhp')}, base.no_lhp, base.kelompok_jenis
    """, params)

    # Tahun LHP untuk judul
    years_data = query(f"""
        SELECT DISTINCT EXTRACT(YEAR FROM tanggal_lhp)::int AS tahun
        FROM t_lhp_batang WHERE {w} AND tanggal_lhp IS NOT NULL
        ORDER BY tahun
    """, params)
    if years_data:
        ylist = [str(r["tahun"]) for r in years_data]
        tahun_str = ylist[0] if len(ylist) == 1 else f"{ylist[0]} - {ylist[-1]}"
    else:
        tahun_str = str(datetime.date.today().year)

    # Penandatangan
    ttd_ganisph_id = request.args.get("ttd_ganisph_id", "")
    ttd_kasie_id   = request.args.get("ttd_kasie_id", "")

    if ttd_ganisph_id:
        ganisph = query("SELECT nama, jabatan, no_reg FROM m_petugas WHERE id=%s",
                        (int(ttd_ganisph_id),), one=True)
    else:
        ganisph = query("SELECT nama, jabatan, no_reg FROM m_petugas "
                        "WHERE jenis='ganisph' AND status='Aktif' ORDER BY id LIMIT 1", one=True)
    ganisph_nama    = (ganisph.get("nama") or "").upper()     if ganisph else "HERLAN"
    ganisph_jabatan = ganisph.get("jabatan") or "GANISPH PKB" if ganisph else "GANISPH PKB"
    ganisph_noreg   = ganisph.get("no_reg") or ""             if ganisph else ""

    if ttd_kasie_id:
        kasie = query("SELECT nama, jabatan, no_reg FROM m_petugas WHERE id=%s",
                      (int(ttd_kasie_id),), one=True)
    else:
        kasie = query("SELECT nama, jabatan, no_reg FROM m_petugas "
                      "WHERE jenis='pimpinan' AND status='Aktif' ORDER BY id LIMIT 1", one=True)
    kasie_nama    = (kasie.get("nama") or "").upper()           if kasie else "JON SUPRIADI"
    kasie_jabatan = kasie.get("jabatan") or "Kasie. PUHH & PHH" if kasie else "Kasie. PUHH & PHH"

    # ── Styles ───────────────────────────────────────────
    thin   = Border(left=Side(style="thin"), right=Side(style="thin"),
                    top=Side(style="thin"),  bottom=Side(style="thin"))
    H_FILL = PatternFill("solid", fgColor="1E3A5F")
    S_FILL = PatternFill("solid", fgColor="2D6A9F")
    C_NAV1 = PatternFill("solid", fgColor="1E3A5F")
    C_NAV2 = PatternFill("solid", fgColor="2D5F8A")
    H_FONT = Font(color="FFFFFF", bold=True, size=9, name="DIN Light")
    N_FONT = Font(name="DIN Light", size=9)
    C_AL   = Alignment(horizontal="center", vertical="center", wrap_text=True)
    R_AL   = Alignment(horizontal="right",  vertical="center")
    L_AL   = Alignment(horizontal="left",   vertical="center")

    filter_parts = []
    if tgl_dari:   filter_parts.append(f"Dari: {tgl_dari}")
    if tgl_sampai: filter_parts.append(f"Sampai: {tgl_sampai}")
    if bulan:      filter_parts.append(f"Bulan: {bulan}")
    if blok:       filter_parts.append(f"Blok: {blok}")
    if no_lhp_f:   filter_parts.append(f"No. LHP: {no_lhp_f}")
    if status and status != "semua": filter_parts.append(f"Status: {status.upper()}")
    info_str = "  |  ".join(filter_parts) if filter_parts else "Semua data"

    total_batang = sum(int(r.get("total_batang") or 0) for r in rows)
    total_volume = round(sum(float(r.get("total_volume") or 0) for r in rows), 2)

    NCOLS = 18

    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "Rekap Daftar LHP"

    def nav_row(r, txt, font, align_h, h):
        ws.merge_cells(f"A{r}:{CL(NCOLS)}{r}")
        c = ws.cell(row=r, column=1, value=txt)
        c.font = font
        c.alignment = Alignment(horizontal=align_h, vertical="center")
        ws.row_dimensions[r].height = h

    nav_row(1, "PT. ITCI KARTIKA UTAMA",
            Font(bold=True, color="1E3A5F", size=12, name="DIN Light"), "center", 22)
    nav_row(2, f"REKAPITULASI DAFTAR LHP TAHUN {tahun_str}",
            Font(bold=True, color="1E3A5F", size=11, name="DIN Light"), "center", 18)
    nav_row(3, f"Filter  :  {info_str}",
            Font(color="444444", size=9, name="DIN Light"), "left", 14)
    nav_row(4, (f"Total  :  {total_batang} batang  |  Volume : {total_volume} m³"
                f"  |  Dicetak : {datetime.date.today().strftime('%d-%m-%Y')}"),
            Font(color="444444", size=9, name="DIN Light"), "left", 13)

    # ── Two-level header rows 5 & 6 ──────────────────────
    # Base fill + border for all header cells
    for hr in (5, 6):
        for ci in range(1, NCOLS + 1):
            c = ws.cell(row=hr, column=ci)
            c.fill = H_FILL; c.border = thin

    # Cols 1-4: span rows 5-6 vertically
    for ci, lbl in enumerate(["No.", "No. LHP", "Tanggal LHP", "Kelompok Jenis"], 1):
        ws.merge_cells(f"{CL(ci)}5:{CL(ci)}6")
        c = ws.cell(row=5, column=ci, value=lbl)
        c.font = H_FONT; c.alignment = C_AL

    # Diameter group spans in row 5
    diam_groups = [
        (5,  6,  "KBK (Ø 10-19 cm)", S_FILL),
        (7,  8,  "KBS (Ø 20-29 cm)", S_FILL),
        (9,  10, "KBB (Ø 30-39 cm)", S_FILL),
        (11, 12, "KBB (Ø 40-49 cm)", S_FILL),
        (13, 14, "KBB (Ø 50-59 cm)", S_FILL),
        (15, 16, "KBB (Ø ≥60 cm)",   S_FILL),
        (17, 18, "TOTAL",             H_FILL),
    ]
    for c1, c2, lbl, fill in diam_groups:
        ws.merge_cells(f"{CL(c1)}5:{CL(c2)}5")
        c = ws.cell(row=5, column=c1, value=lbl)
        c.fill = fill; c.font = H_FONT; c.alignment = C_AL
        ws.cell(row=5, column=c2).fill = fill

    # Row 6 detail labels (cols 5-18)
    det = [(5,"Batang"),(6,"Vol (m³)"),(7,"Batang"),(8,"Vol (m³)"),
           (9,"Batang"),(10,"Vol (m³)"),(11,"Batang"),(12,"Vol (m³)"),
           (13,"Batang"),(14,"Vol (m³)"),(15,"Batang"),(16,"Vol (m³)"),
           (17,"Total Btg"),(18,"Total Vol (m³)")]
    for ci, lbl in det:
        c = ws.cell(row=6, column=ci, value=lbl)
        c.font = H_FONT; c.alignment = C_AL
        if 5 <= ci <= 16:
            c.fill = S_FILL if ci <= 16 else H_FILL

    ws.row_dimensions[5].height = 28
    ws.row_dimensions[6].height = 32

    # Column widths
    col_widths = [5, 22, 13, 18, 8, 13, 8, 13, 8, 13, 8, 13, 8, 13, 8, 13, 10, 14]
    for ci, cw in enumerate(col_widths, 1):
        ws.column_dimensions[CL(ci)].width = cw

    # ── Data rows ─────────────────────────────────────────
    from openpyxl.styles import Side as _Side
    _S = _Side(style="thin")
    _N = _Side()
    brd_top = Border(left=_S, right=_S, top=_S)              # baris pertama grup LHP
    brd_mid = Border(left=_S, right=_S)                      # baris tengah (vertikal saja)
    brd_bot = Border(left=_S, right=_S, bottom=_S)           # baris total per LHP
    brd_one = Border(left=_S, right=_S, top=_S, bottom=_S)   # grup satu baris saja

    TOT_FILL    = PatternFill("solid", fgColor="E0F2F1")
    SUB_FONT    = Font(name="DIN Light", size=9, bold=True, color="1A3A5C")
    TOT_FONT    = Font(name="DIN Light", size=10, bold=True)
    LHP_TOT_FNT = Font(name="DIN Light", size=9, bold=True, color="0A3D62")
    NUM_COLS    = {5,6,7,8,9,10,11,12,13,14,15,16,17,18}

    def write_cells(ws_row, vals, font, fill=None, brd=None):
        brd_use = brd if brd is not None else thin
        for ci, v in enumerate(vals, 1):
            cell = ws.cell(row=ws_row, column=ci, value=v)
            cell.border = brd_use; cell.font = font
            if fill:           cell.fill = fill
            if ci in NUM_COLS: cell.alignment = R_AL
            elif ci == 1:      cell.alignment = C_AL
            else:              cell.alignment = L_AL

    def sub_zeros(): return [0]*14  # b10,v10,...,b60,v60,tb,tv

    def fz(v):
        """Ganti 0 / 0.0 dengan tanda garis untuk tampilan Excel."""
        if isinstance(v, float) and v == 0.0:
            return '-'
        if isinstance(v, int) and v == 0:
            return '-'
        return v

    # Kelompokkan baris per No. LHP (urutan insertion = urutan tanggal/lhp)
    lhp_groups = {}
    for r in rows:
        lhp_key = r.get("no_lhp") or "-"
        if lhp_key not in lhp_groups:
            lhp_groups[lhp_key] = []
        lhp_groups[lhp_key].append(r)

    data_row  = 7
    seq       = 0
    sub_by_kj = {}   # {kj: [...]} - subtotal per kelompok jenis

    for lhp_key, lhp_rows in lhp_groups.items():
        lhp_sub  = sub_zeros()
        n_data   = len(lhp_rows)   # jumlah baris data (kj) dalam grup ini
        first    = True

        for idx, r in enumerate(lhp_rows):
            kj = r.get("kelompok_jenis") or "-"
            if kj not in sub_by_kj:
                sub_by_kj[kj] = sub_zeros()
            sub = sub_by_kj[kj]

            seq += 1
            b10 = int(r.get("b_10") or 0);   v10 = float(r.get("v_10") or 0)
            b20 = int(r.get("b_20") or 0);   v20 = float(r.get("v_20") or 0)
            b30 = int(r.get("b_30") or 0);   v30 = float(r.get("v_30") or 0)
            b40 = int(r.get("b_40") or 0);   v40 = float(r.get("v_40") or 0)
            b50 = int(r.get("b_50") or 0);   v50 = float(r.get("v_50") or 0)
            b60 = int(r.get("b_60") or 0);   v60 = float(r.get("v_60") or 0)
            tb  = int(r.get("total_batang") or 0)
            tv  = float(r.get("total_volume") or 0)

            sub[0]+=b10; sub[1]+=v10; sub[2]+=b20; sub[3]+=v20
            sub[4]+=b30; sub[5]+=v30; sub[6]+=b40; sub[7]+=v40
            sub[8]+=b50; sub[9]+=v50; sub[10]+=b60; sub[11]+=v60
            sub[12]+=tb; sub[13]+=tv

            lhp_sub[0]+=b10; lhp_sub[1]+=v10; lhp_sub[2]+=b20; lhp_sub[3]+=v20
            lhp_sub[4]+=b30; lhp_sub[5]+=v30; lhp_sub[6]+=b40; lhp_sub[7]+=v40
            lhp_sub[8]+=b50; lhp_sub[9]+=v50; lhp_sub[10]+=b60; lhp_sub[11]+=v60
            lhp_sub[12]+=tb; lhp_sub[13]+=tv

            show_lhp = lhp_key if first else ""
            show_tgl = (r.get("tanggal_lhp") or "-") if first else ""
            first = False

            # border: hanya bagian atas (baris pertama), tengah, atau vertikal saja
            row_brd = brd_top if idx == 0 else brd_mid

            vals = [seq, show_lhp, show_tgl, kj,
                    fz(b10), fz(round(v10, 2)), fz(b20), fz(round(v20, 2)),
                    fz(b30), fz(round(v30, 2)), fz(b40), fz(round(v40, 2)),
                    fz(b50), fz(round(v50, 2)), fz(b60), fz(round(v60, 2)),
                    fz(tb), fz(round(tv, 2))]
            write_cells(data_row, vals, N_FONT, brd=row_brd)
            if show_lhp:
                ws.cell(row=data_row, column=2).font = Font(
                    name="DIN Light", bold=True, size=9, color="0A4D8C")
            ws.row_dimensions[data_row].height = 15
            data_row += 1

        # Total per No. LHP - border bawah untuk menutup grup
        tot_lhp = ["", "TOTAL", "", "",
                   fz(lhp_sub[0]), fz(round(lhp_sub[1],2)),
                   fz(lhp_sub[2]), fz(round(lhp_sub[3],2)),
                   fz(lhp_sub[4]), fz(round(lhp_sub[5],2)),
                   fz(lhp_sub[6]), fz(round(lhp_sub[7],2)),
                   fz(lhp_sub[8]), fz(round(lhp_sub[9],2)),
                   fz(lhp_sub[10]), fz(round(lhp_sub[11],2)),
                   lhp_sub[12], round(lhp_sub[13],2)]
        write_cells(data_row, tot_lhp, LHP_TOT_FNT, brd=brd_bot)
        ws.merge_cells(f"B{data_row}:D{data_row}")
        ws.cell(row=data_row, column=2).alignment = L_AL
        ws.row_dimensions[data_row].height = 14
        data_row += 1

    # Subtotal per Kelompok Jenis - tanpa warna background
    for kj, sub in sub_by_kj.items():
        sub_vals = ["", f"SUB TOTAL  {kj}", "", "",
                    fz(sub[0]), fz(round(sub[1],2)), fz(sub[2]), fz(round(sub[3],2)),
                    fz(sub[4]), fz(round(sub[5],2)), fz(sub[6]), fz(round(sub[7],2)),
                    fz(sub[8]), fz(round(sub[9],2)), fz(sub[10]), fz(round(sub[11],2)),
                    sub[12], round(sub[13],2)]
        write_cells(data_row, sub_vals, SUB_FONT)
        ws.merge_cells(f"B{data_row}:D{data_row}")
        ws.cell(row=data_row, column=2).alignment = L_AL
        ws.row_dimensions[data_row].height = 16
        data_row += 1

    # Grand total - tetap berwarna
    def gsum(key): return sum(int(r.get(key) or 0) for r in rows)
    def gvol(key): return round(sum(float(r.get(key) or 0) for r in rows), 2)
    gt_vals = ["", "GRAND TOTAL", "", "",
               gsum("b_10"), gvol("v_10"), gsum("b_20"), gvol("v_20"),
               gsum("b_30"), gvol("v_30"), gsum("b_40"), gvol("v_40"),
               gsum("b_50"), gvol("v_50"), gsum("b_60"), gvol("v_60"),
               total_batang, round(total_volume, 2)]
    write_cells(data_row, gt_vals, TOT_FONT, fill=TOT_FILL)
    ws.merge_cells(f"B{data_row}:D{data_row}")
    ws.cell(row=data_row, column=2).alignment = C_AL
    ws.row_dimensions[data_row].height = 18
    tr = data_row

    # ── TTD block ─────────────────────────────────────────
    BULAN_ID = {1:'Januari',2:'Februari',3:'Maret',4:'April',5:'Mei',6:'Juni',
                7:'Juli',8:'Agustus',9:'September',10:'Oktober',11:'November',12:'Desember'}
    today   = datetime.date.today()
    tgl_ttd = f"Kenangan, {today.day} {BULAN_ID[today.month]} {today.year}"

    TTD_FONT      = Font(name="DIN Light", size=10)
    TTD_UNDERLINE = Font(name="DIN Light", size=10, bold=True, underline="single")
    TTD_REG       = Font(name="DIN Light", size=9, italic=True)
    TTD_C         = Alignment(horizontal="center", vertical="center")
    TTD_R         = Alignment(horizontal="right",  vertical="center")

    r_date = tr + 2
    ws.merge_cells(f"A{r_date}:G{r_date}")
    c_date = ws.cell(row=r_date, column=1, value=tgl_ttd)
    c_date.font = TTD_FONT; c_date.alignment = TTD_C
    ws.row_dimensions[r_date].height = 16

    r_jabatan = r_date + 2
    ws.merge_cells(f"A{r_jabatan}:G{r_jabatan}")
    c1 = ws.cell(row=r_jabatan, column=1, value=ganisph_jabatan)
    c1.font = TTD_FONT; c1.alignment = TTD_C
    ws.merge_cells(f"L{r_jabatan}:{CL(NCOLS)}{r_jabatan}")
    c2 = ws.cell(row=r_jabatan, column=12, value=kasie_jabatan)
    c2.font = TTD_FONT; c2.alignment = TTD_C
    ws.row_dimensions[r_jabatan].height = 16

    for rx in range(r_jabatan + 1, r_jabatan + 6):
        ws.row_dimensions[rx].height = 15

    r_nama = r_jabatan + 6
    ws.merge_cells(f"A{r_nama}:G{r_nama}")
    n1 = ws.cell(row=r_nama, column=1, value=ganisph_nama)
    n1.font = TTD_UNDERLINE; n1.alignment = TTD_C
    ws.merge_cells(f"L{r_nama}:{CL(NCOLS)}{r_nama}")
    n2 = ws.cell(row=r_nama, column=12, value=kasie_nama)
    n2.font = TTD_UNDERLINE; n2.alignment = TTD_C
    ws.row_dimensions[r_nama].height = 16

    if ganisph_noreg:
        r_noreg = r_nama + 1
        ws.merge_cells(f"A{r_noreg}:G{r_noreg}")
        nr = ws.cell(row=r_noreg, column=1, value=f"No. Reg. {ganisph_noreg}")
        nr.font = TTD_REG; nr.alignment = TTD_C
        ws.row_dimensions[r_noreg].height = 14

    ws.freeze_panes = "A7"

    seragamkan_font(wb)          # semua sel memakai DIN Light
    buf = io.BytesIO()
    wb.save(buf); buf.seek(0)
    fname = f"PUHH_Rekap_Daftar_LHP_{datetime.date.today().strftime('%Y%m%d')}.xlsx"
    return send_file(buf,
                     mimetype="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                     as_attachment=True, download_name=fname)


# ═══════════════════════════════════════════════════════
# TEMPLATE EXCEL LHP
# ═══════════════════════════════════════════════════════
@bp_lhp.route("/template", methods=["GET"])
@jwt_required()
def template_lhp():
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "Data LHP"

    header_fill = PatternFill("solid", fgColor="1E4976")
    header_font = Font(name="DIN Light", bold=True, color="FFFFFF", size=11)
    title_font  = Font(name="DIN Light", bold=True, size=12)
    info_font   = Font(name="DIN Light", size=9, italic=True)
    center      = Alignment(horizontal="center", vertical="center")
    left        = Alignment(horizontal="left", vertical="center")

    # ── Row 1: Judul ──
    ws.cell(row=1, column=1, value="TEMPLATE DATA LHP - PT. ITCI Kartika Utama").font = title_font
    ws.row_dimensions[1].height = 15.6

    # ── Row 2: Instruksi ──
    ws.cell(row=2, column=1,
            value="Isi ID Batang dari Data Pengukuran · No. LHP · Tanggal LHP · Sisa data otomatis diambil dari Data Pengukuran"
    ).font = info_font

    # ── Row 3: Kosong ──

    # ── Row 4: Header kolom ──
    headers = ["ID Batang", "No. LHP", "Tanggal LHP"]
    widths  = [18, 30, 11.21875]
    for col_idx, (h, w) in enumerate(zip(headers, widths), 1):
        cell = ws.cell(row=4, column=col_idx, value=h)
        cell.font      = header_font
        cell.fill      = header_fill
        cell.alignment = center
        ws.column_dimensions[openpyxl.utils.get_column_letter(col_idx)].width = w

    # ── Row 5+: Kosong (siap diisi) ──

    buf = io.BytesIO()
    wb.save(buf)
    buf.seek(0)
    return send_file(buf, mimetype="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                     as_attachment=True, download_name="PUHH_Template_LHP.xlsx")


# ═══════════════════════════════════════════════════════
# UPLOAD EXCEL LHP (validasi vs t_lhc_pengukuran)
# ═══════════════════════════════════════════════════════
@bp_lhp.route("/upload", methods=["POST"])
@jwt_required()
@role_required("operator")
def upload_lhp():
    """
    Upload Excel LHP: 3 kolom - ID Batang, No. LHP, Tanggal LHP
    ID Batang harus ada di t_lhc_pengukuran.
    Data lain diambil otomatis dari t_lhc_pengukuran.
    """
    if "file" not in request.files:
        return jsonify({"error": "File tidak ditemukan"}), 400
    f = request.files["file"]
    if not f.filename.endswith((".xlsx", ".xls")):
        return jsonify({"error": "Hanya file .xlsx yang didukung"}), 400

    uid = int(get_jwt_identity())

    try:
        wb   = openpyxl.load_workbook(f, data_only=True)
        ws   = wb.active
        rows = list(ws.iter_rows(values_only=True))
    except Exception as e:
        return jsonify({"error": f"Gagal membaca file: {str(e)}"}), 400

    if len(rows) < 2:
        return jsonify({"error": "File kosong atau tidak punya data"}), 400

    # ── Cari baris header (toleransi baris judul di awal) ──
    HEADER_ALIAS = {
        "id batang": "id_batang", "id_batang": "id_batang", "id kayu": "id_batang",
        "no. lhp": "no_lhp", "no lhp": "no_lhp", "nomor lhp": "no_lhp", "no_lhp": "no_lhp",
        "tanggal lhp": "tanggal_lhp", "tgl lhp": "tanggal_lhp", "tanggal_lhp": "tanggal_lhp",
        "tgl": "tanggal_lhp",
    }
    header_row_idx = None
    col_map = {}
    for ri, row in enumerate(rows[:10]):  # cari header di 10 baris pertama
        raw = [str(c).strip().lower() if c else "" for c in row]
        tmp = {}
        for ci, h in enumerate(raw):
            key = HEADER_ALIAS.get(h)
            if key and key not in tmp:
                tmp[key] = ci
        if "id_batang" in tmp and "no_lhp" in tmp:
            col_map = tmp
            header_row_idx = ri
            break

    if header_row_idx is None:
        return jsonify({"error": "Header kolom tidak ditemukan (ID Batang, No. LHP, Tanggal LHP). Gunakan template yang disediakan."}), 400

    missing = [k for k in ["id_batang", "no_lhp", "tanggal_lhp"] if k not in col_map]
    if missing:
        return jsonify({"error": f"Kolom tidak ditemukan: {', '.join(missing)}. Gunakan template yang disediakan."}), 400

    data_rows = rows[header_row_idx + 1:]  # baris data (setelah header)

    inserted, skipped, errors = 0, 0, []
    now = datetime.datetime.now()

    for row_idx, row in enumerate(data_rows, header_row_idx + 2):
        id_batang  = str(row[col_map["id_batang"]]).strip().upper() if row[col_map["id_batang"]] else ""
        no_lhp_val = str(row[col_map["no_lhp"]]).strip() if row[col_map["no_lhp"]] else ""
        tgl_raw    = row[col_map["tanggal_lhp"]]

        if not id_batang or id_batang in ("NONE", ""):
            continue  # skip baris kosong

        # Parse tanggal
        tgl_lhp = None
        if tgl_raw:
            if isinstance(tgl_raw, (datetime.date, datetime.datetime)):
                tgl_lhp = tgl_raw.date() if hasattr(tgl_raw, "date") else tgl_raw
            else:
                try: tgl_lhp = datetime.date.fromisoformat(str(tgl_raw).strip())
                except Exception:
                    logger.warning("Baris %s: gagal parse tanggal_lhp '%s', diabaikan", row_idx, tgl_raw, exc_info=True)

        # Tolak jika ID sudah ada di LHP (ID Batang harus unique)
        if query("SELECT 1 FROM t_lhp_batang WHERE id_kayu=%s", (id_batang,), one=True):
            errors.append({"baris": row_idx, "id_batang": id_batang,
                           "error": "ID Batang sudah ada di LHP (duplikat tidak diizinkan)"})
            skipped += 1
            continue

        # Cari di t_lhc_pengukuran
        lhc = query("SELECT * FROM t_lhc_pengukuran WHERE id_kayu=%s AND status_lhp='BELUM_LHP'",
                    (id_batang,), one=True)
        if not lhc:
            errors.append({"baris": row_idx, "id_batang": id_batang,
                           "error": "ID Batang tidak ditemukan di Data Pengukuran atau sudah jadi LHP"})
            continue

        d_rata  = float(lhc["diameter_rata_cm"] or 0)
        panjang = float(lhc["panjang_m"] or 0)
        volume  = float(lhc["volume_m3"] or 0) or hitung_volume(d_rata, panjang)
        id_kayu = id_batang

        try:
            execute("""
                INSERT INTO t_lhp_batang
                  (id_kayu, id_barcode, tahun_produksi, kode_blok, tpk_hutan,
                   petak, jenis, kelompok_jenis, no_pohon,
                   panjang_m, diameter_pangkal_cm, diameter_ujung_cm,
                   diameter_rata_cm, volume_m3, gr, pct_gr, vol_gr,
                   keterangan, sortimen, no_lhp, tanggal_lhp,
                   status_baris, sumber_pengukuran_id, created_by)
                VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,0,0,0,%s,'KB',%s,%s,'AKTIF',%s,%s)
            """, (
                id_kayu,
                lhc.get("id_barcode"),
                datetime.date.today().year,
                lhc["kode_blok"],
                "TPK-HTN-KM88",
                lhc["petak"],
                lhc["jenis"],
                lhc["kelompok_jenis"],
                lhc.get("no_pohon"),
                panjang,
                float(lhc.get("diameter_pangkal_cm") or 0),
                float(lhc.get("diameter_ujung_cm") or 0),
                d_rata, volume,
                lhc.get("keterangan"),
                no_lhp_val or None,
                tgl_lhp,
                lhc["id"], uid
            ))
            execute("""
                UPDATE t_lhc_pengukuran
                SET status_lhp='SUDAH_LHP', id_lhp_kayu=%s, tgl_lhp=%s, created_by_lhp=%s
                WHERE id=%s
            """, (id_kayu, now, uid, lhc["id"]))
            inserted += 1
        except Exception as e:
            errors.append({"baris": row_idx, "id_batang": id_batang, "error": ramah(e)})

    ok = inserted > 0
    return jsonify({
        "ok": ok,
        "inserted": inserted,
        "skipped": skipped,
        "errors": len(errors) - skipped,
        "error_detail": errors[:50],
        "pesan": f"{inserted} data baru berhasil diinsert"
                 + (f", {skipped} ID sudah ada (dilewati)" if skipped else "")
                 + (f", {len(errors) - skipped} error lainnya" if (len(errors) - skipped) > 0 else "")
    }), 201 if ok else 400


# ═══════════════════════════════════════════════════════
# GENERATE DARI PENGUKURAN (alias untuk generate-dari-lhc)
# ═══════════════════════════════════════════════════════
@bp_lhp.route("/generate-dari-pengukuran", methods=["POST"])
@jwt_required()
@role_required("operator")
def generate_dari_pengukuran():
    """
    Alias: sama dengan generate-dari-lhc tapi menerima pengukuran_ids
    (frontend memanggil endpoint ini)
    """
    d    = request.get_json() or {}
    uid  = int(get_jwt_identity())

    pengukuran_ids = d.get("pengukuran_ids", [])
    if not pengukuran_ids:
        return jsonify({"error": "pengukuran_ids tidak boleh kosong"}), 400
    if len(pengukuran_ids) > 500:
        return jsonify({"error": "Maksimum 500 batang per proses"}), 400

    tahun      = int(d.get("tahun_produksi", datetime.date.today().year))
    tpk_hutan  = d.get("tpk_hutan", "TPK-HTN-KM88")
    kontraktor = d.get("kontraktor", "")
    prefix     = d.get("prefix_id", f"A{str(tahun)[2:]}")
    no_lhp_val = d.get("no_lhp", "")
    tgl_lhp    = d.get("tanggal_lhp", None)

    placeholders = ",".join(["%s"] * len(pengukuran_ids))
    lhc_rows = query(f"""
        SELECT * FROM t_lhc_pengukuran
        WHERE id IN ({placeholders}) AND status_lhp='BELUM_LHP'
        ORDER BY kode_blok, petak, no_pohon
    """, pengukuran_ids)

    if not lhc_rows:
        return jsonify({"error": "Tidak ada data Pengukuran valid (sudah jadi LHP atau tidak ditemukan)"}), 400

    inserted, errors = [], []
    now = datetime.datetime.now()

    with transaction() as conn:
        cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)

        # Kunci advisory per prefix: FOR UPDATE di bawah tidak mengunci apa pun bila belum
        # ada baris berprefix itu, sehingga dua request bersamaan mengambil nomor yang sama.
        cur.execute("SELECT pg_advisory_xact_lock(hashtext(%s))", (prefix,))
        cur.execute(
            "SELECT id_kayu FROM t_lhp_batang WHERE id_kayu LIKE %s "
            "ORDER BY id_kayu DESC LIMIT 1 FOR UPDATE",
            (f"{prefix}%",)
        )
        last = cur.fetchone()
        nomor = 1
        if last:
            try: nomor = int(last["id_kayu"][len(prefix):]) + 1
            except Exception:
                logger.warning("Gagal parse suffix ID '%s', fallback nomor=1", last["id_kayu"], exc_info=True)

        for lhc in lhc_rows:
            id_kayu = f"{prefix}{nomor:04d}"
            nomor  += 1
            cur.execute("SELECT 1 FROM t_lhp_batang WHERE id_kayu=%s", (id_kayu,))
            while cur.fetchone():
                id_kayu = f"{prefix}{nomor:04d}"
                nomor  += 1
                cur.execute("SELECT 1 FROM t_lhp_batang WHERE id_kayu=%s", (id_kayu,))

            d_rata  = float(lhc["diameter_rata_cm"] or 0)
            panjang = float(lhc["panjang_m"] or 0)
            volume  = float(lhc["volume_m3"] or 0) or hitung_volume(d_rata, panjang)

            cur.execute("SAVEPOINT sp_lhc_item")
            try:
                cur.execute("""
                    INSERT INTO t_lhp_batang
                      (id_kayu, id_barcode, tahun_produksi, kode_blok, tahun_rkt,
                       tpk_hutan, petak, jenis, kelompok_jenis, no_pohon,
                       panjang_m, diameter_pangkal_cm, diameter_ujung_cm,
                       diameter_rata_cm, volume_m3, gr, pct_gr, vol_gr,
                       keterangan, sortimen, kontraktor, no_lhp, tanggal_lhp,
                       status_baris, sumber_pengukuran_id, created_by)
                    VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,0,0,0,%s,'KB',%s,%s,%s,'AKTIF',%s,%s)
                """, (
                    id_kayu,
                    lhc.get("id_barcode"),
                    tahun,
                    lhc["kode_blok"],
                    str(tahun),
                    tpk_hutan,
                    lhc["petak"],
                    lhc["jenis"],
                    lhc["kelompok_jenis"],
                    lhc.get("no_pohon"),
                    panjang,
                    float(lhc.get("diameter_pangkal_cm") or 0),
                    float(lhc.get("diameter_ujung_cm") or 0),
                    d_rata, volume,
                    lhc.get("keterangan"),
                    kontraktor,
                    no_lhp_val or None,
                    tgl_lhp,
                    lhc["id"], uid
                ))
                cur.execute("""
                    UPDATE t_lhc_pengukuran
                    SET status_lhp='SUDAH_LHP', id_lhp_kayu=%s, tgl_lhp=%s, created_by_lhp=%s
                    WHERE id=%s
                """, (id_kayu, now, uid, lhc["id"]))
                cur.execute("RELEASE SAVEPOINT sp_lhc_item")
                inserted.append({"lhc_id": lhc["id"], "id_kayu": id_kayu, "jenis": lhc["jenis"]})
            except Exception as e:
                cur.execute("ROLLBACK TO SAVEPOINT sp_lhc_item")
                errors.append({"lhc_id": lhc["id"], "error": ramah(e)})

    return jsonify({
        "ok":       len(errors) == 0,
        "berhasil": len(inserted),
        "gagal":    len(errors),
        "data":     inserted[:50],
        "errors":   errors[:10],
        "pesan":    f"{len(inserted)} batang LHP berhasil dibuat dari data Pengukuran"
                    + (f", {len(errors)} gagal" if errors else ""),
    }), 201 if inserted else 400
