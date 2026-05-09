"""
routes/master.py — Master Data
Pembeli, Blok RKT, Jenis Kayu, TPK, Kontraktor
+ endpoint untuk sync blok/jenis dari data pengukuran
"""
import logging
import datetime
from flask import Blueprint, jsonify, request
from flask_jwt_extended import jwt_required, get_jwt_identity
from database import query, execute, execute_returning
from utils.auth_helper import role_required

bp_master = Blueprint("master", __name__, url_prefix="/api/master")
logger = logging.getLogger(__name__)


# ─────────────────────────────────────────────────────
# PEMBELI
# ─────────────────────────────────────────────────────
@bp_master.route("/pembeli", methods=["GET"])
@jwt_required()
def list_pembeli():
    rows = query("SELECT * FROM m_pembeli ORDER BY nama_pembeli")
    return jsonify(rows)

@bp_master.route("/pembeli", methods=["POST"])
@jwt_required()
@role_required("admin")
def tambah_pembeli():
    d = request.get_json() or {}
    for f,l in [("kode_pembeli","Kode"),("nama_pembeli","Nama")]:
        if not d.get(f): return jsonify({"error":f"{l} wajib diisi"}), 400
    if query("SELECT 1 FROM m_pembeli WHERE kode_pembeli=%s",(d["kode_pembeli"],),one=True):
        return jsonify({"error":"Kode sudah digunakan"}), 409
    r = execute_returning("""
        INSERT INTO m_pembeli(kode_pembeli,nama_pembeli,alamat,no_iui,no_hp,email)
        VALUES(%s,%s,%s,%s,%s,%s) RETURNING *
    """, (d["kode_pembeli"],d["nama_pembeli"],d.get("alamat"),d.get("no_iui"),
          d.get("no_hp"),d.get("email")))
    return jsonify({"ok":True,"data":r}), 201

@bp_master.route("/pembeli/<kode>", methods=["PUT"])
@jwt_required()
@role_required("admin")
def edit_pembeli(kode):
    d = request.get_json() or {}
    if not query("SELECT 1 FROM m_pembeli WHERE kode_pembeli=%s",(kode,),one=True):
        return jsonify({"error":"Tidak ditemukan"}), 404
    sets,vals = [],[]
    for f in ["nama_pembeli","alamat","no_iui","no_hp","email","status"]:
        if f in d: sets.append(f"{f}=%s"); vals.append(d[f])
    if not sets: return jsonify({"error":"Tidak ada perubahan"}), 400
    vals.append(kode)
    execute(f"UPDATE m_pembeli SET {','.join(sets)} WHERE kode_pembeli=%s", vals)
    return jsonify({"ok":True,"data":query("SELECT * FROM m_pembeli WHERE kode_pembeli=%s",(kode,),one=True)})

@bp_master.route("/pembeli/<kode>", methods=["DELETE"])
@jwt_required()
@role_required("admin")
def delete_pembeli(kode):
    if query("SELECT 1 FROM t_penjualan WHERE kode_pembeli=%s LIMIT 1",(kode,),one=True):
        execute("UPDATE m_pembeli SET status='Nonaktif' WHERE kode_pembeli=%s",(kode,))
        return jsonify({"ok":True,"pesan":"Dinonaktifkan (ada data penjualan)"})
    execute("DELETE FROM m_pembeli WHERE kode_pembeli=%s",(kode,))
    return jsonify({"ok":True})


