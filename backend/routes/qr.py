"""
routes/qr.py - Modul QR & Scan TPK SIPUHH v2
Endpoints:
  GET  /api/qr/generate/<id_kayu>    - generate QR code PNG/base64
  POST /api/qr/generate-batch        - generate banyak QR sekaligus
  POST /api/qr/scan                  - proses scan (MASUK/KELUAR)
  GET  /api/qr/riwayat               - riwayat scan dengan filter
  GET  /api/qr/riwayat/<id_kayu>     - riwayat per batang
  GET  /api/qr/wa-config             - baca konfigurasi WA
  PUT  /api/qr/wa-config             - simpan/update konfigurasi WA
  POST /api/qr/wa-test               - kirim pesan WA test
  POST /api/qr/batch-pending         - simpan batch ID sebagai PENDING
  GET  /api/qr/batch-pending         - daftar batch PENDING
  GET  /api/qr/batch-pending/<id>    - detail batch + generate ulang QR
  PUT  /api/qr/batch-pending/<id>    - ubah nama/keterangan batch
  DELETE /api/qr/batch-pending/<id>  - hapus batch
  POST /api/qr/batch-pending/<id>/kirim - tandai batch terkirim ke penjualan
"""
import datetime
import re
from flask import Blueprint, jsonify, request, send_file, Response
from flask_jwt_extended import jwt_required, get_jwt_identity
from database import query, execute, execute_returning, transaction
from utils.auth_helper import role_required
from services.qr_service import qr_base64, kirim_wa, pesan_scan
import io

bp_qr = Blueprint("qr", __name__, url_prefix="/api/qr")

TPK_VALID = {'TPK-HTN-KM88', 'TPK-ANT-KM0', 'TPK-HTN-KM41'}


def _get_wa_token():
    cfg = query("SELECT token, aktif FROM m_wa_config WHERE aktif=TRUE LIMIT 1", one=True)
    return cfg['token'] if cfg else None


def _cari_batang_atau_potongan(id_input):
    """Cari batang di t_lhp_batang; jika tidak ada, fallback ke t_bucking by id_potongan."""
    batang = query("""
        SELECT id_kayu, id_barcode, jenis, kelompok_jenis, volume_m3,
               kode_blok, status_baris, diameter_rata_cm, panjang_m
        FROM t_lhp_batang WHERE id_kayu=%s
    """, (id_input,), one=True)
    if batang:
        return dict(batang), batang.get('id_barcode') or id_input, False

    # Fallback: cari di t_bucking (id_potongan atau id_barcode_potongan)
    potongan = query("""
        SELECT b.id_potongan, b.id_barcode_potongan, b.id_batang_induk,
               b.panjang_m, b.diameter_rata_cm, b.volume_m3, b.status,
               lb.jenis, lb.kelompok_jenis, lb.kode_blok
        FROM t_bucking b
        JOIN t_lhp_batang lb ON lb.id_kayu = b.id_batang_induk
        WHERE b.id_potongan=%s OR b.id_barcode_potongan=%s
    """, (id_input, id_input), one=True)
    if not potongan:
        # Fallback ke-3: cari di t_stapel_meter by id_stapel atau id_barcode
        stapel = query("""
            SELECT id_stapel, id_barcode, kelompok_jenis, jenis,
                   volume_sm, volume_konversi, panjang, lebar, tinggi
            FROM t_stapel_meter
            WHERE id_stapel=%s OR id_barcode=%s
        """, (id_input, id_input), one=True)
        if not stapel:
            return None, None, False
        stapel_info = {
            "id_kayu":        stapel['id_stapel'],
            "id_barcode":     stapel.get('id_barcode'),
            "jenis":          stapel.get('jenis'),
            "kelompok_jenis": stapel.get('kelompok_jenis'),
            "volume_m3":      stapel.get('volume_sm'),
            "status_baris":   "AKTIF",
            "tipe":           "stapel",
        }
        qr_data = stapel.get('id_barcode') or stapel['id_stapel']
        return stapel_info, qr_data, True

    batang_info = {
        "id_kayu":          potongan['id_potongan'],
        "id_barcode":       potongan.get('id_barcode_potongan'),
        "id_batang_induk":  potongan.get('id_batang_induk'),
        "jenis":            potongan.get('jenis'),
        "kelompok_jenis":   potongan.get('kelompok_jenis'),
        "volume_m3":        potongan.get('volume_m3'),
        "kode_blok":        potongan.get('kode_blok'),
        "status_baris":     potongan.get('status'),
        "diameter_rata_cm": potongan.get('diameter_rata_cm'),
        "panjang_m":        potongan.get('panjang_m'),
        "tipe":             "potongan",
    }
    qr_data = potongan.get('id_barcode_potongan') or potongan['id_potongan']
    return batang_info, qr_data, True


