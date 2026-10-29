"""
routes/customer.py - Master Customer + PO/Kontrak per customer
"""
import datetime
import math
from flask import Blueprint, jsonify, request
from flask_jwt_extended import jwt_required
from database import query, execute, execute_returning, transaction
from utils.auth_helper import role_required
from utils.permission import permission_required

bp_customer = Blueprint("customer", __name__, url_prefix="/api/customer")

_EDITABLE = [
    "nama_customer","no_iui","no_siup","no_npwp",
    "no_kontrak","tgl_kontrak","tgl_kontrak_berakhir","nilai_kontrak",
    "no_po","tgl_po","alamat","kota","provinsi",
    "no_hp","no_fax","email","nama_pic","jabatan_pic","hp_pic",
    "status","keterangan"
]


# ── LIST & DETAIL CUSTOMER ────────────────────────────────

@bp_customer.route("", methods=["GET"])
@jwt_required()
def list_customer():
    search = request.args.get("q","").strip()
    status = request.args.get("status","Aktif")
    where, params = [], []
    if search:
        where.append("(nama_customer ILIKE %s OR kode_customer ILIKE %s)")
        params += [f"%{search}%"]*2
    if status and status != "semua":
        where.append("status=%s"); params.append(status)
    w = ("WHERE "+" AND ".join(where)) if where else ""
    rows = query(f"SELECT * FROM m_customer {w} ORDER BY nama_customer", params)
    return jsonify(rows)


@bp_customer.route("/<int:id_cust>", methods=["GET"])
@jwt_required()
def detail_customer(id_cust):
    c = query("SELECT * FROM m_customer WHERE id=%s", (id_cust,), one=True)
    if not c: return jsonify({"error":"Tidak ditemukan"}), 404
    return jsonify(c)


# ── REKAP PO ─────────────────────────────────────────────

_KEL_KEY = (("Meranti", "meranti"), ("RC", "rc"), ("KI", "ki"))


def _pelacakan_tahap(b, po, jual_urut, kunci_po):
    """Pecah penjualan sebuah blok per tahap harga (kontrak awal, lalu tiap perpanjangan) menurut tanggal.

    Mengembalikan (daftar_tahap, total_pemasukan). Tiap tahap: kuota, volume terjual, sisa (kuota dikurangi
    terjual; negatif = melebihi kuota), harga, dan pemasukan (Rp). Penjualan dari blok di luar rincian
    tidak dipecah (kontrak untuk pembelian kayu, bukan per blok).
    """
    from services.nominal_penjualan_service import susun_tahap_berlabel, alokasi_berurutan
    judul = {e["id"]: e["judul"] for e in b.get("ext", [])}
    daftar, total = [], 0.0
    for kel, k in _KEL_KEY:
        ext = [{"id": e["id"], "judul": e["judul"], "vol": {kel: e[f"vol_{k}"]}, "harga": {kel: e[f"harga_{k}"]}}
               for e in b.get("ext", []) if e[f"vol_{k}"] > 0]
        awal_vol = float(b[f"awal_{k}"] or 0)
        awal = {"vol": {kel: awal_vol}, "harga": {kel: float(b[f"harga_{k}_rp"] or 0)}}
        tahap = susun_tahap_berlabel(kel, float(po[f"harga_{k}_rp"] or 0), awal, ext)
        kumulatif = 0.0
        hasil = {}
        for vol in jual_urut.get((kunci_po, (b["kode_blok"] or "").lower(), kel), []):
            for bag in alokasi_berurutan(kumulatif, vol, tahap):
                h = hasil.setdefault(bag["label"], {"vol": 0.0, "nominal": 0.0})
                h["vol"] += bag["vol"]
                h["nominal"] += bag["nominal"]
            kumulatif += vol
        for kap, harga, label in tahap:
            h = hasil.get(label, {"vol": 0.0, "nominal": 0.0})
            if label == "awal":
                kuota = awal_vol or None
                nama = "Kontrak awal"
            else:
                kuota = kap
                nama = f"Perpanjangan: {judul.get(label) or '#' + str(label)}"
            if kuota is None and h["vol"] <= 0:
                continue
            total += h["nominal"]
            daftar.append({
                "kelompok": kel, "label": nama,
                "id_perpanjangan": None if label == "awal" else label,
                "harga": round(harga, 2),
                "kuota": round(kuota, 4) if kuota is not None else None,
                "terjual": round(h["vol"], 2),
                "sisa": round(kuota - h["vol"], 2) if kuota is not None else None,
                "nominal": round(h["nominal"], 2),
            })
    return daftar, round(total, 2)


