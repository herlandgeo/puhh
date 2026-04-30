#!/usr/bin/env python3
"""
migrate_sqlite_to_postgres.py
Migrasi data dari sipuhh.db (SQLite) ke PostgreSQL SIPUHH v2.

Cara pakai:
    python scripts/migrate_sqlite_to_postgres.py \
        --sqlite /path/to/sipuhh.db \
        --pg "postgresql://sipuhh_user:password@localhost:5432/sipuhh"

Atau set environment variable DATABASE_URL dan jalankan tanpa --pg.
"""

import argparse
import sqlite3
import sys
import os
from datetime import datetime

try:
    import psycopg2
    import psycopg2.extras
except ImportError:
    print("ERROR: psycopg2 belum terinstall. Jalankan: pip install psycopg2-binary")
    sys.exit(1)

# ── Konfigurasi mapping blok ──────────────────────────────
BLOK_MAP = {
    "THPB-KUKAR-RKT 2024":    "THPB-KUKAR-RKT-2024",
    "THPB-KUKAR-RKT 2025":    "THPB-KUKAR-RKT-2025",
    "THPB-KUKAR-RKT-CO 2024": "THPB-KUKAR-RKT-CO-2024",
    "TPTJ-KUKAR-RKT 2024":    "TPTJ-KUKAR-RKT-2024",
}

PEMBELI_MAP = {
    "CV. Berkah Taka Jaya":          "PB-001",
    "Cipto Utomo":                   "PB-002",
    "H.M Burhanuddin/Ramadani":      "PB-003",
    "IUI PT. ITCI Kartika Utama":    "PB-004",
    "Muhammad Burhanuddin":          "PB-005",
    "PT. Lubrisindo Jaya Gemilang":  "PB-006",
    "UD. Asna Setya":                "PB-007",
}

# ── Helpers ───────────────────────────────────────────────
def sqlite_rows(conn, sql, params=()):
    cur = conn.cursor()
    cur.execute(sql, params)
    cols = [d[0] for d in cur.description]
    return [dict(zip(cols, row)) for row in cur.fetchall()]

def ts(val):
    """Normalisasi timestamp ke format PostgreSQL."""
    if not val:
        return datetime.now().isoformat()
    return val

def log(msg):
    print(f"[{datetime.now().strftime('%H:%M:%S')}] {msg}")

# ════════════════════════════════════════════════════════
# MIGRASI
# ════════════════════════════════════════════════════════

def migrasi_lhp(sq, pg_cur):
    log("Migrasi t_lhp_batang...")
    rows = sqlite_rows(sq, """
        SELECT id_kayu, id_barcode, tahun_produksi, blok, tahun_rkt,
               tpk_hutan, no_urut, petak, jenis, kelompok_jenis,
               no_pohon, panjang_m, diameter_pangkal_cm, diameter_ujung_cm,
               diameter_rata_cm, volume_m3, gr, pct_gr, vol_gr,
               keterangan, sortimen, kontraktor, status_baris,
               no_skshhk_asal, tpk_tujuan, created_at, updated_at
        FROM t_lhp_batang
        WHERE status_baris IN ('AKTIF','TERJUAL')
        ORDER BY id_kayu
    """)

    inserted = 0
    skipped  = 0
    errors   = []

    for r in rows:
        kode_blok = BLOK_MAP.get(r["blok"], r["blok"])
        status    = r["status_baris"] if r["status_baris"] in ("AKTIF","TERJUAL","VOID") else "AKTIF"

        try:
            pg_cur.execute("""
                INSERT INTO t_lhp_batang (
                    id_kayu, id_barcode, tahun_produksi, kode_blok, tahun_rkt,
                    tpk_hutan, no_urut, petak, jenis, kelompok_jenis,
                    no_pohon, panjang_m, diameter_pangkal_cm, diameter_ujung_cm,
                    diameter_rata_cm, volume_m3, gr, pct_gr, vol_gr,
                    keterangan, sortimen, kontraktor, status_baris,
                    no_skshhk_asal, tpk_tujuan, created_at, updated_at
                ) VALUES (
                    %s,%s,%s,%s,%s, %s,%s,%s,%s,%s,
                    %s,%s,%s,%s, %s,%s,%s,%s,%s,
                    %s,%s,%s,%s, %s,%s,%s,%s
                )
                ON CONFLICT (id_kayu) DO NOTHING
            """, (
                r["id_kayu"], r.get("id_barcode"), r.get("tahun_produksi"),
                kode_blok, r.get("tahun_rkt"),
                r.get("tpk_hutan"), r.get("no_urut"), r.get("petak"),
                r["jenis"], r["kelompok_jenis"],
                r.get("no_pohon"),
                float(r["panjang_m"] or 0),
                float(r.get("diameter_pangkal_cm") or 0),
                float(r.get("diameter_ujung_cm") or 0),
                float(r["diameter_rata_cm"] or 0),
                float(r["volume_m3"] or 0),
                float(r.get("gr") or 0),
                float(r.get("pct_gr") or 0),
                float(r.get("vol_gr") or 0),
                r.get("keterangan"),
                r.get("sortimen", "KB"),
                r.get("kontraktor"),
                status,
                r.get("no_skshhk_asal"),
                r.get("tpk_tujuan"),
                ts(r.get("created_at")),
                ts(r.get("updated_at")),
            ))
            inserted += 1
        except Exception as e:
            errors.append({"id_kayu": r["id_kayu"], "error": str(e)})
            skipped += 1

    log(f"  LHP: {inserted} inserted, {skipped} skipped, {len(errors)} errors")
    if errors[:3]:
        for e in errors[:3]: log(f"    ERROR: {e}")
    return inserted