# GENERATE QR
@bp_qr.route("/generate/<id_kayu>")
@jwt_required()
def generate_qr(id_kayu):
    id_kayu = id_kayu.upper()
    batang_info, qr_data, _ = _cari_batang_atau_potongan(id_kayu)
    if not batang_info:
        return jsonify({"error": f"ID '{id_kayu}' tidak ditemukan"}), 404

    qr = qr_base64(qr_data)

    fmt = request.args.get('fmt', 'json')
    if fmt == 'img':
        import base64
        raw = base64.b64decode(qr['data_uri'].split(',')[1])
        return Response(raw, mimetype=qr['mime'],
                       headers={'Content-Disposition': f'inline; filename=QR_{id_kayu}.png'})

    return jsonify({
        "id_kayu":   id_kayu,
        "qr_data":   qr_data,
        "qr_base64": qr['data_uri'],
        "batang":    batang_info,
    })


def _potongan_aktif(id_kayu):
    """Return list potongan aktif untuk batang DIBUCKING."""
    pots = query("""
        SELECT id_potongan, volume_m3 FROM t_bucking
        WHERE id_batang_induk=%s AND status='AKTIF'
        ORDER BY no_urut_potongan
    """, (id_kayu,)) or []
    return [{"id": p["id_potongan"], "vol": float(p["volume_m3"])} for p in pots]


# GENERATE QR BATCH
@bp_qr.route("/generate-batch", methods=["POST"])
@jwt_required()
def generate_qr_batch():
    d = request.get_json() or {}
    ids = [str(i).strip().upper() for i in d.get('ids', []) if str(i).strip()]
    if not ids:
        return jsonify({"error": "Daftar ID tidak boleh kosong"}), 400
    if len(ids) > 200:
        return jsonify({"error": "Maksimal 200 ID sekaligus"}), 400

    results = []
    for id_input in ids:
        batang_info, qr_data, _ = _cari_batang_atau_potongan(id_input)
        if not batang_info:
            results.append({"id_kayu": id_input, "error": f"ID '{id_input}' tidak ditemukan"})
            continue
        qr = qr_base64(qr_data)
        result = {
            "id_kayu":   id_input,
            "qr_data":   qr_data,
            "qr_base64": qr['data_uri'],
            "batang":    batang_info,
        }
        if batang_info.get('status_baris') == 'DIBUCKING':
            result["potongan_aktif"] = _potongan_aktif(batang_info['id_kayu'])
        results.append(result)

    return jsonify(results)


