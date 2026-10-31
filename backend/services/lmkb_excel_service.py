"""
services/lmkb_excel_service.py
Generate LMKB (Laporan Mutasi Kayu Bulat) Excel satu sheet dari template resmi.

Struktur laporan (sesuai template):
  Penambahan : LHP (H/I)  +  Bucking (J/K)
  Pengurangan: TPK Antara (L/M) | Penjualan (N/O) | DKDS (P/Q) | WO (R/S) | Industri (T/U)
  Stock Akhir: V/W  ← formula Excel  =(F+H+J)-(L+N+P+R+T) / =(G+I+K)-(M+O+Q+S+U)

Sumber data:
  Stock Awal    = batang AKTIF/TERJUAL di akhir bulan lalu
                  + potongan bucking dari bulan lalu yg belum terjual
  Masuk LHP     = t_lhp_batang.created_at dalam bulan ini
  Masuk Bucking = selisih (volume LHP induk − total volume potongan bucking) untuk batang
                  yang tanggal_bucking-nya dalam bulan ini  (susut/penyusutan bucking)
  Penjualan     = t_penjualan is_bucking=FALSE  AND  pembeli bukan IUI/ITCI
                + t_penjualan is_bucking=TRUE   (penjualan potongan bucking)
  Industri      = t_penjualan is_bucking=FALSE  AND  pembeli IUI/ITCI
  Stok Akhir    = dihitung formula Excel (tidak ditulis manual)

Identifikasi Industri: pembeli ILIKE '%ITCI%' OR '%IUI%'
Filter TPK: via l.tpk_hutan; jika semua NULL → tampilkan semua
"""
import io
import itertools
import calendar
from pathlib import Path
import openpyxl
from openpyxl.styles import Alignment, Font
from copy import copy
from database import query
from services.excel_print import atur_logo_tinggi

# ── Paths & Maps ───────────────────────────────────────────────────────
TEMPLATE_DIR = Path(__file__).parent.parent / "templates" / "lmkb"

# Label jabatan pada slot TTD laporan mutasi (bukan Surat Pengantar)
LABEL_GANISPH = "GANISPH PKB"
LABEL_KASIE   = "Kasie. PUHH & PHH"

TEMPLATE_MAP = {
    "TPK-HTN-KM41": "LMKB_KM41.xlsx",
    "TPK-HTN-KM88": "LMKB_KM88.xlsx",
    "TPK-ANT-KM0": "LMKB_ANTARA.xlsx",
}

TPK_LOKASI = {
    "TPK-HTN-KM41": "TPK Hutan KM 41",
    "TPK-HTN-KM88": "TPK Hutan KM 88",
    "TPK-ANT-KM0": "TPK Antara KM 0",
}

BULAN_ID = ["", "Januari", "Februari", "Maret", "April", "Mei", "Juni",
            "Juli", "Agustus", "September", "Oktober", "November", "Desember"]

JENIS_NOMOR = {
    "TPK-HTN-KM41": "TPK Hutan",
    "TPK-HTN-KM88": "TPK Hutan",
    "TPK-ANT-KM0": "TPK Antara",
}

# ── Layout template ────────────────────────────────────────────────────
ROW_GROUPS = {
    "Meranti": 11,   # baris 11-16 detail, 17 = SUM formula
    "RC":      18,   # baris 18-23 detail, 24 = SUM formula
    "KI":      25,   # baris 25-30 detail (Kayu Indah - selalu 0)
}

DIAM_OFFSET = {
    "KBK":   0,   # ≤ 19 cm
    "KBS":   1,   # 20-29 cm
    "KB_30": 2,   # 30-39 cm
    "KB_40": 3,   # 40-49 cm
    "KB_50": 4,   # 50-59 cm
    "KB_60": 5,   # ≥ 60 cm
}
DIAM_ORDER = list(DIAM_OFFSET.keys())

# Layout Stapel Meter (row per kelompok jenis, col per kolom data)
SM_ROW = {"Meranti": 53, "Rimba Campuran": 54, "Kayu Indah": 55}

SM_COL = {
    "sa":    7,   # G  Stock Awal (m³)
    "masuk": 9,   # I  Penambahan/LHP (m³)
    "ant":  11,   # K  TPK Antara
    "jual": 13,   # M  Penjualan
    "dkds": 15,   # O  DKDS
    "wo":   17,   # Q  WO
    "ind":  19,   # S  Industri
    # U (21) = Stock Akhir - formula Excel, skip
}

