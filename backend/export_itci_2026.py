import os
import sys
import datetime
from pathlib import Path

# Tambahkan folder backend ke sys.path agar bisa import database.py
backend_path = Path(__file__).parent.parent / "backend"
sys.path.append(str(backend_path))

try:
    from database import query, init_pool
    import openpyxl
    from openpyxl.styles import Font, Alignment, Border, Side, PatternFill
except ImportError as e:
    print(f"Error: Pastikan 'psycopg2' dan 'openpyxl' terinstall. {e}")
    sys.exit(1)

# Inisialisasi pool jika diperlukan (biasanya DATABASE_URL dari env)
if not os.environ.get("DATABASE_URL"):
    os.environ["DATABASE_URL"] = "postgresql://sipuhh_user:sipuhh_pass@localhost:5432/sipuhh"

def get_summary_data(tahun=2026):
    """
    Mengambil data rekapitulasi produksi (LHP) dan penjualan (SKSHHK) per bulan.
    """
    sql = f"""
    WITH produksi AS (
        SELECT 
            EXTRACT(MONTH FROM tanggal_lhp) as bulan,
            COUNT(*) as btg_produksi,
            SUM(volume_m3) as vol_produksi
        FROM t_lhp_batang
        WHERE EXTRACT(YEAR FROM tanggal_lhp) = %s
        GROUP BY 1
    ),
    penjualan AS (
        SELECT 
            EXTRACT(MONTH FROM tanggal_skshhk) as bulan,
            COUNT(*) as btg_jual,
            SUM(volume_jual) as vol_jual
        FROM t_penjualan
        WHERE EXTRACT(YEAR FROM tanggal_skshhk) = %s
        GROUP BY 1
    )
    SELECT 
        m.bulan,
        COALESCE(p.btg_produksi, 0) as btg_produksi,
        COALESCE(p.vol_produksi, 0) as vol_produksi,
        COALESCE(s.btg_jual, 0) as btg_jual,
        COALESCE(s.vol_jual, 0) as vol_jual
    FROM (SELECT generate_series(1, 12) as bulan) m
    LEFT JOIN produksi p ON p.bulan = m.bulan
    LEFT JOIN penjualan s ON s.bulan = m.bulan
    ORDER BY m.bulan;
    """
    return query(sql, (tahun, tahun))

def export_to_excel(data, tahun=2026, filename="rekap_data_sipuhh.xlsx"):
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = f"Rekap {tahun}"

    # Style
    bold_font = Font(bold=True)
    center_align = Alignment(horizontal="center", vertical="center")
    border = Border(
        left=Side(style='thin'), 
        right=Side(style='thin'), 
        top=Side(style='thin'), 
        bottom=Side(style='thin')
    )
    header_fill = PatternFill(start_color="CCE5FF", end_color="CCE5FF", fill_type="solid")

    # Header
    ws.merge_cells('A1:E1')
    ws['A1'] = f"REKAPITULASI PRODUKSI DAN PENJUALAN TAHUN {tahun}"
    ws['A1'].font = Font(bold=True, size=14)
    ws['A1'].alignment = center_align

    headers = ["Bulan", "Batang Produksi", "Volume Produksi (m3)", "Batang Jual", "Volume Jual (m3)"]
    for col, header in enumerate(headers, 1):
        cell = ws.cell(row=3, column=col, value=header)
        cell.font = bold_font
        cell.alignment = center_align
        cell.border = border
        cell.fill = header_fill

    # Data
    bulan_names = [
        "Januari", "Februari", "Maret", "April", "Mei", "Juni",
        "Juli", "Agustus", "September", "Oktober", "November", "Desember"
    ]

    total_btg_prod = 0
    total_vol_prod = 0
    total_btg_jual = 0
    total_vol_jual = 0

    for i, row in enumerate(data, 4):
        ws.cell(row=i, column=1, value=bulan_names[int(row['bulan'])-1]).border = border
        ws.cell(row=i, column=2, value=row['btg_produksi']).border = border
        ws.cell(row=i, column=3, value=round(float(row['vol_produksi']), 2)).border = border
        ws.cell(row=i, column=4, value=row['btg_jual']).border = border
        ws.cell(row=i, column=5, value=round(float(row['vol_jual']), 2)).border = border

        total_btg_prod += row['btg_produksi']
        total_vol_prod += float(row['vol_produksi'])
        total_btg_jual += row['btg_jual']
        total_vol_jual += float(row['vol_jual'])

    # Total Row
    last_row = 4 + 12
    ws.cell(row=last_row, column=1, value="TOTAL").font = bold_font
    ws.cell(row=last_row, column=1).border = border
    ws.cell(row=last_row, column=2, value=total_btg_prod).font = bold_font
    ws.cell(row=last_row, column=2).border = border
    ws.cell(row=last_row, column=3, value=round(total_vol_prod, 2)).font = bold_font
    ws.cell(row=last_row, column=3).border = border
    ws.cell(row=last_row, column=4, value=total_btg_jual).font = bold_font
    ws.cell(row=last_row, column=4).border = border
    ws.cell(row=last_row, column=5, value=round(total_vol_jual, 2)).font = bold_font
    ws.cell(row=last_row, column=5).border = border

    # Set Column Width
    ws.column_dimensions['A'].width = 15
    ws.column_dimensions['B'].width = 18
    ws.column_dimensions['C'].width = 22
    ws.column_dimensions['D'].width = 18
    ws.column_dimensions['E'].width = 22

    wb.save(filename)
    print(f"File '{filename}' berhasil dibuat.")

if __name__ == "__main__":
    # Gunakan tahun dari argumen jika ada
    tahun_input = 2026
    if len(sys.argv) > 1:
        try:
            tahun_input = int(sys.argv[1])
        except ValueError:
            pass

    print(f"Mengambil data rekap untuk tahun {tahun_input}...")
    try:
        data_rekap = get_summary_data(tahun_input)
        if not data_rekap:
            print("Tidak ada data ditemukan.")
        else:
            export_to_excel(data_rekap, tahun_input)
    except Exception as e:
        print(f"Gagal menjalankan script: {e}")
        print("\nTips: Pastikan DATABASE_URL sudah diset atau database server berjalan.")