# PROSES SCAN
@bp_qr.route("/scan", methods=["POST"])
@jwt_required()
@role_required("operator")   # menulis t_scan_log dan mengirim WhatsApp
def proses_scan():
    d = request.get_json() or {}
    uid = int(get_jwt_identity())

    # Identifikasi batang dari barcode atau id_kayu
    barcode  = (d.get('barcode') or '').strip()
    id_kayu  = (d.get('id_kayu') or '').strip().upper()
    aksi     = (d.get('aksi') or '').upper()
    kode_tpk = (d.get('kode_tpk') or 'TPK-ANT-KM0').upper()
    petugas  = d.get('petugas', '')
    no_sk    = d.get('no_skshhk', '')
    ket      = d.get('keterangan', '')

    if aksi not in ('MASUK', 'KELUAR'):
        return jsonify({"error": "Aksi harus MASUK atau KELUAR"}), 400

    # Cari batang
    if barcode:
        batang = query("SELECT * FROM t_lhp_batang WHERE id_barcode=%s", (barcode,), one=True)
    elif id_kayu:
        batang = query("SELECT * FROM t_lhp_batang WHERE id_kayu=%s", (id_kayu,), one=True)
    else:
        return jsonify({"error": "Wajib isi barcode atau id_kayu"}), 400

    if not batang:
        return jsonify({"error": "Batang tidak ditemukan", "barcode": barcode or id_kayu}), 404

    id_k = batang['id_kayu']

    # Validasi urutan scan
    last_scan = query("""
        SELECT aksi FROM t_scan_log WHERE id_kayu=%s
        ORDER BY id DESC LIMIT 1
    """, (id_k,), one=True)

    if aksi == 'MASUK':
        if last_scan and last_scan['aksi'] == 'MASUK':
            return jsonify({
                "error": f"Batang {id_k} sudah scan MASUK sebelumnya",
                "last_aksi": "MASUK"
            }), 409
    else:  # KELUAR
        if not last_scan or last_scan['aksi'] != 'MASUK':
            return jsonify({
                "error": f"Batang {id_k} belum scan MASUK terlebih dahulu",
                "last_aksi": last_scan['aksi'] if last_scan else None
            }), 409

    # Simpan log
    now = datetime.datetime.now()
    log = execute_returning("""
        INSERT INTO t_scan_log (id_kayu, aksi, kode_tpk, no_skshhk, petugas, keterangan, scan_at)
        VALUES (%s,%s,%s,%s,%s,%s,%s)
        RETURNING id, id_kayu, aksi, kode_tpk, scan_at
    """, (id_k, aksi, kode_tpk, no_sk, petugas, ket, now))

    # Kirim WA notifikasi
    wa_sent = False
    wa_token = _get_wa_token()
    wa_target = d.get('wa_target', '')
    if wa_token and wa_target:
        pesan = pesan_scan(
            id_kayu=id_k,
            aksi=aksi,
            jenis=batang['jenis'],
            kode_tpk=kode_tpk,
            petugas=petugas or 'Sistem',
            waktu=now.strftime('%d/%m/%Y %H:%M'),
        )
        hasil_wa = kirim_wa(wa_target, pesan, wa_token)
        wa_sent  = hasil_wa['ok']
        if wa_sent:
            execute("UPDATE t_scan_log SET wa_sent=TRUE WHERE id=%s", (log['id'],))

    return jsonify({
        "ok":      True,
        "aksi":    aksi,
        "id_kayu": id_k,
        "jenis":   batang['jenis'],
        "kode_tpk": kode_tpk,
        "scan_at": now.isoformat(),
        "wa_sent": wa_sent,
        "log_id":  log['id'],
    })


# RIWAYAT SCAN (semua)
@bp_qr.route("/tpk-list")
@jwt_required()
def tpk_list():
    """Daftar TPK dari master, untuk pilihan asal/tujuan perpindahan."""
    return jsonify(query("""
        SELECT kode_tpk, nama_tpk, jenis_tpk, lokasi
        FROM m_tpk
        WHERE COALESCE(status,'Aktif') <> 'Nonaktif'
        ORDER BY jenis_tpk DESC, kode_tpk
    """) or [])


def _cari_batang(teks):
    """Temukan batang dari ID kayu / barcode / potongan bucking.

    Potongan diarahkan ke batang induknya, karena lokasi TPK disimpan pada
    batang (t_lhp_batang), bukan pada tiap potongan.
    """
    t = (teks or "").strip()
    if not t:
        return None, None
    b = query("""SELECT id_kayu, id_barcode, jenis, kelompok_jenis, volume_m3::float AS volume_m3,
                        status_baris, tpk_hutan
                 FROM t_lhp_batang
                 WHERE UPPER(id_kayu)=UPPER(%s) OR UPPER(id_barcode)=UPPER(%s)""",
              (t, t), one=True)
    if b:
        return b, None
    pot = query("""SELECT id_batang_induk FROM t_bucking
                   WHERE UPPER(id_potongan)=UPPER(%s)
                      OR UPPER(COALESCE(id_barcode_potongan,''))=UPPER(%s)""",
                (t, t), one=True)
    if pot:
        b = query("""SELECT id_kayu, id_barcode, jenis, kelompok_jenis,
                            volume_m3::float AS volume_m3, status_baris, tpk_hutan
                     FROM t_lhp_batang WHERE id_kayu=%s""",
                  (pot["id_batang_induk"],), one=True)
        return b, "potongan bucking, dipindahkan lewat batang induknya"
    return None, None


