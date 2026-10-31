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
import logging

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
        # Pembeli - alamat & lokasi disingkat agar muat di sel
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
        'total_volume':     _vol(total_vol, 2),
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

# Default styles - dipakai jika config DB belum ada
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
        logging.getLogger(__name__).warning("Gagal memuat pengaturan template tersimpan", exc_info=True)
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
        logging.getLogger(__name__).warning("Gagal memuat gaya template tersimpan", exc_info=True)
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


def _dash_int(n):
    """Display: 0 / None → '-', selain itu integer string."""
    try:
        i = int(n or 0)
        return "-" if i == 0 else str(i)
    except Exception:
        return "-"


def _dash_vol(v, dec=2):
    """Display: 0 / None → '-', selain itu volume terformat."""
    try:
        f = float(v or 0)
        return "-" if f == 0 else _vol(f, dec)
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


def _compute_bap_context(data: dict, jenis: str) -> dict:
    """Hitung context dict lengkap untuk BAP (BASTK/BAPB) - dipakai render & preview."""
    from services.docx_service import _terbilang, _tgl_kata, _HARI_ID

    cfg_key = "content_bap_bastk" if jenis == "bastk" else "content_bap_bapb"
    dflt    = _DEFAULT_CONTENT_BAP_BASTK if jenis == "bastk" else _DEFAULT_CONTENT_BAP_BAPB
    content = _load_content(cfg_key, dflt)

    batang_raw_all = data.get("batang", [])
    # Pisah BPB (Batang Perbatang, ada diameter) vs NBPB (stapel meter, NULL diameter)
    batang_raw  = [b for b in batang_raw_all if float(b.get('diameter_rata_cm') or 0) > 0]
    nbpb_raw    = [b for b in batang_raw_all if float(b.get('diameter_rata_cm') or 0) <= 0]
    batang = []
    for i, b in enumerate(batang_raw, 1):
        batang.append({
            "no":         i,
            "id_barcode": b.get("id_barcode") or b.get("id_kayu", "-"),
            "jenis":      b.get("jenis", "-"),
            "kelompok":   b.get("kelompok_jenis", "-"),
            "panjang_m":  _angka(b.get("panjang_m")),
            "dp":         _angka(b.get("diameter_pangkal_cm") or b.get("diameter_rata_cm")),
            "du":         _angka(b.get("diameter_ujung_cm")   or b.get("diameter_rata_cm")),
            "dr":         _angka(b.get("diameter_rata_cm")),
            "volume":     _vol(b.get("volume_m3"), 2),
            "volume_4d":  _vol(b.get("volume_m3"), 2),
            "keterangan": (b.get("keterangan") or "BAIK : 0"),
        })
    # NBPB list (untuk template yang ingin iterasi stapel terpisah)
    batang_nbpb = []
    for i, b in enumerate(nbpb_raw, 1):
        batang_nbpb.append({
            "no":         i,
            "id_barcode": b.get("id_barcode") or b.get("id_kayu", "-"),
            "jenis":      b.get("jenis", "-"),
            "kelompok":   b.get("kelompok_jenis") or b.get("jenis", "-"),
            "volume":     _vol(b.get("volume_m3"), 2),
            "volume_4d":  _vol(b.get("volume_m3"), 2),
            "keterangan": (b.get("keterangan") or "BAIK : 0"),
        })

    tgl_raw   = data.get("tanggal_ba") or data.get("tanggal", "")
    # Total volume mencakup BPB + NBPB (stapel)
    total_vol = sum(float(b.get("volume_m3") or 0) for b in batang_raw_all)
    nomor_ba  = data.get("no_ba") or data.get("nomor_ba", "")

    # ── Hitung per kelompok jenis ───────────────────────────────────
    def _grp_match(k_raw, target):
        k = (k_raw or '').lower()
        if target == 'meranti':         return 'meranti' in k
        if target == 'rimba_campuran':  return 'rimba' in k or k == 'rc'
        if target == 'kayu_indah':      return 'kayu indah' in k or k == 'ki'
        return False

    def _grp_stats(target):
        items = [b for b in batang_raw if _grp_match(b.get('kelompok_jenis'), target)]
        cnt = len(items)
        vol = sum(float(b.get('volume_m3') or 0) for b in items)
        return cnt, vol

    cnt_mr, vol_mr = _grp_stats('meranti')
    cnt_rc, vol_rc = _grp_stats('rimba_campuran')
    cnt_ki, vol_ki = _grp_stats('kayu_indah')

    # ── Hitung per kelompok diameter ────────────────────────────────
    DIAM_RANGES = [
        ('d10', 10, 20),   # 10-19
        ('d20', 20, 30),   # 20-29
        ('d30', 30, 40),   # 30-39
        ('d40', 40, 50),   # 40-49
        ('d50', 50, 60),   # 50-59
        ('d60', 60, 999),  # 60+
    ]
    diam_stats = {}
    for key, lo, hi in DIAM_RANGES:
        items = [b for b in batang_raw
                 if lo <= float(b.get('diameter_rata_cm') or 0) < hi]
        diam_stats[key] = (len(items), sum(float(b.get('volume_m3') or 0) for b in items))

    # ── Cross: kelompok jenis × kelompok diameter ────────────────────
    cross_stats = {}  # 'meranti_d30' → (count, vol)
    for gkey in ('meranti', 'rc', 'ki'):
        target = {'meranti': 'meranti', 'rc': 'rimba_campuran', 'ki': 'kayu_indah'}[gkey]
        for dkey, lo, hi in DIAM_RANGES:
            items = [b for b in batang_raw
                     if _grp_match(b.get('kelompok_jenis'), target)
                     and lo <= float(b.get('diameter_rata_cm') or 0) < hi]
            cross_stats[f'{gkey}_{dkey}'] = (
                len(items),
                sum(float(b.get('volume_m3') or 0) for b in items),
            )

    # ── Tanggal varian ──────────────────────────────────────────────
    tahun_ba = bulan_ba = hari_ba = tgl_hari_ba = ''
    tgl_angka = ''
    tgl_kata  = ''
    try:
        d = datetime.fromisoformat(str(tgl_raw)[:10])
        tahun_ba    = str(d.year)
        bulan_ba    = BULAN_ID[d.month]
        hari_ba     = str(d.day)
        tgl_hari_ba = _HARI_ID[d.weekday()]
        tgl_angka   = d.strftime('%d/%m/%Y')
        tgl_kata    = _tgl_kata(d)
    except Exception:
        logging.getLogger(__name__).warning("Tanggal BA tidak bisa diurai", exc_info=True)

    # ── Terbilang totals ────────────────────────────────────────────
    total_batang_kata = _terbilang(len(batang)).title() if batang else 'Nol'
    try:
        vol_int = int(round(total_vol))
        total_volume_kata = _terbilang(vol_int).title() + ' Koma ' + \
                            ' '.join(_terbilang(int(d)).title() for d in
                                     f"{total_vol:.4f}".split('.')[1])
    except Exception:
        total_volume_kata = ''

    # Bersihkan "No." di awal po_perjanjian agar tidak double "No. No."
    _po = str(data.get("po_perjanjian") or "-").strip()
    if _po != "-":
        _po = re.sub(r'^No\.\s*', '', _po, flags=re.IGNORECASE).strip()

    ctx = {
        # Data dinamis
        "nomor_ba":       _extract_no_urut(nomor_ba),
        "nomor_ba_full":  data.get("nomor_ba") or nomor_ba,
        "no_ba":          data.get("no_ba") or nomor_ba,
        # Tanggal - pilih format sesuai kebutuhan
        "tanggal_text":   _tgl_text(tgl_raw),            # "10 April 2026"
        "tanggal_angka":  tgl_angka,                      # "10/04/2026"
        "tanggal_kata":   tgl_kata,                       # "Rabu Tanggal Sepuluh Bulan April Tahun Dua Ribu Dua Puluh Enam"
        "tahun_ba":       tahun_ba,                       # "2026"
        "bulan_ba":       bulan_ba,                       # "April"
        "hari_ba":        hari_ba,                        # "10"
        "nama_hari":      tgl_hari_ba,                    # "Rabu"
        # Info dokumen
        "no_skshhk":      data.get("no_skshhk", "-"),
        "no_dkb":         data.get("no_dkb", "-"),
        "pembeli":        data.get("pembeli", "-"),
        "alamat_pembeli": data.get("alamat_pembeli", "-"),
        "tujuan_pembeli": data.get("tujuan_pembeli") or data.get("lokasi_bongkar", "-"),
        "lokasi_bongkar": data.get("lokasi_bongkar", "-"),
        "po_perjanjian":  _po,
        "kode_tpk":       data.get("kode_tpk", ""),
        "nama_tpk":       data.get("nama_tpk", "-"),
        "pihak_pertama":  data.get("pihak_pertama", "-"),
        "pihak_kedua":    data.get("pihak_kedua", "-"),
        "no_reg_ganisph": data.get("no_reg_ganisph", "-"),
        # GM / pimpinan
        "gm_operasi":     data.get("gm_operasi", "-"),
        "gm_jabatan":     data.get("gm_jabatan", "-"),
        # Totals - display (0→'-') + raw numeric (_n)
        "total_batang":            _dash_int(len(batang)),
        "total_batang_n":          len(batang),
        "total_batang_terbilang":  total_batang_kata,
        "total_volume":            _dash_vol(total_vol, 2),
        "total_volume_4d":         _dash_vol(total_vol, 2),
        "total_volume_n":          round(total_vol, 2),
        "total_volume_angka":      f"{total_vol:.2f}",
        "total_volume_terbilang":  total_volume_kata,
        # Per kelompok jenis - display + raw
        "batang_meranti":           _dash_int(cnt_mr),
        "batang_meranti_n":         cnt_mr,
        "batang_meranti_terbilang": _terbilang(cnt_mr).title() if cnt_mr else 'Nol',
        "volume_meranti":           _dash_vol(vol_mr, 2),
        "volume_meranti_n":         round(vol_mr, 2),
        "batang_rc":                _dash_int(cnt_rc),
        "batang_rc_n":              cnt_rc,
        "batang_rc_terbilang":      _terbilang(cnt_rc).title() if cnt_rc else 'Nol',
        "volume_rc":                _dash_vol(vol_rc, 2),
        "volume_rc_n":              round(vol_rc, 2),
        "batang_ki":                _dash_int(cnt_ki),
        "batang_ki_n":              cnt_ki,
        "batang_ki_terbilang":      _terbilang(cnt_ki).title() if cnt_ki else 'Nol',
        "volume_ki":                _dash_vol(vol_ki, 2),
        "volume_ki_n":              round(vol_ki, 2),
        # Data list batang
        "batang":         batang,
        # Konten statis dari DB (dapat diedit via Template Editor)
        **content,
    }
    # ── NBPB (stapel) volume per kelompok jenis ──────────────────────
    def _nbpb_vol(target):
        return sum(float(b.get('volume_m3') or 0) for b in nbpb_raw
                   if _grp_match(b.get('kelompok_jenis') or b.get('jenis'), target))
    vol_nbpb_mr = _nbpb_vol('meranti')
    vol_nbpb_rc = _nbpb_vol('rimba_campuran')
    vol_nbpb_ki = _nbpb_vol('kayu_indah')
    vol_nbpb_total = vol_nbpb_mr + vol_nbpb_rc + vol_nbpb_ki

    # Section I (BATANG PERBATANG) BPB only - diam_stats / cross_stats TIDAK ditambah NBPB.
    # Placeholder Total Keseluruhan disediakan terpisah sebagai volume_total_* di bawah.

    # Total Keseluruhan = BPB + NBPB (NBPB hanya di kolom d10)
    ctx.update({
        "volume_total_d10":   _dash_vol(diam_stats['d10'][1]  + vol_nbpb_total, 2),
        "volume_total_d20":   _dash_vol(diam_stats['d20'][1],                    2),
        "volume_total_d30":   _dash_vol(diam_stats['d30'][1],                    2),
        "volume_total_d40":   _dash_vol(diam_stats['d40'][1],                    2),
        "volume_total_d50plus": _dash_vol(diam_stats['d50'][1] + diam_stats['d60'][1], 2),
        "volume_total":       _dash_vol(total_vol, 2),
        "volume_total_n":     round(total_vol, 2),
    })

    # NBPB placeholders - jumlah selalu '-' (no per-batang), volume per kelompok
    ctx.update({
        "batang_nbpb":            '-',
        "batang_nbpb_n":          0,
        "volume_nbpb":            _dash_vol(vol_nbpb_total, 2),
        "volume_nbpb_n":          round(vol_nbpb_total, 2),
        "batang_nbpb_meranti":    '-',
        "volume_nbpb_meranti":    _dash_vol(vol_nbpb_mr, 2),
        "volume_nbpb_meranti_n":  round(vol_nbpb_mr, 2),
        "batang_nbpb_rc":         '-',
        "volume_nbpb_rc":         _dash_vol(vol_nbpb_rc, 2),
        "volume_nbpb_rc_n":       round(vol_nbpb_rc, 2),
        "batang_nbpb_ki":         '-',
        "volume_nbpb_ki":         _dash_vol(vol_nbpb_ki, 2),
        "volume_nbpb_ki_n":       round(vol_nbpb_ki, 2),
        "batang_nbpb_list":       batang_nbpb,
        "has_nbpb":               vol_nbpb_total > 0,
    })

    # Range gabungan: d50plus = d50 + d60 (untuk template "Ø ≥ 50")
    cnt_d50plus = diam_stats['d50'][0] + diam_stats['d60'][0]
    vol_d50plus = diam_stats['d50'][1] + diam_stats['d60'][1]
    diam_stats['d50plus'] = (cnt_d50plus, vol_d50plus)

    # Per kelompok jenis × d50plus
    for gkey in ('meranti', 'rc', 'ki'):
        c50 = cross_stats[f'{gkey}_d50'][0] + cross_stats[f'{gkey}_d60'][0]
        v50 = cross_stats[f'{gkey}_d50'][1] + cross_stats[f'{gkey}_d60'][1]
        cross_stats[f'{gkey}_d50plus'] = (c50, v50)

    # Inject per kelompok diameter (display + raw)
    for dkey, (cnt, vol) in diam_stats.items():
        ctx[f'batang_{dkey}']           = _dash_int(cnt)
        ctx[f'batang_{dkey}_n']         = cnt
        ctx[f'batang_{dkey}_terbilang'] = _terbilang(cnt).title() if cnt else 'Nol'
        ctx[f'volume_{dkey}']           = _dash_vol(vol, 2)
        ctx[f'volume_{dkey}_n']         = round(vol, 2)
        ctx[f'volume_{dkey}_4d']        = _dash_vol(vol, 2)

    # Inject cross-combo kelompok jenis × diameter (display + raw)
    for ck, (cnt, vol) in cross_stats.items():
        ctx[f'batang_{ck}']           = _dash_int(cnt)
        ctx[f'batang_{ck}_n']         = cnt
        ctx[f'batang_{ck}_terbilang'] = _terbilang(cnt).title() if cnt else 'Nol'
        ctx[f'volume_{ck}']           = _dash_vol(vol, 2)
        ctx[f'volume_{ck}_n']         = round(vol, 2)
        ctx[f'volume_{ck}_4d']        = _dash_vol(vol, 2)

    # Inject custom aliases yang user definisikan
    try:
        from database import query
        row = query("SELECT nilai FROM m_konfigurasi_laporan WHERE kunci='custom_aliases'", one=True)
        if row and row["nilai"]:
            aliases = _json.loads(row["nilai"])
            from jinja2 import Environment
            env = Environment()
            for alias, source in aliases.items():
                source = str(source).strip()
                if not source:
                    continue
                # Cek simple var ref dulu
                if source in ctx:
                    ctx[alias] = ctx[source]
                else:
                    # Eval ekspresi Jinja2
                    try:
                        expr = env.compile_expression(source)
                        val  = expr(ctx)
                        # Format display: 0 → '-', float → 2d, lain apa adanya
                        if isinstance(val, (int, float)):
                            if val == 0:
                                ctx[alias] = '-'
                            elif isinstance(val, float):
                                ctx[alias] = _vol(val, 2)
                            else:
                                ctx[alias] = val
                        else:
                            ctx[alias] = val if val not in (None, '') else '-'
                        # Raw numeric variant
                        if isinstance(val, (int, float)):
                            ctx[f'{alias}_n'] = val
                    except Exception:
                        ctx[alias] = f'<error: {source}>'
    except Exception:
        logging.getLogger(__name__).warning("Pengisian variabel template gagal", exc_info=True)

    return ctx


