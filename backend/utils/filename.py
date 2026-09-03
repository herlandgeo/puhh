"""
utils/filename.py — standar nama berkas unduhan.

Aturan:
  1. Dokumen resmi yang punya kode form perusahaan (ITCI.FRM.PUH.xx) TETAP memakai
     penamaan resminya — jangan diubah, karena dipakai saat pengarsipan & pelaporan.
  2. Selain itu semua unduhan memakai pola:
         PUHH_<NamaLaporan>_<periode/kunci>.<ext>
     Title_Case, pemisah garis bawah, tanpa spasi/karakter aneh, sehingga berkas
     dari sistem ini berkelompok rapi di folder Unduhan.

Contoh:
    nama_file("Stok_Kayu", tanggal=True)          -> PUHH_Stok_Kayu_20260904.xlsx
    nama_file("Rekap_Penjualan", "PT_ABC", "202608") -> PUHH_Rekap_Penjualan_PT_ABC_202608.xlsx
    nama_file("Audit_Log", tanggal=True, ext="csv")  -> PUHH_Audit_Log_20260904.csv
"""
import datetime
import re

PREFIX = "PUHH"


def aman(teks: str) -> str:
    """Buang karakter yang menyulitkan di nama berkas; rapatkan pemisah."""
    teks = re.sub(r"[^\w\-.]+", "_", str(teks or "").strip())
    return re.sub(r"_+", "_", teks).strip("_")


def nama_file(*bagian, ext: str = "xlsx", tanggal: bool = False,
              prefix: str | None = PREFIX) -> str:
    """Rangkai nama berkas standar. `tanggal=True` menambahkan YYYYMMDD di akhir."""
    potongan = [aman(b) for b in bagian if b not in (None, "")]
    if tanggal:
        potongan.append(datetime.date.today().strftime("%Y%m%d"))
    if prefix:
        potongan.insert(0, prefix)
    return "_".join(p for p in potongan if p) + "." + ext.lstrip(".")


def nama_file_resmi(nomor, kode_form: str, judul: str, ext: str = "docx") -> str:
    """Penamaan dokumen resmi berkode form: 'No. 12 - ITCI.FRM.PUH.01.09.00 - Judul.docx'."""
    return f"No. {nomor} - {kode_form} - {judul}.{ext.lstrip('.')}"
