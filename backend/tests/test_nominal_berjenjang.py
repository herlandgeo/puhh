"""Nominal berjenjang: volume awal blok dijual dengan harga lama, sisanya dengan harga perpanjangan (berurutan)."""
import pytest

import services.nominal_penjualan_service as nom
from services.nominal_penjualan_service import hitung_nominal_berjenjang as hitung, susun_tahap

# ---------------------------------------------------------------- hitung_nominal_berjenjang (murni)
TAHAP = [(100, 1000.0), (50, 1500.0), (50, 1800.0)]            # 100 awal, +50 perpanjangan I, +50 perpanjangan II


@pytest.mark.parametrize("sebelum,volume,harapan", [
    (0, 0, 0.0),                                                # tak ada penjualan
    (0, 100, 100_000.0),                                        # tepat menghabiskan tahap awal
    (0, 60, 60_000.0),                                          # di dalam tahap awal
    (0, 150, 100_000 + 50 * 1500.0),                            # melewati batas ke perpanjangan I
    (90, 100, 10 * 1000 + 50 * 1500 + 40 * 1800.0),             # mulai di tengah tahap awal, melewati dua batas
    (100, 50, 75_000.0),                                        # persis di tahap perpanjangan I
    (150, 50, 90_000.0),                                        # persis di tahap perpanjangan II
    (190, 30, 10 * 1800 + 20 * 1800.0),                         # melebihi seluruh kapasitas: harga tahap terakhir
    (250, 10, 18_000.0),                                        # seluruhnya di atas kapasitas
])
def test_alokasi_berurutan(sebelum, volume, harapan):
    assert hitung(sebelum, volume, TAHAP) == harapan


def test_tahap_tunggal_tak_terbatas_sama_dengan_perilaku_lama():
    assert hitung(0, 150, [(None, 1000.0)]) == 150_000.0
    assert hitung(9999, 10, [(None, 1000.0)]) == 10_000.0


def test_jumlah_nominal_bulanan_sama_dengan_nominal_seluruh_waktu():
    """Inilah alasan volume 'sebelum' periode diperhitungkan: laporan bulanan harus menjumlah ke total."""
    per_bulan = [60, 45, 30, 55]
    sebelum, jumlah = 0, 0.0
    for v in per_bulan:
        jumlah += hitung(sebelum, v, TAHAP)
        sebelum += v
    assert round(jumlah, 2) == hitung(0, sum(per_bulan), TAHAP)


# ---------------------------------------------------------------- susun_tahap
AWAL = {"vol": {"Meranti": 100.0, "RC": 0.0, "KI": 0.0}, "harga": {"Meranti": 1000.0, "RC": 0.0, "KI": 0.0}}


def _ext(m=0.0, harga=0.0):
    return {"vol": {"Meranti": m, "RC": 0.0, "KI": 0.0}, "harga": {"Meranti": harga, "RC": 0.0, "KI": 0.0}}


def test_tanpa_perpanjangan_satu_tahap_harga_blok_atau_harga_po():
    assert susun_tahap("Meranti", 700.0, AWAL, None) == [(None, 1000.0)]                # harga blok menang
    assert susun_tahap("Meranti", 700.0, {"vol": {}, "harga": {"Meranti": 0}}, []) == [(None, 700.0)]   # harga PO
    assert susun_tahap("Meranti", 700.0, None, []) == [(None, 700.0)]


def test_dengan_perpanjangan_awal_lalu_tiap_perpanjangan():
    assert susun_tahap("Meranti", 700.0, AWAL, [_ext(50, 1500.0), _ext(50, 1800.0)]) == \
        [(100.0, 1000.0), (50, 1500.0), (50, 1800.0)]


def test_perpanjangan_tanpa_harga_memakai_harga_awal():
    assert susun_tahap("Meranti", 700.0, AWAL, [_ext(50, 0.0)]) == [(100.0, 1000.0), (50, 1000.0)]


def test_blok_hanya_dari_perpanjangan_tanpa_tahap_awal_harga_po_sebagai_dasar():
    assert susun_tahap("Meranti", 700.0, None, [_ext(30, 1700.0), _ext(20, 0.0)]) == [(30, 1700.0), (20, 700.0)]