# Kolom data (1-based)
COL = {
    "sa_b":    6,   # F  Stock Awal Pcs
    "sa_v":    7,   # G  Stock Awal Vol
    "lhp_b":   8,   # H  Penambahan LHP Pcs
    "lhp_v":   9,   # I  Penambahan LHP Vol
    "bck_b":  10,   # J  Penambahan Bucking Pcs
    "bck_v":  11,   # K  Penambahan Bucking Vol
    "ant_b":  12,   # L  Pengurangan TPK Antara Pcs
    "ant_v":  13,   # M  Pengurangan TPK Antara Vol
    "jual_b": 14,   # N  Pengurangan Penjualan Pcs
    "jual_v": 15,   # O  Pengurangan Penjualan Vol
    "dkds_b": 16,   # P  Pengurangan DKDS Pcs
    "dkds_v": 17,   # Q  Pengurangan DKDS Vol
    "wo_b":   18,   # R  Pengurangan WO Pcs
    "wo_v":   19,   # S  Pengurangan WO Vol
    "ind_b":  20,   # T  Pengurangan Industri Pcs
    "ind_v":  21,   # U  Pengurangan Industri Vol
    # V (22) & W (23) = Stock Akhir - formula Excel, TIDAK ditulis manual
}

# ── SQL Helpers ────────────────────────────────────────────────────────
# Kelas diameter dari kolom log (t_lhp_batang)
_DIAM_LOG = """
    CASE
        WHEN l.diameter_rata_cm <= 19 THEN 'KBK'
        WHEN l.diameter_rata_cm <= 29 THEN 'KBS'
        WHEN l.diameter_rata_cm <= 39 THEN 'KB_30'
        WHEN l.diameter_rata_cm <= 49 THEN 'KB_40'
        WHEN l.diameter_rata_cm <= 59 THEN 'KB_50'
        ELSE 'KB_60'
    END
"""
# Kelas diameter dari kolom potongan bucking (t_bucking)
_DIAM_BCK = """
    CASE
        WHEN b.diameter_rata_cm <= 19 THEN 'KBK'
        WHEN b.diameter_rata_cm <= 29 THEN 'KBS'
        WHEN b.diameter_rata_cm <= 39 THEN 'KB_30'
        WHEN b.diameter_rata_cm <= 49 THEN 'KB_40'
        WHEN b.diameter_rata_cm <= 59 THEN 'KB_50'
        ELSE 'KB_60'
    END
"""
# Kondisi Industri (double-% agar psycopg2 tidak anggap placeholder)
_IS_IUI = "(COALESCE(p.pembeli,'') ILIKE '%%ITCI%%' OR COALESCE(p.pembeli,'') ILIKE '%%IUI%%')"


def _to_dict(rows: list) -> dict:
    """Ubah rows ke {(kelompok_jenis, kelas_diam): {b, v}}."""
    d = {}
    for r in rows:
        key = (r["kelompok_jenis"], r["kelas_diam"])
        d[key] = {
            "b": int(r["batang"] or 0),
            "v": float(r["volume"] or 0),
        }
    return d


def _add(a: dict, b: dict) -> dict:
    """Gabung dua dict {key: {b,v}} dengan menjumlahkan nilai."""
    result = dict(a)
    for k, v in b.items():
        if k in result:
            result[k] = {"b": result[k]["b"] + v["b"],
                         "v": round(result[k]["v"] + v["v"], 2)}
        else:
            result[k] = v
    return result


def _get(d: dict, kelompok: str, diam: str, field: str):
    return d.get((kelompok, diam), {}).get(field, 0)


def _tpk_filter(kode_tpk: str):
    """
    Return (has_tpk, where_lhp, param_lhp).
    Jika semua tpk_hutan NULL → filter dimatikan, tampilkan semua (backward compat).
    Jika ada data bertag TPK → selalu filter; TPK tanpa data hasilnya 0 baris.
    """
    has_any = bool(query(
        "SELECT 1 FROM t_lhp_batang WHERE tpk_hutan IS NOT NULL LIMIT 1"
    ))
    if not has_any:
        return False, "", None
    return True, "AND l.tpk_hutan = %s", kode_tpk


