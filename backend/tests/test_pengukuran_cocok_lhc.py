"""Unggah pengukuran harus cocok dengan LHC: ID Barcode, Blok, Petak, Jenis, Nomor Pohon."""
import io

import pytest

import routes.pengukuran as pk

LHC = {"blok": "THPB-KUKAR-RKT 2026", "petak": "B05", "no_pohon": "101", "jenis": "Meranti Merah"}


def _isian(**ubah):
    d = {"blok": "THPB-KUKAR-RKT 2026", "petak": "B05", "jenis": "Meranti Merah", "no_pohon": "101"}
    d.update(ubah)
    return d


@pytest.mark.parametrize("a,b,hasil", [
    ("B05", "B05", True),
    ("b05", "B05 ", True),          # huruf besar/kecil & spasi diabaikan
    ("B05A", "B05", True),          # anak petak: akhiran huruf
    ("B05", "B05B", True),          # arah sebaliknya: LHC yang lebih rinci
    ("B05.1", "B05", True),         # pemisah
    ("B051", "B05", False),         # akhiran angka = petak lain
    ("B0", "B05", False),           # awalan lebih pendek tapi ujungnya angka
    ("AM26", "AL26", False),        # kasus nyata di data: petak berbeda
    ("", "B05", False),
])
def test_petak_cocok(a, b, hasil):
    assert pk.petak_cocok(a, b) is hasil


def test_cocok_penuh_tidak_ada_perbedaan():
    assert pk.cocokkan_lhc(_isian(), LHC) == []
    # turunan petak, huruf besar/kecil jenis, nomor pohon numerik: tetap cocok
    assert pk.cocokkan_lhc(_isian(petak="B05A", jenis="meranti  merah", no_pohon="101.0"), LHC) == []


@pytest.mark.parametrize("ubah,kolom", [
    ({"blok": "THPB-KUKAR-RKT-2026"}, "Blok"),         # tanda strip beda = blok lain
    ({"petak": "B06"}, "Petak"),
    ({"petak": "B051"}, "Petak"),
    ({"jenis": "Keruing"}, "Jenis"),
    ({"no_pohon": "102"}, "No. Pohon"),
])
def test_setiap_kolom_yang_beda_dilaporkan(ubah, kolom):
    beda = pk.cocokkan_lhc(_isian(**ubah), LHC)
    assert [k for k, _ in beda] == [kolom]
    assert "LHC" in beda[0][1]


def test_semua_beda_dilaporkan_sekaligus():
    beda = pk.cocokkan_lhc(_isian(blok="X", petak="Z9", jenis="Keruing", no_pohon="1"), LHC)
    assert [k for k, _ in beda] == ["Blok", "Petak", "Jenis", "No. Pohon"]


# ---- ujung ke ujung lewat endpoint unggah
KOP = ("ID Batang,Tanggal Pengukuran,Blok RKT,Petak,Jenis,ID Barcode,Nomor Pohon,Panjang (m),"
       "Diameter Pangkal (cm),Diameter Ujung (cm),Diameter Rata-Rata (cm)\n")


def _unggah(client, auth_header, monkeypatch, baris):
    def q(sql, params=None, one=False):
        if "FROM t_lhc" in sql:
            return [{"bc": "BC1", "blok": LHC["blok"], "petak": LHC["petak"],
                     "no_pohon": LHC["no_pohon"], "jenis": LHC["jenis"]}]
        return []
    monkeypatch.setattr(pk, "query", q)
    monkeypatch.setattr(pk, "execute", lambda *a, **k: None)
    data = {"file": (io.BytesIO((KOP + baris).encode()), "p.csv")}
    return client.post("/api/pengukuran/upload", data=data, content_type="multipart/form-data",
                       headers=auth_header("operator"))


def test_unggah_ditolak_utuh_dengan_alasan_per_kolom(client, auth_header, monkeypatch):
    baris = ("A1,2026-01-05,THPB-KUKAR-RKT-2026,B06,Keruing,BC1,102,5,40,36,38\n")  # blok, petak, jenis, pohon beda
    r = _unggah(client, auth_header, monkeypatch, baris)

    assert r.status_code == 422
    d = r.get_json()
    assert "Tidak ada data yang disimpan" in d["error"]
    assert d["ringkas_kolom"] == {"Blok": 1, "Petak": 1, "Jenis": 1, "No. Pohon": 1}
    assert d["detail_error"][0]["kolom"] == ["Blok", "Petak", "Jenis", "No. Pohon"]
    assert d["detail_error"][0]["baris"] == 2 and d["detail_error"][0]["id_batang"] == "A1"
    assert "anak petak" in d["tip"].lower()


def test_unggah_barcode_asing_dilaporkan(client, auth_header, monkeypatch):
    r = _unggah(client, auth_header, monkeypatch, "A1,2026-01-05,THPB-KUKAR-RKT 2026,B05,Meranti Merah,ZZZ,101,5,40,36,38\n")
    d = r.get_json()
    assert r.status_code == 422 and d["ringkas_kolom"] == {"ID Barcode": 1}
    assert d["barcode_tidak_dikenal"] == ["ZZZ"]
