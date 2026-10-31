"""
services/rekap_excel_service.py
Isi template ITCI.FRM.PUH.01.14.00 dengan data penjualan dari DB.
Template: REKAP_MUTASI.xlsx (12 sheet, 01-12 per bulan).
"""
import io, re
from collections import defaultdict
from copy import copy
from pathlib import Path
import openpyxl
from openpyxl.styles import Font
from openpyxl.utils import get_column_letter
from database import query
from services.excel_print import atur_logo_tinggi

TMPL = Path(__file__).parent.parent / "templates" / "lmkb" / "REKAP_MUTASI.xlsx"

TPK_DISPLAY = {
    "TPK-HTN-KM41": "TPK Hutan KM 41",
    "TPK-HTN-KM88": "TPK Hutan KM 88",
    "TPK-ANT-KM0": "TPK Antara KM 0",
}

# Part I columns
DATA_START = 13
COL_TGL    = 3   # C
COL_ASAL   = 4   # D
COL_TUJUAN = 5   # E
COL_M_B    = 7   # G  Meranti batang
COL_M_V    = 8   # H  Meranti volume
COL_RC_B   = 9   # I  RC batang
COL_RC_V   = 10  # J  RC volume
COL_TOT_B  = 11  # K  =G+I
COL_TOT_V  = 12  # L  =H+J
COL_KET    = 13  # M  Keterangan

# Part II columns (berbeda dari Part I)
P2_COL_ASAL  = 3   # C
P2_COL_BYR   = 4   # D
P2_COL_M_B   = 5   # E  Meranti batang
P2_COL_M_V   = 6   # F  Meranti volume
P2_COL_RC_B  = 7   # G  RC batang
P2_COL_RC_V  = 8   # H  RC volume
P2_COL_TOT_B = 9   # I  Total batang =E+G
P2_COL_TOT_V = 10  # J  Total volume =F+H

FMT_D = "DD/MM/YY"
FMT_N = "#,##0"
FMT_V = "#,##0.00"


def _find_total_row(ws) -> int:
    for row in ws.iter_rows(min_row=DATA_START, max_row=ws.max_row, min_col=3, max_col=3):
        cell = row[0]
        if str(cell.value or "").strip().lower() == "total":
            return cell.row
    return DATA_START + 21


def _find_part2(ws, after_row: int):
    """
    Temukan batas Part II: (p2_data_start, p2_tmpl_n, p2_total_row).
    Cari baris pertama yang punya SUMIFS di kolom E (P2_COL_M_B=5),
    lalu cari 'Total' di kolom C setelahnya.
    """
    p2_data_start = None
    for row in ws.iter_rows(min_row=after_row + 1, max_row=ws.max_row,
                            min_col=P2_COL_M_B, max_col=P2_COL_M_B):
        val = row[0].value
        if val and isinstance(val, str) and 'SUMIFS' in val:
            p2_data_start = row[0].row
            break

    if p2_data_start is None:
        return None, 0, None

    p2_total_row = None
    for row in ws.iter_rows(min_row=p2_data_start + 1, max_row=ws.max_row,
                            min_col=P2_COL_ASAL, max_col=P2_COL_ASAL):
        if str(row[0].value or "").strip().lower() == "total":
            p2_total_row = row[0].row
            break

    if p2_total_row is None:
        return None, 0, None

    p2_tmpl_n = p2_total_row - p2_data_start
    return p2_data_start, p2_tmpl_n, p2_total_row


def _copy_row_style(ws, src_row: int, dst_row: int):
    for col in range(1, ws.max_column + 1):
        src = ws.cell(row=src_row, column=col)
        dst = ws.cell(row=dst_row, column=col)
        if src.has_style:
            dst.font          = copy(src.font)
            dst.border        = copy(src.border)
            dst.fill          = copy(src.fill)
            dst.number_format = src.number_format
            dst.alignment     = copy(src.alignment)
    h = ws.row_dimensions[src_row].height
    if h:
        ws.row_dimensions[dst_row].height = h


def _shift_formula_refs(formula: str, from_row: int, by: int) -> str:
    def _fix(m):
        col    = m.group(1)
        dollar = m.group(2)
        row    = int(m.group(3))
        if row >= from_row:
            row += by
        return f"{col}{dollar}{row}"
    return re.sub(r'(\$?[A-Z]+)(\$?)(\d+)', _fix, formula)


