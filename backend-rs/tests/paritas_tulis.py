"""Uji paritas TULIS Flask vs Rust di DB UJI (bukan produksi!).

Skenario yang sama dijalankan dua kali: lewat Flask dengan kode data ber-akhiran F, lalu
lewat Rust dengan akhiran R. Dibandingkan (setelah akhiran & id dinormalkan):
  1. status + JSON setiap jawaban,
  2. isi baris tabel master setelah skenario,
  3. jejak audit_log: baris 'api' (catat_aktivitas) dan baris trigger (user_id dari sipuhh.user_id).

Prasyarat: Flask (:5000) dan Rust (:5001) jalan dengan DATABASE_URL = TEST_DATABASE_URL
(backend/.env.uji). Skrip menolak jalan bila URL bukan database lokal bernama sipuhh_uji.

    python tests/paritas_tulis.py
"""
import json
import os
import pathlib
import re
import sys
import time
from urllib.parse import urlparse

import psycopg2
import psycopg2.extras

sys.path.insert(0, str(pathlib.Path(__file__).parent))
from paritas import FLASK, RUST, beda, minta_json  # noqa: E402

ENV_UJI = pathlib.Path(__file__).resolve().parents[2] / "backend" / ".env.uji"
URL = next(l.split("=", 1)[1].strip() for l in open(ENV_UJI) if l.startswith("TEST_DATABASE_URL="))
u = urlparse(URL)
# Port bebas (PostgreSQL 18 Windows = 5433); yang menentukan: host lokal + database bernama sipuhh_uji.
if u.hostname not in ("127.0.0.1", "localhost") or u.path.lstrip("/") != "sipuhh_uji":
    sys.exit(f"Menolak: DB uji harus lokal dan bernama sipuhh_uji, bukan {u.hostname}:{u.port}{u.path}")

# tiga blok nyata dari master untuk rincian PO
BLOK_UJI = ("THPB-KUKAR-RKT-CO 2024", "THPB-KUKAR-RKT 2024", "THPB-KUKAR-RKT 2025")

# akun nyata di DB uji (id dipakai trigger audit & catat_aktivitas)
SUPER, OPERATOR, VIEWER, ADMIN = ("1", "superadmin"), ("7", "operator"), ("4", "viewer"), ("3", "admin")


def db():
    c = psycopg2.connect(URL)
    c.autocommit = True
    return c


def pastikan_db_uji():
    """Tolak jalan bila Flask ATAU Rust yang dituju tidak membaca DB uji.

    Pernah terjadi: Rust lokal gagal bind :5001 karena port dipakai container dev yang
    tersambung ke Supabase PRODUKSI, lalu uji tulis mendarat di produksi. Penanda acak
    disisipkan ke DB uji lalu harus terlihat lewat /api/master/tpk di kedua server."""
    import secrets
    from paritas import token as buat
    kode = "TPK-PENANDA-" + secrets.token_hex(4)
    cur = db().cursor()
    cur.execute("INSERT INTO m_tpk(kode_tpk, nama_tpk) VALUES (%s, 'penanda uji paritas')", (kode,))
    try:
        for nama, base in (("Flask", FLASK), ("Rust", RUST)):
            # parameter acak: singgahan Flask (20 dtk) berkunci path+query, jangan sampai basi
            st, data = minta_json(base, f"/api/master/tpk?_={kode}", "GET", buat("viewer"))
            if st != 200 or not any(r.get("kode_tpk") == kode for r in data):
                sys.exit(f"Menolak: {nama} {base} tidak membaca DB uji (status {st}). "
                         "Periksa port (container dev?) dan DATABASE_URL server itu.")
    finally:
        cur.execute("DELETE FROM m_tpk WHERE kode_tpk=%s", (kode,))
    print("DB uji terkonfirmasi di Flask & Rust")


def skenario(x):
    """Daftar (nama, metode, jalur, badan, akun). `{id_*}` diisi dari jawaban sebelumnya."""
    blok = f"UJI-{x}-2026"
    return [
        ("blok baru", "POST", "/api/master/blok",
         {"kode_blok": blok, "nama_blok": "Uji", "tahun_rkt": "2026", "luas_ha": "12,5", "jenis_hutan": "TPTJ"}, OPERATOR),
        ("blok ganda (beda huruf)", "POST", "/api/master/blok", {"kode_blok": blok.lower(), "nama_blok": "Uji"}, OPERATOR),
        ("blok luas salah", "POST", "/api/master/blok", {"kode_blok": blok + "B", "nama_blok": "U", "luas_ha": "abc"}, OPERATOR),
        ("blok luas negatif", "POST", "/api/master/blok", {"kode_blok": blok + "B", "nama_blok": "U", "luas_ha": -1}, OPERATOR),
        ("blok tanpa nama", "POST", "/api/master/blok", {"kode_blok": blok + "B"}, OPERATOR),
        ("blok jenis salah", "POST", "/api/master/blok", {"kode_blok": blok + "B", "nama_blok": "U", "jenis_hutan": "X"}, OPERATOR),
        ("blok ubah", "PUT", f"/api/master/blok/{blok}", {"nama_blok": " Uji 2 ", "status": "Nonaktif", "luas_ha": ""}, OPERATOR),
        ("blok ubah kosong", "PUT", f"/api/master/blok/{blok}", {}, OPERATOR),
        ("blok ubah status salah", "PUT", f"/api/master/blok/{blok}", {"status": "Hapus"}, OPERATOR),
        ("blok ubah tak ada", "PUT", f"/api/master/blok/TIDAK-ADA-{x}", {"nama_blok": "x"}, OPERATOR),
        ("blok tanpa token", "POST", "/api/master/blok", {"kode_blok": blok + "C", "nama_blok": "U"}, None),

        ("jenis baru", "POST", "/api/master/jenis",
         {"kode_jenis": f"UJ{x}", "nama_jenis": f"Uji Jenis {x}", "kelompok": "RC", "tarif_psdh": 1500}, OPERATOR),
        ("jenis ganda", "POST", "/api/master/jenis", {"kode_jenis": f"UJ{x}", "nama_jenis": "a", "kelompok": "RC"}, OPERATOR),
        ("jenis kelompok salah", "POST", "/api/master/jenis", {"kode_jenis": f"UK{x}", "nama_jenis": "a", "kelompok": "KI"}, OPERATOR),
        ("jenis ubah bukan superadmin", "PUT", f"/api/master/jenis/UJ{x}", {"kelompok": "Meranti"}, OPERATOR),
        ("jenis ubah", "PUT", f"/api/master/jenis/UJ{x}", {"kelompok": "Meranti", "tarif_dr": 2.5}, SUPER),
        ("jenis ubah tak ada", "PUT", f"/api/master/jenis/TAK{x}", {"kelompok": "RC"}, SUPER),

        ("tarif baru", "POST", "/api/master/tarif-psdh",
         {"kode_jenis": f"UJ{x}", "sortimen": "kbs", "tahun_berlaku": "2026", "psdh_rp": "1000",
          "dr_nilai": "", "dr_mata_uang": "usd", "kurs_usd": 16000, "keterangan": "  "}, OPERATOR),
        ("tarif upsert", "POST", "/api/master/tarif-psdh",
         {"kode_jenis": f"UJ{x}", "sortimen": "KBS", "tahun_berlaku": 2026, "psdh_rp": "x", "dr_mata_uang": "eur"}, OPERATOR),
        ("tarif sortimen salah", "POST", "/api/master/tarif-psdh", {"kode_jenis": f"UJ{x}", "sortimen": "KX"}, OPERATOR),
        ("tarif tahun salah", "POST", "/api/master/tarif-psdh", {"kode_jenis": f"UJ{x}", "sortimen": "KB", "tahun_berlaku": "20x"}, OPERATOR),
        ("tarif jenis tak ada", "POST", "/api/master/tarif-psdh", {"kode_jenis": "TAK", "sortimen": "KB", "tahun_berlaku": 1}, OPERATOR),
        ("tarif hapus", "DELETE", "/api/master/tarif-psdh/{id_tarif}", None, OPERATOR),
        ("tarif hapus lagi", "DELETE", "/api/master/tarif-psdh/{id_tarif}", None, OPERATOR),

        ("luas petak", "POST", "/api/master/luas-petak", {"kode_blok": blok, "petak": "P1", "luas_rencana_ha": "3.25"}, OPERATOR),
        ("luas petak nol", "POST", "/api/master/luas-petak", {"kode_blok": blok, "petak": "P2", "luas_rencana_ha": ""}, OPERATOR),
        ("luas petak salah", "POST", "/api/master/luas-petak", {"kode_blok": blok, "petak": "P3", "luas_rencana_ha": "x"}, OPERATOR),
        ("luas petak hapus", "DELETE", "/api/master/luas-petak/{id_luas}", None, OPERATOR),

        ("tpk baru", "POST", "/api/master/tpk", {"kode_tpk": f"TPK-UJ{x}", "nama_tpk": "Uji"}, OPERATOR),
        ("tpk ganda", "POST", "/api/master/tpk", {"kode_tpk": f"TPK-UJ{x}", "nama_tpk": "Uji"}, OPERATOR),
        ("tpk ubah", "PUT", f"/api/master/tpk/TPK-UJ{x}", {"kapasitas_m3": 100, "status": "Nonaktif", "jenis_tpk": "Antara"}, OPERATOR),

        ("tpn baru", "POST", "/api/master/tpn", {"kode_tpn": f"TPN-UJ{x}", "nama_tpn": "Uji", "kapasitas_m3": ""}, OPERATOR),
        ("tpn ubah", "PUT", f"/api/master/tpn/TPN-UJ{x}", {"lokasi": "", "kapasitas_m3": "7.5"}, OPERATOR),
        ("tpn hapus", "DELETE", f"/api/master/tpn/TPN-UJ{x}", None, OPERATOR),
        ("tpn hapus lagi", "DELETE", f"/api/master/tpn/TPN-UJ{x}", None, OPERATOR),

        ("kontraktor baru", "POST", "/api/master/kontraktor", {"kode_kontraktor": f"KTR-UJ{x}", "nama_kontraktor": f"Uji Kontraktor {x}"}, OPERATOR),
        ("kontraktor ubah", "PUT", f"/api/master/kontraktor/KTR-UJ{x}", {"no_kontrak": "K1"}, OPERATOR),
        ("kontraktor ubah kosong", "PUT", f"/api/master/kontraktor/KTR-UJ{x}", {"x": 1}, OPERATOR),

        ("petugas baru", "POST", "/api/master/petugas", {"nama": f"Uji Petugas {x}", "jabatan": "J", "jenis": "ganisph", "no_reg": ""}, OPERATOR),
        ("petugas jenis salah", "POST", "/api/master/petugas", {"nama": "a", "jabatan": "J", "jenis": "bos"}, OPERATOR),
        ("petugas ubah", "PUT", "/api/master/petugas/{id_petugas}", {"no_reg": "R1", "jabatan": "J2"}, VIEWER),
        ("petugas hapus", "DELETE", "/api/master/petugas/{id_petugas}", None, OPERATOR),

        ("renop baru", "POST", "/api/master/rencana-operasional",
         {"tahun": "2026", "kode_blok": blok, "petak": " P1 ", "bulan_penebangan": "13", "bulan_lhp": 2.9,
          "luas_ha": "2.5", "pohon": "10.7", "kode_kontraktor": f"uji kontraktor {x}", "keterangan": " k "}, OPERATOR),
        ("renop ganda", "POST", "/api/master/rencana-operasional", {"tahun": 2026, "kode_blok": blok, "petak": " P1 "}, OPERATOR),
        ("renop ubah", "PUT", "/api/master/rencana-operasional/{id_renop}",
         {"bulan_lhp": 3, "kode_kontraktor": "", "keterangan": "  ", "volume_m3": "x", "petak": "P9"}, OPERATOR),
        ("renop hapus", "DELETE", "/api/master/rencana-operasional/{id_renop}", None, OPERATOR),
    ]


def skenario_customer(x):
    """Customer + PO + rincian blok + perpanjangan + lokasi, lalu dihapus lagi."""
    a, b, c = BLOK_UJI
    cust = "/api/customer/{id_cust}"
    return [
        ("customer baru", "POST", "/api/customer",
         {"kode_customer": f"PB-UJ{x}", "nama_customer": f"Uji Pembeli {x}", "tgl_kontrak": "2026-01-01",
          "nilai_kontrak": "", "kota": None}, OPERATOR),
        ("customer ganda", "POST", "/api/customer", {"kode_customer": f"PB-UJ{x}", "nama_customer": "a"}, OPERATOR),
        ("customer tanpa nama", "POST", "/api/customer", {"kode_customer": f"PB-UK{x}"}, OPERATOR),
        ("customer ubah bukan superadmin", "PUT", cust, {"kota": "x"}, OPERATOR),
        ("customer ubah", "PUT", cust, {"kota": "Samarinda", "tgl_po": "", "nilai_kontrak": 1500000}, SUPER),
        ("customer ubah kosong", "PUT", cust, {"x": 1}, SUPER),
        ("customer detail", "GET", cust, None, OPERATOR),
        ("po baru", "POST", cust + "/po",
         {"no_po_kontrak": f"PO-UJ{x}", "volume_meranti_m3": "100", "volume_rc_m3": 50, "harga_meranti_rp": 1000,
          "tgl_mulai": "2026-01-01", "tgl_berakhir": "2026-11-05", "harga_rc_rp": "",
          "blok": [{"kode_blok": a.lower(), "volume_meranti_m3": "60,5", "harga_meranti_rp": 1200, "keterangan": " k "},
                   {"kode_blok": b, "volume_rc_m3": 20}]}, OPERATOR),
        ("po blok melebihi", "POST", cust + "/po",
         {"no_po_kontrak": "PO-LEBIH", "volume_meranti_m3": 10, "blok": [{"kode_blok": a, "volume_meranti_m3": 11}]}, OPERATOR),
        ("po blok tak dikenal", "POST", cust + "/po", {"no_po_kontrak": "PO-X", "blok": [{"kode_blok": "TIDAK ADA"}]}, OPERATOR),
        ("po tanpa nomor", "POST", cust + "/po", {"volume_meranti_m3": 1}, OPERATOR),
        ("po customer tak ada", "POST", "/api/customer/999999/po", {"no_po_kontrak": "x"}, OPERATOR),
        ("po daftar", "GET", cust + "/po", None, OPERATOR),
        ("po blok simpan", "PUT", cust + "/po/{id_po}/blok",
         {"blok": [{"kode_blok": a, "volume_meranti_m3": 70, "harga_meranti_rp": 1300}, {"kode_blok": c, "volume_rc_m3": "5"}]}, OPERATOR),
        ("po blok simpan ganda", "PUT", cust + "/po/{id_po}/blok", {"blok": [{"kode_blok": a}, {"kode_blok": a}]}, OPERATOR),
        ("po blok daftar", "GET", cust + "/po/{id_po}/blok", None, OPERATOR),
        ("perpanjangan baru", "POST", cust + "/po/{id_po}/perpanjangan",
         {"judul": " Tambah 1 ", "tgl_berakhir": "2026-12-31", "volume_meranti_m3": 30,
          "blok": [{"kode_blok": a, "volume_meranti_m3": 20, "harga_meranti_rp": 1500}, {"kode_blok": b, "volume_meranti_m3": 10}]}, OPERATOR),
        ("perpanjangan tanpa judul", "POST", cust + "/po/{id_po}/perpanjangan", {"judul": "  "}, OPERATOR),
        ("perpanjangan blok melebihi", "POST", cust + "/po/{id_po}/perpanjangan",
         {"judul": "T2", "volume_meranti_m3": 1, "blok": [{"kode_blok": a, "volume_meranti_m3": 2}]}, OPERATOR),
        ("perpanjangan volume < blok", "PUT", cust + "/perpanjangan/{id_pp}", {"volume_meranti_m3": 5}, OPERATOR),
        ("perpanjangan ubah", "PUT", cust + "/perpanjangan/{id_pp}", {"keterangan": "k", "tgl_mulai": ""}, OPERATOR),
        ("perpanjangan daftar", "GET", cust + "/po/{id_po}/perpanjangan", None, OPERATOR),
        ("po blok batas setelah perpanjangan", "PUT", cust + "/po/{id_po}/blok",
         {"blok": [{"kode_blok": a, "volume_meranti_m3": 121}]}, OPERATOR),
        ("rekap po", "GET", cust + "/rekap_po", None, OPERATOR),
        ("po ubah", "PUT", cust + "/po/{id_po}", {"status": "Selesai", "harga_rc_rp": "", "volume_rc_m3": "75.5"}, SUPER),
        ("po ubah bukan superadmin", "PUT", cust + "/po/{id_po}", {"status": "Aktif"}, OPERATOR),
        ("lokasi baru", "POST", cust + "/lokasi", {"jenis": "tujuan", "label": "Gudang", "nilai": "Jl X", "urutan": "2"}, OPERATOR),
        ("lokasi jenis salah", "POST", cust + "/lokasi", {"jenis": "rumah", "label": "a", "nilai": "b"}, OPERATOR),
        ("lokasi ubah", "PUT", cust + "/lokasi/{id_lok}", {"aktif": False, "urutan": 5, "label": "Gudang 2"}, SUPER),
        ("lokasi daftar", "GET", cust + "/lokasi", None, OPERATOR),
        ("lokasi hapus", "DELETE", cust + "/lokasi/{id_lok}", None, SUPER),
        ("perpanjangan blok kosongkan", "PUT", cust + "/perpanjangan/{id_pp}", {"blok": []}, OPERATOR),
        ("perpanjangan hapus", "DELETE", cust + "/perpanjangan/{id_pp}", None, OPERATOR),
        ("po hapus", "DELETE", cust + "/po/{id_po}", None, SUPER),
        ("customer hapus", "DELETE", cust, None, SUPER),
        ("customer hapus lagi", "DELETE", cust, None, SUPER),
    ]