@bp_qr.route("/pindah-tpk", methods=["POST"])
@jwt_required()
@role_required("operator")
def pindah_tpk():
    """Pindahkan banyak batang sekaligus ke TPK tujuan.

    Lokasi batang (t_lhp_batang.tpk_hutan) diperbarui, dan setiap perpindahan
    dicatat dua baris di t_scan_log: KELUAR dari TPK asal lalu MASUK ke TPK
    tujuan, supaya riwayatnya tetap terbaca dengan pola yang sudah ada.
    """
    d   = request.get_json() or {}
    ids = d.get("ids") or []
    if isinstance(ids, str):
        ids = [x for x in re.split(r"[\s,;]+", ids) if x]
    ids = [str(x).strip() for x in ids if str(x).strip()]
    if not ids:
        return jsonify({"error": "Isi minimal satu ID batang / barcode"}), 400

    tujuan = (d.get("kode_tpk") or "").strip().upper()
    tpk = query("SELECT kode_tpk, nama_tpk FROM m_tpk WHERE UPPER(kode_tpk)=%s",
                (tujuan,), one=True)
    if not tpk:
        return jsonify({"error": "TPK tujuan tidak dikenal"}), 400

    petugas = (d.get("petugas") or "").strip()
    ket     = (d.get("keterangan") or "").strip()
    no_sk   = (d.get("no_skshhk") or "").strip()
    now     = datetime.datetime.now()

    berhasil, dilewati, gagal = [], [], []
    sudah = set()
    with transaction() as conn:
        cur = conn.cursor()
        for teks in ids:
            b, catatan = _cari_batang(teks)
            if not b:
                gagal.append({"input": teks, "alasan": "tidak ditemukan"})
                continue
            idk = b["id_kayu"]
            if idk in sudah:
                dilewati.append({"input": teks, "id_kayu": idk, "alasan": "ID ganda dalam daftar"})
                continue
            sudah.add(idk)
            if b["status_baris"] == "VOID":
                gagal.append({"input": teks, "id_kayu": idk, "alasan": "batang VOID"})
                continue
            asal = b["tpk_hutan"]
            if (asal or "").upper() == tpk["kode_tpk"].upper():
                dilewati.append({"input": teks, "id_kayu": idk,
                                 "alasan": f"sudah di {tpk['nama_tpk']}"})
                continue

            cur.execute("UPDATE t_lhp_batang SET tpk_hutan=%s WHERE id_kayu=%s",
                        (tpk["kode_tpk"], idk))
            if asal:
                cur.execute("""INSERT INTO t_scan_log
                               (id_kayu, aksi, kode_tpk, no_skshhk, petugas, keterangan, scan_at)
                               VALUES (%s,'KELUAR',%s,%s,%s,%s,%s)""",
                            (idk, asal, no_sk, petugas,
                             f"Pindah ke {tpk['nama_tpk']}" + (f" · {ket}" if ket else ""), now))
            cur.execute("""INSERT INTO t_scan_log
                           (id_kayu, aksi, kode_tpk, no_skshhk, petugas, keterangan, scan_at)
                           VALUES (%s,'MASUK',%s,%s,%s,%s,%s)""",
                        (idk, tpk["kode_tpk"], no_sk, petugas,
                         (f"Pindah dari {asal}" if asal else "Penempatan awal")
                         + (f" · {ket}" if ket else ""), now))
            berhasil.append({"input": teks, "id_kayu": idk, "jenis": b["jenis"],
                             "volume_m3": b["volume_m3"], "asal": asal,
                             "tujuan": tpk["kode_tpk"], "catatan": catatan,
                             "status_baris": b["status_baris"]})

    return jsonify({
        "ok": True,
        "tujuan": tpk["kode_tpk"], "nama_tujuan": tpk["nama_tpk"],
        "berhasil": berhasil, "dilewati": dilewati, "gagal": gagal,
        "ringkas": {"berhasil": len(berhasil), "dilewati": len(dilewati),
                    "gagal": len(gagal),
                    "volume_m3": round(sum(x["volume_m3"] or 0 for x in berhasil), 2)},
    })