def _query_data(tahun: int, bulan: int, kode_tpk: str):
    """
    Return tuple (d_sa, d_lhp, d_bck, d_jual, d_ind) - masing-masing
    dict keyed {(kelompok_jenis, kelas_diam): {b, v}}.
    """
    tgl_awal = f"{tahun}-{bulan:02d}-01"
    _, tpk_cond, tpk_val = _tpk_filter(kode_tpk)

    def _p(*extras):
        """Buat tuple params: tambahkan tpk_val jika filter aktif."""
        base = list(extras)
        if tpk_val:
            # sisipkan tpk_val setelah parameter pertama (tgl_awal biasanya)
            base.append(tpk_val)
        return tuple(base)

    # ── 1. Stock Awal - log (t_lhp_batang) ─────────────────────────
    # Log dianggap ada di stok awal jika:
    #   a) AKTIF (belum terjual, belum dibucking)
    #   b) TERJUAL tapi tanggal jual >= awal bulan ini (dijual DALAM bulan ini)
    #   c) DIBUCKING tapi tanggal_bucking >= awal bulan ini (dibucking DALAM bulan ini,
    #      artinya di awal bulan masih berupa batang utuh)
    sa_log = _to_dict(query(f"""
        SELECT l.kelompok_jenis,
               ({_DIAM_LOG}) AS kelas_diam,
               COUNT(*)                            AS batang,
               ROUND(SUM(l.volume_m3)::numeric, 2) AS volume
        FROM t_lhp_batang l
        WHERE l.tanggal_lhp < %s::date
          {tpk_cond}
          AND (
              l.status_baris = 'AKTIF'
              OR (l.status_baris = 'TERJUAL'
                  AND EXISTS (
                      SELECT 1 FROM t_penjualan p
                      WHERE p.id_kayu = l.id_kayu
                        AND p.is_bucking = FALSE
                        AND p.tanggal_skshhk >= %s::date
                  ))
              OR (l.status_baris = 'DIBUCKING'
                  AND EXISTS (
                      SELECT 1 FROM t_bucking bk
                      WHERE bk.id_batang_induk = l.id_kayu
                        AND bk.tanggal_bucking >= %s::date
                  ))
          )
        GROUP BY l.kelompok_jenis, kelas_diam
    """, (tgl_awal, tpk_val, tgl_awal, tgl_awal) if tpk_val else (tgl_awal, tgl_awal, tgl_awal)))

    # ── 2. Stock Awal - potongan bucking yang belum terjual ─────────
    sa_bck = _to_dict(query(f"""
        SELECT l.kelompok_jenis,
               ({_DIAM_BCK}) AS kelas_diam,
               COUNT(*)                            AS batang,
               ROUND(SUM(b.volume_m3)::numeric, 2) AS volume
        FROM t_bucking b
        JOIN t_lhp_batang l ON l.id_kayu = b.id_batang_induk
        WHERE b.tanggal_bucking < %s::date
          {tpk_cond}
          AND (
              NOT EXISTS (
                  SELECT 1 FROM t_penjualan p
                  WHERE p.id_kayu = b.id_potongan AND p.is_bucking = TRUE
              )
              OR EXISTS (
                  SELECT 1 FROM t_penjualan p
                  WHERE p.id_kayu = b.id_potongan AND p.is_bucking = TRUE
                    AND p.tanggal_skshhk >= %s::date
              )
          )
        GROUP BY l.kelompok_jenis, kelas_diam
    """, (tgl_awal, tpk_val, tgl_awal) if tpk_val else (tgl_awal, tgl_awal)))

    d_sa = _add(sa_log, sa_bck)

    # ── 3. Masuk LHP - pakai tanggal_lhp (bukan created_at) ────────
    d_lhp = _to_dict(query(f"""
        SELECT l.kelompok_jenis,
               ({_DIAM_LOG}) AS kelas_diam,
               COUNT(*)                            AS batang,
               ROUND(SUM(l.volume_m3)::numeric, 2) AS volume
        FROM t_lhp_batang l
        WHERE DATE_TRUNC('month', l.tanggal_lhp) = DATE_TRUNC('month', %s::date)
          {tpk_cond}
        GROUP BY l.kelompok_jenis, kelas_diam
    """, (tgl_awal, tpk_val) if tpk_val else (tgl_awal,)))

    # ── 4. Masuk Bucking ────────────────────────────────────────────────────
    #   UNION approach: potongan masuk di kelas_diam potongan (+), batang induk keluar di
    #   kelas_diam induk (−). Sama persis dengan lmkb_service.py agar UI = Excel.
    bck_params = (tgl_awal, tpk_val, tgl_awal, tpk_val) if tpk_val else (tgl_awal, tgl_awal)
    d_bck = _to_dict(query(f"""
        SELECT kelompok_jenis, kelas_diam,
               SUM(batang) AS batang,
               ROUND(SUM(volume)::numeric, 2) AS volume
        FROM (
            SELECT l.kelompok_jenis, ({_DIAM_BCK}) AS kelas_diam,
                   1           AS batang,
                   b.volume_m3 AS volume
            FROM t_bucking b
            JOIN t_lhp_batang l ON l.id_kayu = b.id_batang_induk
            WHERE DATE_TRUNC('month', b.tanggal_bucking) = DATE_TRUNC('month', %s::date)
              {tpk_cond}
            UNION ALL
            SELECT l.kelompok_jenis, ({_DIAM_LOG}) AS kelas_diam,
                   -1            AS batang,
                   -l.volume_m3  AS volume
            FROM t_lhp_batang l
            WHERE EXISTS (
                SELECT 1 FROM t_bucking b2
                WHERE b2.id_batang_induk = l.id_kayu
                  AND DATE_TRUNC('month', b2.tanggal_bucking) = DATE_TRUNC('month', %s::date)
            )
              {tpk_cond}
        ) sub
        GROUP BY kelompok_jenis, kelas_diam
    """, bck_params))

    # ── 5. Keluar Penjualan - log biasa (is_bucking=FALSE, non-IUI) ─
    jual_log = _to_dict(query(f"""
        SELECT l.kelompok_jenis,
               ({_DIAM_LOG}) AS kelas_diam,
               COUNT(*)                              AS batang,
               ROUND(SUM(p.volume_jual)::numeric, 2) AS volume
        FROM t_penjualan p
        JOIN t_lhp_batang l ON l.id_kayu = p.id_kayu
        WHERE p.is_bucking = FALSE
          AND NOT {_IS_IUI}
          AND DATE_TRUNC('month', p.tanggal_skshhk) = DATE_TRUNC('month', %s::date)
          {tpk_cond}
        GROUP BY l.kelompok_jenis, kelas_diam
    """, (tgl_awal, tpk_val) if tpk_val else (tgl_awal,)))

    # ── 6. Keluar Penjualan - potongan bucking terjual (non-IUI) ────
    jual_bck = _to_dict(query(f"""
        SELECT l.kelompok_jenis,
               ({_DIAM_BCK}) AS kelas_diam,
               COUNT(*)                              AS batang,
               ROUND(SUM(p.volume_jual)::numeric, 2) AS volume
        FROM t_penjualan p
        JOIN t_bucking b ON b.id_potongan = p.id_kayu
        JOIN t_lhp_batang l ON l.id_kayu = b.id_batang_induk
        WHERE p.is_bucking = TRUE
          AND NOT {_IS_IUI}
          AND DATE_TRUNC('month', p.tanggal_skshhk) = DATE_TRUNC('month', %s::date)
          {tpk_cond}
        GROUP BY l.kelompok_jenis, kelas_diam
    """, (tgl_awal, tpk_val) if tpk_val else (tgl_awal,)))

    d_jual = _add(jual_log, jual_bck)

    # ── 7. Keluar Industri - IUI/ITCI (is_bucking=FALSE saja) ───────
    d_ind = _to_dict(query(f"""
        SELECT l.kelompok_jenis,
               ({_DIAM_LOG}) AS kelas_diam,
               COUNT(*)                              AS batang,
               ROUND(SUM(p.volume_jual)::numeric, 2) AS volume
        FROM t_penjualan p
        JOIN t_lhp_batang l ON l.id_kayu = p.id_kayu
        WHERE p.is_bucking = FALSE
          AND {_IS_IUI}
          AND DATE_TRUNC('month', p.tanggal_skshhk) = DATE_TRUNC('month', %s::date)
          {tpk_cond}
        GROUP BY l.kelompok_jenis, kelas_diam
    """, (tgl_awal, tpk_val) if tpk_val else (tgl_awal,)))

    return d_sa, d_lhp, d_bck, d_jual, d_ind