def skenario_user(x):
    """Manajemen user (auth.py) + matriks izin & konfigurasi (admin.py).

    Akun `BARU` = user yang dibuat skenario ini (id diisi dari jawaban `user baru`)."""
    nama = f"uji_user_{x.lower()}"
    user = "/api/auth/user/{id_user}"
    BARU = ("{id_user}", "viewer")
    return [
        ("user baru", "POST", "/api/auth/user",
         {"username": nama.upper(), "nama": f"Uji User {x}", "password": "rahasia123", "role": "operator",
          "jabatan": "Uji", "no_hp": None}, SUPER),
        ("user ganda", "POST", "/api/auth/user", {"username": nama, "nama": "a", "password": "b", "role": "viewer"}, SUPER),
        ("user tanpa field", "POST", "/api/auth/user", {"username": nama, "password": ""}, SUPER),
        ("user role salah", "POST", "/api/auth/user", {"username": "zz", "nama": "a", "password": "b", "role": "root"}, SUPER),
        ("user baru bukan superadmin", "POST", "/api/auth/user", {"username": "zz"}, OPERATOR),
        ("user ubah", "PUT", user, {"nama": "Uji User Ubah", "no_hp": "0812", "role": "viewer", "x": 1}, SUPER),
        ("user ubah role salah", "PUT", user, {"role": "root"}, SUPER),
        ("user ubah kosong", "PUT", user, {"x": 1}, SUPER),
        ("user ubah tak ada", "PUT", "/api/auth/user/999999", {"nama": "x"}, SUPER),
        ("user ubah oleh operator", "PUT", user, {"nama": "x"}, OPERATOR),
        ("password orang lain oleh operator", "PUT", user + "/password", {"password_baru": "abcdefgh"}, OPERATOR),
        ("password terlalu pendek", "PUT", user + "/password", {"password_baru": "abc"}, SUPER),
        ("password oleh superadmin", "PUT", user + "/password", {"password_baru": "rahasia456"}, SUPER),
        ("password sendiri tanpa lama", "PUT", user + "/password", {"password_baru": "rahasia789"}, BARU),
        ("password sendiri lama salah", "PUT", user + "/password",
         {"password_lama": "salah", "password_baru": "rahasia789"}, BARU),
        ("password sendiri", "PUT", user + "/password", {"password_lama": "rahasia456", "password_baru": "rahasia789"}, BARU),
        ("ping", "POST", "/api/auth/ping", {"halaman": "/uji/" + "x" * 200}, BARU),
        ("online bukan superadmin", "GET", "/api/auth/online", None, BARU),
        ("setup sudah ada user", "POST", "/api/auth/setup", {"username": "a", "nama": "b", "password": "12345678"}, None),
        ("hapus diri sendiri", "DELETE", "/api/auth/user/1", None, SUPER),
        ("user hapus", "DELETE", user, None, SUPER),

        ("izin ubah", "PUT", "/api/admin/permissions/lihat_users", {"viewer": 0, "operator": "ya", "lain": 1}, SUPER),
        ("izin ubah kosong", "PUT", "/api/admin/permissions/lihat_users", {}, SUPER),
        ("izin ubah tak ada", "PUT", "/api/admin/permissions/tak_ada", {"viewer": True}, SUPER),
        ("izin ubah oleh admin", "PUT", "/api/admin/permissions/lihat_users", {"viewer": True}, ADMIN),
        ("izin daftar oleh viewer", "GET", "/api/admin/permissions", None, VIEWER),
        ("github simpan", "POST", "/api/admin/config/github", {"github_repo": "  uji/repo  ", "github_token": None}, SUPER),
        ("github baca", "GET", "/api/admin/config/github", None, SUPER),
        ("github simpan bukan teks", "POST", "/api/admin/config/github", {"github_repo": 5}, SUPER),
        ("github oleh operator", "POST", "/api/admin/config/github", {"github_repo": "x"}, OPERATOR),
        ("audio mati", "POST", "/api/admin/landing-audio-toggle", {"enabled": 0}, SUPER),
        ("audio teks", "POST", "/api/admin/landing-audio-toggle", {"enabled": "ya"}, SUPER),
        ("audio bawaan", "POST", "/api/admin/landing-audio-toggle", {}, SUPER),
        ("landing config", "GET", "/api/admin/landing-config", None, None),
    ]


def skenario_lhc(x):
    """Hapus LHC per id & per blok. Baris uji disisipkan langsung ke t_lhc (impor tetap Flask)."""
    blok = f"UJI-LHC-{x}"
    cur = db().cursor()
    ids = []
    for i, (diam, tgl) in enumerate([(35.5, "2026-01-02"), (18, None), (62.25, "2026-02-03")]):
        cur.execute("""INSERT INTO t_lhc(no_dokumen, tanggal_lhc, tahun_rkt, kode_blok, id_petak, id_barcode, no_pohon,
                                         jenis, kelompok_jenis, diameter_cm, tinggi_m, volume_m3, faktor_eksploitasi,
                                         koordinat_x, koordinat_y, keterangan, created_by)
                       VALUES ('LHC-UJI', %s, '2026', %s, 'P1', %s, %s, 'Meranti Merah', 'Meranti', %s, 15.2, 1.2345,
                               0.7, 116.123456, -0.5, 'uji', 1) RETURNING id""",
                    (tgl, blok, f"BC-UJI-{x}-{i}", str(i + 1), diam))
        ids.append(cur.fetchone()[0])
    return [
        ("lhc daftar blok uji", "GET", f"/api/lhc?blok={blok}", None, VIEWER),
        ("lhc rekap blok uji", "GET", f"/api/lhc/rekap?blok={blok}", None, VIEWER),
        ("lhc hapus oleh admin", "DELETE", f"/api/lhc/{ids[0]}", None, ADMIN),
        ("lhc hapus oleh viewer", "DELETE", f"/api/lhc/{ids[0]}", None, VIEWER),
        ("lhc hapus", "DELETE", f"/api/lhc/{ids[0]}", None, OPERATOR),
        ("lhc hapus lagi", "DELETE", f"/api/lhc/{ids[0]}", None, OPERATOR),
        ("lhc hapus tak ada", "DELETE", "/api/lhc/999999999", None, SUPER),
        ("lhc hapus blok tanpa kode", "DELETE", "/api/lhc/hapus-blok", {"kode_blok": ""}, OPERATOR),
        ("lhc hapus blok oleh admin", "DELETE", "/api/lhc/hapus-blok", {"kode_blok": blok}, ADMIN),
        ("lhc hapus blok", "DELETE", "/api/lhc/hapus-blok", {"kode_blok": blok}, OPERATOR),
        ("lhc hapus blok kosong", "DELETE", "/api/lhc/hapus-blok", {"kode_blok": blok}, SUPER),
    ]


def skenario_stapel(x):
    """Pengukuran / LHP / penjualan stapel: validasi, hitung volume (round 2 desimal), 404, hak akses."""
    jn, lhp, sk = f"UJI-STP-{x}", f"UJI-LHP-{x}", f"UJI-SK-{x}"
    sm, lh, pj = "/api/stapel-meter/{id_sm}", "/api/stapel-meter/lhp/{id_lhps}", "/api/stapel-meter/penjualan/{id_jual}"
    return [
        ("stapel baru", "POST", "/api/stapel-meter",
         {"jenis": f"  {jn} ", "kelompok_jenis": "RC", "tanggal": "2026-03-04", "panjang": "2,5".replace(",", "."),
          "lebar": 1.333, "tinggi": "1.17", "konversi": 0.63, "keterangan": "uji"}, OPERATOR),
        ("stapel baru bawaan konversi", "POST", "/api/stapel-meter",
         {"jenis": jn, "tanggal": "2026-03-05", "panjang": 3, "lebar": 2.675, "tinggi": 1}, OPERATOR),
        ("stapel baru kosong", "POST", "/api/stapel-meter", {}, OPERATOR),
        ("stapel kelompok salah", "POST", "/api/stapel-meter",
         {"jenis": jn, "kelompok_jenis": "KI", "tanggal": "2026-03-04", "panjang": 1, "lebar": 1, "tinggi": 1}, OPERATOR),
        ("stapel ukuran salah", "POST", "/api/stapel-meter",
         {"jenis": jn, "tanggal": "2026-03-04", "panjang": "abc", "lebar": -1, "tinggi": 0}, OPERATOR),
        ("stapel konversi bukan angka", "POST", "/api/stapel-meter",
         {"jenis": jn, "tanggal": "2026-03-04", "panjang": 1, "lebar": 1, "tinggi": 1, "konversi": "x"}, OPERATOR),
        ("stapel oleh viewer", "POST", "/api/stapel-meter", {"jenis": jn}, VIEWER),
        ("stapel oleh admin", "POST", "/api/stapel-meter",
         {"jenis": jn, "tanggal": "2026-03-06", "panjang": 1, "lebar": 1, "tinggi": 1}, ADMIN),
        ("stapel daftar uji", "GET", f"/api/stapel-meter?q={jn}", None, VIEWER),
        ("stapel ubah", "PUT", sm, {"panjang": 4, "tinggi": "0.5", "konversi": 0.7, "kelompok_jenis": "Meranti",
                                    "keterangan": "ubah"}, OPERATOR),
        ("stapel ubah kosongkan kelompok", "PUT", sm, {"kelompok_jenis": ""}, OPERATOR),
        ("stapel ubah kelompok salah", "PUT", sm, {"kelompok_jenis": "KI"}, OPERATOR),
        ("stapel ubah ukuran salah", "PUT", sm, {"lebar": "x"}, OPERATOR),
        ("stapel ubah konversi salah", "PUT", sm, {"konversi": "x"}, OPERATOR),
        ("stapel ubah tak ada", "PUT", "/api/stapel-meter/999999999", {"panjang": 1}, OPERATOR),
        ("stapel ubah oleh viewer", "PUT", sm, {"panjang": 1}, VIEWER),
        ("stapel hapus", "DELETE", sm, None, OPERATOR),
        ("stapel hapus lagi", "DELETE", sm, None, OPERATOR),

        ("lhp stapel baru", "POST", "/api/stapel-meter/lhp",
         {"no_lhp": f" {lhp} ", "tanggal": "2026-03-04", "tumpukkan": "T1", "lokasi_petak": "P1", "total_volume": "12.345"}, OPERATOR),
        ("lhp stapel tanpa nomor", "POST", "/api/stapel-meter/lhp", {"tanggal": "2026-03-04", "total_volume": 0}, OPERATOR),
        ("lhp stapel volume salah", "POST", "/api/stapel-meter/lhp", {"no_lhp": lhp, "tanggal": "2026-03-04", "total_volume": "x"}, OPERATOR),
        ("lhp stapel ubah", "PUT", lh, {"total_volume": 20, "lokasi_petak": "P2", "keterangan": ""}, OPERATOR),
        ("lhp stapel ubah volume salah", "PUT", lh, {"total_volume": "x"}, OPERATOR),
        ("lhp stapel ubah tak ada", "PUT", "/api/stapel-meter/lhp/999999999", {"total_volume": 1}, OPERATOR),
        ("lhp stapel hapus", "DELETE", lh, None, OPERATOR),
        ("lhp stapel hapus lagi", "DELETE", lh, None, OPERATOR),

        ("jual stapel baru", "POST", "/api/stapel-meter/penjualan",
         {"no_skshhk": sk, "no_dkb": "D1", "no_po": "PO1", "tanggal": "2026-03-07", "tujuan": "Uji", "alamat": "A",
          "lokasi_bongkar": "L", "jenis": jn, "volume": "7.5", "id_customer": "1", "id_stapel_meter": "abc"}, OPERATOR),
        ("jual stapel tanpa field", "POST", "/api/stapel-meter/penjualan", {}, OPERATOR),
        ("jual stapel volume salah", "POST", "/api/stapel-meter/penjualan",
         {"no_skshhk": sk, "tanggal": "2026-03-07", "jenis": jn, "volume": "x"}, OPERATOR),
        ("jual stapel ubah", "PUT", pj, {"volume": 9, "tujuan": "Uji 2", "id_customer": 0, "keterangan": "k"}, OPERATOR),
        ("jual stapel ubah volume salah", "PUT", pj, {"volume": "x"}, OPERATOR),
        ("jual stapel ubah tak ada", "PUT", "/api/stapel-meter/penjualan/999999999", {"volume": 1}, OPERATOR),
        ("jual stapel daftar uji", "GET", f"/api/stapel-meter/penjualan?q={sk}", None, VIEWER),
        ("jual stapel hapus", "DELETE", pj, None, OPERATOR),
        ("jual stapel hapus lagi", "DELETE", pj, None, OPERATOR),
    ]


def skenario_bucking(x):
    """Bucking: simpan per potongan (galat dilaporkan per potongan, tanpa transaksi), batas volume,
    bypass superadmin, hapus potongan (status induk kembali AKTIF bila potongan habis)."""
    induk, terjual = f"UJBK{x}1", f"UJBK{x}2"
    cur = db().cursor()
    for kode, vol, st in ((induk, 3.0, "AKTIF"), (terjual, 1.0, "DIBUCKING")):
        cur.execute("""INSERT INTO t_lhp_batang(id_kayu, id_barcode, jenis, kelompok_jenis, panjang_m, diameter_rata_cm, volume_m3, status_baris)
                       VALUES (%s, %s, 'Meranti Merah', 'Meranti', 5, 30, %s, %s::status_batang)""",
                    (kode, "BC" + kode, vol, st))
    cur.execute("""INSERT INTO t_bucking(id_batang_induk, id_potongan, id_barcode_potongan, no_urut_potongan, tanggal_bucking,
                                         panjang_m, diameter_rata_cm, volume_m3, status, created_by)
                   VALUES (%s, %s, %s, 1, '2026-03-01', 2, 30, 0.14, 'TERJUAL', 1) RETURNING id""",
                (terjual, terjual + ".01", "BC" + terjual + ".01"))
    id_terjual = cur.fetchone()[0]
    p = lambda **k: k
    return [
        ("bucking tanpa induk", "POST", "/api/bucking", {}, OPERATOR),
        ("bucking tanpa potongan", "POST", "/api/bucking", {"id_batang_induk": induk}, OPERATOR),
        ("bucking potongan kosong", "POST", "/api/bucking", {"id_batang_induk": induk, "potongan": []}, OPERATOR),
        ("bucking batang tak ada", "POST", "/api/bucking", {"id_batang_induk": "tidak-ada", "potongan": [{"panjang_m": 1}]}, OPERATOR),
        ("bucking batang terjual", "POST", "/api/bucking", {"id_batang_induk": "a847", "potongan": [{"panjang_m": 1}]}, OPERATOR),
        ("bucking induk bukan teks", "POST", "/api/bucking", {"id_batang_induk": 5, "potongan": [1]}, OPERATOR),
        ("bucking oleh viewer", "POST", "/api/bucking", {"id_batang_induk": induk, "potongan": [{"panjang_m": 1}]}, VIEWER),
        ("bucking oleh admin", "POST", "/api/bucking", {"id_batang_induk": "tidak-ada", "potongan": [{"panjang_m": 1}]}, ADMIN),
        ("bucking detail sebelum", "GET", f"/api/bucking/batang/{induk}", None, VIEWER),
        ("bucking baru", "POST", "/api/bucking",
         {"id_batang_induk": f"  {induk.lower()} ", "potongan": [
             {"diameter_rata_cm": 30, "panjang_m": 2, "tanggal_bucking": "2026-03-01", "keterangan": "a"},
             {"diameter_pangkal_cm": 31, "diameter_ujung_cm": 30, "panjang_m": 1.5, "volume_m3": 0.2},
             {"diameter_rata_cm": "abc", "panjang_m": 1},
             {"panjang_m": 1},
             "bukan-dict",
             {"diameter_rata_cm": 100, "panjang_m": 20},
             {"diameter_rata_cm": 10, "panjang_m": 1, "tanggal_bucking": "bukan-tanggal"},
             {"diameter_rata_cm": [1], "panjang_m": 1},
         ]}, OPERATOR),
        ("bucking tambah", "POST", "/api/bucking", {"id_batang_induk": induk, "potongan": [{"diameter_rata_cm": 20, "panjang_m": 3}]}, OPERATOR),
        ("bucking superadmin lampaui induk", "POST", "/api/bucking",
         {"id_batang_induk": induk, "potongan": [{"diameter_rata_cm": 100, "panjang_m": 20, "keterangan": 5}]}, SUPER),
        ("bucking potongan objek", "POST", "/api/bucking", {"id_batang_induk": induk, "potongan": {"a": 1}}, OPERATOR),
        ("bucking detail sesudah", "GET", f"/api/bucking/batang/{induk}", None, VIEWER),
        ("bucking daftar induk", "GET", f"/api/bucking?induk={induk}", None, VIEWER),
        ("bucking cari", "GET", f"/api/bucking?q={induk.lower()}&status=AKTIF", None, VIEWER),
        ("bucking hapus oleh admin", "DELETE", "/api/bucking/{id_p0}", None, ADMIN),
        ("bucking hapus oleh viewer", "DELETE", "/api/bucking/{id_p0}", None, VIEWER),
        ("bucking hapus tak ada", "DELETE", "/api/bucking/999999999", None, OPERATOR),
        ("bucking hapus terjual", "DELETE", f"/api/bucking/{id_terjual}", None, OPERATOR),
        ("bucking hapus 1", "DELETE", "/api/bucking/{id_p0}", None, OPERATOR),
        ("bucking hapus 1 lagi", "DELETE", "/api/bucking/{id_p0}", None, OPERATOR),
        ("bucking hapus 2", "DELETE", "/api/bucking/{id_p1}", None, OPERATOR),
        ("bucking hapus 3", "DELETE", "/api/bucking/{id_p2}", None, OPERATOR),
        ("bucking detail akhir", "GET", f"/api/bucking/batang/{induk}", None, VIEWER),
        ("bucking hapus 4 (terakhir)", "DELETE", "/api/bucking/{id_p3}", None, SUPER),
        ("bucking detail induk kembali aktif", "GET", f"/api/bucking/batang/{induk}", None, VIEWER),
    ]


