"""
routes/master.py - Master Data
Pembeli, Blok RKT, Jenis Kayu, TPK, Kontraktor
+ endpoint untuk sync blok/jenis dari data pengukuran
"""
import logging
import math
import re
import datetime
from flask import Blueprint, jsonify, request
from utils.galat import ramah
from flask_jwt_extended import jwt_required, get_jwt_identity
from database import query, execute, execute_returning, transaction
from utils.auth_helper import role_required
from utils.permission import permission_required
from utils.urutan import sql_urut_blok, sql_urut_sortimen_lhp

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
@permission_required("master_data")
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
@permission_required("master_data")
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
@permission_required("master_data")
def delete_pembeli(kode):
    if query("SELECT 1 FROM t_penjualan WHERE kode_pembeli=%s LIMIT 1",(kode,),one=True):
        execute("UPDATE m_pembeli SET status='Nonaktif' WHERE kode_pembeli=%s",(kode,))
        return jsonify({"ok":True,"pesan":"Dinonaktifkan (ada data penjualan)"})
    execute("DELETE FROM m_pembeli WHERE kode_pembeli=%s",(kode,))
    return jsonify({"ok":True})


# ─────────────────────────────────────────────────────
# BLOK RKT
# ─────────────────────────────────────────────────────
JENIS_HUTAN_BLOK = ("THPB", "TPTJ", "HTI")


def _luas_blok(v):
    """Luas (Ha) opsional: kosong -> None, selain itu harus angka >= 0."""
    if v is None or (isinstance(v, str) and not v.strip()):
        return None
    try:
        n = float(str(v).strip().replace(",", "."))
    except (TypeError, ValueError):
        raise ValueError("Luas (Ha) harus berupa angka")
    if not math.isfinite(n) or n < 0:
        raise ValueError("Luas (Ha) harus angka positif")
    return n


@bp_master.route("/blok", methods=["GET"])
@jwt_required()
def list_blok():
    # Satu kueri agregat, bukan dua kueri per blok (tiap kueri ke Supabase ±0,5–2,5 dtk).
    rows = query(f"""
        SELECT b.*,
               COALESCE(l.lhc_total, 0)  AS lhc_total,
               COALESCE(l.lhc_belum, 0)  AS lhc_belum,
               COALESCE(l.lhc_sudah, 0)  AS lhc_sudah,
               COALESCE(h.lhp_total, 0)  AS lhp_total,
               COALESCE(h.lhp_volume, 0) AS lhp_volume
        FROM m_blok_rkt b
        LEFT JOIN (
            SELECT kode_blok,
                   COUNT(*)                                          AS lhc_total,
                   COUNT(*) FILTER (WHERE status_lhp='BELUM_LHP')    AS lhc_belum,
                   COUNT(*) FILTER (WHERE status_lhp='SUDAH_LHP')    AS lhc_sudah
            FROM t_lhc_pengukuran GROUP BY kode_blok
        ) l ON l.kode_blok = b.kode_blok
        LEFT JOIN (
            SELECT kode_blok,
                   COUNT(*)                   AS lhp_total,
                   COALESCE(SUM(volume_m3),0) AS lhp_volume
            FROM t_lhp_batang WHERE status_baris <> 'VOID' GROUP BY kode_blok
        ) h ON h.kode_blok = b.kode_blok
        ORDER BY {sql_urut_blok("b.kode_blok", "b.tahun_rkt")}
    """)
    return jsonify(rows)

@bp_master.route("/blok", methods=["POST"])
@jwt_required()
@permission_required("master_data")
def tambah_blok():
    d = request.get_json() or {}
    kode = (d.get("kode_blok") or "").strip()
    nama = (d.get("nama_blok") or "").strip()
    if not kode: return jsonify({"error":"Kode Blok wajib diisi"}), 400
    if not nama: return jsonify({"error":"Nama Blok wajib diisi"}), 400
    jenis = (d.get("jenis_hutan") or "THPB").strip() or "THPB"
    if jenis not in JENIS_HUTAN_BLOK:
        return jsonify({"error":f"Jenis hutan harus salah satu dari {', '.join(JENIS_HUTAN_BLOK)}"}), 400
    try:
        luas = _luas_blok(d.get("luas_ha"))
    except ValueError as e:
        return jsonify({"error": str(e)}), 400
    # Pembanding tak peka huruf: "thpb-x" dan "THPB-X" dianggap blok yang sama.
    if query("SELECT 1 FROM m_blok_rkt WHERE LOWER(kode_blok)=LOWER(%s)",(kode,),one=True):
        return jsonify({"error":"Kode blok sudah ada (huruf besar/kecil tidak dibedakan)"}), 409
    tahun = (d.get("tahun_rkt") or "").strip() or None
    r = execute_returning("""
        INSERT INTO m_blok_rkt(kode_blok,nama_blok,tahun_rkt,luas_ha,jenis_hutan)
        VALUES(%s,%s,%s,%s,%s) RETURNING *
    """, (kode, nama, tahun, luas, jenis))
    return jsonify({"ok":True,"data":r}), 201

@bp_master.route("/blok/<kode>", methods=["PUT"])
@jwt_required()
@permission_required("master_data")
def edit_blok(kode):
    d = request.get_json() or {}
    if not query("SELECT 1 FROM m_blok_rkt WHERE kode_blok=%s",(kode,),one=True):
        return jsonify({"error":"Blok tidak ditemukan"}), 404
    sets,vals = [],[]
    if "nama_blok" in d:
        nama = (d["nama_blok"] or "").strip()
        if not nama: return jsonify({"error":"Nama Blok wajib diisi"}), 400
        sets.append("nama_blok=%s"); vals.append(nama)
    if "tahun_rkt" in d:
        sets.append("tahun_rkt=%s"); vals.append((d["tahun_rkt"] or "").strip() or None)
    if "luas_ha" in d:
        try:
            luas = _luas_blok(d["luas_ha"])
        except ValueError as e:
            return jsonify({"error": str(e)}), 400
        sets.append("luas_ha=%s"); vals.append(luas)
    if "jenis_hutan" in d:
        jenis = (d["jenis_hutan"] or "").strip() or None
        if jenis and jenis not in JENIS_HUTAN_BLOK:
            return jsonify({"error":f"Jenis hutan harus salah satu dari {', '.join(JENIS_HUTAN_BLOK)}"}), 400
        sets.append("jenis_hutan=%s"); vals.append(jenis)
    if "status" in d:
        if d["status"] not in ("Aktif", "Nonaktif"):
            return jsonify({"error":"Status harus Aktif atau Nonaktif"}), 400
        sets.append("status=%s"); vals.append(d["status"])
    if not sets: return jsonify({"error":"Tidak ada perubahan"}), 400
    vals.append(kode)
    execute(f"UPDATE m_blok_rkt SET {','.join(sets)} WHERE kode_blok=%s", vals)
    return jsonify({"ok":True})