def _insert_rows_safe(ws, at_row: int, count: int):
    """insert_rows + re-merge untuk merged ranges yang bergeser."""
    merges_to_shift = []
    for mr in list(ws.merged_cells.ranges):
        if mr.min_row >= at_row:
            merges_to_shift.append(
                (mr.min_row, mr.max_row, mr.min_col, mr.max_col)
            )
            ws.unmerge_cells(str(mr))
    # tinggi baris & area cetak ikut bergeser (openpyxl tidak melakukannya sendiri)
    tinggi = {r: d.height for r, d in ws.row_dimensions.items() if r >= at_row and d.height}
    area = ws.print_area
    ws.insert_rows(at_row, count)
    for r in sorted(tinggi, reverse=True):
        ws.row_dimensions[r].height = None
    for r, h in tinggi.items():
        ws.row_dimensions[r + count].height = h
    for (r1, r2, c1, c2) in merges_to_shift:
        ws.merge_cells(start_row=r1 + count, end_row=r2 + count,
                       start_column=c1, end_column=c2)
    if area:
        def _geser(m):
            baris = int(m.group(2))
            return f"${m.group(1)}${baris + count if baris >= at_row else baris}"
        teks = area if isinstance(area, str) else ",".join(area)
        baru = re.sub(r"\$([A-Z]+)\$(\d+)", _geser, teks.split("!")[-1])
        ws.print_area = baru.replace("$", "")


def _query_penjualan(tahun: int, bulan: int):
    # Kolom "tujuan" = nama PEMBELI (buyer), bukan p.tujuan_skshhk (lokasi/agen tujuan).
    # Batang + potongan bucking dari 1 no_skshhk digabung jadi SATU baris (bukan 2).
    tgl_awal = f"{tahun}-{bulan:02d}-01"
    return query("""
        WITH kb AS (
            -- Batang utuh
            SELECT p.no_skshhk, p.tanggal_skshhk,
                   COALESCE(NULLIF(p.pembeli,''), NULLIF(p.tujuan_skshhk,''), '(Tanpa Pembeli)') AS pembeli,
                   COALESCE(l.tpk_hutan, 'TPK-HTN-KM88') AS tpk,
                   l.kelompok_jenis AS kel, p.volume_jual AS vol, FALSE AS is_bck
            FROM t_penjualan p
            JOIN t_lhp_batang l ON l.id_kayu = p.id_kayu
            WHERE p.is_bucking = FALSE
              AND DATE_TRUNC('month', p.tanggal_skshhk) = DATE_TRUNC('month', %s::date)

            UNION ALL

            -- Potongan bucking (kelompok jenis dari batang induk)
            SELECT p.no_skshhk, p.tanggal_skshhk,
                   COALESCE(NULLIF(p.pembeli,''), NULLIF(p.tujuan_skshhk,''), '(Tanpa Pembeli)') AS pembeli,
                   COALESCE(l.tpk_hutan, 'TPK-HTN-KM88') AS tpk,
                   l.kelompok_jenis AS kel, p.volume_jual AS vol, TRUE AS is_bck
            FROM t_penjualan p
            JOIN t_bucking b    ON b.id_potongan = p.id_kayu
            JOIN t_lhp_batang l ON l.id_kayu     = b.id_batang_induk
            WHERE p.is_bucking = TRUE
              AND DATE_TRUNC('month', p.tanggal_skshhk) = DATE_TRUNC('month', %s::date)
        )
        SELECT no_skshhk, tanggal_skshhk, pembeli, tpk,
               SUM(CASE WHEN kel='Meranti' THEN 1 ELSE 0 END)                               AS meranti_b,
               ROUND(SUM(CASE WHEN kel='Meranti' THEN vol ELSE 0 END)::numeric,2)           AS meranti_v,
               SUM(CASE WHEN kel='RC'      THEN 1 ELSE 0 END)                               AS rc_b,
               ROUND(SUM(CASE WHEN kel='RC'      THEN vol ELSE 0 END)::numeric,2)           AS rc_v,
               CASE WHEN bool_or(is_bck) AND bool_or(NOT is_bck) THEN 'Batang + Bucking'
                    WHEN bool_or(is_bck)                         THEN 'Kayu Bucking'
                    ELSE '' END                                                              AS keterangan
        FROM kb
        GROUP BY no_skshhk, tanggal_skshhk, pembeli, tpk

        UNION ALL

        SELECT ps.no_skshhk,
               ps.tanggal                                                                                  AS tanggal_skshhk,
               COALESCE(NULLIF(ps.tujuan, ''), '(Tanpa Pembeli)')                                         AS pembeli,
               'TPK-HTN-KM88'                                                                              AS tpk,
               0                                                                                           AS meranti_b,
               ROUND(SUM(CASE WHEN ps.jenis ILIKE '%%meranti%%' THEN ps.volume ELSE 0 END)::numeric, 2)   AS meranti_v,
               0                                                                                           AS rc_b,
               ROUND(SUM(CASE WHEN ps.jenis NOT ILIKE '%%meranti%%' THEN ps.volume ELSE 0 END)::numeric,2) AS rc_v,
               'Stapel Meter'                                                                              AS keterangan
        FROM t_penjualan_stapel ps
        WHERE DATE_TRUNC('month', ps.tanggal) = DATE_TRUNC('month', %s::date)
        GROUP BY ps.no_skshhk, ps.tanggal, ps.tujuan

        ORDER BY tanggal_skshhk, no_skshhk
    """, (tgl_awal, tgl_awal, tgl_awal))