# ── Nomor LMKB ─────────────────────────────────────────────────────────
def _nomor_lmkb(bulan: int, tahun: int, kode_tpk: str, no_urut: int = None) -> str:
    """
    Hasilkan nomor LMKB.
    Format: {no_urut:02d}/LMKB-{jenis}/{last_day:02d}{bulan:02d}/{tahun}
    Contoh: 02/LMKB-TPK Hutan/2802/2026
    """
    last_day = calendar.monthrange(tahun, bulan)[1]
    jenis = JENIS_NOMOR.get(kode_tpk, "TPK Hutan")
    urut = no_urut if no_urut else bulan
    return f"{urut:02d}/LMKB-{jenis}/{last_day:02d}{bulan:02d}/{tahun}"


def _nomor_lmksm(bulan: int, tahun: int, kode_tpk: str, no_urut: int = None) -> str:
    last_day = calendar.monthrange(tahun, bulan)[1]
    jenis = JENIS_NOMOR.get(kode_tpk, "TPK Hutan")
    urut = no_urut if no_urut else bulan
    return f"{urut:02d}/LMKSM-{jenis}/{last_day:02d}{bulan:02d}/{tahun}"


def _query_stapel(tahun: int, bulan: int):
    """Return (d_sa, d_masuk, d_jual) - dict {jenis_group: volume_m3}.

    SA dan masuk dari t_stapel_meter_lhp (SUDAH masuk LHP), bukan t_stapel_meter
    (pengukuran lapangan). t_stapel_meter_lhp tidak punya kolom jenis → semua
    volume diperlakukan Rimba Campuran (data existing seluruhnya RC).
    """
    tgl_awal = f"{tahun}-{bulan:02d}-01"
    _JENIS_JUAL = """
        CASE
            WHEN jenis ILIKE '%%meranti%%' THEN 'Meranti'
            WHEN jenis IN ('RC','Rimba Campuran') OR jenis ILIKE '%%rimba%%' THEN 'Rimba Campuran'
            ELSE 'Kayu Indah'
        END
    """
    # SA = LHP stapel sebelum bulan ini (tidak ada jenis → semua RC)
    sa_lhp = query("""
        SELECT ROUND(SUM(total_volume)::numeric, 2) AS volume
        FROM t_stapel_meter_lhp
        WHERE tanggal < %s::date
    """, (tgl_awal,), one=True)

    sa_out = query(f"""
        SELECT ({_JENIS_JUAL}) AS grp,
               ROUND(SUM(volume)::numeric, 2) AS volume
        FROM t_penjualan_stapel
        WHERE tanggal < %s::date
        GROUP BY grp
    """, (tgl_awal,))

    # Masuk LHP bulan ini (dari t_stapel_meter_lhp, bukan pengukuran)
    masuk_lhp = query("""
        SELECT ROUND(SUM(total_volume)::numeric, 2) AS volume
        FROM t_stapel_meter_lhp
        WHERE DATE_TRUNC('month', tanggal) = DATE_TRUNC('month', %s::date)
    """, (tgl_awal,), one=True)

    jual = query(f"""
        SELECT ({_JENIS_JUAL}) AS grp,
               ROUND(SUM(volume)::numeric, 2) AS volume
        FROM t_penjualan_stapel
        WHERE DATE_TRUNC('month', tanggal) = DATE_TRUNC('month', %s::date)
        GROUP BY grp
    """, (tgl_awal,))

    def _d(rows):
        return {r["grp"]: float(r["volume"] or 0) for r in rows}

    sa_lhp_total = float((sa_lhp or {}).get("volume") or 0)
    masuk_total  = float((masuk_lhp or {}).get("volume") or 0)
    d_sa_out     = _d(sa_out)

    # SA net per kelompok; LHP masuk semua ke RC
    sa_rc = round(sa_lhp_total - d_sa_out.get("Rimba Campuran", 0.0), 2)
    d_sa  = {
        "Meranti":        -round(d_sa_out.get("Meranti",    0.0), 2),
        "Rimba Campuran": sa_rc,
        "Kayu Indah":     -round(d_sa_out.get("Kayu Indah", 0.0), 2),
    }
    d_masuk = {"Meranti": 0.0, "Rimba Campuran": masuk_total, "Kayu Indah": 0.0}
    return d_sa, d_masuk, _d(jual)