@bp_qr.route("/riwayat")
@jwt_required()
def riwayat_scan():
    limit    = min(200, int(request.args.get("limit", 50)))
    aksi     = request.args.get("aksi", "")
    kode_tpk = request.args.get("tpk", "")
    tgl_dari = request.args.get("tgl_dari", "")
    tgl_ke   = request.args.get("tgl_ke", "")
    search   = request.args.get("q", "")

    where, params = ["1=1"], []
    if aksi:     where.append("s.aksi=%s");                  params.append(aksi.upper())
    if kode_tpk: where.append("s.kode_tpk=%s");             params.append(kode_tpk)
    if tgl_dari: where.append("s.scan_at::date>=%s");       params.append(tgl_dari)
    if tgl_ke:   where.append("s.scan_at::date<=%s");       params.append(tgl_ke)
    if search:
        where.append("(s.id_kayu ILIKE %s OR l.jenis ILIKE %s OR s.petugas ILIKE %s)")
        like = f"%{search}%"; params += [like, like, like]

    rows = query(f"""
        SELECT s.id, s.id_kayu, s.aksi, s.kode_tpk, s.no_skshhk,
               s.petugas, s.keterangan, s.wa_sent, s.scan_at,
               l.jenis, l.kelompok_jenis, l.volume_m3, l.status_baris
        FROM t_scan_log s
        LEFT JOIN t_lhp_batang l ON l.id_kayu=s.id_kayu
        WHERE {' AND '.join(where)}
        ORDER BY s.id DESC LIMIT %s
    """, params + [limit])

    return jsonify(rows)


# RIWAYAT PER BATANG
@bp_qr.route("/riwayat/<id_kayu>")
@jwt_required()
def riwayat_batang(id_kayu):
    rows = query("""
        SELECT id, aksi, kode_tpk, no_skshhk, petugas,
               keterangan, wa_sent, scan_at
        FROM t_scan_log WHERE id_kayu=%s ORDER BY id DESC
    """, (id_kayu.upper(),))
    return jsonify(rows)


# WA CONFIG - baca
@bp_qr.route("/wa-config")
@jwt_required()
@role_required("admin")
def get_wa_config():
    cfg = query("SELECT id, device_id, nomor_wa, aktif, keterangan, updated_at FROM m_wa_config LIMIT 1", one=True)
    # Jangan return token ke frontend
    return jsonify(cfg or {})


# WA CONFIG - simpan
@bp_qr.route("/wa-config", methods=["PUT"])
@jwt_required()
@role_required("admin")
def set_wa_config():
    d = request.get_json() or {}
    existing = query("SELECT id FROM m_wa_config LIMIT 1", one=True)

    if existing:
        sets, vals = [], []
        for f in ['device_id', 'token', 'nomor_wa', 'aktif', 'keterangan']:
            if f in d:
                sets.append(f"{f}=%s"); vals.append(d[f])
        if sets:
            vals.append(existing['id'])
            execute(f"UPDATE m_wa_config SET {', '.join(sets)}, updated_at=NOW() WHERE id=%s", vals)
    else:
        execute("""
            INSERT INTO m_wa_config (device_id, token, nomor_wa, aktif, keterangan)
            VALUES (%s,%s,%s,%s,%s)
        """, (d.get('device_id'), d.get('token'), d.get('nomor_wa'),
              d.get('aktif', False), d.get('keterangan')))

    return jsonify({"ok": True, "pesan": "Konfigurasi WA disimpan"})


# WA TEST
@bp_qr.route("/wa-test", methods=["POST"])
@jwt_required()
@role_required("admin")
def test_wa():
    d = request.get_json() or {}
    nomor  = d.get('nomor', '')
    token  = _get_wa_token()
    if not token:
        return jsonify({"ok": False, "error": "Token WA belum dikonfigurasi"}), 400
    if not nomor:
        return jsonify({"ok": False, "error": "Nomor tujuan wajib diisi"}), 400

    hasil = kirim_wa(nomor, "✅ Test pesan dari SIPUHH v2 - PT. ITCI Kartika Utama", token)
    return jsonify(hasil)


# ── BATCH PENDING ─────────────────────────────────────────

