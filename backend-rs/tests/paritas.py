"""Uji paritas Flask vs Rust: endpoint yang sama, token yang sama, JSON dibandingkan.

Hanya permintaan BACA (GET) + permintaan tulis TANPA token (pasti ditolak 401),
jadi aman dijalankan terhadap basis data mana pun.

Prasyarat: Flask di FLASK (bawaan :5000) dan Rust di RUST (bawaan :5001) sedang jalan
dengan JWT_SECRET_KEY yang sama.

    python tests/paritas.py            (dari backend-rs/, .env dibaca dari ../backend/.env)
"""
import datetime
import io
import json
import os
import pathlib
import sys
import urllib.error
import urllib.request
import zipfile

from dotenv import load_dotenv
from flask import Flask
from flask_jwt_extended import JWTManager, create_access_token

load_dotenv(pathlib.Path(__file__).resolve().parents[2] / "backend" / ".env")
FLASK = os.environ.get("PARITAS_FLASK", "http://127.0.0.1:5000")
RUST = os.environ.get("PARITAS_RUST", "http://127.0.0.1:5001")

# Endpoint yang sudah dilayani Rust.
DIPORTING = [
    "/api/master/pembeli",
    "/api/master/blok",
    "/api/master/jenis",
    "/api/master/tarif-psdh",
    "/api/master/tarif-psdh?tahun=2025",
    "/api/master/luas-petak",
    "/api/master/tpk",
    "/api/master/tpn",
    "/api/master/kontraktor",
    "/api/master/dropdown",
    "/api/master/blok-terpakai",
    "/api/master/petugas",
    "/api/master/petugas?jenis=ganisph",
    "/api/master/lhc-petak",
    "/api/master/rencana-operasional",
    "/api/master/rencana-operasional?tahun=2026",
    "/api/dashboard/overview",
    "/api/dashboard/overview?tahun=2026",
    "/api/dashboard/overview?tahun=2025&bulan=7",
    "/api/dashboard/overview?bulan=13&tahun=x",
    "/api/dashboard/alert",
    "/api/dashboard/search?q=a",
    "/api/dashboard/search?q=meranti",
    "/api/dashboard/search?q=K69",
    "/api/dashboard/trend-jual-mingguan",
    "/api/dashboard/trend-jual-mingguan?weeks_back=52",
    "/api/dashboard/trend-jual-mingguan?weeks_back=0",
    "/api/dashboard/trend-jual-mingguan?tahun=2026",
    "/api/dashboard/trend-jual-mingguan?tahun=2025&bulan=12",
    "/api/customer",
    "/api/customer?status=semua",
    "/api/customer?q=berkah&status=",
    "/api/customer/1",
    "/api/customer/99999",
    "/api/customer/1/po",
    "/api/customer/1/rekap_po",
    "/api/customer/5/rekap_po",
    "/api/customer/11/rekap_po",
    "/api/customer/99999/rekap_po",
    "/api/customer/dropdown",
    "/api/customer/po-alerts",
    "/api/customer/po-alerts?days=60&pct=50",
    "/api/customer/1/po/12/perpanjangan",
    "/api/customer/1/po/12/blok",
    "/api/customer/1/po/999/blok",
    "/api/customer/1/lokasi",
    "/api/admin/landing-config",
    "/api/admin/rekap-ttd-signature",
    "/api/admin/permissions",
    "/api/auth/users",
    "/api/auth/online",
    "/api/admin/tables",
    "/api/admin/config/github",
    "/api/lhc",
    "/api/lhc?page=3&per_page=20",
    "/api/lhc?per_page=5&page=0",
    "/api/lhc?per_page=999",
    "/api/lhc?blok=THPB-KUKAR-RKT%202025&kelompok=Meranti",
    "/api/lhc?kel_diam=60%20cm%20Up&sortimen=KB",
    "/api/lhc?sortimen=KBK&q=meranti",
    "/api/lhc?q=%25_%25",
    "/api/lhc/rekap",
    "/api/lhc/rekap?blok=THPB-KUKAR-RKT%202025",
    "/api/lhc/rekap?blok=TIDAK-ADA",
    "/api/lhc/blok-list",
    "/api/stapel-meter",
    "/api/stapel-meter?page=2&per_page=10",
    "/api/stapel-meter?per_page=3&page=0",
    "/api/stapel-meter?per_page=500",
    "/api/stapel-meter?q=meranti",
    "/api/stapel-meter?q=%25_%25",
    "/api/stapel-meter?kelompok=RC",
    "/api/stapel-meter?kelompok=Meranti&bulan=2026-03",
    "/api/stapel-meter?bulan=2099-01",
    "/api/stapel-meter/rekap",
    "/api/stapel-meter/stok-petak",
    "/api/stapel-meter/lhp",
    "/api/stapel-meter/lhp?page=2&per_page=10",
    "/api/stapel-meter/lhp?q=lhp",
    "/api/stapel-meter/lhp?bulan=2026-03",
    "/api/stapel-meter/lhp/summary",
    "/api/stapel-meter/penjualan",
    "/api/stapel-meter/penjualan?page=2&per_page=10",
    "/api/stapel-meter/penjualan?q=po",
    "/api/stapel-meter/penjualan?bulan=2026-03",
    "/api/stapel-meter/penjualan/summary",
    "/api/bucking",
    "/api/bucking?page=2&per_page=10",
    "/api/bucking?per_page=3&page=0",
    "/api/bucking?q=C503",
    "/api/bucking?q=%25_%25",
    "/api/bucking?status=AKTIF",
    "/api/bucking?status=TERJUAL&per_page=20",
    "/api/bucking?induk=C503",
    "/api/bucking?blok=THPB-KUKAR-RKT%202025",
    "/api/bucking?tgl_dari=2026-05-01&tgl_sampai=2026-05-31",
    "/api/bucking/batang/C503",
    "/api/bucking/batang/A2554",
    "/api/bucking/batang/A4438",
    "/api/bucking/batang/A847",
    "/api/bucking/batang/TIDAK-ADA",
    "/api/bucking/rekap",
    "/api/bucking/rekap?bulan=2026-07",
    "/api/bucking/rekap?tgl_dari=2026-05-01",
    "/api/bucking/rekap?tgl_dari=2026-05-01&tgl_sampai=2026-08-31",
    "/api/bucking/stats",
    "/api/lhp",
    "/api/lhp?page=3&per_page=20",
    "/api/lhp?per_page=3&page=0",
    "/api/lhp?per_page=999",
    "/api/lhp?status=semua&per_page=15",
    "/api/lhp?status=terjual",
    "/api/lhp?status=DIBUCKING",
    "/api/lhp?status=",
    "/api/lhp?status=VOID",
    "/api/lhp?q=meranti",
    "/api/lhp?q=A1",
    "/api/lhp?q=%25_%25",
    "/api/lhp?jenis=medang",
    "/api/lhp?kelompok=RC",
    "/api/lhp?blok=THPB-KUKAR-RKT%202025",
    "/api/lhp?kelompok_diameter=30-39%20cm",
    "/api/lhp?kelompok_diameter=10-19%20cm,60%20cm%20Up,ngawur",
    "/api/lhp?kelompok_diameter=ngawur",
    "/api/lhp?tgl_dari=2025-11-01&tgl_sampai=2025-11-30",
    "/api/lhp?sort=volume_m3&dir=desc",
    "/api/lhp?sort=diameter_rata_cm&dir=DESC&per_page=10",
    "/api/lhp?sort=created_at",
    "/api/lhp?sort=drop_table&dir=x",
    "/api/lhp?sort=id_kayu&dir=desc",
    "/api/lhp?sort=jenis&status=semua",
    "/api/lhp/stats",
    "/api/lhp/stats?blok=THPB-KUKAR-RKT%202025",
    "/api/lhp/stats?blok=TIDAK-ADA",
    "/api/lhp/rekap",
    "/api/lhp/rekap?status=AKTIF",
    "/api/lhp/rekap?status=terjual",
    "/api/lhp/rekap?status=semua",
    "/api/lhp/rekap?no_lhp=01%2FITCIKU%2FLHP-KB%2FTHPB.DPd-KUKAR-RKT-2025%2F2025",
    "/api/lhp/rekap?blok=THPB-KUKAR-RKT%202025",
    "/api/lhp/rekap?bulan=2025-11",
    "/api/lhp/rekap?tgl_dari=2025-12-01",
    "/api/lhp/rekap?blok=THPB-KUKAR-RKT%202025&bulan=2025-11&status=semua&no_lhp=01%2FITCIKU%2FLHP-KB%2FTHPB.DPd-KUKAR-RKT-2025%2F2025",
    "/api/lhp/rekap?tgl_dari=2025-11-01&tgl_sampai=2025-11-30",
    "/api/lhp/next-id",
    "/api/lhp/next-id?prefix=a",
    "/api/lhp/next-id?prefix=K",
    "/api/lhp/next-id?prefix=T1.",
    "/api/lhp/next-id?prefix=ZZ",
    "/api/lhp/next-id?prefix=T",
    "/api/lhp/lhc-pending",
    "/api/lhp/lhc-pending?blok=THPB-KUKAR-RKT%202025&petak=P1",
    "/api/lhp/lhc-pending?per_page=5",
    "/api/penarikan/petak-rencana",
    "/api/penarikan/petak-rencana?tahun=2026",
    "/api/penarikan/petak-rencana?tahun=x",
    "/api/penarikan/petak-rencana?kode_blok=THPB-KUKAR-RKT%202026",
    "/api/penarikan/petak-rencana?tahun=2026&kode_blok=THPB-KUKAR-RKT%202026",
    "/api/penarikan/rencana-petak",
    "/api/penarikan/rencana-petak?petak=AAB43A",
    "/api/penarikan/rencana-petak?petak=TIDAK-ADA",
    "/api/penarikan/rencana-petak?petak=AAB43A&tahun=2026&kode_blok=THPB-KUKAR-RKT%202026",
    "/api/penarikan/neraca",
    "/api/penarikan/neraca?tahun=2026",
    "/api/penarikan/neraca?tahun=2025",
    "/api/penarikan/neraca?kode_blok=THPB-KUKAR-RKT%202026",
    "/api/penarikan/neraca?tahun=2025&kode_blok=THPB-KUKAR-RKT%202025",
    "/api/penarikan/neraca?petak=AAB43A,AAB43B",
    "/api/penarikan/neraca?petak=TIDAK-ADA",
    "/api/penarikan/rekap-pengukuran",
    "/api/penarikan/rekap-pengukuran?periode=2026-03",
    "/api/penarikan/rekap-pengukuran?kode_blok=THPB-KUKAR-RKT%202026",
    "/api/penarikan/rekap-pengukuran?petak=A",
    "/api/penarikan/rekap-pengukuran?petak=AAB43A,AAB43B&tgl_dari=2026-01-01&tgl_ke=2026-12-31",
    "/api/penarikan/rekap-pengukuran?tgl_dari=x",
    "/api/pengukuran/rekap",
    "/api/pengukuran/rekap?blok=THPB-KUKAR-RKT%202026",
    "/api/pengukuran/rekap?kelompok=Meranti&kel_diam=30-39%20cm&tpn=-",
    "/api/pengukuran/rekap?tgl_dari=2026-01-01&tgl_sampai=2026-06-30&kontraktor=X",
    "/api/pengukuran/rekap?tpn=TIDAK-ADA",
    "/api/mobile/batang-cache",
    "/api/mobile/beranda",
    "/api/penarikan/klaim/tracking",
    "/api/penarikan/klaim/tracking?tahun=2026",
    "/api/penarikan/klaim/tracking?tahun=2025",
    "/api/penarikan/klaim/tracking?kode_blok=THPB-KUKAR-RKT%202026",
    "/api/penarikan/klaim/tracking?tahun=2025&kode_blok=THPB-KUKAR-RKT-CO%202025",
    "/api/penarikan/klaim/tracking?tahun=abc",
    "/api/penjualan",
    "/api/penjualan?page=2&per_page=20",
    "/api/penjualan?q=a&sort=volume_jual&dir=asc",
    "/api/penjualan?pembeli=itci&tgl_dari=2026-01-01&tgl_ke=2026-12-31",
    "/api/penjualan?tujuan=a",
    "/api/penjualan?sort=hack",
    "/api/penjualan?page=abc",
    "/api/penjualan/stats",
    "/api/penjualan/stok-live",
    "/api/penjualan/skshhk",
    "/api/penjualan/rekap",
    "/api/penjualan/rekap?bulan=2026-05",
    "/api/penjualan/rekap?pembeli=itci&tujuan=a",
    "/api/penjualan/rekap_skshhk",
    "/api/penjualan/rekap_skshhk?bulan=2026-05&kelompok_jenis=RC",
    "/api/penjualan/export",
    "/api/laporan/petugas",
    "/api/laporan/petugas?jenis=pimpinan",
    "/api/laporan/rekap-penjualan/pembeli",
    "/api/laporan/psdh",
    "/api/laporan/psdh?status=Belum&tgl_dari=2026-01-01&tgl_ke=2026-12-31",
    "/api/laporan/psdh?status=Bayar",
    "/api/laporan/psdh/lhp-list",
    "/api/laporan/rekap-bulanan/preview?tahun=2026&bulan=10",
    "/api/laporan/rekap-bulanan/preview?tahun=2025&bulan=12&ttd_id=1",
    "/api/laporan/rekap-bulanan/preview?tahun=1999&bulan=2",
    "/api/laporan/rekap-bulanan/preview?bulan=13",
    "/api/laporan/bap",
    "/api/laporan/bap?limit=3",
    "/api/laporan/bap?pembeli=PT&tgl_dari=2026-01-01&tgl_ke=2026-12-31",
    "/api/laporan/bap/423-BA-27102026",
    "/api/laporan/bap/416-BA-27102026",
    "/api/laporan/bap/tidak-ada",
    "/api/laporan/bap/skshhk-info",
    "/api/laporan/bap/skshhk-info?no_skshhk=TIDAKADA",
    "/api/gis/points",
    "/api/gis/points?blok=THPB&limit=50",
    "/api/gis/layers",
    "/api/gis/petak-geojson",
    "/api/gis/monitoring",
    "/api/gis/monitoring?tahun=2026",
    "/api/gis/monitoring?tahun=abc",
    "/api/laporan/lmkb?tahun=2026&bulan=5",
    "/api/laporan/lmkb?tahun=2026&bulan=10",
    "/api/laporan/lmkb?tahun=2025&bulan=11&tpk=TPK-HTN-KM88",
    "/api/laporan/lmkb?tahun=2025&bulan=12&tpk=TPK-ANT-KM0",
    "/api/laporan/lmkb?tahun=2026&bulan=1&tpk=TPK-HTN-KM41",
    "/api/laporan/lmkb?bulan=13",
    "/api/laporan/lmkb?bulan=x",
    "/api/laporan/lmkb",
    "/api/laporan/sasaran-mutu",
    "/api/laporan/sasaran-mutu?tahun=2026",
    "/api/laporan/sasaran-mutu?tahun=2025",
    "/api/laporan/sasaran-mutu?tahun=1999",
    "/api/laporan/sasaran-mutu?tahun=abc",
    "/api/laporan/sipashut",
    "/api/laporan/sipashut?tahun=2026",
    "/api/laporan/sipashut?tahun=2026&bulan=5",
    "/api/laporan/sipashut?tahun=2025&bulan=12",
    "/api/laporan/sipashut?tahun=1999",
    "/api/laporan/sipashut?bulan=13",
    "/api/laporan/sipashut?bulan=0",
    "/api/laporan/sipashut?tahun=abc",
    "/api/laporan/sipashut/lapor",
    "/api/laporan/sipashut/lapor?kode_blok=X&q=a",
    "/api/laporan/sipashut/rekap-petak",
    "/api/laporan/sipashut/rekap-petak?tahun=2026&bulan=1",
    "/api/laporan/sipashut/rekap-petak?tahun=2025&bulan=11",
    "/api/laporan/sipashut/rekap-petak?tahun=abc",
    "/api/laporan/sipashut/rekap-petak?bulan=13",
    "/api/laporan/sipashut/luas-petak/realisasi",
    "/api/laporan/sipashut/luas-petak/realisasi?kode_blok=X",
    "/api/laporan/sipashut/luas-petak/rekap",
    "/api/laporan/sipashut/luas-petak/rekap?tahun=2026&bulan=1",
    "/api/laporan/sipashut/luas-petak/rekap?tahun=2025&bulan=6",
    "/api/laporan/pemanenan",
    "/api/laporan/pemanenan?tahun=2026",
    "/api/laporan/pemanenan?tahun=2026&bulan=10",
    "/api/laporan/pemanenan?tahun=2025&bulan=11",
    "/api/laporan/pemanenan?bulan=3",
    "/api/laporan/pemanenan?tahun=1999",
    "/api/laporan/pemanenan?tahun=abc",
    "/api/laporan/pemanenan?bulan=13",
    "/api/laporan/pemanenan?bulan=x",
    "/api/laporan/nominal-penjualan",
    "/api/laporan/nominal-penjualan?tahun=2026",
    "/api/laporan/nominal-penjualan?tahun=2026&bulan=10",
    "/api/laporan/nominal-penjualan?tahun=2025&bulan=11",
    "/api/laporan/nominal-penjualan?tahun=1999",
    "/api/laporan/nominal-penjualan?tahun=abc",
    "/api/laporan/nominal-penjualan?tahun=2026&bulan=13",
    "/api/laporan/realisasi-petak",
    "/api/laporan/realisasi-petak?tahun=2026&bulan=10",
    "/api/laporan/realisasi-petak?tahun=2025&bulan=1",
    "/api/laporan/realisasi-petak?tahun=2025&bulan=99",
    "/api/laporan/realisasi-petak?tahun=abc",
    "/api/laporan/psdh/lhp-detail",
    "/api/laporan/psdh/lhp-detail?no_lhp=TIDAK-ADA",
    "/api/laporan/psdh/lhp-detail?no_lhp=01/ITCIKU/LHP-KB/THPB.DPd-KUKAR-RKT-2025/2025",
    "/api/penjualan/rekap-skshhk/export?format=csv&bulan=2026-10",
    "/api/penjualan/rekap_skshhk/export?format=csv",
    "/api/penjualan/export?pembeli=itci",
    "/api/penjualan/cek-stok/TIDAK-ADA",
    "/api/penjualan/999999",
    "/api/industri/summary",
    "/api/industri/summary?tpk=TPK-IND-KM41",
    "/api/industri/summary?tpk=TPKO-KM1",
    "/api/industri/summary?tpk=ngawur",
    "/api/industri/penjualan",
    "/api/industri/penjualan?page=2&per_page=5",
    "/api/industri/penjualan?per_page=999&page=0",
    "/api/industri/penjualan?tpk=TPK-IND-KM41",
    "/api/industri/penjualan?tpk=TPKO-KM1",
    "/api/industri/penjualan?page=x",
    "/api/industri/trend",
    "/api/industri/trend?tpk=TPK-IND-KM41",
    "/api/industri/trend?tpk=TPKO-KM1",
    "/api/industri/tpk-list",
    "/api/industri/petugas-list",
    "/api/industri/petugas",
    "/api/industri/pembeli-list",
    "/api/industri/kontrak-list",
    "/api/industri/kontrak-list?pembeli=PT%20Berkah",
    "/api/industri/kontrak-list?pembeli=tidak-ada",
    "/api/industri/stok-produk",
    "/api/industri/stok-produk?tpk=TPK-IND-KM41",
    "/api/industri/stok-produk?tpk=TPKO-KM1",
    "/api/industri/produksi",
    "/api/industri/produksi?page=2&per_page=5",
    "/api/industri/produksi?jenis=gergajian&tpk=TPK-IND-KM41",
    "/api/industri/produksi?jenis=serpih",
    "/api/industri/produksi?tpk=TPKO-KM1",
    "/api/industri/produksi?tgl_dari=2026-04-01&tgl_ke=2026-07-31",
    "/api/industri/produksi?tgl_dari=bukan&per_page=999",
    "/api/industri/produksi?page=x",
    "/api/industri/produksi/ringkasan",
    "/api/industri/produksi/ringkasan?tpk=TPK-IND-KM41",
    "/api/industri/produksi/ringkasan?tpk=TPKO-KM1",
    "/api/industri/produksi/1",
    "/api/industri/produksi/2",
    "/api/industri/produksi/999999",
    "/api/industri/rekap",
    "/api/industri/rekap?tahun=2026&bulan=5",
    "/api/industri/rekap?tahun=2026&bulan=5&tpk=TPK-IND-KM41",
    "/api/industri/rekap?tahun=2026&bulan=5&tpk=TPKO-KM1",
    "/api/industri/rekap?tahun=2025&bulan=12",
    "/api/industri/rekap?tahun=2026&bulan=1",
    "/api/industri/rekap?tahun=x&bulan=3",
    "/api/industri/rekap?bulan=13",
    "/api/industri/rekap?tgl_dari=2026-04-01&tgl_ke=2026-05-31",
    "/api/industri/rekap?tgl_dari=2026-05-31&tgl_ke=2026-04-01",
    "/api/industri/rekap?tgl_ke=2026-05-31",
    "/api/industri/rekap?tgl_dari=bukan",
    "/api/industri/penggunaan-kb",
    "/api/industri/penggunaan-kb?tanggal=2026-07-09",
    "/api/industri/penggunaan-kb?tanggal=20260709",
    "/api/industri/penggunaan-kb?tanggal=2026-07-09&tpk=TPK-IND-KM41",
    "/api/industri/penggunaan-kb?tanggal=2026-07-09&tpk=TPKO-KM1",
    "/api/industri/penggunaan-kb?tanggal=2025-12-23",
    "/api/industri/penggunaan-kb?tanggal=2026-10-07",
    "/api/industri/penggunaan-kb?tanggal=bukan",
    "/api/industri/penggunaan-kb/tersimpan",
    "/api/industri/penggunaan-kb/tersimpan?tpk=TPK-IND-KM41",
    "/api/industri/kayu-diterima",
    "/api/industri/kayu-diterima?no_skshhk=KB.C.6477710",
    "/api/industri/kayu-diterima?no_skshhk=KB.C.6477727",
    "/api/industri/kayu-diterima?no_skshhk=KB.C.6836349",
    "/api/industri/kayu-diterima?no_skshhk=TIDAK-ADA",
    "/api/industri/bahan-baku/mutasi",
    "/api/industri/penjualan-olahan/ringkasan",
    "/api/industri/penjualan-olahan/ringkasan?tpk=TPK-IND-KM41",
    "/api/industri/penjualan-olahan/ringkasan?tpk=TPKO-KM1",
    "/api/industri/penjualan-olahan",
    "/api/industri/penjualan-olahan?page=2&per_page=5",
    "/api/industri/penjualan-olahan?jenis=gergajian",
    "/api/industri/penjualan-olahan?jenis=serpih",
    "/api/industri/penjualan-olahan?tpk=TPKO-KM1",
    "/api/industri/penjualan-olahan?tgl_dari=2026-07-01&tgl_ke=2026-08-31",
    "/api/industri/penjualan-olahan?tgl_dari=bukan",
    "/api/industri/penjualan-olahan?page=x",
    "/api/industri/penjualan-olahan/2",
    "/api/industri/penjualan-olahan/4",
    "/api/industri/penjualan-olahan/5",
    "/api/industri/penjualan-olahan/17",
    "/api/industri/penjualan-olahan/999999",
    "/api/industri/dkds",
    "/api/industri/dkds?tahun=2026",
    "/api/industri/dkds?tahun=2026&bulan=8",
    "/api/industri/dkds?tahun=2025",
    "/api/industri/dkds?tpk=TPK-IND-KM41",
    "/api/industri/dkds?tpk=TPKO-KM1",
    "/api/industri/dkds?tahun=abc",
    "/api/industri/dkds/stok",
    "/api/industri/dkds/stok?tpk=TPKO-KM1",
    "/api/industri/dkds/stok?tpk=TPK-IND-KM41",
    "/api/industri/dkds/2",
    "/api/industri/dkds/999999",
    "/api/industri/mutasi-olahan",
    "/api/industri/mutasi-olahan?tahun=2026&bulan=8",
    "/api/industri/mutasi-olahan?tahun=2026&bulan=1&tpk=TPKO-KM1",
    "/api/industri/mutasi-olahan?tahun=2026&bulan=12&tpk=TPK-IND-KM41",
    "/api/industri/mutasi-olahan?tahun=2026&bulan=99",
    "/api/industri/mutasi-olahan?tahun=x",
    "/api/industri/bap-olahan",
    "/api/industri/bap-olahan?tpk=TPK-IND-KM41",
    "/api/industri/bap-olahan?tpk=TPKO-KM1",
    "/api/industri/bap-olahan/penjualan-tersedia",
    "/api/industri/bap-olahan/penjualan-tersedia?tpk=TPK-IND-KM41",
    "/api/industri/bap-olahan/08-BAO-01102026",
    "/api/industri/bap-olahan/09-BAO-08102026",
    "/api/industri/bap-olahan/TIDAK-ADA",
    "/api/laporan-harian",
    "/api/laporan-harian?tgl_dari=2025-01-01&tgl_ke=2026-12-31",
    "/api/laporan-harian?tgl_dari=2025-11-01&tgl_ke=2025-11-30&kode_blok=THPB-KUKAR-RKT-CO%202025",
    "/api/laporan-harian?tgl_dari=2026-01-01&tgl_ke=2026-06-30",
    "/api/laporan-harian?tgl_dari=2025-01-01T10:00&tgl_ke=2026-12-31T23:59",
    "/api/penarikan/rekap-pengukuran?periode=TIDAK-ADA",
    "/api/penarikan/neraca?tahun=x",
    "/api/lhp/stok",
    "/api/lhp/stok?blok=THPB-KUKAR-RKT%202025",
    "/api/lhp/stok?kelompok=RC",
    "/api/lhp/stok?kelompok=Meranti&blok=THPB-KUKAR-RKT%202025",
    "/api/lhp/stok?kelompok_diameter=30-39%20cm,60%20cm%20Up",
    "/api/lhp/stok?kelompok_diameter=ngawur",
    "/api/lhp/stok?bulan=2025-11",
    "/api/lhp/stok?tgl_dari=2025-12-01&tgl_sampai=2026-03-31",
    "/api/lhp/stok?tgl_dari=2025-11-01&tgl_sampai=2025-11-30&kelompok=Meranti",
    "/api/lhp/stok?no_lhp=01%2FITCIKU%2FLHP-KB%2FTHPB.DPd-KUKAR-RKT-2025%2F2025",
    "/api/lhp/stok?page_b=3&page_p=2",
    "/api/lhp/stok?page_b=0&page_p=-4",
    "/api/lhp/stok?page_b=x",
    "/api/lhp/stok?blok=TIDAK-ADA",
    "/api/lhp/K111",
    "/api/lhp/k111",
    "/api/lhp/T122",
    "/api/lhp/A1",
    "/api/lhp/T1.A",
    "/api/lhp/TIDAK-ADA",
]
# Butuh izin lihat_audit -> diuji dengan akun superadmin.
DIPORTING_SUPER = [
    "/api/audit",
    "/api/audit?page=2&per_page=7",
    "/api/audit?tabel=m_blok_rkt&aksi=UPDATE",
    "/api/audit?q=uji&tgl_dari=2026-10-01&tgl_sampai=2026-12-31",
    "/api/audit?user_id=7&page=x",
    "/api/audit/1",
    "/api/audit/999999999",
    "/api/audit/tables",
    "/api/audit/stats",
    "/api/audit/riwayat?tabel=m_blok_rkt&record_id=UJI-F-2026",
    "/api/audit/riwayat?tabel=t_lhp_batang&record_id=K699",
    "/api/audit/riwayat?tabel=x_rahasia&record_id=1",
    "/api/audit/riwayat?tabel=t_lhc",
    "/api/auth/users",
    "/api/auth/online",
    "/api/admin/tables",
    "/api/admin/permissions",
    "/api/admin/config/github",
]
# Harus diteruskan Rust ke Flask apa adanya.
DITERUSKAN = ["/api/version", "/api/lhc/template", "/api/stapel-meter/template", "/api/bucking/template", "/api/lhp/template", "/api/master/tarif-psdh/template", "/api/audit/export",
              "/api/dashboard/trend-jual-mingguan/download?tahun=2026"]


