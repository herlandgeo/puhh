"""
routes/laporan_harian.py — Laporan Kegiatan / Harian.

Gabungan dua sumber:
  · angka produksi dihitung langsung dari tabel transaksi per tanggal
    (LHC, pengukuran, LHP, bucking, penarikan, penjualan, stapel, produksi
    olahan) — tidak disimpan ulang, jadi selalu ikut data terbaru;
  · catatan lapangan (kegiatan, cuaca, tenaga kerja, alat, kendala) diisi
    manual dan disimpan di `t_laporan_harian`.

Export Excel memakai pola yang sama dengan laporan lain (openpyxl langsung,
lewat services/excel_print.py agar tata letak cetaknya seragam).
"""
import datetime
import io

from flask import Blueprint, jsonify, request, send_file
from flask_jwt_extended import jwt_required, get_jwt_identity

from database import query, execute, execute_returning
from utils.auth_helper import role_required, edit_required

bp_laporan_harian = Blueprint("laporan_harian", __name__, url_prefix="/api/laporan-harian")

BULAN = ["", "Januari", "Februari", "Maret", "April", "Mei", "Juni",
         "Juli", "Agustus", "September", "Oktober", "November", "Desember"]


def _rentang():
    """Rentang tanggal dari query param; default bulan berjalan."""
    hari_ini = datetime.date.today()
    dari = request.args.get("tgl_dari") or hari_ini.replace(day=1).isoformat()
    ke = request.args.get("tgl_ke") or hari_ini.isoformat()
    return dari[:10], ke[:10]


def _angka_otomatis(dari, ke, blok=""):
    """Rekap transaksi per tanggal dalam rentang.

    Satu query per sumber (bukan join) supaya tiap angka tetap bisa dibaca
    sendiri dan tidak saling menggandakan baris.
    """
    w_blok = " AND kode_blok = %s" if blok else ""
    p_blok = [blok] if blok else []

    def kumpul(sql, params, kunci_jumlah="jumlah", kunci_volume="volume"):
        hasil = {}
        for r in query(sql, params):
            hasil[str(r["tanggal"])] = {
                "jumlah": int(r.get(kunci_jumlah) or 0),
                "volume": float(r.get(kunci_volume) or 0),
            }
        return hasil

    lhc = kumpul(f"""
        SELECT tanggal_lhc::date AS tanggal, COUNT(*) AS jumlah,
               ROUND(COALESCE(SUM(volume_m3),0)::numeric,2)::float AS volume
        FROM t_lhc WHERE tanggal_lhc BETWEEN %s AND %s{w_blok}
        GROUP BY 1""", [dari, ke] + p_blok)

    ukur = kumpul(f"""
        SELECT tanggal_pengukuran::date AS tanggal, COUNT(*) AS jumlah,
               ROUND(COALESCE(SUM(volume_m3),0)::numeric,2)::float AS volume
        FROM t_lhc_pengukuran WHERE tanggal_pengukuran BETWEEN %s AND %s{w_blok}
        GROUP BY 1""", [dari, ke] + p_blok)

    lhp = kumpul(f"""
        SELECT tanggal_lhp::date AS tanggal, COUNT(*) AS jumlah,
               ROUND(COALESCE(SUM(volume_m3),0)::numeric,2)::float AS volume
        FROM t_lhp_batang WHERE tanggal_lhp BETWEEN %s AND %s{w_blok}
        GROUP BY 1""", [dari, ke] + p_blok)

    bucking = kumpul("""
        SELECT tanggal_bucking::date AS tanggal, COUNT(*) AS jumlah,
               ROUND(COALESCE(SUM(volume_m3),0)::numeric,2)::float AS volume
        FROM t_bucking WHERE tanggal_bucking BETWEEN %s AND %s
        GROUP BY 1""", [dari, ke])

    tarik = kumpul(f"""
        SELECT tanggal::date AS tanggal, COUNT(*) AS jumlah,
               ROUND(COALESCE(SUM(volume_m3),0)::numeric,2)::float AS volume
        FROM t_penarikan_kayu WHERE tanggal BETWEEN %s AND %s{w_blok}
        GROUP BY 1""", [dari, ke] + p_blok)

    jual = kumpul("""
        SELECT tanggal_skshhk::date AS tanggal, COUNT(*) AS jumlah,
               ROUND(COALESCE(SUM(volume_jual),0)::numeric,2)::float AS volume
        FROM t_penjualan WHERE tanggal_skshhk BETWEEN %s AND %s
        GROUP BY 1""", [dari, ke])

    stapel = kumpul("""
        SELECT tanggal::date AS tanggal, COUNT(*) AS jumlah,
               ROUND(COALESCE(SUM(volume_konversi),0)::numeric,2)::float AS volume
        FROM t_stapel_meter WHERE tanggal BETWEEN %s AND %s
        GROUP BY 1""", [dari, ke])

    kosong = {"jumlah": 0, "volume": 0.0}
    tanggal_ada = set(lhc) | set(ukur) | set(lhp) | set(bucking) | set(tarik) | set(jual) | set(stapel)
    return {t: {
        "lhc":       lhc.get(t, kosong),
        "pengukuran": ukur.get(t, kosong),
        "lhp":       lhp.get(t, kosong),
        "bucking":   bucking.get(t, kosong),
        "penarikan": tarik.get(t, kosong),
        "penjualan": jual.get(t, kosong),
        "stapel":    stapel.get(t, kosong),
    } for t in tanggal_ada}


