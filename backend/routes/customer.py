"""
routes/customer.py - Master Customer + PO/Kontrak per customer
"""
import datetime
from flask import Blueprint, jsonify, request
from flask_jwt_extended import jwt_required
from database import query, execute, execute_returning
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

@bp_customer.route("/<int:id_cust>/po/<int:po_id>/perpanjangan", methods=["GET"])
@jwt_required()
def list_perpanjangan(id_cust, po_id):
    rows = query("""SELECT * FROM m_customer_perpanjangan
                    WHERE id_po=%s
                    ORDER BY tgl_berakhir DESC NULLS LAST, id DESC""", (po_id,))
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
    tgl_berakhir = d.get("tgl_berakhir") or None
    r = execute_returning("""
        INSERT INTO m_customer_perpanjangan
          (id_customer, id_po, judul, tgl_mulai, tgl_berakhir, keterangan,
           volume_meranti_m3, volume_rc_m3)
        VALUES (%s,%s,%s,%s,%s,%s,%s,%s) RETURNING *
    """, (id_cust, po_id, d["judul"].strip(),
          d.get("tgl_mulai") or None, tgl_berakhir, d.get("keterangan"),
          d.get("volume_meranti_m3") or None, d.get("volume_rc_m3") or None))
    # Perpanjangan = memperpanjang masa berlaku PO → update tgl_berakhir PO.
    if tgl_berakhir:
        execute("UPDATE m_customer_po SET tgl_berakhir=%s, updated_at=NOW() WHERE id=%s",
                (tgl_berakhir, po_id))
    return jsonify({"ok":True,"data":r}), 201


@bp_customer.route("/<int:id_cust>/perpanjangan/<int:pp_id>", methods=["PUT"])
@jwt_required()
@permission_required("master_customer")
def edit_perpanjangan(id_cust, pp_id):
    if not query("SELECT 1 FROM m_customer_perpanjangan WHERE id=%s AND id_customer=%s",
                 (pp_id, id_cust), one=True):
        return jsonify({"error":"Tidak ditemukan"}), 404
    d = request.get_json() or {}
    sets, vals = [], []
    for f in ["judul","tgl_mulai","tgl_berakhir","keterangan",
              "volume_meranti_m3","volume_rc_m3"]:
        if f in d:
            sets.append(f"{f}=%s"); vals.append(d[f] if d[f] != "" else None)
    if not sets: return jsonify({"error":"Tidak ada perubahan"}), 400
    vals.append(pp_id)
    execute(f"UPDATE m_customer_perpanjangan SET {','.join(sets)} WHERE id=%s", vals)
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
