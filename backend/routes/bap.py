"""
routes/bap.py - Berita Acara (BASTK, BAPB, lampiran).

Dipisah dari routes/laporan.py yang sudah terlalu panjang untuk dibaca sekali
duduk. Blueprint-nya sama (bp_laporan), jadi seluruh alamat endpoint tidak
berubah: /api/laporan/bap...

  GET    /api/laporan/bap                  daftar BAP
  POST   /api/laporan/bap                  buat BAP dari sebuah SKSHHK
  GET    /api/laporan/bap/skshhk-info      data SKSHHK untuk mengisi form
  GET    /api/laporan/bap/<id>             detail
  PUT    /api/laporan/bap/<id>             sunting (hanya Draft)
  DELETE /api/laporan/bap/<id>             hapus (hanya Draft, oleh pembuatnya)
  GET    /api/laporan/bap/<id>/download    BASTK (.docx)
  GET    /api/laporan/bap/<id>/bapb        BAPB (.docx)
  GET    /api/laporan/bap/<id>/lampiran    lampiran BAPB (.xlsx)
  GET    /api/laporan/bap/<id>/preview     pratinjau ketiganya dalam satu halaman

`buat_bap_inti` dan `update_bap_inti` dipakai juga oleh Portal Industri
(routes/industri.py) untuk BAP kayu olahan.
"""
import datetime, io, re

from flask import jsonify, request, send_file, Response
from flask_jwt_extended import jwt_required, get_jwt_identity

from database import query, execute, execute_returning
from utils.auth_helper import role_required
from services.template_renderer import (
    render_bap_bastk, render_bap_bapb, render_lampiran_bapb,
)

from routes.laporan import bp_laporan


def _no_urut_dari_no_ba(no_ba: str) -> str:
    """Ekstrak nomor urut dari no_ba untuk nama file download.
    '130-BA-08042026'  → '130'
    'BA-20260408-125'  → '125'
    """
    s = str(no_ba or '')
    m = re.match(r'^(\d+)-BA-\d{8}$', s)
    if m:
        return m.group(1)
    m = re.match(r'^BA-\d{8}-(\d+)$', s)
    if m:
        return m.group(1)
    return s.split('-')[-1]
# BAP List
@bp_laporan.route("/bap")
@jwt_required()
def list_bap():
    # Default: tampilkan SEMUA BAP. `limit` opsional untuk membatasi.
    limit_arg = request.args.get("limit")
    pembeli=request.args.get("pembeli",""); tgl_dari=request.args.get("tgl_dari",""); tgl_ke=request.args.get("tgl_ke","")
    where,params=["1=1"],[]
    if pembeli:  where.append("perihal ILIKE %s");  params.append(f"%{pembeli}%")
    if tgl_dari: where.append("tanggal_ba>=%s");    params.append(tgl_dari)
    if tgl_ke:   where.append("tanggal_ba<=%s");    params.append(tgl_ke)
    lim_sql = ""
    if limit_arg:
        lim_sql = " LIMIT %s"; params.append(min(1000, int(limit_arg)))
    rows=query(f"""SELECT no_ba AS id_ba,nomor_ba,tanggal_ba,jenis_ba,perihal,pihak_pertama,pihak_kedua,
               total_batang AS jumlah_batang,total_volume AS total_volume_m3,status,created_at,
               created_by FROM t_berita_acara
               WHERE {' AND '.join(where)} ORDER BY tanggal_ba DESC, created_at DESC{lim_sql}""",params)
    return jsonify(rows)