def token(role, identitas="0"):
    app = Flask(__name__)
    app.config.update(JWT_SECRET_KEY=os.environ["JWT_SECRET_KEY"])
    JWTManager(app)
    with app.app_context():
        # identitas 0 = bukan akun nyata (cukup untuk membaca); uji tulis memakai id akun DB uji
        # iat/nbf dimundurkan: jam Windows bisa lebih maju beberapa detik dari jam container Podman
        # ("The token is not yet valid (iat)"). Claim tambahan menimpa iat/nbf bawaan.
        lalu = int(datetime.datetime.now(datetime.timezone.utc).timestamp()) - 300
        return create_access_token(identity=identitas, expires_delta=datetime.timedelta(minutes=30),
                                   additional_claims={"username": "paritas", "nama": "Uji Paritas",
                                                      "role": role, "iat": lalu, "nbf": lalu})


def minta(base, path, method="GET", tok=None):
    req = urllib.request.Request(base + path, method=method,
                                 data=b"{}" if method != "GET" else None)
    if tok:
        req.add_header("Authorization", f"Bearer {tok}")
    if method != "GET":
        req.add_header("Content-Type", "application/json")
    try:
        with urllib.request.urlopen(req, timeout=120) as r:
            return r.status, r.headers.get("Content-Type", ""), r.read()
    except urllib.error.HTTPError as e:
        return e.code, e.headers.get("Content-Type", ""), e.read()