def test_perpanjangan_kelompok_lain_diabaikan():
    # perpanjangan hanya menambah Meranti: RC tetap satu tahap
    assert susun_tahap("RC", 500.0, AWAL, [_ext(50, 1500.0)]) == [(None, 500.0)]


# ---------------------------------------------------------------- integrasi fetch_nominal
def _nominal(monkeypatch, sale_rows, awal=True, ext=True):
    def blok_awal():
        return [{"cust": "CV. A", "no_po_kontrak": "PO-1", "kode_blok": "B1", "volume_meranti_m3": 100,
                 "volume_rc_m3": None, "volume_ki_m3": None, "harga_meranti_rp": 1000,
                 "harga_rc_rp": None, "harga_ki_rp": None}]

    def blok_ext():
        def e(vol, harga):
            return {"cust": "CV. A", "no_po_kontrak": "PO-1", "kode_blok": "B1", "volume_meranti_m3": vol,
                    "volume_rc_m3": None, "volume_ki_m3": None, "harga_meranti_rp": harga,
                    "harga_rc_rp": None, "harga_ki_rp": None}
        return [e(50, 1500), e(50, 1800)]

    def q(sql, params=None, one=False):
        if "FROM m_customer_perpanjangan_blok" in sql:
            return blok_ext() if ext else []
        if "FROM m_customer_po_blok" in sql:
            return blok_awal() if awal else []
        if "WITH jual" in sql:
            return sale_rows
        return [{"id_customer": 1, "cust": "CV. A", "no_po_kontrak": "PO-1", "status": "Aktif",
                 "hm": 700.0, "hr": 0.0, "hk": 0.0, "rm": 200.0, "rr": 0.0}]
    monkeypatch.setattr(nom, "query", q)
    po = nom.fetch_nominal(2026, None)["customers"][0]["pos"][0]
    return next(i for i in po["items"] if i["kelompok"] == "Meranti"), po


def _jual(vol, sebelum, po="PO-1"):
    return {"cust": "CV. A", "po_raw": po, "kel": "Meranti", "blok": "B1", "vol": vol, "sebelum": sebelum}


def test_nominal_berjenjang_melewati_batas_antar_tahap(monkeypatch):
    it, po = _nominal(monkeypatch, [_jual(190.0, 0.0)])
    assert it["nominal"] == 100 * 1000 + 50 * 1500 + 40 * 1800 == 247_000.0
    assert it["harga_beragam"] is True and po["total_nominal"] == 247_000.0


def test_nominal_dua_bulan_berurutan_menjumlah_ke_total(monkeypatch):
    """Bulan 1: 90 m3 (semua harga awal). Bulan 2: 100 m3, 10 pertama masih harga awal."""
    bulan1, _ = _nominal(monkeypatch, [_jual(90.0, 0.0)])
    bulan2, _ = _nominal(monkeypatch, [_jual(100.0, 90.0)])
    assert bulan1["nominal"] == 90_000.0
    assert bulan2["nominal"] == 10 * 1000 + 50 * 1500 + 40 * 1800 == 157_000.0
    assert bulan1["nominal"] + bulan2["nominal"] == 247_000.0


def test_penulisan_nomor_po_berbeda_menjadi_satu_antrean(monkeypatch):
    """'PO-1' dan 'No. PO 1' sama setelah normalisasi: volumenya satu antrean, bukan dua tahap awal."""
    it, _ = _nominal(monkeypatch, [_jual(60.0, 0.0, "PO-1"), _jual(60.0, 0.0, "No. PO 1")])
    assert it["volume"] == 120.0 and it["nominal"] == 100 * 1000 + 20 * 1500 == 130_000.0


def test_tanpa_perpanjangan_perilaku_lama_tetap(monkeypatch):
    it, _ = _nominal(monkeypatch, [_jual(150.0, 0.0)], ext=False)
    assert it["nominal"] == 150 * 1000.0 and it["harga_beragam"] is True       # harga blok 1.000 vs harga PO 700
    it, _ = _nominal(monkeypatch, [_jual(150.0, 0.0)], awal=False, ext=False)
    assert it["nominal"] == 150 * 700.0 and it["harga_beragam"] is False