@bp_customer.route("/<int:id_cust>/rekap_po", methods=["GET"])
@jwt_required()
def rekap_po_customer(id_cust):
    """Rekapitulasi volume penjualan per No. PO/Kontrak dari tabel m_customer_po."""
    c = query("SELECT id, nama_customer FROM m_customer WHERE id=%s", (id_cust,), one=True)
    if not c: return jsonify({"error":"Tidak ditemukan"}), 404

    # Ambil daftar PO yang terdaftar untuk customer ini
    pos = query("""
        SELECT po.id, po.no_po_kontrak,
               po.volume_meranti_m3 AS volume_meranti_awal,
               po.volume_rc_m3      AS volume_rc_awal,
               COALESCE(pv.tambah_meranti,0) AS tambah_meranti,
               COALESCE(pv.tambah_rc,0)      AS tambah_rc,
               -- volume kontrak efektif = volume awal + seluruh perpanjangan
               NULLIF(COALESCE(po.volume_meranti_m3,0) + COALESCE(pv.tambah_meranti,0), 0)
                                             AS volume_meranti_m3,
               NULLIF(COALESCE(po.volume_rc_m3,0) + COALESCE(pv.tambah_rc,0), 0)
                                             AS volume_rc_m3,
               po.volume_stapel_meranti_m3, po.volume_stapel_rc_m3,
               po.harga_meranti_rp, po.harga_rc_rp, po.harga_ki_rp,
               po.tgl_mulai, po.tgl_berakhir, po.status, po.keterangan,
               (SELECT MAX(pp.tgl_berakhir) FROM m_customer_perpanjangan pp
                WHERE pp.id_po = po.id) AS tgl_perpanjangan
        FROM m_customer_po po
        LEFT JOIN (SELECT id_po, SUM(volume_meranti_m3) AS tambah_meranti,
                          SUM(volume_rc_m3) AS tambah_rc
                   FROM m_customer_perpanjangan GROUP BY id_po) pv ON pv.id_po = po.id
        WHERE po.id_customer=%s ORDER BY po.created_at
    """, (id_cust,))

    # Rincian per blok: kontrak (m_customer_po_blok) dan realisasi (penjualan per blok asal kayu).
    # Dua kueri untuk seluruh PO customer ini, bukan satu per PO.
    # Kuota blok = volume blok di PO (awal) + tambahan dari perpanjangan; blok yang hanya ada di
    # perpanjangan ikut tampil (ada_di_po=False, harga mengikuti PO).
    _KEL = ("meranti", "rc", "ki")
    blok_by_po, _idx = {}, {}
    for b in query(_SQL_LIST_BLOK.format(
            kondisi="b.id_po IN (SELECT id FROM m_customer_po WHERE id_customer=%s)"), (id_cust,)) or []:
        d = dict(b)
        d["ada_di_po"] = True
        for k in _KEL:
            d[f"awal_{k}"] = float(d[f"volume_{k}_m3"] or 0)
            d[f"tambah_{k}"] = 0.0
        blok_by_po.setdefault(d["id_po"], []).append(d)
        _idx[(d["id_po"], d["kode_blok"].lower())] = d
    for e in query("""
            SELECT pp.id_po, eb.kode_blok, m.nama_blok, eb.volume_meranti_m3, eb.volume_rc_m3, eb.volume_ki_m3,
                   eb.harga_meranti_rp, eb.harga_rc_rp, eb.harga_ki_rp, pp.id AS id_pp, pp.judul
            FROM m_customer_perpanjangan_blok eb
            JOIN m_customer_perpanjangan pp ON pp.id = eb.id_perpanjangan
            LEFT JOIN m_blok_rkt m ON m.kode_blok = eb.kode_blok
            WHERE pp.id_customer=%s ORDER BY pp.id_po, pp.id, eb.id""", (id_cust,)) or []:
        d = _idx.get((e["id_po"], e["kode_blok"].lower()))
        if d is None:
            d = {"id_po": e["id_po"], "kode_blok": e["kode_blok"], "nama_blok": e["nama_blok"],
                 "keterangan": None, "ada_di_po": False}
            for k in _KEL:
                d[f"harga_{k}_rp"] = None
                d[f"awal_{k}"] = 0.0
                d[f"tambah_{k}"] = 0.0
            blok_by_po.setdefault(e["id_po"], []).append(d)
            _idx[(e["id_po"], e["kode_blok"].lower())] = d
        for k in _KEL:
            d[f"tambah_{k}"] += float(e[f"volume_{k}_m3"] or 0)
        d.setdefault("ext", []).append({"id": e["id_pp"], "judul": e["judul"],
                                        **{f"vol_{k}": float(e[f"volume_{k}_m3"] or 0) for k in _KEL},
                                        **{f"harga_{k}": float(e[f"harga_{k}_rp"] or 0) for k in _KEL}})
    for daftar_blok in blok_by_po.values():
        for d in daftar_blok:
            for k in _KEL:
                d[f"volume_{k}_m3"] = (d[f"awal_{k}"] + d[f"tambah_{k}"]) or None
    real_blok = {}
    if blok_by_po:
        for r in query("""
            SELECT LOWER(TRIM(p.po_perjanjian)) AS po,
                   COALESCE(lb.kode_blok, l.kode_blok) AS blok,
                   COALESCE(lb.kelompok_jenis, l.kelompok_jenis) AS kel,
                   ROUND(COALESCE(SUM(p.volume_jual),0)::numeric, 2) AS vol
            FROM t_penjualan p
            LEFT JOIN t_lhp_batang l  ON l.id_kayu=p.id_kayu AND p.is_bucking=FALSE
            LEFT JOIN t_bucking bk    ON bk.id_potongan=p.id_kayu AND p.is_bucking=TRUE
            LEFT JOIN t_lhp_batang lb ON lb.id_kayu=bk.id_batang_induk
            WHERE (p.id_customer=%s OR LOWER(TRIM(p.pembeli))=LOWER(TRIM(%s)))
              AND COALESCE(TRIM(p.po_perjanjian),'') <> ''
            GROUP BY 1, 2, 3""", (id_cust, c["nama_customer"])) or []:
            d = real_blok.setdefault((r["po"], (r["blok"] or "").lower()), {})
            kel = r["kel"] if r["kel"] in ("Meranti", "RC", "KI") else "RC"
            d[kel] = d.get(kel, 0.0) + float(r["vol"] or 0)

    # Penjualan per blok satu per satu menurut tanggal: dasar pelacakan per tahap perpanjangan
    jual_urut = {}
    if blok_by_po:
        for r in query("""
            SELECT LOWER(TRIM(p.po_perjanjian)) AS po,
                   COALESCE(lb.kode_blok, l.kode_blok) AS blok,
                   COALESCE(lb.kelompok_jenis, l.kelompok_jenis) AS kel,
                   p.volume_jual AS vol
            FROM t_penjualan p
            LEFT JOIN t_lhp_batang l  ON l.id_kayu=p.id_kayu AND p.is_bucking=FALSE
            LEFT JOIN t_bucking bk    ON bk.id_potongan=p.id_kayu AND p.is_bucking=TRUE
            LEFT JOIN t_lhp_batang lb ON lb.id_kayu=bk.id_batang_induk
            WHERE (p.id_customer=%s OR LOWER(TRIM(p.pembeli))=LOWER(TRIM(%s)))
              AND COALESCE(TRIM(p.po_perjanjian),'') <> ''
            ORDER BY p.tanggal_skshhk NULLS LAST, p.id""", (id_cust, c["nama_customer"])) or []:
            kel = r["kel"] if r["kel"] in ("Meranti", "RC", "KI") else "RC"
            jual_urut.setdefault((r["po"], (r["blok"] or "").lower(), kel), []).append(float(r["vol"] or 0))

    def _pct(vol, kontrak):
        if not kontrak or not vol: return None
        return round(float(vol) / float(kontrak) * 100, 1)

    def _warn(pct, status_po):
        if status_po in ('Nonaktif','Selesai'): return "selesai"
        if pct is None: return None
        if pct >= 90:   return "kritis"
        if pct >= 75:   return "hampir"
        return None

    result = []
    total_meranti = 0.0
    total_rc      = 0.0

    for po in pos:
        # Hitung volume terjual yang cocok dengan no_po_kontrak ini
        sold = query("""
            SELECT
                COUNT(DISTINCT p.no_skshhk)                              AS jml_skshhk,
                COUNT(*)                                                  AS batang,
                ROUND(COALESCE(SUM(p.volume_jual),0)::numeric, 2)        AS volume_total,
                ROUND(COALESCE(SUM(p.volume_jual) FILTER(
                    WHERE COALESCE(lb.kelompok_jenis,l.kelompok_jenis)='Meranti'),0)::numeric, 2) AS volume_meranti,
                ROUND(COALESCE(SUM(p.volume_jual) FILTER(
                    WHERE COALESCE(lb.kelompok_jenis,l.kelompok_jenis)='RC'),0)::numeric, 2)      AS volume_rc
            FROM t_penjualan p
            LEFT JOIN t_lhp_batang l  ON l.id_kayu=p.id_kayu AND p.is_bucking=FALSE
            LEFT JOIN t_bucking bk    ON bk.id_potongan=p.id_kayu AND p.is_bucking=TRUE
            LEFT JOIN t_lhp_batang lb ON lb.id_kayu=bk.id_batang_induk
            WHERE LOWER(TRIM(p.pembeli))      = LOWER(TRIM(%s))
              AND LOWER(TRIM(p.po_perjanjian)) = LOWER(TRIM(%s))
        """, (c["nama_customer"], po["no_po_kontrak"]), one=True)

        sold_stapel = query("""
            SELECT
                ROUND(COALESCE(SUM(ps.volume) FILTER(WHERE ps.jenis ILIKE '%%meranti%%'),0)::numeric, 2) AS volume_stapel_meranti,
                ROUND(COALESCE(SUM(ps.volume) FILTER(WHERE ps.jenis NOT ILIKE '%%meranti%%'),0)::numeric, 2) AS volume_stapel_rc,
                ROUND(COALESCE(SUM(ps.volume),0)::numeric, 2) AS volume_stapel
            FROM t_penjualan_stapel ps
            WHERE (
                (ps.id_customer = %s AND LOWER(TRIM(ps.no_po)) = LOWER(TRIM(%s)))
                OR
                (ps.id_customer IS NULL
                 AND LOWER(TRIM(ps.tujuan)) = LOWER(TRIM(%s))
                 AND LOWER(TRIM(ps.no_po))  = LOWER(TRIM(%s)))
            )
        """, (id_cust, po["no_po_kontrak"], c["nama_customer"], po["no_po_kontrak"]), one=True)

        vm  = float(sold["volume_meranti"] or 0)
        vr  = float(sold["volume_rc"]      or 0)
        vsm = float(sold_stapel["volume_stapel_meranti"] or 0)
        vsr = float(sold_stapel["volume_stapel_rc"]      or 0)
        vs  = float(sold_stapel["volume_stapel"]         or 0)
        total_meranti += vm
        total_rc      += vr

        pct_m  = _pct(vm,  po["volume_meranti_m3"])
        pct_r  = _pct(vr,  po["volume_rc_m3"])
        pct_sm = _pct(vsm, po["volume_stapel_meranti_m3"])
        pct_sr = _pct(vsr, po["volume_stapel_rc_m3"])
        st     = po["status"]

        kunci_po = (po["no_po_kontrak"] or "").strip().lower()
        rincian_blok = []
        for b in blok_by_po.get(po["id"], []):
            r = real_blok.get((kunci_po, (b["kode_blok"] or "").lower()), {})
            item = {"kode_blok": b["kode_blok"], "nama_blok": b["nama_blok"], "keterangan": b["keterangan"],
                    "ada_di_po": b["ada_di_po"]}
            for kel, k in (("Meranti", "meranti"), ("RC", "rc"), ("KI", "ki")):
                kontrak = float(b[f"volume_{k}_m3"]) if b[f"volume_{k}_m3"] else None
                terjual = round(float(r.get(kel, 0.0)), 2)
                pct = _pct(terjual, kontrak)
                item[f"volume_{k}_m3"] = kontrak
                item[f"awal_{k}"]      = b[f"awal_{k}"]
                item[f"tambah_{k}"]    = b[f"tambah_{k}"]
                # harga tiap tahap berurutan: awal, lalu tiap perpanjangan yang menambah volume kelompok ini
                item[f"harga_tahap_{k}"] = (
                    ([float(b[f"harga_{k}_rp"] or 0)] if b[f"awal_{k}"] > 0 else [])
                    + [e[f"harga_{k}"] for e in b.get("ext", []) if e[f"vol_{k}"] > 0])
                item[f"harga_{k}_rp"]  = float(b[f"harga_{k}_rp"]) if b[f"harga_{k}_rp"] else 0
                item[f"terjual_{k}"]   = terjual
                item[f"pct_{k}"]       = pct
                item[f"warning_{k}"]   = _warn(pct, st)
            item["tahap_jual"], item["pemasukan"] = _pelacakan_tahap(b, po, jual_urut, kunci_po)
            rincian_blok.append(item)
        # Kontrak/PO adalah untuk pembelian kayu, bukan per blok: penjualan dari blok yang tidak ada di
        # rincian itu wajar dan sengaja TIDAK diberi peringatan. Rincian blok hanya pelengkap volume/harga.

        result.append({
            "id":             po["id"],
            "no_po_kontrak":  po["no_po_kontrak"],
            "status_po":      st,
            "tgl_mulai":      str(po["tgl_mulai"])    if po["tgl_mulai"]    else None,
            "tgl_berakhir":   str(po["tgl_berakhir"]) if po["tgl_berakhir"] else None,
            "tgl_perpanjangan": str(po["tgl_perpanjangan"]) if po["tgl_perpanjangan"] else None,
            "keterangan":     po["keterangan"],
            "volume_kontrak_meranti":        float(po["volume_meranti_m3"])         if po["volume_meranti_m3"]         else None,
            "volume_kontrak_rc":             float(po["volume_rc_m3"])              if po["volume_rc_m3"]              else None,
            # volume awal (tanpa perpanjangan) -- dipakai form edit PO supaya
            # perpanjangan tidak ikut tersimpan sebagai volume awal
            "volume_kontrak_meranti_awal":   float(po["volume_meranti_awal"])       if po["volume_meranti_awal"]       else None,
            "volume_kontrak_rc_awal":        float(po["volume_rc_awal"])            if po["volume_rc_awal"]            else None,
            "tambah_meranti":                float(po["tambah_meranti"] or 0),
            "tambah_rc":                     float(po["tambah_rc"] or 0),
            "volume_kontrak_stapel_meranti": float(po["volume_stapel_meranti_m3"])  if po["volume_stapel_meranti_m3"]  else None,
            "volume_kontrak_stapel_rc":      float(po["volume_stapel_rc_m3"])       if po["volume_stapel_rc_m3"]       else None,
            "harga_meranti_rp": float(po["harga_meranti_rp"]) if po["harga_meranti_rp"] else 0,
            "harga_rc_rp":      float(po["harga_rc_rp"])      if po["harga_rc_rp"]      else 0,
            "harga_ki_rp":      float(po["harga_ki_rp"])      if po["harga_ki_rp"]      else 0,
            "blok":           rincian_blok,
            "pemasukan_blok": round(sum(x["pemasukan"] for x in rincian_blok), 2),
            "jml_skshhk":     sold["jml_skshhk"],
            "batang":         sold["batang"],
            "volume_meranti": vm,
            "volume_rc":      vr,
            "volume_stapel_meranti": vsm,
            "volume_stapel_rc":      vsr,
            "volume_stapel":  vs,
            "pct_meranti":    pct_m,  "warning_meranti":        _warn(pct_m,  st),
            "pct_rc":         pct_r,  "warning_rc":             _warn(pct_r,  st),
            "pct_stapel_meranti": pct_sm, "warning_stapel_meranti": _warn(pct_sm, st),
            "pct_stapel_rc":      pct_sr, "warning_stapel_rc":      _warn(pct_sr, st),
        })

    return jsonify({
        "total_meranti": round(total_meranti, 2),
        "total_rc":      round(total_rc, 2),
        "per_po":        result,
    })


