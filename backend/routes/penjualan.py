"""
routes/penjualan.py - Modul Penjualan SIPUHH v2
"""
import logging
import math, csv, io, datetime, json
import psycopg2.extras
from flask import Blueprint, jsonify, request, Response, send_file
from utils.galat import ramah
from flask_jwt_extended import jwt_required, get_jwt, get_jwt_identity
from database import query, execute, execute_returning, transaction
from utils.auth_helper import role_required, edit_required
from utils.diameter import (kelas_from_diameter, sortimen_from_kelas,
                            sortimen_from_diameter, enrich_row)
from services.docx_service import buat_rekap_skshhk
from services.email_service import kirim_email, config_tersedia
import openpyxl
from openpyxl.styles import Font, PatternFill, Alignment, Border, Side
from services.excel_print import cetak_penuh

bp_penjualan = Blueprint("penjualan", __name__, url_prefix="/api/penjualan")
logger = logging.getLogger(__name__)

def resolve_stok(id_kayu):
    """Cek ketersediaan ID di LHP atau Bucking.
    Mendukung lookup by id_kayu, id_barcode, id_potongan, atau id_barcode_potongan.
    Returns: (record, is_bucking, error_msg)
    """
    # Cek LHP batang (by id_kayu atau id_barcode)
    lhp = query("SELECT id_kayu,volume_m3,status_baris FROM t_lhp_batang WHERE id_kayu=%s OR id_barcode=%s",(id_kayu,id_kayu),one=True)
    if lhp:
        if lhp["status_baris"] != "AKTIF":
            return None, False, f"Status batang '{lhp['status_baris']}'"
        if query("SELECT 1 FROM t_penjualan WHERE id_kayu=%s AND is_bucking=FALSE",(lhp["id_kayu"],),one=True):
            return None, False, "Sudah terjual"
        return lhp, False, None
    # Cek potongan bucking (by id_potongan atau id_barcode_potongan)
    pot = query("""
        SELECT bk.id_potongan AS id_kayu, bk.volume_m3, bk.status AS status_baris
        FROM t_bucking bk WHERE bk.id_potongan=%s OR bk.id_barcode_potongan=%s
    """,(id_kayu,id_kayu),one=True)
    if pot:
        if pot["status_baris"] != "AKTIF":
            return None, True, f"Potongan status '{pot['status_baris']}'"
        if query("SELECT 1 FROM t_penjualan WHERE id_kayu=%s AND is_bucking=TRUE",(pot["id_kayu"],),one=True):
            return None, True, "Potongan sudah terjual"
        return pot, True, None
    return None, False, "ID tidak ditemukan di LHP maupun Bucking"

def validasi_jual(d, partial=False):
    errs = []
    if not partial:
        for f,lbl in [("id_kayu","ID Kayu"),("no_skshhk","No. SKSHHK"),
                      ("tanggal_skshhk","Tanggal"),("pembeli","Pembeli")]:
            if not d.get(f): errs.append(f"{lbl} wajib diisi")
    if d.get("volume_jual") is not None:
        try:
            if not (0 < float(d["volume_jual"]) < 1e9): errs.append("Volume jual harus > 0")
        except (TypeError, ValueError): errs.append("Volume jual harus angka")
    return errs

def audit(tabel, rid, aksi, lama, baru, uid):
    try:
        execute("INSERT INTO audit_log(tabel,record_id,aksi,data_lama,data_baru,user_id) VALUES(%s,%s,%s,%s,%s,%s)",
                (tabel, str(rid), aksi,
                 json.dumps(lama) if lama else None,
                 json.dumps(baru)  if baru  else None, uid))
    except Exception:
        logger.error("Gagal insert audit_log tabel=%s rid=%s aksi=%s", tabel, rid, aksi, exc_info=True)

# LIST
@bp_penjualan.route("", methods=["GET"])
@jwt_required()
def list_penjualan():
    page     = max(1, int(request.args.get("page",1)))
    per_page = min(200, max(10, int(request.args.get("per_page",50))))
    search   = request.args.get("q","").strip()
    pembeli  = request.args.get("pembeli","")
    tujuan  = request.args.get("tujuan", "")
    skshhk   = request.args.get("skshhk","")
    tgl_dari = request.args.get("tgl_dari","")
    tgl_ke   = request.args.get("tgl_ke","")
    sort_by  = request.args.get("sort","tanggal_skshhk")
    sort_dir = "DESC" if request.args.get("dir","desc").lower()=="desc" else "ASC"
    sort_ok  = {"id","id_kayu","no_skshhk","tanggal_skshhk","pembeli","volume_jual","created_at"}
    if sort_by not in sort_ok: sort_by="tanggal_skshhk"

    where, params = ["1=1"],[]
    if search:
        where.append("(p.id_kayu ILIKE %s OR p.no_skshhk ILIKE %s OR p.pembeli ILIKE %s)")
        like=f"%{search}%"; params+=[like,like,like]
    if pembeli:  where.append("p.pembeli ILIKE %s");    params.append(f"%{pembeli}%")
    # Filter tujuan: cocokkan tujuan_skshhk DAN tujuan/alamat/lokasi bongkar
    # pada BAP yang memuat batang itu — tujuan akhir barang sering hanya
    # tertulis di BAP (mis. "UD. Berkat Bersama"), bukan di kolom SKSHHK.
    if tujuan:
        where.append("""(p.tujuan_skshhk ILIKE %s OR EXISTS (
            SELECT 1 FROM t_ba_detail d2
            JOIN t_berita_acara b2 ON b2.id = d2.id_ba
            WHERE d2.id_kayu = p.id_kayu
              AND (b2.tujuan_pembeli ILIKE %s OR b2.lokasi_bongkar ILIKE %s
                   OR b2.alamat_pembeli ILIKE %s)))""")
        params += [f"%{tujuan}%"] * 4
    if skshhk:   where.append("p.no_skshhk ILIKE %s"); params.append(f"%{skshhk}%")
    if tgl_dari: where.append("p.tanggal_skshhk>=%s"); params.append(tgl_dari)
    if tgl_ke:   where.append("p.tanggal_skshhk<=%s"); params.append(tgl_ke)
    w=" AND ".join(where)
    total=query(f"SELECT COUNT(*) AS n FROM t_penjualan p WHERE {w}",params,one=True)["n"]
    rows=query(f"""
        SELECT p.id,p.id_kayu,p.no_skshhk,p.no_dkb,p.tanggal_skshhk,p.pembeli,
               p.tujuan_skshhk,p.volume_jual,p.keterangan,p.po_perjanjian,p.created_at,
               p.is_bucking, bk.id_batang_induk AS id_kayu_bucking,
               COALESCE(lb.jenis,l.jenis) AS jenis,
               COALESCE(lb.kelompok_jenis,l.kelompok_jenis) AS kelompok_jenis,
               COALESCE(lb.kelompok_diameter,l.kelompok_diameter) AS kelompok_diameter,
               COALESCE(lb.diameter_rata_cm,l.diameter_rata_cm) AS diameter_rata_cm,
               COALESCE(lb.panjang_m,l.panjang_m) AS panjang_m,
               COALESCE(lb.kode_blok,l.kode_blok) AS kode_blok
        FROM t_penjualan p
        LEFT JOIN t_lhp_batang l ON l.id_kayu=p.id_kayu AND p.is_bucking=FALSE
        LEFT JOIN t_bucking bk ON bk.id_potongan=p.id_kayu AND p.is_bucking=TRUE
        LEFT JOIN t_lhp_batang lb ON lb.id_kayu=bk.id_batang_induk
        WHERE {w} ORDER BY p.{sort_by} {sort_dir} LIMIT %s OFFSET %s
    """, params+[per_page,(page-1)*per_page])
    return jsonify({"data":rows,"pagination":{"page":page,"per_page":per_page,"total":total,
                    "total_pages":math.ceil(total/per_page) if total else 1}})

# STATS
@bp_penjualan.route("/stats", methods=["GET"])
@jwt_required()
def stats_penjualan():
    s=query("""SELECT COUNT(*) AS total_transaksi, COUNT(DISTINCT no_skshhk) AS total_skshhk,
               COUNT(DISTINCT pembeli) AS total_pembeli,
               ROUND(SUM(volume_jual)::numeric, 2) AS total_volume,
               ROUND(AVG(volume_jual)::numeric, 2) AS rata_volume
               FROM t_penjualan""",one=True)
    per_pembeli=query("""SELECT p.pembeli,
                             COUNT(*) AS batang,
                             ROUND(SUM(p.volume_jual)::numeric, 2)::float AS volume,
                             COUNT(*) FILTER(WHERE l.kelompok_jenis='Meranti') AS meranti_batang,
                             ROUND(COALESCE(SUM(p.volume_jual) FILTER(WHERE l.kelompok_jenis='Meranti'),0)::numeric, 2)::float AS meranti_volume,
                             COUNT(*) FILTER(WHERE l.kelompok_jenis='RC') AS rc_batang,
                             ROUND(COALESCE(SUM(p.volume_jual) FILTER(WHERE l.kelompok_jenis='RC'),0)::numeric, 2)::float AS rc_volume
                         FROM t_penjualan p
                         LEFT JOIN t_lhp_batang l ON l.id_kayu=p.id_kayu
                         GROUP BY p.pembeli ORDER BY volume DESC""")
    per_bulan=query("""SELECT TO_CHAR(tanggal_skshhk,'YYYY-MM') AS bulan,
                        COUNT(*) AS batang, ROUND(SUM(volume_jual)::numeric, 2) AS volume,
                        COUNT(DISTINCT no_skshhk) AS skshhk
                        FROM t_penjualan WHERE tanggal_skshhk IS NOT NULL
                        GROUP BY TO_CHAR(tanggal_skshhk,'YYYY-MM') ORDER BY bulan DESC LIMIT 18""")
    per_jenis=query("""SELECT l.jenis, l.kelompok_jenis, COUNT(*) AS batang,
                        ROUND(SUM(p.volume_jual)::numeric, 2) AS volume
                        FROM t_penjualan p JOIN t_lhp_batang l ON l.id_kayu=p.id_kayu
                        GROUP BY l.jenis,l.kelompok_jenis ORDER BY volume DESC LIMIT 20""")
    # daftar tujuan SKSHHK untuk isian filter (hanya yang terpakai)
    per_tujuan=query("""SELECT tujuan_skshhk AS tujuan, COUNT(*) AS batang,
                            ROUND(SUM(volume_jual)::numeric, 2)::float AS volume
                        FROM t_penjualan
                        WHERE COALESCE(TRIM(tujuan_skshhk),'') <> ''
                        GROUP BY 1 ORDER BY 1""")
    return jsonify({"summary":s,"per_pembeli":per_pembeli,"per_bulan":per_bulan,
                    "per_jenis":per_jenis,"per_tujuan":per_tujuan})

# STOK LIVE
@bp_penjualan.route("/stok-live", methods=["GET"])
@jwt_required()
def stok_live():
    rows=query("""SELECT kode_blok AS blok,kelompok_jenis,kelompok_diameter,
                  COUNT(*) AS stok_batang, ROUND(SUM(volume_m3)::numeric, 2) AS stok_volume
                  FROM t_lhp_batang WHERE status_baris='AKTIF'
                  GROUP BY kode_blok,kelompok_jenis,kelompok_diameter ORDER BY kode_blok,kelompok_jenis""")
    total=query("SELECT COUNT(*) AS n, ROUND(SUM(volume_m3)::numeric, 2) AS v FROM t_lhp_batang WHERE status_baris='AKTIF'",one=True)
    return jsonify({"stok":rows,"total_batang":total["n"],"total_volume":total["v"]})