# SIMPAN BATCH PENDING
@bp_qr.route("/barcode-excel", methods=["GET"])
@jwt_required()
def barcode_excel():
    """Download Excel: kolom ID Batang + ID Barcode untuk daftar nomor batang.

    ?ids=A1,A2,... (pisah koma/spasi/baris). Resolusi: batang utuh (t_lhp_batang)
    atau potongan bucking (t_bucking). Urutan mengikuti input.
    """
    import re
    raw = request.args.get("ids", "")
    ids = [x.strip().upper() for x in re.split(r"[\s,;]+", raw) if x.strip()]
    if not ids:
        return jsonify({"error": "Parameter ids kosong"}), 400

    rows = query("""
        SELECT id_kayu AS id_batang, id_barcode
        FROM t_lhp_batang WHERE UPPER(id_kayu) = ANY(%s)
        UNION ALL
        SELECT id_potongan AS id_batang, id_barcode_potongan AS id_barcode
        FROM t_bucking WHERE UPPER(id_potongan) = ANY(%s)
    """, (ids, ids)) or []
    bmap = {r["id_batang"].upper(): r["id_barcode"] for r in rows}

    import openpyxl
    from openpyxl.styles import Font, PatternFill, Alignment, Border, Side
    wb = openpyxl.Workbook(); ws = wb.active; ws.title = "Barcode"
    ws.column_dimensions["A"].width = 6
    ws.column_dimensions["B"].width = 22
    ws.column_dimensions["C"].width = 34
    thin = Side(style="thin", color="000000")
    brd = Border(left=thin, right=thin, top=thin, bottom=thin)
    hfill = PatternFill("solid", fgColor="1E3A5F")
    for c, t in enumerate(["No", "ID Batang", "ID Barcode"], 1):
        cell = ws.cell(row=1, column=c, value=t)
        cell.font = Font(name="DIN Light", bold=True, color="FFFFFF"); cell.fill = hfill
        cell.alignment = Alignment(horizontal="center"); cell.border = brd
    for i, idb in enumerate(ids, 1):
        r = i + 1
        ws.cell(row=r, column=1, value=i).border = brd
        ws.cell(row=r, column=2, value=idb).border = brd
        bc = ws.cell(row=r, column=3, value=bmap.get(idb, "(tidak ditemukan)"))
        bc.border = brd
        if idb not in bmap:
            bc.font = Font(name="DIN Light", color="B91C1C", italic=True)

    buf = io.BytesIO(); wb.save(buf); buf.seek(0)
    return send_file(buf, as_attachment=True,
                     download_name="PUHH_Barcode_Batang.xlsx",
                     mimetype="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")


@bp_qr.route("/batch-pending", methods=["POST"])
@jwt_required()
@role_required("operator")   # menyimpan antrean QR
def simpan_batch_pending():
    d   = request.get_json() or {}
    uid = int(get_jwt_identity())
    ids = [str(i).strip().upper() for i in d.get('ids', []) if str(i).strip()]
    if not ids:
        return jsonify({"error": "Daftar ID tidak boleh kosong"}), 400
    nama = (d.get('nama') or '').strip() or f"Batch {datetime.datetime.now().strftime('%d/%m/%Y %H:%M')}"
    ket  = d.get('keterangan', '')
    pembeli    = (d.get('pembeli') or '').strip() or None
    tujuan     = (d.get('tujuan') or '').strip() or None
    alat       = (d.get('alat_angkut') or '').strip() or None
    kendaraan  = (d.get('jenis_kendaraan') or '').strip() or None

    row = execute_returning("""
        INSERT INTO t_qr_batch (nama, ids_kayu, status, created_by, keterangan,
                                pembeli, tujuan, alat_angkut, jenis_kendaraan)
        VALUES (%s, %s, 'PENDING', %s, %s, %s, %s, %s, %s)
        RETURNING id, nama, ids_kayu, status, created_at,
                  pembeli, tujuan, alat_angkut, jenis_kendaraan
    """, (nama, ids, uid, ket, pembeli, tujuan, alat, kendaraan))
    return jsonify({"ok": True, "batch": dict(row)}), 201


