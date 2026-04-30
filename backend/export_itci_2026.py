import sys
import os
from dotenv import load_dotenv

# Load .env before importing database
load_dotenv()

sys.path.append(os.path.join(os.getcwd(), 'backend'))

from database import query
import openpyxl
from openpyxl.styles import Font, Alignment, Border, Side

def export_penjualan_2026():
    # 1. Cari pembeli
    pembeli_name = "IUI PT. ITCI Kartika Utama"
    
    # SQL Query
    # Menggabungkan data dari t_penjualan, t_lhp_batang (jika bukan bucking) 
    # dan t_bucking (jika bucking)
    sql = """
        SELECT 
            p.tanggal_skshhk, 
            p.no_skshhk, 
            p.no_dkb, 
            COALESCE(bk.id_barcode_potongan, l.id_barcode) AS id_barcode,
            COALESCE(bk.panjang_m, l.panjang_m) AS panjang,
            COALESCE(bk.diameter_pangkal_cm, l.diameter_pangkal_cm) AS d_pangkal,
            COALESCE(bk.diameter_ujung_cm, l.diameter_ujung_cm) AS d_ujung,
            COALESCE(bk.diameter_rata_cm, l.diameter_rata_cm) AS d_rata,
            COALESCE(p.volume_jual, l.volume_m3) AS volume,
            p.keterangan
        FROM t_penjualan p
        LEFT JOIN t_lhp_batang l ON l.id_kayu = p.id_kayu AND p.is_bucking = FALSE
        LEFT JOIN t_bucking bk ON bk.id_potongan = p.id_kayu AND p.is_bucking = TRUE
        WHERE 
            p.pembeli = %s 
            AND p.tanggal_skshhk >= '2026-01-01' 
            AND p.tanggal_skshhk <= '2026-12-31'
        ORDER BY p.tanggal_skshhk, p.no_skshhk, id_barcode
    """
    
    rows = query(sql, (pembeli_name,))
    
    if not rows:
        print(f"Tidak ada data ditemukan untuk {pembeli_name} di tahun 2026.")
        return

    # 2. Buat Excel
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "Data Penjualan 2026"
    
    # Headers
    headers = [
        "Tanggal", "NO. SKSHHK", "NO DKB", "ID Barcode", 
        "Panjang", "Diameter Pangkal", "Diameter Ujung", 
        "Diameter Rata-Rata", "Volume M3", "Keterangan"
    ]
    
    ws.append(headers)
    
    # Styling Headers
    header_font = Font(bold=True)
    for cell in ws[1]:
        cell.font = header_font
        cell.alignment = Alignment(horizontal="center")
    
    # Fill Data
    for r in rows:
        ws.append([
            r["tanggal_skshhk"],
            r["no_skshhk"],
            r["no_dkb"],
            r["id_barcode"],
            r["panjang"],
            r["d_pangkal"],
            r["d_ujung"],
            r["d_rata"],
            r["volume"],
            r["keterangan"]
        ])
    
    # Adjust column width
    for column in ws.columns:
        max_length = 0
        column_letter = column[0].column_letter
        for cell in column:
            try:
                if len(str(cell.value)) > max_length:
                    max_length = len(str(cell.value))
            except:
                pass
        adjusted_width = (max_length + 2)
        ws.column_dimensions[column_letter].width = adjusted_width

    filename = f"Data_Penjualan_ITCIKU_2026.xlsx"
    wb.save(filename)
    print(f"Berhasil mengekspor {len(rows)} data ke {filename}")

if __name__ == "__main__":
    export_penjualan_2026()
