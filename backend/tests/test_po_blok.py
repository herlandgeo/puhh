"""PO/Kontrak per blok: validasi, simpan, rekap realisasi, dan harga per blok di laporan nominal."""
import contextlib

import pytest

import routes.customer as cust
import services.nominal_penjualan_service as nom

MASTER = ["THPB-KUKAR-RKT 2026", "THPB-KUKAR-RKT-CO 2025", "TPTJ-KUKAR-RKT 2026"]


# ---------------------------------------------------------------- validasi_blok
def test_blok_valid_dipulihkan_ke_ejaan_master_dan_angka_dibersihkan():
    r = cust.validasi_blok([{"kode_blok": "thpb-kukar-rkt 2026", "volume_meranti_m3": "100,5",
                             "volume_rc_m3": "", "harga_meranti_rp": 1500000, "keterangan": "  uji "}],
                           MASTER, {"meranti": 200.0, "rc": None})
    assert r[0]["kode_blok"] == "THPB-KUKAR-RKT 2026"
    assert r[0]["volume_meranti_m3"] == 100.5 and r[0]["volume_rc_m3"] is None
    assert r[0]["harga_meranti_rp"] == 1500000 and r[0]["keterangan"] == "uji"


@pytest.mark.parametrize("daftar,pesan", [
    ("bukan daftar", "daftar"),
    ([{"kode_blok": ""}], "pilih blok"),
    ([{"kode_blok": "BLOK-GAIB"}], "tidak ada di master"),
    ([{"kode_blok": MASTER[0]}, {"kode_blok": MASTER[0].lower()}], "dua kali"),
    ([{"kode_blok": MASTER[0], "volume_rc_m3": "abc"}], "bukan angka"),
    ([{"kode_blok": MASTER[0], "harga_rc_rp": -5}], ">= 0"),
    ([{"kode_blok": MASTER[0], "volume_rc_m3": "nan"}], ">= 0"),
])
def test_blok_tidak_valid_ditolak_dengan_alasan(daftar, pesan):
    with pytest.raises(ValueError, match=pesan):
        cust.validasi_blok(daftar, MASTER, {})


def test_total_volume_blok_tak_boleh_melebihi_volume_po():
    blok = [{"kode_blok": MASTER[0], "volume_meranti_m3": 120}, {"kode_blok": MASTER[1], "volume_meranti_m3": 90}]
    with pytest.raises(ValueError, match="Meranti per blok .*melebihi volume PO"):
        cust.validasi_blok(blok, MASTER, {"meranti": 200.0})
    # pas di batas, atau PO tanpa volume = tidak dibatasi
    assert len(cust.validasi_blok(blok, MASTER, {"meranti": 210.0})) == 2
    assert len(cust.validasi_blok(blok, MASTER, {"meranti": None})) == 2
    # KI tidak punya volume PO, jadi tidak dibatasi
    assert cust.validasi_blok([{"kode_blok": MASTER[0], "volume_ki_m3": 9999}], MASTER, {"meranti": 1})


# ---------------------------------------------------------------- endpoint simpan
class _Kursor:
    def __init__(self, log): self.log = log
    def execute(self, sql, params=None): self.log.append((" ".join(sql.split()), params))


def _pasang(monkeypatch, po_ada=True, volume_po=None):
    log = []

    def q(sql, params=None, one=False):
        if "FROM m_customer_po WHERE id=%s AND id_customer" in sql:
            return {"x": 1} if po_ada else None
        if "FROM m_blok_rkt" in sql and "JOIN" not in sql:
            return [{"kode_blok": k} for k in MASTER]
        if "SUM(pp.volume_meranti_m3)" in sql:
            return volume_po or {"meranti": 200.0, "rc": None}
        return []
    monkeypatch.setattr(cust, "query", q)

    @contextlib.contextmanager
    def trx():
        class Sambungan:
            def cursor(self_): return _Kursor(log)
        yield Sambungan()
    monkeypatch.setattr(cust, "transaction", trx)
    return log


def test_simpan_blok_upsert_lalu_hapus_yang_hilang(client, auth_header, monkeypatch):
    log = _pasang(monkeypatch)
    r = client.put("/api/customer/1/po/5/blok", headers=auth_header("superadmin"),
                   json={"blok": [{"kode_blok": MASTER[0], "volume_meranti_m3": 100, "harga_meranti_rp": 1500000}]})
    assert r.status_code == 200 and r.get_json()["ok"] is True
    assert "ON CONFLICT (id_po, kode_blok) DO UPDATE" in log[0][0]
    assert "IS DISTINCT FROM" in log[0][0]                      # hanya baris yang berubah yang tersentuh/diaudit
    assert log[0][1][:3] == (5, MASTER[0], 100.0)
    assert "DELETE FROM m_customer_po_blok" in log[1][0] and log[1][1] == (5, [MASTER[0]])


def test_simpan_blok_kosong_menghapus_semua(client, auth_header, monkeypatch):
    log = _pasang(monkeypatch)
    r = client.put("/api/customer/1/po/5/blok", headers=auth_header("superadmin"), json={"blok": []})
    assert r.status_code == 200 and len(log) == 1 and log[0][1] == (5, [])


def test_simpan_blok_ditolak_tanpa_menulis(client, auth_header, monkeypatch):
    log = _pasang(monkeypatch)
    r = client.put("/api/customer/1/po/5/blok", headers=auth_header("superadmin"),
                   json={"blok": [{"kode_blok": "BLOK-GAIB"}]})
    assert r.status_code == 400 and "tidak ada di master" in r.get_json()["error"] and log == []
    r = client.put("/api/customer/1/po/5/blok", headers=auth_header("superadmin"),
                   json={"blok": [{"kode_blok": MASTER[0], "volume_meranti_m3": 999}]})
    assert r.status_code == 400 and "melebihi volume PO" in r.get_json()["error"] and log == []