def migrasi_penjualan(sq, pg_cur):
    log("Migrasi t_penjualan...")
    rows = sqlite_rows(sq, """
        SELECT id, id_kayu, id_kayu_bucking, no_skshhk, no_dkb,
               tanggal_skshhk, pembeli, tujuan_skshhk,
               keterangan, po_perjanjian, created_at, volume_jual, is_bucking
        FROM t_penjualan
        ORDER BY id
    """)

    inserted = 0
    skipped  = 0

    for r in rows:
        kode_pembeli = PEMBELI_MAP.get(r.get("pembeli",""), None)
        tgl = r.get("tanggal_skshhk")
        # Normalisasi format tanggal
        if tgl and len(str(tgl)) == 8 and str(tgl).isdigit():
            tgl = f"{tgl[:4]}-{tgl[4:6]}-{tgl[6:8]}"
        elif tgl and len(str(tgl)) > 10:
            tgl = str(tgl)[:10]

        try:
            pg_cur.execute("""
                INSERT INTO t_penjualan (
                    id_kayu, id_kayu_bucking, no_skshhk, no_dkb,
                    tanggal_skshhk, kode_pembeli, pembeli, tujuan_skshhk,
                    volume_jual, is_bucking, keterangan, po_perjanjian, created_at
                ) VALUES (%s,%s,%s,%s, %s,%s,%s,%s, %s,%s,%s,%s,%s)
                ON CONFLICT (id_kayu, is_bucking) DO NOTHING
            """, (
                r["id_kayu"], r.get("id_kayu_bucking"),
                r.get("no_skshhk"), r.get("no_dkb"),
                tgl, kode_pembeli, r.get("pembeli"),
                r.get("tujuan_skshhk"),
                float(r.get("volume_jual") or 0),
                bool(r.get("is_bucking", 0)),
                r.get("keterangan"), r.get("po_perjanjian"),
                ts(r.get("created_at")),
            ))
            inserted += 1
        except Exception as e:
            skipped += 1

    log(f"  Penjualan: {inserted} inserted, {skipped} skipped")
    return inserted


def migrasi_lhc(sq, pg_cur):
    log("Migrasi t_lhc...")
    try:
        rows = sqlite_rows(sq, "SELECT * FROM t_lhc ORDER BY id")
    except:
        log("  t_lhc tidak ada di SQLite, skip.")
        return 0

    inserted = 0
    for r in rows:
        try:
            pg_cur.execute("""
                INSERT INTO t_lhc (no_pohon, kode_blok, petak, jenis,
                    kelompok_jenis, diameter_cm, tinggi_m, volume_m3,
                    kelompok_diameter, keterangan, created_at)
                VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
            """, (
                r.get("no_pohon"), BLOK_MAP.get(r.get("blok",""), r.get("blok","")),
                r.get("petak"), r.get("jenis"), r.get("kelompok_jenis"),
                float(r.get("diameter_cm") or r.get("diameter_rata_cm") or 0),
                float(r.get("tinggi_m") or 0),
                float(r.get("volume_m3") or 0),
                r.get("kelompok_diameter"),
                r.get("keterangan"),
                ts(r.get("created_at")),
            ))
            inserted += 1
        except:
            pass
    log(f"  LHC: {inserted} inserted")
    return inserted


