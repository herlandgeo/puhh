"""
Inject Jinja2 placeholders ke template BAP_BASTK.docx dan BAP_BAPB.docx user
yang sudah ada di backend/templates/bap/. Struktur tabel: kelompok jenis × diameter.
Run sekali: docker exec sipuhh_backend python inject_user_template.py
"""
from pathlib import Path
from docx import Document

TPL_DIR = Path(__file__).parent / "templates" / "bap"


def _set_para_text(p, new_text):
    """Ganti seluruh teks paragraf, simpan format run pertama."""
    if p.runs:
        first = p.runs[0]
        first.text = new_text
        for r in p.runs[1:]:
            r.text = ''
    else:
        p.add_run(new_text)


def _set_cell_text(cell, new_text, halign=None):
    """Ganti teks cell (paragraf pertama saja)."""
    if not cell.paragraphs:
        cell.add_paragraph(new_text)
        return
    p = cell.paragraphs[0]
    _set_para_text(p, new_text)


def inject_bastk(path: Path):
    doc = Document(str(path))

    # P2: No : 136/BASTK-KB/1504/2026 → No : {{ nomor_ba_full }}
    if len(doc.paragraphs) > 2:
        _set_para_text(doc.paragraphs[2], 'No : {{ nomor_ba_full }}')

    # P4: "Pada hari ini Rabu Tanggal Lima Belas Bulan April..." → pakai tanggal_kata
    if len(doc.paragraphs) > 4:
        _set_para_text(doc.paragraphs[4],
            'Pada hari ini {{ tanggal_kata }}, kami yang bertanda tangan di bawah ini :')

    # P6,P7: Pihak Pertama (Jurianto / GM Operasi)
    if len(doc.paragraphs) > 6:
        _set_para_text(doc.paragraphs[6], 'Nama\t: {{ gm_operasi }}')
    if len(doc.paragraphs) > 7:
        _set_para_text(doc.paragraphs[7], 'Jabatan\t: {{ gm_jabatan }}')

    # P10,P11: Pihak Kedua (Ruslan / Pengawas Lapangan)
    if len(doc.paragraphs) > 10:
        _set_para_text(doc.paragraphs[10], 'Nama\t: {{ pihak_kedua }}')
    if len(doc.paragraphs) > 11:
        _set_para_text(doc.paragraphs[11], 'Jabatan\t: Pengawas Lapangan')

    # P12: "Dalam hal ini mewakili CV. Berkah Taka Jaya..." → {{ pembeli }}
    if len(doc.paragraphs) > 12:
        _set_para_text(doc.paragraphs[12],
            'Dalam hal ini mewakili {{ pembeli }} dan disebut Pihak Kedua.')

    # P14: PO Perjanjian
    if len(doc.paragraphs) > 14:
        _set_para_text(doc.paragraphs[14],
            'Berdasarkan pada Purchase Order / Perjanjian Jual Beli Kayu Bulat No. '
            '{{ po_perjanjian }}, dengan ini dilakukan serah terima kayu dari Pihak '
            'Pertama kepada Pihak Kedua, adapun rincian sebagai berikut :')

    # Tabel 0: summary kelompok jenis × diameter
    tbl = doc.tables[0]
    _fill_summary_table(tbl)

    # Tabel 1: TTD (BASTK)
    ttd = doc.tables[1]
    if len(ttd.rows) >= 6:
        # R1 col 0: 'CV. Berkah Taka Jaya' (pembeli), col 1: 'PT. ITCI Kartika Utama' (tetap)
        _set_cell_text(ttd.rows[1].cells[0], '{{ pembeli }}')
        # R4: nama TTD
        _set_cell_text(ttd.rows[4].cells[0], '{{ pihak_kedua }}')
        _set_cell_text(ttd.rows[4].cells[1], '{{ gm_operasi }}')
        # R5: jabatan
        _set_cell_text(ttd.rows[5].cells[0], 'Pengawas Lapangan')
        _set_cell_text(ttd.rows[5].cells[1], '{{ gm_jabatan }}')

    doc.save(str(path))
    print(f'BASTK injected: {path}')