# CEK STOK
@bp_penjualan.route("/cek-stok/<id_kayu>", methods=["GET"])
@jwt_required()
def cek_stok(id_kayu):
    id_kayu=id_kayu.upper()
    # Cek LHP batang dulu (by id_kayu atau id_barcode)
    batang=query("""SELECT l.id_kayu,l.jenis,l.kelompok_jenis,l.volume_m3,l.diameter_rata_cm,
                    l.panjang_m,l.kode_blok,l.status_baris,p.no_skshhk,p.pembeli,p.tanggal_skshhk
                    FROM t_lhp_batang l LEFT JOIN t_penjualan p ON p.id_kayu=l.id_kayu AND p.is_bucking=FALSE
                    WHERE l.id_kayu=%s OR l.id_barcode=%s""",(id_kayu,id_kayu),one=True)
    if batang:
        if batang["status_baris"]=="DIBUCKING":
            pots=query("""SELECT id_potongan, volume_m3 FROM t_bucking
                          WHERE id_batang_induk=%s AND status='AKTIF'
                          ORDER BY no_urut_potongan""",
                       (batang["id_kayu"],)) or []
            return jsonify({"tersedia":False,"status":"DIBUCKING",
                            "pesan":f"Di-bucking - {len(pots)} potongan tersedia",
                            "potongan_aktif":[{"id":p["id_potongan"],"vol":float(p["volume_m3"])} for p in pots],
                            "batang":batang})
        tersedia=batang["status_baris"]=="AKTIF"
        return jsonify({"tersedia":tersedia,"status":batang["status_baris"],
                        "pesan":"Tersedia" if tersedia else f"Tidak tersedia ({batang['status_baris']})","batang":batang})
    # Cek potongan bucking (by id_potongan atau id_barcode_potongan)
    pot=query("""SELECT bk.id_potongan AS id_kayu, bk.volume_m3, bk.status AS status_baris,
                 bk.diameter_rata_cm, bk.panjang_m, bk.id_batang_induk,
                 lb.jenis, lb.kelompok_jenis, lb.kode_blok,
                 p.no_skshhk, p.pembeli, p.tanggal_skshhk
                 FROM t_bucking bk
                 LEFT JOIN t_lhp_batang lb ON lb.id_kayu=bk.id_batang_induk
                 LEFT JOIN t_penjualan p ON p.id_kayu=bk.id_potongan AND p.is_bucking=TRUE
                 WHERE bk.id_potongan=%s OR bk.id_barcode_potongan=%s""",(id_kayu,id_kayu),one=True)
    if not pot: return jsonify({"tersedia":False,"status":"TIDAK_ADA","pesan":"ID tidak ditemukan"}),404
    tersedia=pot["status_baris"]=="AKTIF"
    return jsonify({"tersedia":tersedia,"status":pot["status_baris"],"is_bucking":True,
                    "pesan":"Tersedia (potongan bucking)" if tersedia else f"Tidak tersedia ({pot['status_baris']})","batang":pot})

# DAFTAR SKSHHK
@bp_penjualan.route("/skshhk", methods=["GET"])
@jwt_required()
def list_skshhk():
    rows=query("""SELECT no_skshhk,no_dkb,tanggal_skshhk,pembeli,
                  COUNT(*) AS batang, ROUND(SUM(volume_jual)::numeric, 2) AS volume
                  FROM t_penjualan WHERE no_skshhk IS NOT NULL
                  GROUP BY no_skshhk,no_dkb,tanggal_skshhk,pembeli ORDER BY tanggal_skshhk DESC""")
    return jsonify(rows)

@bp_penjualan.route("/skshhk/<no_skshhk>", methods=["GET"])
@jwt_required()
def detail_skshhk(no_skshhk):
    rows=query("""SELECT p.id,p.id_kayu,p.volume_jual,p.keterangan,l.jenis,l.kelompok_jenis,
                  l.kelompok_diameter,l.diameter_rata_cm,l.panjang_m,l.kode_blok,
                  p.pembeli,p.tanggal_skshhk,p.no_dkb
                  FROM t_penjualan p LEFT JOIN t_lhp_batang l ON l.id_kayu=p.id_kayu
                  WHERE p.no_skshhk=%s ORDER BY p.id""",(no_skshhk,))
    if not rows: return jsonify({"error":"SKSHHK tidak ditemukan"}),404
    total_v=sum(float(r["volume_jual"] or 0) for r in rows)
    return jsonify({"no_skshhk":no_skshhk,"pembeli":rows[0]["pembeli"],
                    "tanggal":rows[0]["tanggal_skshhk"],"no_dkb":rows[0]["no_dkb"],
                    "total_batang":len(rows),"total_volume":round(total_v, 2),"batang":rows})

# DETAIL TRANSAKSI
@bp_penjualan.route("/<int:id_jual>", methods=["GET"])
@jwt_required()
def detail_penjualan(id_jual):
    row=query("""SELECT p.*,l.jenis,l.kelompok_jenis,l.kelompok_diameter,
                 l.diameter_rata_cm,l.panjang_m,l.volume_m3,l.kode_blok
                 FROM t_penjualan p LEFT JOIN t_lhp_batang l ON l.id_kayu=p.id_kayu
                 WHERE p.id=%s""",(id_jual,),one=True)
    if not row: return jsonify({"error":"Transaksi tidak ditemukan"}),404
    return jsonify(row)

def resolve_customer(d):
    """(id_customer, kode_customer) untuk pembeli sebuah penjualan.

    Pembeli = Customer (m_customer, satu daftar; migrasi 0052). Prioritas: `id_customer` dari pilihan
    di layar (harus ada); jika tidak, nama yang cocok TEPAT SATU customer (huruf besar/kecil dan spasi
    diabaikan). Tidak ketemu = (None, None): penjualan tetap tersimpan dengan nama teks `pembeli`.
    """
    try:
        cid = int(d.get("id_customer")) if d.get("id_customer") not in (None, "") else None
    except (TypeError, ValueError):
        cid = None
    if cid:
        r = query("SELECT id, kode_customer FROM m_customer WHERE id=%s", (cid,), one=True)
        if r:
            return r["id"], r["kode_customer"]
    nama = (d.get("pembeli") or "").strip()
    if nama:
        rows = query("SELECT id, kode_customer FROM m_customer "
                     "WHERE LOWER(TRIM(nama_customer))=LOWER(TRIM(%s)) LIMIT 2", (nama,)) or []
        if len(rows) == 1:
            return rows[0]["id"], rows[0]["kode_customer"]
    return None, None


# TAMBAH PENJUALAN
@bp_penjualan.route("", methods=["POST"])
@jwt_required()
@role_required("operator")
def tambah_penjualan():
    d=request.get_json() or {}
    uid=int(get_jwt_identity())

    # Mode multi-batang per SKSHHK
    if "batang" in d:
        batang_list=d["batang"]
        if not isinstance(batang_list,list) or not batang_list:
            return jsonify({"error":"Field 'batang' harus list non-kosong"}),400
        for f,lbl in [("no_skshhk","No. SKSHHK"),("pembeli","Pembeli"),("tanggal_skshhk","Tanggal")]:
            if not d.get(f): return jsonify({"error":f"{lbl} wajib diisi"}),400
        id_cust, kode_cust = resolve_customer(d)

        inserted,errors=[],[]
        logger.info("BULK PENJUALAN skshhk=%s uid=%s total=%d", d["no_skshhk"], uid, len(batang_list))
        for i,item in enumerate(batang_list):
            id_kayu=(item.get("id_kayu") or "").strip().upper()
            if not id_kayu: errors.append({"index":i,"error":"id_kayu kosong"}); continue
            rec,is_bck,err=resolve_stok(id_kayu)
            if err:
                logger.warning("resolve_stok GAGAL id=%s err=%s", id_kayu, err)
                errors.append({"index":i,"id_kayu":id_kayu,"error":err}); continue
            id_db=rec["id_kayu"]  # canonical ID dari DB (handle barcode lookup)
            vol=float(item.get("volume_jual") or rec["volume_m3"])
            logger.info("INSERT penjualan id_db=%s is_bck=%s vol=%s", id_db, is_bck, vol)
            try:
                with transaction() as conn:
                    cur = conn.cursor()
                    cur.execute("""INSERT INTO t_penjualan(id_kayu,no_skshhk,no_dkb,tanggal_skshhk,pembeli,
                               tujuan_skshhk,volume_jual,keterangan,po_perjanjian,is_bucking,created_by,
                               alat_angkut,jenis_kendaraan,id_customer,kode_pembeli)
                               VALUES(%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)""",
                            (id_db,d["no_skshhk"],d.get("no_dkb"),d["tanggal_skshhk"],d["pembeli"],
                             d.get("tujuan_skshhk",d["pembeli"]),vol,
                             item.get("keterangan","Penjualan"),d.get("po_perjanjian"),is_bck,uid,
                             d.get("alat_angkut"),d.get("jenis_kendaraan"),id_cust,kode_cust))
                    if is_bck:
                        cur.execute("UPDATE t_bucking SET status='TERJUAL',updated_at=NOW() WHERE id_potongan=%s",(id_db,))
                    else:
                        cur.execute("UPDATE t_lhp_batang SET status_baris='TERJUAL',updated_at=NOW() WHERE id_kayu=%s",(id_db,))
                inserted.append(id_db)
                logger.info("INSERT OK id_db=%s", id_db)
            except Exception as e:
                logger.error("INSERT GAGAL id=%s is_bck=%s err=%s", id_kayu, is_bck, e, exc_info=True)
                errors.append({"index":i,"id_kayu":id_kayu,"error":ramah(e)})

        return jsonify({"ok":len(errors)==0,"inserted":len(inserted),"errors":len(errors),
                        "inserted_ids":inserted,"error_detail":errors[:10],"no_skshhk":d["no_skshhk"]}), 201 if inserted else 400

    # Mode single
    errs=validasi_jual(d)
    if errs: return jsonify({"error":"Validasi gagal","detail":errs}),400
    id_kayu=d["id_kayu"].strip().upper()
    rec,is_bck,err=resolve_stok(id_kayu)
    if err: return jsonify({"error":err}),400
    id_db=rec["id_kayu"]  # canonical ID dari DB

    vol=float(d.get("volume_jual") or rec["volume_m3"])
    id_cust, kode_cust = resolve_customer(d)
    with transaction() as conn:
        cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
        cur.execute("""INSERT INTO t_penjualan(id_kayu,no_skshhk,no_dkb,tanggal_skshhk,
                       pembeli,tujuan_skshhk,volume_jual,keterangan,po_perjanjian,is_bucking,created_by,
                       alat_angkut,jenis_kendaraan,id_customer,kode_pembeli)
                       VALUES(%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
                       RETURNING id,id_kayu,no_skshhk,pembeli,volume_jual,tanggal_skshhk""",
                    (id_db,d["no_skshhk"],d.get("no_dkb"),d["tanggal_skshhk"],d["pembeli"],
                     d.get("tujuan_skshhk",d["pembeli"]),vol,
                     d.get("keterangan","Penjualan"),d.get("po_perjanjian"),is_bck,uid,
                     d.get("alat_angkut"),d.get("jenis_kendaraan"),id_cust,kode_cust))
        result = dict(cur.fetchone())
        if is_bck:
            cur.execute("UPDATE t_bucking SET status='TERJUAL',updated_at=NOW() WHERE id_potongan=%s",(id_db,))
        else:
            cur.execute("UPDATE t_lhp_batang SET status_baris='TERJUAL',updated_at=NOW() WHERE id_kayu=%s",(id_db,))
    audit("t_penjualan",result["id"],"INSERT",None,result,uid)
    return jsonify({"ok":True,"transaksi":result}),201

# EDIT
@bp_penjualan.route("/<int:id_jual>", methods=["PUT"])
@jwt_required()
@edit_required()
def edit_penjualan(id_jual):
    d=request.get_json() or {}
    existing=query("SELECT * FROM t_penjualan WHERE id=%s",(id_jual,),one=True)
    if not existing: return jsonify({"error":"Tidak ditemukan"}),404
    errs=validasi_jual(d,partial=True)
    if errs: return jsonify({"error":"Validasi gagal","detail":errs}),400
    if d.get("volume_jual") is not None:
        # Volume terjual tidak boleh melebihi volume batang/potongan di LHP/Bucking.
        if existing["is_bucking"]:
            asal=query("SELECT volume_m3 FROM t_bucking WHERE id_potongan=%s",(existing["id_kayu"],),one=True)
        else:
            asal=query("SELECT volume_m3 FROM t_lhp_batang WHERE id_kayu=%s",(existing["id_kayu"],),one=True)
        if asal and asal["volume_m3"] is not None and float(d["volume_jual"])>float(asal["volume_m3"])+0.0001:
            return jsonify({"error":f"Volume jual {float(d['volume_jual']):.4f} m³ melebihi volume batang "
                                    f"({float(asal['volume_m3']):.4f} m³)."}),400
    editable=["no_skshhk","no_dkb","tanggal_skshhk","pembeli","tujuan_skshhk","volume_jual","keterangan","po_perjanjian"]
    sets,vals=[],[]
    for f in editable:
        if f in d: sets.append(f"{f}=%s"); vals.append(d[f])
    if "pembeli" in d or "id_customer" in d:
        cid,kode=resolve_customer({"id_customer":d.get("id_customer"),
                                   "pembeli":d.get("pembeli") or existing.get("pembeli")})
        sets+=["id_customer=%s","kode_pembeli=%s"]; vals+=[cid,kode]
    if not sets: return jsonify({"error":"Tidak ada field yang diubah"}),400
    vals.append(id_jual)
    execute(f"UPDATE t_penjualan SET {', '.join(sets)} WHERE id=%s",vals)
    updated=query("SELECT * FROM t_penjualan WHERE id=%s",(id_jual,),one=True)
    audit("t_penjualan",id_jual,"UPDATE",existing,updated,int(get_jwt_identity()))
    return jsonify({"ok":True,"transaksi":updated})

