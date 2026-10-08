"""
routes/laporan.py - Modul Laporan SIPUHH v2
GET  /api/laporan/lmkb              - kalkulasi LMKB JSON
GET  /api/laporan/lmkb/download     - download LMKB .docx/.xlsx
POST /api/laporan/bap               - buat BAP baru (SERAH_TERIMA | PENGUKURAN_BERSAMA)
GET  /api/laporan/bap               - daftar BAP
GET  /api/laporan/bap/<id>          - detail BAP
GET  /api/laporan/bap/<id>/download - download BAP .docx
GET  /api/laporan/bap/<id>/lampiran - download lampiran BAPB .xlsx
GET  /api/laporan/psdh              - rekap PSDH/DR
POST /api/laporan/psdh/input        - input billing + NTPN
GET  /api/laporan/rekap-skshhk/<no>/download
"""
import datetime, io, re
from flask import Blueprint, jsonify, request, send_file, Response
from flask_jwt_extended import jwt_required, get_jwt_identity
from database import query, execute, execute_returning
from utils.auth_helper import role_required
from utils.diameter import sql_kelas_expr, sql_sortimen_expr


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
from services.lmkb_service import hitung_lmkb
from services.docx_service import buat_lmkb
from services.lmkb_excel_service import buat_lmkb_xlsx, TPK_LOKASI
from services.rekap_excel_service import buat_rekap_xlsx
from services.rekap_penjualan_service import daftar_pembeli
# Renderer terpadu - pakai template file jika ada, fallback ke kode
from services.template_renderer import (
    render_bap_bastk, render_bap_bapb,
    render_rekap_skshhk, render_rekap_penjualan,
    render_lampiran_bapb,
)
from services.email_service import kirim_email, config_tersedia
from services.sipashut_service import hitung_sipashut
from services.sipashut_excel_service import buat_sipashut_xlsx
from services.pemanenan_service import hitung_pemanenan
from services.pemanenan_excel_service import buat_pemanenan_xlsx
from services.rekap_bulanan_service import buat_rekap_bulanan_xlsx
from services.rekap_bulanan11_service import buat_rekap_bulanan11_xlsx

bp_laporan = Blueprint("laporan", __name__, url_prefix="/api/laporan")
BULAN_ID = ["","Januari","Februari","Maret","April","Mei","Juni",
            "Juli","Agustus","September","Oktober","November","Desember"]
# Hanya tarif PNBP terverifikasi. Kelompok di luar dict ini (mis. "KI"/Kayu Indah)
# SENGAJA tidak diberi tarif - lihat guard di list_psdh(). Jangan tambah tarif KI
# tebakan di sini: Kayu Indah kayu premium, tarif PSDH/DR umumnya > Meranti, bukan
# = RC. Isi hanya dengan angka dari SK/Permendag harga patokan + tarif DR resmi.
TARIF = {
    "Meranti": {"psdh": 17920, "dr_usd": 16},
    "RC":      {"psdh": 10125, "dr_usd": 9},
}
TARIF_FALLBACK = {"psdh": 10125, "dr_usd": 9}  # dipakai sementara saat tarif belum terverifikasi
KURS_USD = 16000

# Form kode per TPK (untuk filename download)
FORM_KODE = {
    "TPK-HTN-KM41": "ITCI.FRM.PUH.01.03.00",
    "TPK-HTN-KM88": "ITCI.FRM.PUH.01.03.00",
    "TPK-ANT-KM0": "ITCI.FRM.PUH.01.05.00",
}

_TMPL_LMKB = __import__("pathlib").Path(__file__).parent.parent / "templates" / "lmkb"

# LMKB JSON
@bp_laporan.route("/lmkb")
@jwt_required()
def get_lmkb():
    tahun = int(request.args.get("tahun", datetime.date.today().year))
    bulan = int(request.args.get("bulan", datetime.date.today().month))
    tpk   = request.args.get("tpk") or None
    if not (1<=bulan<=12): return jsonify({"error":"Bulan harus 1-12"}),400
    return jsonify(hitung_lmkb(tahun, bulan, tpk))

# Master petugas - untuk dropdown TTD
@bp_laporan.route("/petugas")
@jwt_required()
def get_petugas():
    jenis  = request.args.get("jenis")
    sql    = "SELECT id, nama, jabatan, no_reg, jenis FROM m_petugas WHERE status='Aktif'"
    params = []
    if jenis:
        sql   += " AND jenis=%s"
        params = [jenis]
    sql += " ORDER BY jenis, nama"
    return jsonify(query(sql, params) or [])