# ── CRUD PO/KONTRAK ───────────────────────────────────────

# ── RINCIAN PO PER BLOK ───────────────────────────────────
# Satu No. PO/Kontrak bisa memuat beberapa blok RKT dengan volume dan harga berbeda (migrasi 0053).
_BLOK_VOL = ("volume_meranti_m3", "volume_rc_m3", "volume_ki_m3")
_BLOK_HRG = ("harga_meranti_rp", "harga_rc_rp", "harga_ki_rp")


def _angka_blok(v, label):
    """Kosong -> None; angka >= 0 -> float; selain itu ValueError."""
    if v is None or (isinstance(v, str) and not v.strip()):
        return None
    try:
        n = float(str(v).replace(",", "."))
    except (TypeError, ValueError):
        raise ValueError(f"{label} bukan angka ({v!r})")
    if not math.isfinite(n) or n < 0:
        raise ValueError(f"{label} harus angka >= 0")
    return round(n, 4)


def validasi_blok(daftar, blok_master, volume_po, batas_nama="PO"):
    """Bersihkan dan periksa rincian blok sebuah PO; ValueError berisi alasan yang bisa ditampilkan.

    - blok harus ada di master Blok RKT (huruf besar/kecil diabaikan; kode dipulihkan ke ejaan master),
    - satu blok hanya sekali per PO,
    - volume/harga kosong atau >= 0,
    - total volume Meranti dan RC seluruh blok tidak melebihi volume PO (awal + perpanjangan);
      volume PO kosong/0 = tidak dibatasi.
    """
    if not isinstance(daftar, list):
        raise ValueError("Rincian blok harus berupa daftar")
    master = {str(k).strip().lower(): k for k in blok_master}
    hasil, terlihat = [], set()
    for i, b in enumerate(daftar, 1):
        if not isinstance(b, dict):
            raise ValueError(f"Baris blok {i} tidak valid")
        masukan = str(b.get("kode_blok") or "").strip()
        if not masukan:
            raise ValueError(f"Baris blok {i}: pilih blok")
        kode = master.get(masukan.lower())
        if not kode:
            raise ValueError(f"Blok '{masukan}' tidak ada di master Blok RKT")
        if kode.lower() in terlihat:
            raise ValueError(f"Blok '{kode}' diisi dua kali")
        terlihat.add(kode.lower())
        baris = {"kode_blok": kode, "keterangan": (str(b.get("keterangan") or "").strip() or None)}
        for f in _BLOK_VOL + _BLOK_HRG:
            baris[f] = _angka_blok(b.get(f), f"{kode}: {f.replace('_', ' ')}")
        hasil.append(baris)
    for kelompok, f in (("Meranti", "volume_meranti_m3"), ("RC", "volume_rc_m3")):
        batas = (volume_po or {}).get(kelompok.lower())
        total = round(sum(x[f] or 0 for x in hasil), 4)
        # None = tidak dibatasi; 0 adalah batas yang sah (mis. seluruh volume PO sudah dialokasikan)
        if batas is not None and total > batas + 0.0001:
            raise ValueError(f"Total volume {kelompok} per blok ({total:.2f} m³) melebihi volume {batas_nama} ({batas:.2f} m³)")
    return hasil


