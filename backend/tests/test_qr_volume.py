"""Ringkasan volume QR & Scan: total dari ID yang diketik, dengan kueri massal."""
import routes.qr as qr


def _palsu(tabel):
    """Kueri palsu: jawaban dipilih dari nama tabel / bentuk SQL; mencatat jumlah kueri."""
    panggilan = []

    def q(sql, params=None, one=False):
        panggilan.append(sql)
        for kunci, baris in tabel.items():
            if kunci in sql:
                return baris
        return []
    return q, panggilan


def test_mode_qr_menjumlah_batang_potongan_dan_stapel(monkeypatch):
    q, panggilan = _palsu({
        "FROM t_lhp_batang": [{"id_kayu": "A1", "v": 2.5}],
        "FROM t_bucking": [{"id_potongan": "K1.01", "id_barcode_potongan": None, "v": 0.4}],
        "FROM t_stapel_meter": [{"id_stapel": "SM1", "id_barcode": None, "v": 3.0}],
    })
    monkeypatch.setattr(qr, "query", q)

    r = qr._hitung_volume(["a1", "K1.01", "SM1", "ZZ", "a1"], "qr")   # duplikat & huruf kecil

    assert r["jumlah"] == 4                       # a1 ganda dihitung satu
    assert r["ditemukan"] == 3
    assert r["tidak_ditemukan"] == ["ZZ"]
    assert r["total_volume"] == 5.9
    assert len(panggilan) == 3                    # satu kueri per sumber, bukan per ID


def test_mode_qr_lewati_kueri_bila_semua_sudah_ketemu(monkeypatch):
    q, panggilan = _palsu({"FROM t_lhp_batang": [{"id_kayu": "A1", "v": 1.0}, {"id_kayu": "A2", "v": 2.0}]})
    monkeypatch.setattr(qr, "query", q)

    r = qr._hitung_volume(["A1", "A2"], "qr")

    assert r["total_volume"] == 3.0 and r["tidak_ditemukan"] == []
    assert len(panggilan) == 1                    # tak ada ID tersisa → bucking & stapel tidak ditanya


def test_mode_pindah_potongan_ikut_induk_dan_dihitung_sekali(monkeypatch):
    """Dua potongan dari induk K1 + batang K1 sendiri → volume K1 dihitung satu kali."""
    def q(sql, params=None, one=False):
        if "UPPER(id_kayu)" in sql:               # cari batang langsung
            return [{"id_kayu": "K1", "id_barcode": "BC-K1", "v": 4.0}]
        if "FROM t_bucking" in sql:               # potongan → induk
            return [{"id_potongan": "K1.01", "id_barcode_potongan": None, "id_batang_induk": "K1"},
                    {"id_potongan": "K1.02", "id_barcode_potongan": None, "id_batang_induk": "K1"},
                    {"id_potongan": "K2.01", "id_barcode_potongan": None, "id_batang_induk": "K2"}]
        return [{"id_kayu": "K2", "v": 1.5}]      # volume induk yang belum diketahui
    monkeypatch.setattr(qr, "query", q)

    r = qr._hitung_volume(["K1", "K1.01", "K1.02", "K2.01", "XX"], "pindah")

    assert r["ditemukan"] == 2                    # K1 dan K2
    assert r["total_volume"] == 5.5               # 4.0 + 1.5, K1 tidak ganda
    assert r["tidak_ditemukan"] == ["XX"]


def test_endpoint_menolak_masukan_salah_dan_terlalu_banyak(client, auth_header):
    h = auth_header("operator")
    assert client.post("/api/qr/ringkas-volume", json={"ids": "A1"}, headers=h).status_code == 400
    assert client.post("/api/qr/ringkas-volume", json={"ids": ["A"] * 501}, headers=h).status_code == 400


def test_endpoint_butuh_login(client):
    assert client.post("/api/qr/ringkas-volume", json={"ids": ["A1"]}).status_code in (401, 422)