def migrasi_scan_log(sq, pg_cur):
    log("Migrasi t_scan_log...")
    try:
        rows = sqlite_rows(sq, "SELECT * FROM t_scan_log ORDER BY id")
    except:
        log("  t_scan_log tidak ada, skip.")
        return 0

    inserted = 0
    for r in rows:
        aksi = r.get("aksi","CEK").upper()
        if aksi not in ("MASUK","KELUAR","CEK"):
            aksi = "CEK"
        try:
            pg_cur.execute("""
                INSERT INTO t_scan_log (id_kayu, aksi, kode_tpk, no_skshhk,
                    petugas, keterangan, wa_sent, scan_at, created_at)
                VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s)
            """, (
                r["id_kayu"], aksi,
                r.get("kode_tpk", "TPK-ANT-KM88"),
                r.get("no_skshhk"), r.get("petugas"),
                r.get("keterangan"), bool(r.get("wa_sent",0)),
                ts(r.get("scan_at")), ts(r.get("created_at")),
            ))
            inserted += 1
        except:
            pass
    log(f"  Scan log: {inserted} inserted")
    return inserted


def update_status_terjual(pg_cur):
    """Update status_baris → TERJUAL untuk batang yang sudah ada di t_penjualan."""
    log("Update status batang terjual...")
    pg_cur.execute("""
        UPDATE t_lhp_batang l
        SET    status_baris = 'TERJUAL'
        WHERE  EXISTS (
            SELECT 1 FROM t_penjualan p
            WHERE p.id_kayu = l.id_kayu AND p.is_bucking = FALSE
        )
        AND l.status_baris = 'AKTIF'
    """)
    log(f"  {pg_cur.rowcount} batang diupdate ke TERJUAL")


def verifikasi(pg_cur):
    log("\n── VERIFIKASI ──────────────────────────────────────")
    for tabel, col in [
        ("t_lhp_batang","id_kayu"), ("t_penjualan","id"),
        ("t_lhc","id"), ("t_scan_log","id")
    ]:
        pg_cur.execute(f"SELECT COUNT(*) FROM {tabel}")
        n = pg_cur.fetchone()[0]
        log(f"  {tabel}: {n:,} baris")

    pg_cur.execute("""
        SELECT status_baris, COUNT(*), ROUND(SUM(volume_m3)::numeric,2)
        FROM t_lhp_batang GROUP BY status_baris
    """)
    log("\n  Stok LHP:")
    for row in pg_cur.fetchall():
        log(f"    {row[0]}: {row[1]:,} batang / {row[2]} m³")


# ════════════════════════════════════════════════════════
# MAIN
# ════════════════════════════════════════════════════════

def main():
    parser = argparse.ArgumentParser(description="Migrasi SQLite → PostgreSQL SIPUHH")
    parser.add_argument("--sqlite", default="/home/claude/sipuhh_app/sipuhh.db",
                        help="Path ke sipuhh.db")
    parser.add_argument("--pg", default=os.getenv("DATABASE_URL",""),
                        help="PostgreSQL connection string")
    args = parser.parse_args()

    if not args.pg:
        print("ERROR: Isi --pg atau set DATABASE_URL")
        sys.exit(1)

    if not os.path.exists(args.sqlite):
        print(f"ERROR: File SQLite tidak ditemukan: {args.sqlite}")
        sys.exit(1)

    log(f"SQLite  : {args.sqlite}")
    log(f"Postgres: {args.pg[:40]}...")
    log("")

    sq = sqlite3.connect(args.sqlite)
    sq.row_factory = sqlite3.Row

    try:
        pg = psycopg2.connect(args.pg)
        pg.autocommit = False
        pg_cur = pg.cursor()

        log("Koneksi PostgreSQL OK\n")

        # Jalankan migrasi dalam satu transaksi
        migrasi_lhp(sq, pg_cur)
        migrasi_penjualan(sq, pg_cur)
        migrasi_lhc(sq, pg_cur)
        migrasi_scan_log(sq, pg_cur)
        update_status_terjual(pg_cur)

        pg.commit()
        log("\n✓ Commit berhasil!")
        verifikasi(pg_cur)

    except Exception as e:
        if 'pg' in dir():
            pg.rollback()
        log(f"\n✗ ERROR — rollback: {e}")
        import traceback; traceback.print_exc()
        sys.exit(1)
    finally:
        sq.close()
        if 'pg' in dir():
            pg.close()

    log("\n✓ Migrasi selesai!")


if __name__ == "__main__":
    main()