def skenario_lhp(x):
    """LHP: tambah (validasi, volume otomatis), ubah (hitung ulang volume/vol_gr, TERJUAL), void
    (mengembalikan status pengukuran LHC), batch campuran. Tanpa memicu galat DB di batch
    (Flask memuat potongan SQL dalam str(e), tidak bisa disamakan)."""
    a, b, t, v = f"UJLH{x}1", f"UJLH{x}2", f"UJLH{x}3", f"UJLH{x}4"
    cur = db().cursor()
    pid = KEADAAN_ASLI["pengukuran"][0]
    # batang uji siap pakai: TERJUAL (b) dan satu dari pengukuran LHC (v)
    cur.execute("""INSERT INTO t_lhp_batang(id_kayu, id_barcode, jenis, kelompok_jenis, panjang_m, diameter_rata_cm, volume_m3, status_baris)
                   VALUES (%s, %s, 'Meranti Merah', 'Meranti', 5, 30, 2.5, 'TERJUAL'::status_batang)""", (b, "BC" + b))
    cur.execute("""INSERT INTO t_lhp_batang(id_kayu, id_barcode, jenis, kelompok_jenis, panjang_m, diameter_rata_cm, volume_m3, sumber_pengukuran_id)
                   VALUES (%s, %s, 'Meranti Merah', 'Meranti', 5, 30, 2.5, %s)""", (v, "BC" + v, pid))
    item = lambda i, **k: {"id_kayu": i, "jenis": "Medang", "kelompok_jenis": "RC", "panjang_m": 4, "diameter_rata_cm": 25, **k}
    return [
        ("lhp tanpa field", "POST", "/api/lhp", {}, OPERATOR),
        ("lhp kelompok salah", "POST", "/api/lhp", item(a, kelompok_jenis="KI"), OPERATOR),
        ("lhp kelompok daftar", "POST", "/api/lhp", item(a, kelompok_jenis=["x"]), OPERATOR),
        ("lhp angka salah", "POST", "/api/lhp", item(a, panjang_m=-1, volume_m3="abc", diameter_ujung_cm=[1]), OPERATOR),
        ("lhp id bukan teks", "POST", "/api/lhp", item(5), OPERATOR),
        ("lhp oleh viewer", "POST", "/api/lhp", item(a), VIEWER),
        ("lhp oleh admin", "POST", "/api/lhp", item(a), ADMIN),
        ("lhp baru", "POST", "/api/lhp",
         {"id_kayu": f"  {a.lower()} ", "id_barcode": "BC" + a, "jenis": "Meranti Merah", "kelompok_jenis": "Meranti",
          "panjang_m": 5.5, "diameter_rata_cm": 32, "diameter_pangkal_cm": 34, "pct_gr": 10, "gr": 2, "kode_blok": "UJI-BLOK",
          "petak": "P1", "no_pohon": 7, "no_urut": "3", "tahun_produksi": 2025, "keterangan": "uji"}, OPERATOR),
        ("lhp ganda", "POST", "/api/lhp", item(a.lower()), OPERATOR),
        ("lhp volume sendiri", "POST", "/api/lhp", item(t, volume_m3="1.5", sortimen=None, tahun_produksi=None, pct_gr=33.3), OPERATOR),
        ("lhp daftar uji", "GET", f"/api/lhp?q=UJLH{x}&status=semua", None, VIEWER),
        ("lhp detail", "GET", f"/api/lhp/{a.lower()}", None, VIEWER),
        ("lhp ubah ukuran", "PUT", f"/api/lhp/{a.lower()}", {"diameter_rata_cm": 40}, OPERATOR),
        ("lhp ubah petak dan gr", "PUT", f"/api/lhp/{a}", {"petak": "P9", "pct_gr": 20, "kontraktor": "K"}, OPERATOR),
        ("lhp ubah null", "PUT", f"/api/lhp/{a}", {"keterangan": None}, OPERATOR),
        ("lhp ubah kosong", "PUT", f"/api/lhp/{a}", {"x": 1}, OPERATOR),
        ("lhp ubah volume salah", "PUT", f"/api/lhp/{a}", {"volume_m3": "x"}, OPERATOR),
        ("lhp ubah jenis null", "PUT", f"/api/lhp/{a}", {"jenis": None}, OPERATOR),
        ("lhp ubah pct null", "PUT", f"/api/lhp/{a}", {"pct_gr": None}, OPERATOR),
        ("lhp ubah tak ada", "PUT", "/api/lhp/TIDAK-ADA", {"petak": "x"}, OPERATOR),
        ("lhp ubah oleh viewer", "PUT", f"/api/lhp/{a}", {"petak": "x"}, VIEWER),
        ("lhp ubah oleh admin", "PUT", f"/api/lhp/{a}", {"petak": "x"}, ADMIN),
        ("lhp ubah terjual oleh operator", "PUT", f"/api/lhp/{b}", {"petak": "T"}, OPERATOR),
        ("lhp ubah terjual oleh superadmin", "PUT", f"/api/lhp/{b}", {"petak": "T", "panjang_m": 6}, SUPER),
        ("lhp void terjual", "DELETE", f"/api/lhp/{b}", {"alasan": "x"}, OPERATOR),
        ("lhp void tak ada", "DELETE", "/api/lhp/TIDAK-ADA", None, OPERATOR),
        ("lhp void oleh viewer", "DELETE", f"/api/lhp/{a}", None, VIEWER),
        ("lhp void alasan null", "DELETE", f"/api/lhp/{t}", {"alasan": None}, OPERATOR),
        ("lhp void dari pengukuran", "DELETE", f"/api/lhp/{v}", {"alasan": 5}, OPERATOR),
        ("lhp void", "DELETE", f"/api/lhp/{a}", {"alasan": "salah input"}, OPERATOR),
        ("lhp void tanpa badan", "DELETE", f"/api/lhp/{a}", None, SUPER),
        ("lhp batch kosong", "POST", "/api/lhp/batch", {}, OPERATOR),
        ("lhp batch bukan daftar", "POST", "/api/lhp/batch", {"data": "x"}, OPERATOR),
        ("lhp batch terlalu banyak", "POST", "/api/lhp/batch", {"data": [{}] * 1001}, OPERATOR),
        ("lhp batch bukan dict", "POST", "/api/lhp/batch", {"data": [5]}, OPERATOR),
        ("lhp batch oleh viewer", "POST", "/api/lhp/batch", {"data": [item(f"UJLH{x}5")]}, VIEWER),
        ("lhp batch campuran", "POST", "/api/lhp/batch",
         {"data": [item(f"UJLH{x}5"), item(f"UJLH{x}6", kelompok_jenis="KI"), item(a.lower()), item(f"ujlh{x}7", tahun_produksi="2024", no_pohon=3),
                   {"id_kayu": f"UJLH{x}8"}]}, OPERATOR),
        ("lhp batch semua gagal", "POST", "/api/lhp/batch", {"data": [item(a)]}, OPERATOR),
        ("lhp daftar akhir", "GET", f"/api/lhp?q=UJLH{x}&status=semua&sort=id_kayu&dir=desc", None, VIEWER),
    ]


def skenario_gen(x):
    """generate-dari-lhc / generate-dari-pengukuran: nomor urut, volume otomatis, galat per item
    (barcode ganda -> savepoint), status pengukuran, batas 500, dan urutan nomor lanjutan."""
    p = f"UJG{x}"
    cur = db().cursor()
    cur.execute("""INSERT INTO t_lhp_batang(id_kayu, id_barcode, jenis, kelompok_jenis, panjang_m, diameter_rata_cm, volume_m3, status_baris)
                   VALUES (%s, %s, 'Medang', 'RC', 5, 30, 2.5, 'AKTIF'::status_batang)""", (p + "DUP", "BC" + p + "DUP"))
    rows = [
        ("P1", "BC" + p + "P1", 30, 5, 0, "Meranti Merah", "Meranti", 1, "uji gen"),
        ("P2", "BC" + p + "P2", 40, 6, 1.2345, "Medang", "RC", 2, None),
        ("P3", "BC" + p + "P3", 20, 4.5, 0, "Medang", "RC", 3, None),
        ("P4", "BC" + p + "P4", 25, 3, 0, "Meranti Merah", "Meranti", 4, None),
        ("P5", "BC" + p + "DUP", 30, 5, 0, "Meranti Merah", "Meranti", 5, None),
    ]
    ids = []
    for petak, bc, diam, panjang, vol, jenis, kel, pohon, ket in rows:
        cur.execute("""INSERT INTO t_lhc_pengukuran(id_kayu, id_barcode, kode_blok, petak, jenis, kelompok_jenis, no_pohon,
                                                    panjang_m, diameter_pangkal_cm, diameter_ujung_cm, diameter_rata_cm,
                                                    volume_m3, keterangan)
                       VALUES (%s, %s, 'UJI-GEN-2026', %s, %s, %s, %s, %s, %s, %s, %s, %s, %s) RETURNING id""",
                    (p + petak, bc, petak, jenis, kel, pohon, panjang, diam - 1, diam + 1, diam, vol, ket))
        ids.append(cur.fetchone()[0])
    a1, a2, a3, a4, a5 = ids
    LHC, PENG = "/api/lhp/generate-dari-lhc", "/api/lhp/generate-dari-pengukuran"
    return [
        ("gen lhc tanpa ids", "POST", LHC, {"prefix_id": p}, OPERATOR),
        ("gen lhc id tak ada", "POST", LHC, {"lhc_ids": [99999999], "prefix_id": p}, OPERATOR),
        ("gen lhc oleh viewer", "POST", LHC, {"lhc_ids": [a1], "prefix_id": p}, VIEWER),
        ("gen lhc id bool", "POST", LHC, {"lhc_ids": [True], "prefix_id": p}, OPERATOR),
        ("gen lhc tahun salah", "POST", LHC, {"lhc_ids": [a1], "tahun_produksi": "x", "prefix_id": p}, OPERATOR),
        ("gen lhc ok", "POST", LHC, {"lhc_ids": [a1, a2, a3, 99999999], "prefix_id": p, "tahun_produksi": 2025,
                                     "kontraktor": "K-UJI", "tpk_hutan": "TPK-UJI"}, OPERATOR),
        ("gen lhc ulang", "POST", LHC, {"lhc_ids": [a1, a2], "prefix_id": p}, OPERATOR),
        ("gen lhc item galat", "POST", LHC, {"lhc_ids": [a5], "prefix_id": p, "tahun_produksi": 2025}, OPERATOR),
        ("gen pengukuran tanpa ids", "POST", PENG, {"prefix_id": p}, OPERATOR),
        ("gen pengukuran > 500", "POST", PENG, {"pengukuran_ids": list(range(1, 502)), "prefix_id": p}, OPERATOR),
        ("gen pengukuran ok", "POST", PENG, {"pengukuran_ids": [a4], "prefix_id": p, "tahun_produksi": 2025,
                                             "no_lhp": p + "/LHP", "tanggal_lhp": "2026-02-02", "kontraktor": ""}, OPERATOR),
        ("gen pengukuran campuran", "POST", PENG, {"pengukuran_ids": [a5, a4, 99999], "prefix_id": p,
                                                   "tahun_produksi": 2025}, OPERATOR),
        ("gen daftar", "GET", f"/api/lhp?q={p}&status=semua&sort=id_kayu&dir=asc", None, VIEWER),
        ("gen detail", "GET", f"/api/lhp/{p}0001", None, VIEWER),
        ("gen detail pengukuran", "GET", f"/api/lhp/{p}0005", None, VIEWER),
    ]


def skenario_penarikan(x):
    """Penarikan kayu: tulis t_penarikan_kayu (rencana petak, kontraktor, ubah, hapus) + audit manual."""
    p, blok = f"UJPN{x}", "THPB-KUKAR-RKT 2026"
    return [
        ("penarikan tanpa petak", "POST", "/api/penarikan", {"tanggal": "2026-03-05", "kode_blok": blok}, OPERATOR),
        ("penarikan tanpa tanggal", "POST", "/api/penarikan", {"id_petak": p, "kode_blok": blok}, OPERATOR),
        ("penarikan tanpa blok", "POST", "/api/penarikan", {"id_petak": p + "Z", "tanggal": "2026-03-05"}, OPERATOR),
        ("penarikan oleh viewer", "POST", "/api/penarikan", {"id_petak": p, "kode_blok": blok, "tanggal": "2026-03-05"}, VIEWER),
        ("penarikan tahun salah", "POST", "/api/penarikan",
         {"id_petak": p, "kode_blok": blok, "tanggal": "2026-03-05", "tahun": "x"}, OPERATOR),
        ("penarikan baru", "POST", "/api/penarikan",
         {"id_petak": f" {p.lower()} ", "kode_blok": blok, "tanggal": "2026-03-05", "tanggal_tebang": "2026-02-01",
          "jumlah_tebangan": "190", "jumlah_pohon": 175.9, "luas_ha": "1,5", "volume_m3": "2.25", "keterangan": "uji",
          "no_bap": "", "kode_kontraktor": f"uji kontraktor {x}"}, OPERATOR),
        ("penarikan ubah", "PUT", "/api/penarikan/{id_pn}", {"jumlah_pohon": 4, "luas_ha": "2", "keterangan": " "}, OPERATOR),
        ("penarikan ubah kosong", "PUT", "/api/penarikan/{id_pn}", {"x": 1}, OPERATOR),
        ("penarikan ubah tanggal null", "PUT", "/api/penarikan/{id_pn}", {"keterangan": None, "no_bap": "  "}, OPERATOR),
        ("penarikan ubah tak ada", "PUT", "/api/penarikan/999999999", {"jumlah_pohon": 1}, OPERATOR),
        ("penarikan ubah oleh viewer", "PUT", "/api/penarikan/{id_pn}", {"jumlah_pohon": 1}, VIEWER),
        ("penarikan riwayat", "GET", "/api/penarikan/{id_pn}/history", None, VIEWER),
        ("penarikan daftar petak", "GET", f"/api/penarikan?id_petak={p.upper()}&per_page=20", None, VIEWER),
        ("penarikan daftar multi", "GET", f"/api/penarikan?id_petak={p.upper()},{p.upper()}X&bulan=3&tahun=2026", None, VIEWER),
        ("penarikan daftar tanggal", "GET", f"/api/penarikan?tgl_dari=2026-01-01&tgl_ke=2026-12-31&kode_blok={blok.replace(' ', '%20')}&id_petak={p.upper()}", None, VIEWER),
        ("penarikan daftar page salah", "GET", "/api/penarikan?page=x", None, VIEWER),
        ("penarikan petak list blok", "GET", f"/api/penarikan/petak-list?kode_blok={blok.replace(' ', '%20')}", None, VIEWER),
        ("penarikan lhc summary", "GET", f"/api/penarikan/lhc-summary?kode_blok={blok.replace(' ', '%20')}", None, VIEWER),
        ("penarikan kelas", "GET", "/api/penarikan/kelas-diameter", None, VIEWER),
        ("penarikan hapus", "DELETE", "/api/penarikan/{id_pn}", None, OPERATOR),
        ("penarikan hapus lagi", "DELETE", "/api/penarikan/{id_pn}", None, OPERATOR),
    ]