# LMKB Download - Excel (menggunakan template resmi + font FF Din)
@bp_laporan.route("/lmkb/download")
@jwt_required()
def download_lmkb():
    tahun          = int(request.args.get("tahun", datetime.date.today().year))
    bulan          = int(request.args.get("bulan", datetime.date.today().month))
    tpk            = request.args.get("tpk", "TPK-HTN-KM88")
    fmt            = request.args.get("format", "xlsx")   # "xlsx" atau "docx"
    # slot kiri = GANISPH, slot kanan = Kasie. PUHH & PHH
    # (nama lama ttd_manager_id masih diterima supaya tautan lama tetap jalan)
    ttd_ganisph_id = request.args.get("ttd_ganisph_id") or None
    ttd_kasie_id   = (request.args.get("ttd_kasie_id")
                      or request.args.get("ttd_manager_id") or None)
    if not (1 <= bulan <= 12):
        return jsonify({"error": "Bulan harus 1-12"}), 400

    if fmt == "docx":
        # fallback: Word sederhana
        hasil = hitung_lmkb(tahun, bulan, tpk)
        buf   = buat_lmkb(hasil)
        return send_file(io.BytesIO(buf), as_attachment=True,
                         download_name=f"LMKB_{BULAN_ID[bulan]}_{tahun}.docx",
                         mimetype="application/vnd.openxmlformats-officedocument.wordprocessingml.document")

    # Default: Excel template resmi
    no_urut = request.args.get("no_urut")
    no_urut = int(no_urut) if no_urut else None
    try:
        buf = buat_lmkb_xlsx(tahun, bulan, tpk, no_urut=no_urut,
                             ttd_ganisph_id=ttd_ganisph_id,
                             ttd_kasie_id=ttd_kasie_id)
    except (ValueError, FileNotFoundError) as e:
        return jsonify({"error": str(e)}), 400
    except Exception as e:
        import traceback
        from flask import current_app
        current_app.logger.error(f"LMKB download error: {traceback.format_exc()}")
        return jsonify({"error": f"Gagal generate LMKB: {type(e).__name__}: {e}"}), 500

    nama_tpk  = TPK_LOKASI.get(tpk, tpk.replace("-", " "))
    form_kode = FORM_KODE.get(tpk, "ITCI.FRM.PUH.01.03.00")
    return send_file(
        io.BytesIO(buf),
        as_attachment=True,
        download_name=f"{bulan:02d}. {form_kode} - Laporan Mutasi Kayu Bulat {nama_tpk}.xlsx",
        mimetype="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    )


# Rekapitulasi Mutasi Kayu Bulat - isi template xlsx dengan data DB
@bp_laporan.route("/lmkb/rekap-download")
@jwt_required()
def download_lmkb_rekap():
    bulan          = int(request.args.get("bulan", datetime.date.today().month))
    tahun          = int(request.args.get("tahun", datetime.date.today().year))
    ttd_ganisph_id = request.args.get("ttd_ganisph_id") or None
    ttd_kasie_id   = (request.args.get("ttd_kasie_id")
                      or request.args.get("ttd_manager_id") or None)
    if not (1 <= bulan <= 12):
        return jsonify({"error": "Bulan harus 1-12"}), 400
    try:
        buf = buat_rekap_xlsx(tahun, bulan,
                              ttd_ganisph_id=ttd_ganisph_id,
                              ttd_kasie_id=ttd_kasie_id)
    except (ValueError, FileNotFoundError) as e:
        return jsonify({"error": str(e)}), 400

    fname = f"{bulan:02d}. ITCI.FRM.PUH.01.14.00 - Daftar dan Rekapitulasi Mutasi Kayu Bulat.xlsx"
    return send_file(
        io.BytesIO(buf), as_attachment=True, download_name=fname,
        mimetype="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    )


# Surat Pengantar LMKB - replace bulan di template docx sesuai pilihan
@bp_laporan.route("/lmkb/surat-download")
@jwt_required()
def download_lmkb_surat():
    import calendar
    from docx import Document as _Doc
    bulan = int(request.args.get("bulan", datetime.date.today().month))
    tahun = int(request.args.get("tahun", datetime.date.today().year))
    # Surat Pengantar = satu-satunya dokumen LMKB yang memakai Manager/GM Operasi
    ttd_manager_id = request.args.get("ttd_manager_id") or None
    ttd_kasie_id   = request.args.get("ttd_kasie_id") or None
    if not (1 <= bulan <= 12):
        return jsonify({"error": "Bulan harus 1-12"}), 400

    tmpl = _TMPL_LMKB / "SURAT_PENGANTAR_LMKB.docx"
    if not tmpl.exists():
        return jsonify({"error": "Template Surat Pengantar tidak ditemukan"}), 404

    last_day   = calendar.monthrange(tahun, bulan)[1]
    nama_bulan = BULAN_ID[bulan]

    doc = _Doc(str(tmpl))

    # Deteksi bulan/tahun sumber dari teks template secara dinamis
    _full = " ".join(p.text for p in doc.paragraphs)
    for tbl in doc.tables:
        for _row in tbl.rows:
            for _cell in _row.cells:
                _full += " " + " ".join(p.text for p in _cell.paragraphs)

    SRC_BULAN = SRC_TAHUN = SRC_DAY = SRC_DDMM = None
    for _bn in BULAN_ID[1:]:
        _m = re.search(rf'(\d{{1,2}})\s+{_bn}\s+(\d{{4}})', _full)
        if _m:
            SRC_DAY   = _m.group(1)
            SRC_TAHUN = _m.group(2)
            SRC_BULAN = _bn
            _src_month = BULAN_ID.index(_bn)
            SRC_DDMM   = f"{int(SRC_DAY):02d}{_src_month:02d}"
            break

    if not SRC_BULAN:
        return jsonify({"error": "Tidak dapat mendeteksi tanggal di template Surat Pengantar. "
                                 "Pastikan template berisi tanggal format 'DD Bulan YYYY'."}), 500

    replacements = [
        (f"{SRC_DAY} {SRC_BULAN} {SRC_TAHUN}", f"{last_day} {nama_bulan} {tahun}"),
        (SRC_DDMM,  f"{last_day:02d}{bulan:02d}"),
        (SRC_BULAN, nama_bulan),
        (SRC_TAHUN, str(tahun)),
    ]

    def _replace_para(para):
        full = para.text
        new  = full
        for old, new_val in replacements:
            new = new.replace(old, new_val)
        if new == full:
            return
        # Tulis ulang: simpan format run pertama, kosongkan sisanya
        if para.runs:
            para.runs[0].text = new
            for run in para.runs[1:]:
                run.text = ""

    for para in doc.paragraphs:
        _replace_para(para)
    for tbl in doc.tables:
        for row in tbl.rows:
            for cell in row.cells:
                for para in cell.paragraphs:
                    _replace_para(para)

    # ── Nama penanda tangan (opsional) ───────────────────────────────
    # Sel kiri  : "Mengetahui,"  / "GM. Operasi"        / <nama>
    # Sel kanan : "Dibuat Oleh," / "Kasie. PUHH & PHH"  / <nama>
    # Nama = paragraf berisi teks TERAKHIR dalam sel; format run pertama dipakai.
    if ttd_manager_id or ttd_kasie_id:
        manager = query("SELECT nama, jabatan FROM m_petugas WHERE id=%s",
                        (ttd_manager_id,), one=True) if ttd_manager_id else None
        kasie   = query("SELECT nama, jabatan FROM m_petugas WHERE id=%s",
                        (ttd_kasie_id,), one=True) if ttd_kasie_id else None

        def _tulis_nama(cell, nama_baru):
            isi = [p for p in cell.paragraphs if p.text.strip()]
            if not isi:
                return
            para = isi[-1]
            if para.runs:
                para.runs[0].text = nama_baru
                for run in para.runs[1:]:
                    run.text = ""
            else:
                para.add_run(nama_baru)

        for tbl in doc.tables:
            for row in tbl.rows:
                for cell in row.cells:
                    teks = " ".join(p.text for p in cell.paragraphs)
                    if manager and ("GM" in teks or "Manager" in teks):
                        _tulis_nama(cell, manager["nama"])
                    elif kasie and "Kasie" in teks:
                        _tulis_nama(cell, kasie["nama"])

    buf = io.BytesIO()
    doc.save(buf)
    buf.seek(0)
    fname = f"{bulan:02d}. ({tahun}) TQ_Surat Pengantar LMKB - {nama_bulan} {tahun}.docx"
    return send_file(buf, as_attachment=True, download_name=fname,
                     mimetype="application/vnd.openxmlformats-officedocument.wordprocessingml.document")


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


# PSDH List
def _tarif_picker():
    """Preload tarif master (m_tarif_psdh_dr) per (kode_jenis, sortimen) urut tahun
    desc + peta nama_jenis→kode. Return fungsi pick(jenis, sortimen, tahun)."""
    tarif_master={}
    for tr in query("""SELECT kode_jenis,sortimen,tahun_berlaku,
                              psdh_rp::float AS psdh_rp, dr_nilai::float AS dr_nilai,
                              dr_mata_uang, kurs_usd::float AS kurs_usd
                       FROM m_tarif_psdh_dr"""):
        tarif_master.setdefault((tr["kode_jenis"], tr["sortimen"]), []).append(tr)
    for lst in tarif_master.values():
        lst.sort(key=lambda x: x["tahun_berlaku"], reverse=True)
    nama2kode={ (j["nama_jenis"] or "").strip().lower(): j["kode_jenis"]
                for j in query("SELECT kode_jenis,nama_jenis FROM m_jenis_kayu") }
    def pick(jenis, sortimen, tahun):
        kode=nama2kode.get((jenis or "").strip().lower())
        if not kode or not tahun: return None
        for tr in tarif_master.get((kode, sortimen), []):
            if tr["tahun_berlaku"] <= tahun:
                return tr
        return None
    return pick


def _apply_tarif(r, vol, jenis, sortimen, tahun, pick, unverified_kj):
    """Isi estimasi_psdh_idr / estimasi_dr_idr / tarif_source pada dict r.
    Master per jenis×sortimen×tahun → fallback dict TARIF per kelompok → fail-loud."""
    tm=pick(jenis, sortimen, tahun)
    if tm is not None:
        r["tarif_unverified"]=False; r["tarif_source"]="master"
        r["estimasi_psdh_idr"]=round(vol*tm["psdh_rp"])
        if tm["dr_mata_uang"]=="USD":
            kurs=tm["kurs_usd"] or KURS_USD
            r["estimasi_dr_usd"]=round(vol*tm["dr_nilai"],2)
            r["estimasi_dr_idr"]=round(vol*tm["dr_nilai"]*kurs)
        else:
            r["estimasi_dr_usd"]=None
            r["estimasi_dr_idr"]=round(vol*tm["dr_nilai"])
        return
    kj=r.get("kelompok_jenis") or "RC"
    t=TARIF.get(kj)
    if t is None:
        # Kelompok tanpa tarif terverifikasi (mis. KI/Kayu Indah) - fail-loud.
        t=TARIF_FALLBACK
        r["tarif_unverified"]=True; r["tarif_source"]="fallback"
        r["tarif_warning"]=(f"Tarif PSDH/DR kelompok '{kj}' BELUM TERVERIFIKASI - "
                            f"estimasi pakai tarif fallback sementara, wajib verifikasi PNBP")
        unverified_kj.add(kj)
    else:
        r["tarif_unverified"]=False; r["tarif_source"]="fallback"
    r["estimasi_psdh_idr"]=round(vol*t["psdh"]); r["estimasi_dr_usd"]=round(vol*t["dr_usd"],2)
    r["estimasi_dr_idr"]=round(vol*t["dr_usd"]*KURS_USD)


@bp_laporan.route("/psdh")
@jwt_required()
def list_psdh():
    tgl_dari=request.args.get("tgl_dari",""); tgl_ke=request.args.get("tgl_ke",""); status=request.args.get("status","")
    where,params=["p.is_bucking=FALSE"],[]
    if tgl_dari: where.append("p.tanggal_skshhk>=%s"); params.append(tgl_dari)
    if tgl_ke:   where.append("p.tanggal_skshhk<=%s"); params.append(tgl_ke)
    _sort_expr = sql_sortimen_expr("l.diameter_rata_cm")
    rows=query(f"""SELECT p.no_skshhk,p.tanggal_skshhk,p.pembeli,p.no_dkb,l.kelompok_jenis,l.jenis,
               ({_sort_expr}) AS sortimen,
               COUNT(*) AS jumlah_batang, ROUND(SUM(p.volume_jual)::numeric, 2) AS volume_m3,
               MAX(d.kode_billing_psdh) AS kode_billing_psdh, MAX(d.ntpn_psdh) AS ntpn_psdh,
               MAX(d.tanggal_psdh) AS tanggal_psdh, MAX(d.kode_billing_dr) AS kode_billing_dr,
               MAX(d.ntpn_dr) AS ntpn_dr, MAX(d.tanggal_dr) AS tanggal_dr,
               CASE WHEN MAX(d.ntpn_psdh) IS NOT NULL THEN 'Bayar' ELSE 'Belum' END AS status_psdh,
               CASE WHEN MAX(d.ntpn_dr) IS NOT NULL THEN 'Bayar' ELSE 'Belum' END AS status_dr
               FROM t_penjualan p JOIN t_lhp_batang l ON l.id_kayu=p.id_kayu
               LEFT JOIN t_dr_psdh d ON d.id_barcode_ref IN(
                   SELECT id_barcode FROM t_lhp_batang WHERE id_kayu=p.id_kayu AND id_barcode IS NOT NULL)
               WHERE {' AND '.join(where)}
               GROUP BY p.no_skshhk,p.tanggal_skshhk,p.pembeli,p.no_dkb,l.kelompok_jenis,l.jenis,({_sort_expr})
               ORDER BY p.tanggal_skshhk DESC,p.no_skshhk""",params)
    if status: rows=[r for r in rows if r["status_psdh"]==status]

    pick=_tarif_picker()
    unverified_kj=set()
    for r in rows:
        tgl=r.get("tanggal_skshhk")
        _apply_tarif(r, float(r.get("volume_m3") or 0), r.get("jenis"),
                     r.get("sortimen") or "KB", tgl.year if tgl else None,
                     pick, unverified_kj)
    if unverified_kj:
        from flask import current_app
        current_app.logger.warning(
            f"PSDH/DR: tarif belum terverifikasi untuk kelompok {sorted(unverified_kj)} "
            f"- estimasi pakai fallback sementara. Isi tarif di Master → Tarif PSDH/DR.")
    total_vol=sum(float(r["volume_m3"] or 0) for r in rows)
    return jsonify({"summary":{"total_skshhk":len(rows),"belum_bayar":sum(1 for r in rows if r["status_psdh"]=="Belum"),
                   "total_volume":round(total_vol, 2),"estimasi_psdh":sum(r["estimasi_psdh_idr"] for r in rows),
                   "estimasi_dr":sum(r["estimasi_dr_idr"] for r in rows),
                   "tarif_unverified_kelompok":sorted(unverified_kj)},"rows":rows})

# PSDH Input
@bp_laporan.route("/psdh/input", methods=["POST"])
@jwt_required()
@role_required("operator")
def input_psdh():
    d=request.get_json() or {}
    if not d.get("no_skshhk"): return jsonify({"error":"no_skshhk wajib"}),400
    barcodes=query("""SELECT l.id_barcode,l.id_kayu FROM t_penjualan p
               JOIN t_lhp_batang l ON l.id_kayu=p.id_kayu
               WHERE p.no_skshhk=%s AND p.is_bucking=FALSE AND l.id_barcode IS NOT NULL""",(d["no_skshhk"],))
    if not barcodes: return jsonify({"error":"SKSHHK tidak ditemukan"}),404
    updated=0
    for b in barcodes:
        if query("SELECT id FROM t_dr_psdh WHERE id_barcode_ref=%s",(b["id_barcode"],),one=True):
            execute("""UPDATE t_dr_psdh SET kode_billing_psdh=%s,ntpn_psdh=%s,tanggal_psdh=%s,
                       kode_billing_dr=%s,ntpn_dr=%s,tanggal_dr=%s WHERE id_barcode_ref=%s""",
                    (d.get("kode_billing_psdh"),d.get("ntpn_psdh"),d.get("tanggal_psdh"),
                     d.get("kode_billing_dr"),d.get("ntpn_dr"),d.get("tanggal_dr"),b["id_barcode"]))
        else:
            execute("""INSERT INTO t_dr_psdh(kode_billing_psdh,ntpn_psdh,tanggal_psdh,
                       kode_billing_dr,ntpn_dr,tanggal_dr,nomor_elhp,id_barcode_ref)
                       VALUES(%s,%s,%s,%s,%s,%s,%s,%s)""",
                    (d.get("kode_billing_psdh"),d.get("ntpn_psdh"),d.get("tanggal_psdh"),
                     d.get("kode_billing_dr"),d.get("ntpn_dr"),d.get("tanggal_dr"),
                     d.get("nomor_elhp",""),b["id_barcode"]))
        updated+=1
    return jsonify({"ok":True,"no_skshhk":d["no_skshhk"],"updated":updated})

# ── PSDH/DR per No. LHP ──────────────────────────────────────────────────────
# PSDH/DR pada dasarnya terhutang saat LHP (produksi), bukan hanya saat jual.
# Data ditarik dari t_lhp_batang by no_lhp; billing disimpan ke t_dr_psdh per
# id_barcode batang LHP (nomor_elhp = no_lhp).

@bp_laporan.route("/psdh/lhp-list")
@jwt_required()
def psdh_lhp_list():
    """Daftar rekap PSDH/DR per No. LHP (estimasi dari tarif master) + status billing.
    Estimasi dihitung per (LHP × jenis × sortimen) lalu dijumlah per LHP."""
    _sort_expr=sql_sortimen_expr("l.diameter_rata_cm")
    grp=query(f"""
        SELECT l.no_lhp, l.jenis, l.kelompok_jenis, ({_sort_expr}) AS sortimen,
               MIN(l.tanggal_lhp) AS tanggal_lhp,
               COUNT(*) AS batang,
               ROUND(SUM(l.volume_m3)::numeric, 2)::float AS volume_m3
        FROM t_lhp_batang l
        WHERE l.no_lhp IS NOT NULL AND l.status_baris <> 'VOID'
        GROUP BY l.no_lhp, l.jenis, l.kelompok_jenis, ({_sort_expr})
    """)
    bayar=query("""
        SELECT l.no_lhp,
               CASE WHEN MAX(d.ntpn_psdh) IS NOT NULL THEN 'Bayar' ELSE 'Belum' END AS status_psdh,
               CASE WHEN MAX(d.ntpn_dr)   IS NOT NULL THEN 'Bayar' ELSE 'Belum' END AS status_dr
        FROM t_lhp_batang l
        LEFT JOIN t_dr_psdh d ON d.id_barcode_ref=l.id_barcode
        WHERE l.no_lhp IS NOT NULL AND l.status_baris <> 'VOID'
        GROUP BY l.no_lhp
    """)
    st={b["no_lhp"]: b for b in bayar}

    pick=_tarif_picker(); unverified_kj=set()
    acc={}
    for r in grp:
        tgl=r.get("tanggal_lhp")
        _apply_tarif(r, float(r.get("volume_m3") or 0), r.get("jenis"),
                     r.get("sortimen") or "KB", tgl.year if tgl else None,
                     pick, unverified_kj)
        no=r["no_lhp"]
        a=acc.setdefault(no, {"no_lhp": no, "tanggal_lhp": tgl, "batang": 0,
                              "volume_m3": 0.0, "estimasi_psdh": 0, "estimasi_dr": 0,
                              "tarif_lengkap": True})
        a["batang"]     += r["batang"]
        a["volume_m3"]  += float(r["volume_m3"] or 0)
        a["estimasi_psdh"] += r["estimasi_psdh_idr"]
        a["estimasi_dr"]   += r["estimasi_dr_idr"]
        if r.get("tarif_source") != "master": a["tarif_lengkap"]=False
        if tgl and (a["tanggal_lhp"] is None or tgl < a["tanggal_lhp"]):
            a["tanggal_lhp"]=tgl
    out=[]
    for no, a in acc.items():
        a["volume_m3"]=round(a["volume_m3"], 2)
        b=st.get(no, {})
        a["status_psdh"]=b.get("status_psdh","Belum")
        a["status_dr"]=b.get("status_dr","Belum")
        out.append(a)
    out.sort(key=lambda x: (x["tanggal_lhp"] or datetime.date.min, x["no_lhp"]), reverse=True)
    return jsonify(out)

@bp_laporan.route("/psdh/lhp-detail")
@jwt_required()
def psdh_lhp_detail():
    """Rekap estimasi PSDH/DR satu LHP: group per jenis×sortimen, tarif master.
    no_lhp via query param (mengandung '/')."""
    no_lhp=(request.args.get("no_lhp") or "").strip()
    if not no_lhp: return jsonify({"error":"no_lhp wajib"}),400
    _sort_expr=sql_sortimen_expr("l.diameter_rata_cm")
    rows=query(f"""
        SELECT l.jenis, l.kelompok_jenis, ({_sort_expr}) AS sortimen,
               MIN(l.tanggal_lhp) AS tanggal_lhp,
               COUNT(*) AS jumlah_batang,
               ROUND(SUM(l.volume_m3)::numeric, 2)::float AS volume_m3
        FROM t_lhp_batang l
        WHERE l.no_lhp=%s AND l.status_baris <> 'VOID'
        GROUP BY l.jenis, l.kelompok_jenis, ({_sort_expr})
        ORDER BY l.kelompok_jenis, l.jenis
    """,(no_lhp,))
    if not rows: return jsonify({"error":"No. LHP tidak ditemukan"}),404

    bayar=query("""
        SELECT MAX(d.kode_billing_psdh) AS kode_billing_psdh, MAX(d.ntpn_psdh) AS ntpn_psdh,
               MAX(d.tanggal_psdh) AS tanggal_psdh, MAX(d.kode_billing_dr) AS kode_billing_dr,
               MAX(d.ntpn_dr) AS ntpn_dr, MAX(d.tanggal_dr) AS tanggal_dr
        FROM t_dr_psdh d
        WHERE d.id_barcode_ref IN (SELECT id_barcode FROM t_lhp_batang
                                   WHERE no_lhp=%s AND id_barcode IS NOT NULL)
    """,(no_lhp,),one=True) or {}

    pick=_tarif_picker()
    unverified_kj=set()
    for r in rows:
        tgl=r.get("tanggal_lhp")
        _apply_tarif(r, float(r.get("volume_m3") or 0), r.get("jenis"),
                     r.get("sortimen") or "KB", tgl.year if tgl else None,
                     pick, unverified_kj)
    return jsonify({
        "no_lhp": no_lhp,
        "rows": rows,
        "billing": bayar,
        "summary": {
            "jumlah_batang": sum(r["jumlah_batang"] for r in rows),
            "total_volume": round(sum(float(r["volume_m3"] or 0) for r in rows), 2),
            "estimasi_psdh": sum(r["estimasi_psdh_idr"] for r in rows),
            "estimasi_dr":   sum(r["estimasi_dr_idr"] for r in rows),
            "status_psdh": "Bayar" if bayar.get("ntpn_psdh") else "Belum",
            "status_dr":   "Bayar" if bayar.get("ntpn_dr") else "Belum",
            "tarif_unverified_kelompok": sorted(unverified_kj),
        },
    })

@bp_laporan.route("/psdh/input-lhp", methods=["POST"])
@jwt_required()
@role_required("operator")
def input_psdh_lhp():
    """Simpan billing/NTPN PSDH-DR utk seluruh batang satu LHP (pola input_psdh)."""
    d=request.get_json() or {}
    no_lhp=(d.get("no_lhp") or "").strip()
    if not no_lhp: return jsonify({"error":"no_lhp wajib"}),400
    barcodes=query("""SELECT id_barcode FROM t_lhp_batang
                      WHERE no_lhp=%s AND status_baris <> 'VOID' AND id_barcode IS NOT NULL""",
                   (no_lhp,))
    if not barcodes: return jsonify({"error":"No. LHP tidak ditemukan / tanpa barcode"}),404
    updated=0
    for b in barcodes:
        if query("SELECT id FROM t_dr_psdh WHERE id_barcode_ref=%s",(b["id_barcode"],),one=True):
            execute("""UPDATE t_dr_psdh SET kode_billing_psdh=%s,ntpn_psdh=%s,tanggal_psdh=%s,
                       kode_billing_dr=%s,ntpn_dr=%s,tanggal_dr=%s,nomor_elhp=%s
                       WHERE id_barcode_ref=%s""",
                    (d.get("kode_billing_psdh"),d.get("ntpn_psdh"),d.get("tanggal_psdh"),
                     d.get("kode_billing_dr"),d.get("ntpn_dr"),d.get("tanggal_dr"),
                     no_lhp,b["id_barcode"]))
        else:
            execute("""INSERT INTO t_dr_psdh(kode_billing_psdh,ntpn_psdh,tanggal_psdh,
                       kode_billing_dr,ntpn_dr,tanggal_dr,nomor_elhp,id_barcode_ref)
                       VALUES(%s,%s,%s,%s,%s,%s,%s,%s)""",
                    (d.get("kode_billing_psdh"),d.get("ntpn_psdh"),d.get("tanggal_psdh"),
                     d.get("kode_billing_dr"),d.get("ntpn_dr"),d.get("tanggal_dr"),
                     no_lhp,b["id_barcode"]))
        updated+=1
    return jsonify({"ok":True,"no_lhp":no_lhp,"updated":updated})

# Rekap Penjualan - daftar pembeli
@bp_laporan.route("/rekap-penjualan/pembeli")
@jwt_required()
def get_pembeli():
    return jsonify(daftar_pembeli())

# Rekap Penjualan - download Excel
@bp_laporan.route("/rekap-penjualan/download")
@jwt_required()
def download_rekap_penjualan():
    tgl_dari        = request.args.get("tgl_dari")
    tgl_ke          = request.args.get("tgl_ke")
    pembeli         = request.args.get("pembeli") or None
    ttd_ganisph_id  = request.args.get("ttd_ganisph_id") or None
    ttd_kasie_id    = request.args.get("ttd_kasie_id") or None

    if not tgl_dari or not tgl_ke:
        return jsonify({"error": "tgl_dari dan tgl_ke wajib diisi"}), 400
    try:
        datetime.date.fromisoformat(tgl_dari)
        datetime.date.fromisoformat(tgl_ke)
    except ValueError:
        return jsonify({"error": "Format tanggal harus YYYY-MM-DD"}), 400

    import logging, hashlib
    logger = logging.getLogger(__name__)
    try:
        buf = render_rekap_penjualan(tgl_dari, tgl_ke, pembeli,
                                     ttd_ganisph_id=ttd_ganisph_id,
                                     ttd_kasie_id=ttd_kasie_id)
    except Exception as exc:
        logger.error("render_rekap_penjualan GAGAL: %s | tgl=%s~%s pembeli=%r",
                     exc, tgl_dari, tgl_ke, pembeli, exc_info=True)
        raise
    logger.info("rekap_xlsx OK: %d bytes sha=%s | tgl=%s~%s pembeli=%r",
                len(buf), hashlib.md5(buf).hexdigest()[:8], tgl_dari, tgl_ke, pembeli)

    safe_pbl = (pembeli or "Semua").replace(" ", "_").replace(".", "").replace("/", "-")[:30]
    tgl_str  = tgl_ke.replace("-", "")
    fname    = f"PUHH_Rekap_Penjualan_{safe_pbl}_{tgl_str}.xlsx"

    return send_file(
        io.BytesIO(buf), as_attachment=True,
        download_name=fname,
        mimetype="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    )

# ── NOMINAL PENJUALAN per CUSTOMER & PO ──────────────────────────────────────

@bp_laporan.route("/nominal-penjualan")
@jwt_required()
def get_nominal_penjualan():
    from services.nominal_penjualan_service import fetch_nominal
    tahun = request.args.get("tahun")
    tahun = int(tahun) if tahun else None
    bulan = request.args.get("bulan")
    bulan = int(bulan) if bulan else None
    return jsonify(fetch_nominal(tahun, bulan))


@bp_laporan.route("/nominal-penjualan/download")
@jwt_required()
def download_nominal_penjualan():
    from services.nominal_penjualan_service import fetch_nominal, build_xlsx
    tahun = request.args.get("tahun")
    tahun = int(tahun) if tahun else None
    bulan = request.args.get("bulan")
    bulan = int(bulan) if bulan else None
    data = fetch_nominal(tahun, bulan)
    buf  = build_xlsx(tahun, bulan, data)
    per  = (f"{tahun}" if tahun else "Semua") + (f"_{bulan:02d}" if (tahun and bulan) else "")
    return send_file(
        io.BytesIO(buf), as_attachment=True,
        download_name=f"PUHH_Nominal_Penjualan_{per}.xlsx",
        mimetype="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    )


# ── REALISASI PENGUKURAN & LHP PER PETAK ─────────────────────────────────────

@bp_laporan.route("/realisasi-petak")
@jwt_required()
def get_realisasi_petak():
    from services.realisasi_petak_service import fetch_realisasi_petak
    tahun = request.args.get("tahun")
    bulan = request.args.get("bulan")
    return jsonify(fetch_realisasi_petak(tahun or None, bulan or None))


@bp_laporan.route("/realisasi-petak/download")
@jwt_required()
def download_realisasi_petak():
    from services.realisasi_petak_service import fetch_realisasi_petak, build_xlsx
    tahun = request.args.get("tahun")
    bulan = request.args.get("bulan")
    data = fetch_realisasi_petak(tahun or None, bulan or None)
    buf  = build_xlsx(data)
    return send_file(
        io.BytesIO(buf), as_attachment=True,
        download_name=f"PUHH_Realisasi_Petak_{data['tahun']}.xlsx",
        mimetype="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    )


# ── SIPASHUT ─────────────────────────────────────────────────────────────────

@bp_laporan.route("/sipashut")
@jwt_required()
def get_sipashut():
    tahun       = int(request.args.get("tahun", datetime.date.today().year))
    bulan_arg   = request.args.get("bulan")
    bulan_akhir = int(bulan_arg) if bulan_arg else None
    if bulan_akhir and not (1 <= bulan_akhir <= 12):
        return jsonify({"error": "Bulan harus 1-12"}), 400
    try:
        return jsonify(hitung_sipashut(tahun, bulan_akhir))
    except Exception as e:
        return jsonify({"error": str(e)}), 500


@bp_laporan.route("/sipashut/download")
@jwt_required()
def download_sipashut():
    tahun       = int(request.args.get("tahun", datetime.date.today().year))
    bulan_arg   = request.args.get("bulan")
    bulan_akhir = int(bulan_arg) if bulan_arg else None
    if bulan_akhir and not (1 <= bulan_akhir <= 12):
        return jsonify({"error": "Bulan harus 1-12"}), 400
    try:
        buf = buat_sipashut_xlsx(tahun, bulan_akhir)
    except Exception as e:
        return jsonify({"error": str(e)}), 500
    suffix = f"_sd_{BULAN_ID[bulan_akhir]}" if bulan_akhir else ""
    return send_file(
        io.BytesIO(buf), as_attachment=True,
        download_name=f"PUHH_SIPASHUT_{tahun}{suffix}.xlsx",
        mimetype="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    )


# ── SIPASHUT - Pelaporan per batang (sudah/belum) + rekap per petak ───────────
# Penanda batang yang sudah masuk laporan Sipashut (t_lapor_sipashut). Input ID
# batang / ID barcode. Rekap per petak menampilkan yang SUDAH dilaporkan saja.

def _lapor_resolve_batang(id_input):
    """Cari batang di t_lhp_batang by id_kayu ATAU id_barcode. Return dict/None."""
    return query("""
        SELECT id_kayu, id_barcode, kelompok_jenis, jenis, kode_blok, petak,
               volume_m3::float AS volume_m3
        FROM t_lhp_batang WHERE id_kayu=%s OR id_barcode=%s LIMIT 1
    """, (id_input, id_input), one=True)


@bp_laporan.route("/sipashut/lapor/resolve", methods=["POST"])
@jwt_required()
def sipashut_lapor_resolve():
    d = request.get_json(silent=True) or {}
    ids = d.get("ids") or []
    if isinstance(ids, str): ids = [ids]
    out, seen = [], set()
    for raw in ids:
        i = str(raw or "").strip()
        if not i or i in seen: continue
        seen.add(i)
        b = _lapor_resolve_batang(i)
        if not b:
            out.append({"input": i, "found": False, "status": None,
                        "pesan": "Tidak ditemukan di LHP"}); continue
        sudah = query("SELECT tanggal_lapor FROM t_lapor_sipashut WHERE id_kayu=%s",
                      (b["id_kayu"],), one=True)
        out.append({"input": i, "found": True,
                    "id_kayu": b["id_kayu"], "id_barcode": b["id_barcode"],
                    "kelompok_jenis": b["kelompok_jenis"], "jenis": b["jenis"],
                    "kode_blok": b["kode_blok"], "petak": b["petak"],
                    "volume_m3": b["volume_m3"],
                    "status": "sudah" if sudah else "belum",
                    "tanggal_lapor": str(sudah["tanggal_lapor"]) if sudah else None})
    return jsonify({"data": out})


@bp_laporan.route("/sipashut/lapor", methods=["GET"])
@jwt_required()
def sipashut_lapor_list():
    blok = request.args.get("kode_blok", ""); q = request.args.get("q", "").strip()
    wheres, params = [], []
    if blok: wheres.append("kode_blok=%s"); params.append(blok)
    if q:
        wheres.append("(id_kayu ILIKE %s OR id_barcode ILIKE %s OR jenis ILIKE %s)")
        params += [f"%{q}%"]*3
    w = ("WHERE " + " AND ".join(wheres)) if wheres else ""
    rows = query(f"""
        SELECT id, id_kayu, id_barcode, kelompok_jenis, jenis, kode_blok, petak,
               volume_m3::float AS volume_m3, tanggal_lapor, keterangan
        FROM t_lapor_sipashut {w}
        ORDER BY tanggal_lapor DESC, id DESC LIMIT 1000
    """, params)
    tot = query(f"""SELECT COUNT(*) n, ROUND(COALESCE(SUM(volume_m3),0)::numeric, 2)::float AS vol
                    FROM t_lapor_sipashut {w}""", params, one=True)
    return jsonify({"data": rows, "total": tot["n"], "total_volume": tot["vol"]})


@bp_laporan.route("/sipashut/lapor", methods=["POST"])
@jwt_required()
@role_required("operator")
def sipashut_lapor_create():
    d = request.get_json(silent=True) or {}
    ids = d.get("ids") or []
    if isinstance(ids, str): ids = [ids]
    tanggal = (d.get("tanggal_lapor") or "").strip() or str(datetime.date.today())
    keterangan = (d.get("keterangan") or "").strip() or None
    from flask_jwt_extended import get_jwt_identity
    user = str(get_jwt_identity())
    tersimpan, dilewati, seen = 0, [], set()
    for raw in ids:
        i = str(raw or "").strip()
        if not i or i in seen: continue
        seen.add(i)
        b = _lapor_resolve_batang(i)
        if not b:
            dilewati.append({"input": i, "alasan": "tidak ditemukan"}); continue
        n = execute("""INSERT INTO t_lapor_sipashut
                       (id_kayu, id_barcode, kelompok_jenis, jenis, kode_blok, petak,
                        volume_m3, tanggal_lapor, keterangan, created_by)
                       VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
                       ON CONFLICT (id_kayu) DO NOTHING""",
                    (b["id_kayu"], b["id_barcode"], b["kelompok_jenis"], b["jenis"],
                     b["kode_blok"], b["petak"], b["volume_m3"], tanggal, keterangan, user))
        if n: tersimpan += 1
        else: dilewati.append({"input": i, "alasan": "sudah dilaporkan"})
    return jsonify({"ok": True, "tersimpan": tersimpan, "dilewati": dilewati})


@bp_laporan.route("/sipashut/lapor/<id_kayu>", methods=["DELETE"])
@jwt_required()
@role_required("operator")
def sipashut_lapor_delete(id_kayu):
    n = execute("DELETE FROM t_lapor_sipashut WHERE id_kayu=%s", (id_kayu,))
    if not n: return jsonify({"error": "Data tidak ditemukan"}), 404
    return jsonify({"ok": True})


@bp_laporan.route("/sipashut/rekap-petak", methods=["GET"])
@jwt_required()
def sipashut_rekap_petak():
    """Rekap batang yang SUDAH dilaporkan per petak: bulan lalu / bulan ini / s.d bulan ini."""
    import calendar
    today = datetime.date.today()
    try:
        tahun = int(request.args.get("tahun") or today.year)
        bulan = int(request.args.get("bulan") or today.month)
    except (TypeError, ValueError):
        tahun, bulan = today.year, today.month
    first = datetime.date(tahun, bulan, 1)
    last  = datetime.date(tahun, bulan, calendar.monthrange(tahun, bulan)[1])
    py, pm = (tahun - 1, 12) if bulan == 1 else (tahun, bulan - 1)
    pfirst = datetime.date(py, pm, 1)
    plast  = datetime.date(py, pm, calendar.monthrange(py, pm)[1])

    rows = query("""
        SELECT COALESCE(kode_blok,'-') AS kode_blok, COALESCE(petak,'-') AS petak,
          COUNT(*) FILTER (WHERE tanggal_lapor BETWEEN %s AND %s)                        AS btg_lalu,
          ROUND(COALESCE(SUM(volume_m3) FILTER (WHERE tanggal_lapor BETWEEN %s AND %s),0)::numeric, 2)::float AS vol_lalu,
          COUNT(*) FILTER (WHERE tanggal_lapor BETWEEN %s AND %s)                        AS btg_ini,
          ROUND(COALESCE(SUM(volume_m3) FILTER (WHERE tanggal_lapor BETWEEN %s AND %s),0)::numeric, 2)::float AS vol_ini,
          COUNT(*) FILTER (WHERE tanggal_lapor <= %s)                                    AS btg_sd,
          ROUND(COALESCE(SUM(volume_m3) FILTER (WHERE tanggal_lapor <= %s),0)::numeric, 2)::float AS vol_sd
        FROM t_lapor_sipashut
        GROUP BY 1, 2
        HAVING COUNT(*) FILTER (WHERE tanggal_lapor <= %s) > 0
        ORDER BY 1, 2
    """, (pfirst, plast, pfirst, plast, first, last, first, last, last, last, last))
    return jsonify({"tahun": tahun, "bulan": bulan, "rows": rows})


# ── SIPASHUT - Luasan per Petak: REALISASI + REKAP ───────────────────────────
# Luas RENCANA di-input sebagai master data (routes/master.py /luas-petak).
# Di sini hanya realisasi (bertanggal) + rekap yang menarik rencana dari master.

@bp_laporan.route("/sipashut/luas-petak/realisasi", methods=["POST"])
@jwt_required()
@role_required("operator")
def luas_realisasi_add():
    """Tambah entri LUAS REALISASI bertanggal untuk sebuah petak."""
    d = request.get_json(silent=True) or {}
    blok  = (d.get("kode_blok") or "").strip()
    petak = (d.get("petak") or "").strip()
    if not blok or not petak:
        return jsonify({"error": "Blok & petak wajib diisi"}), 400
    try:
        luas = float(d.get("luas_ha") or 0)
    except (TypeError, ValueError):
        return jsonify({"error": "Luas realisasi harus angka"}), 400
    if luas <= 0:
        return jsonify({"error": "Luas realisasi harus > 0"}), 400
    tanggal = (d.get("tanggal") or "").strip() or str(datetime.date.today())
    from flask_jwt_extended import get_jwt_identity
    execute("""INSERT INTO t_realisasi_luas_petak
               (kode_blok, petak, tanggal, luas_ha, keterangan, created_by)
               VALUES (%s,%s,%s,%s,%s,%s)""",
            (blok, petak, tanggal, luas, (d.get("keterangan") or "").strip() or None,
             str(get_jwt_identity())))
    return jsonify({"ok": True}), 201


@bp_laporan.route("/sipashut/luas-petak/realisasi", methods=["GET"])
@jwt_required()
def luas_realisasi_list():
    blok  = request.args.get("kode_blok", ""); petak = request.args.get("petak", "")
    wheres, params = [], []
    if blok:  wheres.append("kode_blok=%s");  params.append(blok)
    if petak: wheres.append("petak=%s");       params.append(petak)
    w = ("WHERE " + " AND ".join(wheres)) if wheres else ""
    rows = query(f"""SELECT id, kode_blok, petak, tanggal, luas_ha::float AS luas_ha, keterangan
                     FROM t_realisasi_luas_petak {w}
                     ORDER BY tanggal DESC, id DESC LIMIT 1000""", params)
    return jsonify({"data": rows})


@bp_laporan.route("/sipashut/luas-petak/realisasi/<int:rid>", methods=["DELETE"])
@jwt_required()
@role_required("operator")
def luas_realisasi_delete(rid):
    n = execute("DELETE FROM t_realisasi_luas_petak WHERE id=%s", (rid,))
    if not n: return jsonify({"error": "Tidak ditemukan"}), 404
    return jsonify({"ok": True})


@bp_laporan.route("/sipashut/luas-petak/rekap", methods=["GET"])
@jwt_required()
def luas_petak_rekap():
    """Rekap luas per petak: rencana vs realisasi (bulan lalu/ini/sd) + alert melebihi."""
    import calendar
    today = datetime.date.today()
    try:
        tahun = int(request.args.get("tahun") or today.year)
        bulan = int(request.args.get("bulan") or today.month)
    except (TypeError, ValueError):
        tahun, bulan = today.year, today.month
    first = datetime.date(tahun, bulan, 1)
    last  = datetime.date(tahun, bulan, calendar.monthrange(tahun, bulan)[1])
    py, pm = (tahun - 1, 12) if bulan == 1 else (tahun, bulan - 1)
    pfirst = datetime.date(py, pm, 1)
    plast  = datetime.date(py, pm, calendar.monthrange(py, pm)[1])

    rows = query("""
        WITH real AS (
            SELECT kode_blok, petak,
              ROUND(COALESCE(SUM(luas_ha) FILTER (WHERE tanggal BETWEEN %s AND %s),0)::numeric,4)::float AS r_lalu,
              ROUND(COALESCE(SUM(luas_ha) FILTER (WHERE tanggal BETWEEN %s AND %s),0)::numeric,4)::float AS r_ini,
              ROUND(COALESCE(SUM(luas_ha) FILTER (WHERE tanggal <= %s),0)::numeric,4)::float AS r_sd
            FROM t_realisasi_luas_petak GROUP BY 1,2
        )
        SELECT m.id AS master_id,
               COALESCE(m.kode_blok, r.kode_blok) AS kode_blok,
               COALESCE(m.petak, r.petak)         AS petak,
               COALESCE(m.luas_rencana_ha,0)::float AS luas_rencana,
               COALESCE(r.r_lalu,0) AS r_lalu, COALESCE(r.r_ini,0) AS r_ini,
               COALESCE(r.r_sd,0)   AS r_sd
        FROM m_luas_petak m
        FULL OUTER JOIN real r ON r.kode_blok=m.kode_blok AND r.petak=m.petak
        ORDER BY 2, 3
    """, (pfirst, plast, first, last, last))
    for r in rows:
        r["sisa"] = round((r["luas_rencana"] or 0) - (r["r_sd"] or 0), 4)
        r["melebihi"] = bool(r["luas_rencana"] and r["r_sd"] > r["luas_rencana"] + 1e-9)
    return jsonify({"tahun": tahun, "bulan": bulan, "rows": rows,
                    "jumlah_melebihi": sum(1 for r in rows if r["melebihi"])})


# ── PEMANENAN (LHC vs LHP per blok/petak/jenis) ──────────────────────────────

def _parse_tahun_bulan():
    tahun = request.args.get("tahun") or None
    bulan = request.args.get("bulan") or None
    if tahun:
        try: tahun = int(tahun)
        except ValueError: return None, None, ("Tahun harus angka", 400)
    if bulan:
        try:
            bulan = int(bulan)
            if not (1 <= bulan <= 12):
                return None, None, ("Bulan harus 1-12", 400)
        except ValueError:
            return None, None, ("Bulan harus angka", 400)
    return tahun, bulan, None


@bp_laporan.route("/pemanenan")
@jwt_required()
def get_pemanenan():
    tahun, bulan, err = _parse_tahun_bulan()
    if err: return jsonify({"error": err[0]}), err[1]
    try:
        return jsonify(hitung_pemanenan(tahun, bulan))
    except Exception as e:
        return jsonify({"error": str(e)}), 500


@bp_laporan.route("/pemanenan/download")
@jwt_required()
def download_pemanenan():
    tahun, bulan, err = _parse_tahun_bulan()
    if err: return jsonify({"error": err[0]}), err[1]
    try:
        buf = buat_pemanenan_xlsx(tahun, bulan)
    except Exception as e:
        return jsonify({"error": str(e)}), 500
    suffix = f"_{tahun}" if tahun else ""
    if bulan: suffix += f"_{BULAN_ID[bulan]}"
    return send_file(
        io.BytesIO(buf), as_attachment=True,
        download_name=f"PUHH_Laporan_Pemanenan{suffix}.xlsx",
        mimetype="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    )


# ── REKAP BULANAN (11 sheet: Penjualan + Stok Kayu) ─────────────────────────
@bp_laporan.route("/rekap-bulanan/download")
@jwt_required()
def download_rekap_bulanan():
    bulan  = int(request.args.get("bulan", datetime.date.today().month))
    tahun  = int(request.args.get("tahun", datetime.date.today().year))
    ttd_id = request.args.get("ttd_id") or None
    if not (1 <= bulan <= 12):
        return jsonify({"error": "Bulan harus 1-12"}), 400
    try:
        buf = buat_rekap_bulanan11_xlsx(tahun, bulan, ttd_id=ttd_id)
    except ValueError as e:
        return jsonify({"error": str(e)}), 400
    except Exception as e:
        import traceback
        from flask import current_app
        current_app.logger.error(f"Rekap bulanan error: {traceback.format_exc()}")
        return jsonify({"error": f"Gagal generate rekap: {type(e).__name__}: {e}"}), 500
    fname = f"PUHH_Rekap_Bulanan_{BULAN_ID[bulan]}_{tahun}.xlsx"
    return send_file(
        io.BytesIO(buf), as_attachment=True, download_name=fname,
        mimetype="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    )


@bp_laporan.route("/rekap-bulanan/preview")
@jwt_required()
def preview_rekap_bulanan():
    """Preview isi 11 sheet (JSON) sebelum download — cek data dulu."""
    from openpyxl import load_workbook
    bulan = int(request.args.get("bulan", datetime.date.today().month))
    tahun = int(request.args.get("tahun", datetime.date.today().year))
    ttd_id = request.args.get("ttd_id") or None
    if not (1 <= bulan <= 12):
        return jsonify({"error": "Bulan harus 1-12"}), 400
    try:
        buf = buat_rekap_bulanan11_xlsx(tahun, bulan, ttd_id=ttd_id)
    except Exception as e:
        return jsonify({"error": f"Gagal: {type(e).__name__}: {e}"}), 500
    wb = load_workbook(io.BytesIO(buf), data_only=False)
    sheets = []
    for ws in wb.worksheets:
        sheets.append({"name": ws.title, "rows": _eval_sheet(ws)})
    return jsonify({"tahun": tahun, "bulan": bulan, "sheets": sheets})


import re as _re
from openpyxl.utils import range_boundaries, get_column_letter


def _eval_sheet(ws):
    """Baca 1 sheet jadi 2D list nilai — rumus SUM/+/- di-resolve ke angka."""
    raw = {}   # 'A1' -> value/formula string
    for row in ws.iter_rows():
        for c in row:
            if c.value is not None:
                raw[c.coordinate] = c.value

    memo = {}
    def _num(x):
        try: return float(x)
        except (TypeError, ValueError): return 0.0

    def _cells_in(token):
        token = token.strip()
        if ":" in token:
            c1, r1, c2, r2 = range_boundaries(token)
            return [f"{get_column_letter(col)}{rw}" for rw in range(r1, r2 + 1) for col in range(c1, c2 + 1)]
        return [token]

    def resolve(coord, seen):
        if coord in memo: return memo[coord]
        if coord in seen: return 0.0
        v = raw.get(coord)
        if v is None: return 0.0
        if not (isinstance(v, str) and v.startswith("=")):
            return v
        seen = seen | {coord}
        f = v[1:]
        # SUM(...) -> jumlah cell/range/angka dalam argumen
        m = _re.fullmatch(r"SUM\((.*)\)", f, _re.I)
        if m:
            total = 0.0
            for arg in m.group(1).split(","):
                for cc in _cells_in(arg):
                    total += _num(resolve(cc, seen))
            memo[coord] = round(total, 4); return memo[coord]
        # SUMIF - lewati (biar Excel yang hitung)
        if _re.match(r"SUMIF\(", f, _re.I):
            memo[coord] = None; return None
        # ekspresi cell/angka dgn + dan - (mis. E13+E14, D15-D17, C5+C6)
        if _re.fullmatch(r"[A-Za-z0-9.\s+\-]+", f):
            tokens = _re.findall(r"[+\-]|[A-Za-z]+\d+|\d+\.?\d*", f)
            total, sign = 0.0, 1
            for t in tokens:
                if t == "+": sign = 1
                elif t == "-": sign = -1
                elif _re.fullmatch(r"[A-Za-z]+\d+", t): total += sign * _num(resolve(t, seen))
                else: total += sign * _num(t)
            memo[coord] = round(total, 4); return memo[coord]
        memo[coord] = None; return None

    maxr = ws.max_row; maxc = ws.max_column
    rows = []
    for r in range(1, maxr + 1):
        cells = []
        for c in range(1, maxc + 1):
            coord = f"{get_column_letter(c)}{r}"
            v = raw.get(coord)
            if v is None:
                cells.append("")
            elif isinstance(v, str) and v.startswith("="):
                rv = resolve(coord, set())
                cells.append("" if rv is None else rv)
            else:
                cells.append(v)
        while cells and cells[-1] == "":
            cells.pop()
        rows.append(cells)
    while rows and not rows[-1]:
        rows.pop()
    return rows


# Rekap SKSHHK Download
@bp_laporan.route("/rekap-skshhk/<no_skshhk>/download")
@jwt_required()
def download_rekap_skshhk(no_skshhk):
    rows=query("""SELECT p.id_kayu, p.volume_jual, p.pembeli, p.tanggal_skshhk, p.no_dkb,
               COALESCE(lb.jenis, l.jenis) AS jenis,
               COALESCE(lb.kelompok_jenis, l.kelompok_jenis) AS kelompok_jenis,
               COALESCE(bk.diameter_rata_cm, l.diameter_rata_cm) AS diameter_rata_cm,
               COALESCE(bk.panjang_m, l.panjang_m) AS panjang_m,
               p.volume_jual AS volume_m3
               FROM t_penjualan p
               LEFT JOIN t_lhp_batang l  ON l.id_kayu=p.id_kayu AND p.is_bucking=FALSE
               LEFT JOIN t_bucking bk    ON bk.id_potongan=p.id_kayu AND p.is_bucking=TRUE
               LEFT JOIN t_lhp_batang lb ON lb.id_kayu=bk.id_batang_induk
               WHERE p.no_skshhk=%s ORDER BY p.id""",(no_skshhk,))
    if not rows: return jsonify({"error":"SKSHHK tidak ditemukan"}),404
    buf=render_rekap_skshhk({"no_skshhk":no_skshhk,"pembeli":rows[0]["pembeli"],
                              "tanggal":str(rows[0]["tanggal_skshhk"]),"no_dkb":rows[0]["no_dkb"],
                              "batang":[dict(r) for r in rows]})
    return send_file(io.BytesIO(buf),as_attachment=True,
                     download_name=f"Rekap_{no_skshhk.replace('/','_')}.docx",
                     mimetype="application/vnd.openxmlformats-officedocument.wordprocessingml.document")


# ═══════════════════════════════════════════════════════════
# SASARAN MUTU
# ═══════════════════════════════════════════════════════════
def _build_sasaran_mutu(tahun: str):
    """Bangun semua data perbandingan sasaran mutu. Dipanggil oleh endpoint JSON maupun Excel."""
    where_t, params_t = ["1=1"], []
    where_l, params_l = ["1=1"], []
    where_h, params_h = ["status_baris != 'VOID'"], []
    where_u, params_u = ["1=1"], []
    if tahun:
        where_t.append("EXTRACT(YEAR FROM p.tanggal) = %s");             params_t.append(tahun)
        where_l.append("EXTRACT(YEAR FROM l.tanggal_lhc) = %s");         params_l.append(tahun)
        where_h.append("EXTRACT(YEAR FROM tanggal_lhp) = %s");           params_h.append(tahun)
        where_u.append("EXTRACT(YEAR FROM u.tanggal_pengukuran) = %s");  params_u.append(tahun)

    # ── Penarikan per blok+petak ──────────────────────────────────────
    penarikan = query(f"""
        SELECT p.kode_blok, p.id_petak,
               b.nama_blok,
               SUM(p.jumlah_pohon) AS tarik_pohon,
               ROUND(SUM(p.volume_m3)::numeric, 2) AS tarik_vol
        FROM t_penarikan_kayu p
        LEFT JOIN m_blok_rkt b ON b.kode_blok = p.kode_blok
        WHERE {' AND '.join(where_t)}
        GROUP BY p.kode_blok, p.id_petak, b.nama_blok
        ORDER BY p.kode_blok, p.id_petak
    """, params_t)

    # ── LHC per blok+petak ────────────────────────────────────────────
    lhc = query(f"""
        SELECT l.kode_blok, l.id_petak,
               b.nama_blok, b.luas_ha,
               COUNT(*) AS lhc_pohon,
               ROUND(SUM(l.volume_m3)::numeric, 2) AS lhc_vol
        FROM t_lhc l
        LEFT JOIN m_blok_rkt b ON b.kode_blok = l.kode_blok
        WHERE {' AND '.join(where_l)}
        GROUP BY l.kode_blok, l.id_petak, b.nama_blok, b.luas_ha
        ORDER BY l.kode_blok, l.id_petak
    """, params_l)

    # ── LHP per blok ──────────────────────────────────────────────────
    lhp = query(f"""
        SELECT kode_blok,
               COUNT(*) AS lhp_pohon,
               ROUND(SUM(volume_m3)::numeric, 2) AS lhp_vol
        FROM t_lhp_batang
        WHERE {' AND '.join(where_h)}
        GROUP BY kode_blok
        ORDER BY kode_blok
    """, params_h)

    # ── Pengukuran per blok+petak (perband3 & perband4) ─────────────
    pengukuran_petak = query(f"""
        SELECT u.kode_blok,
               u.petak AS id_petak,
               COUNT(*) AS ukur_batang,
               ROUND(SUM(u.volume_m3)::numeric, 2) AS ukur_vol
        FROM t_lhc_pengukuran u
        WHERE {' AND '.join(where_u)}
        GROUP BY u.kode_blok, u.petak
        ORDER BY u.kode_blok, u.petak
    """, params_u)

    # ── LHP per blok+petak (perband4 & perband5) ─────────────────────
    lhp_petak = query(f"""
        SELECT kode_blok,
               petak AS id_petak,
               COUNT(*) AS lhp_batang,
               ROUND(SUM(volume_m3)::numeric, 2) AS lhp_vol
        FROM t_lhp_batang
        WHERE {' AND '.join(where_h)} AND petak IS NOT NULL
        GROUP BY kode_blok, petak
        ORDER BY kode_blok, petak
    """, params_h)

    # ── Bangun index ──────────────────────────────────────────────────
    tarik_idx   = {(r["kode_blok"], r["id_petak"]): r for r in penarikan}
    lhc_idx     = {(r["kode_blok"], r["id_petak"]): r for r in lhc}
    lhp_idx     = {r["kode_blok"]: r for r in lhp}
    ukur_pt_idx = {(r["kode_blok"], r["id_petak"]): r for r in pengukuran_petak}
    lhp_pt_idx  = {(r["kode_blok"], r["id_petak"]): r for r in lhp_petak}

    all_keys = sorted(set(list(tarik_idx.keys()) + list(lhc_idx.keys())))

    # ── Perbandingan 1: Penarikan vs LHC per blok+petak ──────────────
    perband1 = []
    for key in all_keys:
        blok, petak = key
        t  = tarik_idx.get(key, {})
        l2 = lhc_idx.get(key, {})
        tarik_vol  = float(t.get("tarik_vol") or 0)
        lhc_vol    = float(l2.get("lhc_vol")  or 0)
        tarik_phn  = int(t.get("tarik_pohon") or 0)
        lhc_phn    = int(l2.get("lhc_pohon")  or 0)
        perband1.append({
            "kode_blok":    blok,
            "id_petak":     petak,
            "nama_blok":    l2.get("nama_blok") or t.get("nama_blok") or blok,
            "luas_ha":      l2.get("luas_ha"),
            "lhc_pohon":    lhc_phn,
            "lhc_vol":      lhc_vol,
            "tarik_pohon":  tarik_phn,
            "tarik_vol":    tarik_vol,
            "persen_pohon": round(tarik_phn / lhc_phn * 100, 2) if lhc_phn else None,
            "persen_vol":   round(tarik_vol / lhc_vol * 100, 2) if lhc_vol else None,
        })

    # ── Perbandingan 2: LHC vs LHP per blok ──────────────────────────
    blok_keys2 = sorted(set(r["kode_blok"] for r in lhc) | set(r["kode_blok"] for r in lhp))
    perband2   = []
    for blok in blok_keys2:
        lhc_blok = query("""
            SELECT MAX(b.nama_blok) AS nama_blok,
                   COUNT(*) AS lhc_pohon,
                   ROUND(SUM(l.volume_m3)::numeric, 2) AS lhc_vol
            FROM t_lhc l
            LEFT JOIN m_blok_rkt b ON b.kode_blok = l.kode_blok
            WHERE l.kode_blok = %s
        """ + (" AND EXTRACT(YEAR FROM l.tanggal_lhc) = %s" if tahun else ""),
            ([blok, tahun] if tahun else [blok]), one=True)
        h     = lhp_idx.get(blok, {})
        lhc_v = float(lhc_blok.get("lhc_vol") or 0) if lhc_blok else 0
        lhp_v = float(h.get("lhp_vol") or 0)
        lhc_p = int(lhc_blok.get("lhc_pohon") or 0) if lhc_blok else 0
        lhp_p = int(h.get("lhp_pohon") or 0)
        perband2.append({
            "kode_blok":    blok,
            "nama_blok":    (lhc_blok.get("nama_blok") if lhc_blok else None) or blok,
            "lhc_pohon":    lhc_p,
            "lhc_vol":      lhc_v,
            "lhp_pohon":    lhp_p,
            "lhp_vol":      lhp_v,
            "persen_pohon": round(lhp_p / lhc_p * 100, 2) if lhc_p else None,
            "persen_vol":   round(lhp_v / lhc_v * 100, 2) if lhc_v else None,
        })

    # ── Perbandingan 3: Penarikan vs Pengukuran per blok+petak ──────────
    all_keys3 = sorted(set(tarik_idx.keys()) | set(ukur_pt_idx.keys()))
    perband3  = []
    for key in all_keys3:
        blok, petak = key
        tb = tarik_idx.get(key, {})
        ub = ukur_pt_idx.get(key, {})
        t_phn = int(tb.get("tarik_pohon") or 0)
        t_vol = float(tb.get("tarik_vol") or 0)
        u_btg = int(ub.get("ukur_batang") or 0)
        u_vol = float(ub.get("ukur_vol") or 0)
        nama  = tb.get("nama_blok") or blok
        perband3.append({
            "kode_blok":    blok,
            "id_petak":     petak,
            "nama_blok":    nama,
            "tarik_pohon":  t_phn,
            "tarik_vol":    t_vol,
            "ukur_batang":  u_btg,
            "ukur_vol":     u_vol,
            "persen_pohon": round(u_btg / t_phn * 100, 2) if t_phn else None,
            "persen_vol":   round(u_vol / t_vol * 100, 2) if t_vol else None,
        })

    # ── Perbandingan 4: Pengukuran vs LHP per blok+petak (batang) ──────
    all_keys4 = sorted(set(ukur_pt_idx.keys()) | set(lhp_pt_idx.keys()))
    perband4  = []
    for key in all_keys4:
        blok, petak = key
        ub = ukur_pt_idx.get(key, {})
        hb = lhp_pt_idx.get(key, {})
        u_btg = int(ub.get("ukur_batang") or 0)
        u_vol = float(ub.get("ukur_vol") or 0)
        h_btg = int(hb.get("lhp_batang") or 0)
        h_vol = float(hb.get("lhp_vol") or 0)
        # ambil nama_blok dari LHC index jika ada
        nama = (lhc_idx.get((blok, petak), {}) or {}).get("nama_blok") or blok
        perband4.append({
            "kode_blok":     blok,
            "id_petak":      petak,
            "nama_blok":     nama,
            "ukur_batang":   u_btg,
            "ukur_vol":      u_vol,
            "lhp_batang":    h_btg,
            "lhp_vol":       h_vol,
            "persen_batang": round(h_btg / u_btg * 100, 2) if u_btg else None,
            "persen_vol":    round(h_vol / u_vol * 100, 2) if u_vol else None,
        })

    # ── Perbandingan 5: LHC vs LHP per blok+petak ───────────────────
    all_keys5 = sorted(set(lhc_idx.keys()) | set(lhp_pt_idx.keys()))
    perband5  = []
    for key in all_keys5:
        blok, petak = key
        lc = lhc_idx.get(key, {})
        hb = lhp_pt_idx.get(key, {})
        lhc_phn = int(lc.get("lhc_pohon") or 0)
        lhc_vol = float(lc.get("lhc_vol") or 0)
        lhp_btg = int(hb.get("lhp_batang") or 0)
        lhp_vol = float(hb.get("lhp_vol") or 0)
        perband5.append({
            "kode_blok":    blok,
            "id_petak":     petak,
            "nama_blok":    lc.get("nama_blok") or blok,
            "luas_ha":      lc.get("luas_ha"),
            "lhc_pohon":    lhc_phn,
            "lhc_vol":      lhc_vol,
            "lhp_batang":   lhp_btg,
            "lhp_vol":      lhp_vol,
            "persen_pohon": round(lhp_btg / lhc_phn * 100, 2) if lhc_phn else None,
            "persen_vol":   round(lhp_vol / lhc_vol * 100, 2) if lhc_vol else None,
        })

    return perband1, perband2, perband3, perband4, perband5


@bp_laporan.route("/sasaran-mutu", methods=["GET"])
@jwt_required()
def sasaran_mutu():
    tahun = request.args.get("tahun", "")
    p1, p2, p3, p4, p5 = _build_sasaran_mutu(tahun)
    return jsonify({
        "tahun":    tahun or "semua",
        "perband1": p1,
        "perband2": p2,
        "perband3": p3,
        "perband4": p4,
        "perband5": p5,
    })


@bp_laporan.route("/sasaran-mutu/excel", methods=["GET"])
@jwt_required()
def sasaran_mutu_excel():
    """Export Sasaran Mutu ke Excel - 4 sheet perbandingan."""
    import openpyxl
    from openpyxl.styles import Font, PatternFill, Alignment, Border, Side

    tahun = request.args.get("tahun", "")
    p1, p2, p3, p4, p5 = _build_sasaran_mutu(tahun)
    today = datetime.date.today().strftime("%d-%m-%Y")
    label_tahun = f"Tahun {tahun}" if tahun else "Semua Tahun"

    C_NAV  = PatternFill("solid", fgColor="1E3A5F")
    C_NAV2 = PatternFill("solid", fgColor="2D6A9F")
    C_TOT  = PatternFill("solid", fgColor="E0F2F1")
    C_GRP  = PatternFill("solid", fgColor="F0F7FF")
    thin   = Border(left=Side(style="thin"), right=Side(style="thin"),
                    top=Side(style="thin"),  bottom=Side(style="thin"))
    CTR = Alignment(horizontal="center", vertical="center", wrap_text=True)
    RGT = Alignment(horizontal="right",  vertical="center")
    LFT = Alignment(horizontal="left",   vertical="center")
    FNT_HDR  = lambda bold=True: Font(bold=bold, size=9,  color="FFFFFF", name="DIN Light")
    FNT_DATA = lambda bold=False: Font(bold=bold, size=9, name="DIN Light")
    FNT_TOT  = lambda: Font(bold=True, size=9, name="DIN Light")

    def _pct_color(v):
        if v is None: return "888888"
        if v >= 90:   return "166534"
        if v >= 70:   return "92400E"
        return "991B1B"

    def _nav_row(ws, rn, txt, fill, bold, size, h, height):
        nc = ws.max_column or 1
        end = openpyxl.utils.get_column_letter(nc)
        ws.merge_cells(f"A{rn}:{end}{rn}")
        c = ws.cell(row=rn, column=1, value=txt)
        c.fill = fill; c.alignment = Alignment(horizontal=h, vertical="center")
        c.font = Font(bold=bold, size=size, color="FFFFFF", name="DIN Light")
        ws.row_dimensions[rn].height = height

    def _hdr_cell(ws, row, col, val, height=22):
        c = ws.cell(row=row, column=col, value=val)
        c.fill = C_NAV; c.font = FNT_HDR(); c.alignment = CTR; c.border = thin
        ws.row_dimensions[row].height = height
        return c

    def _tot_row(ws, rn, vals, ncols):
        ws.row_dimensions[rn].height = 16
        for ci, val in enumerate(vals, 1):
            c = ws.cell(row=rn, column=ci, value=val)
            c.fill = C_TOT; c.border = thin; c.font = FNT_TOT()
            c.alignment = CTR if ci == 1 else (RGT if isinstance(val, (int, float)) else LFT)

    def _ket_row(ws, rn, txt, ncols):
        ws.row_dimensions[rn].height = 13
        ws.merge_cells(f"A{rn}:{openpyxl.utils.get_column_letter(ncols)}{rn}")
        c = ws.cell(row=rn, column=1, value=txt)
        c.font = Font(italic=True, size=8, color="444444", name="DIN Light")
        c.alignment = LFT

    wb = openpyxl.Workbook()

    # ════════════════════════════════════════════════════
    # SHEET 1 - Penarikan vs LHC
    # ════════════════════════════════════════════════════
    ws1 = wb.active
    ws1.title = "1. Penarikan vs LHC"
    ws1.sheet_view.showGridLines = False
    cols1 = ["Blok RKT","Petak","Luas (ha)","Pohon LHC","Vol LHC (m³)",
             "Pohon Penarikan","Vol Penarikan (m³)","% Pohon","% Volume"]
    widths1 = [30,10,10,12,14,16,18,10,10]
    for ci, w in enumerate(widths1, 1):
        ws1.column_dimensions[openpyxl.utils.get_column_letter(ci)].width = w
    _nav_row(ws1, 1, "PT. ITCI KARTIKA UTAMA", C_NAV, True, 12, "center", 22)
    _nav_row(ws1, 2, "SASARAN MUTU - PENARIKAN KAYU vs LHC (CRUISING)", C_NAV, True, 11, "center", 18)
    _nav_row(ws1, 3, label_tahun, C_NAV2, False, 9, "left", 13)
    _nav_row(ws1, 4, f"Cetak: {today}", C_NAV2, False, 9, "right", 13)
    for ci, (h, w) in enumerate(zip(cols1, widths1), 1):
        _hdr_cell(ws1, 5, ci, h)
    ws1.freeze_panes = "A6"
    rn = 6
    tot = dict(lhc_phn=0, lhc_vol=0.0, t_phn=0, t_vol=0.0)
    for r in p1:
        ws1.row_dimensions[rn].height = 14
        pct_phn = r["persen_pohon"]
        pct_vol = r["persen_vol"]
        vals = [r["nama_blok"], r["id_petak"],
                float(r["luas_ha"]) if r["luas_ha"] else None,
                r["lhc_pohon"],  round(float(r["lhc_vol"] or 0), 2),
                r["tarik_pohon"], round(float(r["tarik_vol"] or 0), 2),
                float(pct_phn) if pct_phn is not None else None,
                float(pct_vol) if pct_vol is not None else None]
        for ci, val in enumerate(vals, 1):
            c = ws1.cell(row=rn, column=ci, value=val)
            c.border = thin; c.font = FNT_DATA()
            c.alignment = RGT if ci in (3,4,5,6,7,8,9) else LFT
            if ci in (3,5,7): c.number_format = '#,##0.00'
            if ci in (8,9):
                c.number_format = '#,##0.00"%"'
                fc = _pct_color(val)
                c.font = Font(bold=True, size=9, color=fc, name="DIN Light")
        tot["lhc_phn"] += r["lhc_pohon"] or 0
        tot["lhc_vol"] += float(r["lhc_vol"] or 0)
        tot["t_phn"]   += r["tarik_pohon"] or 0
        tot["t_vol"]   += float(r["tarik_vol"] or 0)
        rn += 1
    pp = round(tot["t_phn"] / tot["lhc_phn"] * 100, 2) if tot["lhc_phn"] else None
    pv = round(tot["t_vol"] / tot["lhc_vol"] * 100, 2) if tot["lhc_vol"] else None
    _tot_row(ws1, rn, ["TOTAL", "", None, tot["lhc_phn"], round(tot["lhc_vol"],2),
                        tot["t_phn"], round(tot["t_vol"],2), pp, pv], 9)
    for ci in (8, 9):
        c = ws1.cell(row=rn, column=ci)
        c.number_format = '#,##0.00"%"'
        fc = _pct_color(c.value)
        c.font = Font(bold=True, size=9, color=fc, name="DIN Light")
    rn += 2
    kets1 = [
        "Keterangan:",
        "• LHC (Cruising): Data inventarisasi/sensus pohon di lapangan sebelum penebangan.",
        "• Penarikan Kayu: Realisasi penarikan/ekstraksi kayu dari petak LHC ke TPn.",
        "• % Realisasi: Persentase volume/jumlah pohon yang berhasil ditarik terhadap potensi LHC.",
        "• ≥ 90%: Baik (hijau)   |   70-89%: Cukup (oranye)   |   < 70%: Kurang (merah)",
    ]
    for k in kets1:
        _ket_row(ws1, rn, k, 9); rn += 1

    # ════════════════════════════════════════════════════
    # SHEET 2 - LHC vs LHP
    # ════════════════════════════════════════════════════
    ws2 = wb.create_sheet("2. LHC vs LHP")
    ws2.sheet_view.showGridLines = False
    cols2   = ["Blok RKT","Pohon LHC","Vol LHC (m³)","Pohon LHP","Vol LHP (m³)","% Pohon","% Volume"]
    widths2 = [30,12,14,12,14,10,10]
    for ci, w in enumerate(widths2, 1):
        ws2.column_dimensions[openpyxl.utils.get_column_letter(ci)].width = w
    _nav_row(ws2, 1, "PT. ITCI KARTIKA UTAMA", C_NAV, True, 12, "center", 22)
    _nav_row(ws2, 2, "SASARAN MUTU - LHC (CRUISING) vs LHP (PRODUKSI)", C_NAV, True, 11, "center", 18)
    _nav_row(ws2, 3, label_tahun, C_NAV2, False, 9, "left", 13)
    _nav_row(ws2, 4, f"Cetak: {today}", C_NAV2, False, 9, "right", 13)
    for ci, h in enumerate(cols2, 1):
        _hdr_cell(ws2, 5, ci, h)
    ws2.freeze_panes = "A6"
    rn = 6
    tot2 = dict(lhc_phn=0, lhc_vol=0.0, lhp_phn=0, lhp_vol=0.0)
    for r in p2:
        ws2.row_dimensions[rn].height = 14
        pct_phn = r["persen_pohon"]; pct_vol = r["persen_vol"]
        vals = [r["nama_blok"],
                r["lhc_pohon"], round(float(r["lhc_vol"] or 0), 2),
                r["lhp_pohon"], round(float(r["lhp_vol"] or 0), 2),
                float(pct_phn) if pct_phn is not None else None,
                float(pct_vol) if pct_vol is not None else None]
        for ci, val in enumerate(vals, 1):
            c = ws2.cell(row=rn, column=ci, value=val)
            c.border = thin; c.font = FNT_DATA()
            c.alignment = RGT if ci > 1 else LFT
            if ci in (3,5): c.number_format = '#,##0.00'
            if ci in (6,7):
                c.number_format = '#,##0.00"%"'
                fc = _pct_color(val)
                c.font = Font(bold=True, size=9, color=fc, name="DIN Light")
        tot2["lhc_phn"] += r["lhc_pohon"] or 0
        tot2["lhc_vol"] += float(r["lhc_vol"] or 0)
        tot2["lhp_phn"] += r["lhp_pohon"] or 0
        tot2["lhp_vol"] += float(r["lhp_vol"] or 0)
        rn += 1
    pp2 = round(tot2["lhp_phn"] / tot2["lhc_phn"] * 100, 2) if tot2["lhc_phn"] else None
    pv2 = round(tot2["lhp_vol"] / tot2["lhc_vol"] * 100, 2) if tot2["lhc_vol"] else None
    _tot_row(ws2, rn, ["TOTAL", tot2["lhc_phn"], round(tot2["lhc_vol"],2),
                        tot2["lhp_phn"], round(tot2["lhp_vol"],2), pp2, pv2], 7)
    for ci in (6, 7):
        c = ws2.cell(row=rn, column=ci)
        c.number_format = '#,##0.00"%"'
        fc = _pct_color(c.value)
        c.font = Font(bold=True, size=9, color=fc, name="DIN Light")
    rn += 2
    kets2 = [
        "Keterangan:",
        "• LHC (Cruising): Data inventarisasi pohon di lapangan.",
        "• LHP (Produksi): Laporan Hasil Penebangan yang telah diterbitkan.",
        "• % Realisasi: Persentase volume/pohon LHP terhadap LHC (target realisasi produksi).",
        "• ≥ 90%: Baik (hijau)   |   70-89%: Cukup (oranye)   |   < 70%: Kurang (merah)",
    ]
    for k in kets2:
        _ket_row(ws2, rn, k, 7); rn += 1

    # ════════════════════════════════════════════════════
    # SHEET 3 - Penarikan vs Pengukuran (per blok+petak)
    # ════════════════════════════════════════════════════
    ws3 = wb.create_sheet("3. Penarikan vs Pengukuran")
    ws3.sheet_view.showGridLines = False
    cols3   = ["Blok RKT","Petak","Pohon Penarikan","Vol Penarikan (m³)",
               "Batang Pengukuran","Vol Pengukuran (m³)","% Batang/Pohon","% Volume"]
    widths3 = [30,10,14,18,16,18,14,10]
    for ci, w in enumerate(widths3, 1):
        ws3.column_dimensions[openpyxl.utils.get_column_letter(ci)].width = w
    _nav_row(ws3, 1, "PT. ITCI KARTIKA UTAMA", C_NAV, True, 12, "center", 22)
    _nav_row(ws3, 2, "SASARAN MUTU - PENARIKAN KAYU vs PENGUKURAN (Per Petak)", C_NAV, True, 11, "center", 18)
    _nav_row(ws3, 3, label_tahun, C_NAV2, False, 9, "left", 13)
    _nav_row(ws3, 4, f"Cetak: {today}", C_NAV2, False, 9, "right", 13)
    for ci, h in enumerate(cols3, 1):
        _hdr_cell(ws3, 5, ci, h)
    ws3.freeze_panes = "A6"
    rn = 6
    tot3 = dict(t_phn=0, t_vol=0.0, u_btg=0, u_vol=0.0)
    for r in p3:
        ws3.row_dimensions[rn].height = 14
        pct_phn = r["persen_pohon"]; pct_vol = r["persen_vol"]
        vals = [r["nama_blok"], r["id_petak"],
                r["tarik_pohon"],  round(float(r["tarik_vol"]  or 0), 2),
                r["ukur_batang"],  round(float(r["ukur_vol"]   or 0), 2),
                float(pct_phn) if pct_phn is not None else None,
                float(pct_vol) if pct_vol is not None else None]
        for ci, val in enumerate(vals, 1):
            c = ws3.cell(row=rn, column=ci, value=val)
            c.border = thin; c.font = FNT_DATA()
            c.alignment = CTR if ci == 2 else (RGT if ci > 2 else LFT)
            if ci in (4, 6): c.number_format = '#,##0.00'
            if ci in (7, 8):
                c.number_format = '#,##0.00"%"'
                c.font = Font(bold=True, size=9, color=_pct_color(val), name="DIN Light")
        tot3["t_phn"] += r["tarik_pohon"] or 0
        tot3["t_vol"] += float(r["tarik_vol"] or 0)
        tot3["u_btg"] += r["ukur_batang"] or 0
        tot3["u_vol"] += float(r["ukur_vol"] or 0)
        rn += 1
    pp3 = round(tot3["u_btg"] / tot3["t_phn"] * 100, 2) if tot3["t_phn"] else None
    pv3 = round(tot3["u_vol"] / tot3["t_vol"] * 100, 2) if tot3["t_vol"] else None
    _tot_row(ws3, rn, ["TOTAL", "", tot3["t_phn"], round(tot3["t_vol"],2),
                        tot3["u_btg"], round(tot3["u_vol"],2), pp3, pv3], 8)
    for ci in (7, 8):
        c = ws3.cell(row=rn, column=ci)
        c.number_format = '#,##0.00"%"'
        c.font = Font(bold=True, size=9, color=_pct_color(c.value), name="DIN Light")
    rn += 2
    kets3 = [
        "Keterangan:",
        "• Penarikan Kayu: Realisasi ekstraksi/penarikan kayu dari petak ke TPn (satuan: pohon).",
        "• Pengukuran: Batang kayu yang telah diukur per petak setelah penarikan.",
        "• % Batang/Pohon: Persentase batang terukur terhadap pohon yang ditarik.",
        "• % Volume: Persentase volume terukur terhadap volume yang ditarik.",
        "• ≥ 90%: Baik (hijau)   |   70-89%: Cukup (oranye)   |   < 70%: Kurang (merah)",
    ]
    for k in kets3:
        _ket_row(ws3, rn, k, 8); rn += 1

    # ════════════════════════════════════════════════════
    # SHEET 4 - Pengukuran vs LHP (per petak)
    # ════════════════════════════════════════════════════
    ws4 = wb.create_sheet("4. Pengukuran vs LHP")
    ws4.sheet_view.showGridLines = False
    cols4   = ["Blok RKT","Petak","Batang Pengukuran","Vol Pengukuran (m³)",
               "Batang LHP","Vol LHP (m³)","% Batang","% Volume"]
    widths4 = [30,10,16,18,12,14,10,10]
    for ci, w in enumerate(widths4, 1):
        ws4.column_dimensions[openpyxl.utils.get_column_letter(ci)].width = w
    _nav_row(ws4, 1, "PT. ITCI KARTIKA UTAMA", C_NAV, True, 12, "center", 22)
    _nav_row(ws4, 2, "SASARAN MUTU - PENGUKURAN vs LHP (PRODUKSI) - Per Petak", C_NAV, True, 11, "center", 18)
    _nav_row(ws4, 3, label_tahun, C_NAV2, False, 9, "left", 13)
    _nav_row(ws4, 4, f"Cetak: {today}", C_NAV2, False, 9, "right", 13)
    for ci, h in enumerate(cols4, 1):
        _hdr_cell(ws4, 5, ci, h)
    ws4.freeze_panes = "A6"
    rn = 6
    tot4 = dict(u_btg=0, u_vol=0.0, h_btg=0, h_vol=0.0)
    for r in p4:
        ws4.row_dimensions[rn].height = 14
        pct_btg = r["persen_batang"]; pct_vol = r["persen_vol"]
        vals = [r["nama_blok"], r["id_petak"],
                r["ukur_batang"],  round(float(r["ukur_vol"]  or 0), 2),
                r["lhp_batang"],   round(float(r["lhp_vol"]   or 0), 2),
                float(pct_btg) if pct_btg is not None else None,
                float(pct_vol) if pct_vol is not None else None]
        for ci, val in enumerate(vals, 1):
            c = ws4.cell(row=rn, column=ci, value=val)
            c.border = thin; c.font = FNT_DATA()
            c.alignment = CTR if ci == 2 else (RGT if ci > 2 else LFT)
            if ci in (4, 6): c.number_format = '#,##0.00'
            if ci in (7, 8):
                c.number_format = '#,##0.00"%"'
                c.font = Font(bold=True, size=9, color=_pct_color(val), name="DIN Light")
        tot4["u_btg"] += r["ukur_batang"] or 0
        tot4["u_vol"] += float(r["ukur_vol"] or 0)
        tot4["h_btg"] += r["lhp_batang"] or 0
        tot4["h_vol"] += float(r["lhp_vol"] or 0)
        rn += 1
    pp4 = round(tot4["h_btg"] / tot4["u_btg"] * 100, 2) if tot4["u_btg"] else None
    pv4 = round(tot4["h_vol"] / tot4["u_vol"] * 100, 2) if tot4["u_vol"] else None
    _tot_row(ws4, rn, ["TOTAL", "", tot4["u_btg"], round(tot4["u_vol"],2),
                        tot4["h_btg"], round(tot4["h_vol"],2), pp4, pv4], 8)
    for ci in (7, 8):
        c = ws4.cell(row=rn, column=ci)
        c.number_format = '#,##0.00"%"'
        c.font = Font(bold=True, size=9, color=_pct_color(c.value), name="DIN Light")
    rn += 2
    kets4 = [
        "Keterangan:",
        "• Pengukuran: Jumlah batang yang telah diukur per petak setelah penarikan.",
        "• LHP (Produksi): Jumlah batang dalam Laporan Hasil Penebangan per petak.",
        "• % Batang: Persentase batang LHP terhadap batang terukur per petak.",
        "• % Volume: Persentase volume LHP terhadap volume terukur per petak.",
        "• ≥ 90%: Baik (hijau)   |   70-89%: Cukup (oranye)   |   < 70%: Kurang (merah)",
    ]
    for k in kets4:
        _ket_row(ws4, rn, k, 8); rn += 1

    # ════════════════════════════════════════════════════
    # SHEET 5 - LHC vs LHP per petak
    # ════════════════════════════════════════════════════
    ws5 = wb.create_sheet("5. LHC vs LHP Per Petak")
    ws5.sheet_view.showGridLines = False
    cols5   = ["Blok RKT","Petak","Luas (ha)","Pohon LHC","Vol LHC (m³)",
               "Batang LHP","Vol LHP (m³)","% Pohon/Batang","% Volume"]
    widths5 = [30,10,10,12,14,12,14,14,10]
    for ci, w in enumerate(widths5, 1):
        ws5.column_dimensions[openpyxl.utils.get_column_letter(ci)].width = w
    _nav_row(ws5, 1, "PT. ITCI KARTIKA UTAMA", C_NAV, True, 12, "center", 22)
    _nav_row(ws5, 2, "SASARAN MUTU - LHC (CRUISING) vs LHP (PRODUKSI) - Per Petak", C_NAV, True, 11, "center", 18)
    _nav_row(ws5, 3, label_tahun, C_NAV2, False, 9, "left", 13)
    _nav_row(ws5, 4, f"Cetak: {today}", C_NAV2, False, 9, "right", 13)
    for ci, h in enumerate(cols5, 1):
        _hdr_cell(ws5, 5, ci, h)
    ws5.freeze_panes = "A6"
    rn = 6
    tot5 = dict(lhc_phn=0, lhc_vol=0.0, lhp_btg=0, lhp_vol=0.0)
    for r in p5:
        ws5.row_dimensions[rn].height = 14
        pct_phn = r["persen_pohon"]; pct_vol = r["persen_vol"]
        vals = [r["nama_blok"], r["id_petak"],
                float(r["luas_ha"]) if r["luas_ha"] else None,
                r["lhc_pohon"],  round(float(r["lhc_vol"] or 0), 2),
                r["lhp_batang"], round(float(r["lhp_vol"] or 0), 2),
                float(pct_phn) if pct_phn is not None else None,
                float(pct_vol) if pct_vol is not None else None]
        for ci, val in enumerate(vals, 1):
            c = ws5.cell(row=rn, column=ci, value=val)
            c.border = thin; c.font = FNT_DATA()
            c.alignment = CTR if ci == 2 else (RGT if ci > 2 else LFT)
            if ci in (3, 5, 7): c.number_format = '#,##0.00'
            if ci in (8, 9):
                c.number_format = '#,##0.00"%"'
                c.font = Font(bold=True, size=9, color=_pct_color(val), name="DIN Light")
        tot5["lhc_phn"] += r["lhc_pohon"] or 0
        tot5["lhc_vol"] += float(r["lhc_vol"] or 0)
        tot5["lhp_btg"] += r["lhp_batang"] or 0
        tot5["lhp_vol"] += float(r["lhp_vol"] or 0)
        rn += 1
    pp5 = round(tot5["lhp_btg"] / tot5["lhc_phn"] * 100, 2) if tot5["lhc_phn"] else None
    pv5 = round(tot5["lhp_vol"] / tot5["lhc_vol"] * 100, 2) if tot5["lhc_vol"] else None
    _tot_row(ws5, rn, ["TOTAL", "", None, tot5["lhc_phn"], round(tot5["lhc_vol"],2),
                        tot5["lhp_btg"], round(tot5["lhp_vol"],2), pp5, pv5], 9)
    for ci in (8, 9):
        c = ws5.cell(row=rn, column=ci)
        c.number_format = '#,##0.00"%"'
        c.font = Font(bold=True, size=9, color=_pct_color(c.value), name="DIN Light")
    rn += 2
    kets5 = [
        "Keterangan:",
        "• LHC (Cruising): Data inventarisasi/sensus pohon di lapangan per petak, sebelum penebangan.",
        "• LHP (Produksi): Laporan Hasil Penebangan per petak yang telah diterbitkan (satuan: batang).",
        "• % Pohon/Batang: Persentase batang LHP terhadap pohon LHC per petak.",
        "• % Volume: Persentase volume LHP terhadap volume LHC per petak.",
        "• ≥ 90%: Baik (hijau)   |   70-89%: Cukup (oranye)   |   < 70%: Kurang (merah)",
    ]
    for k in kets5:
        _ket_row(ws5, rn, k, 9); rn += 1

    # ════════════════════════════════════════════════════
    # SHEET 6 - Pengukuran vs LHP (Bulanan)
    # ════════════════════════════════════════════════════
    where_um = ["1=1"]; params_um = []
    where_hm = ["status_baris != 'VOID'"]; params_hm = []
    if tahun:
        where_um.append("EXTRACT(YEAR FROM tanggal_pengukuran) = %s"); params_um.append(tahun)
        where_hm.append("EXTRACT(YEAR FROM tanggal_lhp) = %s");        params_hm.append(tahun)

    ukur_monthly = query(f"""
        SELECT kode_blok, petak AS id_petak,
               EXTRACT(MONTH FROM tanggal_pengukuran)::int AS bulan,
               COUNT(*) AS ukur_batang,
               ROUND(SUM(volume_m3)::numeric, 2) AS ukur_vol
        FROM t_lhc_pengukuran
        WHERE {' AND '.join(where_um)} AND tanggal_pengukuran IS NOT NULL
        GROUP BY kode_blok, petak, bulan
    """, params_um) or []

    lhp_monthly = query(f"""
        SELECT kode_blok, petak AS id_petak,
               EXTRACT(MONTH FROM tanggal_lhp)::int AS bulan,
               COUNT(*) AS lhp_batang,
               ROUND(SUM(volume_m3)::numeric, 2) AS lhp_vol
        FROM t_lhp_batang
        WHERE {' AND '.join(where_hm)} AND tanggal_lhp IS NOT NULL AND petak IS NOT NULL
        GROUP BY kode_blok, petak, bulan
    """, params_hm) or []

    active_months = sorted(set(
        [r["bulan"] for r in ukur_monthly] + [r["bulan"] for r in lhp_monthly]
    ))
    BULAN_ID = {1:"Jan",2:"Feb",3:"Mar",4:"Apr",5:"Mei",6:"Jun",
                7:"Jul",8:"Agu",9:"Sep",10:"Okt",11:"Nov",12:"Des"}

    ukur_m_idx = {(r["kode_blok"], r["id_petak"], r["bulan"]): r for r in ukur_monthly}
    lhp_m_idx  = {(r["kode_blok"], r["id_petak"], r["bulan"]): r for r in lhp_monthly}
    all_keys6  = sorted(set(
        [(r["kode_blok"], r["id_petak"]) for r in ukur_monthly] +
        [(r["kode_blok"], r["id_petak"]) for r in lhp_monthly]
    ))

    ws6 = wb.create_sheet("6. Pengukuran vs LHP Bulanan")
    ws6.sheet_view.showGridLines = False

    N_FIXED = 2; N_SUB = 6
    SUB_HDRS = ["Ukur Btg", "Ukur Vol", "LHP Btg", "LHP Vol", "% Btg", "% Vol"]
    total_cols6 = N_FIXED + len(active_months) * N_SUB + N_SUB

    ws6.column_dimensions[openpyxl.utils.get_column_letter(1)].width = 30
    ws6.column_dimensions[openpyxl.utils.get_column_letter(2)].width = 10
    for i in range(len(active_months)):
        for j in range(N_SUB):
            ws6.column_dimensions[openpyxl.utils.get_column_letter(N_FIXED + i*N_SUB + j + 1)].width = 10
    for j in range(N_SUB):
        ws6.column_dimensions[openpyxl.utils.get_column_letter(N_FIXED + len(active_months)*N_SUB + j + 1)].width = 11

    _nav_row(ws6, 1, "PT. ITCI KARTIKA UTAMA", C_NAV, True, 12, "center", 22)
    _nav_row(ws6, 2, "SASARAN MUTU - PENGUKURAN vs LHP BULANAN (Per Petak)", C_NAV, True, 11, "center", 18)
    _nav_row(ws6, 3, label_tahun, C_NAV2, False, 9, "left", 13)
    _nav_row(ws6, 4, f"Cetak: {today}", C_NAV2, False, 9, "right", 13)
    ws6.row_dimensions[5].height = 18
    ws6.row_dimensions[6].height = 22

    # Row 5 fixed headers (span rows 5-6)
    for col, lbl in [(1,"Blok RKT"), (2,"Petak")]:
        cl = openpyxl.utils.get_column_letter(col)
        ws6.merge_cells(f"{cl}5:{cl}6")
        c = ws6.cell(row=5, column=col, value=lbl)
        c.fill = C_NAV; c.font = FNT_HDR(); c.alignment = CTR; c.border = thin

    # Row 5 month merged headers + row 6 sub-headers
    for i, m in enumerate(active_months):
        base = N_FIXED + i * N_SUB + 1
        cl_s = openpyxl.utils.get_column_letter(base)
        cl_e = openpyxl.utils.get_column_letter(base + N_SUB - 1)
        ws6.merge_cells(f"{cl_s}5:{cl_e}5")
        c = ws6.cell(row=5, column=base, value=BULAN_ID[m])
        c.fill = C_NAV; c.font = FNT_HDR(); c.alignment = CTR; c.border = thin
        for j, sh in enumerate(SUB_HDRS):
            c2 = ws6.cell(row=6, column=base+j, value=sh)
            c2.fill = C_NAV2; c2.font = FNT_HDR(); c2.alignment = CTR; c2.border = thin

    # Row 5 TOTAL merged + row 6 sub-headers
    base_tot6 = N_FIXED + len(active_months) * N_SUB + 1
    cl_s = openpyxl.utils.get_column_letter(base_tot6)
    cl_e = openpyxl.utils.get_column_letter(base_tot6 + N_SUB - 1)
    ws6.merge_cells(f"{cl_s}5:{cl_e}5")
    ct = ws6.cell(row=5, column=base_tot6, value="TOTAL")
    ct.fill = C_TOT; ct.font = Font(bold=True, size=9, color="1E3A5F", name="DIN Light")
    ct.alignment = CTR; ct.border = thin
    for j, sh in enumerate(SUB_HDRS):
        c2 = ws6.cell(row=6, column=base_tot6+j, value=sh)
        c2.fill = C_TOT; c2.font = Font(bold=True, size=9, color="1E3A5F", name="DIN Light")
        c2.alignment = CTR; c2.border = thin

    ws6.freeze_panes = "C7"
    rn6 = 7
    gt6 = dict(u_btg=0, u_vol=0.0, h_btg=0, h_vol=0.0)

    for blok, petak in all_keys6:
        blok_v = blok or ""  # blok ditulis utuh sesuai Master Blok RKT
        ws6.row_dimensions[rn6].height = 14
        for col, val, aln in [(1, blok_v, LFT), (2, petak, CTR)]:
            c = ws6.cell(row=rn6, column=col, value=val)
            c.border = thin; c.font = FNT_DATA(); c.alignment = aln

        row_u_btg = 0; row_u_vol = 0.0; row_h_btg = 0; row_h_vol = 0.0
        for i, m in enumerate(active_months):
            base = N_FIXED + i * N_SUB + 1
            uk = ukur_m_idx.get((blok, petak, m), {})
            lh = lhp_m_idx.get((blok, petak, m), {})
            u_btg = int(uk.get("ukur_batang") or 0)
            u_vol = float(uk.get("ukur_vol") or 0)
            h_btg = int(lh.get("lhp_batang") or 0)
            h_vol = float(lh.get("lhp_vol") or 0)
            pct_btg = round(h_btg / u_btg * 100, 2) if u_btg else None
            pct_vol = round(h_vol / u_vol * 100, 2) if u_vol else None
            for j, val in enumerate([u_btg or None, round(u_vol,2) if u_vol else None,
                                      h_btg or None, round(h_vol,2) if h_vol else None,
                                      pct_btg, pct_vol]):
                c = ws6.cell(row=rn6, column=base+j, value=val)
                c.border = thin; c.font = FNT_DATA(); c.alignment = RGT
                if j in (1, 3): c.number_format = '#,##0.00'
                if j in (4, 5) and val is not None:
                    c.number_format = '#,##0.00"%"'
                    c.font = Font(bold=True, size=9, color=_pct_color(val), name="DIN Light")
            row_u_btg += u_btg; row_u_vol += u_vol
            row_h_btg += h_btg; row_h_vol += h_vol

        rt_pct_btg = round(row_h_btg / row_u_btg * 100, 2) if row_u_btg else None
        rt_pct_vol = round(row_h_vol / row_u_vol * 100, 2) if row_u_vol else None
        for j, val in enumerate([row_u_btg or None, round(row_u_vol,2) if row_u_vol else None,
                                  row_h_btg or None, round(row_h_vol,2) if row_h_vol else None,
                                  rt_pct_btg, rt_pct_vol]):
            c = ws6.cell(row=rn6, column=base_tot6+j, value=val)
            c.fill = PatternFill("solid", fgColor="F0F7FF")
            c.border = thin; c.font = Font(bold=True, size=9, name="DIN Light"); c.alignment = RGT
            if j in (1, 3): c.number_format = '#,##0.00'
            if j in (4, 5) and val is not None:
                c.number_format = '#,##0.00"%"'
                c.font = Font(bold=True, size=9, color=_pct_color(val), name="DIN Light")

        gt6["u_btg"] += row_u_btg; gt6["u_vol"] += row_u_vol
        gt6["h_btg"] += row_h_btg; gt6["h_vol"] += row_h_vol
        rn6 += 1

    # Grand total row
    ws6.row_dimensions[rn6].height = 16
    for col in range(1, total_cols6 + 1):
        ws6.cell(row=rn6, column=col).fill = C_TOT
        ws6.cell(row=rn6, column=col).border = thin
    ws6.cell(row=rn6, column=1, value="TOTAL").font = Font(bold=True, size=9, name="DIN Light")
    ws6.cell(row=rn6, column=1).alignment = CTR

    for i, m in enumerate(active_months):
        base = N_FIXED + i * N_SUB + 1
        m_u_btg = sum(int((ukur_m_idx.get((b,p,m)) or {}).get("ukur_batang") or 0) for b,p in all_keys6)
        m_u_vol = sum(float((ukur_m_idx.get((b,p,m)) or {}).get("ukur_vol") or 0) for b,p in all_keys6)
        m_h_btg = sum(int((lhp_m_idx.get((b,p,m)) or {}).get("lhp_batang") or 0) for b,p in all_keys6)
        m_h_vol = sum(float((lhp_m_idx.get((b,p,m)) or {}).get("lhp_vol") or 0) for b,p in all_keys6)
        m_pct_btg = round(m_h_btg / m_u_btg * 100, 2) if m_u_btg else None
        m_pct_vol = round(m_h_vol / m_u_vol * 100, 2) if m_u_vol else None
        for j, val in enumerate([m_u_btg or None, round(m_u_vol,2) if m_u_vol else None,
                                  m_h_btg or None, round(m_h_vol,2) if m_h_vol else None,
                                  m_pct_btg, m_pct_vol]):
            c = ws6.cell(row=rn6, column=base+j, value=val)
            c.fill = C_TOT; c.border = thin; c.font = FNT_TOT(); c.alignment = RGT
            if j in (1, 3): c.number_format = '#,##0.00'
            if j in (4, 5) and val is not None:
                c.number_format = '#,##0.00"%"'
                c.font = Font(bold=True, size=9, color=_pct_color(val), name="DIN Light")

    gt_pct_btg = round(gt6["h_btg"] / gt6["u_btg"] * 100, 2) if gt6["u_btg"] else None
    gt_pct_vol = round(gt6["h_vol"] / gt6["u_vol"] * 100, 2) if gt6["u_vol"] else None
    for j, val in enumerate([gt6["u_btg"] or None, round(gt6["u_vol"],2) if gt6["u_vol"] else None,
                              gt6["h_btg"] or None, round(gt6["h_vol"],2) if gt6["h_vol"] else None,
                              gt_pct_btg, gt_pct_vol]):
        c = ws6.cell(row=rn6, column=base_tot6+j, value=val)
        c.fill = C_TOT; c.border = thin; c.font = FNT_TOT(); c.alignment = RGT
        if j in (1, 3): c.number_format = '#,##0.00'
        if j in (4, 5) and val is not None:
            c.number_format = '#,##0.00"%"'
            c.font = Font(bold=True, size=9, color=_pct_color(val), name="DIN Light")

    buf = io.BytesIO()
    wb.save(buf); buf.seek(0)
    fname = f"PUHH_Sasaran_Mutu_{tahun or 'Semua'}_{datetime.date.today().strftime('%Y%m%d')}.xlsx"
    return send_file(buf,
                     mimetype="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                     as_attachment=True, download_name=fname)