_SQL_LIST_BLOK = """
    SELECT b.id, b.id_po, b.kode_blok, m.nama_blok, b.volume_meranti_m3, b.volume_rc_m3, b.volume_ki_m3,
           b.harga_meranti_rp, b.harga_rc_rp, b.harga_ki_rp, b.keterangan
    FROM m_customer_po_blok b LEFT JOIN m_blok_rkt m ON m.kode_blok = b.kode_blok
    WHERE {kondisi} ORDER BY b.id_po, b.id"""


def _volume_po_efektif(po_id):
    """Volume PO untuk batas total blok = volume awal + semua perpanjangan."""
    r = query("""SELECT (COALESCE(po.volume_meranti_m3,0) + COALESCE((SELECT SUM(pp.volume_meranti_m3)
                             FROM m_customer_perpanjangan pp WHERE pp.id_po = po.id),0))::float AS meranti,
                        (COALESCE(po.volume_rc_m3,0) + COALESCE((SELECT SUM(pp.volume_rc_m3)
                             FROM m_customer_perpanjangan pp WHERE pp.id_po = po.id),0))::float AS rc
                 FROM m_customer_po po WHERE po.id=%s""", (po_id,), one=True) or {}
    return {"meranti": r.get("meranti") or None, "rc": r.get("rc") or None}


def _tulis_blok(po_id, bersih):
    """Simpan rincian blok yang sudah divalidasi: upsert, hapus yang hilang, satu transaksi.
    Baris yang nilainya tidak berubah tidak disentuh, jadi tidak tercatat di audit_log."""
    with transaction() as conn:
        cur = conn.cursor()
        for b in bersih:
            cur.execute("""
                INSERT INTO m_customer_po_blok
                  (id_po, kode_blok, volume_meranti_m3, volume_rc_m3, volume_ki_m3,
                   harga_meranti_rp, harga_rc_rp, harga_ki_rp, keterangan)
                VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s)
                ON CONFLICT (id_po, kode_blok) DO UPDATE SET
                  volume_meranti_m3 = EXCLUDED.volume_meranti_m3, volume_rc_m3 = EXCLUDED.volume_rc_m3,
                  volume_ki_m3 = EXCLUDED.volume_ki_m3, harga_meranti_rp = EXCLUDED.harga_meranti_rp,
                  harga_rc_rp = EXCLUDED.harga_rc_rp, harga_ki_rp = EXCLUDED.harga_ki_rp,
                  keterangan = EXCLUDED.keterangan, updated_at = NOW()
                WHERE (m_customer_po_blok.volume_meranti_m3, m_customer_po_blok.volume_rc_m3,
                       m_customer_po_blok.volume_ki_m3, m_customer_po_blok.harga_meranti_rp,
                       m_customer_po_blok.harga_rc_rp, m_customer_po_blok.harga_ki_rp,
                       m_customer_po_blok.keterangan)
                      IS DISTINCT FROM
                      (EXCLUDED.volume_meranti_m3, EXCLUDED.volume_rc_m3, EXCLUDED.volume_ki_m3,
                       EXCLUDED.harga_meranti_rp, EXCLUDED.harga_rc_rp, EXCLUDED.harga_ki_rp,
                       EXCLUDED.keterangan)""",
                (po_id, b["kode_blok"], b["volume_meranti_m3"], b["volume_rc_m3"], b["volume_ki_m3"],
                 b["harga_meranti_rp"], b["harga_rc_rp"], b["harga_ki_rp"], b["keterangan"]))
        cur.execute("DELETE FROM m_customer_po_blok WHERE id_po=%s AND NOT (kode_blok = ANY(%s))",
                    (po_id, [b["kode_blok"] for b in bersih]))


def _tambahan_blok_po(po_id):
    """Total volume tambahan yang SUDAH dialokasikan ke blok lewat perpanjangan PO ini."""
    r = query("""SELECT COALESCE(SUM(eb.volume_meranti_m3),0)::float AS meranti,
                        COALESCE(SUM(eb.volume_rc_m3),0)::float AS rc
                 FROM m_customer_perpanjangan_blok eb
                 JOIN m_customer_perpanjangan pp ON pp.id = eb.id_perpanjangan
                 WHERE pp.id_po = %s""", (po_id,), one=True) or {}
    return {"meranti": r.get("meranti") or 0.0, "rc": r.get("rc") or 0.0}


@bp_customer.route("/<int:id_cust>/po/<int:po_id>/blok", methods=["GET"])
@jwt_required()
def list_po_blok(id_cust, po_id):
    if not query("SELECT 1 FROM m_customer_po WHERE id=%s AND id_customer=%s", (po_id, id_cust), one=True):
        return jsonify({"error": "PO tidak ditemukan"}), 404
    return jsonify(query(_SQL_LIST_BLOK.format(kondisi="b.id_po=%s"), (po_id,)))