def _tahun_blok(kode):
    """Tahun RKT dari kode blok: 'THPB-KUKAR-RKT 2026' → 2026.
    Blok CO (carry over) dikerjakan tahun berikutnya: 'THPB-KUKAR-RKT-CO 2025' → 2026."""
    m = re.findall(r"(?<!\d)(\d{4})(?!\d)", kode)
    if not m:
        return str(datetime.date.today().year)
    tahun = int(m[-1])
    if re.search(r"(^|[-\s])CO([-\s]|$)", kode.upper()):
        tahun += 1
    return str(tahun)


def _jenis_blok(kode):
    k = kode.upper()
    return next((j for j in JENIS_HUTAN_BLOK if j in k), "THPB")


# Blok master harus mencakup semua blok yang dipakai data lapangan & rencana.
_SUMBER_BLOK = ("t_lhc", "t_lhc_pengukuran", "t_lhp_batang", "m_rencana_operasional")


@bp_master.route("/blok/sync", methods=["POST"])
@bp_master.route("/blok/sync-dari-pengukuran", methods=["POST"])
@jwt_required()
@permission_required("master_data")
def sync_blok():
    """Auto-tambah blok RKT yang ada di LHC/Pengukuran/LHP/Rencana Operasional tapi belum di master."""
    gabung = " UNION ".join(f"SELECT TRIM(kode_blok) AS kode_blok FROM {t}" for t in _SUMBER_BLOK)
    blok_baru = query(f"""
        SELECT DISTINCT s.kode_blok FROM ({gabung}) s
        WHERE COALESCE(s.kode_blok, '') <> ''
          AND NOT EXISTS (SELECT 1 FROM m_blok_rkt b WHERE LOWER(b.kode_blok)=LOWER(s.kode_blok))
        ORDER BY 1
    """)
    added = []
    for b in blok_baru:
        kode = b["kode_blok"]
        execute("""
            INSERT INTO m_blok_rkt(kode_blok, nama_blok, tahun_rkt, jenis_hutan)
            VALUES(%s,%s,%s,%s) ON CONFLICT DO NOTHING
        """, (kode, kode, _tahun_blok(kode), _jenis_blok(kode)))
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
@permission_required("master_data")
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

# Tabel transaksi yang menyimpan kelompok_jenis (denormalisasi) + kolom nama spesies.
# Saat kelompok sebuah jenis diubah → propagasi ke semua baris species yang sama.
_PROP_KELOMPOK = [
    ("t_lhc",            "jenis"),
    ("t_lhc_pengukuran", "jenis"),
    ("t_lhp_batang",     "jenis"),
    ("t_stapel_meter",   "jenis"),
    ("t_klaim_penarikan","jenis"),
    ("t_lapor_sipashut", "jenis"),
    ("t_produksi_bahan", "jenis"),
    ("t_produksi_hasil", "jenis_kayu"),
]

@bp_master.route("/jenis/<kode>", methods=["PUT"])
@jwt_required()
@permission_required("master_data")
def edit_jenis(kode):
    # Edit jenis kayu (termasuk ganti KODE & KELOMPOK) HANYA superadmin —
    # perubahan kelompok merambat ke seluruh data transaksi.
    from flask_jwt_extended import get_jwt
    if (get_jwt().get("role") or "") != "superadmin":
        return jsonify({"error": "Hanya superadmin yang boleh mengubah jenis kayu"}), 403

    d = request.get_json() or {}
    old = query("SELECT kode_jenis,nama_jenis,kelompok FROM m_jenis_kayu WHERE kode_jenis=%s",
                (kode,), one=True)
    if not old:
        return jsonify({"error":"Tidak ditemukan"}), 404

    new_kode = (str(d.get("kode_jenis", old["kode_jenis"])) or "").strip() or old["kode_jenis"]
    new_kel  = d.get("kelompok", old["kelompok"])
    old_nama = old["nama_jenis"]

    # Cek bentrok kode baru
    if new_kode != old["kode_jenis"] and query(
            "SELECT 1 FROM m_jenis_kayu WHERE kode_jenis=%s",(new_kode,),one=True):
        return jsonify({"error": f"Kode '{new_kode}' sudah dipakai jenis lain"}), 409

    sets, vals = [], []
    for f in ["nama_jenis","kelompok","tarif_psdh","tarif_dr","status"]:
        if f in d: sets.append(f"{f}=%s"); vals.append(d[f])

    propagated = {}
    with transaction() as conn:
        cur = conn.cursor()
        # Ganti KODE (PK): pindahkan FK tarif dulu, lalu update kolom kode.
        if new_kode != old["kode_jenis"]:
            cur.execute("UPDATE m_tarif_psdh_dr SET kode_jenis=%s WHERE kode_jenis=%s",
                        [new_kode, old["kode_jenis"]])
            sets.append("kode_jenis=%s"); vals.append(new_kode)
        if sets:
            cur.execute(f"UPDATE m_jenis_kayu SET {','.join(sets)} WHERE kode_jenis=%s",
                        vals + [old["kode_jenis"]])
        # Propagasi KELOMPOK ke transaksi (match by nama spesies lama).
        # SELALU jalan (bukan hanya saat berubah) supaya baris lama yg stale
        # ikut diselaraskan ke kelompok master.
        if new_kel:
            for tbl, col in _PROP_KELOMPOK:
                cur.execute(
                    f"UPDATE {tbl} SET kelompok_jenis=%s "
                    f"WHERE lower({col})=lower(%s) AND kelompok_jenis IS DISTINCT FROM %s",
                    [new_kel, old_nama, new_kel])
                if cur.rowcount:
                    propagated[tbl] = cur.rowcount

    total = sum(propagated.values())
    return jsonify({"ok": True, "kode_jenis": new_kode,
                    "propagated": propagated, "propagated_total": total})


@bp_master.route("/jenis/sync-kelompok", methods=["POST"])
@jwt_required()
@permission_required("master_data")
def sync_kelompok_ke_data():
    """Selaraskan kelompok_jenis SEMUA baris transaksi ke kelompok master
    (per nama spesies). Perbaiki data lama yang stale (mis. Pulai=RC → Meranti).
    HANYA superadmin."""
    from flask_jwt_extended import get_jwt
    if (get_jwt().get("role") or "") != "superadmin":
        return jsonify({"error": "Hanya superadmin yang boleh menyinkron kelompok"}), 403

    jenis = query("SELECT nama_jenis, kelompok FROM m_jenis_kayu WHERE nama_jenis IS NOT NULL")
    total = 0
    per_tabel = {}
    with transaction() as conn:
        cur = conn.cursor()
        for j in jenis:
            nama = j["nama_jenis"]; kel = j["kelompok"]
            if not nama or not kel:
                continue
            for tbl, col in _PROP_KELOMPOK:
                cur.execute(
                    f"UPDATE {tbl} SET kelompok_jenis=%s "
                    f"WHERE lower({col})=lower(%s) AND kelompok_jenis IS DISTINCT FROM %s",
                    [kel, nama, kel])
                if cur.rowcount:
                    per_tabel[tbl] = per_tabel.get(tbl, 0) + cur.rowcount
                    total += cur.rowcount
    return jsonify({"ok": True, "total": total, "per_tabel": per_tabel})

