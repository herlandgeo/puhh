"""
services/template_renderer.py
Render dokumen menggunakan file template (.docx/.xlsx) jika tersedia,
fallback ke code-generated jika tidak ada.

Dokumen yang didukung:
  - BAP BASTK  (bap/BAP_BASTK.docx)   → docxtpl
  - BAP BAPB   (bap/BAP_BAPB.docx)    → docxtpl
  - Rekap SKSHHK (rekap/Rekap_SKSHHK.docx) → docxtpl
  - Rekap Penjualan (rekap/Rekap_Penjualan.xlsx) → openpyxl fill
  - Lampiran BAPB  (bap/Lampiran_BAPB.xlsx)      → openpyxl fill
"""

import io
import re
import json as _json
from pathlib import Path
from datetime import datetime

TEMPLATE_DIR = Path(__file__).parent.parent / "templates"


# ── Placeholder helper (untuk template xlsx dengan {{ var }}) ────────────────

def _xlsx_context(data: dict) -> dict:
    """
    Buat context dict lengkap dari data BA untuk replace placeholder {{ }} di xlsx.
    Mendukung semua variabel yang mungkin dipakai user di template.
    """
    nomor_ba   = data.get('nomor_ba', '')
    tanggal_ba = data.get('tanggal_ba', '')
    try:
        d = datetime.fromisoformat(str(tanggal_ba)[:10])
        tahun_ba        = str(d.year)
        bulan_ba        = BULAN_ID[d.month]
        tgl_text        = f"{d.day} {BULAN_ID[d.month]} {d.year}"
        tgl_ddmm        = d.strftime('%d%m')
        tgl_ddmm_yyyy   = d.strftime('%d%m') + '/' + str(d.year)
    except Exception:
        tahun_ba        = ''
        bulan_ba        = ''
        tgl_text        = str(tanggal_ba)
        tgl_ddmm        = ''
        tgl_ddmm_yyyy   = ''

    batang_all  = data.get('batang', [])
    total_vol   = sum(float(b.get('volume_m3') or 0) for b in batang_all)

    return {
        # Nomor & tanggal
        'nomor_ba':         nomor_ba,
        'no_ba':            data.get('no_ba', nomor_ba),
        # Nomor urut saja (ambil angka dari akhir no_ba, misal BAPB-KB-125 → 125)
        'no_urut':          _extract_no_urut(data.get('no_ba', nomor_ba)),
        'nomor':            _extract_no_urut(data.get('no_ba', nomor_ba)),
        'tanggal_ba':        tgl_text,
        'tanggal_ba_raw':    str(tanggal_ba)[:10],
        'tahun_ba':          tahun_ba,
        'bulan_ba':          bulan_ba,
        'tanggal_ddmm':      tgl_ddmm,
        'tanggal_ddmm_yyyy': tgl_ddmm_yyyy,
        # TPK
        'nama_tpk':         data.get('nama_tpk', ''),
        'kode_tpk':         data.get('kode_tpk', ''),
        # Pembeli — alamat & lokasi disingkat agar muat di sel
        'nama_pembeli':     data.get('nama_pembeli', ''),
        'alamat_pembeli':   _abbr(data.get('alamat_pembeli', '')),
        'tujuan_pembeli':   _abbr(data.get('tujuan_pembeli') or data.get('lokasi_bongkar', '')),
        'lokasi_bongkar':   _abbr(data.get('lokasi_bongkar', '')),
        'nama_pembeli_ttd': data.get('nama_pembeli_ttd', '') or data.get('nama_pembeli', ''),
        # Petugas
        'petugas_ganisph':  data.get('petugas_ganisph', ''),
        'no_reg_ganisph':   data.get('no_reg_ganisph', ''),
        # Totals
        'total_batang':     str(len(batang_all)),
        'total_volume':     _vol(total_vol, 4),
        # SKSHHK / DKB
        'no_skshhk':        data.get('no_skshhk', ''),
        'no_dkb':           data.get('no_dkb', ''),
    }


def _extract_no_urut(s: str) -> str:
    """
    Ekstrak nomor urut dari string nomor BA.
    Format yang didukung:
      '130-BA-08042026'        → '130'   (format baru: {num}-BA-{DDMMYYYY})
      'BA-20260408-125'        → '125'   (format lama: BA-{YYYYMMDD}-{num})
      '125/BASTK-KB/0804/2026' → '125'   (format resmi slash)
    """
    import re as _re
    s = str(s or '')
    # Format baru: {num}-BA-{DDMMYYYY}
    m = _re.match(r'^(\d+)-BA-\d{8}$', s)
    if m:
        return m.group(1)
    # Format lama: BA-{YYYYMMDD}-{num}
    m = _re.match(r'^BA-\d{8}-(\d+)$', s)
    if m:
        return m.group(1)
    # Format resmi: {num}/{prefix}/...
    m = _re.match(r'^(\d+)/', s)
    if m:
        return m.group(1)
    # Fallback: ambil bagian angka terpendek (nomor urut biasanya lebih pendek dari tanggal)
    parts = [p.strip() for p in _re.split(r'[-/]', s) if _re.match(r'^\d+$', p.strip())]
    if parts:
        return min(parts, key=len)
    matches = _re.findall(r'\d+', s)
    return matches[-1] if matches else s


def _replace_xlsx_placeholders(ws, ctx: dict, max_row: int | None = None) -> None:
    """
    Ganti semua placeholder {{ variable }} di sel xlsx dengan nilai dari ctx.
    Hanya berjalan pada baris 1..max_row (default: semua baris).
    Sel dengan rumus (dimulai '=') tidak disentuh.
    """
    _PAT = re.compile(r'\{\{\s*(\w+)\s*\}\}')

    def _sub(m):
        return str(ctx.get(m.group(1), m.group(0)))   # biarkan jika key tidak ada

    limit = max_row or ws.max_row
    for row in ws.iter_rows(min_row=1, max_row=limit):
        for cell in row:
            if isinstance(cell.value, str) and '{{' in cell.value:
                if not cell.value.strip().startswith('='):
                    cell.value = _PAT.sub(_sub, cell.value)