def skenario_klaim(x):
    """Klaim penarikan per batang: resolve (id & barcode, duplikat), buat (dilewati, default
    tanggal/periode), daftar dengan filter, hapus."""
    k, bc = f"UJKL{x}1", f"BCUJKL{x}1"
    cur = db().cursor()
    cur.execute("""INSERT INTO t_lhp_batang(id_kayu, id_barcode, jenis, kelompok_jenis, kode_blok, petak, panjang_m,
                                            diameter_rata_cm, volume_m3, status_baris, kontraktor)
                   VALUES (%s, %s, 'Meranti Merah', 'Meranti', 'THPB-KUKAR-RKT 2026', 'P9', 5, 30, 2.5, 'AKTIF'::status_batang, 'KTR-UJI')""",
                (k, bc))
    return [
        ("klaim resolve", "POST", "/api/penarikan/klaim/resolve", {"ids": [k, bc, "TIDAK-ADA-KL", "  ", k]}, VIEWER),
        ("klaim resolve kosong", "POST", "/api/penarikan/klaim/resolve", {}, VIEWER),
        ("klaim resolve teks", "POST", "/api/penarikan/klaim/resolve", {"ids": f" {k.lower()} "}, VIEWER),
        ("klaim resolve angka", "POST", "/api/penarikan/klaim/resolve", {"ids": [5, None, True]}, VIEWER),
        ("klaim buat oleh viewer", "POST", "/api/penarikan/klaim", {"ids": [k]}, VIEWER),
        ("klaim buat tanpa ids", "POST", "/api/penarikan/klaim", {"tanggal_klaim": "2026-03-10"}, OPERATOR),
        ("klaim buat tanggal salah", "POST", "/api/penarikan/klaim", {"ids": [k], "tanggal_klaim": 5}, OPERATOR),
        ("klaim buat", "POST", "/api/penarikan/klaim",
         {"ids": [k, bc, "TIDAK-ADA-KL"], "tanggal_klaim": "2026-03-10", "keterangan": " uji ", "no_tagihan": "TG/UJ/1",
          "periode_klaim": ""}, OPERATOR),
        ("klaim buat default", "POST", "/api/penarikan/klaim", {"ids": [f"{k}x"], "periode_klaim": " Q1 "}, OPERATOR),
        ("klaim daftar", "GET", f"/api/penarikan/klaim?q=UJKL{x}", None, VIEWER),
        ("klaim daftar petak", "GET", f"/api/penarikan/klaim?petak=P9&q=UJKL{x}&tgl_dari=2026-01-01&tgl_ke=2026-12-31", None, VIEWER),
        ("klaim daftar diameter", "GET", f"/api/penarikan/klaim?diameter=30-39%20cm,20-29%20cm&q=UJKL{x}", None, VIEWER),
        ("klaim daftar blok", "GET", f"/api/penarikan/klaim?kode_blok=THPB-KUKAR-RKT%202026&q=UJKL{x}", None, VIEWER),
        ("klaim daftar diameter salah", "GET", f"/api/penarikan/klaim?diameter=ngawur&q=UJKL{x}", None, VIEWER),
        ("klaim hapus oleh viewer", "DELETE", f"/api/penarikan/klaim/{k}", None, VIEWER),
        ("klaim hapus", "DELETE", f"/api/penarikan/klaim/{k}", None, OPERATOR),
        ("klaim hapus lagi", "DELETE", f"/api/penarikan/klaim/{k}", None, OPERATOR),
    ]


def skenario_tdk(x):
    """Kayu tidak diukur: daftar (filter), buat (blok default, validasi), ubah, hapus."""
    p = f"UJTD{x}"
    return [
        ("tdk buat tanpa petak", "POST", "/api/penarikan/tidak-diukur", {"tanggal": "2026-03-05", "jumlah": 1}, OPERATOR),
        ("tdk buat tanpa tanggal", "POST", "/api/penarikan/tidak-diukur", {"id_petak": p, "jumlah": 1}, OPERATOR),
        ("tdk buat jumlah salah", "POST", "/api/penarikan/tidak-diukur", {"id_petak": p, "tanggal": "2026-03-05", "jumlah": "abc"}, OPERATOR),
        ("tdk buat oleh viewer", "POST", "/api/penarikan/tidak-diukur", {"id_petak": p, "tanggal": "2026-03-05", "jumlah": 1}, VIEWER),
        ("tdk buat", "POST", "/api/penarikan/tidak-diukur",
         {"id_petak": f" {p.lower()} ", "tanggal": "2026-03-05", "jumlah": " 7 ", "jenis": " meranti ", "keterangan": "uji", "kode_blok": ""}, OPERATOR),
        ("tdk buat jumlah kosong", "POST", "/api/penarikan/tidak-diukur",
         {"id_petak": p, "tanggal": "2026-03-06", "kode_blok": " THPB-KUKAR-RKT 2026 ", "jenis": "", "keterangan": "  "}, OPERATOR),
        ("tdk ubah", "PUT", "/api/penarikan/tidak-diukur/{id_tdk}", {"jumlah": 9, "keterangan": " "}, OPERATOR),
        ("tdk ubah kosong", "PUT", "/api/penarikan/tidak-diukur/{id_tdk}", {"x": 1}, OPERATOR),
        ("tdk ubah jumlah salah", "PUT", "/api/penarikan/tidak-diukur/{id_tdk}", {"jumlah": "x"}, OPERATOR),
        ("tdk ubah jumlah spasi", "PUT", "/api/penarikan/tidak-diukur/{id_tdk}", {"jumlah": "   "}, OPERATOR),
        ("tdk ubah tanggal dan petak", "PUT", "/api/penarikan/tidak-diukur/{id_tdk}",
         {"id_petak": f" ujtd{x}b ", "tanggal": "2026-04-01", "kode_blok": "THPB-KUKAR-RKT 2026", "jenis": ""}, OPERATOR),
        ("tdk ubah tak ada", "PUT", "/api/penarikan/tidak-diukur/999999999", {"jumlah": 1}, OPERATOR),
        ("tdk ubah oleh viewer", "PUT", "/api/penarikan/tidak-diukur/{id_tdk}", {"jumlah": 1}, VIEWER),
        ("tdk daftar petak", "GET", f"/api/penarikan/tidak-diukur?petak={p}", None, VIEWER),
        ("tdk daftar tahun blok", "GET", f"/api/penarikan/tidak-diukur?tahun=2026&kode_blok=THPB-KUKAR-RKT%202026&petak={p}", None, VIEWER),
        ("tdk daftar tahun salah", "GET", "/api/penarikan/tidak-diukur?tahun=x", None, VIEWER),
        ("tdk daftar multi", "GET", f"/api/penarikan/tidak-diukur?petak={p},{p}X", None, VIEWER),
        ("tdk hapus oleh viewer", "DELETE", "/api/penarikan/tidak-diukur/{id_tdk}", None, VIEWER),
        ("tdk hapus", "DELETE", "/api/penarikan/tidak-diukur/{id_tdk}", None, OPERATOR),
        ("tdk hapus lagi", "DELETE", "/api/penarikan/tidak-diukur/{id_tdk}", None, OPERATOR),
    ]


def skenario_pengukuran(x):
    """Pengukuran (tahap 1): daftar & opsi, set-tpn, cari/hapus massal, hapus satu & blok."""
    blok = f"UJI-PG-{x}"
    cur = db().cursor()
    ids = []
    for i, nama in enumerate(["a", "b", "c"], 1):
        kode = f"UJPG{x}{nama}"
        cur.execute("""INSERT INTO t_lhc_pengukuran(id_kayu, id_barcode, kode_blok, petak, jenis, kelompok_jenis, no_pohon,
                                                    panjang_m, diameter_pangkal_cm, diameter_ujung_cm, diameter_rata_cm, volume_m3)
                       VALUES (%s, %s, %s, 'P9', 'Meranti Merah', 'Meranti', %s, 4, 30, 32, 31, 1.25) RETURNING id""",
                    (kode, "BC" + kode, blok, i))
        ids.append(cur.fetchone()[0])
    a, b, c = ids
    return [
        ("pengukuran daftar", "GET", f"/api/pengukuran?q=UJPG{x}", None, VIEWER),
        ("pengukuran daftar filter", "GET",
         f"/api/pengukuran?blok={blok}&belum_lhp=1&belum_buku_ukur=true&tpn=-&page=1&per_page=5&tgl_dari=2026-01-01&tgl_sampai=2026-12-31&kelompok=Meranti&kel_diam=30-39%20cm&q=UJPG{x}", None, VIEWER),
        ("pengukuran daftar tpn", "GET", f"/api/pengukuran?tpn=TIDAK-ADA&blok={blok}", None, VIEWER),
        ("pengukuran daftar page salah", "GET", "/api/pengukuran?page=x", None, VIEWER),
        ("pengukuran daftar per_page batas", "GET", f"/api/pengukuran?per_page=999&page=0&blok={blok}", None, VIEWER),
        ("pengukuran opsi", "GET", "/api/pengukuran/options", None, VIEWER),
        ("pengukuran set tpn kosong", "PUT", "/api/pengukuran/set-tpn", {"ids": [], "kode_tpn": ""}, OPERATOR),
        ("pengukuran set tpn oleh viewer", "PUT", "/api/pengukuran/set-tpn", {"ids": [a], "kode_tpn": ""}, VIEWER),
        ("pengukuran set tpn tak ada master", "PUT", "/api/pengukuran/set-tpn", {"ids": [a], "kode_tpn": "NGAWUR-UJI"}, OPERATOR),
        ("pengukuran set tpn", "PUT", "/api/pengukuran/set-tpn", {"ids": [a, "x", 12.5, " " + str(b) + " "], "kode_tpn": ""}, OPERATOR),
        ("pengukuran cari bulk", "POST", "/api/pengukuran/cari-bulk",
         {"id_list": [f"UJPG{x}a", f"ujpg{x}B ", "TIDAK-ADA-PG", None, "  "]}, VIEWER),
        ("pengukuran cari bulk kosong", "POST", "/api/pengukuran/cari-bulk", {"id_list": []}, VIEWER),
        ("pengukuran cari bulk banyak", "POST", "/api/pengukuran/cari-bulk", {"id_list": ["x"] * 501}, VIEWER),
        ("pengukuran hapus bulk oleh viewer", "DELETE", "/api/pengukuran/hapus-bulk", {"id_list": [f"UJPG{x}c"]}, VIEWER),
        ("pengukuran hapus bulk kosong", "DELETE", "/api/pengukuran/hapus-bulk", {"id_list": []}, OPERATOR),
        ("pengukuran hapus bulk", "DELETE", "/api/pengukuran/hapus-bulk", {"id_list": [f"UJPG{x}c", "TIDAK-ADA-PG"]}, OPERATOR),
        ("pengukuran hapus satu oleh viewer", "DELETE", f"/api/pengukuran/{a}", None, VIEWER),
        ("pengukuran hapus satu tak ada", "DELETE", "/api/pengukuran/999999999", None, OPERATOR),
        ("pengukuran hapus blok oleh operator", "DELETE", "/api/pengukuran/hapus-blok", {"kode_blok": blok}, OPERATOR),
        ("pengukuran hapus blok kosong", "DELETE", "/api/pengukuran/hapus-blok", {"kode_blok": ""}, ADMIN),
        ("pengukuran hapus satu", "DELETE", f"/api/pengukuran/{a}", None, OPERATOR),
        ("pengukuran hapus satu lagi", "DELETE", f"/api/pengukuran/{a}", None, OPERATOR),
        ("pengukuran hapus blok", "DELETE", "/api/pengukuran/hapus-blok", {"kode_blok": blok}, ADMIN),
    ]


def skenario_bukuukur(x):
    """Buku ukur: daftar, rekap, lookup, buat (validasi & tanggal), batch, ubah, hapus."""
    cur = db().cursor()
    for nama, status in (("a", "SUDAH_LHP"), ("b", "BELUM_LHP"), ("c", "BELUM_LHP"), ("d", "BELUM_LHP"), ("e", "BELUM_LHP")):
        kode = f"UJBU{x}{nama}"
        cur.execute("""INSERT INTO t_lhc_pengukuran(id_kayu, id_barcode, kode_blok, petak, jenis, kelompok_jenis, no_pohon,
                                                    panjang_m, diameter_pangkal_cm, diameter_ujung_cm, diameter_rata_cm, volume_m3, status_lhp)
                       VALUES (%s, %s, 'UJI-BU', 'P9', 'Meranti Merah', 'Meranti', 1, 4, 30, 32, 31, 1.25, %s)""",
                    (kode, "BC" + kode, status))
    a, b, c, d, e = [f"UJBU{x}{n}" for n in "abcde"]
    return [
        ("bu daftar", "GET", f"/api/pengukuran/buku-ukur?q=UJBU{x}", None, VIEWER),
        ("bu daftar status", "GET", f"/api/pengukuran/buku-ukur?q=UJBU{x}&status=sudah_lhp&tgl_dari=2026-01-01&tgl_sampai=2026-12-31", None, VIEWER),
        ("bu daftar belum", "GET", f"/api/pengukuran/buku-ukur?q=UJBU{x}&status=belum&per_page=2000", None, VIEWER),
        ("bu daftar page salah", "GET", "/api/pengukuran/buku-ukur?page=x", None, VIEWER),
        ("bu lookup", "POST", "/api/pengukuran/buku-ukur/lookup", {"ids": [a, f"{b}.01", "TIDAK-ADA-BU"]}, VIEWER),
        ("bu lookup kosong", "POST", "/api/pengukuran/buku-ukur/lookup", {"ids": []}, VIEWER),
        ("bu lookup angka", "POST", "/api/pengukuran/buku-ukur/lookup", {"ids": 5}, VIEWER),
        ("bu buat tanpa id", "POST", "/api/pengukuran/buku-ukur", {"no_buku_ukur": "BU/1"}, OPERATOR),
        ("bu buat oleh viewer", "POST", "/api/pengukuran/buku-ukur", {"id_batang": b, "no_buku_ukur": "BU/1"}, VIEWER),
        ("bu buat", "POST", "/api/pengukuran/buku-ukur",
         {"id_batang": f" {a} ", "no_buku_ukur": "BU/UJI/1", "tanggal": "05/03/2026", "keterangan": " "}, OPERATOR),
        ("bu buat duplikat", "POST", "/api/pengukuran/buku-ukur", {"id_batang": a.lower(), "no_buku_ukur": "X"}, OPERATOR),
        ("bu buat tanggal salah", "POST", "/api/pengukuran/buku-ukur", {"id_batang": b, "no_buku_ukur": "BU/2", "tanggal": "tanggal ngawur"}, OPERATOR),
        ("bu buat tanggal serial", "POST", "/api/pengukuran/buku-ukur", {"id_batang": c, "no_buku_ukur": "BU/3", "tanggal": 46000}, OPERATOR),
        ("bu batch kosong", "POST", "/api/pengukuran/buku-ukur/batch", {"ids": [], "no_buku_ukur": "BU/B"}, OPERATOR),
        ("bu batch tanpa no", "POST", "/api/pengukuran/buku-ukur/batch", {"ids": [d]}, OPERATOR),
        ("bu batch tanggal salah", "POST", "/api/pengukuran/buku-ukur/batch", {"ids": [d], "no_buku_ukur": "B", "tanggal": "x"}, OPERATOR),
        ("bu batch banyak", "POST", "/api/pengukuran/buku-ukur/batch", {"ids": ["x"] * 2001, "no_buku_ukur": "B"}, OPERATOR),
        ("bu batch", "POST", "/api/pengukuran/buku-ukur/batch",
         {"ids": [d, a, e, f"UJBU{x}z", "  "], "no_buku_ukur": "BATCH/UJI", "tanggal": "2026-03-10", "keterangan": "uji"}, OPERATOR),
        ("bu ubah", "PUT", "/api/pengukuran/buku-ukur/{id_bu}", {"id_batang": f"UJBU{x}z", "no_buku_ukur": "BU/UBAH", "tanggal": "tanggal ngawur"}, OPERATOR),
        ("bu ubah kosong", "PUT", "/api/pengukuran/buku-ukur/{id_bu}", {"id_batang": "", "no_buku_ukur": "x"}, OPERATOR),
        ("bu ubah tak ada", "PUT", "/api/pengukuran/buku-ukur/999999999", {"id_batang": b, "no_buku_ukur": "x"}, OPERATOR),
        ("bu ubah oleh viewer", "PUT", "/api/pengukuran/buku-ukur/{id_bu}", {"id_batang": b, "no_buku_ukur": "x"}, VIEWER),
        ("bu hapus oleh viewer", "DELETE", "/api/pengukuran/buku-ukur/{id_bu}", None, VIEWER),
        ("bu hapus", "DELETE", "/api/pengukuran/buku-ukur/{id_bu}", None, OPERATOR),
        ("bu hapus lagi", "DELETE", "/api/pengukuran/buku-ukur/{id_bu}", None, OPERATOR),
    ]