def _data_harian(dari, ke, blok=""):
    """Baris laporan per tanggal: angka otomatis + catatan manual."""
    otomatis = _angka_otomatis(dari, ke, blok)
    w_blok = " AND h.kode_blok = %s" if blok else ""
    catatan = query(f"""
        SELECT h.*, u.nama AS nama_pembuat
        FROM t_laporan_harian h
        LEFT JOIN m_user u ON u.id = h.created_by
        WHERE h.tanggal BETWEEN %s AND %s{w_blok}
        ORDER BY h.tanggal, h.kode_blok NULLS FIRST, h.petak NULLS FIRST
    """, [dari, ke] + ([blok] if blok else []))

    per_tgl = {}
    for c in catatan:
        per_tgl.setdefault(str(c["tanggal"]), []).append(c)

    kosong = {"jumlah": 0, "volume": 0.0}
    tanggal = sorted(set(otomatis) | set(per_tgl), reverse=True)
    baris = []
    for t in tanggal:
        o = otomatis.get(t, {})
        baris.append({
            "tanggal":   t,
            "lhc":        o.get("lhc", kosong),
            "pengukuran": o.get("pengukuran", kosong),
            "lhp":        o.get("lhp", kosong),
            "bucking":    o.get("bucking", kosong),
            "penarikan":  o.get("penarikan", kosong),
            "penjualan":  o.get("penjualan", kosong),
            "stapel":     o.get("stapel", kosong),
            "catatan":    per_tgl.get(t, []),
        })
    return baris


@bp_laporan_harian.route("", methods=["GET"])
@jwt_required()
def list_harian():
    dari, ke = _rentang()
    blok = request.args.get("kode_blok", "")
    baris = _data_harian(dari, ke, blok)
    total = {k: {"jumlah": sum(b[k]["jumlah"] for b in baris),
                 "volume": round(sum(b[k]["volume"] for b in baris), 2)}
             for k in ("lhc", "pengukuran", "lhp", "bucking", "penarikan", "penjualan", "stapel")}
    return jsonify({"tgl_dari": dari, "tgl_ke": ke, "baris": baris, "total": total})


