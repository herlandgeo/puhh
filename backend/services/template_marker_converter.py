"""
services/template_marker_converter.py
Auto-convert marker [NAMA] di file .docx menjadi Jinja2 {{ var }} placeholder.
Untuk tabel batang: deteksi row yang mengandung [B_*], inject loop {%tr for b in batang %}.
"""
import re
from pathlib import Path
from docx import Document

# Map [MARKER] → {{ jinja_var }}
MARKER_MAP = {
    # Data umum
    '[NOMOR_BA]':         '{{ nomor_ba }}',
    '[NOMOR_BA_FULL]':    '{{ nomor_ba_full }}',
    '[NO_BA]':            '{{ no_ba }}',
    '[TANGGAL]':          '{{ tanggal_text }}',
    '[TANGGAL_ANGKA]':    '{{ tanggal_angka }}',
    '[TANGGAL_KATA]':     '{{ tanggal_kata }}',
    '[HARI]':             '{{ nama_hari }}',
    '[HARI_BA]':          '{{ hari_ba }}',
    '[BULAN]':            '{{ bulan_ba }}',
    '[TAHUN]':            '{{ tahun_ba }}',
    # Dokumen
    '[NO_SKSHHK]':        '{{ no_skshhk }}',
    '[NO_DKB]':           '{{ no_dkb }}',
    '[PO]':               '{{ po_perjanjian }}',
    '[PO_PERJANJIAN]':    '{{ po_perjanjian }}',
    # Pembeli & TPK
    '[PEMBELI]':          '{{ pembeli }}',
    '[ALAMAT_PEMBELI]':   '{{ alamat_pembeli }}',
    '[TUJUAN_PEMBELI]':   '{{ tujuan_pembeli }}',
    '[LOKASI_BONGKAR]':   '{{ lokasi_bongkar }}',
    '[KODE_TPK]':         '{{ kode_tpk }}',
    '[NAMA_TPK]':         '{{ nama_tpk }}',
    # TTD
    '[GANISPH]':          '{{ pihak_pertama }}',
    '[PIHAK_PERTAMA]':    '{{ pihak_pertama }}',
    '[PEMBELI_TTD]':      '{{ pihak_kedua }}',
    '[PIHAK_KEDUA]':      '{{ pihak_kedua }}',
    '[NO_REG]':           '{{ no_reg_ganisph }}',
    '[GM_OPERASI]':       '{{ gm_operasi }}',
    '[GM_JABATAN]':       '{{ gm_jabatan }}',
    # Total
    '[TOTAL_BATANG]':     '{{ total_batang }}',
    '[TOTAL_BATANG_KATA]':'{{ total_batang_terbilang }}',
    '[TOTAL_VOLUME]':     '{{ total_volume }}',
    '[TOTAL_VOLUME_KATA]':'{{ total_volume_terbilang }}',
    # Per kelompok jenis
    '[BTG_MERANTI]':      '{{ batang_meranti }}',
    '[VOL_MERANTI]':      '{{ volume_meranti }}',
    '[BTG_RC]':           '{{ batang_rc }}',
    '[VOL_RC]':           '{{ volume_rc }}',
    '[BTG_KI]':           '{{ batang_ki }}',
    '[VOL_KI]':           '{{ volume_ki }}',
    # Per kelompok diameter
    '[BTG_D10]': '{{ batang_d10 }}', '[VOL_D10]': '{{ volume_d10 }}',
    '[BTG_D20]': '{{ batang_d20 }}', '[VOL_D20]': '{{ volume_d20 }}',
    '[BTG_D30]': '{{ batang_d30 }}', '[VOL_D30]': '{{ volume_d30 }}',
    '[BTG_D40]': '{{ batang_d40 }}', '[VOL_D40]': '{{ volume_d40 }}',
    '[BTG_D50]': '{{ batang_d50 }}', '[VOL_D50]': '{{ volume_d50 }}',
    '[BTG_D60]': '{{ batang_d60 }}', '[VOL_D60]': '{{ volume_d60 }}',
    # Batang loop fields
    '[B_NO]':         '{{ b.no }}',
    '[B_BARCODE]':    '{{ b.id_barcode }}',
    '[B_JENIS]':      '{{ b.jenis }}',
    '[B_KELOMPOK]':   '{{ b.kelompok }}',
    '[B_PANJANG]':    '{{ b.panjang_m }}',
    '[B_DP]':         '{{ b.dp }}',
    '[B_DU]':         '{{ b.du }}',
    '[B_DR]':         '{{ b.dr }}',
    '[B_VOLUME]':     '{{ b.volume }}',
    '[B_KETERANGAN]': '{{ b.keterangan }}',
}

