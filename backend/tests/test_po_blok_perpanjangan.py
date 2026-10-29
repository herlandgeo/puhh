"""Perpanjangan kontrak membawa blok: validasi, simpan, dan penggabungan ke kuota blok di rekap PO."""
import contextlib

import pytest

import routes.customer as cust

MASTER = ["THPB-KUKAR-RKT 2026", "THPB-KUKAR-RKT-CO 2025", "TPTJ-KUKAR-RKT 2026"]


def _blok_isi(**v):
    return {"keterangan": None, "volume_meranti_m3": None, "volume_rc_m3": None, "volume_ki_m3": None,
            "harga_meranti_rp": None, "harga_rc_rp": None, "harga_ki_rp": None, **v}


# ---------------------------------------------------------------- validasi
def test_batas_nol_adalah_batas_bukan_tanpa_batas():
    """Seluruh volume PO sudah dialokasikan ke blok perpanjangan -> sisa 0 harus menolak, bukan lolos."""
    with pytest.raises(ValueError, match="melebihi volume PO"):
        cust.validasi_blok([{"kode_blok": MASTER[0], "volume_meranti_m3": 1}], MASTER, {"meranti": 0.0})
    assert cust.validasi_blok([{"kode_blok": MASTER[0], "volume_meranti_m3": 1}], MASTER, {"meranti": None})


def test_nama_batas_muncul_di_pesan():
    with pytest.raises(ValueError, match="melebihi volume perpanjangan"):
        cust.validasi_blok([{"kode_blok": MASTER[0], "volume_rc_m3": 9}], MASTER, {"rc": 5.0}, batas_nama="perpanjangan")


# ---------------------------------------------------------------- rincian blok PO dikurangi alokasi perpanjangan
def test_blok_po_dikurangi_alokasi_perpanjangan(client, auth_header, monkeypatch):
    """PO efektif 200; perpanjangan sudah mengalokasikan 150 ke blok -> rincian blok PO maksimal 50."""
    ditulis = []

    def q(sql, params=None, one=False):
        if "FROM m_customer_po WHERE id=%s AND id_customer" in sql:
            return {"x": 1}
        if "FROM m_customer_perpanjangan_blok eb" in sql:
            return {"meranti": 150.0, "rc": 0.0}
        if "SUM(pp.volume_meranti_m3)" in sql:
            return {"meranti": 200.0, "rc": None}
        if "FROM m_blok_rkt" in sql and "JOIN" not in sql:
            return [{"kode_blok": k} for k in MASTER]
        return []
    monkeypatch.setattr(cust, "query", q)
    monkeypatch.setattr(cust, "_tulis_blok", lambda po_id, bersih: ditulis.append(bersih))
    h = auth_header("superadmin")

    r = client.put("/api/customer/1/po/5/blok", headers=h, json={"blok": [{"kode_blok": MASTER[0], "volume_meranti_m3": 60}]})
    assert r.status_code == 400 and "setelah dikurangi rincian blok perpanjangan" in r.get_json()["error"]
    assert ditulis == []
    r = client.put("/api/customer/1/po/5/blok", headers=h, json={"blok": [{"kode_blok": MASTER[0], "volume_meranti_m3": 50}]})
    assert r.status_code == 200 and len(ditulis) == 1