# ─────────────────────────────────────────────────────
# BLOK RKT
# ─────────────────────────────────────────────────────
@bp_master.route("/blok", methods=["GET"])
@jwt_required()
def list_blok():
    rows = query("SELECT * FROM m_blok_rkt ORDER BY tahun_rkt DESC, kode_blok")
    # Tambah info: ada berapa data LHC & LHP per blok
    for r in rows:
        stat = query("""
            SELECT
                COUNT(*) FILTER(WHERE status_lhp='BELUM_LHP') AS lhc_belum,
                COUNT(*) FILTER(WHERE status_lhp='SUDAH_LHP') AS lhc_sudah,
                COUNT(*)                                       AS lhc_total
            FROM t_lhc_pengukuran WHERE kode_blok=%s
        """, (r["kode_blok"],), one=True)
        lhp_stat = query("""
            SELECT COUNT(*) AS lhp_total,
                   COALESCE(SUM(volume_m3),0) AS lhp_volume
            FROM t_lhp_batang WHERE kode_blok=%s AND status_baris != 'VOID'
        """, (r["kode_blok"],), one=True)
        r["lhc_belum"]  = stat["lhc_belum"]
        r["lhc_sudah"]  = stat["lhc_sudah"]
        r["lhc_total"]  = stat["lhc_total"]
        r["lhp_total"]  = lhp_stat["lhp_total"]
        r["lhp_volume"] = lhp_stat["lhp_volume"]
    return jsonify(rows)

@bp_master.route("/blok", methods=["POST"])
@jwt_required()
@role_required("admin")
def tambah_blok():
    d = request.get_json() or {}
    for f,l in [("kode_blok","Kode Blok"),("nama_blok","Nama Blok")]:
        if not d.get(f): return jsonify({"error":f"{l} wajib diisi"}), 400
    if query("SELECT 1 FROM m_blok_rkt WHERE kode_blok=%s",(d["kode_blok"],),one=True):
        return jsonify({"error":"Kode blok sudah ada"}), 409
    r = execute_returning("""
        INSERT INTO m_blok_rkt(kode_blok,nama_blok,tahun_rkt,luas_ha,jenis_hutan)
        VALUES(%s,%s,%s,%s,%s) RETURNING *
    """, (d["kode_blok"],d["nama_blok"],d.get("tahun_rkt"),
          d.get("luas_ha"),d.get("jenis_hutan","THPB")))
    return jsonify({"ok":True,"data":r}), 201

@bp_master.route("/blok/<kode>", methods=["PUT"])
@jwt_required()
@role_required("admin")
def edit_blok(kode):
    d = request.get_json() or {}
    if not query("SELECT 1 FROM m_blok_rkt WHERE kode_blok=%s",(kode,),one=True):
        return jsonify({"error":"Tidak ditemukan"}), 404
    sets,vals = [],[]
    for f in ["nama_blok","tahun_rkt","luas_ha","jenis_hutan","status"]:
        if f in d: sets.append(f"{f}=%s"); vals.append(d[f])
    if not sets: return jsonify({"error":"Tidak ada perubahan"}), 400
    vals.append(kode)
    execute(f"UPDATE m_blok_rkt SET {','.join(sets)} WHERE kode_blok=%s", vals)
    return jsonify({"ok":True})

@bp_master.route("/blok/sync-dari-pengukuran", methods=["POST"])
@jwt_required()
@role_required("admin")
def sync_blok_dari_pengukuran():
    """Auto-tambah blok RKT yang ada di data pengukuran tapi belum di master"""
    blok_baru = query("""
        SELECT DISTINCT p.kode_blok
        FROM t_lhc_pengukuran p
        WHERE p.kode_blok IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM m_blok_rkt b WHERE b.kode_blok=p.kode_blok)
    """)
    added = []
    for b in blok_baru:
        kode = b["kode_blok"]
        # Deteksi tahun dari nama blok (contoh: THPB-KUKAR-RKT-2025)
        parts = kode.split("-")
        tahun = next((p for p in parts if p.isdigit() and len(p)==4), str(datetime.date.today().year))
        jenis = "THPB" if "THPB" in kode.upper() else ("TPTJ" if "TPTJ" in kode.upper() else "THPB")
        execute("""
            INSERT INTO m_blok_rkt(kode_blok, nama_blok, tahun_rkt, jenis_hutan)
            VALUES(%s,%s,%s,%s) ON CONFLICT DO NOTHING
        """, (kode, kode, tahun, jenis))
        added.append(kode)
    return jsonify({"ok":True,"ditambahkan":added,"jumlah":len(added)})


