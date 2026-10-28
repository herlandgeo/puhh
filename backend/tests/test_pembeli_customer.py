"""Pembeli = Customer (migrasi 0052): penjualan tersambung ke m_customer; satu pintu tulis."""
import routes.customer as cust
import routes.penjualan as pj


def _query(tabel):
    """Kueri palsu: jawaban dipilih dari potongan SQL; mencatat parameter."""
    panggilan = []

    def q(sql, params=None, one=False):
        panggilan.append((sql, params))
        for kunci, jawab in tabel.items():
            if kunci in sql:
                return jawab(params) if callable(jawab) else jawab
        return None if one else []
    return q, panggilan


# ---- resolve_customer
def test_resolve_pakai_id_dari_pilihan_layar(monkeypatch):
    q, _ = _query({"WHERE id=%s": {"id": 11, "kode_customer": "PB-008"}})
    monkeypatch.setattr(pj, "query", q)
    assert pj.resolve_customer({"id_customer": "11", "pembeli": "nama apa saja"}) == (11, "PB-008")


def test_resolve_id_tak_dikenal_jatuh_ke_nama(monkeypatch):
    q, _ = _query({"WHERE id=%s": None,
                   "LOWER(TRIM(nama_customer))": [{"id": 6, "kode_customer": "PB-006"}]})
    monkeypatch.setattr(pj, "query", q)
    assert pj.resolve_customer({"id_customer": 999, "pembeli": "  pt. lubrisindo jaya gemilang "}) == (6, "PB-006")


def test_resolve_nama_ganda_tidak_ditebak(monkeypatch):
    """Dua customer bernama sama → jangan menebak; penjualan tetap tersimpan dengan nama teks."""
    q, _ = _query({"LOWER(TRIM(nama_customer))": [{"id": 1, "kode_customer": "A"}, {"id": 2, "kode_customer": "B"}]})
    monkeypatch.setattr(pj, "query", q)
    assert pj.resolve_customer({"pembeli": "Sama"}) == (None, None)


def test_resolve_tanpa_data(monkeypatch):
    monkeypatch.setattr(pj, "query", lambda *a, **k: [])
    assert pj.resolve_customer({}) == (None, None)
    assert pj.resolve_customer({"id_customer": "bukan angka", "pembeli": ""}) == (None, None)


# ---- hapus customer: tautan penjualan mencegah penghapusan
def _hapus(client, auth_header, monkeypatch, punya_transaksi):
    ditulis = []
    q, panggilan = _query({
        "SELECT nama_customer FROM m_customer": {"nama_customer": "CV. Berkah"},
        "FROM t_penjualan": {"x": 1} if punya_transaksi else None,
    })
    monkeypatch.setattr(cust, "query", q)
    monkeypatch.setattr(cust, "execute", lambda sql, p=None: ditulis.append(sql))
    r = client.delete("/api/customer/1", headers=auth_header("superadmin"))
    return r, ditulis, panggilan


def test_hapus_customer_bertransaksi_hanya_dinonaktifkan(client, auth_header, monkeypatch):
    r, ditulis, panggilan = _hapus(client, auth_header, monkeypatch, True)
    assert r.status_code == 200 and "Dinonaktifkan" in r.get_json()["pesan"]
    assert len(ditulis) == 1 and "Nonaktif" in ditulis[0] and "DELETE" not in ditulis[0]
    sql = next(s for s, _ in panggilan if "t_penjualan" in s)
    # periksa SEMUA tautan, bukan hanya nama teks
    assert "id_customer" in sql and "t_penjualan_olahan" in sql and "t_penjualan_stapel" in sql


def test_hapus_customer_tanpa_transaksi_dihapus(client, auth_header, monkeypatch):
    r, ditulis, _ = _hapus(client, auth_header, monkeypatch, False)
    assert r.status_code == 200 and ditulis == ["DELETE FROM m_customer WHERE id=%s"]


# ---- satu pintu tulis: /master/pembeli hanya baca
def test_master_pembeli_tidak_bisa_ditulis_lagi(client, auth_header):
    h = auth_header("superadmin")
    assert client.post("/api/master/pembeli", json={"kode_pembeli": "PB-X", "nama_pembeli": "X"}, headers=h).status_code == 405
    assert client.put("/api/master/pembeli/PB-001", json={"nama_pembeli": "Y"}, headers=h).status_code in (404, 405)
    assert client.delete("/api/master/pembeli/PB-001", headers=h).status_code in (404, 405)


def test_master_pembeli_baca_masih_jalan(client, auth_header, monkeypatch):
    import routes.master as m
    monkeypatch.setattr(m, "query", lambda sql, p=None, one=False: [{"kode_pembeli": "PB-001"}])
    r = client.get("/api/master/pembeli", headers=auth_header("viewer"))
    assert r.status_code == 200 and r.get_json()[0]["kode_pembeli"] == "PB-001"