def _render_bap_docx(tpl_path: Path, data: dict, jenis: str) -> bytes:
    """Render BAP dengan docxtpl."""
    ctx = _compute_bap_context(data, jenis)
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
            "volume":    _vol(b.get("volume_m3"), 2),
        })
    total_vol = sum(float(b.get("volume_m3") or 0) for b in batang_raw)
    ctx = {
        "no_skshhk":    data.get("no_skshhk", "-"),
        "pembeli":      data.get("pembeli", "-"),
        "tanggal":      _tgl_text(data.get("tanggal")),
        "no_dkb":       data.get("no_dkb", "-"),
        "total_batang": len(batang),
        "total_volume": _vol(total_vol, 2),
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
    Render Lampiran BAPB Excel.
    Jika template user diupload di templates/bap/Lampiran_BAPB.xlsx → pakai itu (isi data sesuai struktur).
    Fallback: bap_excel_service code-generated (format ITCI.FRM.PUH.01.10.00 baku).
    """
    tpl = TEMPLATE_DIR / "bap" / "Lampiran_BAPB.xlsx"
    if tpl.exists():
        try:
            return _fill_user_lampiran_bapb(tpl, data)
        except Exception:
            logging.getLogger(__name__).warning("Pengisian template Lampiran BAPB user gagal, pakai code-gen", exc_info=True)
    from services.bap_excel_service import buat_lampiran_bapb
    return buat_lampiran_bapb(data)


def _fill_user_lampiran_bapb(tpl_path: Path, data: dict) -> bytes:
    """
    Isi template Lampiran BAPB user dengan data BA.

    Struktur template user (diasumsikan, kolom B-J / index 2-10):
      Row 1:   Lampiran.  Berita Acara Pengukuran Bersama No. {nomor_ba}
      Row 3:   DAFTAR KAYU BULAT
      Row 4:   BATANG PERBATANG
      Row 5:   NO. SKSHHK : ...
      Row 7:   PENJUAL (col C/3) | PEMBELI (col G/7)
      Row 8:   Nama (penjual) | Nama : {pembeli}
      Row 9:   Alamat (penjual statis) | Alamat : {alamat_pembeli}
      Row 10:  cont alamat | cont
      Row 11:  Loka Muat : {nama_tpk} | Tujuan : {tujuan_pembeli}
      Row 12:  Volume : {total_volume} m³ | Loka Bongkar : {lokasi_bongkar}
      Row 15-16: Header tabel (2 baris merge)
      Row 17:  I KEL. MERANTI (group header)
      Row 18+: data
      Row N:   Total (terakhir per kelompok)

    Output: ulangi pola per kelompok jenis (I/II/III) dengan data nyata.
    """
    import openpyxl
    from openpyxl.styles import Font, Alignment, Border, Side, PatternFill
    from copy import copy

    wb = openpyxl.load_workbook(str(tpl_path))
    ws = wb.active

    nomor_ba       = data.get('nomor_ba', '')
    no_skshhk      = data.get('no_skshhk', '')
    nama_tpk       = data.get('nama_tpk', '')
    total_volume   = float(data.get('total_volume') or 0)
    nama_pembeli   = data.get('nama_pembeli', '')
    alamat_pembeli = data.get('alamat_pembeli', '')
    tujuan_pembeli = data.get('tujuan_pembeli') or data.get('lokasi_bongkar', '')
    lokasi_bongkar = data.get('lokasi_bongkar', '')
    petugas        = data.get('petugas_ganisph', '')
    no_reg         = data.get('no_reg_ganisph', '')
    nama_pembeli_ttd = data.get('nama_pembeli_ttd') or nama_pembeli
    tanggal_ba     = data.get('tanggal_ba', '')
    nomor_bapb     = str(nomor_ba).replace('BASTK-KB', 'BAPB-KB').replace('BASTK_KB', 'BAPB_KB')

    # ── Helper replace placeholder dalam string ─────────────────────
    def _sub_cell(r, c, replacements):
        """Ganti substring di cell (r,c) sesuai replacements list of (old, new)."""
        cell = ws.cell(r, c)
        if not isinstance(cell.value, str):
            return
        v = cell.value
        for old, new in replacements:
            if old in v:
                v = v.replace(old, new)
        cell.value = v

    # ── 1. Header: nomor BA, SKSHHK ────────────────────────────────
    # Row 1 col B (2): "Lampiran. Berita Acara Pengukuran Bersama No. {old}"
    c1 = ws.cell(1, 2)
    if isinstance(c1.value, str):
        # Ganti seluruh teks, pertahankan format
        c1.value = f'Lampiran.  Berita Acara Pengukuran Bersama No. {nomor_bapb}'

    # Row 5 col B: "NO. SKSHHK : ..."
    c5 = ws.cell(5, 2)
    if isinstance(c5.value, str):
        c5.value = f'NO. SKSHHK : {no_skshhk}'

    # ── 2. Penjual block (rows 8-12, col C/3) ───────────────────────
    # Loka Muat di row 11 col 3, Volume di row 12 col 3
    if isinstance(ws.cell(11, 3).value, str) and 'Loka Muat' in ws.cell(11, 3).value:
        ws.cell(11, 3).value = f'Loka Muat      :   {nama_tpk}'
    if isinstance(ws.cell(12, 3).value, str) and 'Volume' in ws.cell(12, 3).value:
        ws.cell(12, 3).value = f'Volume           :   {total_volume:.2f} m³'

    # ── 3. Pembeli block (rows 8-12, col H/8) - split panjang ke baris bawah ───
    def _split_addr(text, max_len=55):
        """Split di delimiter administratif. Prioritas: Kab > Prov > Kec > Kel > koma."""
        if not text or len(text) <= max_len:
            return text, ''
        # Prioritas split - coba satu per satu
        for d in [' Kab.', ' Prov.', ' Kec.', ' Kel.', ', ']:
            pos = text.find(d)
            # Hanya split jika delimiter tidak di awal (jaga supaya row 1 tidak kosong)
            if pos > 5:
                return text[:pos].strip(), text[pos:].strip()
        # Fallback: split di spasi terdekat max_len
        pos = text.rfind(' ', 0, max_len)
        if pos > 0:
            return text[:pos].strip(), text[pos:].strip()
        return text, ''

    if isinstance(ws.cell(8, 8).value, str):
        ws.cell(8, 8).value = f': {nama_pembeli}'

    # Alamat: row 9 → row 10 (continuation, indent 2 spasi sejajar dgn 'Jln.')
    a1, a2 = _split_addr(_abbr(alamat_pembeli))
    ws.cell(9,  8).value = f': {a1}'
    ws.cell(10, 8).value = f'  {a2}' if a2 else ''

    # Tujuan: row 11 (umumnya pendek, single line)
    ws.cell(11, 8).value = f': {_abbr(tujuan_pembeli)}'

    # Bersihkan residual cell row 14 col 8 (sisa template lama)
    if isinstance(ws.cell(14, 8).value, str):
        ws.cell(14, 8).value = None

    # Loka bongkar: row 12 → row 13 (continuation jika panjang, indent 2 spasi)
    l1, l2 = _split_addr(_abbr(lokasi_bongkar))
    ws.cell(12, 8).value = f': {l1}'
    if l2:
        ws.cell(13, 8).value = f'  {l2}'
        # Mirror style dari row 12 ke row 13
        from copy import copy as _copy
        for col in range(1, ws.max_column + 1):
            src = ws.cell(12, col)
            dst = ws.cell(13, col)
            dst.border    = _copy(src.border)
            dst.font      = _copy(src.font)
            dst.alignment = _copy(src.alignment)
            dst.fill      = _copy(src.fill)
    else:
        # Alamat muat satu baris: kosongkan sisa baris lanjutan dari templat (data contoh BA lama).
        ws.cell(13, 8).value = None

    # ── 4. Detect & capture row templates ───────────────────────────
    # Cari row pertama yang mengandung 'KEL.' di col C (3) → group header
    GROUP_HEADER_ROW = None
    DATA_SAMPLE_ROW  = None
    TOTAL_SAMPLE_ROW = None
    for r in range(15, min(ws.max_row + 1, 35)):
        v = ws.cell(r, 3).value
        if isinstance(v, str):
            if 'KEL.' in v.upper() and GROUP_HEADER_ROW is None:
                GROUP_HEADER_ROW = r
                DATA_SAMPLE_ROW  = r + 1
            elif v.strip().lower() == 'total' and GROUP_HEADER_ROW is not None:
                TOTAL_SAMPLE_ROW = r
                break
    if not GROUP_HEADER_ROW:
        GROUP_HEADER_ROW = 17
        DATA_SAMPLE_ROW  = 18
        TOTAL_SAMPLE_ROW = 24

    # Capture style per cell di tiga row template
    def _capture_row(r):
        styles = []
        for c in range(1, ws.max_column + 1):
            cell = ws.cell(r, c)
            styles.append({
                'font':      copy(cell.font),
                'fill':      copy(cell.fill),
                'border':    copy(cell.border),
                'alignment': copy(cell.alignment),
                'number_format': cell.number_format,
            })
        return styles
    grp_styles  = _capture_row(GROUP_HEADER_ROW)
    data_styles = _capture_row(DATA_SAMPLE_ROW)
    tot_styles  = _capture_row(TOTAL_SAMPLE_ROW)

    # ── Cari rekap summary table di bawah (header "Jenis Kayu" + grand total) ──
    SUMM_HDR_ROW = None
    SUMM_SUB_ROW = None
    SUMM_DATA_ROW = None
    SUMM_TOTAL_ROW = None
    for r in range(TOTAL_SAMPLE_ROW + 1, min(ws.max_row + 1, 50)):
        v = ws.cell(r, 3).value
        if isinstance(v, str) and v.strip().lower() == 'jenis kayu':
            SUMM_HDR_ROW = r
            SUMM_SUB_ROW = r + 1
            SUMM_DATA_ROW = r + 2
        elif isinstance(v, str) and v.strip().lower() == 'grand total':
            SUMM_TOTAL_ROW = r
            break
    summ_hdr_styles  = _capture_row(SUMM_HDR_ROW)  if SUMM_HDR_ROW  else None
    summ_sub_styles  = _capture_row(SUMM_SUB_ROW)  if SUMM_SUB_ROW  else None
    summ_data_styles = _capture_row(SUMM_DATA_ROW) if SUMM_DATA_ROW else None
    summ_tot_styles  = _capture_row(SUMM_TOTAL_ROW) if SUMM_TOTAL_ROW else None

    # ── Capture TTD style rows ──────────────────────────────────────
    # Cari row TTD ("PT ITCI Kartika Utama" di col B/2)
    TTD_TOP_ROW = None
    TTD_NAME_ROW = None
    TTD_REG_ROW = None
    for r in range(SUMM_TOTAL_ROW or 38, min(ws.max_row + 1, 60)):
        v = ws.cell(r, 2).value
        if isinstance(v, str):
            if 'PT ITCI' in v and TTD_TOP_ROW is None:
                TTD_TOP_ROW = r
            elif 'No. Reg' in v:
                TTD_REG_ROW = r
            elif v.strip().isupper() and len(v.strip()) > 3 and 'GANISPH' not in v and 'PT' not in v:
                TTD_NAME_ROW = r  # nama TTD (uppercase)
    ttd_top_styles  = _capture_row(TTD_TOP_ROW)  if TTD_TOP_ROW  else None
    ttd_name_styles = _capture_row(TTD_NAME_ROW) if TTD_NAME_ROW else None
    ttd_reg_styles  = _capture_row(TTD_REG_ROW)  if TTD_REG_ROW  else None

    # ── 5. Bersihkan baris dari GROUP_HEADER_ROW ke bawah ──────────
    last_row = ws.max_row
    to_unmerge = [str(m) for m in ws.merged_cells.ranges if m.min_row >= GROUP_HEADER_ROW]
    for m in to_unmerge:
        ws.unmerge_cells(m)
    if last_row >= GROUP_HEADER_ROW:
        ws.delete_rows(GROUP_HEADER_ROW, last_row - GROUP_HEADER_ROW + 1)

    # ── Hapus semua gambar (TTD signatures dll) ────────────────────
    ws._images = []

    # ── 6. Group data per kelompok jenis ───────────────────────────
    _batang_all_full = data.get('batang', [])
    # Pisah BPB (Batang Perbatang) vs NBPB (stapel meter, no diameter)
    batang_all = [b for b in _batang_all_full if float(b.get('diameter_rata_cm') or 0) > 0]
    stapel_all = [b for b in _batang_all_full if float(b.get('diameter_rata_cm') or 0) <= 0]

    def _grp_key(k):
        k = (k or '').lower()
        if 'meranti' in k: return 'Meranti'
        if 'rimba'   in k or k == 'rc': return 'Rimba Campuran'
        return 'Kayu Indah'

    groups = [
        ('Meranti',        'KEL. MERANTI',         'I'),
        ('Rimba Campuran', 'KEL. RIMBA CAMPURAN',  'II'),
        ('Kayu Indah',     'KEL. KAYU INDAH',      'III'),
    ]

    def _force_din(cell, bold=None, size=None):
        f = cell.font
        cell.font = Font(
           name="DIN Light",
            size=size if size is not None else (f.size or 11),
            bold=bold if bold is not None else f.bold,
            italic=f.italic,
            color=f.color,
            underline=f.underline,
        )

    def _apply_style(r, styles, bold=None, size=None):
        for c, s in enumerate(styles, 1):
            cell = ws.cell(r, c)
            cell.font      = s['font']
            cell.fill      = s['fill']
            cell.border    = s['border']
            cell.alignment = s['alignment']
            cell.number_format = s['number_format']
            _force_din(cell, bold=bold, size=size)

    grp_summary = {}  # grp_key → (count, total_vol)

    row = GROUP_HEADER_ROW
    for grp_key, grp_label, roman in groups:
        grp = [b for b in batang_all if _grp_key(b.get('kelompok_jenis', '')) == grp_key]

        # Group header row - selalu muncul walaupun kosong
        _apply_style(row, grp_styles, bold=True)
        ws.row_dimensions[row].height = 14
        ws.cell(row, 2).value = roman
        ws.cell(row, 3).value = grp_label
        for c in (4, 5, 6, 7, 8, 9, 10):
            ws.cell(row, c).value = None
        row += 1

        # Data rows - jika kosong, satu baris "-" placeholder
        grp_vol = 0.0
        if not grp:
            _apply_style(row, data_styles)
            ws.row_dimensions[row].height = 13
            for c in range(2, 11):
                ws.cell(row, c).value = '-'
            ws.cell(row, 10).value = ''
            row += 1
        else:
            for idx, b in enumerate(grp, 1):
                _apply_style(row, data_styles)
                ws.row_dimensions[row].height = 13
                vol  = float(b.get('volume_m3') or 0)
                dpan = float(b.get('diameter_pangkal_cm') or b.get('diameter_rata_cm') or 0)
                dujg = float(b.get('diameter_ujung_cm')   or b.get('diameter_rata_cm') or 0)
                drat = float(b.get('diameter_rata_cm') or 0)
                pjg  = float(b.get('panjang_m') or 0)

                ws.cell(row, 2).value  = idx
                ws.cell(row, 3).value  = b.get('id_barcode') or b.get('id_kayu', '')
                ws.cell(row, 4).value  = b.get('jenis', '')
                ws.cell(row, 5).value  = round(pjg, 1) if pjg else '-'
                ws.cell(row, 6).value  = int(round(dpan)) if dpan else '-'
                ws.cell(row, 7).value  = int(round(dujg)) if dujg else '-'
                ws.cell(row, 8).value  = int(round(drat)) if drat else '-'
                ws.cell(row, 9).value  = round(vol, 2) if vol else '-'
                ws.cell(row, 10).value = b.get('keterangan', 'BAIK : 0')
                grp_vol += vol
                row += 1

        # Total row per kelompok - selalu muncul
        _apply_style(row, tot_styles, bold=True)
        ws.row_dimensions[row].height = 14
        ws.cell(row, 3).value = 'Total'
        ws.cell(row, 9).value = round(grp_vol, 2) if grp_vol else '-'
        for c in (2, 4, 5, 6, 7, 8, 10):
            ws.cell(row, c).value = None
        row += 1

        grp_summary[grp_key] = (len(grp), round(grp_vol, 2))

    # ── 6b. Seksi NON BATANG PERBATANG (stapel meter) ──────────────
    nbpb_vol_total = 0.0
    if stapel_all:
        # Section header IV
        _apply_style(row, grp_styles, bold=True)
        ws.row_dimensions[row].height = 14
        ws.cell(row, 2).value = 'IV'
        ws.cell(row, 3).value = 'NON BATANG PERBATANG (STAPEL METER)'
        for c in (4, 5, 6, 7, 8, 9, 10):
            ws.cell(row, c).value = None
        row += 1

        # Sub-header khusus stapel: No | Jenis Kayu | Panjang | Lebar | Tinggi | Konversi | Volume | Keterangan
        _apply_style(row, data_styles, bold=True)
        ws.row_dimensions[row].height = 14
        ws.cell(row, 2).value  = 'No'
        ws.cell(row, 3).value  = 'Jenis Kayu'
        ws.cell(row, 4).value  = 'Panjang (m)'
        ws.cell(row, 5).value  = 'Lebar (m)'
        ws.cell(row, 6).value  = 'Tinggi (m)'
        ws.cell(row, 7).value  = 'Konversi'
        ws.cell(row, 8).value  = 'Volume (m³)'
        ws.cell(row, 9).value  = 'Keterangan'
        ws.cell(row, 10).value = None
        row += 1

        for idx, b in enumerate(stapel_all, 1):
            _apply_style(row, data_styles)
            ws.row_dimensions[row].height = 13
            vol  = float(b.get('volume_m3') or 0)
            pjg  = b.get('panjang_m')
            lbr  = b.get('lebar')
            tng  = b.get('tinggi')
            knv  = b.get('konversi')
            ws.cell(row, 2).value  = idx
            ws.cell(row, 3).value  = b.get('jenis', '')
            ws.cell(row, 4).value  = float(pjg) if pjg else '-'
            ws.cell(row, 5).value  = float(lbr) if lbr else '-'
            ws.cell(row, 6).value  = float(tng) if tng else '-'
            ws.cell(row, 7).value  = float(knv) if knv else '-'
            ws.cell(row, 8).value  = round(vol, 2) if vol else '-'
            ws.cell(row, 9).value  = b.get('keterangan', 'BAIK : 0')
            ws.cell(row, 10).value = None
            nbpb_vol_total += vol
            row += 1
        _apply_style(row, tot_styles, bold=True)
        ws.row_dimensions[row].height = 14
        ws.cell(row, 3).value = 'Total'
        ws.cell(row, 8).value = round(nbpb_vol_total, 2) if nbpb_vol_total else '-'
        for c in (2, 4, 5, 6, 7, 9, 10):
            ws.cell(row, c).value = None
        row += 1

    # ── 7. Summary table (rekap per kelompok jenis) ─────────────────
    row += 1  # blank spacer
    if summ_hdr_styles and summ_sub_styles and summ_data_styles and summ_tot_styles:
        # Header row
        _apply_style(row, summ_hdr_styles, bold=True)
        ws.row_dimensions[row].height = 14
        ws.cell(row, 3).value = 'Jenis Kayu'
        ws.cell(row, 8).value = 'Volume'
        ws.cell(row, 10).value = 'Keterangan'
        for c in (2, 4, 5, 6, 7, 9):
            ws.cell(row, c).value = None
        row += 1
        # Sub-header (pcs/m³)
        _apply_style(row, summ_sub_styles, bold=True)
        ws.cell(row, 8).value = 'pcs'
        ws.cell(row, 9).value = 'm³'
        for c in (2, 3, 4, 5, 6, 7, 10):
            ws.cell(row, c).value = None
        row += 1
        # Data rows I/II/III
        for grp_key, grp_label, roman in groups:
            cnt, vol = grp_summary.get(grp_key, (0, 0.0))
            _apply_style(row, summ_data_styles)
            ws.cell(row, 2).value  = roman
            ws.cell(row, 3).value  = f'Kel. {grp_key}'
            ws.cell(row, 8).value  = cnt if cnt else '-'
            ws.cell(row, 9).value  = vol if vol else '-'
            ws.cell(row, 10).value = None
            for c in (4, 5, 6, 7):
                ws.cell(row, c).value = None
            row += 1
        # Row IV: NBPB (stapel) - hanya jika ada
        if stapel_all:
            _apply_style(row, summ_data_styles)
            ws.cell(row, 2).value  = 'IV'
            ws.cell(row, 3).value  = 'Non Batang Perbatang'
            ws.cell(row, 8).value  = '-'
            ws.cell(row, 9).value  = round(nbpb_vol_total, 2) if nbpb_vol_total else '-'
            ws.cell(row, 10).value = None
            for c in (4, 5, 6, 7):
                ws.cell(row, c).value = None
            row += 1
        # Grand Total
        total_cnt = sum(v[0] for v in grp_summary.values())
        total_vol_sum = sum(v[1] for v in grp_summary.values()) + nbpb_vol_total
        _apply_style(row, summ_tot_styles, bold=True)
        ws.cell(row, 3).value = 'Grand Total'
        ws.cell(row, 8).value = total_cnt if total_cnt else '-'
        ws.cell(row, 9).value = round(total_vol_sum, 2) if total_vol_sum else '-'
        for c in (2, 4, 5, 6, 7, 10):
            ws.cell(row, c).value = None
        row += 1

    # ── 8. TTD block (pakai style dari template asli) ──────────────
    from openpyxl.styles import Font as _Font, Alignment as _Al

    def _ttd(r, cs, ce, text, bold=False, ul=False, styles=None):
        ws.merge_cells(start_row=r, start_column=cs, end_row=r, end_column=ce)
        c = ws.cell(r, cs)
        c.value = text
        if styles and len(styles) >= cs:
            s = styles[cs - 1]
            c.font      = s['font']
            c.fill      = s['fill']
            c.alignment = s['alignment']
        c.font = _Font(
           name="DIN Light", size=c.font.size or 11,
            bold=bold if bold is not None else c.font.bold,
            underline='single' if ul else None,
        )
        if c.alignment.horizontal != 'center':
            c.alignment = _Al(horizontal='center', vertical='center')

    row += 1  # spacer

    # Row 1: nama PERUSAHAAN di kedua sisi — bukan nama orang.
    # Nama orang (pihak kedua) muncul di baris tanda tangan di bawah, persis
    # seperti sisi ITCI: 'PT ITCI Kartika Utama' di atas, nama GANISPH di bawah.
    _ttd(row, 2, 5, 'PT ITCI Kartika Utama', bold=True, styles=ttd_top_styles)
    _ttd(row, 6, 10, nama_pembeli or nama_pembeli_ttd, bold=True, styles=ttd_top_styles)
    row += 1
    # Row 2: jabatan - kondisional berdasarkan pembeli
    # "Petugas PHH" hanya jika pembeli adalah IUI PT. ITCI Kartika Utama
    _pembeli_lc = (nama_pembeli or '').lower()
    is_iui_itci = ('itci kartika utama' in _pembeli_lc) or ('itciku' in _pembeli_lc)
    jabatan_pembeli = 'Petugas PHH' if is_iui_itci else (data.get('jabatan_pembeli') or 'Pengawas Lapangan')

    _ttd(row, 2, 5, 'GANISPH PKB', styles=ttd_top_styles)
    _ttd(row, 6, 10, jabatan_pembeli, styles=ttd_top_styles)
    row += 1
    # Ruang TTD kosong (4 baris)
    for _ in range(4):
        ws.row_dimensions[row].height = 14
        row += 1
    # Nama TTD (uppercase, underline)
    _ttd(row, 2, 5, (petugas or '').upper(), bold=True, ul=True, styles=ttd_name_styles)
    _ttd(row, 6, 10, (nama_pembeli_ttd or nama_pembeli or '').upper(), bold=True, ul=True, styles=ttd_name_styles)
    row += 1
    if no_reg:
        _ttd(row, 2, 5, f'No. Reg : {no_reg}', styles=ttd_reg_styles)
        row += 1

    ws.print_area = f'A1:J{row}'

    # ── Border normalization: nyambung & konsisten ─────────────────
    thin   = Side(style='thin')
    medium = Side(style='medium')

    # 1. Row 16 (sub-header tabel): bottom border uniform thin C2-C10
    for c in range(2, 11):
        old = ws.cell(16, c).border
        ws.cell(16, c).border = Border(
            left=old.left, right=old.right, top=old.top, bottom=thin,
        )

    # 2. Outer borders tabel data: top medium di row 15, bottom medium di total terakhir
    #    (sudah ter-handle dari snapshot, tapi force untuk kelompok kosong placeholder)

    # 3. Summary table - data rows (I/II/III) border konsisten
    #    Cari row Grand Total terakhir, lalu lakukan normalisasi 4 row di atasnya
    grand_total_row = None
    for r in range(ws.max_row, 16, -1):
        v = ws.cell(r, 3).value
        if isinstance(v, str) and v.strip().lower() == 'grand total':
            grand_total_row = r
            break
    if grand_total_row:
        # Header summary (row -4), sub-header (row -3), data I/II/III (row -2,-1,0 dari I), Grand Total
        # Simpler: normalize 3 data rows above grand total + grand total row
        for dr in range(grand_total_row - 3, grand_total_row + 1):
            for c in range(2, 11):
                old = ws.cell(dr, c).border
                # Inner borders: thin all sides, outer (col B/J) = medium
                left_b = medium if c == 2 else (old.left if old.left.style else thin)
                right_b = medium if c == 10 else (old.right if old.right.style else thin)
                top_b = old.top if old.top.style else thin
                bot_b = (medium if dr == grand_total_row else
                         (old.bottom if old.bottom.style else thin))
                ws.cell(dr, c).border = Border(left=left_b, right=right_b, top=top_b, bottom=bot_b)

    # ── Force DIN Light pada SEMUA cell yang punya value ───────────
    for r in range(1, ws.max_row + 1):
        for c in range(1, ws.max_column + 1):
            cell = ws.cell(r, c)
            if cell.value is None or (isinstance(cell.value, str) and not cell.value.strip()):
                continue
            f = cell.font
            cell.font = Font(
               name="DIN Light",
                size=f.size or 11,
                bold=f.bold,
                italic=f.italic,
                color=f.color,
                underline=f.underline,
            )

    buf = io.BytesIO()
    wb.save(buf)
    buf.seek(0)
    return buf.read()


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
        # Muat template - pertahankan baris 1-(DATA_START-1)
        wb = openpyxl.load_workbook(str(tpl_path))
        ws = wb.active

        # 1. Replace semua {{ variable }} di baris header (1-15)
        _replace_xlsx_placeholders(ws, ctx, max_row=DATA_START - 1)

        # 2. Aktifkan wrap_text pada sel PEMBELI (kolom E-I, baris 6-13)
        #    agar teks panjang (alamat, loka bongkar) turun ke baris berikutnya
        from openpyxl.styles import Alignment as _Al
        for _r in range(6, DATA_START):
            for _c in range(5, NCOLS + 1):   # kolom E-I = PEMBELI side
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
            logging.getLogger(__name__).warning("Pembersihan baris contoh template gagal", exc_info=True)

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
        c.font  = Font(name=font_name, bold=True, size=12, color=h_bg)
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
                   f'-  {_tgl_text(tanggal_ba)}')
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

        # Header kelompok - sesuai template (tidak merge B-I)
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

        # Total kelompok - sesuai template: 'Total' di B right-aligned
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
    # Tabel Ringkasan - sesuai template Lampiran_BAPB.xlsx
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

    # 'Jenis Kayu' di B - merge B:SUMM_START:SUMM_START+1
    _summ_hdr(SUMM_START, 2, 'Jenis Kayu', halign='left')
    ws.merge_cells(start_row=SUMM_START, start_column=2,
                   end_row=SUMM_START + 1, end_column=2)

    # 'Volume' di G-H - merge G:H pada SUMM_START
    _summ_hdr(SUMM_START, 7, 'Volume')
    ws.merge_cells(start_row=SUMM_START, start_column=7,
                   end_row=SUMM_START, end_column=8)

    # 'Keterangan' di I - merge I:SUMM_START:SUMM_START+1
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
    # Blok Tanda Tangan - sesuai template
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
    # Baris atas: nama PERUSAHAAN pembeli (mis. CV. Berkah Taka Jaya), bukan
    # nama pengawasnya — nama orang ada di baris tanda tangan di bawah.
    _ttd_cell(row, 1, 4, 'PT ITCI Kartika Utama', bold=True)
    _ttd_cell(row, 5, 9, nama_pembeli or nama_pembeli_ttd, bold=True)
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