# ── helper data BAP ───────────────────────────────────────────────────
def _fetch_bap_data(ba):
    """Ambil data lengkap BAP: batang (LHP + bucking) + info SKSHHK + TPK + pembeli."""
    ba_id = ba["id"]

    # UNION: log utuh (via t_lhp_batang) + potongan bucking (via t_bucking + parent lhp)
    # Keterangan: utamakan l.keterangan (t_lhp_batang = source of truth dari pengukuran),
    #             fallback ke d.keterangan (t_ba_detail), default 'BAIK : 0'
    batang = query("""
        SELECT d.id_kayu, d.volume_m3,
               COALESCE(NULLIF(TRIM(l.keterangan),''), NULLIF(TRIM(d.keterangan),''), 'BAIK : 0') AS keterangan,
               l.id_barcode, l.jenis, l.kelompok_jenis,
               l.diameter_pangkal_cm, l.diameter_ujung_cm, l.diameter_rata_cm,
               l.panjang_m,
               NULL::numeric AS lebar, NULL::numeric AS tinggi, NULL::numeric AS konversi,
               FALSE AS is_bucking
        FROM t_ba_detail d
        JOIN t_lhp_batang l ON l.id_kayu = d.id_kayu
        WHERE d.id_ba = %s

        UNION ALL

        SELECT d.id_kayu, d.volume_m3,
               COALESCE(NULLIF(TRIM(b.keterangan),''), NULLIF(TRIM(lp.keterangan),''),
                        NULLIF(TRIM(d.keterangan),''), 'BAIK : 0') AS keterangan,
               b.id_barcode_potongan AS id_barcode,
               lp.jenis, lp.kelompok_jenis,
               b.diameter_pangkal_cm, b.diameter_ujung_cm, b.diameter_rata_cm,
               b.panjang_m,
               NULL::numeric AS lebar, NULL::numeric AS tinggi, NULL::numeric AS konversi,
               TRUE AS is_bucking
        FROM t_ba_detail d
        JOIN t_bucking b ON b.id_potongan = d.id_kayu
        JOIN t_lhp_batang lp ON lp.id_kayu = b.id_batang_induk
        WHERE d.id_ba = %s

        UNION ALL

        -- Stapel meter (bulk, no per-batang) + dimensi dari t_stapel_meter via FK
        SELECT d.id_kayu, d.volume_m3,
               COALESCE(NULLIF(TRIM(ps.keterangan),''), NULLIF(TRIM(d.keterangan),''), 'BAIK : 0') AS keterangan,
               NULL AS id_barcode, ps.jenis, ps.jenis AS kelompok_jenis,
               NULL::numeric AS diameter_pangkal_cm,
               NULL::numeric AS diameter_ujung_cm,
               NULL::numeric AS diameter_rata_cm,
               sm.panjang AS panjang_m,
               sm.lebar, sm.tinggi, sm.konversi,
               FALSE AS is_bucking
        FROM t_ba_detail d
        JOIN t_penjualan_stapel ps
          ON CAST(ps.id AS TEXT) = REPLACE(d.id_kayu, 'STAPEL-', '')
        LEFT JOIN t_stapel_meter sm ON sm.id = ps.id_stapel_meter
        WHERE d.id_ba = %s AND d.id_kayu LIKE 'STAPEL-%%'

        ORDER BY kelompok_jenis, id_kayu
    """, (ba_id, ba_id, ba_id))

    sk = query("""
        SELECT p.no_skshhk, p.no_dkb, p.pembeli, p.kode_pembeli,
               MAX(p.po_perjanjian) AS po_perjanjian
        FROM t_ba_detail d
        JOIN t_penjualan p ON p.id_kayu = d.id_kayu
        WHERE d.id_ba = %s
        GROUP BY p.no_skshhk, p.no_dkb, p.pembeli, p.kode_pembeli
        LIMIT 1
    """, (ba_id,), one=True)

    # Fallback: SKSHHK dari penjualan stapel
    if not sk:
        sk = query("""
            SELECT ps.no_skshhk, ps.no_dkb, ps.tujuan AS pembeli,
                   NULL AS kode_pembeli, ps.no_po AS po_perjanjian
            FROM t_ba_detail d
            JOIN t_penjualan_stapel ps
              ON CAST(ps.id AS TEXT) = REPLACE(d.id_kayu, 'STAPEL-', '')
            WHERE d.id_ba = %s AND d.id_kayu LIKE 'STAPEL-%%'
            LIMIT 1
        """, (ba_id,), one=True)

    tpk = query("SELECT nama_tpk, lokasi FROM m_tpk WHERE kode_tpk = %s",
                (ba.get("kode_tpk"),), one=True) if ba.get("kode_tpk") else None

    pembeli_info = None
    if sk and sk.get("kode_pembeli"):
        pembeli_info = query(
            "SELECT nama_pembeli, alamat FROM m_pembeli WHERE kode_pembeli = %s",
            (sk["kode_pembeli"],), one=True
        )

    return batang, sk, tpk, pembeli_info
# BAP Buat
@bp_laporan.route("/bap", methods=["POST"])
@jwt_required()
@role_required("operator")
def buat_bap_endpoint():
    return buat_bap_inti(request.get_json() or {}, int(get_jwt_identity()))