def _hitung_volume(ids, mode="qr"):
    """Total volume dari daftar ID, memakai paling banyak tiga kueri (bukan satu per ID).

    mode 'qr'    : volume item apa adanya — batang, potongan bucking, atau stapel; sama dengan
                   angka di kartu QR.
    mode 'pindah': perpindahan TPK bekerja per batang. Potongan ikut batang induknya, dan
                   beberapa potongan dari induk yang sama dihitung satu kali.
    """
    daftar = list(dict.fromkeys(str(i).strip().upper() for i in ids if str(i).strip()))
    volume = {}           # kunci item (id batang / potongan / stapel) -> volume m3
    ketemu = set()        # ID masukan yang dikenali
    sisa = list(daftar)

    def f(v):
        return float(v or 0)

    if mode == "pindah":
        baris = query("""SELECT id_kayu, id_barcode, volume_m3::float AS v FROM t_lhp_batang
                         WHERE UPPER(id_kayu) = ANY(%s) OR UPPER(id_barcode) = ANY(%s)""",
                      (sisa, sisa)) or []
        for r in baris:
            volume[r["id_kayu"]] = f(r["v"])
            ketemu.update(x for x in (str(r["id_kayu"]).upper(), str(r.get("id_barcode") or "").upper())
                          if x in daftar)
        sisa = [i for i in daftar if i not in ketemu]
        if sisa:
            pot = query("""SELECT id_potongan, id_barcode_potongan, id_batang_induk FROM t_bucking
                           WHERE UPPER(id_potongan) = ANY(%s)
                              OR UPPER(COALESCE(id_barcode_potongan, '')) = ANY(%s)""",
                        (sisa, sisa)) or []
            induk = set()
            for r in pot:
                induk.add(r["id_batang_induk"])
                ketemu.update(x for x in (str(r["id_potongan"]).upper(),
                                          str(r.get("id_barcode_potongan") or "").upper()) if x in daftar)
            butuh = [i for i in induk if i not in volume]
            if butuh:
                for r in query("""SELECT id_kayu, volume_m3::float AS v FROM t_lhp_batang
                                  WHERE id_kayu = ANY(%s)""", (butuh,)) or []:
                    volume[r["id_kayu"]] = f(r["v"])
    else:
        for r in query("""SELECT id_kayu, volume_m3::float AS v FROM t_lhp_batang
                          WHERE id_kayu = ANY(%s)""", (sisa,)) or []:
            volume[("b", r["id_kayu"])] = f(r["v"])
            ketemu.add(str(r["id_kayu"]).upper())
        sisa = [i for i in daftar if i not in ketemu]
        if sisa:
            for r in query("""SELECT id_potongan, id_barcode_potongan, volume_m3::float AS v FROM t_bucking
                              WHERE id_potongan = ANY(%s) OR id_barcode_potongan = ANY(%s)""",
                           (sisa, sisa)) or []:
                volume[("p", r["id_potongan"])] = f(r["v"])
                ketemu.update(x for x in (str(r["id_potongan"]).upper(),
                                          str(r.get("id_barcode_potongan") or "").upper()) if x in daftar)
            sisa = [i for i in daftar if i not in ketemu]
        if sisa:
            for r in query("""SELECT id_stapel, id_barcode, volume_sm::float AS v FROM t_stapel_meter
                              WHERE id_stapel = ANY(%s) OR id_barcode = ANY(%s)""",
                           (sisa, sisa)) or []:
                volume[("s", r["id_stapel"])] = f(r["v"])
                ketemu.update(x for x in (str(r["id_stapel"]).upper(),
                                          str(r.get("id_barcode") or "").upper()) if x in daftar)

    return {
        "jumlah":          len(daftar),
        "ditemukan":       len(volume),
        "tidak_ditemukan": [i for i in daftar if i not in ketemu],
        "total_volume":    round(sum(volume.values()), 4),
    }


@bp_qr.route("/ringkas-volume", methods=["POST"])
@jwt_required()
def ringkas_volume():
    """Total volume dari ID yang sedang diketik/ditempel, sebelum diproses atau disimpan."""
    d = request.get_json() or {}
    ids = d.get("ids")
    if not isinstance(ids, list):
        return jsonify({"error": "ids harus berupa daftar"}), 400
    if len(ids) > 500:
        return jsonify({"error": "Maksimal 500 ID sekaligus"}), 400
    mode = d.get("mode") if d.get("mode") in ("qr", "pindah") else "qr"
    return jsonify(_hitung_volume(ids, mode))