# ─────────────────────────────────────────────────────
# JENIS KAYU
# ─────────────────────────────────────────────────────
@bp_master.route("/jenis", methods=["GET"])
@jwt_required()
def list_jenis():
    rows = query("SELECT * FROM m_jenis_kayu ORDER BY kelompok, nama_jenis")
    return jsonify(rows)

@bp_master.route("/jenis", methods=["POST"])
@jwt_required()
@role_required("admin")
def tambah_jenis():
    d = request.get_json() or {}
    for f,l in [("kode_jenis","Kode"),("nama_jenis","Nama"),("kelompok","Kelompok")]:
        if not d.get(f): return jsonify({"error":f"{l} wajib diisi"}), 400
    if d["kelompok"] not in ("Meranti","RC"):
        return jsonify({"error":"Kelompok harus Meranti atau RC"}), 400
    if query("SELECT 1 FROM m_jenis_kayu WHERE kode_jenis=%s",(d["kode_jenis"],),one=True):
        return jsonify({"error":"Kode sudah ada"}), 409
    r = execute_returning("""
        INSERT INTO m_jenis_kayu(kode_jenis,nama_jenis,kelompok,tarif_psdh,tarif_dr)
        VALUES(%s,%s,%s,%s,%s) RETURNING *
    """, (d["kode_jenis"],d["nama_jenis"],d["kelompok"],
          d.get("tarif_psdh",0),d.get("tarif_dr",0)))
    return jsonify({"ok":True,"data":r}), 201

@bp_master.route("/jenis/<kode>", methods=["PUT"])
@jwt_required()
@role_required("admin")
def edit_jenis(kode):
    d = request.get_json() or {}
    if not query("SELECT 1 FROM m_jenis_kayu WHERE kode_jenis=%s",(kode,),one=True):
        return jsonify({"error":"Tidak ditemukan"}), 404
    sets,vals = [],[]
    for f in ["nama_jenis","kelompok","tarif_psdh","tarif_dr","status"]:
        if f in d: sets.append(f"{f}=%s"); vals.append(d[f])
    if not sets: return jsonify({"error":"Tidak ada perubahan"}), 400
    vals.append(kode)
    execute(f"UPDATE m_jenis_kayu SET {','.join(sets)} WHERE kode_jenis=%s", vals)
    return jsonify({"ok":True})

@bp_master.route("/jenis/sync-dari-pengukuran", methods=["POST"])
@jwt_required()
@role_required("admin")
def sync_jenis_dari_pengukuran():
    """Auto-tambah jenis kayu dari data pengukuran yang belum ada di master"""
    jenis_baru = query("""
        SELECT DISTINCT p.jenis, p.kelompok_jenis
        FROM t_lhc_pengukuran p
        WHERE p.jenis IS NOT NULL
          AND NOT EXISTS (
              SELECT 1 FROM m_jenis_kayu j
              WHERE LOWER(j.nama_jenis)=LOWER(p.jenis)
          )
    """)
    added = []
    for j in jenis_baru:
        nama = j["jenis"]
        kel  = j["kelompok_jenis"] or "RC"
        # Generate kode otomatis
        prefix = "MRT" if kel == "Meranti" else "RC"
        last = query(f"SELECT kode_jenis FROM m_jenis_kayu WHERE kode_jenis LIKE '{prefix}%%' ORDER BY kode_jenis DESC LIMIT 1", one=True)
        n = 1
        if last:
            try: n = int(last["kode_jenis"].replace(prefix+"-","")) + 1
            except Exception:
                logger.warning("Gagal parse suffix kode_jenis '%s', fallback n=1", last["kode_jenis"], exc_info=True)
        kode = f"{prefix}-{n:02d}"
        execute("""
            INSERT INTO m_jenis_kayu(kode_jenis,nama_jenis,kelompok)
            VALUES(%s,%s,%s) ON CONFLICT DO NOTHING
        """, (kode, nama, kel))
        added.append({"kode":kode,"nama":nama,"kelompok":kel})
    return jsonify({"ok":True,"ditambahkan":added,"jumlah":len(added)})