BULAN_ID = ["","Januari","Februari","Maret","April","Mei","Juni",
            "Juli","Agustus","September","Oktober","November","Desember"]

# Default styles — dipakai jika config DB belum ada
_DEFAULT_STYLE_LAMPIRAN_BAPB = {
    "header":    {"bg":"1F3864","color":"FFFFFF","bold":True, "size":9},
    "kelompok":  {"bg":"C6EFCE","color":"000000","bold":True, "size":9,"height":14},
    "data":      {"bg":"FFFFFF","color":"000000","bold":False,"size":9,"height":13},
    "data_alt":  {"bg":"F0F7EE","color":"000000","bold":False,"size":9,"height":13},
    "total":     {"bg":"DEEAF1","color":"000000","bold":True, "size":9,"height":14},
    "font":      "Calibri",
    "col_widths":{"A":5,"B":30,"C":16,"D":12,"E":12,"F":12,"G":10,"H":12,"I":22},
}

_DEFAULT_STYLE_REKAP_PENJUALAN = {
    "header":   {"bg":"1F3864","color":"FFFFFF","bold":True, "size":9},
    "data":     {"bg":"FFFFFF","color":"000000","bold":False,"size":9,"height":14},
    "data_alt": {"bg":"F4F8FC","color":"000000","bold":False,"size":9,"height":14},
    "total":    {"bg":"B8D4E8","color":"000000","bold":True, "size":10,"height":16},
    "font":     "Calibri",
}


def _load_content(config_key: str, default: dict) -> dict:
    """Muat konten/teks dari m_konfigurasi_laporan; fallback ke default."""
    try:
        from database import query
        row = query(
            "SELECT nilai FROM m_konfigurasi_laporan WHERE kunci=%s",
            (config_key,), one=True
        )
        if row and row["nilai"]:
            saved = _json.loads(row["nilai"])
            return {**default, **saved}
    except Exception:
        pass
    return default


def _load_style(config_key: str, default: dict) -> dict:
    """Muat style dari m_konfigurasi_laporan; fallback ke default."""
    try:
        from database import query
        row = query(
            "SELECT nilai FROM m_konfigurasi_laporan WHERE kunci=%s",
            (config_key,), one=True
        )
        if row and row["nilai"]:
            saved = _json.loads(row["nilai"])
            # Merge dengan default agar key baru tidak hilang
            merged = {**default}
            for k, v in saved.items():
                if isinstance(v, dict) and isinstance(merged.get(k), dict):
                    merged[k] = {**merged[k], **v}
                else:
                    merged[k] = v
            return merged
    except Exception:
        pass
    return default


def _abbr(text: str) -> str:
    """Singkat kata alamat Indonesia (Kecamatan→Kec., dst.)."""
    if not text:
        return text
    for old, new in [
        ('Kecamatan ', 'Kec. '), ('kecamatan ', 'Kec. '),
        ('Kabupaten ', 'Kab. '), ('kabupaten ', 'Kab. '),
        ('Provinsi ',  'Prov. '), ('provinsi ',  'Prov. '),
        ('Kelurahan ', 'Kel. '), ('kelurahan ', 'Kel. '),
    ]:
        text = text.replace(old, new)
    return text


def _tgl_text(tgl_str):
    """'2026-04-10' → '10 April 2026'"""
    try:
        d = datetime.fromisoformat(str(tgl_str)[:10])
        return f"{d.day} {BULAN_ID[d.month]} {d.year}"
    except Exception:
        return str(tgl_str) if tgl_str else "-"


def _vol(v, dec=4):
    try:
        return f"{float(v):,.{dec}f}".replace(",", "X").replace(".", ",").replace("X", ".")
    except Exception:
        return "-"


def _angka(v):
    """Format angka integer/float."""
    try:
        f = float(v)
        return str(int(round(f))) if f == int(f) else f"{f:.2f}"
    except Exception:
        return "-"


# ── docxtpl renderer ────────────────────────────────────────────────────────

def _render_docx(template_path: Path, context: dict) -> bytes:
    """Render .docx template dengan docxtpl."""
    from docxtpl import DocxTemplate
    tpl = DocxTemplate(str(template_path))
    tpl.render(context)
    buf = io.BytesIO()
    tpl.save(buf)
    buf.seek(0)
    return buf.read()


# ── BAP BASTK ───────────────────────────────────────────────────────────────

def render_bap_bastk(data: dict) -> bytes:
    """
    Render BAP BASTK.
    Coba template file dulu; fallback ke code-generated.
    """
    tpl = TEMPLATE_DIR / "bap" / "BAP_BASTK.docx"
    if tpl.exists():
        return _render_bap_docx(tpl, data, jenis='bastk')
    # Fallback ke docx_service
    from services.docx_service import buat_bap
    return buat_bap(data)


def render_bap_bapb(data: dict) -> bytes:
    """Render BAP BAPB."""
    tpl = TEMPLATE_DIR / "bap" / "BAP_BAPB.docx"
    if tpl.exists():
        return _render_bap_docx(tpl, data, jenis='bapb')
    from services.docx_service import buat_bap_pengukuran
    return buat_bap_pengukuran(data)