def minta_json(base, path, method="GET", tok=None, badan=None):
    """(status, JSON hasil parse | teks) dengan badan JSON opsional."""
    data = json.dumps(badan).encode() if badan is not None else (b"{}" if method != "GET" else None)
    req = urllib.request.Request(base + path, method=method, data=data)
    if tok:
        req.add_header("Authorization", f"Bearer {tok}")
    if data is not None:
        req.add_header("Content-Type", "application/json")
    try:
        with urllib.request.urlopen(req, timeout=120) as r:
            status, b = r.status, r.read()
    except urllib.error.HTTPError as e:
        status, b = e.code, e.read()
    try:
        return status, json.loads(b)
    except ValueError:
        return status, b.decode("utf-8", "replace")[:200]


def beda(a, b, jalur="$"):
    """Lokasi perbedaan pertama, atau None bila sama."""
    if type(a) is not type(b):
        # 1 vs 1.0: Python memisahkan int/float, JSON tidak
        if isinstance(a, (int, float)) and isinstance(b, (int, float)) and a == b:
            return None
        return f"{jalur}: tipe {type(a).__name__} {a!r:.80} vs {type(b).__name__} {b!r:.80}"
    if isinstance(a, dict):
        for k in sorted(set(a) | set(b)):
            if k not in a or k not in b:
                return f"{jalur}.{k}: hanya ada di {'Flask' if k in a else 'Rust'}"
            d = beda(a[k], b[k], f"{jalur}.{k}")
            if d:
                return d
        return None
    if isinstance(a, list):
        if len(a) != len(b):
            return f"{jalur}: panjang {len(a)} vs {len(b)}"
        for i, (x, y) in enumerate(zip(a, b)):
            d = beda(x, y, f"{jalur}[{i}]")
            if d:
                return d
        return None
    return None if a == b else f"{jalur}: {a!r:.80} vs {b!r:.80}"


