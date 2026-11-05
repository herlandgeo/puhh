"""Paritas unduhan BAP kayu olahan (BAST /download, BAPB /bapb), Flask vs Rust, DB UJI.

Badan word/document.xml dibandingkan persis (karakter per karakter) setelah pembuka XML;
berkas lain di dalam .docx dibandingkan isinya. Selain BAP yang sudah ada, dibuat BAP sementara
untuk setiap penjualan olahan yang belum ber-BAP (jenis lain: serpih/chipper), lalu dihapus.

    python tests/paritas_bap_olahan.py     (dari folder backend-rs)
"""
import io
import re
import sys
import zipfile

sys.path.insert(0, "tests")
from paritas import FLASK, RUST, minta_json, token  # noqa: E402
from paritas_tulis import pastikan_db_uji  # noqa: E402
from paritas_xlsx import unduh  # noqa: E402

hasil = []


def catat(nama, d):
    hasil.append((nama, d))
    print(("BEDA " if d else "ok   ") + nama + (f"\n     {d}" if d else ""))


def badan(b):
    x = zipfile.ZipFile(io.BytesIO(b)).read("word/document.xml").decode("utf-8")
    return x[x.index("<w:body>"):]


def lain(b):
    """Berkas lain dalam .docx; XML dibandingkan kanonik (python-docx menulis ulang <w:t></w:t> jadi <w:t/>)."""
    from xml.etree.ElementTree import canonicalize
    z = zipfile.ZipFile(io.BytesIO(b))
    out = {}
    for n in z.namelist():
        if n == "word/document.xml":
            continue
        isi = z.read(n)
        if n.endswith((".xml", ".rels")):
            try:
                isi = canonicalize(isi.decode("utf-8"))
            except Exception:
                pass
        out[n] = isi
    return out


def bandingkan(id_ba, tok):
    for akhiran in ("download", "bapb"):
        path = f"/api/industri/bap-olahan/{id_ba}/{akhiran}"
        sf, tf, df, bf = unduh(FLASK, path, tok)
        sr, tr, dr, br = unduh(RUST, path, tok)
        nama = f"{akhiran} {id_ba}"
        if (sf, tf, df) != (sr, tr, dr):
            catat(nama, f"{sf} {tf} {df} vs {sr} {tr} {dr}")
            continue
        if sf != 200:
            catat(nama + f" [{sf}]", None if bf.strip() == br.strip() else f"{bf[:150]!r} vs {br[:150]!r}")
            continue
        a, b = badan(bf), badan(br)
        if a != b:
            i = next((i for i, (x, y) in enumerate(zip(a, b)) if x != y), min(len(a), len(b)))
            catat(nama, f"badan berbeda di posisi {i}:\n     F …{a[max(0, i - 120):i + 120]}\n     R …{b[max(0, i - 120):i + 120]}")
            continue
        la, lb = lain(bf), lain(br)
        d = [n for n in sorted(set(la) | set(lb)) if la.get(n) != lb.get(n)]
        catat(nama + " (badan persis sama)", f"berkas lain berbeda: {d}" if d else None)


def main():
    pastikan_db_uji()
    import psycopg2
    from paritas_tulis import URL
    c0 = psycopg2.connect(URL)
    cur0 = c0.cursor()
    cur0.execute("SELECT id FROM m_user WHERE role='industri' ORDER BY id LIMIT 1")
    tok = token("industri", identitas=str(cur0.fetchone()[0]))   # created_by ber-FK ke m_user
    c0.close()
    daftar = minta_json(FLASK, "/api/industri/bap-olahan", tok=tok)[1]
    ada = [r["id_ba"] for r in (daftar if isinstance(daftar, list) else daftar.get("data", []))]

    # penjualan serpih sementara (tabel Volume/Berat): DB uji hanya punya penjualan gergajian
    cur1 = psycopg2.connect(URL).cursor()
    cur1.execute("SELECT kode_pembeli FROM m_pembeli WHERE status='Aktif' ORDER BY kode_pembeli LIMIT 1")
    kode_pb = cur1.fetchone()[0]
    jual_baru = []
    for jenis in ("serpih",):
        s_, j_ = minta_json(FLASK, "/api/industri/penjualan-olahan", "POST", tok, {
            "jenis_produksi": jenis, "tanggal": "2026-02-27", "kode_pembeli": kode_pb, "kode_tpk": "TPKO-KM1",
            "no_dokumen": f"UJI-BAP-{jenis}", "harga_satuan": 1000,
            "items": [{"kelompok_jenis": "", "jenis_kayu": "Campuran & <Uji>", "volume_m3": 1.23456, "berat_ton": 0.987, "no_po_ko": "PO-UJI/1"},
                      {"kelompok_jenis": "", "volume_m3": 0.5, "berat_ton": None}]})
        if s_ in (200, 201) and isinstance(j_, dict) and j_.get("id"):
            jual_baru.append(j_["id"])
        else:
            print(f"   (penjualan {jenis} sementara gagal:", s_, j_, ")")
    # BAP sementara untuk penjualan olahan yang tersedia (semua jenis), dibuat lewat Flask
    tersedia = minta_json(FLASK, "/api/industri/bap-olahan/penjualan-tersedia", tok=tok)[1]
    tersedia = tersedia if isinstance(tersedia, list) else tersedia.get("data", [])
    dibuat = []
    tersedia = [p for p in tersedia if not p.get("ada_bap")]
    tersedia = [p for p in tersedia if p["id"] in jual_baru] + [p for p in tersedia if p["id"] not in jual_baru][:3]
    for i, p in enumerate(tersedia):
        badan_ba = {"penjualan_id": p["id"], "nomor_urut": f"9{i}", "tanggal_ba": "2026-02-28",
                    "pihak_pertama": "Uji Pertama", "pihak_kedua": "Uji & <Kedua>",
                    "jabatan_pertama": "Kepala" if i % 2 else "", "petugas_industri": "Petugas Uji" if i % 2 else "",
                    "ganis_pkgr": "Ganis Uji", "no_reg_ganis_pkgr": "REG-1" if i % 2 else ""}
        s, j = minta_json(FLASK, "/api/industri/bap-olahan", "POST", tok, badan_ba)
        if s in (200, 201) and isinstance(j, dict):
            dibuat.append(j.get("id_ba") or j.get("no_ba"))
        else:
            print("   (BAP sementara gagal dibuat:", s, j, ")")
    print(f"BAP ada: {ada} · sementara: {dibuat}")
    try:
        for id_ba in ada + [x for x in dibuat if x]:
            bandingkan(id_ba, tok)
        bandingkan("TIDAK-ADA", tok)
        # penjaga role: akun internal ditolak
        s1 = unduh(FLASK, f"/api/industri/bap-olahan/{ada[0]}/download", token("viewer"))
        s2 = unduh(RUST, f"/api/industri/bap-olahan/{ada[0]}/download", token("viewer"))
        catat("role viewer", None if (s1[0], s1[3].strip()) == (s2[0], s2[3].strip()) else f"{s1[0]} vs {s2[0]}")
    finally:
        c = psycopg2.connect(URL)
        c.autocommit = True
        for id_ba in dibuat:
            if id_ba:
                minta_json(FLASK, f"/api/industri/bap-olahan/{id_ba}", "DELETE", tok)
        for pid in jual_baru:
            minta_json(FLASK, f"/api/industri/penjualan-olahan/{pid}", "DELETE", tok)
        c.close()

    gagal = sum(1 for _, d in hasil if d)
    print(f"\n{len(hasil) - gagal}/{len(hasil)} sama")
    sys.exit(1 if gagal else 0)


if __name__ == "__main__":
    main()