_DEFAULT_CONTENT_BAP_BASTK = {
    "judul": "BERITA ACARA SERAH TERIMA KAYU (BASTK)",
    "intro": "Pada hari ini telah diadakan serah terima kayu bulat antara:",
    "pihak1_sebut": "Pihak Pertama (Pemberi)",
    "pihak2_sebut": "Pihak Kedua (Penerima)",
    "penutup": "Demikian Berita Acara ini dibuat dengan sebenarnya dan ditandatangani oleh kedua belah pihak.",
    "col_no": "No.", "col_barcode": "No. Barcode / ID Kayu",
    "col_jenis": "Jenis", "col_panjang": "P (m)",
    "col_dp": "Dp (cm)", "col_du": "Du (cm)", "col_dr": "Dr (cm)",
    "col_vol": "V (m³)", "col_ket": "Ket.",
}
_DEFAULT_CONTENT_BAP_BAPB = {
    **_DEFAULT_CONTENT_BAP_BASTK,
    "judul": "BERITA ACARA PENGUKURAN BERSAMA (BAPB)",
    "intro": "Pada hari ini telah diadakan Pengukuran Bersama kayu bulat antara:",
    "pihak1_sebut": "Pihak Pertama",
    "pihak2_sebut": "Pihak Kedua",
}
_DEFAULT_CONTENT_REKAP_SKSHHK = {
    "judul": "REKAP PENJUALAN KAYU BULAT",
    "sub_judul": "Berdasarkan SKSHHK:",
    "col_no": "No.", "col_barcode": "No. Barcode",
    "col_jenis": "Jenis", "col_panjang": "Panjang (m)",
    "col_dp": "Dp (cm)", "col_du": "Du (cm)", "col_dr": "Dr (cm)",
    "col_vol": "Volume (m³)", "col_ket": "Keterangan",
}


def _render_bap_docx(tpl_path: Path, data: dict, jenis: str) -> bytes:
    """Siapkan context docxtpl untuk BAP (BASTK atau BAPB) dan render."""
    cfg_key = "content_bap_bastk" if jenis == "bastk" else "content_bap_bapb"
    dflt    = _DEFAULT_CONTENT_BAP_BASTK if jenis == "bastk" else _DEFAULT_CONTENT_BAP_BAPB
    content = _load_content(cfg_key, dflt)

    batang_raw = data.get("batang", [])
    batang = []
    for i, b in enumerate(batang_raw, 1):
        batang.append({
            "no":         i,
            "id_barcode": b.get("id_barcode") or b.get("id_kayu", "-"),
            "jenis":      b.get("jenis", "-"),
            "panjang_m":  _angka(b.get("panjang_m")),
            "dp":         _angka(b.get("diameter_pangkal_cm") or b.get("diameter_rata_cm")),
            "du":         _angka(b.get("diameter_ujung_cm")   or b.get("diameter_rata_cm")),
            "dr":         _angka(b.get("diameter_rata_cm")),
            "volume":     _vol(b.get("volume_m3"), 4),
            "keterangan": (b.get("keterangan") or "BAIK : 0"),
        })

    tgl_raw   = data.get("tanggal_ba") or data.get("tanggal", "")
    total_vol = sum(float(b.get("volume_m3") or 0) for b in batang_raw)
    nomor_ba  = data.get("no_ba") or data.get("nomor_ba", "")

    # Bersihkan "No." di awal po_perjanjian agar tidak double "No. No."
    _po = str(data.get("po_perjanjian") or "-").strip()
    if _po != "-":
        _po = re.sub(r'^No\.\s*', '', _po, flags=re.IGNORECASE).strip()

    ctx = {
        # Data dinamis
        "nomor_ba":       _extract_no_urut(nomor_ba),
        "nomor_ba_full":  data.get("nomor_ba") or nomor_ba,
        "tanggal_text":   _tgl_text(tgl_raw),
        "no_skshhk":      data.get("no_skshhk", "-"),
        "no_dkb":         data.get("no_dkb", "-"),
        "pembeli":        data.get("pembeli", "-"),
        "po_perjanjian":  _po,
        "kode_tpk":       data.get("kode_tpk", ""),
        "nama_tpk":       data.get("nama_tpk", "-"),
        "pihak_pertama":  data.get("pihak_pertama", "-"),
        "pihak_kedua":    data.get("pihak_kedua", "-"),
        "no_reg_ganisph": data.get("no_reg_ganisph", "-"),
        "total_batang":   len(batang),
        "total_volume":   _vol(total_vol, 4),
        "batang":         batang,
        # Konten statis dari DB (dapat diedit via Template Editor)
        **content,
    }
    return _render_docx(tpl_path, ctx)


# ── Rekap SKSHHK ────────────────────────────────────────────────────────────

def render_rekap_skshhk(data: dict) -> bytes:
    """Render Rekap SKSHHK."""
    tpl = TEMPLATE_DIR / "rekap" / "Rekap_SKSHHK.docx"
    content   = _load_content("content_rekap_skshhk", _DEFAULT_CONTENT_REKAP_SKSHHK)
    batang_raw = data.get("batang", [])
    batang = []
    for i, b in enumerate(batang_raw, 1):
        batang.append({
            "no":        i,
            "id_barcode":b.get("id_barcode") or b.get("id_kayu", "-"),
            "jenis":     b.get("jenis", "-"),
            "panjang_m": _angka(b.get("panjang_m")),
            "dp":        _angka(b.get("diameter_pangkal_cm") or b.get("diameter_rata_cm")),
            "du":        _angka(b.get("diameter_ujung_cm")   or b.get("diameter_rata_cm")),
            "dr":        _angka(b.get("diameter_rata_cm")),
            "volume":    _vol(b.get("volume_m3"), 4),
        })
    total_vol = sum(float(b.get("volume_m3") or 0) for b in batang_raw)
    ctx = {
        "no_skshhk":    data.get("no_skshhk", "-"),
        "pembeli":      data.get("pembeli", "-"),
        "tanggal":      _tgl_text(data.get("tanggal")),
        "no_dkb":       data.get("no_dkb", "-"),
        "total_batang": len(batang),
        "total_volume": _vol(total_vol, 4),
        "batang":       batang,
        **content,
    }
    if tpl.exists():
        return _render_docx(tpl, ctx)
    from services.docx_service import buat_rekap_skshhk
    return buat_rekap_skshhk(data)


# ── Rekap Penjualan (xlsx) ───────────────────────────────────────────────────

def render_rekap_penjualan(tgl_dari: str, tgl_ke: str, pembeli=None,
                           ttd_ganisph_id=None, ttd_kasie_id=None) -> bytes:
    """
    Render Rekap Penjualan.
    Jika template xlsx ada: load template → fill data → return.
    Fallback: code-generated.
    """
    tpl = TEMPLATE_DIR / "rekap" / "Rekap_Penjualan.xlsx"
    if tpl.exists():
        return _fill_rekap_penjualan_xlsx(tpl, tgl_dari, tgl_ke, pembeli)
    from services.rekap_penjualan_service import buat_rekap_penjualan_xlsx
    return buat_rekap_penjualan_xlsx(tgl_dari, tgl_ke, pembeli,
                                     ttd_ganisph_id=ttd_ganisph_id,
                                     ttd_kasie_id=ttd_kasie_id)