def isi_zip(b):
    """Isi xlsx/docx tanpa docProps/core.xml (memuat cap waktu pembuatan)."""
    with zipfile.ZipFile(io.BytesIO(b)) as z:
        return {n: z.read(n) for n in z.namelist() if n != "docProps/core.xml"}


def bandingkan(path, method="GET", tok=None, json_saja=True):
    sf, tf, bf = minta(FLASK, path, method, tok)
    sr, tr, br = minta(RUST, path, method, tok)
    if sf != sr:
        return f"status {sf} vs {sr}"
    # 500 = galat server: Flask halaman HTML bawaan, Rust JSON. Yang dibandingkan hanya statusnya.
    if sf == 500:
        return None
    if json_saja or "json" in tf:
        try:
            d = beda(json.loads(bf), json.loads(br))
        except ValueError:
            d = None if bf == br else "badan bukan JSON dan berbeda"
        return d and f"[{sf}] {d}"
    if bf == br:
        return None
    if tf != tr:
        return f"Content-Type {tf} vs {tr}"
    if bf[:2] == b"PK" and br[:2] == b"PK" and isi_zip(bf) == isi_zip(br):
        return None
    return f"badan berbeda ({len(bf)} vs {len(br)} byte)"


def main():
    viewer, industri, sup = token("viewer"), token("industri"), token("superadmin", "1")
    kasus = (
        [(f"GET {p}", lambda p=p: bandingkan(p, tok=viewer)) for p in DIPORTING]
        + [(f"GET {p} (superadmin)", lambda p=p: bandingkan(p, tok=sup)) for p in DIPORTING_SUPER]
        + [("GET /api/audit (viewer)", lambda: bandingkan("/api/audit", tok=viewer))]
        + [(f"GET {p} (industri)", lambda p=p: bandingkan(p, tok=industri)) for p in DIPORTING[:2]]
        + [(f"GET {p} (tanpa token)", lambda p=p: bandingkan(p)) for p in DIPORTING[:2]]
        + [(f"GET {p} [teruskan]", lambda p=p: bandingkan(p, tok=viewer, json_saja=False)) for p in DITERUSKAN]
        # metode belum diporting -> diteruskan; tanpa token Flask menolak 401 (tak menulis apa pun)
        + [("POST /api/master/blok [teruskan, tanpa token]", lambda: bandingkan("/api/master/blok", "POST"))]
        + [("POST /api/admin/query [teruskan, tanpa token]", lambda: bandingkan("/api/admin/query", "POST"))]
    )
    gagal = 0
    for nama, f in kasus:
        hasil = f()
        print(("BEDA " if hasil else "ok   ") + nama + (f"\n     {hasil}" if hasil else ""))
        gagal += bool(hasil)
    print(f"\n{len(kasus) - gagal}/{len(kasus)} sama")
    sys.exit(1 if gagal else 0)


if __name__ == "__main__":
    main()