# DAFTAR BATCH PENDING
@bp_qr.route("/batch-pending", methods=["GET"])
@jwt_required()
def list_batch_pending():
    status = request.args.get('status', 'PENDING').upper()
    rows = query("""
        SELECT b.id, b.nama, b.ids_kayu, b.status, b.keterangan,
               b.created_at, b.sent_at,
               b.pembeli, b.tujuan, b.alat_angkut, b.jenis_kendaraan,
               u.nama AS created_by_nama,
               array_length(b.ids_kayu, 1) AS jumlah,
               (COALESCE((SELECT SUM(l.volume_m3) FROM t_lhp_batang l WHERE l.id_kayu = ANY(b.ids_kayu)), 0)
              + COALESCE((SELECT SUM(k.volume_m3) FROM t_bucking k WHERE k.id_potongan = ANY(b.ids_kayu)), 0)
              + COALESCE((SELECT SUM(m.volume_sm) FROM t_stapel_meter m WHERE m.id_stapel = ANY(b.ids_kayu)), 0)
               )::float AS total_volume
        FROM t_qr_batch b
        LEFT JOIN m_user u ON u.id = b.created_by
        WHERE b.status = %s
        ORDER BY b.id DESC
        LIMIT 100
    """, (status,))
    return jsonify(rows)


# DETAIL BATCH + GENERATE ULANG QR
@bp_qr.route("/batch-pending/<int:bid>", methods=["GET"])
@jwt_required()
def detail_batch_pending(bid):
    batch = query("SELECT * FROM t_qr_batch WHERE id=%s", (bid,), one=True)
    if not batch:
        return jsonify({"error": "Batch tidak ditemukan"}), 404

    results = []
    for id_input in (batch['ids_kayu'] or []):
        batang_info, qr_data, _ = _cari_batang_atau_potongan(id_input)
        if not batang_info:
            results.append({"id_kayu": id_input, "error": f"ID '{id_input}' tidak ditemukan"})
            continue
        qr = qr_base64(qr_data)
        item = {
            "id_kayu":   id_input,
            "qr_data":   qr_data,
            "qr_base64": qr['data_uri'],
            "batang":    batang_info,
        }
        if batang_info.get('status_baris') == 'DIBUCKING':
            item["potongan_aktif"] = _potongan_aktif(batang_info['id_kayu'])
        results.append(item)

    return jsonify({"batch": dict(batch), "items": results})


# UPDATE NAMA/KETERANGAN BATCH
@bp_qr.route("/batch-pending/<int:bid>", methods=["PUT"])
@jwt_required()
@role_required("operator")   # mengubah antrean QR
def update_batch_pending(bid):
    d = request.get_json() or {}
    batch = query("SELECT id FROM t_qr_batch WHERE id=%s", (bid,), one=True)
    if not batch:
        return jsonify({"error": "Batch tidak ditemukan"}), 404
    sets, vals = [], []
    if 'nama' in d:
        sets.append("nama=%s"); vals.append(d['nama'])
    if 'keterangan' in d:
        sets.append("keterangan=%s"); vals.append(d['keterangan'])
    for f in ('pembeli', 'tujuan', 'alat_angkut', 'jenis_kendaraan'):
        if f in d:
            sets.append(f"{f}=%s"); vals.append((d.get(f) or '').strip() or None)
    if 'ids' in d and isinstance(d['ids'], list):
        ids = [str(i).strip().upper() for i in d['ids'] if str(i).strip()]
        sets.append("ids_kayu=%s"); vals.append(ids)
    if sets:
        vals.append(bid)
        execute(f"UPDATE t_qr_batch SET {', '.join(sets)} WHERE id=%s", vals)
    return jsonify({"ok": True})


# TANDAI TERKIRIM KE PENJUALAN
@bp_qr.route("/batch-pending/<int:bid>/kirim", methods=["POST"])
@jwt_required()
@role_required("operator")   # mengirim antrean QR ke penjualan
def kirim_batch_pending(bid):
    batch = query("SELECT id, status FROM t_qr_batch WHERE id=%s", (bid,), one=True)
    if not batch:
        return jsonify({"error": "Batch tidak ditemukan"}), 404
    execute("""
        UPDATE t_qr_batch SET status='TERKIRIM', sent_at=NOW() WHERE id=%s
    """, (bid,))
    return jsonify({"ok": True})


# HAPUS BATCH
@bp_qr.route("/batch-pending/<int:bid>", methods=["DELETE"])
@jwt_required()
@role_required("operator")   # menghapus antrean QR
def hapus_batch_pending(bid):
    batch = query("SELECT id FROM t_qr_batch WHERE id=%s", (bid,), one=True)
    if not batch:
        return jsonify({"error": "Batch tidak ditemukan"}), 404
    execute("DELETE FROM t_qr_batch WHERE id=%s", (bid,))
    return jsonify({"ok": True})