# ---------------------------------------------------------------- endpoint perpanjangan
def _pp(monkeypatch, blok_tersimpan=None, volume=(None, None)):
    """Kueri/penulis palsu untuk endpoint perpanjangan; mencatat apa yang dibuat dan ditulis."""
    catatan = {"dibuat": [], "blok": [], "update": []}

    def q(sql, params=None, one=False):
        if "FROM m_customer_po WHERE id=%s AND id_customer" in sql:
            return {"x": 1}
        if "volume_rc_m3 FROM m_customer_perpanjangan" in sql:
            return {"volume_meranti_m3": volume[0], "volume_rc_m3": volume[1]}
        if "FROM m_customer_perpanjangan_blok b LEFT JOIN" in sql:
            return blok_tersimpan or []
        if "FROM m_blok_rkt" in sql:
            return [{"kode_blok": k} for k in MASTER]
        if "SELECT * FROM m_customer_perpanjangan WHERE id=%s" in sql:
            return {"id": 9}
        if "WHERE id_po=%s" in sql:
            return [{"id": 9, "judul": "Tahap I"}, {"id": 10, "judul": "Tahap II"}]
        return None if one else []
    monkeypatch.setattr(cust, "query", q)
    monkeypatch.setattr(cust, "execute_returning", lambda sql, p=None: catatan["dibuat"].append(p) or {"id": 9})
    monkeypatch.setattr(cust, "execute", lambda sql, p=None: catatan["update"].append(sql))
    monkeypatch.setattr(cust, "_tulis_blok_pp", lambda pp_id, bersih: catatan["blok"].append((pp_id, bersih)))
    return catatan


def test_perpanjangan_baru_dengan_blok(client, auth_header, monkeypatch):
    c = _pp(monkeypatch)
    r = client.post("/api/customer/1/po/5/perpanjangan", headers=auth_header("superadmin"), json={
        "judul": "Tahap I", "volume_meranti_m3": 100,
        "blok": [{"kode_blok": MASTER[2].lower(), "volume_meranti_m3": 60}, {"kode_blok": MASTER[0], "volume_meranti_m3": 40}]})
    assert r.status_code == 201 and len(c["dibuat"]) == 1
    assert c["blok"][0][0] == 9 and [b["kode_blok"] for b in c["blok"][0][1]] == [MASTER[2], MASTER[0]]


def test_perpanjangan_baru_blok_melebihi_tambahan_tidak_dibuat(client, auth_header, monkeypatch):
    """Validasi jalan SEBELUM perpanjangan dibuat: tak ada perpanjangan setengah jadi."""
    c = _pp(monkeypatch)
    r = client.post("/api/customer/1/po/5/perpanjangan", headers=auth_header("superadmin"), json={
        "judul": "Tahap I", "volume_meranti_m3": 100, "blok": [{"kode_blok": MASTER[0], "volume_meranti_m3": 101}]})
    assert r.status_code == 400 and "melebihi volume perpanjangan" in r.get_json()["error"]
    assert c["dibuat"] == [] and c["blok"] == []


def test_perpanjangan_baru_tanpa_blok_tetap_seperti_dulu(client, auth_header, monkeypatch):
    c = _pp(monkeypatch)
    r = client.post("/api/customer/1/po/5/perpanjangan", headers=auth_header("superadmin"), json={"judul": "Tahap I"})
    assert r.status_code == 201 and len(c["dibuat"]) == 1 and c["blok"] == []


def test_edit_perpanjangan_mengganti_blok(client, auth_header, monkeypatch):
    c = _pp(monkeypatch, volume=(100, None))
    r = client.put("/api/customer/1/perpanjangan/9", headers=auth_header("superadmin"),
                   json={"blok": [{"kode_blok": MASTER[1], "volume_meranti_m3": 100}]})
    assert r.status_code == 200 and c["update"] == []            # hanya blok yang ditulis, tak ada UPDATE kosong
    assert c["blok"] == [(9, [_blok_isi(kode_blok=MASTER[1], volume_meranti_m3=100.0)])]


def test_edit_perpanjangan_blok_kosong_menghapus_semua(client, auth_header, monkeypatch):
    c = _pp(monkeypatch, volume=(100, None))
    r = client.put("/api/customer/1/perpanjangan/9", headers=auth_header("superadmin"), json={"blok": []})
    assert r.status_code == 200 and c["blok"] == [(9, [])]