def skenario_harian(x):
    """Laporan harian: catatan lapangan (validasi, buat, upsert), daftar, hapus (edit_required)."""
    jalur, petak = "/api/laporan-harian/catatan", f"UJHR{x}"
    blok = f"UJHR-{x}"   # blok uji sendiri: daftar disaring per-run, sisa run Flask tidak ikut terbaca
    return [
        ("hr catatan tanpa tanggal", "POST", jalur, {}, OPERATOR),
        ("hr catatan tanggal salah", "POST", jalur, {"tanggal": "bukan"}, OPERATOR),
        ("hr catatan tanggal angka", "POST", jalur, {"tanggal": 20261231}, OPERATOR),
        ("hr catatan oleh viewer", "POST", jalur, {"tanggal": "2026-12-21"}, VIEWER),
        ("hr catatan buat", "POST", jalur,
         {"tanggal": "2026-12-21T10:00", "kode_blok": f" {blok} ", "petak": petak, "kegiatan": " tebang ", "cuaca": "cerah",
          "tenaga_kerja": "12", "alat": "chainsaw", "kendala": "", "catatan": "uji"}, OPERATOR),
        ("hr catatan perbarui", "POST", jalur,
         {"tanggal": "2026-12-21", "kode_blok": blok, "petak": petak, "kegiatan": "angkut", "tenaga_kerja": "abc"}, OPERATOR),
        ("hr catatan kompak", "POST", jalur, {"tanggal": "20261222", "kode_blok": blok, "petak": petak, "kegiatan": "lain", "tenaga_kerja": 5}, OPERATOR),
        ("hr catatan tanpa lokasi", "POST", jalur, {"tanggal": "2026-12-23", "kegiatan": "umum"}, OPERATOR),
        ("hr daftar", "GET", f"/api/laporan-harian?tgl_dari=2026-12-01&tgl_ke=2026-12-31&kode_blok={blok.replace(' ', '%20')}", None, VIEWER),
        ("hr daftar sempit", "GET", f"/api/laporan-harian?tgl_dari=2026-12-21&tgl_ke=2026-12-22&kode_blok={blok}", None, VIEWER),
        ("hr daftar rentang salah", "GET", "/api/laporan-harian?tgl_dari=x", None, VIEWER),
        ("hr hapus oleh admin", "DELETE", "/api/laporan-harian/catatan/{id_hr}", None, ADMIN),
        ("hr hapus oleh viewer", "DELETE", "/api/laporan-harian/catatan/{id_hr}", None, VIEWER),
        ("hr hapus", "DELETE", "/api/laporan-harian/catatan/{id_hr}", None, OPERATOR),
        ("hr hapus lagi", "DELETE", "/api/laporan-harian/catatan/{id_hr}", None, OPERATOR),
        ("hr hapus tanpa lokasi", "DELETE", "/api/laporan-harian/catatan/{id_hr2}", None, OPERATOR),
    ]


def _industri_data():
    """Batang bebas (belum dipakai produksi, belum dipindah) + SKSHHK tanpa keterangan dokumen, dari DB uji."""
    cur = db().cursor()
    scope = "(lower(p.pembeli) LIKE '%itci kartika%' OR lower(p.pembeli) LIKE '%iui pt. itci%' OR lower(p.pembeli) LIKE '%iui itci%')"
    cur.execute(f"""SELECT p.id_kayu, p.no_skshhk FROM t_penjualan p
                    WHERE {scope} AND p.is_bucking=FALSE
                      AND NOT EXISTS (SELECT 1 FROM t_produksi_bahan b WHERE b.id_kayu=p.id_kayu AND b.is_bucking=p.is_bucking)
                      AND NOT EXISTS (SELECT 1 FROM t_mutasi_bahan_tpk m WHERE m.id_kayu=p.id_kayu)
                    ORDER BY p.id LIMIT 8""")
    bebas = cur.fetchall()
    cur.execute(f"""SELECT p.no_skshhk FROM t_penjualan p WHERE {scope}
                    AND p.no_skshhk NOT IN (SELECT no_skshhk FROM t_daftar_kayu_terima) GROUP BY 1 ORDER BY 1 LIMIT 1""")
    sk = cur.fetchone()
    # semua SKSHHK sudah punya keterangan dokumen: pakai yang ada (isinya dipulihkan antar jalur)
    if sk is None:
        cur.execute("SELECT no_skshhk FROM t_daftar_kayu_terima ORDER BY id LIMIT 1")
        sk = cur.fetchone()
    sk = sk[0]
    cur.execute("SELECT b.id_kayu FROM t_produksi_bahan b LIMIT 1")
    terpakai = cur.fetchone()[0]
    cur.execute("SELECT kode_pembeli FROM m_pembeli WHERE status='Aktif' ORDER BY kode_pembeli LIMIT 1")
    pembeli = cur.fetchone()[0]
    cur.execute("SELECT id FROM m_user WHERE username='industri'")
    uid = cur.fetchone()[0]
    cur.execute("SELECT id FROM m_petugas ORDER BY id LIMIT 1")
    petugas = cur.fetchone()[0]
    return [b[0] for b in bebas], bebas[-1][1], sk, terpakai, pembeli, uid, petugas


def skenario_industri(x):
    """Portal Industri: resolve/pindah bahan baku, produksi, penjualan olahan, DKDS, BAP, dokumen cetak."""
    b, sk_pindah, sk_doc, terpakai, pembeli, uid_ind, petugas = _industri_data()
    IND = (str(uid_ind), "industri")
    ket = f"UJIND{x}"
    S = "/api/industri"
    hasil_ok = [
        {"kelompok_jenis": "rimba campuran", "jenis_kayu": " Uji ", "tebal_cm": 3, "lebar_cm": 20, "panjang_m": 4,
         "jumlah_keping": 50, "no_po_ko": "PO-X", "keterangan": "k"},
        {"kelompok_jenis": "meranti", "tebal_cm": "5", "lebar_cm": "10", "panjang_m": "3", "jumlah_keping": "20"},
    ]
    return [
        # ── akses ──
        ("in resolve oleh operator", "POST", S + "/bahan-baku/resolve", {"ids": []}, OPERATOR),
        ("in produksi hapus oleh viewer", "DELETE", S + "/produksi/1", None, VIEWER),
        # ── resolve ──
        ("in resolve kosong", "POST", S + "/bahan-baku/resolve", {}, SUPER),
        ("in resolve campur", "POST", S + "/bahan-baku/resolve",
         {"ids": [b[0], b[0], f"TIDAK-ADA-{x}", terpakai, b[1], "", None, 5]}, SUPER),
        ("in resolve teks", "POST", S + "/bahan-baku/resolve", {"ids": b[2]}, SUPER),
        ("in resolve tpk tujuan", "POST", S + "/bahan-baku/resolve", {"ids": [b[0], b[1]], "kode_tpk": "TPKO-KM1"}, SUPER),
        ("in resolve tpk sama", "POST", S + "/bahan-baku/resolve", {"ids": [b[0]], "kode_tpk": "TPK-IND-KM41"}, SUPER),
        ("in resolve ids angka", "POST", S + "/bahan-baku/resolve", {"ids": 5}, SUPER),
        # ── produksi: validasi ──
        ("in produksi jenis salah", "POST", S + "/produksi", {"jenis_produksi": "kayu"}, SUPER),
        ("in produksi tanpa tanggal", "POST", S + "/produksi", {"jenis_produksi": "gergajian"}, SUPER),
        ("in produksi tanpa bahan", "POST", S + "/produksi", {"jenis_produksi": "gergajian", "tanggal": "2026-12-24"}, SUPER),
        ("in produksi tanpa hasil", "POST", S + "/produksi",
         {"jenis_produksi": "gergajian", "tanggal": "2026-12-24", "bahan_baku": [b[0]]}, SUPER),
        ("in produksi batang tak ada", "POST", S + "/produksi",
         {"jenis_produksi": "gergajian", "tanggal": "2026-12-24", "bahan_baku": [f"TIDAK-ADA-{x}"], "hasil": hasil_ok}, SUPER),
        ("in produksi bahan kosong semua", "POST", S + "/produksi",
         {"jenis_produksi": "gergajian", "tanggal": "2026-12-24", "bahan_baku": ["", None], "hasil": hasil_ok}, SUPER),
        ("in produksi hasil tak valid", "POST", S + "/produksi",
         {"jenis_produksi": "gergajian", "tanggal": "2026-12-24", "bahan_baku": [b[0]], "hasil": [{"tebal_cm": 3}]}, SUPER),
        ("in produksi tanggal salah", "POST", S + "/produksi",
         {"jenis_produksi": "gergajian", "tanggal": "bukan", "bahan_baku": [b[0]], "hasil": hasil_ok}, SUPER),
        # ── produksi: buat ──
        ("in produksi buat", "POST", S + "/produksi",
         {"jenis_produksi": " Gergajian ", "tanggal": "2026-12-24", "keterangan": ket, "kode_tpk": "TPK-IND-KM41",
          "bahan_baku": [b[0], {"id_kayu": b[1]}, b[0]], "hasil": hasil_ok}, SUPER),
        ("in produksi batang dipakai", "POST", S + "/produksi",
         {"jenis_produksi": "gergajian", "tanggal": "2026-12-24", "bahan_baku": [b[0]], "hasil": hasil_ok}, SUPER),
        ("in produksi buat chipper", "POST", S + "/produksi",
         {"jenis_produksi": "chipper", "tanggal": "2026-12-24", "keterangan": ket, "bahan_baku": [b[2]],
          "hasil": [{"volume_olahan_m3": 2.5, "berat_ton": "1,2"}, {"volume_olahan_m3": "3.5", "berat_ton": 1.5, "no_po_ko": " PO-C "}]},
         SUPER),
        ("in produksi detail", "GET", S + "/produksi/{id_prod}", None, SUPER),
        ("in produksi daftar", "GET", S + "/produksi?tgl_dari=2026-12-24&tgl_ke=2026-12-24", None, SUPER),
        ("in produksi ringkasan", "GET", S + "/produksi/ringkasan", None, SUPER),
        ("in penggunaan kb baca", "GET", S + "/penggunaan-kb?tanggal=2026-12-24", None, SUPER),
        ("in resolve setelah dipakai", "POST", S + "/bahan-baku/resolve", {"ids": [b[0], b[3]]}, SUPER),
        # ── produksi: ubah ──
        ("in produksi ubah oleh industri", "PUT", S + "/produksi/{id_prod}", {"hasil": hasil_ok}, IND),
        ("in produksi ubah tak ada", "PUT", S + "/produksi/999999", {"hasil": hasil_ok}, SUPER),
        ("in produksi ubah tanpa hasil", "PUT", S + "/produksi/{id_prod}", {}, SUPER),
        ("in produksi ubah hasil kosong", "PUT", S + "/produksi/{id_prod}", {"hasil": [{"tebal_cm": 1}]}, SUPER),
        ("in produksi ubah format tanggal", "PUT", S + "/produksi/{id_prod}",
         {"hasil": [{"kelompok_jenis": "RC", "tebal_cm": 4, "lebar_cm": 25, "panjang_m": 4, "jumlah_keping": 60},
                    {"kelompok_jenis": "Meranti", "tebal_cm": 5, "lebar_cm": 10, "panjang_m": 3, "jumlah_keping": 20}],
          "tanggal": "24/12/2026", "keterangan": "abaikan"}, SUPER),
        ("in produksi ubah", "PUT", S + "/produksi/{id_prod}",
         {"hasil": [{"kelompok_jenis": "RC", "tebal_cm": 4, "lebar_cm": 25, "panjang_m": 4, "jumlah_keping": 60, "no_po_ko": "PO-Y"},
                    {"kelompok_jenis": "Meranti", "tebal_cm": 5, "lebar_cm": 10, "panjang_m": 3, "jumlah_keping": 20}],
          "tanggal": "2026-12-24", "keterangan": ket}, SUPER),
        # ── pindah antar TPK ──
        ("in pindah tanpa tujuan", "POST", S + "/bahan-baku/pindah", {"ids": [b[4]]}, SUPER),
        ("in pindah tanggal salah", "POST", S + "/bahan-baku/pindah", {"ids": [b[4]], "ke_tpk": "TPKO-KM1", "tanggal": "24-12-2026"}, SUPER),
        ("in pindah", "POST", S + "/bahan-baku/pindah",
         {"ids": [b[4], b[4], f"TIDAK-ADA-{x}", b[0]], "ke_tpk": "TPKO-KM1", "tanggal": "2026-12-24", "keterangan": ket}, SUPER),
        ("in pindah lagi", "POST", S + "/bahan-baku/pindah", {"ids": f"{b[4]}, {b[0]}", "ke_tpk": "TPKO-KM1", "keterangan": ket}, SUPER),
        ("in pindah skshhk", "POST", S + "/bahan-baku/pindah",
         {"no_skshhk": sk_pindah, "ke_tpk": "TPKO-KM1", "tanggal": "2026-12-25", "keterangan": ket}, SUPER),
        ("in pindah balik", "POST", S + "/bahan-baku/pindah",
         {"no_skshhk": [sk_pindah], "ke_tpk": "TPK-IND-KM41", "tanggal": "2026-12-26", "keterangan": ket}, SUPER),
        ("in mutasi riwayat", "GET", S + "/bahan-baku/mutasi", None, SUPER),
        ("in resolve pindah", "POST", S + "/bahan-baku/resolve", {"ids": [b[4]], "kode_tpk": "TPKO-KM1"}, SUPER),
        ("in summary tpko", "GET", S + "/summary?tpk=TPKO-KM1", None, SUPER),
        # ── penjualan produk olahan ──
        ("in jual jenis salah", "POST", S + "/penjualan-olahan", {"jenis_produksi": "x"}, SUPER),
        ("in jual tanpa tanggal", "POST", S + "/penjualan-olahan", {"jenis_produksi": "gergajian"}, SUPER),
        ("in jual tanpa pembeli", "POST", S + "/penjualan-olahan", {"jenis_produksi": "gergajian", "tanggal": "2026-12-24"}, SUPER),
        ("in jual pembeli tak ada", "POST", S + "/penjualan-olahan",
         {"jenis_produksi": "gergajian", "tanggal": "2026-12-24", "kode_pembeli": f"PB-TIDAK-{x}"}, SUPER),
        ("in jual set ukuran kurang", "POST", S + "/penjualan-olahan",
         {"jenis_produksi": "gergajian", "tanggal": "2026-12-24", "kode_pembeli": pembeli, "items": [{"kelompok_jenis": "RC", "tebal_cm": 4}]}, SUPER),
        ("in jual volume nol", "POST", S + "/penjualan-olahan",
         {"jenis_produksi": "chipper", "tanggal": "2026-12-24", "kode_pembeli": pembeli, "items": [{"volume_m3": 0}]}, SUPER),
        ("in jual tanpa volume", "POST", S + "/penjualan-olahan",
         {"jenis_produksi": "gergajian", "tanggal": "2026-12-24", "kode_pembeli": pembeli}, SUPER),
        ("in jual stok item kurang", "POST", S + "/penjualan-olahan",
         {"jenis_produksi": "gergajian", "tanggal": "2026-12-24", "kode_pembeli": pembeli,
          "items": [{"kelompok_jenis": "RC", "volume_m3": 99999}]}, SUPER),
        ("in jual stok kelompok kurang", "POST", S + "/penjualan-olahan",
         {"jenis_produksi": "gergajian", "tanggal": "2026-12-24", "kode_pembeli": pembeli, "kelompok_jenis": "Meranti", "volume_m3": 99999}, SUPER),
        ("in jual stok total kurang", "POST", S + "/penjualan-olahan",
         {"jenis_produksi": "gergajian", "tanggal": "2026-12-24", "kode_pembeli": pembeli, "volume_m3": 99999}, SUPER),
        ("in jual buat", "POST", S + "/penjualan-olahan",
         {"jenis_produksi": "gergajian", "tanggal": "2026-12-24", "kode_pembeli": pembeli, "no_dokumen": ket, "harga_satuan": "1500000",
          "tujuan_bongkar": "Gudang", "alamat_bongkar": "Jl. Uji", "alat_angkut": "Truk", "jenis_kendaraan": "Colt", "keterangan": ket,
          "kode_tpk": "TPK-IND-KM41",
          "items": [{"kelompok_jenis": "rc", "tebal_cm": 4, "lebar_cm": 25, "panjang_m": 4, "jumlah_keping": 10, "no_po_ko": "PO-UJ", "keterangan": "a"},
                    {"kelompok_jenis": "Meranti", "volume_m3": 0.1, "berat_ton": 0.05}]}, SUPER),
        ("in jual buat lama", "POST", S + "/penjualan-olahan",
         {"jenis_produksi": "gergajian", "tanggal": "2026-12-24", "kode_pembeli": pembeli, "no_dokumen": ket, "kelompok_jenis": "RC",
          "volume_m3": "0.3", "keterangan": ket}, SUPER),
        ("in jual buat tanpa kelompok", "POST", S + "/penjualan-olahan",
         {"jenis_produksi": "gergajian", "tanggal": "2026-12-25", "kode_pembeli": pembeli, "volume_m3": 0.05, "keterangan": ket}, SUPER),
        ("in jual detail", "GET", S + "/penjualan-olahan/{id_jual}", None, SUPER),
        ("in jual detail tak ada", "GET", S + "/penjualan-olahan/999999", None, SUPER),
        ("in jual daftar", "GET", S + "/penjualan-olahan?tgl_dari=2026-12-24&tgl_ke=2026-12-25", None, SUPER),
        ("in jual ringkasan", "GET", S + "/penjualan-olahan/ringkasan", None, SUPER),
        ("in stok produk", "GET", S + "/stok-produk", None, SUPER),
        ("in rekap desember", "GET", S + "/rekap?tahun=2026&bulan=12", None, SUPER),
        # ── DKDS ──
        ("in dkds tanpa nomor", "POST", S + "/dkds", {}, SUPER),
        ("in dkds tanpa tanggal", "POST", S + "/dkds", {"no_dkds": ket}, SUPER),
        ("in dkds tanpa item", "POST", S + "/dkds", {"no_dkds": ket, "tanggal": "2026-12-24"}, SUPER),
        ("in dkds item tak valid", "POST", S + "/dkds",
         {"no_dkds": ket, "tanggal": "2026-12-24", "items": [{"jenis_produksi": "x", "volume_m3": 1}, {"jenis_produksi": "serpih"}]}, SUPER),
        ("in dkds stok kurang", "POST", S + "/dkds",
         {"no_dkds": ket, "tanggal": "2026-12-24", "items": [{"jenis_produksi": "gergajian", "kelompok_jenis": "RC", "volume_m3": 99999}]}, SUPER),
        ("in dkds buat", "POST", S + "/dkds",
         {"no_dkds": ket, "tanggal": "2026-12-24", "penerima": "PT Uji", "tujuan": "Samarinda", "alamat_tujuan": "Jl. A", "alat_angkut": "Truk",
          "jenis_kendaraan": "Fuso", "no_skshhk": "SK-1", "keterangan": ket,
          "items": [{"jenis_produksi": "gergajian", "kelompok_jenis": "RC", "jenis_kayu": "Uji", "tebal_cm": 4, "lebar_cm": 25, "panjang_m": 4,
                     "jumlah_keping": 5, "keterangan": "i"},
                    {"jenis_produksi": "gergajian", "kelompok_jenis": "Meranti", "volume_m3": 0.05, "berat_ton": 0.02}]}, SUPER),
        ("in dkds ganda", "POST", S + "/dkds",
         {"no_dkds": ket, "tanggal": "2026-12-24", "items": [{"jenis_produksi": "serpih", "volume_m3": 1}]}, SUPER),
        ("in dkds detail", "GET", S + "/dkds/{id_dkds}", None, SUPER),
        ("in dkds daftar", "GET", S + "/dkds?tahun=2026&bulan=12", None, SUPER),
        ("in dkds stok", "GET", S + "/dkds/stok", None, SUPER),
        ("in dkds ubah tak ada", "PUT", S + "/dkds/999999", {"penerima": "x"}, SUPER),
        ("in dkds ubah stok kurang", "PUT", S + "/dkds/{id_dkds}",
         {"items": [{"jenis_produksi": "gergajian", "kelompok_jenis": "RC", "volume_m3": 99999}]}, SUPER),
        ("in dkds ubah", "PUT", S + "/dkds/{id_dkds}",
         {"penerima": " PT Uji 2 ", "tanggal": "", "tujuan": "", "keterangan": ket, "kode_tpk": "TPK-IND-KM41",
          "items": [{"jenis_produksi": "gergajian", "kelompok_jenis": "RC", "tebal_cm": 4, "lebar_cm": 25, "panjang_m": 4, "jumlah_keping": 8}]}, SUPER),
        ("in dkds ubah header saja", "PUT", S + "/dkds/{id_dkds}", {"alat_angkut": "Tronton", "tanggal": "2026-12-26"}, SUPER),
        ("in mutasi olahan", "GET", S + "/mutasi-olahan?tahun=2026&bulan=12", None, SUPER),
        ("in mutasi olahan tpk", "GET", S + "/mutasi-olahan?tahun=2026&bulan=12&tpk=TPK-IND-KM41", None, SUPER),
        # ── BAP kayu olahan ──
        ("in bap tanpa isian", "POST", S + "/bap-olahan", {}, SUPER),
        ("in bap penjualan salah", "POST", S + "/bap-olahan",
         {"penjualan_id": "abc", "nomor_urut": ket, "tanggal_ba": "2026-12-24", "pihak_pertama": "A", "pihak_kedua": "B"}, SUPER),
        ("in bap penjualan tak ada", "POST", S + "/bap-olahan",
         {"penjualan_id": 999999, "nomor_urut": ket, "tanggal_ba": "2026-12-24", "pihak_pertama": "A", "pihak_kedua": "B"}, SUPER),
        ("in bap tanggal salah", "POST", S + "/bap-olahan",
         {"penjualan_id": "{id_jual}", "nomor_urut": ket, "tanggal_ba": "bukan", "pihak_pertama": "A", "pihak_kedua": "B"}, SUPER),
        ("in bap buat", "POST", S + "/bap-olahan",
         {"penjualan_id": "{id_jual}", "nomor_urut": f" {ket} ", "tanggal_ba": "2026-12-24T10:00", "pihak_pertama": "Pimpinan",
          "pihak_kedua": "Pembeli", "jabatan_pertama": "Kasie", "petugas_industri": "Petugas", "no_reg_ganisph": "REG-1",
          "ganis_pkgr": "Ganis", "no_reg_ganis_pkgr": "REG-2", "no_kontrak": "KT-1", "keterangan": ket}, SUPER),
        ("in bap sudah ada", "POST", S + "/bap-olahan",
         {"penjualan_id": "{id_jual}", "nomor_urut": ket + "B", "tanggal_ba": "2026-12-24", "pihak_pertama": "A", "pihak_kedua": "B"}, SUPER),
        ("in bap nomor dipakai", "POST", S + "/bap-olahan",
         {"penjualan_id": "{id_jual2}", "nomor_urut": ket, "tanggal_ba": "2026-12-24", "pihak_pertama": "A", "pihak_kedua": "B"}, SUPER),
        ("in bap detail", "GET", S + f"/bap-olahan/{ket}-BAO-24122026", None, SUPER),
        ("in bap daftar", "GET", S + "/bap-olahan", None, SUPER),
        ("in bap tersedia", "GET", S + "/bap-olahan/penjualan-tersedia", None, SUPER),
        ("in bap ubah tak ada", "PUT", S + "/bap-olahan/TIDAK-ADA", {"pihak_pertama": "x"}, SUPER),
        ("in bap ubah tanggal salah", "PUT", S + f"/bap-olahan/{ket}-BAO-24122026", {"tanggal_ba": "bukan"}, SUPER),
        ("in bap ubah", "PUT", S + f"/bap-olahan/{ket}-BAO-24122026",
         {"pihak_pertama": " Pimpinan 2 ", "jabatan_pertama": "", "petugas_industri": "Petugas 2", "tujuan_bongkar": "Tujuan",
          "alamat_bongkar": "Alamat", "no_kontrak": "KT-2"}, SUPER),
        ("in bap ubah nomor", "PUT", S + f"/bap-olahan/{ket}-BAO-24122026", {"nomor_urut": ket + "X", "tanggal_ba": "2026-12-27"}, SUPER),
        ("in bap hapus tak ada", "DELETE", S + "/bap-olahan/TIDAK-ADA", None, SUPER),
        ("in bap hapus", "DELETE", S + f"/bap-olahan/{ket}X-BAO-27122026", None, SUPER),
        # ── dokumen cetak ──
        ("in kb simpan tanggal salah", "POST", S + "/penggunaan-kb", {"tanggal": "bukan"}, SUPER),
        ("in kb simpan", "POST", S + "/penggunaan-kb", {"tanggal": "2026-12-24", "ttd_id": str(petugas), "catatan": f" {ket} "}, SUPER),
        ("in kb simpan ubah", "POST", S + "/penggunaan-kb", {"tanggal": "2026-12-24", "tpk": "TPK-IND-KM41", "catatan": ""}, SUPER),
        ("in kb simpan bawaan", "POST", S + "/penggunaan-kb", {}, SUPER),
        ("in kb baca", "GET", S + "/penggunaan-kb?tanggal=2026-12-24", None, SUPER),
        ("in kb tersimpan", "GET", S + "/penggunaan-kb/tersimpan", None, SUPER),
        ("in kb hapus tak ada", "DELETE", S + "/penggunaan-kb/tersimpan/999999", None, SUPER),
        ("in kb hapus", "DELETE", S + "/penggunaan-kb/tersimpan/{id_kb}", None, SUPER),
        ("in kb hapus bawaan", "DELETE", S + "/penggunaan-kb/tersimpan/{id_kb2}", None, SUPER),
        ("in kb hapus bawaan 3", "DELETE", S + "/penggunaan-kb/tersimpan/{id_kb3}", None, SUPER),
        ("in terima tanpa nomor", "POST", S + "/kayu-diterima", {}, SUPER),
        ("in terima tak ada", "POST", S + "/kayu-diterima", {"no_skshhk": f"TIDAK-ADA-{x}"}, SUPER),
        ("in terima tanggal salah", "POST", S + "/kayu-diterima", {"no_skshhk": sk_doc, "tanggal": "bukan"}, SUPER),
        ("in terima simpan", "POST", S + "/kayu-diterima",
         {"no_skshhk": sk_doc, "nomor": ket, "tanggal": "2026-12-24", "lokasi": " TPK ", "pengirim": "PT A", "staff_id": str(petugas),
          "staff_nama": "Staf", "jabatan_staff": "Jab", "ttd_id": petugas}, SUPER),
        ("in terima ubah", "POST", S + "/kayu-diterima", {"no_skshhk": sk_doc, "nomor": ket}, SUPER),
        ("in terima baca", "GET", S + f"/kayu-diterima?no_skshhk={sk_doc}", None, SUPER),
        # ── hapus ──
        ("in jual hapus", "DELETE", S + "/penjualan-olahan/{id_jual}", None, SUPER),
        ("in jual hapus lagi", "DELETE", S + "/penjualan-olahan/{id_jual}", None, SUPER),
        ("in jual hapus 2", "DELETE", S + "/penjualan-olahan/{id_jual2}", None, SUPER),
        ("in jual hapus 3", "DELETE", S + "/penjualan-olahan/{id_jual3}", None, SUPER),
        ("in dkds hapus", "DELETE", S + "/dkds/{id_dkds}", None, SUPER),
        ("in dkds hapus lagi", "DELETE", S + "/dkds/{id_dkds}", None, SUPER),
        ("in produksi hapus 2", "DELETE", S + "/produksi/{id_prod2}", None, SUPER),
        ("in produksi hapus", "DELETE", S + "/produksi/{id_prod}", None, SUPER),
        ("in produksi hapus lagi", "DELETE", S + "/produksi/{id_prod}", None, SUPER),
    ]