# Regex untuk deteksi alias custom: [@nama_alias]
ALIAS_PATTERN = re.compile(r'\[@([a-zA-Z][a-zA-Z0-9_]*)\]')


def _replace_in_paragraph(p, mapping):
    """Replace marker dalam paragraf, gabung runs jika perlu agar marker tidak split."""
    # Gabungkan teks lengkap dari semua runs
    full_text = ''.join(r.text for r in p.runs)
    if not any(k in full_text for k in mapping) and not ALIAS_PATTERN.search(full_text):
        return False

    # Ganti marker
    new_text = full_text
    for marker, jinja in mapping.items():
        new_text = new_text.replace(marker, jinja)
    # Ganti alias custom [@nama] → {{ nama }}
    new_text = ALIAS_PATTERN.sub(r'{{ \1 }}', new_text)

    if new_text == full_text:
        return False

    # Tulis ulang: simpan format run pertama, hapus runs lain, set teks baru di run pertama
    if p.runs:
        first = p.runs[0]
        first.text = new_text
        for r in p.runs[1:]:
            r.text = ''
    return True


def _replace_in_cell(cell, mapping):
    changed = False
    for p in cell.paragraphs:
        if _replace_in_paragraph(p, mapping):
            changed = True
    # Nested tables
    for t in cell.tables:
        for row in t.rows:
            for c in row.cells:
                if _replace_in_cell(c, mapping):
                    changed = True
    return changed


def _row_has_loop_marker(row):
    """Cek apakah row mengandung marker [B_*]."""
    for cell in row.cells:
        for p in cell.paragraphs:
            text = ''.join(r.text for r in p.runs)
            if re.search(r'\[B_[A-Z_]+\]', text):
                return True
    return False


def _wrap_row_with_loop(row):
    """Tambah {%tr for b in batang %} di cell pertama, {%tr endfor %} di cell terakhir."""
    if not row.cells:
        return
    first_cell = row.cells[0]
    last_cell  = row.cells[-1]

    # Prepend ke paragraf pertama cell pertama
    if first_cell.paragraphs:
        p = first_cell.paragraphs[0]
        if p.runs:
            p.runs[0].text = '{%tr for b in batang %}' + p.runs[0].text
        else:
            p.add_run('{%tr for b in batang %}')

    # Append ke paragraf terakhir cell terakhir
    if last_cell.paragraphs:
        p = last_cell.paragraphs[-1]
        if p.runs:
            p.runs[-1].text = p.runs[-1].text + '{%tr endfor %}'
        else:
            p.add_run('{%tr endfor %}')


def convert_docx_markers(path: Path) -> dict:
    """
    Buka .docx di `path`, konversi semua marker [NAMA] → Jinja2, dan
    inject loop pada baris tabel yang mengandung [B_*]. Simpan kembali ke path yang sama.

    Return: dict statistik {markers_replaced: int, loop_rows: int}
    """
    doc = Document(str(path))
    stats = {'paragraphs': 0, 'cells': 0, 'loop_rows': 0}

    # 1. Body paragraphs
    for p in doc.paragraphs:
        if _replace_in_paragraph(p, MARKER_MAP):
            stats['paragraphs'] += 1

    # 2. Tables
    for tbl in doc.tables:
        for row in tbl.rows:
            row_is_loop = _row_has_loop_marker(row)
            for cell in row.cells:
                if _replace_in_cell(cell, MARKER_MAP):
                    stats['cells'] += 1
            if row_is_loop:
                _wrap_row_with_loop(row)
                stats['loop_rows'] += 1

    # 3. Headers & footers
    for sec in doc.sections:
        for p in sec.header.paragraphs:
            if _replace_in_paragraph(p, MARKER_MAP):
                stats['paragraphs'] += 1
        for p in sec.footer.paragraphs:
            if _replace_in_paragraph(p, MARKER_MAP):
                stats['paragraphs'] += 1

    doc.save(str(path))
    return stats