def buat_bap_inti(d, uid):
    """Buat BAP dari sebuah SKSHHK. Dipakai route ini dan Portal Industri.

    Tidak memeriksa hak akses — pemanggil yang menentukan siapa boleh membuat
    BAP untuk SKSHHK mana (Portal Industri membatasi ke SKSHHK industrinya).
    """
    for f, lbl in [("no_skshhk","No. SKSHHK"), ("tanggal_ba","Tanggal"),
                   ("pihak_pertama","Pihak Pertama"), ("pihak_kedua","Pihak Kedua"),
                   ("nomor_urut","Nomor Urut")]:
        if not d.get(f):
            return jsonify({"error": f"{lbl} wajib diisi"}), 400

    no_sk  = d["no_skshhk"]
    jenis  = 'BASTK_BAPB'

    # UNION: log utuh (LHP) + potongan bucking
    batang = query("""
        SELECT p.id_kayu, p.volume_jual, p.pembeli, p.no_dkb,
               l.jenis, l.kelompok_jenis, l.diameter_rata_cm, l.panjang_m,
               l.volume_m3, l.kode_blok, l.keterangan
        FROM t_penjualan p JOIN t_lhp_batang l ON l.id_kayu = p.id_kayu
        WHERE p.no_skshhk = %s AND p.is_bucking = FALSE

        UNION ALL

        SELECT p.id_kayu, p.volume_jual, p.pembeli, p.no_dkb,
               lp.jenis, lp.kelompok_jenis, b.diameter_rata_cm, b.panjang_m,
               b.volume_m3, lp.kode_blok,
               COALESCE(b.keterangan, lp.keterangan) AS keterangan
        FROM t_penjualan p
        JOIN t_bucking b      ON b.id_potongan   = p.id_kayu
        JOIN t_lhp_batang lp  ON lp.id_kayu      = b.id_batang_induk
        WHERE p.no_skshhk = %s AND p.is_bucking = TRUE

        ORDER BY kelompok_jenis, id_kayu
    """, (no_sk, no_sk))

    # Fallback: penjualan stapel meter (tidak punya per-batang)
    is_stapel = False
    if not batang:
        stapel_rows = query("""
            SELECT ps.id, ps.no_skshhk, ps.no_dkb, ps.tujuan AS pembeli, ps.jenis,
                   ps.volume AS volume_jual, ps.keterangan,
                   sm.panjang, sm.lebar, sm.tinggi, sm.konversi
            FROM t_penjualan_stapel ps
            LEFT JOIN t_stapel_meter sm ON sm.id = ps.id_stapel_meter
            WHERE ps.no_skshhk = %s
            ORDER BY ps.id
        """, (no_sk,))
        if stapel_rows:
            is_stapel = True
            jenis = 'BASTK_STAPEL_BAPB'
            batang = [{
                "id_kayu":          f"STAPEL-{r['id']}",
                "volume_jual":      r["volume_jual"],
                "pembeli":          r["pembeli"] or "",
                "no_dkb":           r["no_dkb"] or "",
                "jenis":            r["jenis"],
                "kelompok_jenis":   r["jenis"],
                "diameter_rata_cm": None,
                "panjang_m":        r["panjang"],
                "lebar":            r["lebar"],
                "tinggi":           r["tinggi"],
                "konversi":         r["konversi"],
                "volume_m3":        r["volume_jual"],
                "kode_blok":        "",
                "keterangan":       r["keterangan"] or "BAIK : 0",
            } for r in stapel_rows]

    if not batang:
        return jsonify({"error": f"SKSHHK '{no_sk}' tidak ditemukan"}), 404

    total_vol = round(sum(float(b["volume_jual"] or 0) for b in batang), 2)
    tgl       = d["tanggal_ba"]
    tgl_obj   = datetime.date.fromisoformat(tgl[:10])

    prefix      = "BASTK-KB"
    nomor_urut  = d["nomor_urut"].strip()
    no_ba       = d.get("no_ba")    or f"{nomor_urut}-BA-{tgl_obj.strftime('%d%m%Y')}"
    nomor_ba    = d.get("nomor_ba") or f"{nomor_urut}/{prefix}/{tgl_obj.strftime('%d%m')}/{tgl_obj.year}"

    # Cek keunikan nomor_urut dalam tahun yang sama
    existing = query(
        "SELECT no_ba FROM t_berita_acara WHERE no_ba LIKE %s",
        (f"{nomor_urut}-BA-____{tgl_obj.year}",), one=True
    )
    if existing:
        return jsonify({
            "error": f"Nomor urut {nomor_urut} sudah dipakai di tahun {tgl_obj.year} "
                     f"(No. BA: {existing['no_ba']}). Gunakan nomor lain."
        }), 400

    perihal = f"Serah Terima Kayu - {no_sk} - {batang[0]['pembeli']}"

    ba = execute_returning("""
        INSERT INTO t_berita_acara
            (no_ba, nomor_ba, tanggal_ba, jenis_ba, perihal,
             pihak_pertama, pihak_kedua, total_batang, total_volume,
             kode_tpk, petugas_p2lhp, keterangan, status, created_by,
             alamat_pembeli, lokasi_bongkar, tujuan_pembeli)
        VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,'Draft',%s,%s,%s,%s)
        RETURNING id, no_ba AS id_ba, nomor_ba, tanggal_ba, jenis_ba, status
    """, (
        no_ba, nomor_ba, tgl, jenis, perihal,
        d["pihak_pertama"], d["pihak_kedua"],
        len(batang), total_vol,
        d.get("kode_tpk", "TPK-ANT-KM0"),
        d.get("petugas_ganisph") or d["pihak_pertama"],
        d.get("no_reg_ganisph", ""),
        uid,
        d.get("alamat_pembeli") or None,
        d.get("lokasi_bongkar") or None,
        d.get("tujuan_pembeli") or None,
    ))

    ba_id = ba["id"]
    for b in batang:
        ket = (b.get("keterangan") or "BAIK : 0").strip()
        execute(
            "INSERT INTO t_ba_detail(id_ba,id_kayu,volume_m3,keterangan) VALUES(%s,%s,%s,%s)",
            (ba_id, b["id_kayu"], b["volume_jual"], ket)
        )

    return jsonify({
        "ok": True, "ba": ba,
        "total_batang": len(batang), "total_volume": total_vol,
        "pembeli": batang[0]["pembeli"]
    }), 201