@bp_laporan_harian.route("/catatan", methods=["POST"])
@jwt_required()
@role_required("operator")
def simpan_catatan():
    """Tambah atau perbarui catatan satu tanggal + lokasi."""
    d = request.get_json() or {}
    tgl = (d.get("tanggal") or "")[:10]
    if not tgl:
        return jsonify({"error": "Tanggal wajib diisi"}), 400
    try:
        datetime.date.fromisoformat(tgl)
    except ValueError:
        return jsonify({"error": "Tanggal tidak valid"}), 400

    uid = int(get_jwt_identity())
    tenaga = d.get("tenaga_kerja")
    tenaga = int(tenaga) if str(tenaga or "").strip().isdigit() else None
    r = execute_returning("""
        INSERT INTO t_laporan_harian
            (tanggal, kode_blok, petak, kegiatan, cuaca, tenaga_kerja, alat,
             kendala, catatan, created_by)
        VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
        ON CONFLICT (tanggal, COALESCE(kode_blok,''), COALESCE(petak,''))
        DO UPDATE SET kegiatan=EXCLUDED.kegiatan, cuaca=EXCLUDED.cuaca,
                      tenaga_kerja=EXCLUDED.tenaga_kerja, alat=EXCLUDED.alat,
                      kendala=EXCLUDED.kendala, catatan=EXCLUDED.catatan,
                      updated_at=NOW()
        RETURNING id
    """, (tgl, (d.get("kode_blok") or "").strip() or None,
          (d.get("petak") or "").strip() or None,
          (d.get("kegiatan") or "").strip() or None,
          (d.get("cuaca") or "").strip() or None,
          tenaga,
          (d.get("alat") or "").strip() or None,
          (d.get("kendala") or "").strip() or None,
          (d.get("catatan") or "").strip() or None,
          uid))
    return jsonify({"ok": True, "id": r["id"]}), 201


@bp_laporan_harian.route("/catatan/<int:cid>", methods=["DELETE"])
@jwt_required()
@edit_required()
def hapus_catatan(cid):
    n = execute("DELETE FROM t_laporan_harian WHERE id=%s", (cid,))
    if not n:
        return jsonify({"error": "Catatan tidak ditemukan"}), 404
    return jsonify({"ok": True})