@bp_master.route("/jenis/sync-dari-pengukuran", methods=["POST"])
@jwt_required()
@permission_required("master_data")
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
# TARIF PSDH/DR (per jenis × sortimen × tahun)
# ─────────────────────────────────────────────────────
_SORTIMEN_OK = ("KB", "KBS", "KBK")   # KB = KBB (Kayu Bulat Besar)

@bp_master.route("/tarif-psdh", methods=["GET"])
@jwt_required()
def list_tarif_psdh():
    tahun = request.args.get("tahun", "")
    where, params = ["1=1"], []
    if tahun:
        where.append("t.tahun_berlaku=%s"); params.append(int(tahun))
    rows = query(f"""
        SELECT t.id, t.kode_jenis, j.nama_jenis, j.kelompok,
               t.sortimen, t.tahun_berlaku,
               t.psdh_rp::float AS psdh_rp, t.dr_nilai::float AS dr_nilai,
               t.dr_mata_uang, t.kurs_usd::float AS kurs_usd, t.keterangan, t.updated_at
        FROM m_tarif_psdh_dr t
        JOIN m_jenis_kayu j ON j.kode_jenis=t.kode_jenis
        WHERE {' AND '.join(where)}
        ORDER BY j.kelompok, j.nama_jenis, t.tahun_berlaku DESC,
                 CASE t.sortimen WHEN 'KB' THEN 1 WHEN 'KBS' THEN 2 ELSE 3 END
    """, params)
    return jsonify(rows)

@bp_master.route("/tarif-psdh", methods=["POST"])
@jwt_required()
@permission_required("master_data")
def upsert_tarif_psdh():
    """Upsert per (kode_jenis, sortimen, tahun_berlaku) - simpan atau update."""
    d = request.get_json() or {}
    kode = (d.get("kode_jenis") or "").strip()
    sortimen = (d.get("sortimen") or "").strip().upper()
    if not kode:
        return jsonify({"error":"Jenis wajib dipilih"}), 400
    if sortimen not in _SORTIMEN_OK:
        return jsonify({"error":"Sortimen harus KB/KBS/KBK"}), 400
    try:
        tahun = int(d.get("tahun_berlaku"))
    except (TypeError, ValueError):
        return jsonify({"error":"Tahun berlaku wajib angka"}), 400
    if not query("SELECT 1 FROM m_jenis_kayu WHERE kode_jenis=%s",(kode,),one=True):
        return jsonify({"error":"Jenis tidak ditemukan"}), 400
    mata = (d.get("dr_mata_uang") or "IDR").strip().upper()
    if mata not in ("IDR","USD"): mata = "IDR"

    def _num(k, default=None):
        v = d.get(k)
        if v in (None, ""): return default
        try: return float(v)
        except (TypeError, ValueError): return default

    r = execute_returning("""
        INSERT INTO m_tarif_psdh_dr
            (kode_jenis, sortimen, tahun_berlaku, psdh_rp, dr_nilai,
             dr_mata_uang, kurs_usd, keterangan, updated_at)
        VALUES (%s,%s,%s,%s,%s,%s,%s,%s,NOW())
        ON CONFLICT (kode_jenis, sortimen, tahun_berlaku) DO UPDATE SET
            psdh_rp=EXCLUDED.psdh_rp, dr_nilai=EXCLUDED.dr_nilai,
            dr_mata_uang=EXCLUDED.dr_mata_uang, kurs_usd=EXCLUDED.kurs_usd,
            keterangan=EXCLUDED.keterangan, updated_at=NOW()
        RETURNING id
    """, (kode, sortimen, tahun, _num("psdh_rp",0), _num("dr_nilai",0),
          mata, _num("kurs_usd"), (d.get("keterangan") or "").strip() or None))
    return jsonify({"ok":True,"id":r["id"]}), 201

@bp_master.route("/tarif-psdh/<int:tid>", methods=["DELETE"])
@jwt_required()
@permission_required("master_data")
def delete_tarif_psdh(tid):
    n = execute("DELETE FROM m_tarif_psdh_dr WHERE id=%s", (tid,))
    if not n:
        return jsonify({"error":"Tidak ditemukan"}), 404
    return jsonify({"ok":True})


# ─────────────────────────────────────────────────────
# LUAS PETAK (rencana) - master; realisasi & rekap di routes/laporan.py
# ─────────────────────────────────────────────────────
@bp_master.route("/luas-petak", methods=["GET"])
@jwt_required()
def list_luas_petak():
    rows = query("""SELECT id, kode_blok, petak, luas_rencana_ha::float AS luas_rencana_ha,
                           keterangan, updated_at
                    FROM m_luas_petak ORDER BY kode_blok, petak""")
    return jsonify(rows)

@bp_master.route("/luas-petak", methods=["POST"])
@jwt_required()
@permission_required("master_data")
def upsert_luas_petak():
    """Set/ubah luas rencana sebuah petak (upsert per kode_blok+petak)."""
    d = request.get_json() or {}
    blok  = (d.get("kode_blok") or "").strip()
    petak = (d.get("petak") or "").strip()
    if not blok or not petak:
        return jsonify({"error":"Blok & petak wajib diisi"}), 400
    try:
        luas = float(d.get("luas_rencana_ha") or 0)
    except (TypeError, ValueError):
        return jsonify({"error":"Luas rencana harus angka"}), 400
    r = execute_returning("""
        INSERT INTO m_luas_petak (kode_blok, petak, luas_rencana_ha, keterangan, updated_at)
        VALUES (%s,%s,%s,%s,NOW())
        ON CONFLICT (kode_blok, petak) DO UPDATE SET
            luas_rencana_ha=EXCLUDED.luas_rencana_ha,
            keterangan=EXCLUDED.keterangan, updated_at=NOW()
        RETURNING id
    """, (blok, petak, luas, (d.get("keterangan") or "").strip() or None))
    return jsonify({"ok":True, "id": r["id"]}), 201

@bp_master.route("/luas-petak/<int:mid>", methods=["DELETE"])
@jwt_required()
@permission_required("master_data")
def delete_luas_petak(mid):
    n = execute("DELETE FROM m_luas_petak WHERE id=%s", (mid,))
    if not n:
        return jsonify({"error":"Tidak ditemukan"}), 404
    return jsonify({"ok":True})