# BAP Detail
@bp_laporan.route("/bap/<id_ba>")
@jwt_required()
def detail_bap(id_ba):
    ba = query("SELECT * FROM t_berita_acara WHERE no_ba=%s", (id_ba,), one=True)
    if not ba:
        return jsonify({"error": "BAP tidak ditemukan"}), 404
    batang = query("""
        -- LHP batang utuh
        SELECT d.id_kayu, d.volume_m3, d.keterangan,
               l.id_barcode, l.jenis, l.kelompok_jenis,
               l.diameter_pangkal_cm, l.diameter_ujung_cm, l.diameter_rata_cm,
               l.panjang_m,
               NULL::numeric AS lebar, NULL::numeric AS tinggi, NULL::numeric AS konversi,
               p.no_skshhk, p.pembeli
        FROM t_ba_detail d
        JOIN t_lhp_batang l ON l.id_kayu = d.id_kayu
        LEFT JOIN t_penjualan p ON p.id_kayu = d.id_kayu
        WHERE d.id_ba = %s

        UNION ALL

        -- Potongan bucking
        SELECT d.id_kayu, d.volume_m3, d.keterangan,
               b.id_barcode_potongan AS id_barcode,
               lp.jenis, lp.kelompok_jenis,
               b.diameter_pangkal_cm, b.diameter_ujung_cm, b.diameter_rata_cm,
               b.panjang_m,
               NULL::numeric AS lebar, NULL::numeric AS tinggi, NULL::numeric AS konversi,
               p.no_skshhk, p.pembeli
        FROM t_ba_detail d
        JOIN t_bucking b ON b.id_potongan = d.id_kayu
        JOIN t_lhp_batang lp ON lp.id_kayu = b.id_batang_induk
        LEFT JOIN t_penjualan p ON p.id_kayu = d.id_kayu
        WHERE d.id_ba = %s

        UNION ALL

        -- Stapel meter + dimensi
        SELECT d.id_kayu, d.volume_m3, d.keterangan,
               NULL AS id_barcode, ps.jenis, ps.jenis AS kelompok_jenis,
               NULL::numeric AS diameter_pangkal_cm,
               NULL::numeric AS diameter_ujung_cm,
               NULL::numeric AS diameter_rata_cm,
               sm.panjang AS panjang_m,
               sm.lebar, sm.tinggi, sm.konversi,
               ps.no_skshhk, ps.tujuan AS pembeli
        FROM t_ba_detail d
        JOIN t_penjualan_stapel ps
          ON CAST(ps.id AS TEXT) = REPLACE(d.id_kayu, 'STAPEL-', '')
        LEFT JOIN t_stapel_meter sm ON sm.id = ps.id_stapel_meter
        WHERE d.id_ba = %s AND d.id_kayu LIKE 'STAPEL-%%'

        ORDER BY kelompok_jenis, id_kayu
    """, (ba["id"], ba["id"], ba["id"]))
    # Nomor urut dan No. Reg GANISPH ikut dikirim supaya bisa disunting;
    # No. Reg sejak awal disimpan di kolom `keterangan`.
    nomor_urut = str(ba.get("no_ba") or "").split("-BA-")[0]
    # Pembeli & SKSHHK sesuai catatan penjualan batang-batang di BAP ini.
    pembeli = sorted({b["pembeli"] for b in batang if b.get("pembeli")})
    skshhk = sorted({b["no_skshhk"] for b in batang if b.get("no_skshhk")})
    return jsonify({**ba, "batang": batang, "nomor_urut": nomor_urut,
                    "no_reg_ganisph": ba.get("keterangan") or "",
                    "pembeli": ", ".join(pembeli), "no_skshhk": ", ".join(skshhk)})