def skenario_penjualan(x):
    """Penjualan SKSHHK: satu batang, banyak batang (sebagian galat), potongan bucking, ubah (batas volume),
    batalkan (status batang kembali AKTIF)."""
    cur = db().cursor()
    for i, (vol, st) in enumerate(((2.0, "AKTIF"), (1.5, "AKTIF"), (1.0, "AKTIF"), (3.0, "VOID"), (4.0, "AKTIF"), (0.8, "DIBUCKING")), 1):
        kode = f"UJJL{x}{i}"
        cur.execute("""INSERT INTO t_lhp_batang(id_kayu, id_barcode, jenis, kelompok_jenis, panjang_m, diameter_rata_cm, volume_m3, status_baris)
                       VALUES (%s, %s, 'Meranti Merah', 'Meranti', 5, 30, %s, %s::status_batang)""", (kode, "BC" + kode, vol, st))
    ind = f"UJJL{x}6"
    cur.execute("""INSERT INTO t_bucking(id_batang_induk, id_potongan, id_barcode_potongan, no_urut_potongan, tanggal_bucking,
                                         panjang_m, diameter_rata_cm, volume_m3, status, created_by)
                   VALUES (%s, %s, %s, 1, '2026-03-01', 2, 30, 0.4, 'AKTIF', 1)""", (ind, ind + ".01", "BC" + ind + ".01"))
    k = lambda i: f"UJJL{x}{i}"
    sk_no = f"UJJL-SK-{x}"
    dasar = {"no_skshhk": sk_no, "tanggal_skshhk": "2025-11-10", "pembeli": f"Uji Pembeli JL {x}", "no_dkb": "DKB-1"}
    return [
        ("jl tanpa data", "POST", "/api/penjualan", {}, OPERATOR),
        ("jl oleh viewer", "POST", "/api/penjualan", dict(dasar, id_kayu=k(1)), VIEWER),
        ("jl batang kosong", "POST", "/api/penjualan", dict(dasar, batang=[]), OPERATOR),
        ("jl batang tanpa skshhk", "POST", "/api/penjualan", {"batang": [{"id_kayu": k(1)}]}, OPERATOR),
        ("jl volume bukan angka", "POST", "/api/penjualan", dict(dasar, id_kayu=k(1), volume_jual="abc"), OPERATOR),
        ("jl volume nol", "POST", "/api/penjualan", dict(dasar, id_kayu=k(1), volume_jual=0), OPERATOR),
        ("jl id tak ada", "POST", "/api/penjualan", dict(dasar, id_kayu="TIDAK-ADA-JL"), OPERATOR),
        ("jl batang void", "POST", "/api/penjualan", dict(dasar, id_kayu=k(4)), OPERATOR),
        ("jl cek stok sebelum", "GET", f"/api/penjualan/cek-stok/{k(1).lower()}", None, VIEWER),
        ("jl cek stok dibucking", "GET", f"/api/penjualan/cek-stok/{k(6)}", None, VIEWER),
        ("jl cek stok potongan", "GET", f"/api/penjualan/cek-stok/{k(6)}.01", None, VIEWER),
        ("jl tunggal", "POST", "/api/penjualan", dict(dasar, id_kayu=f" {k(1).lower()} ", keterangan="satu"), OPERATOR),
        ("jl tunggal lagi", "POST", "/api/penjualan", dict(dasar, id_kayu=k(1)), OPERATOR),
        ("jl banyak", "POST", "/api/penjualan", dict(dasar, batang=[
            {"id_kayu": k(2), "volume_jual": 1.2}, {"id_kayu": k(2)}, {"id_kayu": ""}, {"id_kayu": k(4)},
            {"id_kayu": k(6) + ".01", "keterangan": "potongan"}, {"id_kayu": "BC" + k(5)}]), OPERATOR),
        ("jl banyak semua galat", "POST", "/api/penjualan", dict(dasar, batang=[{"id_kayu": "TIDAK-ADA-JL"}]), OPERATOR),
        ("jl cek stok sesudah", "GET", f"/api/penjualan/cek-stok/{k(1)}", None, VIEWER),
        ("jl daftar", "GET", f"/api/penjualan?skshhk={sk_no}&sort=id&dir=asc", None, VIEWER),
        ("jl skshhk detail", "GET", f"/api/penjualan/skshhk/{sk_no}", None, VIEWER),
        ("jl skshhk tak ada", "GET", "/api/penjualan/skshhk/TIDAK-ADA", None, VIEWER),
        ("jl daftar id", "GET", f"/api/penjualan?q=UJJL{x}&sort=id&dir=asc&per_page=10", None, VIEWER),
        ("jl ubah oleh admin", "PUT", "/api/penjualan/{id_jl0}", {"keterangan": "x"}, ADMIN),
        ("jl ubah kosong", "PUT", "/api/penjualan/{id_jl0}", {}, OPERATOR),
        ("jl ubah volume berlebih", "PUT", "/api/penjualan/{id_jl0}", {"volume_jual": 99}, OPERATOR),
        ("jl ubah volume bukan angka", "PUT", "/api/penjualan/{id_jl0}", {"volume_jual": "abc"}, OPERATOR),
        ("jl ubah tak ada", "PUT", "/api/penjualan/999999999", {"keterangan": "x"}, OPERATOR),
        ("jl ubah", "PUT", "/api/penjualan/{id_jl0}", {"volume_jual": 1.9, "keterangan": "ubah", "po_perjanjian": "PO-1", "tujuan_skshhk": "Tujuan"}, OPERATOR),
        ("jl ubah pembeli", "PUT", "/api/penjualan/{id_jl0}", {"pembeli": "Tanpa Customer"}, SUPER),
        ("jl hapus oleh viewer", "DELETE", "/api/penjualan/{id_jl0}", None, VIEWER),
        ("jl hapus tak ada", "DELETE", "/api/penjualan/999999999", None, OPERATOR),
        ("jl hapus", "DELETE", "/api/penjualan/{id_jl0}", None, OPERATOR),
        ("jl hapus lagi", "DELETE", "/api/penjualan/{id_jl0}", None, OPERATOR),
        ("jl cek stok akhir", "GET", f"/api/penjualan/cek-stok/{k(1)}", None, VIEWER),
        ("jl hapus potongan", "DELETE", "/api/penjualan/{id_jl3}", None, OPERATOR),
        ("jl rekap skshhk", "GET", f"/api/penjualan/rekap_skshhk?customer=Uji%20Pembeli%20JL%20{x}", None, VIEWER),
    ]