@bp_master.route("/tarif-psdh/template", methods=["GET"])
@jwt_required()
def template_tarif_psdh():
    """Template Excel input tarif - prefill semua jenis aktif × 3 sortimen, tarif kosong."""
    import io
    from flask import send_file
    from openpyxl import Workbook
    from openpyxl.styles import Font, PatternFill, Alignment, Border, Side
    from openpyxl.worksheet.datavalidation import DataValidation

    tahun = request.args.get("tahun") or datetime.date.today().year
    jenis = query("SELECT kode_jenis,nama_jenis,kelompok FROM m_jenis_kayu "
                  "WHERE status='Aktif' ORDER BY kelompok,nama_jenis")

    NAVY = "1E3A5F"
    thin = Side(style="thin", color="C0C0C0")
    bd   = Border(left=thin, right=thin, top=thin, bottom=thin)
    wb = Workbook(); ws = wb.active; ws.title = "Tarif PSDH DR"

    ws["A1"] = "TEMPLATE TARIF PSDH / DR - per Jenis × Sortimen × Tahun"
    ws["A1"].font = Font(bold=True, size=12, color=NAVY, name="DIN Light")
    ws["A2"] = ("Isi kolom PSDH (Rp/m³) dan DR Nilai. DR Mata Uang: IDR (2025+) atau USD (data lama, isi Kurs). "
                "Baris dengan PSDH & DR kosong dilewati saat upload. Jangan ubah kolom Kode Jenis & Sortimen.")
    ws["A2"].font = Font(size=9, italic=True, color="666666", name="DIN Light")

    headers = ["Kode Jenis","Nama Jenis","Kelompok","Sortimen","Tahun Berlaku",
               "PSDH (Rp/m3)","DR Nilai","DR Mata Uang","Kurs USD","Keterangan"]
    HR = 4
    for ci, h in enumerate(headers, 1):
        c = ws.cell(row=HR, column=ci, value=h)
        c.font = Font(bold=True, color="FFFFFF", size=10, name="DIN Light")
        c.fill = PatternFill("solid", fgColor=NAVY)
        c.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
        c.border = bd

    rn = HR
    for j in jenis:
        for s in _SORTIMEN_OK:
            rn += 1
            vals = [j["kode_jenis"], j["nama_jenis"], j["kelompok"], s, int(tahun),
                    None, None, "IDR", None, None]
            for ci, v in enumerate(vals, 1):
                c = ws.cell(row=rn, column=ci, value=v)
                c.font = Font(size=9, name="DIN Light"); c.border = bd

    if rn > HR:
        dv_s = DataValidation(type="list", formula1='"KB,KBS,KBK"', allow_blank=False)
        dv_m = DataValidation(type="list", formula1='"IDR,USD"', allow_blank=True)
        ws.add_data_validation(dv_s); ws.add_data_validation(dv_m)
        dv_s.add(f"D{HR+1}:D{rn}"); dv_m.add(f"H{HR+1}:H{rn}")

    for col, w in zip("ABCDEFGHIJ", [11,22,10,10,12,14,12,13,10,24]):
        ws.column_dimensions[col].width = w
    ws.freeze_panes = f"A{HR+1}"

    buf = io.BytesIO(); wb.save(buf); buf.seek(0)
    return send_file(buf, as_attachment=True,
                     download_name=f"PUHH_Template_Tarif_PSDH_DR_{tahun}.xlsx",
                     mimetype="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")

@bp_master.route("/tarif-psdh/upload", methods=["POST"])
@jwt_required()
@permission_required("master_data")
def upload_tarif_psdh():
    """Upload Excel template tarif → upsert per (kode_jenis, sortimen, tahun)."""
    f = request.files.get("file")
    if not f:
        return jsonify({"error":"File tidak ditemukan"}), 400
    import openpyxl
    try:
        wb = openpyxl.load_workbook(f, data_only=True)
    except Exception:
        logger.warning("Upload tarif: file bukan Excel valid", exc_info=True)
        return jsonify({"error":"File bukan Excel (.xlsx) valid"}), 400
    ws = wb.active

    # Cari baris header (kolom A = 'Kode Jenis').
    header_row = None
    for r in range(1, min(ws.max_row, 10) + 1):
        if str(ws.cell(row=r, column=1).value or "").strip().lower().startswith("kode"):
            header_row = r; break
    if header_row is None:
        return jsonify({"error":"Header 'Kode Jenis' tidak ditemukan (pakai template)"}), 400

    kode_ok = {j["kode_jenis"]: True for j in query("SELECT kode_jenis FROM m_jenis_kayu")}
    nama2kode = {(j["nama_jenis"] or "").strip().lower(): j["kode_jenis"]
                 for j in query("SELECT kode_jenis,nama_jenis FROM m_jenis_kayu")}

    def _f(v):
        if v in (None, ""): return None
        try: return float(v)
        except (TypeError, ValueError): return None

    saved, skipped, errors = 0, 0, []
    for r in range(header_row + 1, ws.max_row + 1):
        kode = str(ws.cell(row=r, column=1).value or "").strip()
        nama = str(ws.cell(row=r, column=2).value or "").strip()
        sortimen = str(ws.cell(row=r, column=4).value or "").strip().upper()
        tahun_v  = ws.cell(row=r, column=5).value
        psdh  = _f(ws.cell(row=r, column=6).value)
        dr    = _f(ws.cell(row=r, column=7).value)
        mata  = str(ws.cell(row=r, column=8).value or "IDR").strip().upper()
        kurs  = _f(ws.cell(row=r, column=9).value)
        ket   = str(ws.cell(row=r, column=10).value or "").strip() or None

        if not kode and not nama:
            continue                      # baris kosong
        if psdh is None and dr is None:
            skipped += 1; continue        # belum diisi - lewati
        if not kode:
            kode = nama2kode.get(nama.lower(), "")
        if kode not in kode_ok:
            errors.append({"row": r, "error": f"Jenis '{kode or nama}' tidak ada di master"}); continue
        if sortimen not in _SORTIMEN_OK:
            errors.append({"row": r, "error": f"Sortimen '{sortimen}' tidak valid (KB/KBS/KBK)"}); continue
        try:
            tahun = int(float(tahun_v))
        except (TypeError, ValueError):
            errors.append({"row": r, "error": "Tahun berlaku tidak valid"}); continue
        if mata not in ("IDR","USD"): mata = "IDR"

        execute("""
            INSERT INTO m_tarif_psdh_dr
                (kode_jenis, sortimen, tahun_berlaku, psdh_rp, dr_nilai,
                 dr_mata_uang, kurs_usd, keterangan, updated_at)
            VALUES (%s,%s,%s,%s,%s,%s,%s,%s,NOW())
            ON CONFLICT (kode_jenis, sortimen, tahun_berlaku) DO UPDATE SET
                psdh_rp=EXCLUDED.psdh_rp, dr_nilai=EXCLUDED.dr_nilai,
                dr_mata_uang=EXCLUDED.dr_mata_uang, kurs_usd=EXCLUDED.kurs_usd,
                keterangan=EXCLUDED.keterangan, updated_at=NOW()
        """, (kode, sortimen, tahun, psdh or 0, dr or 0, mata, kurs, ket))
        saved += 1

    return jsonify({"ok": True, "tersimpan": saved, "dilewati": skipped, "errors": errors})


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
@permission_required("master_data")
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
@permission_required("master_data")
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
# TPn (Tempat Penimbunan) - master terpisah dari TPK
# ─────────────────────────────────────────────────────
@bp_master.route("/tpn", methods=["GET"])
@jwt_required()
def list_tpn():
    rows = query("SELECT * FROM m_tpn ORDER BY kode_tpn")
    return jsonify(rows)

