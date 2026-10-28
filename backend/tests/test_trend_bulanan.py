"""Trend penjualan: total per bulan harus dari tanggal SKSHHK, bukan dari penjumlahan minggu."""
import datetime

import services.trend_mingguan_service as svc


def test_bulanan_tidak_dijumlah_dari_minggu(monkeypatch):
    """Minggu 30 Mar–5 Apr: 40 m³ terjual 31 Mar, 60 m³ terjual 1–3 Apr.
    Dijumlah per minggu seluruh 100 jatuh ke Maret (bulan hari Senin); yang benar 40 Mar / 60 Apr."""
    def q(sql, params=None, one=False):
        if "date_trunc('month'" in sql:
            return [
                {"bulan": datetime.date(2026, 3, 1), "pembeli": "PT A", "volume": 40},
                {"bulan": datetime.date(2026, 4, 1), "pembeli": "PT A", "volume": 60},
            ]
        return [{"minggu": datetime.date(2026, 3, 30), "pembeli": "PT A", "volume": 100,
                 "batang": 5, "skshhk": 2}]
    monkeypatch.setattr(svc, "query", q)

    d = svc.hitung_trend_mingguan(tahun=2026)

    assert d["rows"][0]["PT A"] == 100          # mingguan tetap utuh per minggu
    per_bulan = {r["label"]: r["PT A"] for r in d["bulanan"]}
    assert per_bulan == {"Mar 26": 40.0, "Apr 26": 60.0}
    assert sum(r["__total__"] for r in d["bulanan"]) == 100.0


def test_bulanan_urut_kronologis_dan_total(monkeypatch):
    def q(sql, params=None, one=False):
        if "date_trunc('month'" in sql:
            return [
                {"bulan": datetime.date(2026, 5, 1), "pembeli": "PT B", "volume": 7.5},
                {"bulan": datetime.date(2026, 1, 1), "pembeli": "PT A", "volume": 2.25},
                {"bulan": datetime.date(2026, 1, 1), "pembeli": "PT B", "volume": 1},
            ]
        return [{"minggu": datetime.date(2026, 1, 5), "pembeli": "PT A", "volume": 2.25, "batang": 1, "skshhk": 1},
                {"minggu": datetime.date(2026, 5, 4), "pembeli": "PT B", "volume": 7.5, "batang": 1, "skshhk": 1}]
    monkeypatch.setattr(svc, "query", q)

    d = svc.hitung_trend_mingguan(tahun=2026)

    assert [r["bulan"] for r in d["bulanan"]] == ["2026-01", "2026-05"]
    assert d["bulanan"][0]["__total__"] == 3.25
    assert d["bulanan"][1]["PT A"] == 0.0       # pembeli tanpa penjualan bulan itu = 0, bukan hilang