def skenario_psdh(x):
    """PSDH/DR: input billing per SKSHHK dan per No. LHP (insert lalu ubah), daftar & rincian."""
    cur = db().cursor()
    no_lhp, sk_no = f"UJPS-LHP-{x}", f"UJPS-SK-{x}"
    for i, (jenis, kj, diam) in enumerate((("Meranti Merah", "Meranti", 35), ("Kapur", "RC", 25), ("Ulin", "RC", 15)), 1):
        kode = f"UJPS{x}{i}"
        cur.execute("""INSERT INTO t_lhp_batang(id_kayu, id_barcode, jenis, kelompok_jenis, panjang_m, diameter_rata_cm, volume_m3,
                                                status_baris, no_lhp, tanggal_lhp)
                       VALUES (%s, %s, %s, %s, 5, %s, %s, 'TERJUAL'::status_batang, %s, '2025-11-12')""",
                    (kode, "BC" + kode, jenis, kj, diam, 1.5 * i, no_lhp))
        cur.execute("""INSERT INTO t_penjualan(id_kayu, no_skshhk, tanggal_skshhk, pembeli, volume_jual, is_bucking)
                       VALUES (%s, %s, '2025-11-12', %s, %s, FALSE)""", (kode, sk_no, f"Uji Pembeli PS {x}", 1.5 * i))
    jalur = lambda s: "/api/laporan/psdh" + s
    return [
        ("ps petugas", "GET", "/api/laporan/petugas", None, VIEWER),
        ("ps petugas ganisph", "GET", "/api/laporan/petugas?jenis=ganisph", None, VIEWER),
        ("ps pembeli", "GET", "/api/laporan/rekap-penjualan/pembeli", None, VIEWER),
        ("ps input tanpa sks", "POST", jalur("/input"), {}, OPERATOR),
        ("ps input oleh viewer", "POST", jalur("/input"), {"no_skshhk": sk_no}, VIEWER),
        ("ps input tak ada", "POST", jalur("/input"), {"no_skshhk": "TIDAK-ADA-PS"}, OPERATOR),
        ("ps input", "POST", jalur("/input"),
         {"no_skshhk": sk_no, "kode_billing_psdh": "KB1", "ntpn_psdh": "NT1", "tanggal_psdh": "2025-11-20"}, OPERATOR),
        ("ps input ubah", "POST", jalur("/input"),
         {"no_skshhk": sk_no, "kode_billing_dr": "KB2", "ntpn_dr": "NT2", "tanggal_dr": "2025-11-21", "nomor_elhp": "E1"}, OPERATOR),
        ("ps daftar", "GET", jalur(f"?tgl_dari=2025-11-12&tgl_ke=2025-11-12"), None, VIEWER),
        ("ps daftar belum", "GET", jalur("?tgl_dari=2025-11-12&tgl_ke=2025-11-12&status=Belum"), None, VIEWER),
        ("ps daftar bayar", "GET", jalur("?tgl_dari=2025-11-12&tgl_ke=2025-11-12&status=Bayar"), None, VIEWER),
        ("ps lhp tanpa no", "GET", jalur("/lhp-detail"), None, VIEWER),
        ("ps lhp tak ada", "GET", jalur("/lhp-detail?no_lhp=TIDAK-ADA"), None, VIEWER),
        ("ps lhp detail sebelum", "GET", jalur(f"/lhp-detail?no_lhp={no_lhp}"), None, VIEWER),
        ("ps lhp input tanpa no", "POST", jalur("/input-lhp"), {}, OPERATOR),
        ("ps lhp input oleh viewer", "POST", jalur("/input-lhp"), {"no_lhp": no_lhp}, VIEWER),
        ("ps lhp input tak ada", "POST", jalur("/input-lhp"), {"no_lhp": "TIDAK-ADA"}, OPERATOR),
        ("ps lhp input bukan teks", "POST", jalur("/input-lhp"), {"no_lhp": 5}, OPERATOR),
        ("ps lhp input", "POST", jalur("/input-lhp"),
         {"no_lhp": f" {no_lhp} ", "kode_billing_psdh": "KB3", "ntpn_psdh": "NT3", "tanggal_psdh": "2025-12-01"}, OPERATOR),
        ("ps lhp detail sesudah", "GET", jalur(f"/lhp-detail?no_lhp={no_lhp}"), None, VIEWER),
        ("ps lhp daftar", "GET", jalur("/lhp-list"), None, VIEWER),
    ]


TANGKAP = {
    "tarif baru": ("id_tarif", lambda d: d.get("id")),
    "luas petak": ("id_luas", lambda d: d.get("id")),
    "petugas baru": ("id_petugas", lambda d: (d.get("data") or {}).get("id")),
    "renop baru": ("id_renop", lambda d: d.get("id")),
    "customer baru": ("id_cust", lambda d: (d.get("data") or {}).get("id")),
    "po baru": ("id_po", lambda d: (d.get("data") or {}).get("id")),
    "perpanjangan baru": ("id_pp", lambda d: (d.get("data") or {}).get("id")),
    "lokasi baru": ("id_lok", lambda d: (d.get("data") or {}).get("id")),
    "user baru": ("id_user", lambda d: (d.get("user") or {}).get("id")),
    "penarikan baru": ("id_pn", lambda d: (d.get("data") or {}).get("id")),
    "tdk buat": ("id_tdk", lambda d: d.get("id")),
    "bu buat": ("id_bu", lambda d: (d.get("data") or {}).get("id")),
    "hr catatan buat": ("id_hr", lambda d: d.get("id")),
    "in produksi buat": ("id_prod", lambda d: d.get("id")),
    "in produksi buat chipper": ("id_prod2", lambda d: d.get("id")),
    "in jual buat": ("id_jual", lambda d: d.get("id")),
    "in jual buat lama": ("id_jual2", lambda d: d.get("id")),
    "in jual buat tanpa kelompok": ("id_jual3", lambda d: d.get("id")),
    "in dkds buat": ("id_dkds", lambda d: d.get("id")),
    "in kb simpan": ("id_kb", lambda d: (d.get("dokumen") or {}).get("id")),
    "in kb simpan ubah": ("id_kb2", lambda d: (d.get("dokumen") or {}).get("id")),
    "in kb simpan bawaan": ("id_kb3", lambda d: (d.get("dokumen") or {}).get("id")),
    "hr catatan tanpa lokasi": ("id_hr2", lambda d: d.get("id")),
    "stapel baru": ("id_sm", lambda d: d.get("id")),
    "lhp stapel baru": ("id_lhps", lambda d: d.get("id")),
    "jual stapel baru": ("id_jual", lambda d: d.get("id")),
    "jl daftar": [(f"id_jl{i}", (lambda d, i=i: (d.get("data") or [{}] * 4)[i].get("id") if len(d.get("data") or []) > i else None))
                  for i in range(4)],
    # satu jawaban -> beberapa id: daftar potongan induk uji, urut no_urut_potongan
    "bucking daftar induk": [(f"id_p{i}", (lambda d, i=i: (d.get("data") or [{}] * 4)[i].get("id") if len(d.get("data") or []) > i else None))
                             for i in range(4)],
}


def token(akun, ids=None):
    from paritas import token as buat
    if not akun:
        return None
    return buat(akun[1], identitas=str(akun[0]).format(**(ids or {})))


def _isi_badan(o, ids):
    """Teks bertanda {id_xxx} di badan permintaan diganti id hasil tangkapan."""
    if isinstance(o, dict):
        return {k: _isi_badan(v, ids) for k, v in o.items()}
    if isinstance(o, list):
        return [_isi_badan(v, ids) for v in o]
    if isinstance(o, str) and "{id_" in o:
        return o.format(**ids)
    return o


def jalankan(base, x):
    ids, hasil = {}, []
    for nama, metode, jalur, badan, akun in skenario(x) + skenario_customer(x) + skenario_user(x) + skenario_lhc(x) + skenario_stapel(x) + skenario_bucking(x) + skenario_lhp(x) + skenario_gen(x) + skenario_penarikan(x) + skenario_klaim(x) + skenario_tdk(x) + skenario_pengukuran(x) + skenario_bukuukur(x) + skenario_harian(x) + skenario_industri(x) + skenario_penjualan(x) + skenario_psdh(x):
        jalur = jalur.format(**ids) if "{" in jalur else jalur
        status, data = minta_json(base, jalur, metode, token(akun, ids), _isi_badan(badan, ids))
        if nama in TANGKAP and isinstance(data, dict):
            entri = TANGKAP[nama]
            for k, ambil in (entri if isinstance(entri, list) else [entri]):
                ids[k] = ambil(data)
        hasil.append((nama, status, data))
    return hasil, ids


ABAIKAN = {"created_at", "updated_at", "password_hash", "last_seen", "last_login", "tgl_lhp", "waktu"}


def baris_akhir(c, x, ids):
    cur = c.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
    out = {}
    for tbl, sql, arg in [
        ("m_blok_rkt", "SELECT * FROM m_blok_rkt WHERE kode_blok=%s", f"UJI-{x}-2026"),
        ("m_jenis_kayu", "SELECT * FROM m_jenis_kayu WHERE kode_jenis=%s", f"UJ{x}"),
        ("m_luas_petak", "SELECT * FROM m_luas_petak WHERE kode_blok=%s ORDER BY petak", f"UJI-{x}-2026"),
        ("m_tpk", "SELECT * FROM m_tpk WHERE kode_tpk=%s", f"TPK-UJ{x}"),
        ("m_kontraktor", "SELECT * FROM m_kontraktor WHERE kode_kontraktor=%s", f"KTR-UJ{x}"),
        ("m_petugas", "SELECT * FROM m_petugas WHERE id=%s", ids.get("id_petugas")),
        ("m_user", "SELECT * FROM m_user WHERE username=%s", f"uji_user_{x.lower()}"),
        ("m_role_permission", "SELECT * FROM m_role_permission WHERE feature_key=%s", "lihat_users"),
        ("t_app_config", "SELECT * FROM t_app_config WHERE key LIKE %s ORDER BY key", "%"),
        ("t_lhc", "SELECT * FROM t_lhc WHERE kode_blok=%s ORDER BY id_barcode", f"UJI-LHC-{x}"),
        ("t_stapel_meter", "SELECT * FROM t_stapel_meter WHERE jenis=%s ORDER BY tanggal, panjang", f"UJI-STP-{x}"),
        ("t_stapel_meter_lhp", "SELECT * FROM t_stapel_meter_lhp WHERE no_lhp=%s", f"UJI-LHP-{x}"),
        ("t_penjualan_stapel", "SELECT * FROM t_penjualan_stapel WHERE no_skshhk=%s", f"UJI-SK-{x}"),
        ("t_bucking", "SELECT * FROM t_bucking WHERE id_batang_induk LIKE %s ORDER BY id_potongan", f"UJBK{x}%"),
        ("t_lhp_batang_lhp", "SELECT * FROM t_lhp_batang WHERE id_kayu LIKE %s ORDER BY id_kayu", f"UJLH{x}%"),
        ("t_lhp_gen", "SELECT id_kayu, id_barcode, jenis, kelompok_jenis, kode_blok, petak, no_pohon, panjang_m, diameter_rata_cm, volume_m3, gr, pct_gr, vol_gr, sortimen, kontraktor, no_lhp, tanggal_lhp, status_baris::text AS status_baris, keterangan, created_by FROM t_lhp_batang WHERE id_kayu LIKE %s ORDER BY id_kayu", f"UJG{x}%"),
        ("t_laporan_harian", "SELECT * FROM t_laporan_harian WHERE petak LIKE %s ORDER BY tanggal, petak", f"UJHR{x}%"),
        ("t_lhc_gen", "SELECT id_kayu, status_lhp, id_lhp_kayu, created_by_lhp FROM t_lhc_pengukuran WHERE id_kayu LIKE %s ORDER BY id_kayu", f"UJG{x}%"),
        ("t_lhc_pengukuran_uji", "SELECT id, status_lhp::text AS status_lhp, id_lhp_kayu, tgl_lhp FROM t_lhc_pengukuran WHERE id=%s", KEADAAN_ASLI["pengukuran"][0]),
        ("t_dr_psdh_ps", "SELECT id_barcode_ref, nomor_elhp, kode_billing_psdh, ntpn_psdh, tanggal_psdh, kode_billing_dr, ntpn_dr, tanggal_dr FROM t_dr_psdh WHERE id_barcode_ref LIKE %s ORDER BY id_barcode_ref", f"BCUJPS{x}%"),
        ("t_penjualan_jl", "SELECT id_kayu, no_skshhk, no_dkb, tanggal_skshhk, pembeli, tujuan_skshhk, volume_jual, keterangan, po_perjanjian, is_bucking, alat_angkut, id_customer, kode_pembeli FROM t_penjualan WHERE no_skshhk=%s ORDER BY id_kayu", f"UJJL-SK-{x}"),
        ("t_lhp_batang_jl", "SELECT id_kayu, status_baris::text AS status_baris FROM t_lhp_batang WHERE id_kayu LIKE %s ORDER BY id_kayu", f"UJJL{x}%"),
        ("t_bucking_jl", "SELECT id_potongan, status::text AS status FROM t_bucking WHERE id_batang_induk LIKE %s ORDER BY id_potongan", f"UJJL{x}%"),
        ("t_lhp_batang_uji", "SELECT id_kayu, id_barcode, status_baris::text AS status_baris, volume_m3 FROM t_lhp_batang WHERE id_kayu LIKE %s ORDER BY id_kayu", f"UJBK{x}%"),
    ]:
        cur.execute(sql, (arg,))
        out[tbl] = [{k: (str(v) if v is not None else None) for k, v in r.items() if k not in ABAIKAN} for r in cur.fetchall()]
    return out


def jejak(c, sejak, ids):
    """user_id milik user yang dibuat skenario diganti penanda (id-nya beda tiap jalur)."""
    cur = c.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
    cur.execute("SELECT tabel, record_id, aksi, data_baru, data_lama, user_id FROM audit_log WHERE id > %s ORDER BY id", (sejak,))
    out = []
    for r in cur.fetchall():
        if r["user_id"] is not None and r["user_id"] == ids.get("id_user"):
            r["user_id"] = "<id_user>"
        if r["tabel"] == "api":
            out.append(("api", r["record_id"], r["aksi"], r["data_baru"], r["user_id"]))
        else:
            lama = {k: v for k, v in (r["data_lama"] or {}).items() if k not in ABAIKAN}
            baru = {k: v for k, v in (r["data_baru"] or {}).items() if k not in ABAIKAN}
            rid = "<id>" if (r["record_id"] or "").isdigit() else r["record_id"]
            out.append((r["tabel"], rid, r["aksi"], lama, baru, r["user_id"]))
    return out


def id_terakhir(c):
    cur = c.cursor()
    cur.execute("SELECT COALESCE(MAX(id), 0) FROM audit_log")
    return cur.fetchone()[0]


def normal(v, x, ids):
    """Akhiran F/R & id hasil insert diganti penanda supaya kedua jalur bisa dibandingkan."""
    v = json.loads(json.dumps(v, ensure_ascii=False, default=str))

    def teks(t):
        t = re.sub(r"/\d+(?=/|$)", "/<id>", t)                       # jalur .../petugas/123
        t = t.replace(f"UJI-{x}-2026", "UJI-X-2026").replace(f"uji-{x.lower()}-2026", "uji-x-2026")
        t = t.replace(f"UJPS{x}", "UJPSX").replace(f"UJPS-LHP-{x}", "UJPS-LHP-X").replace(f"UJPS-SK-{x}", "UJPS-SK-X").replace(f"Uji Pembeli PS {x}", "Uji Pembeli PS X")
        t = t.replace(f"UJJL{x}", "UJJLX").replace(f"ujjl{x.lower()}", "ujjlx").replace(f"UJJL-SK-{x}", "UJJL-SK-X").replace(f"Uji Pembeli JL {x}", "Uji Pembeli JL X")
        t = t.replace(f"UJ{x}", "UJX").replace(f"UK{x}", "UKX").replace(f"TIDAK-ADA-{x}", "TIDAK-ADA-X")
        t = t.replace(f"TAK{x}", "TAKX").replace(f"PB-UJ{x}", "PB-UJX").replace(f"PB-UK{x}", "PB-UKX")
        t = t.replace(f"PO-UJ{x}", "PO-UJX").replace(f"Uji Pembeli {x}", "Uji Pembeli X")
        t = t.replace(f"uji_user_{x.lower()}", "uji_user_x").replace(f"UJI_USER_{x}", "UJI_USER_X")
        t = t.replace(f"Uji User {x}", "Uji User X")
        t = t.replace(f"UJI-LHC-{x}", "UJI-LHC-X").replace(f"BC-UJI-{x}-", "BC-UJI-X-")
        t = t.replace(f"UJG{x}", "UJGX").replace(f"UJBK{x}", "UJBKX").replace(f"UJPN{x}", "UJPNX").replace(f"UJKL{x}", "UJKLX").replace(f"UJTD{x}", "UJTDX").replace(f"UJPG{x}", "UJPGX").replace(f"UJI-PG-{x}", "UJI-PG-X").replace(f"UJBU{x}", "UJBUX").replace(f"UJHR-{x}", "UJHR-X").replace(f"UJHR{x}", "UJHRX").replace(f"UJIND{x}", "UJINDX").replace(f"ujbu{x.lower()}", "ujbux").replace(f"ujkl{x.lower()}", "ujklx").replace(f"UJLH{x}", "UJLHX").replace(f"ujlh{x.lower()}", "ujlhx")
        t = t.replace(f"UJI-STP-{x}", "UJI-STP-X").replace(f"UJI-LHP-{x}", "UJI-LHP-X").replace(f"UJI-SK-{x}", "UJI-SK-X")
        t = re.sub(r"\b(ID:|OLAHAN-)\d+", r"\1<id>", t)         # kunci gabung / kunci detail BA memuat id baris
        t = re.sub(r"\bSM\d{6}\b", "SM<id>", t)       # id_stapel / id_barcode memuat id baris
        for awal in ("Uji Jenis ", "Uji Petugas ", "Uji Kontraktor ", "uji kontraktor ", "UJI KONTRAKTOR "):
            t = t.replace(awal + x, awal + "X")
        return t

    def jalan(o, kunci=None):
        if isinstance(o, dict):
            return {teks(k): jalan(w, k) for k, w in o.items() if k not in ABAIKAN}
        if isinstance(o, list):
            if kunci == "ids" and all(isinstance(w, int) for w in o):
                return ["<id>"] * len(o)      # daftar id baris hasil sequence
            return [jalan(w) for w in o]
        angka = (isinstance(o, int) and not isinstance(o, bool)) or (isinstance(o, str) and o.isdigit())
        if (kunci in ("id", "lhc_id") or (kunci or "").startswith("id_") or (kunci or "").endswith("_id")) and angka:
            return "<id>"                                      # id hasil sequence beda tiap jalur
        if isinstance(o, str):
            return teks(o)
        return o

    return jalan(v)