def _fill_rekap_penjualan_xlsx(tpl_path: Path, tgl_dari: str, tgl_ke: str, pembeli) -> bytes:
    """Isi template xlsx Rekap Penjualan dengan data aktual."""
    import openpyxl
    from openpyxl.styles import Font, Alignment, Border, Side, PatternFill
    from database import query

    wb = openpyxl.load_workbook(str(tpl_path))
    ws = wb.active

    # ── Ambil data terlebih dahulu untuk context ─────────────
    from services.rekap_penjualan_service import _query_data, DIAM_ORDER, DIAM_LABEL, KELOMPOK_ORDER
    keys, rdata, po_map = _query_data(tgl_dari, tgl_ke, pembeli)

    try:
        tgl_dari_d = datetime.fromisoformat(str(tgl_dari)[:10])
        tgl_ke_d   = datetime.fromisoformat(str(tgl_ke)[:10])
        periode    = (f"{tgl_dari_d.day} {BULAN_ID[tgl_dari_d.month]} {tgl_dari_d.year}"
                      f" s/d "
                      f"{tgl_ke_d.day} {BULAN_ID[tgl_ke_d.month]} {tgl_ke_d.year}")
    except Exception:
        periode = f"{tgl_dari} s/d {tgl_ke}"

    # ── Context untuk placeholder {{ }} ──────────────────────
    ctx_rekap = {
        'nama_pembeli':   pembeli or 'Semua Pembeli',
        'tgl_dari':       tgl_dari,
        'tgl_ke':         tgl_ke,
        'periode_label':  periode,
        'total_batang':   str(len(keys)),
    }
    # Replace placeholder di header (baris 1-6)
    DATA_START_REKAP = 7
    _replace_xlsx_placeholders(ws, ctx_rekap, max_row=DATA_START_REKAP - 1)

    # ── Isi info header (fallback posisi tetap jika tidak ada placeholder) ──
    if '{{' not in str(ws['C3'].value or ''):
        ws['C3'].value = pembeli or "Semua Pembeli"
    if '{{' not in str(ws['G3'].value or ''):
        ws['G3'].value = f"{tgl_dari} s/d {tgl_ke}"

    thin = Side(style='thin')
    T_ALL = Border(left=thin, right=thin, top=thin, bottom=thin)

    def sf(cell, bold=False, size=9, halign='left', valign='center',
           color='000000', fill_hex=None):
        cell.font      = Font(name='DIN Light', bold=bold, size=size, color=color)
        cell.alignment = Alignment(horizontal=halign, vertical=valign)
        if fill_hex:
            cell.fill = PatternFill('solid', fgColor=fill_hex)
        cell.border = T_ALL

    # Data dimulai di baris 7
    START_ROW = DATA_START_REKAP

    # Hapus semua merge di area data agar bisa ditulis ulang
    merges_to_remove = [str(r) for r in ws.merged_cells.ranges if r.min_row >= START_ROW]
    for m in merges_to_remove:
        ws.unmerge_cells(m)

    # Hapus baris data lama dari START_ROW ke bawah
    ws.delete_rows(START_ROW, ws.max_row - START_ROW + 1)

    row = START_ROW
    no = 1

    for k in keys:
        tgl_str, no_sk, no_dkb, pbl, kelompok = k
        d = rdata[k]
        ws.row_dimensions[row].height = 14

        # Hitung total per baris
        total_btg = sum(d.get(kd, {}).get('b', 0) for kd in DIAM_ORDER)
        total_vol = sum(d.get(kd, {}).get('v', 0) for kd in DIAM_ORDER)

        values = [
            no,
            tgl_str[:10],
            no_sk,
            no_dkb or '-',
            pbl,
            kelompok or '-',
        ]
        # Diameter columns G-L
        for kd in DIAM_ORDER:
            dd = d.get(kd, {})
            if dd.get('b', 0):
                values.append(f"{dd['b']}/{dd['v']:.2f}")
            else:
                values.append('-')
        values.extend([total_btg, round(total_vol, 2)])

        fill = 'F4F8FC' if no % 2 == 0 else 'FFFFFF'
        for col_idx, val in enumerate(values, 1):
            c = ws.cell(row, col_idx, value=val)
            sf(c, size=9,
               halign='center' if col_idx in [1, 7, 8, 9, 10, 11, 12, 13, 14] else 'left',
               fill_hex=fill)
        no += 1
        row += 1

    # ── Grand Total ─────────────────────────────────────────
    total_btg_all = sum(
        sum(rdata[k].get(kd, {}).get('b', 0) for kd in DIAM_ORDER)
        for k in keys
    )
    total_vol_all = sum(
        sum(rdata[k].get(kd, {}).get('v', 0) for kd in DIAM_ORDER)
        for k in keys
    )

    ws.row_dimensions[row].height = 16
    ws.merge_cells(start_row=row, start_column=1, end_row=row, end_column=6)
    c_total = ws.cell(row, 1, value='GRAND TOTAL')
    sf(c_total, bold=True, size=10, halign='center', fill_hex='B8D4E8')
    for col_idx in range(7, 13):
        ws.cell(row, col_idx, value='-').border = T_ALL
    ws.cell(row, 13, value=total_btg_all).border = T_ALL
    ws.cell(row, 14, value=round(total_vol_all, 2)).border = T_ALL

    buf = io.BytesIO()
    wb.save(buf)
    buf.seek(0)
    return buf.read()


# ── Lampiran BAPB (xlsx) ─────────────────────────────────────────────────────

def render_lampiran_bapb(data: dict) -> bytes:
    """
    Render Lampiran BAPB Excel — format resmi ITCI.FRM.PUH.01.10.00.
    Menggunakan bap_excel_service untuk memastikan format No.141 selalu tepat.
    """
    from services.bap_excel_service import buat_lampiran_bapb
    return buat_lampiran_bapb(data)


