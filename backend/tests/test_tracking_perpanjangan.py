"""Pelacakan per perpanjangan: penjualan dialokasikan menurut tanggal ke tahap harga (awal, lalu tiap perpanjangan)."""
import pytest

import routes.customer as cust
from services.nominal_penjualan_service import alokasi_berurutan, hitung_nominal_berjenjang, susun_tahap_berlabel

TAHAP = [(100.0, 1000.0, "awal"), (40.0, 1800.0, 77), (60.0, 2500.0, 78)]


# ---------------------------------------------------------------- alokasi_berurutan
def test_alokasi_per_label_dan_nominalnya():
    bag = alokasi_berurutan(0, 130, TAHAP)
    assert [(x["label"], x["vol"], x["nominal"]) for x in bag] == [("awal", 100, 100_000.0), (77, 30, 54_000.0)]


def test_alokasi_melewati_dua_tahap_sekaligus():
    bag = alokasi_berurutan(90, 80, TAHAP)                   # sisa awal 10, penuh perpanjangan I 40, 30 di II
    assert [(x["label"], x["vol"]) for x in bag] == [("awal", 10), (77, 40), (78, 30)]


def test_kelebihan_kuota_masuk_tahap_terakhir():
    bag = alokasi_berurutan(180, 50, TAHAP)                  # kuota total 200; 20 tersisa, 30 melebihi
    assert [(x["label"], x["vol"]) for x in bag] == [(78, 20), (78, 30)]
    assert sum(x["nominal"] for x in bag) == 50 * 2500.0


def test_alokasi_jumlah_per_bagian_sama_dengan_volume():
    bag = alokasi_berurutan(37.5, 210, TAHAP)
    assert round(sum(x["vol"] for x in bag), 6) == 210.0


def test_alokasi_kosong_bila_volume_nol():
    assert alokasi_berurutan(0, 0, TAHAP) == [] and alokasi_berurutan(0, 5, []) == []


def test_hitung_nominal_tetap_sama_dengan_jumlah_alokasi():
    t2 = [(100.0, 1000.0), (40.0, 1800.0), (60.0, 2500.0)]
    for sebelum, vol in [(0, 130), (90, 80), (180, 50), (37.5, 210)]:
        assert hitung_nominal_berjenjang(sebelum, vol, t2) == round(sum(x["nominal"] for x in alokasi_berurutan(sebelum, vol, TAHAP)), 2)


def test_susun_berlabel_membawa_id_perpanjangan():
    def ext(id_, m, h):
        return {"id": id_, "vol": {"Meranti": m}, "harga": {"Meranti": h}}
    awal = {"vol": {"Meranti": 100.0}, "harga": {"Meranti": 1000.0}}
    assert susun_tahap_berlabel("Meranti", 700.0, awal, [ext(77, 40, 1800), ext(78, 60, 0)]) == \
        [(100.0, 1000.0, "awal"), (40.0, 1800.0, 77), (60.0, 1000.0, 78)]


# ---------------------------------------------------------------- _pelacakan_tahap (per blok)
def _blok(**ubah):
    b = {"kode_blok": "B1", "awal_meranti": 100.0, "awal_rc": 0.0, "awal_ki": 0.0,
         "harga_meranti_rp": 1000.0, "harga_rc_rp": 0.0, "harga_ki_rp": 0.0,
         "ext": [{"id": 77, "judul": "Tahap I", "vol_meranti": 40.0, "vol_rc": 0.0, "vol_ki": 0.0,
                  "harga_meranti": 1800.0, "harga_rc": 0.0, "harga_ki": 0.0},
                 {"id": 78, "judul": "Tahap II", "vol_meranti": 60.0, "vol_rc": 0.0, "vol_ki": 0.0,
                  "harga_meranti": 2500.0, "harga_rc": 0.0, "harga_ki": 0.0}]}
    b.update(ubah)
    return b


PO = {"harga_meranti_rp": 700.0, "harga_rc_rp": 0.0, "harga_ki_rp": 0.0}


def test_pelacakan_per_tahap_menurut_tanggal():
    # 120 terjual (tgl 1), lalu 80 (tgl 2) = 200 = seluruh kuota
    jual = {("po-1", "b1", "Meranti"): [120.0, 80.0]}
    daftar, total = cust._pelacakan_tahap(_blok(), PO, jual, "po-1")
    per = {x["label"]: x for x in daftar}
    awal = per["Kontrak awal"]
    assert (awal["kuota"], awal["terjual"], awal["sisa"], awal["nominal"]) == (100.0, 100.0, 0.0, 100_000.0)
    t1 = per["Perpanjangan: Tahap I"]
    assert (t1["id_perpanjangan"], t1["kuota"], t1["terjual"], t1["sisa"], t1["nominal"]) == (77, 40.0, 40.0, 0.0, 72_000.0)
    t2 = per["Perpanjangan: Tahap II"]
    assert (t2["kuota"], t2["terjual"], t2["sisa"], t2["nominal"]) == (60.0, 60.0, 0.0, 150_000.0)
    assert total == round(100_000 + 72_000 + 150_000, 2)


def test_pelacakan_kelebihan_menandai_sisa_negatif_dan_pemasukan_utuh():
    jual = {("po-1", "b1", "Meranti"): [250.0]}                 # kuota 200; 50 melebihi
    daftar, total = cust._pelacakan_tahap(_blok(), PO, jual, "po-1")
    t2 = next(x for x in daftar if x["label"] == "Perpanjangan: Tahap II")
    assert t2["terjual"] == 110.0 and t2["sisa"] == -50.0 and t2["nominal"] == 275_000.0
    assert total == round(100_000 + 72_000 + 275_000, 2)


def test_pelacakan_tanpa_penjualan_tetap_menampilkan_kuota():
    daftar, total = cust._pelacakan_tahap(_blok(), PO, {}, "po-1")
    assert total == 0.0
    assert [x["sisa"] for x in daftar] == [100.0, 40.0, 60.0]   # sisa = kuota penuh


def test_pelacakan_blok_hanya_dari_perpanjangan():
    blok = _blok(awal_meranti=0.0, harga_meranti_rp=0.0, ext=[
        {"id": 78, "judul": "Tahap II", "vol_meranti": 30.0, "vol_rc": 0.0, "vol_ki": 0.0,
         "harga_meranti": 1700.0, "harga_rc": 0.0, "harga_ki": 0.0}])
    daftar, total = cust._pelacakan_tahap(blok, PO, {("po-1", "b1", "Meranti"): [30.0]}, "po-1")
    assert [x["label"] for x in daftar] == ["Perpanjangan: Tahap II"] and total == 51_000.0


def test_pelacakan_terjual_per_tahap_menjumlah_ke_terjual_kelompok():
    jual = {("po-1", "b1", "Meranti"): [33.0, 47.0, 90.0]}
    daftar, _ = cust._pelacakan_tahap(_blok(), PO, jual, "po-1")
    assert round(sum(x["terjual"] for x in daftar), 2) == 170.0