def test_edit_perpanjangan_volume_dikecilkan_di_bawah_blok_ditolak(client, auth_header, monkeypatch):
    """Tanpa mengirim blok pun, volume baru dicek terhadap blok yang sudah tersimpan."""
    c = _pp(monkeypatch, volume=(100, None), blok_tersimpan=[
        {"id_perpanjangan": 9, "kode_blok": MASTER[0], "volume_meranti_m3": 80, "volume_rc_m3": None, "volume_ki_m3": None}])
    r = client.put("/api/customer/1/perpanjangan/9", headers=auth_header("superadmin"), json={"volume_meranti_m3": 50})
    assert r.status_code == 400 and "melebihi volume perpanjangan" in r.get_json()["error"]
    assert c["update"] == [] and c["blok"] == []                     # tidak ada yang berubah
    # dinaikkan: boleh, UPDATE jalan, blok tak disentuh
    r = client.put("/api/customer/1/perpanjangan/9", headers=auth_header("superadmin"), json={"volume_meranti_m3": 120})
    assert r.status_code == 200 and len(c["update"]) == 1 and c["blok"] == []


def test_edit_perpanjangan_tanpa_perubahan_ditolak(client, auth_header, monkeypatch):
    _pp(monkeypatch, volume=(100, None))
    assert client.put("/api/customer/1/perpanjangan/9", headers=auth_header("superadmin"), json={}).status_code == 400


def test_daftar_perpanjangan_membawa_blok(client, auth_header, monkeypatch):
    _pp(monkeypatch, blok_tersimpan=[{"id": 1, "id_perpanjangan": 9, "kode_blok": MASTER[0], "volume_meranti_m3": 5}])
    r = client.get("/api/customer/1/po/5/perpanjangan", headers=auth_header("viewer"))
    data = r.get_json()
    assert r.status_code == 200 and [x["id"] for x in data] == [9, 10]
    assert data[0]["blok"][0]["kode_blok"] == MASTER[0] and data[1]["blok"] == []


# ---------------------------------------------------------------- tulis blok perpanjangan (SQL)
def test_tulis_blok_pp_upsert_hanya_yang_berubah_lalu_hapus_yang_hilang(monkeypatch):
    log = []

    class Kursor:
        def execute(self, sql, params=None):
            log.append((" ".join(sql.split()), params))

    @contextlib.contextmanager
    def trx():
        class Sambungan:
            def cursor(self_):
                return Kursor()
        yield Sambungan()
    monkeypatch.setattr(cust, "transaction", trx)

    cust._tulis_blok_pp(9, [_blok_isi(kode_blok=MASTER[0], volume_meranti_m3=40.0, harga_meranti_rp=1800000.0)])
    assert "ON CONFLICT (id_perpanjangan, kode_blok) DO UPDATE" in log[0][0] and "IS DISTINCT FROM" in log[0][0]
    assert "harga_meranti_rp = EXCLUDED.harga_meranti_rp" in log[0][0]
    assert log[0][1][:3] == (9, MASTER[0], 40.0) and log[0][1][5] == 1800000.0     # harga ikut tertulis
    assert "DELETE FROM m_customer_perpanjangan_blok" in log[1][0] and log[1][1] == (9, [MASTER[0]])