# Info SKSHHK untuk mengisi otomatis form BAP
@bp_laporan.route("/bap/skshhk-info")
@jwt_required()
def bap_skshhk_info():
    """Pembeli, tujuan, dan jumlah kayu sebuah SKSHHK menurut data penjualan.

    Dipakai form BAP supaya pihak kedua dan tujuan terisi sesuai yang diinput
    saat penjualan, bukan diketik ulang.
    """
    no = (request.args.get("no_skshhk") or "").strip()
    if not no:
        return jsonify({"error": "No. SKSHHK wajib diisi"}), 400
    r = query("""
        SELECT MAX(no_skshhk) AS no_skshhk, MAX(no_dkb) AS no_dkb,
               MAX(tanggal_skshhk) AS tanggal_skshhk,
               MAX(pembeli) AS pembeli, MAX(kode_pembeli) AS kode_pembeli,
               MAX(tujuan_skshhk) AS tujuan_skshhk,
               MAX(alat_angkut) AS alat_angkut, MAX(jenis_kendaraan) AS jenis_kendaraan,
               COUNT(*)::int AS batang,
               ROUND(COALESCE(SUM(volume_jual),0)::numeric, 2)::float AS volume,
               COUNT(DISTINCT pembeli)::int AS n_pembeli
        FROM t_penjualan WHERE TRIM(no_skshhk) = %s
    """, (no,), one=True)
    stapel = None
    if not r or not r["batang"]:
        # SKSHHK kayu stapel dicatat di tabel penjualan stapel
        stapel = query("""
            SELECT MAX(ps.no_skshhk) AS no_skshhk, MAX(ps.no_dkb) AS no_dkb,
                   MAX(ps.tanggal) AS tanggal_skshhk,
                   COALESCE(MAX(c.nama_customer), MAX(ps.tujuan)) AS pembeli,
                   MAX(ps.tujuan) AS tujuan_skshhk,
                   MAX(ps.alamat) AS alamat, MAX(ps.lokasi_bongkar) AS lokasi_bongkar,
                   MAX(ps.id_customer) AS id_customer,
                   COUNT(*)::int AS batang,
                   ROUND(COALESCE(SUM(ps.volume),0)::numeric, 2)::float AS volume
            FROM t_penjualan_stapel ps
            LEFT JOIN m_customer c ON c.id = ps.id_customer
            WHERE TRIM(ps.no_skshhk) = %s
        """, (no,), one=True)
        if not stapel or not stapel["batang"]:
            return jsonify({"error": f"SKSHHK '{no}' tidak ditemukan di penjualan"}), 404
        r = {**stapel, "stapel": True}

    # Cocokkan pembeli ke master customer: lewat id bila tercatat (stapel),
    # selain itu lewat nama tanpa peduli huruf besar/kecil & tanda baca.
    cust = None
    if r.get("id_customer"):
        cust = query("SELECT id, nama_customer, alamat, kota FROM m_customer WHERE id=%s",
                     (r["id_customer"],), one=True)
    if not cust and r.get("pembeli"):
        cust = query("""
            SELECT id, nama_customer, alamat, kota FROM m_customer
            WHERE UPPER(REGEXP_REPLACE(nama_customer,'[^A-Za-z0-9]','','g'))
                = UPPER(REGEXP_REPLACE(%s,'[^A-Za-z0-9]','','g'))
            LIMIT 1
        """, (r["pembeli"],), one=True)
    return jsonify({**r, "customer": cust})
# BAP Edit (hanya Draft)
@bp_laporan.route("/bap/<id_ba>", methods=["PUT"])
@jwt_required()
@role_required("operator")
def update_bap(id_ba):
    return update_bap_inti(id_ba, request.get_json() or {})
def update_bap_inti(id_ba, d):
    """Sunting keterangan BAP berstatus Draft.

    Dokumen BASTK, BAPB, dan lampiran dibentuk ulang dari tabel ini setiap
    diunduh, jadi perubahan langsung terbawa ke dokumen berikutnya. Bila tanggal
    atau nomor urut diganti, No. BA dan nomor dokumen dibentuk ulang dengan pola
    yang sama seperti saat BAP dibuat. Rincian batang tidak diubah di sini.
    """
    ba = query("SELECT * FROM t_berita_acara WHERE no_ba=%s", (id_ba,), one=True)
    if not ba:
        return jsonify({"error": "BAP tidak ditemukan"}), 404
    if ba["status"] != "Draft":
        return jsonify({"error": "Hanya BAP berstatus Draft yang bisa disunting"}), 400

    for f, lbl in [("pihak_pertama", "Pihak Pertama"), ("pihak_kedua", "Pihak Kedua")]:
        if f in d and not str(d.get(f) or "").strip():
            return jsonify({"error": f"{lbl} wajib diisi"}), 400

    def teks(f, lama):
        return (str(d[f]).strip() or None) if f in d else lama

    # tanggal & nomor urut menentukan No. BA dan nomor dokumen
    tgl = str(d.get("tanggal_ba") or ba["tanggal_ba"])[:10]
    try:
        tgl_obj = datetime.date.fromisoformat(tgl)
    except ValueError:
        return jsonify({"error": "Tanggal tidak valid"}), 400
    urut_lama = str(ba["no_ba"]).split("-BA-")[0]
    urut = str(d.get("nomor_urut") or urut_lama).strip()
    no_ba_baru = f"{urut}-BA-{tgl_obj.strftime('%d%m%Y')}"
    nomor_ba_baru = ba["nomor_ba"]
    if no_ba_baru != ba["no_ba"]:
        bentrok = query("SELECT no_ba FROM t_berita_acara WHERE no_ba LIKE %s AND id<>%s",
                        (f"{urut}-BA-____{tgl_obj.year}", ba["id"]), one=True)
        if bentrok:
            return jsonify({"error": f"Nomor urut {urut} sudah dipakai di tahun "
                                     f"{tgl_obj.year} (No. BA: {bentrok['no_ba']})."}), 400
        nomor_ba_baru = f"{urut}/BASTK-KB/{tgl_obj.strftime('%d%m')}/{tgl_obj.year}"

    pihak1 = teks("pihak_pertama", ba["pihak_pertama"])
    execute("""
        UPDATE t_berita_acara SET
            no_ba=%s, nomor_ba=%s, tanggal_ba=%s, kode_tpk=%s, perihal=%s,
            pihak_pertama=%s, petugas_p2lhp=%s, pihak_kedua=%s, keterangan=%s,
            alamat_pembeli=%s, tujuan_pembeli=%s, lokasi_bongkar=%s
        WHERE id=%s
    """, (no_ba_baru, nomor_ba_baru, tgl,
          teks("kode_tpk", ba["kode_tpk"]), teks("perihal", ba["perihal"]),
          pihak1, pihak1, teks("pihak_kedua", ba["pihak_kedua"]),
          teks("no_reg_ganisph", ba["keterangan"]),
          teks("alamat_pembeli", ba["alamat_pembeli"]),
          teks("tujuan_pembeli", ba["tujuan_pembeli"]),
          teks("lokasi_bongkar", ba["lokasi_bongkar"]),
          ba["id"]))
    return jsonify({"ok": True, "no_ba": no_ba_baru, "nomor_ba": nomor_ba_baru,
                    "berubah_nomor": no_ba_baru != ba["no_ba"]})