KEADAAN_ASLI = {}


def simpan_asli(c):
    cur = c.cursor()
    cur.execute("SELECT viewer, operator, admin_role, superadmin FROM m_role_permission WHERE feature_key='lihat_users'")
    KEADAAN_ASLI["izin"] = cur.fetchone()
    cur.execute("SELECT key, value FROM t_app_config")
    KEADAAN_ASLI["config"] = cur.fetchall()
    cur.execute("SELECT * FROM t_daftar_kayu_terima ORDER BY id")
    KEADAAN_ASLI["dok_terima"] = ([d[0] for d in cur.description], cur.fetchall())
    # baris pengukuran LHC yang status LHP-nya akan diubah oleh "void dari pengukuran"
    cur.execute("SELECT id, status_lhp::text, id_lhp_kayu, tgl_lhp FROM t_lhc_pengukuran WHERE status_lhp='SUDAH_LHP' ORDER BY id LIMIT 1")
    KEADAAN_ASLI["pengukuran"] = cur.fetchone()


def kembalikan_asli(c):
    """Matriks izin & t_app_config kembali seperti sebelum skenario (juga di antara jalur F dan R)."""
    cur = c.cursor()
    cur.execute("UPDATE m_role_permission SET viewer=%s, operator=%s, admin_role=%s, superadmin=%s "
                "WHERE feature_key='lihat_users'", KEADAAN_ASLI["izin"])
    pid, st, kayu, tgl = KEADAAN_ASLI["pengukuran"]
    cur.execute("UPDATE t_lhc_pengukuran SET status_lhp=%s, id_lhp_kayu=%s, tgl_lhp=%s WHERE id=%s", (st, kayu, tgl, pid))
    bersih_industri(cur)
    kol, baris_ = KEADAAN_ASLI["dok_terima"]
    cur.execute("DELETE FROM t_daftar_kayu_terima")
    for r in baris_:
        cur.execute(f"INSERT INTO t_daftar_kayu_terima ({','.join(kol)}) VALUES ({','.join(['%s'] * len(kol))})", r)
    cur.execute("DELETE FROM t_app_config")
    for k, v in KEADAAN_ASLI["config"]:
        cur.execute("INSERT INTO t_app_config (key, value) VALUES (%s, %s)", (k, v))


def bersih_industri(cur):
    for sql in [
        "DELETE FROM t_ba_detail WHERE id_ba IN (SELECT id FROM t_berita_acara WHERE no_ba LIKE 'UJIND%-BAO-%')",
        "DELETE FROM t_berita_acara WHERE no_ba LIKE 'UJIND%-BAO-%'",
        "DELETE FROM t_penjualan_olahan WHERE no_dokumen LIKE 'UJIND%' OR keterangan LIKE 'UJIND%'",
        "DELETE FROM t_dkds WHERE no_dkds LIKE 'UJIND%'",
        "DELETE FROM t_produksi WHERE keterangan LIKE 'UJIND%'",
        "DELETE FROM t_mutasi_bahan_tpk WHERE keterangan LIKE 'UJIND%'",
        "DELETE FROM t_penggunaan_kb_dok WHERE tanggal = '2026-12-24'",
    ]:
        cur.execute(sql)


def bersih_antar(c):
    """Data uji yang memengaruhi daftar/rekap global dibuang setelah tiap jalur (Flask lalu Rust)."""
    cur = c.cursor()
    for sql in [
        "DELETE FROM t_dr_psdh WHERE id_barcode_ref LIKE 'BCUJPS%'",
        "DELETE FROM t_penjualan WHERE no_skshhk LIKE 'UJPS-SK-%' OR no_skshhk LIKE 'UJJL-SK-%'",
        "DELETE FROM t_bucking WHERE id_batang_induk LIKE 'UJJL%'",
        "DELETE FROM t_lhp_batang WHERE id_kayu LIKE 'UJPS%' OR id_kayu LIKE 'UJJL%'",
    ]:
        cur.execute(sql)


def bersihkan(c):
    cur = c.cursor()
    bersih_industri(cur)
    for sql in [
        "DELETE FROM t_dr_psdh WHERE id_barcode_ref LIKE 'BCUJPS%'",
        "DELETE FROM t_penjualan WHERE no_skshhk LIKE 'UJPS-SK-%'",
        "DELETE FROM t_lhp_batang WHERE id_kayu LIKE 'UJPS%'",
        "DELETE FROM t_penjualan WHERE no_skshhk LIKE 'UJJL-SK-%'",
        "DELETE FROM t_bucking WHERE id_batang_induk LIKE 'UJJL%'",
        "DELETE FROM t_lhp_batang WHERE id_kayu LIKE 'UJJL%'",
        "DELETE FROM m_blok_rkt WHERE kode_blok = 'UJI-GEN-2026'",
        r"DELETE FROM audit_log WHERE user_id IN (SELECT id FROM m_user WHERE username LIKE 'uji\_user\__')",
        r"DELETE FROM m_user WHERE username LIKE 'uji\_user\__'",
        "DELETE FROM t_lhc WHERE kode_blok IN ('UJI-LHC-F','UJI-LHC-R')",
        "UPDATE t_lhc_pengukuran SET id_lhp_kayu=NULL WHERE id_lhp_kayu LIKE 'UJLH%'",
        "DELETE FROM t_lhp_batang WHERE id_kayu LIKE 'UJLHF%' OR id_kayu LIKE 'UJLHR%'",
        "DELETE FROM t_penarikan_kayu WHERE id_petak LIKE 'UJPN%'",
        "DELETE FROM t_tidak_diukur WHERE id_petak LIKE 'UJTD%'",
        "DELETE FROM t_lhc_pengukuran WHERE id_kayu LIKE 'UJPG%'",
        "DELETE FROM t_laporan_harian WHERE petak LIKE 'UJHR%' OR kode_blok LIKE 'UJHR-%' OR (tanggal='2026-12-23' AND kegiatan='umum')",
        "DELETE FROM t_buku_ukur WHERE id_batang ILIKE 'UJBU%'",
        "DELETE FROM t_lhc_pengukuran WHERE id_kayu LIKE 'UJBU%'",
        "DELETE FROM t_klaim_penarikan WHERE id_kayu LIKE 'UJKL%'",
        "DELETE FROM t_lhp_batang WHERE id_kayu LIKE 'UJKL%'",
        "DELETE FROM t_lhp_batang WHERE id_kayu LIKE 'UJG%'",
        "DELETE FROM t_lhc_pengukuran WHERE id_kayu LIKE 'UJG%'",
        "DELETE FROM t_bucking WHERE id_batang_induk IN ('UJBKF1','UJBKF2','UJBKR1','UJBKR2')",
        "DELETE FROM t_lhp_batang WHERE id_kayu IN ('UJBKF1','UJBKF2','UJBKR1','UJBKR2')",
        "DELETE FROM t_stapel_meter WHERE jenis IN ('UJI-STP-F','UJI-STP-R')",
        "DELETE FROM t_stapel_meter_lhp WHERE no_lhp IN ('UJI-LHP-F','UJI-LHP-R')",
        "DELETE FROM t_penjualan_stapel WHERE no_skshhk IN ('UJI-SK-F','UJI-SK-R')",
        "DELETE FROM m_rencana_operasional WHERE kode_blok LIKE 'UJI-_-2026'",
        "DELETE FROM m_luas_petak WHERE kode_blok LIKE 'UJI-_-2026'",
        "DELETE FROM m_blok_rkt WHERE kode_blok LIKE 'UJI-_-2026%%'",
        "DELETE FROM m_tarif_psdh_dr WHERE kode_jenis IN ('UJF','UJR')",
        "DELETE FROM m_jenis_kayu WHERE kode_jenis IN ('UJF','UJR','UKF','UKR')",
        "DELETE FROM m_tpk WHERE kode_tpk IN ('TPK-UJF','TPK-UJR')",
        "DELETE FROM m_tpn WHERE kode_tpn IN ('TPN-UJF','TPN-UJR')",
        "DELETE FROM m_kontraktor WHERE kode_kontraktor IN ('KTR-UJF','KTR-UJR')",
        "DELETE FROM m_petugas WHERE nama LIKE 'Uji Petugas _'",
        "DELETE FROM m_customer WHERE kode_customer IN ('PB-UJF','PB-UJR','PB-UKF','PB-UKR')",
    ]:
        cur.execute(sql)


def uji_sync(c, gagal):
    """Sinkron global: jalankan Flask, kembalikan keadaan, jalankan Rust, bandingkan."""
    cur = c.cursor()
    sup = token(SUPER)
    # 1) blok/sync: buat satu blok "yatim" di data lapangan
    cur.execute("INSERT INTO m_rencana_operasional(tahun,kode_blok,petak) VALUES(2099,'UJI-SYNC-CO 2098','S1')")
    hasil = []
    for base in (FLASK, RUST):
        hasil.append(minta_json(base, "/api/master/blok/sync", "POST", sup, {}))
        cur.execute("SELECT kode_blok,nama_blok,tahun_rkt,jenis_hutan FROM m_blok_rkt WHERE kode_blok='UJI-SYNC-CO 2098'")
        hasil.append(cur.fetchall())
        # blok dari skenario generate ikut tersinkron; hapus di sela dua run agar keduanya setara
        cur.execute("DELETE FROM m_blok_rkt WHERE kode_blok IN ('UJI-SYNC-CO 2098','UJI-GEN-2026')")
    cur.execute("DELETE FROM m_rencana_operasional WHERE kode_blok='UJI-SYNC-CO 2098'")
    print("     sync blok:", hasil[0][1], hasil[1])
    lapor("sync blok", hasil[0:2], hasil[2:4], gagal)

    # 2) jenis/sync-dari-pengukuran: spesies baru di pengukuran
    cur.execute("SELECT id, jenis, kelompok_jenis FROM t_lhc_pengukuran LIMIT 1")
    pid, jenis_asli, kel_asli = cur.fetchone()
    cur.execute("UPDATE t_lhc_pengukuran SET jenis='Uji Spesies Sync', kelompok_jenis='Meranti' WHERE id=%s", (pid,))
    hasil = []
    for base in (FLASK, RUST):
        hasil.append(minta_json(base, "/api/master/jenis/sync-dari-pengukuran", "POST", sup, {}))
        cur.execute("DELETE FROM m_jenis_kayu WHERE nama_jenis='Uji Spesies Sync'")
    cur.execute("UPDATE t_lhc_pengukuran SET jenis=%s, kelompok_jenis=%s WHERE id=%s", (jenis_asli, kel_asli, pid))
    print("     sync jenis:", hasil[0][1])
    lapor("sync jenis dari pengukuran", hasil[0], hasil[1], gagal)

    # 3) jenis/sync-kelompok: buat baris basi di t_lhp_batang lalu selaraskan
    cur.execute("""SELECT b.id_kayu, b.kelompok_jenis FROM t_lhp_batang b
                   JOIN m_jenis_kayu j ON lower(j.nama_jenis)=lower(b.jenis)
                   WHERE b.kelompok_jenis = j.kelompok LIMIT 3""")
    basi = cur.fetchall()
    hasil = []
    for base in (FLASK, RUST):
        for bid, _ in basi:
            cur.execute("""UPDATE t_lhp_batang SET kelompok_jenis =
                           CASE WHEN kelompok_jenis='RC' THEN 'Meranti' ELSE 'RC' END WHERE id_kayu=%s""", (bid,))
        hasil.append(minta_json(base, "/api/master/jenis/sync-kelompok", "POST", sup, {}))
        hasil.append(minta_json(base, "/api/master/jenis/sync-kelompok", "POST", token(OPERATOR), {}))
    print("     sync kelompok:", hasil[0][1], "|", hasil[1][0])
    lapor("sync kelompok", hasil[0:2], hasil[2:4], gagal)


def uji_rekap(c, gagal):
    """Rekap PO nyata (customer 1, PO 12, +-890 penjualan) dengan rincian blok + perpanjangan dari SQL.

    Menguji pelacakan tahap harga (kontrak awal -> perpanjangan, kelebihan ke tahap terakhir)
    terhadap penjualan sungguhan berurutan tanggal."""
    cur = c.cursor()
    a, b, k = BLOK_UJI
    cur.execute("""INSERT INTO m_customer_po_blok(id_po,kode_blok,volume_meranti_m3,volume_rc_m3,harga_meranti_rp,harga_rc_rp)
                   VALUES (12,%s,300,100,1200,900),(12,%s,200,NULL,NULL,NULL)""", (a, b))
    cur.execute("""INSERT INTO m_customer_perpanjangan(id_customer,id_po,judul,volume_meranti_m3,volume_rc_m3)
                   VALUES (1,12,'Uji Tahap 1',400,60) RETURNING id""")
    pp1 = cur.fetchone()[0]
    cur.execute("""INSERT INTO m_customer_perpanjangan(id_customer,id_po,judul,volume_meranti_m3)
                   VALUES (1,12,'',100) RETURNING id""")
    pp2 = cur.fetchone()[0]
    cur.execute("""INSERT INTO m_customer_perpanjangan_blok(id_perpanjangan,kode_blok,volume_meranti_m3,volume_rc_m3,harga_meranti_rp)
                   VALUES (%s,%s,250,50,1500),(%s,%s,0,10,NULL),(%s,%s,80,NULL,0)""", (pp1, a, pp1, k, pp2, a))
    try:
        tok = token(OPERATOR)
        for path in ("/api/customer/1/rekap_po", "/api/customer/1/po/12/perpanjangan", "/api/customer/1/po/12/blok",
                     "/api/customer/po-alerts?days=400&pct=1"):
            lapor(f"rekap nyata {path}", minta_json(FLASK, path, "GET", tok), minta_json(RUST, path, "GET", tok), gagal)
        _, data = minta_json(RUST, "/api/customer/1/rekap_po", "GET", tok)
        tahap = [t for po in data["per_po"] for bl in po["blok"] for t in bl["tahap_jual"]]
        pem = next(po["pemasukan_blok"] for po in data["per_po"] if po["id"] == 12)
        print(f"     tahap_jual: {len(tahap)} baris, pemasukan_blok PO 12 = {pem}")
    finally:
        cur.execute("DELETE FROM m_customer_perpanjangan WHERE id IN (%s,%s)", (pp1, pp2))
        cur.execute("DELETE FROM m_customer_po_blok WHERE id_po=12")


def lapor(nama, a, b, gagal):
    d = beda(a, b)
    print(("BEDA " if d else "ok   ") + nama + (f"\n     {d}" if d else ""))
    if d:
        gagal.append(nama)


def main():
    pastikan_db_uji()
    c = db()
    bersihkan(c)
    simpan_asli(c)
    gagal = []
    keadaan = {}
    for x, base in (("F", FLASK), ("R", RUST)):
        kembalikan_asli(c)
        awal = id_terakhir(c)
        hasil, ids = jalankan(base, x)
        time.sleep(1.5)   # catat_aktivitas Rust ditulis di latar belakang
        keadaan[x] = {
            "jawaban": normal(hasil, x, ids),
            "baris": normal(baris_akhir(c, x, ids), x, ids),
            "jejak": normal(jejak(c, awal, ids), x, ids),
        }
        bersihkan(c)
    f, r = keadaan["F"], keadaan["R"]
    for (nama, sf, jf), (_, sr, jr) in zip(f["jawaban"], r["jawaban"]):
        if sf == sr == 500:
            jf = jr = "galat server"   # Flask: halaman HTML bawaan, Rust: JSON; yang dibandingkan statusnya
        lapor(f"{nama} [{sf}]", [sf, jf], [sr, jr], gagal)
    for tbl in f["baris"]:
        lapor(f"isi {tbl}", f["baris"][tbl], r["baris"][tbl], gagal)
    lapor(f"audit_log ({len(f['jejak'])} vs {len(r['jejak'])} baris)", f["jejak"], r["jejak"], gagal)
    if len(f["jejak"]) != len(r["jejak"]):
        # tunjukkan baris audit yang tak berpasangan (urutan diabaikan)
        import difflib
        fa = [repr(x)[:220] for x in f["jejak"]]
        ra = [repr(x)[:220] for x in r["jejak"]]
        for d in difflib.unified_diff(fa, ra, "flask", "rust", n=0, lineterm=""):
            if d[:1] in "+-" and not d.startswith(("+++", "---")):
                print("     ", d)
    uji_sync(c, gagal)
    uji_rekap(c, gagal)
    kembalikan_asli(c)
    bersihkan(c)
    total = len(f["jawaban"]) + len(f["baris"]) + 4 + 4
    print(f"\n{total - len(gagal)}/{total} sama")
    sys.exit(1 if gagal else 0)


if __name__ == "__main__":
    main()