def inject_bapb(path: Path):
    doc = Document(str(path))

    # P2: No : 136/BAPB-KB/1504/2026 → No : {{ nomor_ba_full }}
    if len(doc.paragraphs) > 2:
        _set_para_text(doc.paragraphs[2], 'No : {{ nomor_ba_full }}')

    # P4: tanggal
    if len(doc.paragraphs) > 4:
        _set_para_text(doc.paragraphs[4],
            'Pada hari ini {{ tanggal_kata }}, kami yang bertanda tangan di bawah ini :')

    # P6,P7: Pihak Pertama (Rachmad Taufiq / GANISPH PKB)
    if len(doc.paragraphs) > 6:
        _set_para_text(doc.paragraphs[6], 'Nama\t: {{ pihak_pertama }}')
    if len(doc.paragraphs) > 7:
        _set_para_text(doc.paragraphs[7],
            'Jabatan\t: GANISPH PKB PT. ITCI Kartika Utama')

    # P9,P10: Pihak Kedua (Ruslan / Pengawas Lapangan ... CV)
    if len(doc.paragraphs) > 9:
        _set_para_text(doc.paragraphs[9], 'Nama\t: {{ pihak_kedua }}')
    if len(doc.paragraphs) > 10:
        _set_para_text(doc.paragraphs[10],
            'Jabatan\t: Pengawas Lapangan {{ pembeli }}')

    # Tabel 0: sama struktur dengan BASTK
    tbl = doc.tables[0]
    _fill_summary_table(tbl)

    # Tabel 1: TTD (BAPB)
    ttd = doc.tables[1]
    if len(ttd.rows) >= 6:
        # R0: 'CV. Berkah Taka Jaya' → pembeli
        _set_cell_text(ttd.rows[0].cells[0], '{{ pembeli }}')
        # R4: nama
        _set_cell_text(ttd.rows[4].cells[0], '{{ pihak_kedua }}')
        _set_cell_text(ttd.rows[4].cells[1], '{{ pihak_pertama }}')
        # R5: No. Reg
        _set_cell_text(ttd.rows[5].cells[1], 'No. Reg : {{ no_reg_ganisph }}')

    doc.save(str(path))
    print(f'BAPB injected: {path}')


def _fill_summary_table(tbl):
    """
    Isi tabel rekap kelompok jenis × diameter.
    Asumsi struktur (15 rows × 9 cols):
      R0,R1: header (skip)
      R2:    'BATANG PERBATANG' (skip)
      R3:    Meranti pcs    → cols 3-7: batang per diameter, col 8: total
      R4:    Meranti m³     → cols 3-7: volume per diameter, col 8: total
      R5:    Rimba Camp pcs
      R6:    Rimba Camp m³
      R7:    Kayu Indah pcs
      R8:    Kayu Indah m³
      R9:    Total pcs
      R10:   Total m³
      R11:   'NON BATANG PERBATANG' (skip)
      R12:   Kel. RC m³ (non-batang, biarkan '-')
      R13:   Total non-batang
      R14:   Total Keseluruhan

    Mapping kolom diameter:
      Col 3 (idx 3): Ø ≤ 19    → d10
      Col 4 (idx 4): Ø 20-29   → d20
      Col 5 (idx 5): Ø 30-39   → d30
      Col 6 (idx 6): Ø 40-49   → d40
      Col 7 (idx 7): Ø ≥ 50    → d50plus (d50 + d60)
      Col 8 (idx 8): Total
    """
    DIAM_KEYS = ['d10', 'd20', 'd30', 'd40', 'd50plus']  # 5 kolom diameter
    JENIS_ROWS = [
        # (row_pcs_idx, row_vol_idx, jenis_key)
        (3, 4, 'meranti'),
        (5, 6, 'rc'),
        (7, 8, 'ki'),
    ]

    if len(tbl.rows) < 11:
        return

    # Per kelompok jenis: isi baris pcs + m³
    for r_pcs, r_vol, jk in JENIS_ROWS:
        for ci, dk in enumerate(DIAM_KEYS, start=3):
            _set_cell_text(tbl.rows[r_pcs].cells[ci], f'{{{{ batang_{jk}_{dk} }}}}')
            _set_cell_text(tbl.rows[r_vol].cells[ci], f'{{{{ volume_{jk}_{dk} }}}}')
        # Kolom Total (idx 8)
        _set_cell_text(tbl.rows[r_pcs].cells[8], f'{{{{ batang_{jk} }}}}')
        _set_cell_text(tbl.rows[r_vol].cells[8], f'{{{{ volume_{jk} }}}}')

    # R9 Total pcs, R10 Total m³
    for ci, dk in enumerate(DIAM_KEYS, start=3):
        _set_cell_text(tbl.rows[9].cells[ci],  f'{{{{ batang_{dk} }}}}')
        _set_cell_text(tbl.rows[10].cells[ci], f'{{{{ volume_{dk} }}}}')
    _set_cell_text(tbl.rows[9].cells[8],  '{{ total_batang }}')
    _set_cell_text(tbl.rows[10].cells[8], '{{ total_volume }}')

    # R14 Total Keseluruhan (m³)
    if len(tbl.rows) >= 15:
        for ci, dk in enumerate(DIAM_KEYS, start=3):
            _set_cell_text(tbl.rows[14].cells[ci], f'{{{{ volume_{dk} }}}}')
        _set_cell_text(tbl.rows[14].cells[8], '{{ total_volume }}')


if __name__ == '__main__':
    bastk = TPL_DIR / 'BAP_BASTK.docx'
    bapb  = TPL_DIR / 'BAP_BAPB.docx'
    if bastk.exists():
        inject_bastk(bastk)
    else:
        print(f'SKIP: {bastk} tidak ada')
    if bapb.exists():
        inject_bapb(bapb)
    else:
        print(f'SKIP: {bapb} tidak ada')
    print('Selesai. Coba generate BAP dari menu Laporan.')