# ─────────────────────────────────────────────────────
# TPK
# ─────────────────────────────────────────────────────
@bp_master.route("/tpk", methods=["GET"])
@jwt_required()
def list_tpk():
    rows = query("SELECT * FROM m_tpk ORDER BY jenis_tpk, kode_tpk")
    return jsonify(rows)

@bp_master.route("/tpk", methods=["POST"])
@jwt_required()
@role_required("admin")
def tambah_tpk():
    d = request.get_json() or {}
    for f,l in [("kode_tpk","Kode TPK"),("nama_tpk","Nama TPK")]:
        if not d.get(f): return jsonify({"error":f"{l} wajib diisi"}), 400
    if query("SELECT 1 FROM m_tpk WHERE kode_tpk=%s",(d["kode_tpk"],),one=True):
        return jsonify({"error":"Kode TPK sudah ada"}), 409
    r = execute_returning("""
        INSERT INTO m_tpk(kode_tpk,nama_tpk,jenis_tpk,lokasi,kapasitas_m3,no_hp_petugas)
        VALUES(%s,%s,%s,%s,%s,%s) RETURNING *
    """, (d["kode_tpk"],d["nama_tpk"],d.get("jenis_tpk","Antara"),
          d.get("lokasi"),d.get("kapasitas_m3"),d.get("no_hp_petugas")))
    return jsonify({"ok":True,"data":r}), 201

@bp_master.route("/tpk/<kode>", methods=["PUT"])
@jwt_required()
@role_required("admin")
def edit_tpk(kode):
    d = request.get_json() or {}
    if not query("SELECT 1 FROM m_tpk WHERE kode_tpk=%s",(kode,),one=True):
        return jsonify({"error":"Tidak ditemukan"}), 404
    sets,vals = [],[]
    for f in ["nama_tpk","jenis_tpk","lokasi","kapasitas_m3","no_hp_petugas","status"]:
        if f in d: sets.append(f"{f}=%s"); vals.append(d[f])
    if not sets: return jsonify({"error":"Tidak ada perubahan"}), 400
    vals.append(kode)
    execute(f"UPDATE m_tpk SET {','.join(sets)} WHERE kode_tpk=%s", vals)
    return jsonify({"ok":True})


# ─────────────────────────────────────────────────────
# KONTRAKTOR
# ─────────────────────────────────────────────────────
@bp_master.route("/kontraktor", methods=["GET"])
@jwt_required()
def list_kontraktor():
    return jsonify(query("SELECT * FROM m_kontraktor ORDER BY nama_kontraktor"))

@bp_master.route("/kontraktor", methods=["POST"])
@jwt_required()
@role_required("admin")
def tambah_kontraktor():
    d = request.get_json() or {}
    for f,l in [("kode_kontraktor","Kode"),("nama_kontraktor","Nama")]:
        if not d.get(f): return jsonify({"error":f"{l} wajib diisi"}), 400
    if query("SELECT 1 FROM m_kontraktor WHERE kode_kontraktor=%s",(d["kode_kontraktor"],),one=True):
        return jsonify({"error":"Kode sudah ada"}), 409
    r = execute_returning("""
        INSERT INTO m_kontraktor(kode_kontraktor,nama_kontraktor,no_kontrak)
        VALUES(%s,%s,%s) RETURNING *
    """, (d["kode_kontraktor"],d["nama_kontraktor"],d.get("no_kontrak")))
    return jsonify({"ok":True,"data":r}), 201

@bp_master.route("/kontraktor/<kode>", methods=["PUT"])
@jwt_required()
@role_required("admin")
def edit_kontraktor(kode):
    d = request.get_json() or {}
    sets,vals = [],[]
    for f in ["nama_kontraktor","no_kontrak","status"]:
        if f in d: sets.append(f"{f}=%s"); vals.append(d[f])
    if not sets: return jsonify({"error":"Tidak ada perubahan"}), 400
    vals.append(kode)
    execute(f"UPDATE m_kontraktor SET {','.join(sets)} WHERE kode_kontraktor=%s", vals)
    return jsonify({"ok":True})