@bp_master.route("/tpn", methods=["POST"])
@jwt_required()
@permission_required("master_data")
def tambah_tpn():
    d = request.get_json() or {}
    for f,l in [("kode_tpn","Kode TPn"),("nama_tpn","Nama TPn")]:
        if not d.get(f): return jsonify({"error":f"{l} wajib diisi"}), 400
    if query("SELECT 1 FROM m_tpn WHERE kode_tpn=%s",(d["kode_tpn"],),one=True):
        return jsonify({"error":"Kode TPn sudah ada"}), 409
    r = execute_returning("""
        INSERT INTO m_tpn(kode_tpn,nama_tpn,kode_blok,petak,lokasi,koordinat,kapasitas_m3,no_hp_petugas)
        VALUES(%s,%s,%s,%s,%s,%s,%s,%s) RETURNING *
    """, (d["kode_tpn"],d["nama_tpn"],d.get("kode_blok"),d.get("petak"),
          d.get("lokasi"),d.get("koordinat"),d.get("kapasitas_m3") or None,d.get("no_hp_petugas")))
    return jsonify({"ok":True,"data":r}), 201

@bp_master.route("/tpn/<kode>", methods=["PUT"])
@jwt_required()
@permission_required("master_data")
def edit_tpn(kode):
    d = request.get_json() or {}
    if not query("SELECT 1 FROM m_tpn WHERE kode_tpn=%s",(kode,),one=True):
        return jsonify({"error":"Tidak ditemukan"}), 404
    sets,vals = [],[]
    for f in ["nama_tpn","kode_blok","petak","lokasi","koordinat","kapasitas_m3","no_hp_petugas","status"]:
        if f in d: sets.append(f"{f}=%s"); vals.append(d[f] if d[f] != "" else None)
    if not sets: return jsonify({"error":"Tidak ada perubahan"}), 400
    vals.append(kode)
    execute(f"UPDATE m_tpn SET {','.join(sets)} WHERE kode_tpn=%s", vals)
    return jsonify({"ok":True})

@bp_master.route("/tpn/template", methods=["GET"])
@jwt_required()
def template_tpn():
    """Template Excel TPn — sederhana: kode, nama, blok, petak, lokasi."""
    import io
    from flask import send_file
    from openpyxl import Workbook
    from openpyxl.styles import Alignment, Border, Font, PatternFill, Side

    NAVY = "1E3A5F"
    thin = Side(style="thin", color="C0C0C0")
    bd = Border(left=thin, right=thin, top=thin, bottom=thin)
    wb = Workbook(); ws = wb.active; ws.title = "TPn"

    ws["A1"] = "TEMPLATE MASTER TPn"
    ws["A1"].font = Font(bold=True, size=12, color=NAVY, name="DIN Light")
    ws["A2"] = ("Kode TPn dan Nama TPn wajib diisi; kolom lain boleh dikosongkan. "
                "Kode yang sudah ada akan diperbarui, bukan digandakan.")
    ws["A2"].font = Font(size=9, italic=True, color="666666", name="DIN Light")

    headers = ["Kode TPn", "Nama TPn", "Blok RKT", "Petak", "Lokasi"]
    HR = 4
    for ci, h in enumerate(headers, 1):
        c = ws.cell(row=HR, column=ci, value=h)
        c.font = Font(bold=True, color="FFFFFF", size=10, name="DIN Light")
        c.fill = PatternFill("solid", fgColor=NAVY)
        c.alignment = Alignment(horizontal="center", vertical="center")
        c.border = bd
    for ci, v in enumerate(["TPN-001", "TPn Km 12", "THPB-KUKAR-RKT 2026", "AAB42A",
                            "Tepi jalan koridor Km 12"], 1):
        c = ws.cell(row=HR + 1, column=ci, value=v)
        c.font = Font(size=9, italic=True, color="999999", name="DIN Light")
        c.border = bd
    for col, w in zip("ABCDE", [14, 26, 24, 10, 34]):
        ws.column_dimensions[col].width = w
    ws.freeze_panes = f"A{HR+1}"

    buf = io.BytesIO(); wb.save(buf); buf.seek(0)
    return send_file(buf, as_attachment=True, download_name="PUHH_Template_TPn.xlsx",
                     mimetype="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")