# BAP Download (.docx)
@bp_laporan.route("/bap/<id_ba>/download")
@jwt_required()
def download_bap(id_ba):
    ba = query("SELECT * FROM t_berita_acara WHERE no_ba=%s", (id_ba,), one=True)
    if not ba:
        return jsonify({"error": "BAP tidak ditemukan"}), 404

    batang, sk, tpk, pembeli_info = _fetch_bap_data(ba)

    nama_tpk  = tpk["nama_tpk"] if tpk else ba.get("kode_tpk", "TPK Antara KM 0")
    no_reg    = ba.get("keterangan", "")  # no_reg_ganisph disimpan di keterangan

    # Ambil data GM Operasi dari master
    gm = query("SELECT nama, jabatan FROM m_petugas WHERE jenis='pimpinan' AND status='Aktif' ORDER BY id LIMIT 1", one=True)

    common = {
        "no_ba":          ba["no_ba"],
        "nomor_ba":       ba.get("nomor_ba", ba["no_ba"]),
        "tanggal_ba":     str(ba["tanggal_ba"]),
        "no_skshhk":      sk["no_skshhk"]      if sk else "-",
        "no_dkb":         sk["no_dkb"]          if sk else "-",
        "pembeli":        sk["pembeli"]          if sk else "",
        "po_perjanjian":  sk["po_perjanjian"]   if sk else "-",
        "kode_tpk":       ba.get("kode_tpk", ""),
        "nama_tpk":       nama_tpk,
        "pihak_pertama":  ba["pihak_pertama"],
        "pihak_kedua":    ba["pihak_kedua"],
        "no_reg_ganisph": no_reg,
        "gm_operasi":     gm["nama"]    if gm else "Jurianto",
        "gm_jabatan":     gm["jabatan"] if gm else "GM Operasi",
        "batang":         [dict(b) for b in batang],
    }

    try:
        buf = render_bap_bastk(common)
    except Exception as e:
        import traceback
        from flask import current_app
        current_app.logger.error(f"BAP BASTK error: {traceback.format_exc()}")
        return jsonify({"error": f"Gagal generate BAP: {type(e).__name__}: {e}"}), 500

    nomor = _no_urut_dari_no_ba(ba["no_ba"])
    return send_file(
        io.BytesIO(buf), as_attachment=True,
        download_name=f"No. {nomor} - ITCI.FRM.PUH.01.09.00 - Form Berita Acara Serah Terima Kayu.docx",
        mimetype="application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    )
# BAP pratinjau cetak (HTML) - dibuka di tab browser, bisa langsung di-print
@bp_laporan.route("/bap/<id_ba>/preview")
@jwt_required()
def preview_bap(id_ba):
    from services.bap_preview_service import (
        buat_bap_pdf, buat_bap_html_lo, buat_bap_html_sederhana, LibreOfficeTidakAda,
    )
    from services.office_pdf_service import tersedia as _lo_tersedia
    # html = ringan (bawaan) · pdf = tata letak cetak persis Word/Excel
    bentuk = (request.args.get("format") or "html").lower()
    ba = query("SELECT * FROM t_berita_acara WHERE no_ba=%s", (id_ba,), one=True)
    if not ba:
        return jsonify({"error": "BAP tidak ditemukan"}), 404

    batang, sk, tpk, pembeli_info = _fetch_bap_data(ba)
    gm = query("""SELECT nama, jabatan FROM m_petugas
                  WHERE jenis='pimpinan' AND status='Aktif' ORDER BY id LIMIT 1""", one=True)

    data = {
        "no_ba":          ba["no_ba"],
        "nomor_ba":       ba.get("nomor_ba", ba["no_ba"]),
        "tanggal_ba":     str(ba["tanggal_ba"]),
        "no_skshhk":      sk["no_skshhk"]     if sk else "-",
        "no_dkb":         sk["no_dkb"]        if sk else "-",
        "pembeli":        sk["pembeli"]       if sk else "",
        "po_perjanjian":  sk["po_perjanjian"] if sk else "-",
        "kode_tpk":       ba.get("kode_tpk", ""),
        "nama_tpk":       tpk["nama_tpk"] if tpk else ba.get("kode_tpk", ""),
        "pihak_pertama":  ba["pihak_pertama"],
        "pihak_kedua":    ba["pihak_kedua"],
        "no_reg_ganisph": ba.get("keterangan", ""),
        "gm_operasi":     gm["nama"]    if gm else "Jurianto",
        "gm_jabatan":     gm["jabatan"] if gm else "GM Operasi",
        # dipakai lampiran (isi kop penjual/pembeli)
        "total_volume":   float(ba.get("total_volume") or 0),
        "alamat_pembeli": ba.get("alamat_pembeli") or (pembeli_info["alamat"] if pembeli_info else ""),
        "tujuan_pembeli": ba.get("tujuan_pembeli") or (sk["pembeli"] if sk else ""),
        "lokasi_bongkar": ba.get("lokasi_bongkar") or (pembeli_info["alamat"] if pembeli_info else ""),
        "batang":         [dict(b) for b in batang],
    }
    # PDF hasil konversi LibreOffice = sama persis dengan berkas unduhan.
    # Tanpa LibreOffice (mis. aplikasi desktop) jatuh ke pratinjau HTML.
    try:
        if bentuk == "pdf":
            pdf = buat_bap_pdf(data)
        else:
            from urllib.parse import quote
            ba_url = f"/api/laporan/bap/{quote(str(id_ba), safe='')}"
            unduhan = [("Unduh BASTK (Word)",     f"{ba_url}/download"),
                       ("Unduh BAPB (Word)",      f"{ba_url}/bapb"),
                       ("Unduh Lampiran (Excel)", f"{ba_url}/lampiran")]
            # Satu jalur untuk semua: renderer sendiri (ikut geometri berkas
            # & font DIN tersemat), supaya tampilan di peramban sama dengan di
            # aplikasi desktop yang tidak memasang LibreOffice.
            try:
                return Response(buat_bap_html_sederhana(data, unduhan=unduhan),
                                mimetype="text/html")
            except Exception as e:
                from flask import current_app
                current_app.logger.warning("Renderer BAP gagal (%s: %s), pakai LibreOffice",
                                           type(e).__name__, e)
                if not _lo_tersedia():
                    raise
                return Response(buat_bap_html_lo(
                    data,
                    tautan_pdf=f"{ba_url}/preview?format=pdf",
                    unduhan=unduhan,
                ), mimetype="text/html")
    except LibreOfficeTidakAda:
        pdf = None
    except Exception as e:
        import traceback
        from flask import current_app
        current_app.logger.error(f"BAP preview error: {traceback.format_exc()}")
        return jsonify({"error": f"Gagal membuat pratinjau: {type(e).__name__}: {e}"}), 500

    if pdf:
        nomor = _no_urut_dari_no_ba(ba["no_ba"])
        resp = Response(pdf, mimetype="application/pdf")
        resp.headers["Content-Disposition"] = (
            f'inline; filename="No. {nomor} - BAP {ba["no_ba"]}.pdf"')
        return resp

    try:
        html = buat_bap_html(data)
    except Exception as e:
        import traceback
        from flask import current_app
        current_app.logger.error(f"BAP preview HTML error: {traceback.format_exc()}")
        return jsonify({"error": f"Gagal membuat pratinjau: {type(e).__name__}: {e}"}), 500
    return Response(html, mimetype="text/html")
# BAP BAPB Word (.docx)
@bp_laporan.route("/bap/<id_ba>/bapb")
@jwt_required()
def download_bapb(id_ba):
    ba = query("SELECT * FROM t_berita_acara WHERE no_ba=%s", (id_ba,), one=True)
    if not ba:
        return jsonify({"error": "BAP tidak ditemukan"}), 404

    batang, sk, tpk, pembeli_info = _fetch_bap_data(ba)

    nama_tpk  = tpk["nama_tpk"] if tpk else ba.get("kode_tpk", "TPK Antara KM 0")
    no_reg    = ba.get("keterangan", "")

    common = {
        "no_ba":         ba["no_ba"],
        "nomor_ba":      ba.get("nomor_ba", ba["no_ba"]),
        "tanggal_ba":    str(ba["tanggal_ba"]),
        "no_skshhk":     sk["no_skshhk"] if sk else "-",
        "no_dkb":        sk["no_dkb"]    if sk else "-",
        "pembeli":       sk["pembeli"]   if sk else "",
        "kode_tpk":      ba.get("kode_tpk", ""),
        "nama_tpk":      nama_tpk,
        "pihak_pertama": ba["pihak_pertama"],
        "pihak_kedua":   ba["pihak_kedua"],
        "no_reg_ganisph": no_reg,
        "batang":        [dict(b) for b in batang],
    }

    try:
        buf = render_bap_bapb(common)
    except Exception as e:
        import traceback
        from flask import current_app
        current_app.logger.error(f"BAP BAPB error: {traceback.format_exc()}")
        return jsonify({"error": f"Gagal generate BAPB: {type(e).__name__}: {e}"}), 500

    nomor = _no_urut_dari_no_ba(ba["no_ba"])
    return send_file(
        io.BytesIO(buf), as_attachment=True,
        download_name=f"No. {nomor} - ITCI.FRM.PUH.01.10.00 - Form Berita Acara Pengukuran Bersama.docx",
        mimetype="application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    )
# BAP Lampiran BAPB (.xlsx)
@bp_laporan.route("/bap/<id_ba>/lampiran")
@jwt_required()
def download_lampiran_bapb(id_ba):
    ba = query("SELECT * FROM t_berita_acara WHERE no_ba=%s", (id_ba,), one=True)
    if not ba:
        return jsonify({"error": "BAP tidak ditemukan"}), 404

    batang, sk, tpk, pembeli_info = _fetch_bap_data(ba)

    nama_tpk = tpk["nama_tpk"] if tpk else ba.get("kode_tpk", "TPK Antara KM 0")
    no_reg   = ba.get("keterangan", "")

    try:
        buf = render_lampiran_bapb({
            "no_ba":            ba["no_ba"],
            "nomor_ba":         ba.get("nomor_ba", ba["no_ba"]),
            "tanggal_ba":       str(ba["tanggal_ba"]),
            "no_skshhk":        sk["no_skshhk"] if sk else "",
            "no_dkb":           sk["no_dkb"]    if sk else "",
            "nama_tpk":         nama_tpk,
            "total_volume":     float(ba.get("total_volume") or 0),
            "nama_pembeli":     sk["pembeli"]                                       if sk else "",
            "alamat_pembeli":   ba.get("alamat_pembeli") or (pembeli_info["alamat"] if pembeli_info else ""),
            "tujuan_pembeli":   ba.get("tujuan_pembeli") or (sk["pembeli"]          if sk else ""),
            "lokasi_bongkar":   ba.get("lokasi_bongkar") or (pembeli_info["alamat"] if pembeli_info else ""),
            "petugas_ganisph":  ba.get("pihak_pertama", ""),
            "no_reg_ganisph":   no_reg,
            "nama_pembeli_ttd": ba.get("pihak_kedua", ""),
            "batang":           [dict(b) for b in batang],
        })
    except Exception as e:
        import traceback
        from flask import current_app
        current_app.logger.error(f"Lampiran BAPB error: {traceback.format_exc()}")
        return jsonify({"error": f"Gagal generate Lampiran: {type(e).__name__}: {e}"}), 500

    nomor = _no_urut_dari_no_ba(ba["no_ba"])
    return send_file(
        io.BytesIO(buf), as_attachment=True,
        download_name=f"No. {nomor} - ITCI.FRM.PUH.01.10.00 - Lampiran Form BA Pengukuran Bersama.xlsx",
        mimetype="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    )
# BAP Delete
@bp_laporan.route("/bap/<id_ba>", methods=["DELETE"])
@jwt_required()
@role_required("operator")   # menghapus berita acara
def delete_bap(id_ba):
    """Hapus BAP.

    superadmin : boleh menghapus BAP Draft mana pun.
    pengguna lain (mis. operator pembuat BAP): hanya BAP Draft BUATANNYA SENDIRI.
    BAP berstatus Final tidak bisa dihapus siapa pun.
    """
    from flask_jwt_extended import get_jwt
    ba = query("SELECT id, status, created_by FROM t_berita_acara WHERE no_ba=%s",
               (id_ba,), one=True)
    if not ba:
        return jsonify({"error": "BAP tidak ditemukan"}), 404
    if ba["status"] != "Draft":
        return jsonify({"error": "Hanya BAP berstatus Draft yang bisa dihapus"}), 400

    try:
        uid = int(get_jwt_identity())
    except (TypeError, ValueError):
        uid = None
    role = (get_jwt() or {}).get("role", "")
    if role != "superadmin" and ba.get("created_by") != uid:
        return jsonify({
            "error": "BAP ini dibuat pengguna lain. Hanya pembuatnya "
                     "(atau superadmin) yang bisa menghapus."
        }), 403
    execute("DELETE FROM t_ba_detail WHERE id_ba=%s", (ba["id"],))
    execute("DELETE FROM t_berita_acara WHERE id=%s", (ba["id"],))
    return jsonify({"ok": True, "pesan": f"BAP {id_ba} berhasil dihapus"})
