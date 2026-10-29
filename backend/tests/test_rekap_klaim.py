"""Rekap Penarikan & Pengukuran berbasis data klaim: kueri, total, dan Excel (satu sheet per periode + blok)."""
import io

from openpyxl import load_workbook

import routes.penarikan as pn
from services.penarikan_rekap_service import build_xlsx, nama_periode

BARIS = [
    {"periode": "2026-10", "kode_blok": "B-2026", "petak": "P1", "klaim_pohon": 18, "klaim_batang": 19,
     "klaim_volume": 33.68, "bucking_batang": 2, "kontraktor": "PT A", "tarik_pohon": 24, "selisih_pohon": 6},
    {"periode": "2026-07", "kode_blok": "B-2026", "petak": "P1", "klaim_pohon": 10, "klaim_batang": 10,
     "klaim_volume": 20.0, "bucking_batang": 0, "kontraktor": "PT A", "tarik_pohon": 24, "selisih_pohon": 14},
    {"periode": "2026-07", "kode_blok": "B-CO 2025", "petak": "Q9", "klaim_pohon": 5, "klaim_batang": 6,
     "klaim_volume": 9.5, "bucking_batang": 1, "kontraktor": "PT B", "tarik_pohon": None, "selisih_pohon": None},
]


def _pakai_query(monkeypatch, rows):
    panggilan = []

    def palsu(sql, params=None, one=False):
        panggilan.append((sql, params))
        return rows if len(panggilan) == 1 else [{"periode": "2026-10", "batang": 19, "volume": 33.68, "petak": 1}]

    monkeypatch.setattr(pn, "query", palsu)
    return panggilan


def test_total_dan_daftar_periode(monkeypatch):
    _pakai_query(monkeypatch, BARIS)
    d = pn._ambil_rekap_klaim()
    assert d["total"] == {"klaim_pohon": 33, "klaim_batang": 35, "klaim_volume": 63.18,
                          "bucking_batang": 3, "petak": 2}
    assert d["periode"][0]["periode"] == "2026-10" and len(d["rows"]) == 3


def test_hanya_dua_kueri(monkeypatch):
    p = _pakai_query(monkeypatch, BARIS)
    pn._ambil_rekap_klaim(periode="2026-07")
    assert len(p) == 2            # data + daftar periode; DB jauh, jangan tambah kueri


def test_filter_periode_blok_petak_jadi_parameter(monkeypatch):
    p = _pakai_query(monkeypatch, [])
    pn._ambil_rekap_klaim(periode="2026-07", kode_blok="THPB-KUKAR RKT 2026", petak="c29")
    sql, params = p[0]
    assert params == ["2026-07", "THPB-KUKAR RKT 2026", "%C29%"]
    assert "periode = %s" in sql and "petak_key LIKE %s" in sql and "blok_key = UPPER(REGEXP_REPLACE" in sql


def test_beberapa_petak_cocok_persis(monkeypatch):
    p = _pakai_query(monkeypatch, [])
    pn._ambil_rekap_klaim(petak="a1, b2")
    assert p[0][1] == ["A1", "B2"] and "petak_key IN (%s,%s)" in p[0][0]


def test_tanpa_filter_tanpa_parameter(monkeypatch):
    p = _pakai_query(monkeypatch, [])
    d = pn._ambil_rekap_klaim()
    assert p[0][1] == [] and d["total"]["klaim_batang"] == 0 and d["total"]["petak"] == 0


def test_nama_periode():
    assert nama_periode("2026-07") == "Juli 2026" and nama_periode("2026-10") == "Oktober 2026"
    assert nama_periode(None) == "-" and nama_periode("x") == "x"


def test_excel_satu_sheet_per_periode_dan_blok():
    wb = load_workbook(io.BytesIO(build_xlsx(BARIS, {"jabatan": "Staff Produksi"}, {"jabatan": "Kasie"}, "uji")))
    assert wb.sheetnames == ["2026-10 B-2026", "2026-07 B-2026", "2026-07 B-CO 2025"]
    ws = wb["2026-07 B-2026"]
    assert ws["A3"].value == "Periode klaim Juli 2026  |  B-2026"
    assert ws["B1"].value == "PT ITCI KARTIKA UTAMA" and ws.column_dimensions["A"].width == 12
    assert [ws.cell(row=7, column=c).value for c in (2, 3, 4, 6, 7, 8, 9)] == ["P1", 10, 10, None, "PT A", 24, 14]
    assert ws["A8"].value == "Total" and ws["C8"].value == "=SUM(C7:C7)"


def test_excel_nama_sheet_aman_dan_unik():
    baris = [dict(BARIS[0], kode_blok="A/B:C*?[x]"), dict(BARIS[0], kode_blok="A-B-C---x-", periode="2026-10")]
    wb = load_workbook(io.BytesIO(build_xlsx(baris)))
    assert all(len(n) <= 31 and not set(n) & set("[]:*?/\\") for n in wb.sheetnames)
    assert len({n.lower() for n in wb.sheetnames}) == len(wb.sheetnames)


def test_excel_kosong_tetap_valid():
    wb = load_workbook(io.BytesIO(build_xlsx([])))
    assert wb.sheetnames == ["Rekap"] and wb["Rekap"]["A7"].value == "Total"


def test_filter_tanggal_klaim_jadi_parameter(monkeypatch):
    p = _pakai_query(monkeypatch, [])
    pn._ambil_rekap_klaim(periode="2026-07", tgl_dari="2026-07-01", tgl_ke="2026-07-15")
    sql, params = p[0]
    assert params == ["2026-07", "2026-07-01", "2026-07-15"]
    assert "tanggal_klaim >= %s" in sql and "tanggal_klaim <= %s" in sql


def test_filter_tanggal_satu_sisi(monkeypatch):
    p = _pakai_query(monkeypatch, [])
    pn._ambil_rekap_klaim(tgl_ke="2026-07-31")
    assert p[0][1] == ["2026-07-31"] and "tanggal_klaim >= %s" not in p[0][0]