@bp_master.route("/tpn/upload", methods=["POST"])
@jwt_required()
@permission_required("master_data")
def upload_tpn():
    """Tambah/perbarui master TPn dari Excel (baris contoh abu-abu diabaikan)."""
    import io
    from openpyxl import load_workbook

    f = request.files.get("file")
    if not f:
        return jsonify({"error": "File tidak ditemukan"}), 400
    try:
        wb = load_workbook(io.BytesIO(f.read()), data_only=True)
    except Exception as e:
        return jsonify({"error": ramah(e, "Gagal membaca Excel")}), 400
    ws = wb.active

    def kunci(v):
        return str(v or "").strip().lower().replace(".", "").replace("  ", " ")

    ALIAS = {"kode tpn": "kode_tpn", "kode_tpn": "kode_tpn", "kode": "kode_tpn",
             "nama tpn": "nama_tpn", "nama_tpn": "nama_tpn", "nama": "nama_tpn",
             "blok rkt": "kode_blok", "blok": "kode_blok", "kode blok": "kode_blok",
             "petak": "petak", "lokasi": "lokasi", "koordinat": "koordinat",
             "kapasitas (m3)": "kapasitas_m3", "kapasitas": "kapasitas_m3",
             "no hp petugas": "no_hp_petugas", "no hp": "no_hp_petugas"}

    peta, baris_header = {}, None
    for ri, row in enumerate(ws.iter_rows(values_only=True), start=1):
        kolom = {ALIAS.get(kunci(v)): i for i, v in enumerate(row) if ALIAS.get(kunci(v))}
        if "kode_tpn" in kolom and "nama_tpn" in kolom:
            peta, baris_header = kolom, ri
            break
    if not baris_header:
        return jsonify({"error": "Header 'Kode TPn' dan 'Nama TPn' tidak ditemukan"}), 400

    baru = diperbarui = dilewati = 0
    galat = []
    for ri, row in enumerate(ws.iter_rows(min_row=baris_header + 1, values_only=True),
                             start=baris_header + 1):
        ambil = lambda k: (str(row[peta[k]]).strip()
                           if k in peta and peta[k] < len(row) and row[peta[k]] is not None
                           else "")
        kode, nama = ambil("kode_tpn"), ambil("nama_tpn")
        if not kode and not nama:
            continue
        if kode.upper() == "TPN-001" and nama.lower().startswith("tpn km 12"):
            dilewati += 1                       # baris contoh di template
            continue
        if not kode or not nama:
            galat.append(f"Baris {ri}: kode dan nama TPn wajib diisi")
            continue
        nilai = {k: (ambil(k) or None) for k in
                 ("kode_blok", "petak", "lokasi", "koordinat", "no_hp_petugas")}
        kap = ambil("kapasitas_m3")
        try:
            nilai["kapasitas_m3"] = float(str(kap).replace(",", ".")) if kap else None
        except ValueError:
            nilai["kapasitas_m3"] = None
        if query("SELECT 1 FROM m_tpn WHERE kode_tpn=%s", (kode,), one=True):
            execute("""UPDATE m_tpn SET nama_tpn=%s, kode_blok=%s, petak=%s, lokasi=%s,
                       koordinat=%s, kapasitas_m3=%s, no_hp_petugas=%s WHERE kode_tpn=%s""",
                    (nama, nilai["kode_blok"], nilai["petak"], nilai["lokasi"],
                     nilai["koordinat"], nilai["kapasitas_m3"], nilai["no_hp_petugas"], kode))
            diperbarui += 1
        else:
            execute("""INSERT INTO m_tpn(kode_tpn,nama_tpn,kode_blok,petak,lokasi,
                       koordinat,kapasitas_m3,no_hp_petugas)
                       VALUES(%s,%s,%s,%s,%s,%s,%s,%s)""",
                    (kode, nama, nilai["kode_blok"], nilai["petak"], nilai["lokasi"],
                     nilai["koordinat"], nilai["kapasitas_m3"], nilai["no_hp_petugas"]))
            baru += 1

    return jsonify({"ok": True, "baru": baru, "diperbarui": diperbarui,
                    "dilewati": dilewati, "galat": galat[:20]})


@bp_master.route("/tpn/<kode>", methods=["DELETE"])
@jwt_required()
@permission_required("master_data")
def delete_tpn(kode):
    n = execute("DELETE FROM m_tpn WHERE kode_tpn=%s", (kode,))
    if not n: return jsonify({"error":"Tidak ditemukan"}), 404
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
@permission_required("master_data")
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
@permission_required("master_data")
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
        "blok":       query("SELECT kode_blok AS value, nama_blok AS label FROM m_blok_rkt WHERE status='Aktif' ORDER BY " + sql_urut_blok("kode_blok", "tahun_rkt")),
        "jenis":      query("SELECT kode_jenis AS value, nama_jenis AS label, kelompok FROM m_jenis_kayu WHERE status='Aktif' ORDER BY kelompok, nama_jenis"),
        "tpk":        query("SELECT kode_tpk AS value, nama_tpk AS label, jenis_tpk FROM m_tpk WHERE status='Aktif' ORDER BY jenis_tpk, kode_tpk"),
        "pembeli":    query("SELECT kode_pembeli AS value, nama_pembeli AS label FROM m_pembeli WHERE status='Aktif' ORDER BY nama_pembeli"),
        "kontraktor": query("SELECT kode_kontraktor AS value, nama_kontraktor AS label FROM m_kontraktor WHERE status='Aktif' ORDER BY nama_kontraktor"),
        "ganisph":    query("SELECT id AS value, nama AS label, no_reg FROM m_petugas WHERE jenis='ganisph' AND status='Aktif' ORDER BY nama"),
    })


@bp_master.route("/blok-terpakai", methods=["GET"])
@jwt_required()
def blok_terpakai():
    """Daftar kode_blok LENGKAP yang benar-benar dipakai di data (LHP + pengukuran).
    Dipakai filter LHP/Stok/Pengukuran supaya nama blok cocok persis dengan data
    (bukan dari m_blok_rkt yang bisa punya varian salah/tak terpakai)."""
    rows = query(f"""
        SELECT DISTINCT kode_blok FROM (
            SELECT kode_blok FROM t_lhp_batang     WHERE kode_blok IS NOT NULL AND status_baris <> 'VOID'
            UNION
            SELECT kode_blok FROM t_lhc_pengukuran WHERE kode_blok IS NOT NULL
        ) x ORDER BY {sql_urut_blok("kode_blok")}
    """) or []
    return jsonify([r["kode_blok"] for r in rows])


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
@permission_required("master_data")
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
@permission_required("master_data")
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
@permission_required("master_data")
def delete_petugas(pid):
    if not query("SELECT 1 FROM m_petugas WHERE id=%s", (pid,), one=True):
        return jsonify({"error": "Tidak ditemukan"}), 404
    execute("UPDATE m_petugas SET status='Nonaktif' WHERE id=%s", (pid,))
    return jsonify({"ok": True})


# ─────────────────────────────────────────────────────
# RENCANA OPERASIONAL (blok/petak dari LHC + bulan penebangan/pengukuran/LHP)
# ─────────────────────────────────────────────────────
@bp_master.route("/lhc-petak", methods=["GET"])
@jwt_required()
def lhc_blok_petak():
    """Distinct blok + petak dari data LHC (untuk dropdown Rencana Operasional)."""
    rows = query("""
        SELECT DISTINCT kode_blok, id_petak AS petak
        FROM t_lhc
        WHERE kode_blok IS NOT NULL AND id_petak IS NOT NULL AND TRIM(id_petak) <> ''
        ORDER BY kode_blok, id_petak
    """) or []
    blok = {}
    for r in rows:
        blok.setdefault(r["kode_blok"], []).append(r["petak"])
    return jsonify({"blok": sorted(blok.keys()),
                    "petak_by_blok": blok})


@bp_master.route("/rencana-operasional", methods=["GET"])
@jwt_required()
def list_rencana_op():
    tahun = request.args.get("tahun")
    where, params = ["1=1"], []
    if tahun:
        where.append("tahun=%s"); params.append(int(tahun))
    rows = query(f"""
        SELECT r.id, r.tahun, r.kode_blok, r.petak, r.bulan_penebangan, r.bulan_pengukuran,
               r.bulan_lhp, r.luas_ha::float AS luas_ha, r.pohon,
               r.volume_m3::float AS volume_m3, r.kode_kontraktor,
               k.nama_kontraktor, r.keterangan
        FROM m_rencana_operasional r
        LEFT JOIN m_kontraktor k ON k.kode_kontraktor = r.kode_kontraktor
        WHERE {' AND '.join(where).replace('tahun=', 'r.tahun=')}
        ORDER BY r.tahun DESC, r.kode_blok, r.petak
    """, params)
    return jsonify(rows)