# Slot TTD pada template REKAP_MUTASI: label GANISPH di kolom C (3),
# Kasie. PUHH & PHH di kolom K (11); nama 4 baris di bawahnya.
COL_TTD_GANISPH = 3
COL_TTD_KASIE   = 11
LABEL_GANISPH   = "GANISPH PKB"
LABEL_KASIE     = "Kasie. PUHH & PHH"


def buat_rekap_xlsx(tahun: int, bulan: int,
                    ttd_ganisph_id=None, ttd_kasie_id=None) -> bytes:
    if not TMPL.exists():
        raise FileNotFoundError(f"Template tidak ditemukan: {TMPL}")

    wb = openpyxl.load_workbook(str(TMPL))
    sn = f"{bulan:02d}"
    if sn not in wb.sheetnames:
        raise ValueError(f"Sheet '{sn}' tidak ada dalam template")

    for s in list(wb.sheetnames):
        if s != sn:
            del wb[s]
    ws = wb[sn]
    atur_logo_tinggi(ws)      # logo banner 2,14 cm (tinggi), emblem bulat
    # Kotak logo di templat = kolom B:C (lebar dalam 5,32 cm). Logo 5,86 cm (+0,11 cm
    # geser) berakhir di 5,97 cm dari tepi kiri B, jadi kolom C dilebarkan agar logo
    # tetap di dalam kotak dan tidak menimpa garis judul di kolom D.
    if ws.column_dimensions["C"].width and ws.column_dimensions["C"].width < 25.0:
        ws.column_dimensions["C"].width = 25.0

    total_row       = _find_total_row(ws)
    tmpl_data_count = total_row - DATA_START
    original_last   = DATA_START + tmpl_data_count - 1

    # Deteksi posisi Part II SEBELUM modifikasi Part I
    p2_data_start_orig, p2_tmpl_n, p2_total_row_orig = _find_part2(ws, total_row)

    rows_data = _query_penjualan(tahun, bulan)
    needed    = len(rows_data)

    # ── Bersihkan nilai data baris template Part I ────────────────────
    for r in range(DATA_START, total_row):
        for col in [COL_TGL, COL_ASAL, COL_TUJUAN,
                    COL_M_B, COL_M_V, COL_RC_B, COL_RC_V, COL_KET]:
            ws.cell(row=r, column=col).value = None

    # ── Sisipkan baris Part I jika data melebihi kapasitas ────────────
    p1_extra = 0
    if needed > tmpl_data_count:
        p1_extra      = needed - tmpl_data_count
        old_total_row = total_row

        _insert_rows_safe(ws, old_total_row, p1_extra)
        total_row += p1_extra

        # Copy format dari baris TENGAH template (bukan last row yang punya bottom-border C3)
        src_row = DATA_START + 1
        for r in range(DATA_START + tmpl_data_count, total_row):
            _copy_row_style(ws, src_row, r)
            ws.cell(row=r, column=2).value          = f"=B{r-1}+1"
            ws.cell(row=r, column=COL_TOT_B).value  = f"=G{r}+I{r}"
            ws.cell(row=r, column=COL_TOT_V).value  = f"=H{r}+J{r}"

        # Perbaiki referensi formula di baris yang bergeser
        for row in ws.iter_rows(min_row=total_row + 1, max_row=ws.max_row):
            for cell in row:
                if cell.value and isinstance(cell.value, str) \
                        and cell.value.startswith('='):
                    cell.value = _shift_formula_refs(
                        cell.value, old_total_row, p1_extra
                    )

    # ── Isi data Part I ───────────────────────────────────────────────
    for i, rd in enumerate(rows_data):
        r    = DATA_START + i
        asal = TPK_DISPLAY.get(rd["tpk"], rd["tpk"])
        c = ws.cell(row=r, column=COL_TGL)
        c.value = rd["tanggal_skshhk"]
        c.number_format = FMT_D
        ws.cell(row=r, column=COL_ASAL).value   = asal
        ws.cell(row=r, column=COL_TUJUAN).value = rd["pembeli"]
        c = ws.cell(row=r, column=COL_M_B)
        c.value = int(rd["meranti_b"] or 0);  c.number_format = FMT_N
        c = ws.cell(row=r, column=COL_M_V)
        c.value = float(rd["meranti_v"] or 0); c.number_format = FMT_V
        c = ws.cell(row=r, column=COL_RC_B)
        c.value = int(rd["rc_b"] or 0);  c.number_format = FMT_N
        c = ws.cell(row=r, column=COL_RC_V)
        c.value = float(rd["rc_v"] or 0); c.number_format = FMT_V
        ws.cell(row=r, column=COL_TOT_B).value = f"=G{r}+I{r}"
        ws.cell(row=r, column=COL_TOT_V).value = f"=H{r}+J{r}"
        ket = rd.get("keterangan") or ""
        if ket:
            ws.cell(row=r, column=COL_KET).value = ket

    # ── Update SUM baris Total Part I ──────────────────────────────────
    if needed > 0:
        new_last = DATA_START + needed - 1
        for col in [COL_M_B, COL_M_V, COL_RC_B, COL_RC_V, COL_TOT_B, COL_TOT_V]:
            cl = get_column_letter(col)
            ws.cell(row=total_row, column=col).value = \
                f"=SUM({cl}{DATA_START}:{cl}{new_last})"

        if needed > tmpl_data_count:
            for row in ws.iter_rows(min_row=total_row + 1, max_row=ws.max_row):
                for cell in row:
                    if cell.value and isinstance(cell.value, str) \
                            and 'SUMIFS' in cell.value:
                        cell.value = re.sub(
                            rf'\${original_last}(?!\d)', f'${new_last}',
                            cell.value,
                        )

    # ── Part II: Rekapitulasi per (asal, pembeli) ─────────────────────
    if p2_data_start_orig is None:
        # Tidak ada Part II di template - skip
        buf = io.BytesIO(); wb.save(buf); buf.seek(0); return buf.read()

    # Sesuaikan posisi Part II dengan baris yang diinsert di Part I
    p2_data_start = p2_data_start_orig + p1_extra
    p2_tmpl_total = p2_total_row_orig  + p1_extra
    p2_total_row  = p2_tmpl_total

    # Agregasi data per (asal, buyer)
    p2_agg = defaultdict(lambda: {"m_b": 0, "m_v": 0.0, "rc_b": 0, "rc_v": 0.0})
    for rd in rows_data:
        asal = TPK_DISPLAY.get(rd["tpk"], rd["tpk"])
        key  = (asal, rd["pembeli"])
        p2_agg[key]["m_b"]  += int(rd["meranti_b"] or 0)
        p2_agg[key]["m_v"]  += float(rd["meranti_v"] or 0)
        p2_agg[key]["rc_b"] += int(rd["rc_b"] or 0)
        p2_agg[key]["rc_v"] += float(rd["rc_v"] or 0)
    p2_list = sorted(p2_agg.items())
    n_part2 = len(p2_list)

    # Sisipkan baris Part II jika lebih banyak buyer dari template
    if n_part2 > p2_tmpl_n:
        extra2       = n_part2 - p2_tmpl_n
        _insert_rows_safe(ws, p2_tmpl_total, extra2)
        p2_total_row += extra2

        src2 = p2_data_start + p2_tmpl_n - 1
        for r in range(p2_data_start + p2_tmpl_n, p2_data_start + n_part2):
            _copy_row_style(ws, src2, r)

        for row in ws.iter_rows(min_row=p2_total_row + 1, max_row=ws.max_row):
            for cell in row:
                if cell.value and isinstance(cell.value, str) \
                        and cell.value.startswith('='):
                    cell.value = _shift_formula_refs(
                        cell.value, p2_tmpl_total, extra2
                    )

    # Bersihkan data buyer lama di baris template Part II (termasuk col B = nomor urut)
    for r in range(p2_data_start, p2_data_start + p2_tmpl_n):
        for col in [2, P2_COL_ASAL, P2_COL_BYR,
                    P2_COL_M_B, P2_COL_M_V, P2_COL_RC_B, P2_COL_RC_V,
                    P2_COL_TOT_B, P2_COL_TOT_V]:
            ws.cell(row=r, column=col).value = None

    # Isi data buyer aktual sebagai nilai (bukan SUMIFS)
    for i, ((asal, pembeli), agg) in enumerate(p2_list):
        r = p2_data_start + i
        ws.cell(row=r, column=P2_COL_ASAL).value = asal
        ws.cell(row=r, column=P2_COL_BYR).value  = pembeli
        ws.cell(row=r, column=2).value = i + 1
        m_b  = int(agg["m_b"])
        m_v  = round(float(agg["m_v"]), 2)
        rc_b = int(agg["rc_b"])
        rc_v = round(float(agg["rc_v"]), 2)
        c = ws.cell(row=r, column=P2_COL_M_B);   c.value = m_b;  c.number_format = FMT_N
        c = ws.cell(row=r, column=P2_COL_M_V);   c.value = m_v;  c.number_format = FMT_V
        c = ws.cell(row=r, column=P2_COL_RC_B);  c.value = rc_b; c.number_format = FMT_N
        c = ws.cell(row=r, column=P2_COL_RC_V);  c.value = rc_v; c.number_format = FMT_V
        ws.cell(row=r, column=P2_COL_TOT_B).value = f"=E{r}+G{r}"
        ws.cell(row=r, column=P2_COL_TOT_V).value = f"=F{r}+H{r}"

    # Update SUM baris Total Part II
    p2_data_cols = [P2_COL_M_B, P2_COL_M_V, P2_COL_RC_B,
                    P2_COL_RC_V, P2_COL_TOT_B, P2_COL_TOT_V]
    if n_part2 > 0:
        p2_last = p2_data_start + n_part2 - 1
        for col in p2_data_cols:
            cl = get_column_letter(col)
            ws.cell(row=p2_total_row, column=col).value = \
                f"=SUM({cl}{p2_data_start}:{cl}{p2_last})"
    else:
        for col in p2_data_cols:
            ws.cell(row=p2_total_row, column=col).value = 0

    # ── TTD ───────────────────────────────────────────────────────────
    if ttd_ganisph_id or ttd_kasie_id:
        ganisph = query("SELECT nama, jabatan, no_reg FROM m_petugas WHERE id=%s",
                        (ttd_ganisph_id,), one=True) if ttd_ganisph_id else None
        kasie   = query("SELECT nama, jabatan, no_reg FROM m_petugas WHERE id=%s",
                        (ttd_kasie_id,), one=True) if ttd_kasie_id else None
        # Baris TTD: label GANISPH di kolom C, Kasie. PUHH & PHH di kolom K,
        # nama 4 baris di bawah label. Label ditulis tetap supaya posisi pada
        # laporan tidak ikut jabatan di master (Manager/GM Operasi hanya ada di
        # Surat Pengantar LMKB).
        for row in ws.iter_rows(min_row=p2_total_row + 1, max_row=ws.max_row):
            title_row = row[0].row
            ganis_col = kasie_col = None
            for cell in row:
                txt = str(cell.value or "").strip()
                if not txt:
                    continue
                if cell.column == COL_TTD_GANISPH and txt.startswith(("GANIS", "Kasi")):
                    ganis_col = cell.column
                elif cell.column == COL_TTD_KASIE and txt.startswith(("Kasi", "Manager", "GM ")):
                    kasie_col = cell.column
            if ganis_col is None and kasie_col is None:
                continue
            name_row = title_row + 4
            if ganisph and ganis_col:
                ws.cell(row=title_row, column=ganis_col).value = LABEL_GANISPH
                c_nama = ws.cell(row=name_row, column=ganis_col)
                c_nama.value = ganisph["nama"].upper()
                # No. Register GANISPH satu baris di bawah nama
                c_reg = ws.cell(row=name_row + 1, column=ganis_col)
                c_reg.value = (f"No. Reg. {ganisph['no_reg']}"
                               if ganisph.get("no_reg") else None)
                # No. Reg. tidak bold dan dicetak miring
                f_nama = c_nama.font
                c_reg.font = Font(name=f_nama.name, size=f_nama.size,
                                  bold=False, italic=True,
                                  color=copy(f_nama.color) if f_nama.color else None)
                c_reg.alignment = copy(c_nama.alignment)
            if kasie and kasie_col:
                ws.cell(row=title_row, column=kasie_col).value = LABEL_KASIE
                ws.cell(row=name_row,  column=kasie_col).value = kasie["nama"].upper()
            break

    buf = io.BytesIO()
    wb.save(buf)
    buf.seek(0)
    return buf.read()