@bp_laporan_harian.route("/download", methods=["GET"])
@jwt_required()
def download_harian():
    from openpyxl import Workbook
    from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
    from services.excel_print import cetak_penuh, seragamkan_font

    dari, ke = _rentang()
    blok = request.args.get("kode_blok", "")
    baris = _data_harian(dari, ke, blok)

    wb = Workbook()
    ws = wb.active
    ws.title = "Laporan Harian"

    navy = PatternFill("solid", fgColor="1E3A5F")
    biru = PatternFill("solid", fgColor="2D6A9F")
    total_fill = PatternFill("solid", fgColor="E0F2F1")
    tipis = Side(style="thin", color="94A3B8")
    kotak = Border(left=tipis, right=tipis, top=tipis, bottom=tipis)
    tengah = Alignment(horizontal="center", vertical="center", wrap_text=True)

    ws["A1"] = "PT. ITCI KARTIKA UTAMA"
    ws["A2"] = "LAPORAN KEGIATAN HARIAN"
    ws["A3"] = f"Periode : {dari} s/d {ke}" + (f"  |  Blok : {blok}" if blok else "")
    ws["A4"] = f"Dicetak : {datetime.date.today().strftime('%d-%m-%Y')}"
    for r in (1, 2):
        ws.cell(row=r, column=1).font = Font(bold=True, size=12 if r == 1 else 11)

    grup = [("LHC", "lhc"), ("Pengukuran", "pengukuran"), ("LHP", "lhp"),
            ("Bucking", "bucking"), ("Penarikan", "penarikan"),
            ("Penjualan", "penjualan"), ("Stapel", "stapel")]

    # baris 5-6: judul grup lalu sub-kolom Btg/Vol
    ws.cell(row=5, column=1, value="Tanggal")
    ws.merge_cells(start_row=5, start_column=1, end_row=6, end_column=1)
    kol = 2
    for label, _ in grup:
        ws.cell(row=5, column=kol, value=label)
        ws.merge_cells(start_row=5, start_column=kol, end_row=5, end_column=kol + 1)
        ws.cell(row=6, column=kol, value="Btg")
        ws.cell(row=6, column=kol + 1, value="Vol (m³)")
        kol += 2
    for judul in ("Kegiatan", "Cuaca", "Tenaga Kerja", "Alat", "Kendala", "Catatan"):
        ws.cell(row=5, column=kol, value=judul)
        ws.merge_cells(start_row=5, start_column=kol, end_row=6, end_column=kol)
        kol += 1
    kol_akhir = kol - 1
    for r in (5, 6):
        for c in range(1, kol_akhir + 1):
            sel = ws.cell(row=r, column=c)
            sel.fill = navy if r == 5 else biru
            sel.font = Font(bold=True, color="FFFFFF", size=9)
            sel.alignment = tengah
            sel.border = kotak

    r = 7
    for b in baris:
        catatan = b["catatan"] or [{}]
        for i, c in enumerate(catatan):
            ws.cell(row=r, column=1, value=b["tanggal"] if i == 0 else "")
            kol = 2
            for _, kunci in grup:
                ws.cell(row=r, column=kol,
                        value=(b[kunci]["jumlah"] if i == 0 else None) or None)
                ws.cell(row=r, column=kol + 1,
                        value=(round(b[kunci]["volume"], 2) if i == 0 else None) or None)
                ws.cell(row=r, column=kol + 1).number_format = "#,##0.00"
                kol += 2
            lokasi = " / ".join(x for x in (c.get("kode_blok"), c.get("petak")) if x)
            kegiatan = c.get("kegiatan") or ""
            ws.cell(row=r, column=kol,
                    value=(f"[{lokasi}] {kegiatan}".strip() if lokasi else kegiatan))
            ws.cell(row=r, column=kol + 1, value=c.get("cuaca") or "")
            ws.cell(row=r, column=kol + 2, value=c.get("tenaga_kerja"))
            ws.cell(row=r, column=kol + 3, value=c.get("alat") or "")
            ws.cell(row=r, column=kol + 4, value=c.get("kendala") or "")
            ws.cell(row=r, column=kol + 5, value=c.get("catatan") or "")
            for c_i in range(1, kol_akhir + 1):
                ws.cell(row=r, column=c_i).border = kotak
                ws.cell(row=r, column=c_i).font = Font(size=9)
            r += 1

    # Grand total angka otomatis
    ws.cell(row=r, column=1, value="TOTAL")
    kol = 2
    for _ in grup:
        # rumus SUM supaya total ikut berubah bila angkanya disunting; kosong bila tak ada baris
        for k_i in (kol, kol + 1):
            huruf = ws.cell(row=r, column=k_i).column_letter
            ws.cell(row=r, column=k_i, value=(f"=SUM({huruf}7:{huruf}{r - 1})" if r > 7 else None))
        ws.cell(row=r, column=kol + 1).number_format = "#,##0.00"
        kol += 2
    for c_i in range(1, kol_akhir + 1):
        sel = ws.cell(row=r, column=c_i)
        sel.fill = total_fill
        sel.font = Font(bold=True, size=9)
        sel.border = kotak

    ws.column_dimensions["A"].width = 12
    for c_i in range(2, 2 + len(grup) * 2):
        ws.column_dimensions[ws.cell(row=6, column=c_i).column_letter].width = 9
    for i, lebar in enumerate((28, 12, 10, 16, 20, 24)):
        ws.column_dimensions[ws.cell(row=5, column=2 + len(grup) * 2 + i).column_letter].width = lebar

    cetak_penuh(ws, baris_kepala=6)
    seragamkan_font(wb, "DIN Light", 9)

    buf = io.BytesIO()
    wb.save(buf)
    buf.seek(0)
    return send_file(
        buf, as_attachment=True,
        download_name=f"Laporan_Harian_{dari}_sd_{ke}.xlsx",
        mimetype="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