def _numf(v):
    try:
        return float(v) if v not in (None, "") else None
    except (TypeError, ValueError):
        return None


def _numi(v):
    try:
        return int(float(v)) if v not in (None, "") else None
    except (TypeError, ValueError):
        return None


def _bln(v):
    try:
        n = int(v)
        return n if 1 <= n <= 12 else None
    except (TypeError, ValueError):
        return None


@bp_master.route("/rencana-operasional", methods=["POST"])
@jwt_required()
@permission_required("master_data")
def tambah_rencana_op():
    d = request.get_json() or {}
    for f, l in [("tahun", "Tahun"), ("kode_blok", "Blok"), ("petak", "Petak")]:
        if not d.get(f):
            return jsonify({"error": f"{l} wajib diisi"}), 400
    if query("SELECT 1 FROM m_rencana_operasional WHERE tahun=%s AND kode_blok=%s AND petak=%s",
             (int(d["tahun"]), d["kode_blok"], d["petak"]), one=True):
        return jsonify({"error": "Rencana untuk blok/petak/tahun ini sudah ada"}), 409
    r = execute_returning("""
        INSERT INTO m_rencana_operasional
            (tahun, kode_blok, petak, bulan_penebangan, bulan_pengukuran, bulan_lhp,
             luas_ha, pohon, volume_m3, kode_kontraktor, keterangan)
        VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s) RETURNING id
    """, (int(d["tahun"]), d["kode_blok"], d["petak"].strip(),
          _bln(d.get("bulan_penebangan")), _bln(d.get("bulan_pengukuran")),
          _bln(d.get("bulan_lhp")), _numf(d.get("luas_ha")), _numi(d.get("pohon")),
          _numf(d.get("volume_m3")), _kode_kontraktor(d.get("kode_kontraktor")),
          (d.get("keterangan") or "").strip() or None))
    return jsonify({"ok": True, "id": r["id"]}), 201


# ── TEMPLATE & UPLOAD RENCANA OPERASIONAL ─────────────────────────────
def _kode_kontraktor(teks):
    """Terima kode (KTR-001) maupun nama kontraktor, kembalikan kodenya.

    Kolom di template berjudul "Kode Kontraktor", tetapi pengisi lapangan
    sering menulis namanya. Keduanya diterima supaya unggahan tidak gagal.
    """
    t = str(teks or "").strip()
    if not t:
        return None
    r = query("""SELECT kode_kontraktor FROM m_kontraktor
                 WHERE UPPER(TRIM(kode_kontraktor)) = UPPER(%s)
                    OR UPPER(TRIM(nama_kontraktor))  = UPPER(%s)
                 LIMIT 1""", (t, t), one=True)
    return r["kode_kontraktor"] if r else t[:20].upper()


_RENOP_KOLOM = [
    ("tahun",            "Tahun",            "wajib", "2026"),
    ("kode_blok",        "Kode Blok",        "wajib", "THPB-KUKAR-RKT 2026"),
    ("petak",            "Petak",            "wajib", "AAB42A"),
    ("bulan_penebangan", "Bulan Penebangan", "opsi",  "1"),
    ("bulan_pengukuran", "Bulan Pengukuran", "opsi",  "2"),
    ("bulan_lhp",        "Bulan LHP",        "opsi",  "2"),
    ("luas_ha",          "Luas (Ha)",        "opsi",  "12.5"),
    ("pohon",            "Rencana Pohon",    "opsi",  "180"),
    ("volume_m3",        "Rencana Volume m3","opsi",  "450.75"),
    ("kode_kontraktor",  "Kontraktor",       "opsi",  "KTR-001"),
    ("keterangan",       "Keterangan",       "opsi",  "Blok prioritas"),
]


@bp_master.route("/rencana-operasional/template", methods=["GET"])
@jwt_required()
def template_rencana_op():
    """Template Excel untuk unggah Rencana Operasional."""
    import io
    from flask import send_file
    from openpyxl import Workbook
    from openpyxl.styles import PatternFill, Font, Alignment, Border, Side
    from openpyxl.utils import get_column_letter
    from openpyxl.worksheet.datavalidation import DataValidation

    wb = Workbook()
    ws = wb.active
    ws.title = "Rencana Operasional"

    f_hdr   = PatternFill("solid", fgColor="0D7A6E")
    f_wajib = PatternFill("solid", fgColor="E8F8F6")
    f_opsi  = PatternFill("solid", fgColor="FFF8E7")
    font_h  = Font(name="DIN Light", bold=True, color="FFFFFF", size=11)
    font_c  = Font(name="DIN Light", color="6B7280", size=10, italic=True)
    ctr     = Alignment(horizontal="center", vertical="center", wrap_text=True)
    thin    = Side(style="thin", color="CBD5E1")
    brd     = Border(left=thin, right=thin, top=thin, bottom=thin)

    # baris 1: judul kolom, baris 2: contoh isian
    for i, (_, label, sifat, contoh) in enumerate(_RENOP_KOLOM, 1):
        c = ws.cell(row=1, column=i, value=label)
        c.fill, c.font, c.alignment, c.border = f_hdr, font_h, ctr, brd
        e = ws.cell(row=2, column=i, value=contoh)
        e.fill = f_wajib if sifat == "wajib" else f_opsi
        e.font, e.border = font_c, brd
        ws.column_dimensions[get_column_letter(i)].width = max(12, len(label) + 4)
    ws.row_dimensions[1].height = 30
    ws.freeze_panes = "A2"

    # bulan hanya 1-12 supaya tidak salah isi
    dv = DataValidation(type="whole", operator="between", formula1=1, formula2=12,
                        allow_blank=True, showErrorMessage=True,
                        errorTitle="Bulan tidak valid", error="Isi angka 1 sampai 12.")
    ws.add_data_validation(dv)
    for kol in ("D", "E", "F"):
        dv.add(f"{kol}3:{kol}1000")

    # lembar petunjuk
    ws2 = wb.create_sheet("Petunjuk")
    ws2.column_dimensions["A"].width = 26
    ws2.column_dimensions["B"].width = 78
    baris = [
        ("PETUNJUK PENGISIAN", ""),
        ("", ""),
        ("Baris contoh", "Baris ke-2 hanya contoh. Hapus atau timpa sebelum diunggah."),
        ("Kolom wajib", "Tahun, Kode Blok, Petak. Baris tanpa ketiganya dilewati."),
        ("Kode Blok", "Tulis sama persis dengan Master Blok RKT, mis. THPB-KUKAR-RKT 2026."),
        ("Petak", "Kode petak, mis. AAB42A. Huruf besar/kecil tidak masalah."),
        ("Bulan", "Angka 1-12 (1 = Januari). Boleh dikosongkan."),
        ("Angka desimal", "Pakai titik, mis. 12.5. Jangan pakai pemisah ribuan."),
        ("Kontraktor", "Boleh kode (KTR-001) atau nama lengkapnya. Boleh dikosongkan."),
        ("Data yang sudah ada", "Baris dengan Tahun + Blok + Petak yang sama akan DIPERBARUI,"),
        ("", "bukan digandakan."),
    ]
    for i, (a, b) in enumerate(baris, 1):
        ca = ws2.cell(row=i, column=1, value=a)
        ca.font = Font(name="DIN Light", bold=True, size=11 if i == 1 else 10)
        ws2.cell(row=i, column=2, value=b).font = Font(name="DIN Light", size=10)

    buf = io.BytesIO(); wb.save(buf); buf.seek(0)
    return send_file(buf, as_attachment=True,
                     download_name="PUHH_Template_Rencana_Operasional.xlsx",
                     mimetype="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")