# BATAL
@bp_penjualan.route("/<int:id_jual>", methods=["DELETE"])
@jwt_required()
@edit_required()
def batal_penjualan(id_jual):
    existing=query("SELECT * FROM t_penjualan WHERE id=%s",(id_jual,),one=True)
    if not existing: return jsonify({"error":"Tidak ditemukan"}),404
    alasan=(request.get_json() or {}).get("alasan","")
    with transaction() as conn:
        cur = conn.cursor()
        cur.execute("DELETE FROM t_penjualan WHERE id=%s",(id_jual,))
        if existing.get("is_bucking"):
            cur.execute("UPDATE t_bucking SET status='AKTIF',updated_at=NOW() WHERE id_potongan=%s",(existing["id_kayu"],))
        else:
            cur.execute("SELECT 1 FROM t_penjualan WHERE id_kayu=%s AND is_bucking=FALSE AND id!=%s",(existing["id_kayu"],id_jual))
            if not cur.fetchone():
                cur.execute("UPDATE t_lhp_batang SET status_baris='AKTIF',updated_at=NOW() WHERE id_kayu=%s",(existing["id_kayu"],))
    audit("t_penjualan",id_jual,"DELETE",existing,{"alasan":alasan},int(get_jwt_identity()))
    return jsonify({"ok":True,"pesan":f"Transaksi dibatalkan, batang {existing['id_kayu']} kembali ke stok"})