# ---------------------------------------------------------------- rekap: tambahan perpanjangan menyatu ke kuota blok
def test_rekap_menggabungkan_tambahan_perpanjangan_ke_kuota_blok(client, auth_header, monkeypatch):
    po = {"id": 5, "no_po_kontrak": "PO-1", "volume_meranti_awal": 100, "volume_rc_awal": None,
          "tambah_meranti": 70, "tambah_rc": 0, "volume_meranti_m3": 170, "volume_rc_m3": None,
          "volume_stapel_meranti_m3": None, "volume_stapel_rc_m3": None, "harga_meranti_rp": 1000,
          "harga_rc_rp": None, "harga_ki_rp": None, "tgl_mulai": None, "tgl_berakhir": None,
          "status": "Aktif", "keterangan": None, "tgl_perpanjangan": None}

    def blok_po(kode, vol, harga):
        return {"id": 1, "id_po": 5, "kode_blok": kode, "nama_blok": kode, "volume_meranti_m3": vol,
                "volume_rc_m3": None, "volume_ki_m3": None, "harga_meranti_rp": harga,
                "harga_rc_rp": None, "harga_ki_rp": None, "keterangan": None}

    def q(sql, params=None, one=False):
        if "SELECT id, nama_customer FROM m_customer" in sql:
            return {"id": 1, "nama_customer": "CV. A"}
        if "FROM m_customer_perpanjangan_blok eb" in sql:        # tambahan: B1 +40 (sudah ada di PO), B2 +30 (baru)
            return [{"id_po": 5, "id_pp": 77, "judul": "Tahap I", "kode_blok": "B1", "nama_blok": "B1", "volume_meranti_m3": 40,
                     "volume_rc_m3": None, "volume_ki_m3": None,
                     "harga_meranti_rp": 1800, "harga_rc_rp": None, "harga_ki_rp": None},
                    {"id_po": 5, "id_pp": 78, "judul": "Tahap II", "kode_blok": "B2", "nama_blok": "B2", "volume_meranti_m3": 30,
                     "volume_rc_m3": None, "volume_ki_m3": None,
                     "harga_meranti_rp": 1700, "harga_rc_rp": None, "harga_ki_rp": None}]
        if "FROM m_customer_po_blok b LEFT JOIN" in sql:
            return [blok_po("B1", 100, 1500)]
        if "FROM m_customer_po po" in sql and "LEFT JOIN (SELECT id_po" in sql:
            return [po]
        if "GROUP BY 1, 2, 3" in sql:                             # realisasi per blok
            return [{"po": "po-1", "blok": "B1", "kel": "Meranti", "vol": 60},
                    {"po": "po-1", "blok": "B3", "kel": "Meranti", "vol": 5}]
        if "COUNT(DISTINCT p.no_skshhk)" in sql:
            return {"jml_skshhk": 1, "batang": 2, "volume_total": 65, "volume_meranti": 65, "volume_rc": 0}
        if "FROM t_penjualan_stapel" in sql:
            return {"volume_stapel_meranti": 0, "volume_stapel_rc": 0, "volume_stapel": 0}
        return None if one else []
    monkeypatch.setattr(cust, "query", q)

    r = client.get("/api/customer/1/rekap_po", headers=auth_header("viewer"))
    assert r.status_code == 200
    entri = r.get_json()["per_po"][0]
    per_blok = {b["kode_blok"]: b for b in entri["blok"]}

    b1 = per_blok["B1"]                                           # 100 awal + 40 perpanjangan
    assert (b1["awal_meranti"], b1["tambah_meranti"], b1["volume_meranti_m3"]) == (100.0, 40.0, 140.0)
    assert b1["terjual_meranti"] == 60.0 and b1["pct_meranti"] == 42.9 and b1["ada_di_po"] is True
    assert b1["harga_meranti_rp"] == 1500.0
    assert b1["harga_tahap_meranti"] == [1500.0, 1800.0]        # awal, lalu perpanjangan

    b2 = per_blok["B2"]                                           # hanya ada karena perpanjangan
    assert b2["ada_di_po"] is False and b2["volume_meranti_m3"] == 30.0 and b2["tambah_meranti"] == 30.0
    assert b2["terjual_meranti"] == 0.0 and b2["harga_meranti_rp"] == 0   # tak ada harga awal di PO
    assert b2["harga_tahap_meranti"] == [1700.0]                         # hanya tahap perpanjangan

    # penjualan dari blok di luar rincian (B3) wajar: tidak muncul sebagai blok dan tanpa peringatan apa pun
    assert "B3" not in per_blok and "blok_di_luar" not in entri