@bp_master.route("/rencana-operasional/upload", methods=["POST"])
@jwt_required()
@permission_required("master_data")
def upload_rencana_op():
    """Unggah Rencana Operasional dari Excel.

    Baris dengan Tahun + Blok + Petak yang sama diperbarui (bukan digandakan),
    mengikuti batasan unik pada tabelnya.
    """
    import openpyxl

    f = request.files.get("file")
    if not f:
        return jsonify({"error": "File belum dipilih"}), 400
    try:
        wb = openpyxl.load_workbook(f, data_only=True)
    except Exception:
        return jsonify({"error": "File tidak bisa dibaca. Pastikan berformat .xlsx"}), 400

    ws = wb["Rencana Operasional"] if "Rencana Operasional" in wb.sheetnames else wb.active
    kunci = [k for k, _, _, _ in _RENOP_KOLOM]

    # cocokkan judul kolom di baris 1 dengan kolom yang dikenal
    judul = {}
    for i, sel in enumerate(ws[1], 1):
        teks = str(sel.value or "").strip().lower()
        for k, label, _, _ in _RENOP_KOLOM:
            if teks == label.lower() or teks == k:
                judul[k] = i
    kurang = [l for k, l, sifat, _ in _RENOP_KOLOM if sifat == "wajib" and k not in judul]
    if kurang:
        return jsonify({"error": "Kolom wajib tidak ditemukan: " + ", ".join(kurang)}), 400

    def _ambil(row, k):
        i = judul.get(k)
        return row[i - 1].value if i and i <= len(row) else None

    baru = diperbarui = dilewati = 0
    galat = []
    for no, row in enumerate(ws.iter_rows(min_row=2), start=2):
        tahun = _numi(_ambil(row, "tahun"))
        blok  = str(_ambil(row, "kode_blok") or "").strip()
        petak = str(_ambil(row, "petak") or "").strip().upper()
        if not tahun or not blok or not petak:
            dilewati += 1
            continue
        # baris contoh bawaan template
        if petak == "AAB42A" and blok == "THPB-KUKAR-RKT 2026" and tahun == 2026 \
           and str(_ambil(row, "keterangan") or "").strip() == "Blok prioritas":
            dilewati += 1
            continue

        nilai = (_bln(_ambil(row, "bulan_penebangan")),
                 _bln(_ambil(row, "bulan_pengukuran")),
                 _bln(_ambil(row, "bulan_lhp")),
                 _numf(_ambil(row, "luas_ha")),
                 _numi(_ambil(row, "pohon")),
                 _numf(_ambil(row, "volume_m3")),
                 _kode_kontraktor(_ambil(row, "kode_kontraktor")),
                 str(_ambil(row, "keterangan") or "").strip() or None)
        try:
            ada = query("""SELECT id FROM m_rencana_operasional
                           WHERE tahun=%s AND kode_blok=%s AND petak=%s""",
                        (tahun, blok, petak), one=True)
            if ada:
                execute("""UPDATE m_rencana_operasional
                           SET bulan_penebangan=%s, bulan_pengukuran=%s, bulan_lhp=%s,
                               luas_ha=%s, pohon=%s, volume_m3=%s, kode_kontraktor=%s,
                               keterangan=%s, updated_at=NOW()
                           WHERE id=%s""", nilai + (ada["id"],))
                diperbarui += 1
            else:
                execute("""INSERT INTO m_rencana_operasional
                           (tahun, kode_blok, petak, bulan_penebangan, bulan_pengukuran,
                            bulan_lhp, luas_ha, pohon, volume_m3, kode_kontraktor,
                            keterangan)
                           VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)""",
                        (tahun, blok, petak) + nilai)
                baru += 1
        except Exception as e:
            dilewati += 1
            if len(galat) < 10:
                galat.append(f"Baris {no}: {type(e).__name__}")

    return jsonify({"ok": True, "baru": baru, "diperbarui": diperbarui,
                    "dilewati": dilewati, "galat": galat})


@bp_master.route("/rencana-operasional/<int:rid>", methods=["PUT"])
@jwt_required()
@permission_required("master_data")
def edit_rencana_op(rid):
    if not query("SELECT 1 FROM m_rencana_operasional WHERE id=%s", (rid,), one=True):
        return jsonify({"error": "Tidak ditemukan"}), 404
    d = request.get_json() or {}
    sets, vals = [], []
    for f in ("tahun", "kode_blok", "petak"):
        if f in d:
            sets.append(f"{f}=%s")
            vals.append(int(d[f]) if f == "tahun" else str(d[f]).strip())
    for f in ("bulan_penebangan", "bulan_pengukuran", "bulan_lhp"):
        if f in d:
            sets.append(f"{f}=%s"); vals.append(_bln(d[f]))
    for f in ("luas_ha", "volume_m3"):
        if f in d:
            sets.append(f"{f}=%s"); vals.append(_numf(d[f]))
    if "pohon" in d:
        sets.append("pohon=%s"); vals.append(_numi(d["pohon"]))
    if "kode_kontraktor" in d:
        sets.append("kode_kontraktor=%s")
        vals.append(_kode_kontraktor(d.get("kode_kontraktor")))
    if "keterangan" in d:
        sets.append("keterangan=%s"); vals.append((d.get("keterangan") or "").strip() or None)
    if not sets:
        return jsonify({"error": "Tidak ada perubahan"}), 400
    sets.append("updated_at=NOW()")
    vals.append(rid)
    execute(f"UPDATE m_rencana_operasional SET {','.join(sets)} WHERE id=%s", vals)
    return jsonify({"ok": True})


@bp_master.route("/rencana-operasional/<int:rid>", methods=["DELETE"])
@jwt_required()
@permission_required("master_data")
def delete_rencana_op(rid):
    n = execute("DELETE FROM m_rencana_operasional WHERE id=%s", (rid,))
    if not n:
        return jsonify({"error": "Tidak ditemukan"}), 404
    return jsonify({"ok": True})