@bp_customer.route("/<int:id_cust>/po/<int:po_id>/blok", methods=["PUT"])
@jwt_required()
@permission_required("master_customer")
def simpan_po_blok(id_cust, po_id):
    """Simpan SELURUH rincian blok PO: yang ada diperbarui, yang baru ditambah, yang hilang dihapus.
    Hanya baris yang nilainya berubah yang tercatat di audit_log."""
    if not query("SELECT 1 FROM m_customer_po WHERE id=%s AND id_customer=%s", (po_id, id_cust), one=True):
        return jsonify({"error": "PO tidak ditemukan"}), 404
    d = request.get_json() or {}
    master = [r["kode_blok"] for r in query("SELECT kode_blok FROM m_blok_rkt") or []]
    # Rincian blok PO = kontrak awal per blok; tambahan dari perpanjangan dialokasikan terpisah.
    # Jadi batasnya = volume efektif PO dikurangi yang sudah dialokasikan perpanjangan.
    efektif, tambah = _volume_po_efektif(po_id), _tambahan_blok_po(po_id)
    batas = {k: (max(0.0, efektif[k] - tambah[k]) if efektif.get(k) else None) for k in ("meranti", "rc")}
    try:
        bersih = validasi_blok(d.get("blok", []), master, batas,
                               batas_nama="PO" if not (tambah["meranti"] or tambah["rc"])
                               else "PO setelah dikurangi rincian blok perpanjangan")
    except ValueError as e:
        return jsonify({"error": str(e)}), 400
    _tulis_blok(po_id, bersih)
    return jsonify({"ok": True, "blok": query(_SQL_LIST_BLOK.format(kondisi="b.id_po=%s"), (po_id,))})


@bp_customer.route("/<int:id_cust>/po", methods=["GET"])
@jwt_required()
def list_po(id_cust):
    rows = query("""
        SELECT * FROM m_customer_po WHERE id_customer=%s ORDER BY created_at
    """, (id_cust,))
    return jsonify(rows)


@bp_customer.route("/<int:id_cust>/po", methods=["POST"])
@jwt_required()
@permission_required("master_customer")
def tambah_po(id_cust):
    if not query("SELECT 1 FROM m_customer WHERE id=%s",(id_cust,),one=True):
        return jsonify({"error":"Customer tidak ditemukan"}), 404
    d = request.get_json() or {}
    if not d.get("no_po_kontrak"):
        return jsonify({"error":"No. PO/Kontrak wajib diisi"}), 400
    bersih = None
    if d.get("blok"):
        master = [x["kode_blok"] for x in query("SELECT kode_blok FROM m_blok_rkt") or []]
        try:
            bersih = validasi_blok(d["blok"], master, {
                "meranti": _angka_blok(d.get("volume_meranti_m3"), "Volume Meranti PO") or None,
                "rc":      _angka_blok(d.get("volume_rc_m3"), "Volume RC PO") or None})
        except ValueError as e:
            return jsonify({"error": str(e)}), 400
    r = execute_returning("""
        INSERT INTO m_customer_po
          (id_customer, no_po_kontrak, volume_meranti_m3, volume_rc_m3,
           volume_stapel_meranti_m3, volume_stapel_rc_m3,
           harga_meranti_rp, harga_rc_rp, harga_ki_rp,
           tgl_mulai, tgl_berakhir, status, keterangan)
        VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s) RETURNING *
    """, (
        id_cust,
        d["no_po_kontrak"],
        d.get("volume_meranti_m3")         or None,
        d.get("volume_rc_m3")              or None,
        d.get("volume_stapel_meranti_m3")  or None,
        d.get("volume_stapel_rc_m3")       or None,
        d.get("harga_meranti_rp")          or 0,
        d.get("harga_rc_rp")               or 0,
        d.get("harga_ki_rp")               or 0,
        d.get("tgl_mulai")                 or None,
        d.get("tgl_berakhir")              or None,
        d.get("status","Aktif"),
        d.get("keterangan"),
    ))
    if bersih:
        _tulis_blok(r["id"], bersih)
    return jsonify({"ok":True,"data":r}), 201


@bp_customer.route("/<int:id_cust>/po/<int:po_id>", methods=["PUT"])
@jwt_required()
@role_required("superadmin")
def edit_po(id_cust, po_id):
    if not query("SELECT 1 FROM m_customer_po WHERE id=%s AND id_customer=%s",(po_id,id_cust),one=True):
        return jsonify({"error":"Tidak ditemukan"}), 404
    d = request.get_json() or {}
    fields = ["no_po_kontrak","volume_meranti_m3","volume_rc_m3",
              "volume_stapel_meranti_m3","volume_stapel_rc_m3",
              "harga_meranti_rp","harga_rc_rp","harga_ki_rp",
              "tgl_mulai","tgl_berakhir","status","keterangan"]
    sets, vals = [], []
    for f in fields:
        if f in d:
            sets.append(f"{f}=%s")
            vals.append(d[f] if d[f] != "" else None)
    if not sets: return jsonify({"error":"Tidak ada perubahan"}), 400
    sets.append("updated_at=NOW()")
    vals.append(po_id)
    execute(f"UPDATE m_customer_po SET {','.join(sets)} WHERE id=%s", vals)
    return jsonify({"ok":True,"data":query("SELECT * FROM m_customer_po WHERE id=%s",(po_id,),one=True)})


@bp_customer.route("/<int:id_cust>/po/<int:po_id>", methods=["DELETE"])
@jwt_required()
@role_required("superadmin")
def delete_po(id_cust, po_id):
    if not query("SELECT 1 FROM m_customer_po WHERE id=%s AND id_customer=%s",(po_id,id_cust),one=True):
        return jsonify({"error":"Tidak ditemukan"}), 404
    execute("DELETE FROM m_customer_po WHERE id=%s", (po_id,))
    return jsonify({"ok":True})


# ── PERPANJANGAN KONTRAK (per No. PO/Kontrak) ─────────────

# ── RINCIAN BLOK PADA PERPANJANGAN ─────────────────────── (migrasi 0054)
# Perpanjangan menambah volume PO; rincian ini menunjuk ke blok mana tambahan itu jatuh. Kuota efektif
# sebuah blok = volume blok di PO + tambahan dari perpanjangan. Harga perpanjangan (opsional) berlaku untuk volume
# tambahannya saja; nominal dihitung berurutan (lihat nominal_penjualan_service.susun_tahap).
_SQL_BLOK_PP = """
    SELECT b.id, b.id_perpanjangan, b.kode_blok, m.nama_blok,
           b.volume_meranti_m3, b.volume_rc_m3, b.volume_ki_m3,
           b.harga_meranti_rp, b.harga_rc_rp, b.harga_ki_rp, b.keterangan
    FROM m_customer_perpanjangan_blok b LEFT JOIN m_blok_rkt m ON m.kode_blok = b.kode_blok
    WHERE {kondisi} ORDER BY b.id_perpanjangan, b.id"""


def _master_blok():
    return [r["kode_blok"] for r in query("SELECT kode_blok FROM m_blok_rkt") or []]


def _blok_perpanjangan(pp_ids):
    """{id_perpanjangan: [baris blok]} untuk banyak perpanjangan sekaligus (satu kueri)."""
    hasil = {i: [] for i in pp_ids}
    if pp_ids:
        for b in query(_SQL_BLOK_PP.format(kondisi="b.id_perpanjangan = ANY(%s)"), (list(pp_ids),)) or []:
            hasil.setdefault(b["id_perpanjangan"], []).append(b)
    return hasil