# ── Main ────────────────────────────────────────────────────────────────
# Baris Total / Grand Total (bentuk 1) dan Jumlah stapel (bentuk 2), dengan baris
# data acuannya. Angka total harus berformat & rata sama seperti baris di atasnya
# (kolom Stock Akhir Pcs di template memakai format berpagar `_)`, total tidak,
# sehingga angkanya bergeser satu karakter).
TOTAL_ACUAN = {17: 16, 24: 23, 31: 30, 32: 30}
STAPEL_TOTAL, STAPEL_ACUAN = 56, 55


def _rapikan_total(ws):
    def samakan(row, acuan, kolom):
        for col in kolom:
            c, r = ws.cell(row=row, column=col), ws.cell(row=acuan, column=col)
            c.alignment = copy(r.alignment)
            c.number_format = r.number_format
    for row, acuan in TOTAL_ACUAN.items():
        samakan(row, acuan, range(COL["sa_b"], 24))          # F..W
    samakan(STAPEL_TOTAL, STAPEL_ACUAN, range(SM_COL["sa"], 22))   # G..U


def _rapikan_label(ws):
    """Label dirapikan supaya sejajar dengan kolomnya.

    - Grand Total Stapel ditulis di kolom C (rata kiri, sejajar label jenis di C), bukan E.
    - Teks diameter di kolom E dipangkas spasinya agar rata tengah sesuai kolom.
    """
    if ws["E56"].value == "Grand Total":
        ws["C56"].value = "Grand Total"
        ws["C56"].font = copy(ws["E56"].font)
        ws["C56"].alignment = Alignment(horizontal="left", vertical="center")
        ws["E56"].value = None
    for row in range(ROW_GROUPS["Meranti"], ROW_GROUPS["KI"] + 6):
        c = ws.cell(row=row, column=5)          # kolom E: diameter
        if isinstance(c.value, str):
            c.value = c.value.strip()