def _fill_lampiran_bapb_xlsx(tpl_path, data: dict) -> bytes:
    """
    Render Lampiran BAPB Excel dengan struktur resmi ITCI.

    Struktur baris:
      1-5   : Kop surat / logo area (diambil dari template jika ada)
      6-13  : Info PENJUAL / PEMBELI (dinamis)
      14-15 : Header kolom tabel (2 baris)
      16+   : Data batang per kelompok (dinamis)
      setelah data : Tabel ringkasan + blok tanda tangan
    """
    import openpyxl
    from openpyxl.styles import Font, Alignment, Border, Side, PatternFill

    NCOLS      = 9
    DATA_START = 16   # baris pertama data batang

    # ── Style dari database ───────────────────────────────────
    st        = _load_style("style_lampiran_bapb", _DEFAULT_STYLE_LAMPIRAN_BAPB)
    font_name = st.get("font", "DIN Light")
    thin      = Side(style='thin')
    T_ALL     = Border(left=thin, right=thin, top=thin, bottom=thin)

    def _pf(hex6):
        return PatternFill('solid', fgColor=hex6) if hex6 else PatternFill()

    def _sf(cell, s_key, bold_ov=None, halign='center', fill_ov=None, wrap=False):
        s = st.get(s_key, {})
        cell.font = Font(name=font_name,
                         size=s.get('size', 9),
                         bold=bold_ov if bold_ov is not None else s.get('bold', False),
                         color=s.get('color', '000000'))
        cell.fill      = _pf(fill_ov or s.get('bg', 'FFFFFF'))
        cell.border    = T_ALL
        cell.alignment = Alignment(horizontal=halign, vertical='center', wrap_text=wrap)

    def _info(cell, text, bold=False, size=9, halign='left', color='000000'):
        cell.value     = text
        cell.font      = Font(name=font_name, size=size, bold=bold, color=color)
        cell.alignment = Alignment(horizontal=halign, vertical='center')

    # ── Data dinamis ──────────────────────────────────────────
    nama_pembeli     = data.get('nama_pembeli', '')
    alamat_pembeli   = data.get('alamat_pembeli', '')
    tujuan_pembeli   = (data.get('tujuan_pembeli')
                        or data.get('lokasi_bongkar', ''))
    nama_tpk         = data.get('nama_tpk', '')
    nomor_ba         = data.get('nomor_ba', '')
    tanggal_ba       = data.get('tanggal_ba', '')
    petugas          = data.get('petugas_ganisph', '')
    no_reg           = data.get('no_reg_ganisph', '')
    nama_pembeli_ttd = data.get('nama_pembeli_ttd', '') or nama_pembeli

    # ── Context untuk placeholder ─────────────────────────────
    ctx = _xlsx_context(data)

    # ── Workbook ──────────────────────────────────────────────
    if tpl_path and Path(tpl_path).exists():
        # Muat template — pertahankan baris 1-(DATA_START-1)
        wb = openpyxl.load_workbook(str(tpl_path))
        ws = wb.active

        # 1. Replace semua {{ variable }} di baris header (1-15)
        _replace_xlsx_placeholders(ws, ctx, max_row=DATA_START - 1)

        # 2. Aktifkan wrap_text pada sel PEMBELI (kolom E-I, baris 6-13)
        #    agar teks panjang (alamat, loka bongkar) turun ke baris berikutnya
        from openpyxl.styles import Alignment as _Al
        for _r in range(6, DATA_START):
            for _c in range(5, NCOLS + 1):   # kolom E–I = PEMBELI side
                _cell = ws.cell(_r, _c)
                if isinstance(_cell.value, str) and _cell.value.strip():
                    _al = _cell.alignment
                    _cell.alignment = _Al(
                        horizontal=_al.horizontal or 'left',
                        vertical='center',
                        wrap_text=True,
                    )
                    _h = ws.row_dimensions[_r].height
                    if not _h or _h < 24:
                        ws.row_dimensions[_r].height = 24

        # 3. Update sel yang tidak tercakup oleh placeholder replacement
        _tvol           = float(data.get('total_volume') or 0)
        _nomor_bapb     = nomor_ba.replace('BASTK-KB', 'BAPB-KB').replace('BASTK_KB', 'BAPB_KB')
        try:
            # A1: set nomor BA lengkap (placeholder {{ no_urut }}/... tidak akurat)
            ws['A1'].value = (f'Lampiran.  Berita Acara Pengukuran Bersama'
                              f' No. {_nomor_bapb}')
            # PENJUAL: B10 hardcoded di template, B11 pakai {{ volume_m3 }} yg tidak ada di ctx
            ws['B10'].value = f'Loka Muat      :   {nama_tpk}'
            ws['B11'].value = (f'Volume           :    {_tvol:.2f} m\u00b3'
                               if _tvol else 'Volume           :    -')
            # Bersihkan baris continuation sample data
            ws['G12'].value = ''
            ws['G13'].value = ''
        except Exception:
            pass

        # 4. Hapus merge dan baris mulai DATA_START ke bawah
        to_unmerge = [str(r) for r in ws.merged_cells.ranges
                      if r.min_row >= DATA_START]
        for m in to_unmerge:
            ws.unmerge_cells(m)
        if ws.max_row >= DATA_START:
            ws.delete_rows(DATA_START, ws.max_row - DATA_START + 1)

    else:
        # Buat workbook baru dengan struktur lengkap
        wb = openpyxl.Workbook()
        ws = wb.active
        ws.title = 'Lampiran BAPB'
        ws.sheet_view.showGridLines = False

        cw = st.get('col_widths', _DEFAULT_STYLE_LAMPIRAN_BAPB['col_widths'])
        for col_letter, width in cw.items():
            ws.column_dimensions[col_letter].width = float(width)

        h_bg    = st.get('header', {}).get('bg',    '1F3864')
        h_color = st.get('header', {}).get('color', 'FFFFFF')

        # Baris 1-2: area logo / kop (kosong)
        ws.row_dimensions[1].height = 8
        ws.row_dimensions[2].height = 8

        # Baris 3: Judul utama
        ws.merge_cells('A3:I3')
        c = ws['A3']
        c.value = 'DAFTAR KAYU BULAT'
        c.font  = Font(name=font_name, bold=True, size=14, color=h_bg)
        c.alignment = Alignment(horizontal='center', vertical='center')
        ws.row_dimensions[3].height = 22

        # Baris 4: Sub judul
        ws.merge_cells('A4:I4')
        c = ws['A4']
        c.value = 'BATANG PERBATANG'
        c.font  = Font(name=font_name, bold=True, size=12, color=h_bg)
        c.alignment = Alignment(horizontal='center', vertical='center')
        ws.row_dimensions[4].height = 18

        # Baris 5: Nomor & tanggal BA
        ws.merge_cells('A5:I5')
        c = ws['A5']
        c.value = (f'Lampiran BA Pengukuran Bersama  No. '
                   f'{nomor_ba.replace("BASTK-KB","BAPB-KB")}  '
                   f'—  {_tgl_text(tanggal_ba)}')
        c.font      = Font(name=font_name, size=9, italic=True, color='2E4057')
        c.fill      = PatternFill('solid', fgColor='EBF0F8')
        c.alignment = Alignment(horizontal='center', vertical='center')
        ws.row_dimensions[5].height = 14

        # Baris 6: Label PENJUAL / PEMBELI
        ws.row_dimensions[6].height = 14
        ws.merge_cells('B6:E6')
        _info(ws['B6'], 'PENJUAL', bold=True, halign='center', color=h_bg)
        ws.merge_cells('F6:I6')
        _info(ws['F6'], 'PEMBELI', bold=True, halign='center', color=h_bg)

        # Baris 7-13: Detail penjual / pembeli
        ws.row_dimensions[7].height  = 13
        ws.row_dimensions[8].height  = 13
        ws.row_dimensions[9].height  = 13
        ws.row_dimensions[10].height = 13
        ws.row_dimensions[11].height = 13
        ws.row_dimensions[12].height = 13
        ws.row_dimensions[13].height = 8

        ws.merge_cells('B7:E7')
        _info(ws['B7'], 'Nama               :   PT. ITCI Kartika Utama')
        _info(ws['F7'], 'Nama')
        ws.merge_cells('G7:I7')
        _info(ws['G7'], f': {nama_pembeli}')

        ws.merge_cells('B8:E8')
        _info(ws['B8'], 'Alamat            :   Jln. Letjen Suprapto No.2, Balikpapan')
        _info(ws['F8'], 'Alamat')
        ws.merge_cells('G8:I8')
        _info(ws['G8'], f': {_abbr(alamat_pembeli)}')
        ws['G8'].alignment = Alignment(horizontal='left', vertical='center', wrap_text=True)
        ws.row_dimensions[8].height = 24

        ws.merge_cells('B9:E9')
        _info(ws['B9'], '')

        ws.merge_cells('B10:E10')
        _info(ws['B10'], f'Loka Muat      :   {nama_tpk}')
        _info(ws['F10'], 'Loka Bongkar')
        ws.merge_cells('G10:I10')
        _info(ws['G10'], f': {_abbr(tujuan_pembeli)}')
        ws['G10'].alignment = Alignment(horizontal='left', vertical='center', wrap_text=True)
        ws.row_dimensions[10].height = 24

        # Baris 14-15: Header kolom tabel (2 baris, merge vertikal)
        ws.row_dimensions[14].height = 22
        ws.row_dimensions[15].height = 22

        def _hdr2(col_start, col_end, row_end, label):
            """Merge dan set header 2-baris atau 1-baris."""
            ws.merge_cells(start_row=14, start_column=col_start,
                           end_row=row_end, end_column=col_end)
            c = ws.cell(14, col_start, value=label)
            _sf(c, 'header', bold_ov=True, wrap=True)
            # isi border sel lain dalam range merge
            for ri in range(14, row_end + 1):
                for ci in range(col_start, col_end + 1):
                    _sf(ws.cell(ri, ci), 'header', bold_ov=True, wrap=True)

        _hdr2(1, 1, 15, 'No')          # A14:A15
        _hdr2(2, 2, 15, 'ID Barcode')  # B14:B15
        _hdr2(3, 3, 15, 'Jenis Kayu')  # C14:C15
        _hdr2(4, 4, 15, 'Panjang\n(m)')# D14:D15
        # E14:G14 merged (Diameter), sub-header di baris 15
        ws.merge_cells('E14:G14')
        c = ws.cell(14, 5, value='Diameter (cm)')
        _sf(c, 'header', bold_ov=True, wrap=True)
        for ci in (5, 6, 7):
            _sf(ws.cell(14, ci), 'header', bold_ov=True)
        for lbl, ci in [('Ø Pangkal', 5), ('Ø Ujung', 6), ('Ø Rata', 7)]:
            c = ws.cell(15, ci, value=lbl)
            _sf(c, 'header', bold_ov=True, wrap=True)
        _hdr2(8, 8, 15, 'Volume\n(m\u00b3)')  # H14:H15
        _hdr2(9, 9, 15, 'Keterangan')          # I14:I15

        ws.freeze_panes = 'A16'

    # ── Page setup (berlaku untuk kedua path: template dan fallback) ──
    from openpyxl.worksheet.page import PageMargins
    ws.page_setup.paperSize   = 9          # A4
    ws.page_setup.orientation = 'portrait'
    # sheet_properties.pageSetUpPr harus diaktifkan sebelum fitToWidth/Height
    # agar tidak crash AttributeError di openpyxl 3.x dengan template yang di-load
    ws.sheet_properties.pageSetUpPr.fitToPage = True
    ws.page_setup.fitToWidth  = 1
    ws.page_setup.fitToHeight = 0          # biarkan tinggi bebas
    ws.print_options.horizontalCentered = True
    ws.page_margins = PageMargins(
        left=0.236, right=0.236,
        top=0.512,  bottom=0.512,
        header=0.315, footer=0.315,
    )
    ws.oddFooter.center.text = "Page &P of &N"
    ws.oddFooter.center.size = 10
    ws.oddFooter.center.font = "DIN Light"

    # ══════════════════════════════════════════════════════════
    # Tulis data batang mulai baris DATA_START
    # Border sesuai template: outer medium, inner thin
    # ══════════════════════════════════════════════════════════
    _NO  = Side()
    _THN = Side(style='thin')
    _MED = Side(style='medium')
    _DBL = Side(style='double')
    _T_ALL = Border(left=_THN, right=_THN, top=_THN, bottom=_THN)

    def _tbl_border(col):
        """Border tabel: outer medium di A (kol 1) dan I (kol 9), thin sisanya."""
        return Border(
            left   = _MED if col == 1 else _THN,
            right  = _MED if col == 9 else _THN,
            top    = _THN,
            bottom = _THN,
        )

    def _tbl_cell(r, c, val='', bold=False, halign='left', numfmt=None,
                  size=11, valign='center'):
        cell = ws.cell(r, c, value=val)
        cell.font      = Font(name='DIN Light', size=size, bold=bold)
        cell.alignment = Alignment(horizontal=halign, vertical=valign)
        cell.border    = _tbl_border(c)
        if numfmt:
            cell.number_format = numfmt
        return cell

    groups = [
        ('Meranti',        'KEL. MERANTI',        'I'),
        ('Rimba Campuran', 'KEL. RIMBA CAMPURAN',  'II'),
        ('Kayu Indah',     'KEL. KAYU INDAH',      'III'),
    ]
    batang_all = data.get('batang', [])

    def _kelompok(k):
        k = (k or '').lower()
        if 'meranti' in k:             return 'Meranti'
        if 'rimba' in k or k == 'rc': return 'Rimba Campuran'
        return 'Kayu Indah'

    row         = DATA_START
    grp_summary = {}   # grp_key → (count, total_vol)

    for grp_key, grp_label, roman in groups:
        grp = [b for b in batang_all
               if _kelompok(b.get('kelompok_jenis', '')) == grp_key]

        # Header kelompok — sesuai template (tidak merge B-I)
        ws.row_dimensions[row].height = 14
        for c in range(1, NCOLS + 1):
            _tbl_cell(row, c, bold=True,
                      halign='center' if c == 1 else 'left',
                      valign='center')
        ws.cell(row, 1).value = roman
        ws.cell(row, 2).value = grp_label
        row += 1

        grp_vol = 0.0
        grp_no  = 1   # nomor reset per kelompok (sesuai template)
        for b in grp:
            ws.row_dimensions[row].height = 13
            vol  = float(b.get('volume_m3') or 0)
            dpan = float(b.get('diameter_pangkal_cm') or b.get('diameter_rata_cm') or 0)
            dujg = float(b.get('diameter_ujung_cm')   or b.get('diameter_rata_cm') or 0)
            drat = float(b.get('diameter_rata_cm') or 0)
            pjg  = float(b.get('panjang_m') or 0)

            _tbl_cell(row, 1, grp_no,                               halign='center')
            _tbl_cell(row, 2, b.get('id_barcode') or b.get('id_kayu', ''))
            _tbl_cell(row, 3, b.get('jenis', ''))
            _tbl_cell(row, 4, round(pjg, 1) if pjg else '-',        halign='center',
                      numfmt='0.0' if pjg else None)
            _tbl_cell(row, 5, int(round(dpan)) if dpan else '-',    halign='center')
            _tbl_cell(row, 6, int(round(dujg)) if dujg else '-',    halign='center')
            _tbl_cell(row, 7, int(round(drat)) if drat else '-',    halign='center')
            _tbl_cell(row, 8, round(vol, 2) if vol else '-',        halign='right',
                      numfmt='#,##0.00' if vol else None)
            _tbl_cell(row, 9, b.get('keterangan', 'BAIK : 0'))

            grp_vol += vol
            grp_no  += 1
            row     += 1

        # Total kelompok — sesuai template: 'Total' di B right-aligned
        ws.row_dimensions[row].height = 14
        for c in range(1, NCOLS + 1):
            _tbl_cell(row, c, bold=True)
        _tbl_cell(row, 2, 'Total', bold=True, halign='right')
        _tbl_cell(row, 8,
                  round(grp_vol, 2) if grp_vol else '-',
                  bold=True, halign='right',
                  numfmt='#,##0.00' if grp_vol else None)

        grp_summary[grp_key] = (len(grp), round(grp_vol, 2))
        row += 1

    # ── Pemisah ───────────────────────────────────────────────
    ws.row_dimensions[row].height = 6
    row += 1

    # ══════════════════════════════════════════════════════════
    # Tabel Ringkasan — sesuai template Lampiran_BAPB.xlsx
    # Struktur:
    #   SUMM_START   : [A outer] [B='Jenis Kayu' B:SUMM+1 merge] [G='Volume' G:H merge] [I='Keterangan' I:SUMM+1 merge]
    #   SUMM_START+1 : [        ] [sub-header]                    [G='pcs'] [H='m³']    [ ]
    #   SUMM_START+2 : I  | Kel. Meranti        | count | vol | ''
    #   SUMM_START+3 : II | Kel. Rimba Campuran | count | vol | ''
    #   SUMM_START+4 : III| Kel. Kayu Indah     | count | vol | ''
    #   SUMM_START+5 : Grand Total               | count | vol | ''
    # Border: outer medium (A left, I right), F right=thin (separator), G-H thin, double di row SUMM+1 dan SUMM+4
    # ══════════════════════════════════════════════════════════
    SUMM_START = row
    SUMM_END   = SUMM_START + 5

    # Phase 1: Pre-set semua border summary
    for r in range(SUMM_START, SUMM_END + 1):
        for c in range(1, NCOLS + 1):
            b_left   = (_MED if c == 1 else
                        _THN if c in (7, 8, 9) else _NO)
            b_right  = (_MED if c == 9 else
                        _THN if c in (6, 7, 8) else _NO)
            b_top    = _MED if r == SUMM_START else _NO
            b_bottom = (_DBL if r == SUMM_START + 1 else   # bawah header
                        _DBL if r == SUMM_END - 1 else     # bawah data (sebelum Grand Total)
                        _MED if r == SUMM_END else          # outer bottom
                        _NO)
            ws.cell(r, c).border = Border(
                left=b_left, right=b_right, top=b_top, bottom=b_bottom)

    # Phase 2: Header baris SUMM_START dan SUMM_START+1
    ws.row_dimensions[SUMM_START].height     = 14
    ws.row_dimensions[SUMM_START + 1].height = 13

    def _summ_hdr(r, c, val, bold=True, halign='center'):
        cell = ws.cell(r, c, value=val)
        cell.font      = Font(name='DIN Light', size=11, bold=bold)
        cell.alignment = Alignment(horizontal=halign, vertical='center')

    # 'Jenis Kayu' di B — merge B:SUMM_START:SUMM_START+1
    _summ_hdr(SUMM_START, 2, 'Jenis Kayu', halign='left')
    ws.merge_cells(start_row=SUMM_START, start_column=2,
                   end_row=SUMM_START + 1, end_column=2)

    # 'Volume' di G-H — merge G:H pada SUMM_START
    _summ_hdr(SUMM_START, 7, 'Volume')
    ws.merge_cells(start_row=SUMM_START, start_column=7,
                   end_row=SUMM_START, end_column=8)

    # 'Keterangan' di I — merge I:SUMM_START:SUMM_START+1
    _summ_hdr(SUMM_START, 9, 'Keterangan')
    ws.merge_cells(start_row=SUMM_START, start_column=9,
                   end_row=SUMM_START + 1, end_column=9)

    # Sub-header baris SUMM_START+1: pcs dan m³
    _summ_hdr(SUMM_START + 1, 7, 'pcs')
    _summ_hdr(SUMM_START + 1, 8, 'm\u00b3')

    row += 2   # lewati header 2 baris

    # Phase 3: Data kelompok I / II / III
    for roman_lbl, (grp_key, _, _r) in zip(
            ['I', 'II', 'III'], groups):
        cnt, vol = grp_summary.get(grp_key, (0, 0.0))
        ws.row_dimensions[row].height = 13

        # Col A: roman
        cell = ws.cell(row, 1, value=roman_lbl)
        cell.font      = Font(name='DIN Light', size=11)
        cell.alignment = Alignment(horizontal='center', vertical='center')

        # Col B: nama kelompok
        cell = ws.cell(row, 2, value=f'Kel. {grp_key}')
        cell.font      = Font(name='DIN Light', size=11)
        cell.alignment = Alignment(horizontal='left', vertical='center')

        # Col G: pcs
        cell = ws.cell(row, 7, value=cnt if cnt else '-')
        cell.font      = Font(name='DIN Light', size=11)
        cell.alignment = Alignment(horizontal='center', vertical='center')

        # Col H: volume
        if vol:
            cell = ws.cell(row, 8, value=vol)
            cell.number_format = '#,##0.00'
        else:
            cell = ws.cell(row, 8, value='-')
        cell.font      = Font(name='DIN Light', size=11)
        cell.alignment = Alignment(horizontal='right', vertical='center')

        row += 1

    # Phase 4: Grand Total
    total_cnt = sum(v[0] for v in grp_summary.values())
    total_vol_sum = sum(v[1] for v in grp_summary.values())
    ws.row_dimensions[row].height = 14

    cell = ws.cell(row, 2, value='Grand Total')
    cell.font      = Font(name='DIN Light', size=11, bold=True)
    cell.alignment = Alignment(horizontal='left', vertical='center')

    cell = ws.cell(row, 7, value=total_cnt if total_cnt else '-')
    cell.font      = Font(name='DIN Light', size=11, bold=True)
    cell.alignment = Alignment(horizontal='center', vertical='center')

    if total_vol_sum:
        cell = ws.cell(row, 8, value=round(total_vol_sum, 2))
        cell.number_format = '#,##0.00'
    else:
        cell = ws.cell(row, 8, value='-')
    cell.font      = Font(name='DIN Light', size=11, bold=True)
    cell.alignment = Alignment(horizontal='right', vertical='center')
    # SUMM_END = row ✓

    # ══════════════════════════════════════════════════════════
    # Blok Tanda Tangan — sesuai template
    # Kiri A-D (merge), Kanan E-I (merge), halign=center
    # ══════════════════════════════════════════════════════════
    row += 2

    def _ttd_cell(r, col_start, col_end, text, bold=False, underline=False):
        ws.merge_cells(start_row=r, start_column=col_start,
                       end_row=r,   end_column=col_end)
        ul = 'single' if underline else None
        c  = ws.cell(r, col_start, value=text)
        c.font      = Font(name='DIN Light', size=11, bold=bold, underline=ul)
        c.alignment = Alignment(horizontal='center', vertical='center')

    ws.row_dimensions[row].height = 13
    _ttd_cell(row, 1, 4, 'PT ITCI Kartika Utama', bold=True)
    _ttd_cell(row, 5, 9, nama_pembeli_ttd, bold=True)
    row += 1

    ws.row_dimensions[row].height = 13
    _ttd_cell(row, 1, 4, 'GANISPH PKB')
    _ttd_cell(row, 5, 9, 'Pengawas Lapangan')
    row += 1

    for _ in range(4):   # ruang tanda tangan
        ws.row_dimensions[row].height = 13
        row += 1

    ws.row_dimensions[row].height = 13
    _ttd_cell(row, 1, 4, (petugas or '').upper(), bold=True, underline=True)
    _ttd_cell(row, 5, 9, (nama_pembeli_ttd or '').upper(), bold=True, underline=True)
    row += 1

    if no_reg:
        ws.row_dimensions[row].height = 13
        _ttd_cell(row, 1, 4, f'No. Reg : {no_reg}')
        row += 1

    ws.print_area = f'A1:I{row}'

    buf = io.BytesIO()
    wb.save(buf)
    buf.seek(0)
    return buf.read()