# ─────────────────────────────────────────────────────
# RINGKASAN SEMUA MASTER (untuk dropdown)
# ─────────────────────────────────────────────────────
@bp_master.route("/dropdown", methods=["GET"])
@jwt_required()
def dropdown_semua():
    return jsonify({
        "blok":       query("SELECT kode_blok AS value, nama_blok AS label FROM m_blok_rkt WHERE status='Aktif' ORDER BY tahun_rkt DESC, kode_blok"),
        "jenis":      query("SELECT kode_jenis AS value, nama_jenis AS label, kelompok FROM m_jenis_kayu WHERE status='Aktif' ORDER BY kelompok, nama_jenis"),
        "tpk":        query("SELECT kode_tpk AS value, nama_tpk AS label, jenis_tpk FROM m_tpk WHERE status='Aktif' ORDER BY jenis_tpk, kode_tpk"),
        "pembeli":    query("SELECT kode_pembeli AS value, nama_pembeli AS label FROM m_pembeli WHERE status='Aktif' ORDER BY nama_pembeli"),
        "kontraktor": query("SELECT kode_kontraktor AS value, nama_kontraktor AS label FROM m_kontraktor WHERE status='Aktif' ORDER BY nama_kontraktor"),
        "ganisph":    query("SELECT id AS value, nama AS label, no_reg FROM m_petugas WHERE jenis='ganisph' AND status='Aktif' ORDER BY nama"),
    })


# ─────────────────────────────────────────────────────
# PETUGAS (Pimpinan, GANISPH, Petugas)
# ─────────────────────────────────────────────────────
@bp_master.route("/petugas", methods=["GET"])
@jwt_required()
def list_petugas():
    jenis = request.args.get("jenis", "")
    if jenis:
        rows = query("SELECT * FROM m_petugas WHERE jenis=%s ORDER BY jenis, nama", (jenis,))
    else:
        rows = query("SELECT * FROM m_petugas ORDER BY jenis, nama")
    return jsonify(rows)

@bp_master.route("/petugas", methods=["POST"])
@jwt_required()
@role_required("admin")
def tambah_petugas():
    d = request.get_json() or {}
    for f, l in [("nama", "Nama"), ("jabatan", "Jabatan"), ("jenis", "Jenis")]:
        if not d.get(f):
            return jsonify({"error": f"{l} wajib diisi"}), 400
    if d["jenis"] not in ("pimpinan", "ganisph", "petugas"):
        return jsonify({"error": "Jenis harus: pimpinan / ganisph / petugas"}), 400
    r = execute_returning("""
        INSERT INTO m_petugas (nama, jabatan, jenis, no_reg, status)
        VALUES (%s, %s, %s, %s, 'Aktif') RETURNING *
    """, (d["nama"], d["jabatan"], d["jenis"], d.get("no_reg") or None))
    return jsonify({"ok": True, "data": r}), 201

@bp_master.route("/petugas/<int:pid>", methods=["PUT"])
@jwt_required()
@role_required("admin")
def edit_petugas(pid):
    d = request.get_json() or {}
    if not query("SELECT 1 FROM m_petugas WHERE id=%s", (pid,), one=True):
        return jsonify({"error": "Tidak ditemukan"}), 404
    sets, vals = [], []
    for f in ["nama", "jabatan", "jenis", "no_reg", "status"]:
        if f in d:
            sets.append(f"{f}=%s"); vals.append(d[f] or None if f == "no_reg" else d[f])
    if not sets:
        return jsonify({"error": "Tidak ada perubahan"}), 400
    vals.append(pid)
    execute(f"UPDATE m_petugas SET {','.join(sets)} WHERE id=%s", vals)
    return jsonify({"ok": True, "data": query("SELECT * FROM m_petugas WHERE id=%s", (pid,), one=True)})

@bp_master.route("/petugas/<int:pid>", methods=["DELETE"])
@jwt_required()
@role_required("admin")
def delete_petugas(pid):
    if not query("SELECT 1 FROM m_petugas WHERE id=%s", (pid,), one=True):
        return jsonify({"error": "Tidak ditemukan"}), 404
    execute("UPDATE m_petugas SET status='Nonaktif' WHERE id=%s", (pid,))
    return jsonify({"ok": True})