def test_simpan_blok_po_bukan_milik_customer(client, auth_header, monkeypatch):
    _pasang(monkeypatch, po_ada=False)
    assert client.put("/api/customer/1/po/5/blok", headers=auth_header("superadmin"), json={"blok": []}).status_code == 404


def test_simpan_blok_butuh_hak_akses(client, auth_header):
    assert client.put("/api/customer/1/po/5/blok", json={"blok": []}).status_code in (401, 422)


# ---------------------------------------------------------------- nominal: harga per blok
def _nominal(monkeypatch, harga_blok):
    def q(sql, params=None, one=False):
        if "FROM m_customer_perpanjangan_blok" in sql:
            return []
        if "FROM m_customer_po_blok" in sql:
            return harga_blok
        if "WITH jual" in sql:
            return [{"cust": "CV. A", "po_raw": "PO-1", "kel": "Meranti", "blok": "B1", "vol": 100.0},
                    {"cust": "CV. A", "po_raw": "PO-1", "kel": "Meranti", "blok": "B2", "vol": 50.0}]
        return [{"id_customer": 1, "cust": "CV. A", "no_po_kontrak": "PO-1", "status": "Aktif",
                 "hm": 1000.0, "hr": 500.0, "hk": 0.0, "rm": 300.0, "rr": 0.0}]
    monkeypatch.setattr(nom, "query", q)
    po = nom.fetch_nominal(2026, None)["customers"][0]["pos"][0]
    return next(i for i in po["items"] if i["kelompok"] == "Meranti"), po


def test_nominal_tanpa_rincian_blok_pakai_harga_po(monkeypatch):
    it, po = _nominal(monkeypatch, [])
    assert it["volume"] == 150.0 and it["nominal"] == 150000.0 and it["harga"] == 1000.0
    assert not it["harga_beragam"]


def test_nominal_pakai_harga_blok_bila_ada_dan_harga_po_bila_tidak(monkeypatch):
    # B1 berharga sendiri (2.000); B2 tanpa harga blok -> harga PO (1.000)
    it, po = _nominal(monkeypatch, [{"cust": "CV. A", "no_po_kontrak": "PO-1", "kode_blok": "B1",
                                     "volume_meranti_m3": None, "volume_rc_m3": None, "volume_ki_m3": None,
                                     "harga_meranti_rp": 2000.0, "harga_rc_rp": None, "harga_ki_rp": None}])
    assert it["nominal"] == 100 * 2000 + 50 * 1000 == 250000.0
    assert it["harga_beragam"] is True
    assert it["harga"] == round(250000.0 / 150.0, 2)           # harga rata-rata tertimbang untuk tampilan
    assert po["total_nominal"] == 250000.0


# ---------------------------------------------------------------- PO baru membawa blok
def _po_baru(monkeypatch, blok_ditulis, po_dibuat):
    def q(sql, params=None, one=False):
        if "FROM m_customer WHERE id=%s" in sql:
            return {"x": 1}
        if "FROM m_blok_rkt" in sql:
            return [{"kode_blok": k} for k in MASTER]
        return []
    monkeypatch.setattr(cust, "query", q)
    monkeypatch.setattr(cust, "execute_returning", lambda sql, p=None: po_dibuat.append(p) or {"id": 77})
    monkeypatch.setattr(cust, "_tulis_blok", lambda po_id, bersih: blok_ditulis.append((po_id, bersih)))


def test_po_baru_dengan_blok_valid_tersimpan_bersama(client, auth_header, monkeypatch):
    blok, po = [], []
    _po_baru(monkeypatch, blok, po)
    r = client.post("/api/customer/1/po", headers=auth_header("superadmin"), json={
        "no_po_kontrak": "PO-9", "volume_meranti_m3": 200,
        "blok": [{"kode_blok": MASTER[0].lower(), "volume_meranti_m3": 150, "harga_meranti_rp": 1500000}]})
    assert r.status_code == 201 and len(po) == 1
    assert blok == [(77, [{"kode_blok": MASTER[0], "keterangan": None, "volume_meranti_m3": 150.0,
                           "volume_rc_m3": None, "volume_ki_m3": None, "harga_meranti_rp": 1500000.0,
                           "harga_rc_rp": None, "harga_ki_rp": None}])]


def test_po_baru_blok_tidak_valid_tidak_membuat_po(client, auth_header, monkeypatch):
    """Validasi blok jalan SEBELUM PO dibuat: tak ada PO setengah jadi yang membuat Simpan ulang jadi ganda."""
    blok, po = [], []
    _po_baru(monkeypatch, blok, po)
    r = client.post("/api/customer/1/po", headers=auth_header("superadmin"), json={
        "no_po_kontrak": "PO-9", "volume_meranti_m3": 100,
        "blok": [{"kode_blok": MASTER[0], "volume_meranti_m3": 500}]})
    assert r.status_code == 400 and "melebihi volume PO" in r.get_json()["error"]
    assert po == [] and blok == []


def test_po_baru_tanpa_blok_tetap_seperti_dulu(client, auth_header, monkeypatch):
    blok, po = [], []
    _po_baru(monkeypatch, blok, po)
    r = client.post("/api/customer/1/po", headers=auth_header("superadmin"), json={"no_po_kontrak": "PO-9"})
    assert r.status_code == 201 and len(po) == 1 and blok == []