def _tulis_blok_pp(pp_id, bersih):
    """Simpan rincian blok perpanjangan yang sudah divalidasi: upsert, hapus yang hilang, satu transaksi.
    Baris yang nilainya tidak berubah tidak disentuh, jadi tidak tercatat di audit_log."""
    with transaction() as conn:
        cur = conn.cursor()
        for b in bersih:
            cur.execute("""
                INSERT INTO m_customer_perpanjangan_blok
                  (id_perpanjangan, kode_blok, volume_meranti_m3, volume_rc_m3, volume_ki_m3,
                   harga_meranti_rp, harga_rc_rp, harga_ki_rp, keterangan)
                VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s)
                ON CONFLICT (id_perpanjangan, kode_blok) DO UPDATE SET
                  volume_meranti_m3 = EXCLUDED.volume_meranti_m3, volume_rc_m3 = EXCLUDED.volume_rc_m3,
                  volume_ki_m3 = EXCLUDED.volume_ki_m3, harga_meranti_rp = EXCLUDED.harga_meranti_rp,
                  harga_rc_rp = EXCLUDED.harga_rc_rp, harga_ki_rp = EXCLUDED.harga_ki_rp,
                  keterangan = EXCLUDED.keterangan, updated_at = NOW()
                WHERE (m_customer_perpanjangan_blok.volume_meranti_m3, m_customer_perpanjangan_blok.volume_rc_m3,
                       m_customer_perpanjangan_blok.volume_ki_m3, m_customer_perpanjangan_blok.harga_meranti_rp,
                       m_customer_perpanjangan_blok.harga_rc_rp, m_customer_perpanjangan_blok.harga_ki_rp,
                       m_customer_perpanjangan_blok.keterangan)
                      IS DISTINCT FROM
                      (EXCLUDED.volume_meranti_m3, EXCLUDED.volume_rc_m3, EXCLUDED.volume_ki_m3,
                       EXCLUDED.harga_meranti_rp, EXCLUDED.harga_rc_rp, EXCLUDED.harga_ki_rp,
                       EXCLUDED.keterangan)""",
                (pp_id, b["kode_blok"], b["volume_meranti_m3"], b["volume_rc_m3"], b["volume_ki_m3"],
                 b["harga_meranti_rp"], b["harga_rc_rp"], b["harga_ki_rp"], b["keterangan"]))
        cur.execute("DELETE FROM m_customer_perpanjangan_blok WHERE id_perpanjangan=%s AND NOT (kode_blok = ANY(%s))",
                    (pp_id, [b["kode_blok"] for b in bersih]))


def _validasi_blok_pp(blok, volume_meranti, volume_rc):
    """Total volume blok sebuah perpanjangan tidak boleh melebihi tambahan volume perpanjangan itu sendiri."""
    return validasi_blok(blok, _master_blok(), {
        "meranti": _angka_blok(volume_meranti, "Tambahan Meranti") or None,
        "rc":      _angka_blok(volume_rc, "Tambahan RC") or None}, batas_nama="perpanjangan")


@bp_customer.route("/<int:id_cust>/po/<int:po_id>/perpanjangan", methods=["GET"])
@jwt_required()
def list_perpanjangan(id_cust, po_id):
    rows = query("""SELECT * FROM m_customer_perpanjangan
                    WHERE id_po=%s
                    ORDER BY tgl_berakhir DESC NULLS LAST, id DESC""", (po_id,)) or []
    peta = _blok_perpanjangan([r["id"] for r in rows])
    for r in rows:
        r["blok"] = peta.get(r["id"], [])
    return jsonify(rows)


@bp_customer.route("/<int:id_cust>/po/<int:po_id>/perpanjangan", methods=["POST"])
@jwt_required()
@permission_required("master_customer")
def tambah_perpanjangan(id_cust, po_id):
    po = query("SELECT id FROM m_customer_po WHERE id=%s AND id_customer=%s",
               (po_id, id_cust), one=True)
    if not po:
        return jsonify({"error":"PO/Kontrak tidak ditemukan"}), 404
    d = request.get_json() or {}
    if not (d.get("judul") or "").strip():
        return jsonify({"error":"Judul wajib diisi"}), 400
    # blok divalidasi SEBELUM perpanjangan dibuat: tak ada perpanjangan setengah jadi
    bersih = None
    if d.get("blok"):
        try:
            bersih = _validasi_blok_pp(d["blok"], d.get("volume_meranti_m3"), d.get("volume_rc_m3"))
        except ValueError as e:
            return jsonify({"error": str(e)}), 400
    tgl_berakhir = d.get("tgl_berakhir") or None
    r = execute_returning("""
        INSERT INTO m_customer_perpanjangan
          (id_customer, id_po, judul, tgl_mulai, tgl_berakhir, keterangan,
           volume_meranti_m3, volume_rc_m3)
        VALUES (%s,%s,%s,%s,%s,%s,%s,%s) RETURNING *
    """, (id_cust, po_id, d["judul"].strip(),
          d.get("tgl_mulai") or None, tgl_berakhir, d.get("keterangan"),
          d.get("volume_meranti_m3") or None, d.get("volume_rc_m3") or None))
    if bersih:
        _tulis_blok_pp(r["id"], bersih)
    # Perpanjangan = memperpanjang masa berlaku PO → update tgl_berakhir PO.
    if tgl_berakhir:
        execute("UPDATE m_customer_po SET tgl_berakhir=%s, updated_at=NOW() WHERE id=%s",
                (tgl_berakhir, po_id))
    return jsonify({"ok":True,"data":r}), 201


@bp_customer.route("/<int:id_cust>/perpanjangan/<int:pp_id>", methods=["PUT"])
@jwt_required()
@permission_required("master_customer")
def edit_perpanjangan(id_cust, pp_id):
    saat_ini = query("SELECT volume_meranti_m3, volume_rc_m3 FROM m_customer_perpanjangan "
                     "WHERE id=%s AND id_customer=%s", (pp_id, id_cust), one=True)
    if not saat_ini:
        return jsonify({"error":"Tidak ditemukan"}), 404
    d = request.get_json() or {}
    sets, vals = [], []
    for f in ["judul","tgl_mulai","tgl_berakhir","keterangan",
              "volume_meranti_m3","volume_rc_m3"]:
        if f in d:
            sets.append(f"{f}=%s"); vals.append(d[f] if d[f] != "" else None)

    # Rincian blok: dikirim = diganti seluruhnya; tidak dikirim tetapi volume berubah = periksa blok yang
    # tersimpan terhadap volume baru (tambahan tidak boleh lebih kecil dari yang sudah dialokasikan).
    bersih = None
    if "blok" in d or "volume_meranti_m3" in d or "volume_rc_m3" in d:
        blok_masuk = d["blok"] if "blok" in d else _blok_perpanjangan([pp_id]).get(pp_id, [])
        if blok_masuk:
            try:
                bersih = _validasi_blok_pp(
                    blok_masuk,
                    d["volume_meranti_m3"] if "volume_meranti_m3" in d else saat_ini.get("volume_meranti_m3"),
                    d["volume_rc_m3"] if "volume_rc_m3" in d else saat_ini.get("volume_rc_m3"))
            except ValueError as e:
                return jsonify({"error": str(e)}), 400
        elif "blok" in d:
            bersih = []
    if not sets and "blok" not in d:
        return jsonify({"error":"Tidak ada perubahan"}), 400
    if sets:
        vals.append(pp_id)
        execute(f"UPDATE m_customer_perpanjangan SET {','.join(sets)} WHERE id=%s", vals)
    if "blok" in d:
        _tulis_blok_pp(pp_id, bersih or [])
    return jsonify({"ok":True,"data":query(
        "SELECT * FROM m_customer_perpanjangan WHERE id=%s",(pp_id,),one=True)})