def _angka_id(n, desimal=0) -> str:
    """1234.5 -> '1.234,50' (format Indonesia, tanpa bergantung pada locale penampil)."""
    teks = f"{abs(n):,.{desimal}f}".replace(",", "X").replace(".", ",").replace("X", ".")
    return ("-" if n < 0 else "") + teks


def _isi_keterangan(ws, akhir):
    """Kolom Keterangan: stock akhir per sortimen (KBK / KBS / KB), sebagai TEKS.

    `akhir` = {(kelompok, diam): (pcs, m3)} yang dihitung dari angka yang sama
    dengan yang ditulis ke baris data. Sebelumnya isinya rumus yang bergantung
    pada sel bantu di sebelah tanda tangan (J35:M37, berlabel KBK/KBS/KB); di
    penampil yang tak menghitung ulang, Keterangan kosong dan angkanya muncul
    di dekat TTD. Sel bantu beserta labelnya dihapus.
    """
    grup = {11: ("KBK",), 12: ("KBS",), 13: ("KB_30", "KB_40", "KB_50", "KB_60")}
    for baris, kelas in grup.items():
        pcs = sum(akhir.get((k, d), (0, 0))[0] for k, d in itertools.product(ROW_GROUPS, kelas))
        vol = sum(akhir.get((k, d), (0, 0))[1] for k, d in itertools.product(ROW_GROUPS, kelas))
        ws.cell(row=baris, column=26).value = f"{_angka_id(pcs)} pcs,"
        ws.cell(row=baris, column=27).value = f"{_angka_id(vol, 2)} m³"
    # Sel bantu & labelnya di sebelah TTD (bentuk 1 dan bentuk Stapel Meter)
    for r in (35, 36, 37):
        for col in range(9, 14):                                 # I..M
            ws.cell(row=r, column=col).value = None
    for r in (59, 60, 61):
        ws.cell(row=r, column=9).value = None                    # I