# ═══════════════════════════════════════════════════════
# DAFTAR KAYU BULAT - Export Excel per SKSHHK
# ═══════════════════════════════════════════════════════
@bp_penjualan.route("/daftar-kayu-bulat", methods=["GET"])
@jwt_required()
def daftar_kayu_bulat():
    no_skshhk = request.args.get("no_skshhk", "").strip()
    tgl_dari  = request.args.get("tgl_dari", "")
    tgl_ke    = request.args.get("tgl_ke", "")
    pembeli   = request.args.get("pembeli", "")

    tujuan   = request.args.get("tujuan", "")
    where, params = ["1=1"], []
    if no_skshhk: where.append("p.no_skshhk=%s");           params.append(no_skshhk)
    if tgl_dari:  where.append("p.tanggal_skshhk>=%s");      params.append(tgl_dari)
    if tgl_ke:    where.append("p.tanggal_skshhk<=%s");      params.append(tgl_ke)
    if pembeli:   where.append("p.pembeli ILIKE %s");         params.append(f"%{pembeli}%")
    # Filter tujuan: cocokkan tujuan_skshhk DAN tujuan/alamat/lokasi bongkar
    # pada BAP yang memuat batang itu — tujuan akhir barang sering hanya
    # tertulis di BAP (mis. "UD. Berkat Bersama"), bukan di kolom SKSHHK.
    if tujuan:
        where.append("""(p.tujuan_skshhk ILIKE %s OR EXISTS (
            SELECT 1 FROM t_ba_detail d2
            JOIN t_berita_acara b2 ON b2.id = d2.id_ba
            WHERE d2.id_kayu = p.id_kayu
              AND (b2.tujuan_pembeli ILIKE %s OR b2.lokasi_bongkar ILIKE %s
                   OR b2.alamat_pembeli ILIKE %s)))""")
        params += [f"%{tujuan}%"] * 4
    w = " AND ".join(where)

    rows = query(f"""
        SELECT
            p.no_skshhk,
            COALESCE(bk.id_barcode_potongan, lb.id_barcode, l.id_barcode) AS id_barcode,
            COALESCE(lb.jenis,    l.jenis)               AS jenis,
            COALESCE(lb.kelompok_jenis, l.kelompok_jenis) AS kelompok_jenis,
            COALESCE(lb.no_pohon, l.no_pohon)            AS no_pohon,
            COALESCE(bk.panjang_m, l.panjang_m)          AS panjang_m,
            COALESCE(bk.diameter_pangkal_cm, l.diameter_pangkal_cm) AS diameter_pangkal_cm,
            COALESCE(bk.diameter_ujung_cm,   l.diameter_ujung_cm)   AS diameter_ujung_cm,
            COALESCE(bk.diameter_rata_cm,    l.diameter_rata_cm)    AS diameter_rata_cm,
            p.volume_jual                                AS volume_m3,
            COALESCE(lb.kelompok_diameter, l.kelompok_diameter)     AS kelompok_diameter,
            COALESCE(lb.sortimen, l.sortimen)            AS sortimen,
            COALESCE(lb.no_lhp, l.no_lhp)                AS no_lhp,
            p.pembeli,
            p.tanggal_skshhk,
            p.no_dkb,
            p.is_bucking
        FROM t_penjualan p
        LEFT JOIN t_lhp_batang l  ON l.id_kayu = p.id_kayu AND p.is_bucking = FALSE
        LEFT JOIN t_bucking bk    ON bk.id_potongan = p.id_kayu AND p.is_bucking = TRUE
        LEFT JOIN t_lhp_batang lb ON lb.id_kayu = bk.id_batang_induk
        WHERE {w}
        ORDER BY p.tanggal_skshhk, p.no_skshhk,
                 CASE COALESCE(lb.kelompok_diameter, l.kelompok_diameter)
                     WHEN '10-19 cm' THEN 1 WHEN '20-29 cm' THEN 2
                     WHEN '30-39 cm' THEN 3 WHEN '40-49 cm' THEN 4
                     WHEN '50-59 cm' THEN 5 WHEN '60 cm Up' THEN 6 ELSE 7 END,
                 COALESCE(lb.jenis, l.jenis)
    """, params)

    if not rows:
        return jsonify({"error": "Tidak ada data"}), 404

    # ── Build Excel ──────────────────────────────────────────
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "Daftar Kayu Bulat"
    ws.sheet_view.showGridLines = False

    C_NAV  = PatternFill("solid", fgColor="1E3A5F")
    C_NAV2 = PatternFill("solid", fgColor="2D5F8A")
    C_ALT  = PatternFill("solid", fgColor="F4F8FC")
    C_TOT  = PatternFill("solid", fgColor="D6E4F0")
    thin   = Border(left=Side(style="thin"), right=Side(style="thin"),
                    top=Side(style="thin"),  bottom=Side(style="thin"))
    CTR = Alignment(horizontal="center", vertical="center")
    RGT = Alignment(horizontal="right",  vertical="center")
    LFT = Alignment(horizontal="left",   vertical="center")

    # Info header
    first = rows[0]
    tgl_s  = first.get("tanggal_skshhk")
    tgl_str = tgl_s.strftime('%d/%m/%Y') if hasattr(tgl_s, 'strftime') else str(tgl_s or "")
    total_vol = round(sum(float(r.get("volume_m3") or 0) for r in rows), 2)
    today_str = datetime.date.today().strftime('%d-%m-%Y')
    filter_info = f"SKSHHK: {no_skshhk}" if no_skshhk else \
                  f"Dari {tgl_dari} s/d {tgl_ke}" if (tgl_dari or tgl_ke) else "Semua data"

    NCOL   = 15
    col_l  = openpyxl.utils.get_column_letter(NCOL)

    def _hrow(rn, txt, fill, bold, size, h, height):
        ws.merge_cells(f"A{rn}:{col_l}{rn}")
        c = ws.cell(row=rn, column=1, value=txt)
        c.fill = fill; c.font = Font(bold=bold, size=size, color="FFFFFF", name="DIN Light")
        c.alignment = Alignment(horizontal=h, vertical="center")
        ws.row_dimensions[rn].height = height

    _hrow(1, "PT. ITCI KARTIKA UTAMA",              C_NAV,  True,  12, "center", 22)
    _hrow(2, "DAFTAR KAYU BULAT",                   C_NAV,  True,  11, "center", 18)
    _hrow(3, f"Filter  :  {filter_info}",            C_NAV2, False,  9, "left",   14)
    _hrow(4, f"Pembeli : {first.get('pembeli','')}  |  "
             f"Tgl : {tgl_str}  |  "
             f"Total : {len(rows)} btg  |  Vol : {total_vol} m³  |  Cetak : {today_str}",
          C_NAV2, False, 9, "left", 13)

    hdrs = [
        "No.", "No. SKSHHK", "No. DKB", "No. LHP", "ID Barcode",
        "Jenis Kayu", "Kel. Jenis", "No. Pohon", "Panjang (m)",
        "D. Pangkal (cm)", "D. Ujung (cm)", "D. Rata-rata (cm)",
        "Volume (m³)", "Sortimen", "Kel. Diameter",
    ]
    widths = [5, 24, 18, 16, 16, 18, 12, 10, 11, 14, 12, 15, 13, 10, 13]

    ws.row_dimensions[5].height = 30
    for ci, (h, cw) in enumerate(zip(hdrs, widths), 1):
        c = ws.cell(row=5, column=ci, value=h)
        c.fill = C_NAV
        c.font = Font(bold=True, size=9, color="FFFFFF", name="DIN Light")
        c.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
        c.border = thin
        ws.column_dimensions[openpyxl.utils.get_column_letter(ci)].width = cw
    ws.freeze_panes = "A6"

    KEL_FILL = {
        "10-19 cm": PatternFill("solid", fgColor="F1F5F9"),
        "20-29 cm": PatternFill("solid", fgColor="FEFCE8"),
        "30-39 cm": PatternFill("solid", fgColor="EFF6FF"),
        "40-49 cm": PatternFill("solid", fgColor="F0FDF4"),
        "50-59 cm": PatternFill("solid", fgColor="FFF7ED"),
        "60 cm Up": PatternFill("solid", fgColor="FDF4FF"),
    }

    for i, r in enumerate(rows, 1):
        rn  = i + 5
        alt = C_ALT if i % 2 == 0 else None
        kel = kelas_from_diameter(r.get("diameter_rata_cm"))
        srt = sortimen_from_kelas(kel)
        vals = [
            i,
            r.get("no_skshhk") or "",
            r.get("no_dkb") or "",
            r.get("no_lhp") or "",
            r.get("id_barcode") or "",
            r.get("jenis") or "",
            r.get("kelompok_jenis") or "",
            r.get("no_pohon"),
            r.get("panjang_m"),
            r.get("diameter_pangkal_cm"),
            r.get("diameter_ujung_cm"),
            r.get("diameter_rata_cm"),
            r.get("volume_m3"),
            srt,
            kel,
        ]
        ws.row_dimensions[rn].height = 14
        for ci, val in enumerate(vals, 1):
            c = ws.cell(row=rn, column=ci, value=val)
            c.border = thin
            c.font = Font(size=9, name="DIN Light")
            if ci == 1:     c.alignment = CTR
            elif ci == 8:   c.alignment = CTR
            elif ci == 9:   c.alignment = RGT; c.number_format = '#,##0.00'
            elif ci == 10:  c.alignment = RGT; c.number_format = '#,##0'
            elif ci == 11:  c.alignment = RGT; c.number_format = '#,##0'
            elif ci == 12:  c.alignment = RGT; c.number_format = '#,##0.00'
            elif ci == 13:  c.alignment = RGT; c.number_format = '#,##0.00'
            elif ci in (14, 15): c.alignment = CTR
            else: c.alignment = LFT
            if alt: c.fill = alt
        if kel in KEL_FILL:
            ws.cell(row=rn, column=15).fill = KEL_FILL[kel]

    # Total row
    tr = len(rows) + 6
    ws.row_dimensions[tr].height = 16
    ws.merge_cells(f"A{tr}:{openpyxl.utils.get_column_letter(12)}{tr}")
    ct = ws.cell(row=tr, column=1, value="GRAND TOTAL")
    ct.fill = C_TOT; ct.border = thin
    ct.font = Font(bold=True, size=10, name="DIN Light")
    ct.alignment = Alignment(horizontal="right", vertical="center")
    cv = ws.cell(row=tr, column=13, value=f"=SUM(M6:M{tr - 1})")
    cv.fill = C_TOT; cv.border = thin
    cv.font = Font(bold=True, size=10, name="DIN Light")
    cv.alignment = RGT; cv.number_format = '#,##0.00'
    for cx in (14, 15):
        ws.cell(row=tr, column=cx).fill = C_TOT
        ws.cell(row=tr, column=cx).border = thin

    # sampai baris terakhir terisi (termasuk total & tanda tangan)

    ws.print_area = f"A1:{col_l}{ws.max_row}"
    # fitToWidth baru berlaku bila fitToPage aktif
    # A4, pas selebar kertas, sampai baris terakhir, kepala diulang
    cetak_penuh(ws)
    buf = io.BytesIO()
    wb.save(buf); buf.seek(0)
    safe_name = (no_skshhk or f"dkb_{tgl_dari or 'semua'}").replace("/", "_")
    fname = f"DaftarKayuBulat_{safe_name}_{datetime.date.today().strftime('%Y%m%d')}.xlsx"
    return send_file(buf,
                     mimetype="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                     as_attachment=True, download_name=fname)


# EXPORT CSV
@bp_penjualan.route("/export", methods=["GET"])
@jwt_required()
def export_penjualan():
    tgl_dari=request.args.get("tgl_dari",""); tgl_ke=request.args.get("tgl_ke","")
    pembeli=request.args.get("pembeli","")
    tujuan=request.args.get("tujuan", "")
    where,params=["1=1"],[]
    if tgl_dari: where.append("p.tanggal_skshhk>=%s"); params.append(tgl_dari)
    if tgl_ke:   where.append("p.tanggal_skshhk<=%s"); params.append(tgl_ke)
    if pembeli:  where.append("p.pembeli ILIKE %s");   params.append(f"%{pembeli}%")
    # Filter tujuan: cocokkan tujuan_skshhk DAN tujuan/alamat/lokasi bongkar
    # pada BAP yang memuat batang itu — tujuan akhir barang sering hanya
    # tertulis di BAP (mis. "UD. Berkat Bersama"), bukan di kolom SKSHHK.
    if tujuan:
        where.append("""(p.tujuan_skshhk ILIKE %s OR EXISTS (
            SELECT 1 FROM t_ba_detail d2
            JOIN t_berita_acara b2 ON b2.id = d2.id_ba
            WHERE d2.id_kayu = p.id_kayu
              AND (b2.tujuan_pembeli ILIKE %s OR b2.lokasi_bongkar ILIKE %s
                   OR b2.alamat_pembeli ILIKE %s)))""")
        params += [f"%{tujuan}%"] * 4
    rows=query(f"""SELECT p.id,p.id_kayu,p.no_skshhk,p.no_dkb,p.tanggal_skshhk,p.pembeli,
               p.tujuan_skshhk,p.volume_jual,p.keterangan,p.po_perjanjian,p.created_at,p.is_bucking,
               l.jenis,l.kelompok_jenis,l.kelompok_diameter,l.diameter_rata_cm,l.panjang_m,l.kode_blok
               FROM t_penjualan p LEFT JOIN t_lhp_batang l ON l.id_kayu=p.id_kayu
               WHERE {" AND ".join(where)} ORDER BY p.tanggal_skshhk DESC,p.no_skshhk,p.id""",params)
    buf=io.StringIO()
    if rows:
        w=csv.DictWriter(buf,fieldnames=rows[0].keys()); w.writeheader(); w.writerows(rows)
    return Response(buf.getvalue(),mimetype="text/csv",
                    headers={"Content-Disposition":f"attachment; filename=Penjualan_{datetime.date.today()}.csv"})


# ═══════════════════════════════════════════════════════
# EXPORT EXCEL PENJUALAN
# ═══════════════════════════════════════════════════════
@bp_penjualan.route("/export-excel", methods=["GET"])
@jwt_required()
def export_penjualan_excel():
    search   = request.args.get("q","").strip()
    pembeli  = request.args.get("pembeli","")
    tujuan  = request.args.get("tujuan", "")
    skshhk   = request.args.get("skshhk","")
    tgl_dari = request.args.get("tgl_dari","")
    tgl_ke   = request.args.get("tgl_ke","")

    where, params = ["1=1"], []
    if search:
        where.append("(p.id_kayu ILIKE %s OR p.no_skshhk ILIKE %s OR p.pembeli ILIKE %s)")
        like = f"%{search}%"; params += [like, like, like]
    if pembeli:  where.append("p.pembeli ILIKE %s");    params.append(f"%{pembeli}%")
    # Filter tujuan: cocokkan tujuan_skshhk DAN tujuan/alamat/lokasi bongkar
    # pada BAP yang memuat batang itu — tujuan akhir barang sering hanya
    # tertulis di BAP (mis. "UD. Berkat Bersama"), bukan di kolom SKSHHK.
    if tujuan:
        where.append("""(p.tujuan_skshhk ILIKE %s OR EXISTS (
            SELECT 1 FROM t_ba_detail d2
            JOIN t_berita_acara b2 ON b2.id = d2.id_ba
            WHERE d2.id_kayu = p.id_kayu
              AND (b2.tujuan_pembeli ILIKE %s OR b2.lokasi_bongkar ILIKE %s
                   OR b2.alamat_pembeli ILIKE %s)))""")
        params += [f"%{tujuan}%"] * 4
    if skshhk:   where.append("p.no_skshhk ILIKE %s"); params.append(f"%{skshhk}%")
    if tgl_dari: where.append("p.tanggal_skshhk>=%s"); params.append(tgl_dari)
    if tgl_ke:   where.append("p.tanggal_skshhk<=%s"); params.append(tgl_ke)
    w = " AND ".join(where)

    rows = query(f"""
        SELECT p.id_kayu,
               p.id_kayu                                               AS id_batang,
               p.is_bucking,
               p.no_skshhk, p.no_dkb, p.tanggal_skshhk,
               p.pembeli, p.po_perjanjian, p.volume_jual, p.keterangan,
               COALESCE(lb.jenis,               l.jenis)               AS jenis,
               COALESCE(lb.kelompok_jenis,      l.kelompok_jenis)      AS kelompok_jenis,
               COALESCE(lb.kelompok_diameter,   l.kelompok_diameter)   AS kelompok_diameter,
               COALESCE(bk.diameter_rata_cm,    l.diameter_rata_cm)    AS diameter_rata_cm,
               COALESCE(bk.panjang_m,           l.panjang_m)           AS panjang_m,
               COALESCE(lb.kode_blok,           l.kode_blok)           AS kode_blok,
               COALESCE(bk.id_barcode_potongan, l.id_barcode)          AS id_barcode,
               COALESCE(lb.tahun_produksi,      l.tahun_produksi)      AS tahun_produksi,
               COALESCE(lb.petak,               l.petak)               AS petak,
               COALESCE(lb.no_pohon,            l.no_pohon)            AS no_pohon,
               COALESCE(bk.diameter_pangkal_cm, l.diameter_pangkal_cm) AS diameter_pangkal_cm,
               COALESCE(bk.diameter_ujung_cm,   l.diameter_ujung_cm)   AS diameter_ujung_cm,
               COALESCE(lb.gr,                  l.gr)                  AS gr,
               COALESCE(lb.pct_gr,              l.pct_gr)              AS pct_gr,
               COALESCE(lb.vol_gr,              l.vol_gr)              AS vol_gr,
               COALESCE(lb.sortimen,            l.sortimen)            AS sortimen,
               COALESCE(lb.kontraktor,          l.kontraktor)          AS kontraktor,
               COALESCE(lb.no_lhp,              l.no_lhp)              AS no_lhp,
               COALESCE(lb.tanggal_lhp,         l.tanggal_lhp)        AS tanggal_lhp,
               COALESCE(lb.status_baris,        l.status_baris)       AS status_baris
        FROM t_penjualan p
        LEFT JOIN t_lhp_batang l  ON l.id_kayu=p.id_kayu AND p.is_bucking=FALSE
        LEFT JOIN t_bucking bk    ON bk.id_potongan=p.id_kayu AND p.is_bucking=TRUE
        LEFT JOIN t_lhp_batang lb ON lb.id_kayu=bk.id_batang_induk
        WHERE {w}
        ORDER BY p.tanggal_skshhk DESC, p.no_skshhk, p.id_kayu
    """, params)

    # ── Workbook setup ──────────────────────────────────────
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "Penjualan"
    ws.sheet_view.showGridLines = False

    NCOL   = 30
    col_l  = openpyxl.utils.get_column_letter(NCOL)
    C_NAV1 = PatternFill("solid", fgColor="1E3A5F")
    C_NAV2 = PatternFill("solid", fgColor="2D5F8A")
    C_ALT  = PatternFill("solid", fgColor="F4F8FC")
    C_TOT  = PatternFill("solid", fgColor="D6E4F0")
    thin   = Border(left=Side(style="thin"), right=Side(style="thin"),
                    top=Side(style="thin"),  bottom=Side(style="thin"))

    # Filter & total info
    fp = []
    if tgl_dari: fp.append(f"Dari: {tgl_dari}")
    if tgl_ke:   fp.append(f"S/d: {tgl_ke}")
    if pembeli:  fp.append(f"Pembeli: {pembeli}")
    if skshhk:   fp.append(f"SKSHHK: {skshhk}")
    if search:   fp.append(f"Cari: {search}")
    info_str  = "  |  ".join(fp) if fp else "Semua data"
    total_vol = round(sum(float(r.get("volume_jual") or 0) for r in rows), 2)
    today_str = datetime.date.today().strftime('%d-%m-%Y')

    def _hrow(row_n, txt, fill, bold, size, h, height):
        ws.merge_cells(f"A{row_n}:{col_l}{row_n}")
        c = ws.cell(row=row_n, column=1, value=txt)
        c.fill = fill
        c.font = Font(bold=bold, size=size, color="FFFFFF", name="DIN Light")
        c.alignment = Alignment(horizontal=h, vertical="center")
        ws.row_dimensions[row_n].height = height

    _hrow(1, "PT. ITCI KARTIKA UTAMA",         C_NAV1, True,  12, "center", 22)
    _hrow(2, "LAPORAN PENJUALAN KAYU BULAT",    C_NAV1, True,  11, "center", 18)
    _hrow(3, f"Filter  :  {info_str}",          C_NAV2, False,  9, "left",   14)
    _hrow(4, f"Total  :  {len(rows)} transaksi  |  Volume : {total_vol} m³"
             f"  |  Dicetak : {today_str}",     C_NAV2, False,  9, "left",   13)

    # ── Baris sub-group kolom (row 5) ────────────────────────
    # Cols 1-22 = Informasi Kayu (LHP), Cols 23-30 = Data Penjualan
    C_GRP1 = PatternFill("solid", fgColor="1A5276")
    C_GRP2 = PatternFill("solid", fgColor="145A32")
    ws.row_dimensions[5].height = 15
    ws.merge_cells("A5:V5")
    cg1 = ws.cell(row=5, column=1, value="INFORMASI KAYU  (DATA LHP)")
    cg1.fill = C_GRP1
    cg1.font = Font(bold=True, size=9, color="FFFFFF", name="DIN Light")
    cg1.alignment = Alignment(horizontal="center", vertical="center")
    cg1.border = thin
    ws.merge_cells("W5:AD5")
    cg2 = ws.cell(row=5, column=23, value="DATA TRANSAKSI PENJUALAN")
    cg2.fill = C_GRP2
    cg2.font = Font(bold=True, size=9, color="FFFFFF", name="DIN Light")
    cg2.alignment = Alignment(horizontal="center", vertical="center")
    cg2.border = thin

    # ── Header kolom (row 6) ─────────────────────────────────
    hdrs = [
        "No", "ID Batang", "ID Barcode", "Tipe",
        "Tahun", "Blok", "Petak", "Jenis Kayu", "Kel. Jenis", "No. Pohon",
        "Panjang (m)", "D.Pangkal (cm)", "D.Ujung (cm)", "D.Rata (cm)",
        "GR", "%GR", "Vol GR",
        "Kel. Diameter", "Sortimen", "Kontraktor",
        "No. LHP", "Tgl LHP",
        "No. SKSHHK", "No. DKB", "Tgl SKSHHK",
        "Pembeli", "No. PO/Perjanjian", "Volume Jual (m³)",
        "Status Batang", "Keterangan",
    ]
    widths = [
        5, 18, 16, 14,
        7, 24, 8, 18, 12, 10,
        10, 13, 11, 11,
        8, 7, 10,
        14, 10, 16,
        18, 13,
        22, 22, 13,
        26, 22, 13,
        13, 22,
    ]
    ws.row_dimensions[6].height = 30
    for ci, (h, cw) in enumerate(zip(hdrs, widths), 1):
        c = ws.cell(row=6, column=ci, value=h)
        c.fill = C_NAV1
        c.font = Font(bold=True, size=9, color="FFFFFF", name="DIN Light")
        c.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
        c.border = thin
        ws.column_dimensions[openpyxl.utils.get_column_letter(ci)].width = cw
    ws.freeze_panes = "A7"

    # ── Data rows ────────────────────────────────────────────
    fmt_vol = '#,##0.00'
    fmt_dec = '#,##0.00'

    CTR = Alignment(horizontal="center", vertical="center")
    RGT = Alignment(horizontal="right",  vertical="center")
    LFT = Alignment(horizontal="left",   vertical="center")
    COL_ALIGN = {
        1: CTR, 3: CTR, 4: CTR, 5: CTR, 10: CTR,
        22: CTR, 25: CTR, 29: CTR,
        11: RGT, 12: RGT, 13: RGT, 14: RGT,
        15: RGT, 16: RGT, 17: RGT, 28: RGT,
    }

    STATUS_FILL = {
        "AKTIF":     PatternFill("solid", fgColor="DCFCE7"),
        "TERJUAL":   PatternFill("solid", fgColor="DBEAFE"),
        "DIBUCKING": PatternFill("solid", fgColor="FEF9C3"),
        "VOID":      PatternFill("solid", fgColor="FEE2E2"),
    }

    for r in rows:
        enrich_row(r)

    for i, r in enumerate(rows, 1):
        rn      = i + 6
        tgl_s   = r.get("tanggal_skshhk")
        tgl_str = tgl_s.strftime('%d/%m/%Y') if hasattr(tgl_s,'strftime') else str(tgl_s or "")
        tgl_l   = r.get("tanggal_lhp")
        lhp_str = tgl_l.strftime('%d/%m/%Y') if hasattr(tgl_l,'strftime') else str(tgl_l or "")
        blok_v  = r.get("kode_blok") or ""  # blok ditulis utuh sesuai Master Blok RKT
        tipe    = "Potongan Bucking" if r.get("is_bucking") else "Batang Utuh"
        alt     = C_ALT if i % 2 == 0 else None
        status  = r.get("status_baris") or ""

        vals = [
            i,
            r.get("id_batang") or r.get("id_kayu") or "",
            r.get("id_barcode") or "",
            tipe,
            r.get("tahun_produksi") or "",
            blok_v,
            r.get("petak") or "",
            r.get("jenis") or "",
            r.get("kelompok_jenis") or "",
            r.get("no_pohon") or "",
            r.get("panjang_m"),
            r.get("diameter_pangkal_cm"),
            r.get("diameter_ujung_cm"),
            r.get("diameter_rata_cm"),
            r.get("gr"),
            r.get("pct_gr"),
            r.get("vol_gr"),
            r.get("kelompok_diameter") or "",
            r.get("sortimen") or "",
            r.get("kontraktor") or "",
            r.get("no_lhp") or "",
            lhp_str,
            r.get("no_skshhk") or "",
            r.get("no_dkb") or "",
            tgl_str,
            r.get("pembeli") or "",
            r.get("po_perjanjian") or "",
            r.get("volume_jual"),
            status,
            r.get("keterangan") or "",
        ]

        ws.row_dimensions[rn].height = 14
        for ci, val in enumerate(vals, 1):
            c = ws.cell(row=rn, column=ci, value=val)
            c.border = thin
            c.font   = Font(size=9, name="DIN Light",
                            bold=(ci == 2),
                            color=("0A7566" if ci == 2 else "000000"))
            c.alignment = COL_ALIGN.get(ci, LFT)
            if ci == 28:   c.number_format = fmt_vol
            elif ci in (11, 12, 13, 14, 15, 16, 17): c.number_format = fmt_dec
            if alt: c.fill = alt

        # Status highlight (col 29)
        if status in STATUS_FILL:
            ws.cell(row=rn, column=29).fill = STATUS_FILL[status]
        ws.cell(row=rn, column=28).font = Font(size=9, name="DIN Light", bold=True)

    # ── Total row ─────────────────────────────────────────────
    tr = len(rows) + 7
    ws.row_dimensions[tr].height = 16
    ws.merge_cells(f"A{tr}:{openpyxl.utils.get_column_letter(27)}{tr}")
    ct = ws.cell(row=tr, column=1, value="GRAND TOTAL")
    ct.fill = C_TOT; ct.border = thin
    ct.font = Font(bold=True, size=10, name="DIN Light")
    ct.alignment = Alignment(horizontal="right", vertical="center")
    cv = ws.cell(row=tr, column=28, value=(f"=SUM(AB7:AB{tr - 1})" if rows else 0))
    cv.fill = C_TOT; cv.border = thin
    cv.font = Font(bold=True, size=10, name="DIN Light")
    cv.alignment = RGT; cv.number_format = fmt_vol
    for ci in (29, 30):
        c = ws.cell(row=tr, column=ci); c.fill = C_TOT; c.border = thin

    # sampai baris terakhir terisi (termasuk total & tanda tangan)

    ws.print_area   = f"A1:{col_l}{ws.max_row}"
    # fitToWidth baru berlaku bila fitToPage aktif
    # A4, pas selebar kertas, sampai baris terakhir, kepala diulang
    cetak_penuh(ws)

    buf = io.BytesIO()
    wb.save(buf); buf.seek(0)
    fname = f"penjualan_{datetime.date.today().strftime('%Y%m%d')}.xlsx"
    return send_file(buf,
                     mimetype="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                     as_attachment=True, download_name=fname)


# ═══════════════════════════════════════════════════════
# TEMPLATE EXCEL PENJUALAN
# ═══════════════════════════════════════════════════════
@bp_penjualan.route("/template", methods=["GET"])
@jwt_required()
def template_penjualan():
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "Template Penjualan"

    header_fill = PatternFill("solid", fgColor="1E4976")
    header_font = Font(name="DIN Light", bold=True, color="FFFFFF", size=11)
    title_font  = Font(name="DIN Light", bold=True, size=12)
    info_font   = Font(name="DIN Light", size=9, italic=True)
    center      = Alignment(horizontal="center", vertical="center")

    ws.cell(row=1, column=1, value="TEMPLATE DATA PENJUALAN - PT. ITCI Kartika Utama").font = title_font
    ws.cell(row=2, column=1,
            value="Isi ID Batang dari Data LHP · Kolom wajib: ID Batang, No.SKSHHK, Tanggal, Pembeli · Volume diambil otomatis"
    ).font = info_font

    headers = ["ID Batang", "No. SKSHHK", "No. DKB", "Tanggal (DD/MM/YYYY)", "Pembeli", "Tujuan SKSHHK", "No. PO/Perjanjian"]
    widths  = [15, 35, 20, 22, 25, 25, 25]
    for col_idx, (h, w) in enumerate(zip(headers, widths), 1):
        cell = ws.cell(row=4, column=col_idx, value=h)
        cell.font      = header_font
        cell.fill      = header_fill
        cell.alignment = center
        ws.column_dimensions[openpyxl.utils.get_column_letter(col_idx)].width = w

    buf = io.BytesIO()
    wb.save(buf); buf.seek(0)
    return send_file(buf, mimetype="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                     as_attachment=True, download_name="PUHH_Template_Penjualan.xlsx")


# ═══════════════════════════════════════════════════════
# UPLOAD EXCEL PENJUALAN
# ═══════════════════════════════════════════════════════
@bp_penjualan.route("/upload", methods=["POST"])
@jwt_required()
@role_required("operator")
def upload_penjualan():
    uid = int(get_jwt_identity())
    f   = request.files.get("file")
    if not f:
        return jsonify({"error": "File tidak ditemukan"}), 400
    if not f.filename.endswith((".xlsx", ".xls")):
        return jsonify({"error": "Hanya file .xlsx yang didukung"}), 400

    try:
        wb = openpyxl.load_workbook(f, data_only=True)
        ws = wb.active
        rows = list(ws.iter_rows(values_only=True))
    except Exception as e:
        return jsonify({"error": ramah(e, "Gagal membaca file")}), 400

    # Cari baris header (toleransi baris judul di awal)
    HEADER_ALIAS = {
        "id batang":"id_kayu","id_batang":"id_kayu","id kayu":"id_kayu","id_kayu":"id_kayu",
        "no. skshhk":"no_skshhk","no skshhk":"no_skshhk","no_skshhk":"no_skshhk","skshhk":"no_skshhk",
        "no. dkb":"no_dkb","no dkb":"no_dkb","no_dkb":"no_dkb","dkb":"no_dkb",
        "tanggal (yyyy-mm-dd)":"tanggal","tanggal (dd/mm/yyyy)":"tanggal",
        "tanggal":"tanggal","tgl":"tanggal","tanggal_skshhk":"tanggal",
        "tanggal skshhk":"tanggal","tgl skshhk":"tanggal","tgl. skshhk":"tanggal",
        "tanggal jual":"tanggal","tgl jual":"tanggal","tgl. jual":"tanggal",
        "date":"tanggal","tanggal transaksi":"tanggal","tgl transaksi":"tanggal",
        "pembeli":"pembeli",
        "tujuan skshhk":"tujuan","tujuan_skshhk":"tujuan","tujuan":"tujuan",
        "no. po/perjanjian":"po","no po":"po","po_perjanjian":"po","no_po":"po","po":"po",
    }
    col_map = {}
    header_row_idx = None
    for ri, row in enumerate(rows[:10]):
        raw = [str(c).strip().lower() if c else "" for c in row]
        tmp = {}
        for ci, h in enumerate(raw):
            key = HEADER_ALIAS.get(h)
            if key and key not in tmp:
                tmp[key] = ci
        if "id_kayu" in tmp and "no_skshhk" in tmp and "pembeli" in tmp:
            col_map = tmp
            header_row_idx = ri
            break

    if header_row_idx is None:
        return jsonify({"error": "Header tidak ditemukan. Kolom wajib: ID Batang, No.SKSHHK, Tanggal, Pembeli"}), 400

    data_rows = rows[header_row_idx + 1:]
    inserted, skipped, errors = 0, 0, []
    skipped_detail = []

    # Debug: ambil sample nilai tanggal dari baris pertama yang ada data
    _tgl_sample = None
    _tgl_type   = None
    for _r in data_rows[:5]:
        if "tanggal" in col_map and _r and col_map["tanggal"] < len(_r) and _r[col_map["tanggal"]]:
            _tgl_sample = str(_r[col_map["tanggal"]])
            _tgl_type   = type(_r[col_map["tanggal"]]).__name__
            break

    for row_idx, row in enumerate(data_rows, header_row_idx + 2):
        id_kayu    = str(row[col_map["id_kayu"]]).strip().upper() if row[col_map["id_kayu"]] else ""
        no_skshhk  = str(row[col_map["no_skshhk"]]).strip() if row[col_map["no_skshhk"]] else ""
        pembeli    = str(row[col_map["pembeli"]]).strip() if row[col_map["pembeli"]] else ""

        if not id_kayu or id_kayu in ("NONE", ""):
            continue

        # Parse tanggal - support DD/MM/YYYY, YYYY-MM-DD, dan Excel date object
        tgl_raw = row[col_map["tanggal"]] if "tanggal" in col_map else None
        tgl = None
        if tgl_raw:
            if isinstance(tgl_raw, (datetime.date, datetime.datetime)):
                tgl = tgl_raw.date() if hasattr(tgl_raw, "date") else tgl_raw
            else:
                s = str(tgl_raw).strip()
                try:
                    if "/" in s:
                        parts = s.split("/")
                        if len(parts) == 3 and len(parts[2]) == 4:
                            # DD/MM/YYYY
                            tgl = datetime.date(int(parts[2]), int(parts[1]), int(parts[0]))
                        else:
                            # MM/DD/YYYY fallback
                            tgl = datetime.date.fromisoformat(s[:10])
                    else:
                        tgl = datetime.date.fromisoformat(s[:10])
                except Exception:
                    logger.warning("Baris %s: gagal parse tanggal '%s', diabaikan", row_idx, tgl_raw, exc_info=True)

        no_dkb  = str(row[col_map["no_dkb"]]).strip()  if "no_dkb" in col_map  and row[col_map["no_dkb"]]  else None
        tujuan  = str(row[col_map["tujuan"]]).strip()   if "tujuan" in col_map  and row[col_map["tujuan"]]  else pembeli
        po      = str(row[col_map["po"]]).strip()       if "po"     in col_map  and row[col_map["po"]]      else None

        if not no_skshhk or not pembeli:
            errors.append({"baris": row_idx, "id_kayu": id_kayu, "error": "No.SKSHHK dan Pembeli wajib diisi"})
            continue

        # Cek ketersediaan di LHP atau Bucking
        rec, is_bck, err = resolve_stok(id_kayu)
        if err:
            skipped += 1
            skipped_detail.append({"id_kayu": id_kayu, "alasan": err})
            continue

        vol = float(rec["volume_m3"])
        try:
            with transaction() as conn:
                cur = conn.cursor()
                cur.execute("""INSERT INTO t_penjualan(id_kayu,no_skshhk,no_dkb,tanggal_skshhk,pembeli,
                           tujuan_skshhk,volume_jual,keterangan,po_perjanjian,is_bucking,created_by)
                           VALUES(%s,%s,%s,%s,%s,%s,%s,'Penjualan',%s,%s,%s)""",
                        (id_kayu, no_skshhk, no_dkb, tgl, pembeli, tujuan or pembeli, vol, po, is_bck, uid))
                if is_bck:
                    cur.execute("UPDATE t_bucking SET status='TERJUAL',updated_at=NOW() WHERE id_potongan=%s", (id_kayu,))
                else:
                    cur.execute("UPDATE t_lhp_batang SET status_baris='TERJUAL',updated_at=NOW() WHERE id_kayu=%s", (id_kayu,))
            inserted += 1
        except Exception as e:
            errors.append({"baris": row_idx, "id_kayu": id_kayu, "error": ramah(e)})

    ok = inserted > 0
    return jsonify({
        "ok": ok,
        "inserted": inserted,
        "skipped": skipped,
        "errors": len(errors),
        "skipped_detail": skipped_detail[:30],
        "error_detail": errors[:20],
        "debug_cols": list(col_map.keys()),
        "debug_tgl_sample": _tgl_sample,
        "debug_tgl_type": _tgl_type,
        "pesan": f"{inserted} batang berhasil dijual"
                 + (f", {skipped} dilewati" if skipped else "")
                 + (f", {len(errors)} error" if errors else ""),
    }), 201 if ok else 400


# ═══════════════════════════════════════════════════════
# REKAPITULASI PENJUALAN
# ═══════════════════════════════════════════════════════
@bp_penjualan.route("/rekap", methods=["GET"])
@jwt_required()
def rekap_penjualan():
    tgl_dari = request.args.get("tgl_dari", "")
    tgl_ke   = request.args.get("tgl_ke", "")
    pembeli  = request.args.get("pembeli", "")
    tujuan  = request.args.get("tujuan", "")
    bulan    = request.args.get("bulan", "")

    where, params = ["1=1"], []
    if tgl_dari: where.append("p.tanggal_skshhk>=%s"); params.append(tgl_dari)
    if tgl_ke:   where.append("p.tanggal_skshhk<=%s"); params.append(tgl_ke)
    if pembeli:  where.append("p.pembeli ILIKE %s");   params.append(f"%{pembeli}%")
    # Filter tujuan: cocokkan tujuan_skshhk DAN tujuan/alamat/lokasi bongkar
    # pada BAP yang memuat batang itu — tujuan akhir barang sering hanya
    # tertulis di BAP (mis. "UD. Berkat Bersama"), bukan di kolom SKSHHK.
    if tujuan:
        where.append("""(p.tujuan_skshhk ILIKE %s OR EXISTS (
            SELECT 1 FROM t_ba_detail d2
            JOIN t_berita_acara b2 ON b2.id = d2.id_ba
            WHERE d2.id_kayu = p.id_kayu
              AND (b2.tujuan_pembeli ILIKE %s OR b2.lokasi_bongkar ILIKE %s
                   OR b2.alamat_pembeli ILIKE %s)))""")
        params += [f"%{tujuan}%"] * 4
    if bulan:    where.append("TO_CHAR(p.tanggal_skshhk,'YYYY-MM')=%s"); params.append(bulan)
    w = " AND ".join(where)

    # Joins: regular penjualan → t_lhp_batang langsung
    #        bucking penjualan → t_bucking → t_lhp_batang (induk)
    joins = """
        FROM t_penjualan p
        LEFT JOIN t_lhp_batang l  ON l.id_kayu=p.id_kayu AND p.is_bucking=FALSE
        LEFT JOIN t_bucking bk    ON bk.id_potongan=p.id_kayu AND p.is_bucking=TRUE
        LEFT JOIN t_lhp_batang lb ON lb.id_kayu=bk.id_batang_induk
    """

    summary = query(f"""
        SELECT
            COUNT(*) AS total_transaksi,
            COUNT(DISTINCT p.no_skshhk) AS total_skshhk,
            COUNT(DISTINCT p.pembeli) AS total_pembeli,
            ROUND(COALESCE(SUM(p.volume_jual),0)::numeric, 2) AS total_volume,
            ROUND(COALESCE(SUM(p.volume_jual) FILTER(WHERE COALESCE(lb.kelompok_jenis,l.kelompok_jenis)='Meranti'),0)::numeric, 2) AS meranti_volume,
            ROUND(COALESCE(SUM(p.volume_jual) FILTER(WHERE COALESCE(lb.kelompok_jenis,l.kelompok_jenis)='RC'),0)::numeric, 2) AS rc_volume
        {joins} WHERE {w}
    """, params, one=True)

    per_kelompok_diameter = query(f"""
        SELECT COALESCE(lb.kelompok_jenis, l.kelompok_jenis) AS kelompok_jenis,
               CASE
                   WHEN COALESCE(lb.diameter_rata_cm, l.diameter_rata_cm) < 20 THEN '10-19 cm'
                   WHEN COALESCE(lb.diameter_rata_cm, l.diameter_rata_cm) < 30 THEN '20-29 cm'
                   WHEN COALESCE(lb.diameter_rata_cm, l.diameter_rata_cm) < 40 THEN '30-39 cm'
                   WHEN COALESCE(lb.diameter_rata_cm, l.diameter_rata_cm) < 50 THEN '40-49 cm'
                   WHEN COALESCE(lb.diameter_rata_cm, l.diameter_rata_cm) < 60 THEN '50-59 cm'
                   ELSE '60 cm Up'
               END AS kel_diam,
               CASE
                   WHEN COALESCE(lb.diameter_rata_cm, l.diameter_rata_cm) < 20 THEN 1
                   WHEN COALESCE(lb.diameter_rata_cm, l.diameter_rata_cm) < 30 THEN 2
                   WHEN COALESCE(lb.diameter_rata_cm, l.diameter_rata_cm) < 40 THEN 3
                   WHEN COALESCE(lb.diameter_rata_cm, l.diameter_rata_cm) < 50 THEN 4
                   WHEN COALESCE(lb.diameter_rata_cm, l.diameter_rata_cm) < 60 THEN 5
                   ELSE 6
               END AS urut_diam,
               COUNT(*) AS batang,
               ROUND(COALESCE(SUM(p.volume_jual),0)::numeric, 2) AS volume
        {joins} WHERE {w}
        GROUP BY COALESCE(lb.kelompok_jenis, l.kelompok_jenis), kel_diam, urut_diam
        ORDER BY COALESCE(lb.kelompok_jenis, l.kelompok_jenis), urut_diam
    """, params)

    per_pembeli = query(f"""
        SELECT p.pembeli,
               COUNT(DISTINCT p.no_skshhk) AS jml_skshhk,
               COUNT(*) AS batang,
               ROUND(COALESCE(SUM(p.volume_jual),0)::numeric, 2)::float AS volume,
               COUNT(*) FILTER(WHERE COALESCE(lb.kelompok_jenis,l.kelompok_jenis)='Meranti') AS meranti_batang,
               ROUND(COALESCE(SUM(p.volume_jual) FILTER(WHERE COALESCE(lb.kelompok_jenis,l.kelompok_jenis)='Meranti'),0)::numeric, 2)::float AS meranti_volume,
               COUNT(*) FILTER(WHERE COALESCE(lb.kelompok_jenis,l.kelompok_jenis)='RC') AS rc_batang,
               ROUND(COALESCE(SUM(p.volume_jual) FILTER(WHERE COALESCE(lb.kelompok_jenis,l.kelompok_jenis)='RC'),0)::numeric, 2)::float AS rc_volume
        {joins} WHERE {w}
        GROUP BY p.pembeli ORDER BY volume DESC
    """, params)

    per_blok = query(f"""
        SELECT COALESCE(lb.kode_blok, l.kode_blok) AS kode_blok,
               COUNT(DISTINCT p.no_skshhk) AS jml_skshhk,
               COUNT(*) AS batang,
               ROUND(COALESCE(SUM(p.volume_jual),0)::numeric, 2)::float AS volume,
               COUNT(*) FILTER(WHERE COALESCE(lb.kelompok_jenis,l.kelompok_jenis)='Meranti') AS meranti_batang,
               ROUND(COALESCE(SUM(p.volume_jual) FILTER(WHERE COALESCE(lb.kelompok_jenis,l.kelompok_jenis)='Meranti'),0)::numeric, 2)::float AS meranti_volume,
               COUNT(*) FILTER(WHERE COALESCE(lb.kelompok_jenis,l.kelompok_jenis)='RC') AS rc_batang,
               ROUND(COALESCE(SUM(p.volume_jual) FILTER(WHERE COALESCE(lb.kelompok_jenis,l.kelompok_jenis)='RC'),0)::numeric, 2)::float AS rc_volume
        {joins} WHERE {w}
        GROUP BY COALESCE(lb.kode_blok, l.kode_blok)
        ORDER BY volume DESC
    """, params)

    per_po = query(f"""
        SELECT COALESCE(NULLIF(p.po_perjanjian,''),'-') AS po_perjanjian,
               p.pembeli,
               COUNT(DISTINCT p.no_skshhk) AS jml_skshhk,
               COUNT(*) AS batang,
               ROUND(COALESCE(SUM(p.volume_jual),0)::numeric, 2)::float AS volume,
               COUNT(*) FILTER(WHERE COALESCE(lb.kelompok_jenis,l.kelompok_jenis)='Meranti') AS meranti_batang,
               ROUND(COALESCE(SUM(p.volume_jual) FILTER(WHERE COALESCE(lb.kelompok_jenis,l.kelompok_jenis)='Meranti'),0)::numeric, 2)::float AS meranti_volume,
               COUNT(*) FILTER(WHERE COALESCE(lb.kelompok_jenis,l.kelompok_jenis)='RC') AS rc_batang,
               ROUND(COALESCE(SUM(p.volume_jual) FILTER(WHERE COALESCE(lb.kelompok_jenis,l.kelompok_jenis)='RC'),0)::numeric, 2)::float AS rc_volume
        {joins} WHERE {w}
        GROUP BY p.po_perjanjian, p.pembeli ORDER BY volume DESC
    """, params)

    per_bulan = query(f"""
        SELECT TO_CHAR(p.tanggal_skshhk,'YYYY-MM') AS bulan,
               COUNT(DISTINCT p.no_skshhk) AS jml_skshhk,
               COUNT(*) AS batang,
               ROUND(COALESCE(SUM(p.volume_jual),0)::numeric, 2) AS volume,
               ROUND(COALESCE(SUM(p.volume_jual) FILTER(WHERE COALESCE(lb.kelompok_jenis,l.kelompok_jenis)='Meranti'),0)::numeric, 2) AS meranti_volume,
               ROUND(COALESCE(SUM(p.volume_jual) FILTER(WHERE COALESCE(lb.kelompok_jenis,l.kelompok_jenis)='RC'),0)::numeric, 2) AS rc_volume
        {joins} WHERE {w} AND p.tanggal_skshhk IS NOT NULL
        GROUP BY TO_CHAR(p.tanggal_skshhk,'YYYY-MM')
        ORDER BY bulan DESC
    """, params)

    per_skshhk = query(f"""
        SELECT p.no_skshhk, p.no_dkb,
               TO_CHAR(p.tanggal_skshhk,'YYYY-MM-DD') AS tanggal_skshhk,
               p.pembeli, p.po_perjanjian,
               COUNT(*) AS batang,
               ROUND(COALESCE(SUM(p.volume_jual),0)::numeric, 2) AS volume,
               ROUND(COALESCE(SUM(p.volume_jual) FILTER(WHERE COALESCE(lb.kelompok_jenis,l.kelompok_jenis)='Meranti'),0)::numeric, 2) AS meranti_volume,
               ROUND(COALESCE(SUM(p.volume_jual) FILTER(WHERE COALESCE(lb.kelompok_jenis,l.kelompok_jenis)='RC'),0)::numeric, 2) AS rc_volume
        {joins} WHERE {w}
        GROUP BY p.no_skshhk, p.no_dkb, p.tanggal_skshhk, p.pembeli, p.po_perjanjian
        ORDER BY p.tanggal_skshhk DESC, p.no_skshhk
    """, params)

    return jsonify({
        "summary":               summary,
        "per_kelompok_diameter": per_kelompok_diameter,
        "per_pembeli":           per_pembeli,
        "per_po":                per_po,
        "per_blok":              per_blok,
        "per_bulan":             per_bulan,
        "per_skshhk":            per_skshhk,
    })


# ═══════════════════════════════════════════════════════
# REKAP PER SKSHHK - Batang/Volume KBS & KBB per Jenis
# ═══════════════════════════════════════════════════════

_REKAP_SKSHHK_SQL = """
    SELECT
        TO_CHAR(p.tanggal_skshhk,'YYYY-MM-DD')       AS tanggal,
        p.pembeli                                      AS customer,
        p.no_skshhk,
        COALESCE(lb.kelompok_jenis, lbb.kelompok_jenis) AS kelompok_jenis,
        COUNT(*) FILTER(WHERE COALESCE(lb.diameter_rata_cm, lbb.diameter_rata_cm) >= 20
                          AND COALESCE(lb.diameter_rata_cm, lbb.diameter_rata_cm) < 30)
                                                        AS batang_kbs,
        ROUND(COALESCE(SUM(p.volume_jual) FILTER(
            WHERE COALESCE(lb.diameter_rata_cm, lbb.diameter_rata_cm) >= 20
              AND COALESCE(lb.diameter_rata_cm, lbb.diameter_rata_cm) < 30),0)::numeric, 2)
                                                        AS volume_kbs,
        COUNT(*) FILTER(WHERE COALESCE(lb.diameter_rata_cm, lbb.diameter_rata_cm) >= 30)
                                                        AS batang_kbb,
        ROUND(COALESCE(SUM(p.volume_jual) FILTER(
            WHERE COALESCE(lb.diameter_rata_cm, lbb.diameter_rata_cm) >= 30),0)::numeric, 2)
                                                        AS volume_kbb,
        COUNT(*)                                        AS total_batang,
        ROUND(COALESCE(SUM(p.volume_jual),0)::numeric, 2) AS total_volume
    FROM t_penjualan p
    LEFT JOIN t_lhp_batang lb  ON lb.id_kayu=p.id_kayu AND p.is_bucking=FALSE
    LEFT JOIN t_bucking bk     ON bk.id_potongan=p.id_kayu AND p.is_bucking=TRUE
    LEFT JOIN t_lhp_batang lbb ON lbb.id_kayu=bk.id_batang_induk
    WHERE {w}
    GROUP BY p.tanggal_skshhk, p.pembeli, p.no_skshhk,
             COALESCE(lb.kelompok_jenis, lbb.kelompok_jenis)
    ORDER BY p.tanggal_skshhk, p.no_skshhk,
             COALESCE(lb.kelompok_jenis, lbb.kelompok_jenis)
"""

def _build_rekap_skshhk_where():
    bulan    = request.args.get("bulan","").strip()    # YYYY-MM
    customer = request.args.get("customer","").strip()
    kj       = request.args.get("kelompok_jenis","").strip()
    where, params = ["1=1"], []
    if bulan:    where.append("TO_CHAR(p.tanggal_skshhk,'YYYY-MM')=%s"); params.append(bulan)
    if customer: where.append("p.pembeli ILIKE %s"); params.append(f"%{customer}%")
    if kj:       where.append("COALESCE(lb.kelompok_jenis,lbb.kelompok_jenis)=%s"); params.append(kj)
    return " AND ".join(where), params


@bp_penjualan.route("/rekap_skshhk", methods=["GET"])
@jwt_required()
def rekap_skshhk():
    w, params = _build_rekap_skshhk_where()
    rows = query(_REKAP_SKSHHK_SQL.format(w=w), params)
    # Totals
    total_bks = sum(int(r["batang_kbs"] or 0) for r in rows)
    total_vks = sum(float(r["volume_kbs"] or 0) for r in rows)
    total_bkb = sum(int(r["batang_kbb"] or 0) for r in rows)
    total_vkb = sum(float(r["volume_kbb"] or 0) for r in rows)
    total_b   = sum(int(r["total_batang"] or 0) for r in rows)
    total_v   = sum(float(r["total_volume"] or 0) for r in rows)
    return jsonify({
        "rows": rows,
        "totals": {
            "batang_kbs": total_bks, "volume_kbs": round(total_vks, 2),
            "batang_kbb": total_bkb, "volume_kbb": round(total_vkb, 2),
            "total_batang": total_b, "total_volume": round(total_v, 2),
        }
    })


# Pola kanonik memakai tanda hubung, sama seperti endpoint ekspor lain
# (/export-excel, /export-stok, ...). Jalur lama dengan garis bawah tetap
# dilayani agar tautan/berkas lama tidak putus.
@bp_penjualan.route("/rekap-skshhk/export", methods=["GET"])
@bp_penjualan.route("/rekap_skshhk/export", methods=["GET"])
@jwt_required()
def rekap_skshhk_export():
    fmt = request.args.get("format","excel").lower()
    w, params = _build_rekap_skshhk_where()
    rows = query(_REKAP_SKSHHK_SQL.format(w=w), params)
    bulan = request.args.get("bulan","")

    if fmt == "excel":
        CL    = openpyxl.utils.get_column_letter
        NCOLS = 10

        # ── Penandatangan ────────────────────────────────────
        ttd_ganisph_id = request.args.get("ttd_ganisph_id", "")
        ttd_kasie_id   = request.args.get("ttd_kasie_id", "")
        if ttd_ganisph_id:
            ganisph = query("SELECT nama, jabatan, no_reg FROM m_petugas WHERE id=%s",
                            (int(ttd_ganisph_id),), one=True)
        else:
            ganisph = query("SELECT nama, jabatan, no_reg FROM m_petugas "
                            "WHERE jenis='ganisph' AND status='Aktif' ORDER BY id LIMIT 1", one=True)
        ganisph_nama    = (ganisph.get("nama") or "").upper()      if ganisph else "HERLAN"
        ganisph_jabatan = ganisph.get("jabatan") or "GANISPH PKB"  if ganisph else "GANISPH PKB"
        ganisph_noreg   = ganisph.get("no_reg") or ""              if ganisph else ""
        if ttd_kasie_id:
            kasie = query("SELECT nama, jabatan, no_reg FROM m_petugas WHERE id=%s",
                          (int(ttd_kasie_id),), one=True)
        else:
            kasie = query("SELECT nama, jabatan, no_reg FROM m_petugas "
                          "WHERE jenis='pimpinan' AND status='Aktif' ORDER BY id LIMIT 1", one=True)
        kasie_nama    = (kasie.get("nama") or "").upper()            if kasie else "JON SUPRIADI"
        kasie_jabatan = kasie.get("jabatan") or "Kasie. PUHH & PHH" if kasie else "Kasie. PUHH & PHH"

        # ── Filter info & totals ─────────────────────────────
        customer_f = request.args.get("customer", "").strip()
        kj_f       = request.args.get("kelompok_jenis", "").strip()
        filter_parts = []
        if bulan:      filter_parts.append(f"Bulan: {bulan}")
        if customer_f: filter_parts.append(f"Customer: {customer_f}")
        if kj_f:       filter_parts.append(f"Kelompok Jenis: {kj_f}")
        info_str = "  |  ".join(filter_parts) if filter_parts else "Semua data"

        total_b = sum(int(r.get("total_batang") or 0) for r in rows)
        total_v = round(sum(float(r.get("total_volume") or 0) for r in rows), 2)

        # ── Styles ───────────────────────────────────────────
        from openpyxl.styles import Side as _Side
        _S = _Side(style="thin")
        thin    = Border(left=_S, right=_S, top=_S, bottom=_S)
        brd_top = Border(left=_S, right=_S, top=_S)
        brd_mid = Border(left=_S, right=_S)
        brd_bot = Border(left=_S, right=_S, bottom=_S)

        H_FILL      = PatternFill("solid", fgColor="1E3A5F")
        S_FILL      = PatternFill("solid", fgColor="2D6A9F")
        TOT_FILL    = PatternFill("solid", fgColor="E0F2F1")
        H_FONT      = Font(color="FFFFFF", bold=True, size=9, name="DIN Light")
        N_FONT      = Font(name="DIN Light", size=9)
        SUB_FONT    = Font(name="DIN Light", size=9, bold=True, color="1A3A5C")
        TOT_FONT    = Font(name="DIN Light", size=10, bold=True)
        SKS_TOT_FNT = Font(name="DIN Light", size=9, bold=True, color="0A3D62")
        C_AL        = Alignment(horizontal="center", vertical="center", wrap_text=True)
        R_AL        = Alignment(horizontal="right",  vertical="center")
        L_AL        = Alignment(horizontal="left",   vertical="center")
        NUM_COLS    = {5, 6, 7, 8, 9, 10}

        def fz(v):
            if isinstance(v, float) and v == 0.0: return '-'
            if isinstance(v, int)   and v == 0:   return '-'
            return v

        def write_cells(ws_row, vals, font, fill=None, brd=None):
            brd_use = brd if brd is not None else thin
            for ci, v in enumerate(vals, 1):
                cell = ws.cell(row=ws_row, column=ci, value=v)
                cell.border = brd_use; cell.font = font
                if fill:           cell.fill = fill
                if ci in NUM_COLS: cell.alignment = R_AL
                elif ci == 2:      cell.alignment = L_AL
                else:              cell.alignment = C_AL

        def sub_zeros(): return [0, 0.0, 0, 0.0, 0, 0.0]  # bks,vks,bkb,vkb,tb,tv

        wb = openpyxl.Workbook()
        ws = wb.active
        ws.title = "Rekap SKSHHK"
        ws.sheet_view.showGridLines = False

        # ── Rows 1-4: info tanpa fill ────────────────────────
        def nav_row(r, txt, font, align_h, h):
            ws.merge_cells(f"A{r}:{CL(NCOLS)}{r}")
            c = ws.cell(row=r, column=1, value=txt)
            c.font = font
            c.alignment = Alignment(horizontal=align_h, vertical="center")
            ws.row_dimensions[r].height = h

        nav_row(1, "PT. ITCI KARTIKA UTAMA",
                Font(bold=True, color="1E3A5F", size=12, name="DIN Light"), "center", 22)
        nav_row(2, "REKAPITULASI PENJUALAN KAYU BULAT",
                Font(bold=True, color="1E3A5F", size=11, name="DIN Light"), "center", 18)
        nav_row(3, f"Filter  :  {info_str}",
                Font(color="444444", size=9, name="DIN Light"), "left", 14)
        nav_row(4, (f"Total  :  {total_b} batang  |  Volume : {total_v} m³"
                    f"  |  Dicetak : {datetime.date.today().strftime('%d-%m-%Y')}"),
                Font(color="444444", size=9, name="DIN Light"), "left", 13)

        # ── Header rows 5-6 ──────────────────────────────────
        for hr in (5, 6):
            for ci in range(1, NCOLS + 1):
                c = ws.cell(row=hr, column=ci)
                c.fill = H_FILL; c.border = thin

        grp_hdrs = [
            (1, 4, "IDENTITAS",       H_FILL),
            (5, 6, "KBS (Ø 20-29 cm)", S_FILL),
            (7, 8, "KBB (Ø ≥ 30 cm)", S_FILL),
            (9, 10, "TOTAL",          H_FILL),
        ]
        for c1, c2, lbl, fill in grp_hdrs:
            ws.merge_cells(f"{CL(c1)}5:{CL(c2)}5")
            c = ws.cell(row=5, column=c1, value=lbl)
            c.fill = fill; c.font = H_FONT; c.alignment = C_AL
            ws.cell(row=5, column=c2).fill = fill

        col_hdrs = ["Tanggal", "Customer", "No. SKSHHK", "Kelompok Jenis",
                    "Batang", "Volume (m³)", "Batang", "Volume (m³)",
                    "Batang", "Volume (m³)"]
        for ci, lbl in enumerate(col_hdrs, 1):
            c = ws.cell(row=6, column=ci, value=lbl)
            c.font = H_FONT; c.alignment = C_AL
            if 5 <= ci <= 8:
                c.fill = S_FILL

        ws.row_dimensions[5].height = 18
        ws.row_dimensions[6].height = 30

        col_widths = [13, 28, 22, 16, 9, 13, 9, 13, 9, 13]
        for ci, cw in enumerate(col_widths, 1):
            ws.column_dimensions[CL(ci)].width = cw

        # ── Data rows ─────────────────────────────────────────
        sks_groups = {}
        for r in rows:
            key = r.get("no_skshhk") or "-"
            if key not in sks_groups:
                sks_groups[key] = []
            sks_groups[key].append(r)

        data_row  = 7
        sub_by_kj = {}
        FMT_TOT = {5: '#,##0;-#,##0;"-"', 6: '#,##0.00;-#,##0.00;"-"', 7: '#,##0;-#,##0;"-"',
                   8: '#,##0.00;-#,##0.00;"-"', 9: '#,##0;-#,##0;"-"', 10: '#,##0.00;-#,##0.00;"-"'}

        for sks_key, sks_rows in sks_groups.items():
            sks_sub = sub_zeros()
            sks_awal = data_row

            for idx, r in enumerate(sks_rows):
                kj  = r.get("kelompok_jenis") or "-"
                bks = int(r.get("batang_kbs") or 0)
                vks = float(r.get("volume_kbs") or 0)
                bkb = int(r.get("batang_kbb") or 0)
                vkb = float(r.get("volume_kbb") or 0)
                tb  = int(r.get("total_batang") or 0)
                tv  = float(r.get("total_volume") or 0)

                if kj not in sub_by_kj:
                    sub_by_kj[kj] = sub_zeros()
                sub = sub_by_kj[kj]
                sub[0]+=bks; sub[1]+=vks; sub[2]+=bkb; sub[3]+=vkb; sub[4]+=tb; sub[5]+=tv
                sks_sub[0]+=bks; sks_sub[1]+=vks; sks_sub[2]+=bkb; sks_sub[3]+=vkb
                sks_sub[4]+=tb;  sks_sub[5]+=tv

                show_tgl = (r.get("tanggal") or "") if idx == 0 else ""
                show_sks = sks_key                  if idx == 0 else ""
                row_brd  = brd_top if idx == 0 else brd_mid

                vals = [show_tgl, r.get("customer") or "", show_sks, kj,
                        fz(bks), fz(round(vks, 2)), fz(bkb), fz(round(vkb, 2)),
                        fz(tb), fz(round(tv, 2))]
                write_cells(data_row, vals, N_FONT, brd=row_brd)
                if show_sks:
                    ws.cell(row=data_row, column=3).font = Font(
                        name="DIN Light", bold=True, size=9, color="0A4D8C")
                ws.row_dimensions[data_row].height = 15
                data_row += 1

            # Total per No. SKSHHK
            tot_sks = ["", "TOTAL", "", ""] + [f"=SUM({CL(ci)}{sks_awal}:{CL(ci)}{data_row - 1})" for ci in range(5, 11)]
            write_cells(data_row, tot_sks, SKS_TOT_FNT, brd=brd_bot)
            for ci in range(5, 11):
                ws.cell(row=data_row, column=ci).number_format = FMT_TOT[ci]
            ws.merge_cells(f"B{data_row}:D{data_row}")
            ws.cell(row=data_row, column=2).alignment = L_AL
            ws.row_dimensions[data_row].height = 14
            data_row += 1

        # Subtotal per kelompok jenis (rumus SUMIF atas kolom D; baris TOTAL grup tidak ikut karena D kosong)
        akhir_data = data_row - 1
        sub_awal = data_row
        for kj, sub in sub_by_kj.items():
            kj_f = str(kj).replace('"', '""')
            sub_vals = ["", f"SUB TOTAL  {kj}", "", ""] + [
                f'=SUMIF($D$7:$D${akhir_data},"{kj_f}",{CL(ci)}$7:{CL(ci)}${akhir_data})' for ci in range(5, 11)]
            write_cells(data_row, sub_vals, SUB_FONT)
            for ci in range(5, 11):
                ws.cell(row=data_row, column=ci).number_format = FMT_TOT[ci]
            ws.merge_cells(f"B{data_row}:D{data_row}")
            ws.cell(row=data_row, column=2).alignment = L_AL
            ws.row_dimensions[data_row].height = 16
            data_row += 1

        # Grand total
        gt_bks = sum(int(r.get("batang_kbs") or 0) for r in rows)
        gt_vks = round(sum(float(r.get("volume_kbs") or 0) for r in rows), 2)
        gt_bkb = sum(int(r.get("batang_kbb") or 0) for r in rows)
        gt_vkb = round(sum(float(r.get("volume_kbb") or 0) for r in rows), 2)
        if sub_by_kj:
            gt_vals = ["", "GRAND TOTAL", "", ""] + [f"=SUM({CL(ci)}{sub_awal}:{CL(ci)}{data_row - 1})" for ci in range(5, 11)]
        else:
            gt_vals = ["", "GRAND TOTAL", "", "", 0, 0, 0, 0, 0, 0]
        write_cells(data_row, gt_vals, TOT_FONT, fill=TOT_FILL)
        for ci in range(5, 11):
            ws.cell(row=data_row, column=ci).number_format = FMT_TOT[ci]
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

        r_date = tr + 2
        ws.merge_cells(f"A{r_date}:D{r_date}")
        c_date = ws.cell(row=r_date, column=1, value=tgl_ttd)
        c_date.font = TTD_FONT; c_date.alignment = TTD_C
        ws.row_dimensions[r_date].height = 16

        r_jabatan = r_date + 2
        ws.merge_cells(f"A{r_jabatan}:D{r_jabatan}")
        c1 = ws.cell(row=r_jabatan, column=1, value=ganisph_jabatan)
        c1.font = TTD_FONT; c1.alignment = TTD_C
        ws.merge_cells(f"G{r_jabatan}:J{r_jabatan}")
        c2 = ws.cell(row=r_jabatan, column=7, value=kasie_jabatan)
        c2.font = TTD_FONT; c2.alignment = TTD_C
        ws.row_dimensions[r_jabatan].height = 16

        for rx in range(r_jabatan + 1, r_jabatan + 6):
            ws.row_dimensions[rx].height = 15

        r_nama = r_jabatan + 6
        ws.merge_cells(f"A{r_nama}:D{r_nama}")
        n1 = ws.cell(row=r_nama, column=1, value=ganisph_nama)
        n1.font = TTD_UNDERLINE; n1.alignment = TTD_C
        ws.merge_cells(f"G{r_nama}:J{r_nama}")
        n2 = ws.cell(row=r_nama, column=7, value=kasie_nama)
        n2.font = TTD_UNDERLINE; n2.alignment = TTD_C
        ws.row_dimensions[r_nama].height = 16

        if ganisph_noreg:
            r_noreg = r_nama + 1
            ws.merge_cells(f"A{r_noreg}:D{r_noreg}")
            nr = ws.cell(row=r_noreg, column=1, value=f"No. Reg. {ganisph_noreg}")
            nr.font = TTD_REG; nr.alignment = TTD_C
            ws.row_dimensions[r_noreg].height = 14

        ws.freeze_panes = "A7"
        # sampai baris terakhir terisi (termasuk total & tanda tangan)
        ws.print_area = f"A1:{CL(NCOLS)}{ws.max_row}"
        # fitToWidth baru berlaku bila fitToPage aktif
        # A4, pas selebar kertas, sampai baris terakhir, kepala diulang
        cetak_penuh(ws)
        buf = io.BytesIO()
        wb.save(buf); buf.seek(0)
        fname = f"PUHH_Rekap_SKSHHK_{bulan or 'Semua'}.xlsx"
        return send_file(buf, mimetype="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                         as_attachment=True, download_name=fname)

    # Default: CSV
    buf = io.StringIO()
    w2 = csv.writer(buf)
    w2.writerow(["Tanggal","Customer","No. SKSHHK","Kelompok Jenis",
                 "Batang KBS","Volume KBS","Batang KBB","Volume KBB","Total Batang","Total Volume"])
    for r in rows:
        w2.writerow([r["tanggal"],r["customer"],r["no_skshhk"],r["kelompok_jenis"],
                     r["batang_kbs"],r["volume_kbs"],r["batang_kbb"],r["volume_kbb"],
                     r["total_batang"],r["total_volume"]])
    fname = f"PUHH_Rekap_SKSHHK_{bulan or 'Semua'}.csv"
    return Response(buf.getvalue(), mimetype="text/csv",
                    headers={"Content-Disposition": f"attachment;filename={fname}"})


# ── EMAIL ──────────────────────────────────────────────────

# Cek apakah email tersedia
@bp_penjualan.route("/email-status", methods=["GET"])
@jwt_required()
def email_status():
    return jsonify({"tersedia": config_tersedia()})


# Kirim laporan SKSHHK via email
@bp_penjualan.route("/kirim-email", methods=["POST"])
@jwt_required()
@role_required("operator")   # mengirim dokumen ke luar perusahaan
def kirim_email_skshhk():
    d = request.get_json() or {}
    no_skshhk  = (d.get("no_skshhk") or "").strip()
    to_email   = (d.get("email") or "").strip()
    catatan    = (d.get("catatan") or "").strip()

    if not no_skshhk:
        return jsonify({"error": "No. SKSHHK wajib diisi"}), 400
    if not to_email:
        return jsonify({"error": "Alamat email tujuan wajib diisi"}), 400
    if not config_tersedia():
        return jsonify({"error": "Konfigurasi email belum diatur - hubungi administrator"}), 503

    # Ambil data SKSHHK
    rows = query("""
        SELECT p.id_kayu, p.volume_jual, p.pembeli, p.tanggal_skshhk, p.no_dkb,
               COALESCE(lb.jenis, l.jenis) AS jenis,
               COALESCE(lb.kelompok_jenis, l.kelompok_jenis) AS kelompok_jenis,
               COALESCE(bk.diameter_rata_cm, l.diameter_rata_cm) AS diameter_rata_cm,
               COALESCE(bk.panjang_m, l.panjang_m) AS panjang_m,
               p.volume_jual AS volume_m3
        FROM t_penjualan p
        LEFT JOIN t_lhp_batang l  ON l.id_kayu=p.id_kayu AND p.is_bucking=FALSE
        LEFT JOIN t_bucking bk    ON bk.id_potongan=p.id_kayu AND p.is_bucking=TRUE
        LEFT JOIN t_lhp_batang lb ON lb.id_kayu=bk.id_batang_induk
        WHERE p.no_skshhk=%s ORDER BY p.id
    """, (no_skshhk,))
    if not rows:
        return jsonify({"error": f"SKSHHK '{no_skshhk}' tidak ditemukan"}), 404

    pembeli    = rows[0]["pembeli"]
    tanggal    = str(rows[0]["tanggal_skshhk"])
    no_dkb     = rows[0]["no_dkb"] or ""
    total_vol  = round(sum(float(r["volume_jual"] or 0) for r in rows), 2)
    jml_batang = len(rows)

    # Generate dokumen Word
    try:
        doc_bytes = buat_rekap_skshhk({
            "no_skshhk": no_skshhk,
            "pembeli":   pembeli,
            "tanggal":   tanggal,
            "no_dkb":    no_dkb,
            "batang":    [dict(r) for r in rows],
        })
    except Exception as e:
        return jsonify({"error": ramah(e, "Gagal generate dokumen")}), 500

    # Format tanggal Indonesia
    try:
        tgl_obj = datetime.date.fromisoformat(tanggal)
        BULAN = ["","Januari","Februari","Maret","April","Mei","Juni",
                 "Juli","Agustus","September","Oktober","November","Desember"]
        tgl_id = f"{tgl_obj.day} {BULAN[tgl_obj.month]} {tgl_obj.year}"
    except Exception:
        tgl_id = tanggal

    # Body email HTML
    catatan_html = f"<p><b>Catatan:</b> {catatan}</p>" if catatan else ""
    body = f"""
    <html><body style="font-family:Arial,sans-serif;color:#1e293b;font-size:14px">
      <p>Yth. Bapak/Ibu,</p>
      <p>Bersama email ini kami sampaikan <b>Rekap Penjualan (SKSHHK)</b> dengan rincian sebagai berikut:</p>
      <table style="border-collapse:collapse;margin:12px 0">
        <tr><td style="padding:4px 12px 4px 0;color:#64748b">No. SKSHHK</td>
            <td style="padding:4px 0"><b>{no_skshhk}</b></td></tr>
        <tr><td style="padding:4px 12px 4px 0;color:#64748b">Pembeli</td>
            <td style="padding:4px 0"><b>{pembeli}</b></td></tr>
        <tr><td style="padding:4px 12px 4px 0;color:#64748b">Tanggal</td>
            <td style="padding:4px 0">{tgl_id}</td></tr>
        <tr><td style="padding:4px 12px 4px 0;color:#64748b">Jumlah Batang</td>
            <td style="padding:4px 0"><b>{jml_batang} batang</b></td></tr>
        <tr><td style="padding:4px 12px 4px 0;color:#64748b">Total Volume</td>
            <td style="padding:4px 0"><b>{total_vol:,.4f} m³</b></td></tr>
        {f'<tr><td style="padding:4px 12px 4px 0;color:#64748b">No. DKB</td><td>{no_dkb}</td></tr>' if no_dkb else ''}
      </table>
      {catatan_html}
      <p>Dokumen rekap terlampir dalam format Word (.docx).</p>
      <br>
      <p style="color:#64748b;font-size:12px">-<br>
      Dikirim otomatis oleh Sistem SIPUHH v2<br>
      PT. ITCI Kartika Utama</p>
    </body></html>
    """

    fname = f"Rekap_{no_skshhk.replace('/', '_')}.docx"
    hasil = kirim_email(
        to_email     = to_email,
        subject      = f"Rekap Penjualan SKSHHK {no_skshhk} - {pembeli}",
        body_html    = body,
        attachment_bytes = doc_bytes,
        attachment_name  = fname,
        attachment_mime  = "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    )
    if not hasil["ok"]:
        return jsonify({"error": hasil["error"]}), 502

    return jsonify({"ok": True, "pesan": f"Email berhasil dikirim ke {to_email}"})


# ── EMAIL CONFIG (superadmin) ─────────────────────────────

@bp_penjualan.route("/email-config", methods=["GET"])
@jwt_required()
@role_required("admin")
def get_email_config():
    cfg = query("""SELECT id, smtp_host, smtp_port, smtp_user, from_name,
                          from_email, use_tls, aktif, keterangan, updated_at
                   FROM m_email_config LIMIT 1""", one=True)
    return jsonify(cfg or {})


@bp_penjualan.route("/email-config", methods=["PUT"])
@jwt_required()
@role_required("superadmin")
def set_email_config():
    d = request.get_json() or {}
    existing = query("SELECT id FROM m_email_config LIMIT 1", one=True)
    fields = ["smtp_host","smtp_port","smtp_user","smtp_pass",
              "from_name","from_email","use_tls","aktif","keterangan"]
    if existing:
        sets, vals = [], []
        for f in fields:
            if f in d:
                sets.append(f"{f}=%s"); vals.append(d[f])
        if sets:
            vals.append(existing["id"])
            execute(f"UPDATE m_email_config SET {', '.join(sets)}, updated_at=NOW() WHERE id=%s", vals)
    else:
        execute("""INSERT INTO m_email_config
                   (smtp_host,smtp_port,smtp_user,smtp_pass,from_name,from_email,use_tls,aktif,keterangan)
                   VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s)""",
                (d.get("smtp_host"), d.get("smtp_port",587), d.get("smtp_user"),
                 d.get("smtp_pass"), d.get("from_name","SIPUHH ITCI"),
                 d.get("from_email"), d.get("use_tls",True),
                 d.get("aktif",True), d.get("keterangan")))
    return jsonify({"ok": True, "pesan": "Konfigurasi email disimpan"})


@bp_penjualan.route("/email-test", methods=["POST"])
@jwt_required()
@role_required("admin")
def test_email():
    d      = request.get_json() or {}
    to_em  = (d.get("email") or "").strip()
    if not to_em:
        return jsonify({"ok": False, "error": "Alamat email wajib diisi"}), 400
    hasil = kirim_email(
        to_email  = to_em,
        subject   = "✅ Test Email dari SIPUHH v2",
        body_html = "<p>Ini adalah pesan test dari <b>Sistem SIPUHH v2</b> - PT. ITCI Kartika Utama.</p>",
    )
    return jsonify(hasil)