@bp_customer.route("/<int:id_cust>/perpanjangan/<int:pp_id>", methods=["DELETE"])
@jwt_required()
@permission_required("master_customer")
def delete_perpanjangan(id_cust, pp_id):
    if not query("SELECT 1 FROM m_customer_perpanjangan WHERE id=%s AND id_customer=%s",
                 (pp_id, id_cust), one=True):
        return jsonify({"error":"Tidak ditemukan"}), 404
    execute("DELETE FROM m_customer_perpanjangan WHERE id=%s", (pp_id,))
    return jsonify({"ok":True})


# ── CRUD CUSTOMER ─────────────────────────────────────────

@bp_customer.route("", methods=["POST"])
@jwt_required()
@permission_required("master_customer")
def tambah_customer():
    d = request.get_json() or {}
    for f,l in [("kode_customer","Kode Customer"),("nama_customer","Nama Customer")]:
        if not d.get(f): return jsonify({"error":f"{l} wajib diisi"}), 400
    if query("SELECT 1 FROM m_customer WHERE kode_customer=%s",(d["kode_customer"],),one=True):
        return jsonify({"error":"Kode customer sudah ada"}), 409
    r = execute_returning("""
        INSERT INTO m_customer
          (kode_customer, nama_customer, no_iui, no_siup, no_npwp,
           no_kontrak, tgl_kontrak, tgl_kontrak_berakhir, nilai_kontrak,
           no_po, tgl_po, alamat, kota, provinsi,
           no_hp, no_fax, email, nama_pic, jabatan_pic, hp_pic,
           status, keterangan)
        VALUES(%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
        RETURNING *
    """, (
        d["kode_customer"], d["nama_customer"],
        d.get("no_iui"), d.get("no_siup"), d.get("no_npwp"),
        d.get("no_kontrak"), d.get("tgl_kontrak") or None,
        d.get("tgl_kontrak_berakhir") or None, d.get("nilai_kontrak") or None,
        d.get("no_po"), d.get("tgl_po") or None,
        d.get("alamat"), d.get("kota"), d.get("provinsi"),
        d.get("no_hp"), d.get("no_fax"), d.get("email"),
        d.get("nama_pic"), d.get("jabatan_pic"), d.get("hp_pic"),
        d.get("status","Aktif"), d.get("keterangan"),
    ))
    return jsonify({"ok":True,"data":r}), 201


@bp_customer.route("/<int:id_cust>", methods=["PUT"])
@jwt_required()
@role_required("superadmin")
def edit_customer(id_cust):
    d = request.get_json() or {}
    if not query("SELECT 1 FROM m_customer WHERE id=%s",(id_cust,),one=True):
        return jsonify({"error":"Tidak ditemukan"}), 404
    sets, vals = [], []
    for f in _EDITABLE:
        if f in d:
            sets.append(f"{f}=%s")
            vals.append(d[f] if d[f] != "" else None)
    if not sets: return jsonify({"error":"Tidak ada perubahan"}), 400
    sets.append("updated_at=NOW()")
    vals.append(id_cust)
    execute(f"UPDATE m_customer SET {','.join(sets)} WHERE id=%s", vals)
    return jsonify({"ok":True,"data":query("SELECT * FROM m_customer WHERE id=%s",(id_cust,),one=True)})


@bp_customer.route("/<int:id_cust>", methods=["DELETE"])
@jwt_required()
@role_required("superadmin")
def delete_customer(id_cust):
    c = query("SELECT nama_customer FROM m_customer WHERE id=%s",(id_cust,),one=True)
    if not c: return jsonify({"error":"Tidak ditemukan"}), 404
    # Pakai tautan id_customer/kode, bukan hanya nama: penjualan, penjualan olahan, dan stapel
    # yang menunjuk customer ini harus mencegah penghapusan (FK akan memutus tautannya diam-diam).
    has_tx = query("""SELECT 1 FROM t_penjualan
                       WHERE id_customer=%s OR LOWER(TRIM(pembeli))=LOWER(TRIM(%s))
                      UNION ALL SELECT 1 FROM t_penjualan_olahan
                       WHERE kode_pembeli=(SELECT kode_customer FROM m_customer WHERE id=%s)
                      UNION ALL SELECT 1 FROM t_penjualan_stapel WHERE id_customer=%s
                      LIMIT 1""", (id_cust, c["nama_customer"], id_cust, id_cust), one=True)
    if has_tx:
        execute("UPDATE m_customer SET status='Nonaktif',updated_at=NOW() WHERE id=%s",(id_cust,))
        return jsonify({"ok":True,"pesan":"Dinonaktifkan (ada transaksi penjualan)"})
    execute("DELETE FROM m_customer WHERE id=%s",(id_cust,))
    return jsonify({"ok":True})


@bp_customer.route("/dropdown", methods=["GET"])
@jwt_required()
def dropdown():
    rows = query("""
        SELECT
            c.id AS value,
            c.nama_customer AS label,
            c.kode_customer,
            c.no_iui,
            c.no_kontrak,
            c.no_po,
            c.alamat,
            COALESCE(
                json_agg(
                    json_build_object('id', p.id, 'no', p.no_po_kontrak,
                                      'tgl_mulai', p.tgl_mulai, 'tgl_berakhir', p.tgl_berakhir,
                                      'status', p.status)
                    ORDER BY p.created_at
                ) FILTER (WHERE p.id IS NOT NULL),
                '[]'::json
            ) AS po_list,
            COALESCE(
                (SELECT json_agg(
                    json_build_object('id', l.id, 'jenis', l.jenis,
                                      'label', l.label, 'nilai', l.nilai,
                                      'urutan', l.urutan)
                    ORDER BY l.jenis, l.urutan, l.id
                ) FROM m_customer_lokasi l
                WHERE l.id_customer = c.id AND l.aktif = TRUE),
                '[]'::json
            ) AS lokasi_list
        FROM m_customer c
        LEFT JOIN m_customer_po p ON p.id_customer = c.id AND p.status = 'Aktif'
        WHERE c.status = 'Aktif'
        GROUP BY c.id
        ORDER BY c.nama_customer
    """)
    return jsonify(rows)


# ── CRUD LOKASI per CUSTOMER ──────────────────────────────

@bp_customer.route("/<int:id_cust>/lokasi", methods=["GET"])
@jwt_required()
def list_lokasi(id_cust):
    rows = query(
        "SELECT * FROM m_customer_lokasi WHERE id_customer=%s ORDER BY jenis, urutan, id",
        (id_cust,)
    )
    return jsonify(rows)


@bp_customer.route("/<int:id_cust>/lokasi", methods=["POST"])
@jwt_required()
@permission_required("master_customer")
def tambah_lokasi(id_cust):
    if not query("SELECT 1 FROM m_customer WHERE id=%s", (id_cust,), one=True):
        return jsonify({"error": "Customer tidak ditemukan"}), 404
    d = request.get_json() or {}
    if not d.get("jenis") or d["jenis"] not in ("alamat", "lokasi_bongkar", "tujuan"):
        return jsonify({"error": "Jenis harus: alamat / lokasi_bongkar / tujuan"}), 400
    if not d.get("label") or not d.get("nilai"):
        return jsonify({"error": "Label dan Nilai wajib diisi"}), 400
    r = execute_returning("""
        INSERT INTO m_customer_lokasi (id_customer, jenis, label, nilai, urutan, aktif)
        VALUES (%s,%s,%s,%s,%s,TRUE) RETURNING *
    """, (id_cust, d["jenis"], d["label"], d["nilai"], int(d.get("urutan") or 0)))
    return jsonify({"ok": True, "data": r}), 201