def buat_lmkb_xlsx(tahun: int, bulan: int, kode_tpk: str,
                   no_urut: int = None,
                   ttd_ganisph_id=None, ttd_kasie_id=None) -> bytes:
    """
    Isi template LMKB Excel (1 sheet) dengan data dari database.
    Stock Akhir dibiarkan sebagai formula Excel (tidak ditulis manual).
    Return: bytes xlsx siap download.
    """
    tmpl_name = TEMPLATE_MAP.get(kode_tpk)
    if not tmpl_name:
        raise ValueError(f"Tidak ada template untuk TPK: {kode_tpk}")
    tmpl_path = TEMPLATE_DIR / tmpl_name
    if not tmpl_path.exists():
        raise FileNotFoundError(f"Template tidak ditemukan: {tmpl_path}")

    # Load workbook
    wb = openpyxl.load_workbook(str(tmpl_path))
    sheet_name = f"{bulan:02d}"
    if sheet_name not in wb.sheetnames:
        raise ValueError(f"Sheet '{sheet_name}' tidak ada dalam template")

    # Hapus sheet lain → output 1 sheet
    for sn in list(wb.sheetnames):
        if sn != sheet_name:
            del wb[sn]

    ws = wb[sheet_name]
    atur_logo_tinggi(ws)      # logo banner 2,14 cm (tinggi), lebar ikut rasio

    # Update header
    ws["E6"]  = f"{BULAN_ID[bulan]} {tahun}"
    ws["E49"] = f"{BULAN_ID[bulan]} {tahun}"   # form Staple Meter
    ws["G5"]  = f"Nomor : {_nomor_lmkb(bulan, tahun, kode_tpk, no_urut)}"

    # Format number: volume bisa negatif (kolom Bucking = susut)
    FMT_V = r'_(* #,##0.00_);_(* (#,##0.00);_(* "-"??_);_(@_)'
    FMT_B = r'_ * #,##0_ ;_ * -#,##0_ ;_ * "-"??_ ;_ @_ '

    def _set(row, col_key, val, fmt):
        c = ws.cell(row=row, column=COL[col_key])
        c.value = val
        c.number_format = fmt

    # Query semua data dari database
    d_sa, d_lhp, d_bck, d_jual, d_ind = _query_data(tahun, bulan, kode_tpk)

    akhir = {}   # (kelompok, diam) -> (pcs, m3), untuk kolom Keterangan
    # Isi baris detail per kelompok × diameter class
    for kelompok, start_row in ROW_GROUPS.items():
        for diam in DIAM_ORDER:
            row = start_row + DIAM_OFFSET[diam]

            if kelompok == "KI":
                sa_b = sa_v = lhp_b = lhp_v = bck_b = bck_v = 0
                jual_b = jual_v = ind_b = ind_v = 0
            else:
                sa_b   = _get(d_sa,   kelompok, diam, "b")
                sa_v   = _get(d_sa,   kelompok, diam, "v")
                lhp_b  = _get(d_lhp,  kelompok, diam, "b")
                lhp_v  = _get(d_lhp,  kelompok, diam, "v")
                bck_b  = _get(d_bck,  kelompok, diam, "b")
                bck_v  = _get(d_bck,  kelompok, diam, "v")
                jual_b = _get(d_jual, kelompok, diam, "b")
                jual_v = _get(d_jual, kelompok, diam, "v")
                ind_b  = _get(d_ind,  kelompok, diam, "b")
                ind_v  = _get(d_ind,  kelompok, diam, "v")

            # Stock Akhir = (Awal + LHP + Bucking) - (Antara + Jual + DKDS + WO + Industri);
            # Antara, DKDS, dan WO selalu 0 di laporan ini.
            akhir[(kelompok, diam)] = (sa_b + lhp_b + bck_b - jual_b - ind_b,
                                       sa_v + lhp_v + bck_v - jual_v - ind_v)
            _set(row, "sa_b",   sa_b,   FMT_B)
            _set(row, "sa_v",   sa_v,   FMT_V)
            _set(row, "lhp_b",  lhp_b,  FMT_B)
            _set(row, "lhp_v",  lhp_v,  FMT_V)
            _set(row, "bck_b",  bck_b,  FMT_B)   # bisa positif (net tambah pecahan)
            _set(row, "bck_v",  bck_v,  FMT_V)   # bisa negatif (susut bucking)
            _set(row, "ant_b",  0,      FMT_B)
            _set(row, "ant_v",  0,      FMT_V)
            _set(row, "jual_b", jual_b, FMT_B)
            _set(row, "jual_v", jual_v, FMT_V)
            _set(row, "dkds_b", 0,      FMT_B)
            _set(row, "dkds_v", 0,      FMT_V)
            _set(row, "wo_b",   0,      FMT_B)
            _set(row, "wo_v",   0,      FMT_V)
            _set(row, "ind_b",  ind_b,  FMT_B)
            _set(row, "ind_v",  ind_v,  FMT_V)
            # V (sk_b) & W (sk_v) = formula Excel → TIDAK ditulis di sini

    # ── Stapel Meter section ─────────────────────────────────────────────
    ws["G48"] = f"Nomor : {_nomor_lmksm(bulan, tahun, kode_tpk, no_urut)}"
    ws["E50"] = TPK_LOKASI.get(kode_tpk, kode_tpk)

    # Stapel meter hanya di TPK-HTN-KM88 (lokasi aktual data)
    if kode_tpk == "TPK-HTN-KM88":
        d_sm_sa, d_sm_masuk, d_sm_jual = _query_stapel(tahun, bulan)
    else:
        d_sm_sa, d_sm_masuk, d_sm_jual = {}, {}, {}

    for jenis_grp, sm_row in SM_ROW.items():
        sa_v    = float(d_sm_sa.get(jenis_grp, 0.0) or 0.0)
        masuk_v = float(d_sm_masuk.get(jenis_grp, 0.0) or 0.0)
        jual_v  = float(d_sm_jual.get(jenis_grp, 0.0) or 0.0)
        for col_key, col_idx in SM_COL.items():
            c = ws.cell(row=sm_row, column=col_idx)
            if col_key == "sa":
                c.value = sa_v
            elif col_key == "masuk":
                c.value = masuk_v
            elif col_key == "jual":
                c.value = jual_v
            else:
                c.value = 0.0
            c.number_format = FMT_V

    _rapikan_total(ws)
    _rapikan_label(ws)
    _isi_keterangan(ws, akhir)

    # ── TTD ──────────────────────────────────────────────────────────────
    # LMKB template:
    #   slot KIRI  → label B35/B59 "GANISPH",            nama E40/E64 (kolom 5)
    #   slot KANAN → label S35/S59 "Kasie. PUHH & PHH",  nama T40/T64 (kolom 20)
    # Label jabatan ditulis tetap (bukan jabatan di master) supaya posisi pada
    # laporan pemerintah tidak berubah-ubah; Manager/GM Operasi hanya dipakai
    # pada Surat Pengantar LMKB.
    if ttd_ganisph_id or ttd_kasie_id:
        ganisph = query("SELECT nama, jabatan, no_reg FROM m_petugas WHERE id=%s",
                        (ttd_ganisph_id,), one=True) if ttd_ganisph_id else None
        kasie   = query("SELECT nama, jabatan, no_reg FROM m_petugas WHERE id=%s",
                        (ttd_kasie_id,), one=True) if ttd_kasie_id else None
        if ganisph:
            for r in (40, 64):
                c_nama = ws.cell(row=r, column=5)
                c_nama.value = ganisph["nama"].upper()
                # No. Register GANISPH satu baris di bawah nama, font ikut nama
                c_reg = ws.cell(row=r + 1, column=5)
                c_reg.value = (f"No. Reg. {ganisph['no_reg']}"
                               if ganisph.get("no_reg") else None)
                # No. Reg. tidak bold dan dicetak miring
                f_nama = c_nama.font
                c_reg.font = Font(name=f_nama.name, size=f_nama.size,
                                  bold=False, italic=True,
                                  color=copy(f_nama.color) if f_nama.color else None)
                c_reg.alignment = copy(c_nama.alignment)
            for r in (35, 59):
                ws.cell(row=r, column=2).value = LABEL_GANISPH
        if kasie:
            for r in (40, 64):
                ws.cell(row=r, column=20).value = kasie["nama"].upper()
            for r in (35, 59):
                ws.cell(row=r, column=19).value = LABEL_KASIE

    buf = io.BytesIO()
    wb.save(buf)
    buf.seek(0)
    return buf.read()
