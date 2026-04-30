import subprocess

DB_CMD = ["docker", "exec", "sipuhh_db", "psql", "-U", "sipuhh_user", "-d", "sipuhh", "-t", "-A", "-F", "|", "-c"]

SQL = """
SELECT 
    COALESCE(l.tahun_produksi, lb.tahun_produksi) as tahun,
    COALESCE(l.kode_blok, lb.kode_blok) as kode_blok,
    COALESCE(l.petak, lb.petak) as petak,
    SUM(CASE WHEN p.pembeli = 'IUI PT. ITCI Kartika Utama' THEN p.volume_jual ELSE 0 END) as vol_iui_m3,
    SUM(CASE WHEN p.pembeli != 'IUI PT. ITCI Kartika Utama' THEN p.volume_jual ELSE 0 END) as vol_lainnya_m3,
    SUM(p.volume_jual) as total_vol_m3
FROM t_penjualan p
LEFT JOIN t_lhp_batang l ON l.id_kayu = p.id_kayu AND p.is_bucking = FALSE
LEFT JOIN t_bucking b   ON b.id_potongan = p.id_kayu AND p.is_bucking = TRUE
LEFT JOIN t_lhp_batang lb ON lb.id_kayu = b.id_batang_induk
WHERE TO_CHAR(p.tanggal_skshhk, 'YYYY-MM') = '2026-03'
GROUP BY 1, 2, 3
ORDER BY 1, 2, 3
"""

def fmt_dec(val):
    if not val: return "0,00"
    return f"{float(val):.2f}".replace(".", ",")

def run():
    r = subprocess.run(DB_CMD + [SQL], capture_output=True, text=True)
    if r.returncode != 0:
        print(f"Error: {r.stderr}")
        return

    lines = r.stdout.strip().split("\n")
    
    output = []
    output.append("Tahun;Blok;Petak;Volume IUI PT ITCI Kartika Utama (m3);Volume Penjualan Lainnya (m3);Total Volume (m3)")

    grand_iui = 0
    grand_lain = 0
    grand_total = 0

    for line in lines:
        if not line: continue
        cols = line.split("|")
        if len(cols) < 6: continue
        
        tahun, blok, petak, iui, lain, total = cols
        
        v_iui = float(iui)
        v_lain = float(lain)
        v_total = float(total)
        
        output.append(f"{tahun};{blok};{petak};{fmt_dec(v_iui)};{fmt_dec(v_lain)};{fmt_dec(v_total)}")
        
        grand_iui += v_iui
        grand_lain += v_lain
        grand_total += v_total

    output.append(f"Grand Total;;;{fmt_dec(grand_iui)};{fmt_dec(grand_lain)};{fmt_dec(grand_total)}")

    with open("rekap_penjualan_lengkap_maret_2026.csv", "w", encoding="utf-8") as f:
        f.write("\n".join(output) + "\n")

    print("File rekap_penjualan_lengkap_maret_2026.csv berhasil diperbarui dengan data lengkap.")

if __name__ == "__main__":
    run()