@bp_customer.route("/<int:id_cust>/lokasi/<int:lok_id>", methods=["PUT"])
@jwt_required()
@role_required("superadmin")
def edit_lokasi(id_cust, lok_id):
    if not query("SELECT 1 FROM m_customer_lokasi WHERE id=%s AND id_customer=%s",
                 (lok_id, id_cust), one=True):
        return jsonify({"error": "Tidak ditemukan"}), 404
    d = request.get_json() or {}
    fields = ["jenis", "label", "nilai", "urutan", "aktif"]
    sets, vals = [], []
    for f in fields:
        if f in d:
            sets.append(f"{f}=%s")
            vals.append(d[f] if d[f] != "" else None)
    if not sets:
        return jsonify({"error": "Tidak ada perubahan"}), 400
    vals.append(lok_id)
    execute(f"UPDATE m_customer_lokasi SET {','.join(sets)} WHERE id=%s", vals)
    return jsonify({"ok": True, "data": query(
        "SELECT * FROM m_customer_lokasi WHERE id=%s", (lok_id,), one=True)})


@bp_customer.route("/<int:id_cust>/lokasi/<int:lok_id>", methods=["DELETE"])
@jwt_required()
@role_required("superadmin")
def delete_lokasi(id_cust, lok_id):
    if not query("SELECT 1 FROM m_customer_lokasi WHERE id=%s AND id_customer=%s",
                 (lok_id, id_cust), one=True):
        return jsonify({"error": "Tidak ditemukan"}), 404
    execute("DELETE FROM m_customer_lokasi WHERE id=%s", (lok_id,))
    return jsonify({"ok": True})


# ── PO ALERTS: deadline dekat atau volume hampir habis ────
@bp_customer.route("/po-alerts", methods=["GET"])
@jwt_required()
def po_alerts():
    days = int(request.args.get("days", 14))
    pct_threshold = float(request.args.get("pct", 85))

    pos = query("""
        SELECT po.id, po.id_customer, po.no_po_kontrak,
               -- volume kontrak efektif = volume awal + seluruh perpanjangan
               COALESCE(po.volume_meranti_m3,0) + COALESCE((SELECT SUM(pp.volume_meranti_m3)
                   FROM m_customer_perpanjangan pp WHERE pp.id_po = po.id),0) AS volume_meranti_m3,
               COALESCE(po.volume_rc_m3,0) + COALESCE((SELECT SUM(pp.volume_rc_m3)
                   FROM m_customer_perpanjangan pp WHERE pp.id_po = po.id),0) AS volume_rc_m3,
               po.tgl_mulai, po.status, c.nama_customer,
               -- Tanggal berakhir efektif = mengikuti perpanjangan kontrak terjauh.
               COALESCE(GREATEST(po.tgl_berakhir,
                        (SELECT MAX(pp.tgl_berakhir) FROM m_customer_perpanjangan pp
                         WHERE pp.id_po = po.id)),
                        po.tgl_berakhir) AS tgl_berakhir
        FROM m_customer_po po
        JOIN m_customer c ON c.id = po.id_customer
        WHERE po.status = 'Aktif'
    """)
    for po in pos:
        po["hari_tersisa"] = (po["tgl_berakhir"] - datetime.date.today()).days \
            if po["tgl_berakhir"] else None

    def _vol_fully_used(po, vm, vr):
        km = float(po["volume_meranti_m3"] or 0)
        kr = float(po["volume_rc_m3"] or 0)
        if km == 0 and kr == 0: return False
        ok_m = (km == 0) or (vm >= km)
        ok_r = (kr == 0) or (vr >= kr)
        return ok_m and ok_r

    alerts = []
    for po in pos:
        sold = query("""
            SELECT
              ROUND(COALESCE(SUM(p.volume_jual) FILTER(
                WHERE COALESCE(lb.kelompok_jenis,l.kelompok_jenis)='Meranti'),0)::numeric, 2) AS v_meranti,
              ROUND(COALESCE(SUM(p.volume_jual) FILTER(
                WHERE COALESCE(lb.kelompok_jenis,l.kelompok_jenis)='RC'),0)::numeric, 2)      AS v_rc
            FROM t_penjualan p
            LEFT JOIN t_lhp_batang l ON l.id_kayu=p.id_kayu AND p.is_bucking=FALSE
            LEFT JOIN t_bucking bk   ON bk.id_potongan=p.id_kayu AND p.is_bucking=TRUE
            LEFT JOIN t_lhp_batang lb ON lb.id_kayu=bk.id_batang_induk
            WHERE p.po_perjanjian = %s
        """, (po["no_po_kontrak"],), one=True)

        vm = float(sold["v_meranti"] or 0)
        vr = float(sold["v_rc"] or 0)
        if _vol_fully_used(po, vm, vr):
            continue
        km = float(po["volume_meranti_m3"] or 0)
        kr = float(po["volume_rc_m3"] or 0)
        pm = (vm/km*100) if km else 0
        pr = (vr/kr*100) if kr else 0
        sisa = po["hari_tersisa"]

        akhir = po["tgl_berakhir"].strftime("%d/%m/%Y") if po["tgl_berakhir"] else None
        sd = f" (s/d {akhir})" if akhir else ""
        reasons = []
        level = None
        if sisa is not None:
            if sisa < 0:
                reasons.append(f"Kontrak/PO sudah lewat {abs(sisa)} hari{sd}")
                level = "danger"
            elif sisa <= 3:
                reasons.append(f"Kontrak/PO berakhir {sisa} hari lagi{sd}")
                level = "danger"
            elif sisa <= days:
                reasons.append(f"Kontrak/PO berakhir {sisa} hari lagi{sd}")
                level = level or "warning"
        if pm >= pct_threshold:
            reasons.append(f"Meranti {pm:.1f}% terpakai")
            level = "danger" if pm >= 95 else (level or "warning")
        if pr >= pct_threshold:
            reasons.append(f"RC {pr:.1f}% terpakai")
            level = "danger" if pr >= 95 else (level or "warning")

        if reasons:
            alerts.append({
                "id": po["id"],
                "id_customer": po["id_customer"],
                "nama_customer": po["nama_customer"],
                "no_po_kontrak": po["no_po_kontrak"],
                "tgl_berakhir": po["tgl_berakhir"].isoformat() if po["tgl_berakhir"] else None,
                "hari_tersisa": sisa,
                "pct_meranti": round(pm, 1),
                "pct_rc": round(pr, 1),
                "volume_kontrak_meranti": km or None,
                "volume_kontrak_rc": kr or None,
                "volume_terjual_meranti": vm,
                "volume_terjual_rc": vr,
                "level": level,
                "reasons": reasons,
            })

    alerts.sort(key=lambda a: (0 if a["level"]=="danger" else 1,
                               a["hari_tersisa"] if a["hari_tersisa"] is not None else 9999))
    return jsonify({"alerts": alerts, "total": len(alerts)})
