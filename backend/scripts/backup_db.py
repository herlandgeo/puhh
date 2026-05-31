#!/usr/bin/env python3
"""
backup_db.py — Backup PostgreSQL terjadwal (pg_dump → gzip → rotasi).

Dijalankan DI DALAM container (pg_dump + DATABASE_URL tersedia di sana):
    docker exec sipuhh_backend python scripts/backup_db.py

Env:
    DATABASE_URL   wajib (Supabase pooler, sslmode require)
    BACKUP_DIR     direktori output (default /backup) — mount ke host agar persist
    BACKUP_KEEP    jumlah file disimpan, sisanya dirotasi (default 14, 0 = simpan semua)

Output: BACKUP_DIR/sipuhh_YYYYMMDD_HHMMSS.sql.gz (plain SQL, restore via psql).
Exit: 0 sukses · 1 gagal dump · 2 konfigurasi kurang.
"""
import os
import sys
import gzip
import glob
import logging
import datetime
import subprocess
from urllib.parse import urlparse, unquote

try:
    from dotenv import load_dotenv
    load_dotenv()
except Exception:
    pass

BACKUP_DIR = os.environ.get("BACKUP_DIR", "/backup")
KEEP       = int(os.environ.get("BACKUP_KEEP", "14"))
DB_URL     = os.environ.get("DATABASE_URL", "")

logging.basicConfig(level=logging.INFO,
                    format="%(asctime)s %(levelname)s [backup] %(message)s")
log = logging.getLogger("backup")


def rotate():
    """Sisakan KEEP file terbaru, hapus selebihnya (nama berisi timestamp = urut)."""
    if KEEP <= 0:
        return
    files = sorted(glob.glob(os.path.join(BACKUP_DIR, "sipuhh_*.sql.gz")))
    for f in files[:-KEEP]:
        try:
            os.remove(f)
            log.info("rotasi: hapus %s", os.path.basename(f))
        except OSError as e:
            log.warning("gagal hapus %s: %s", f, e)


def main():
    if not DB_URL:
        log.error("DATABASE_URL kosong — set di .env")
        return 2

    os.makedirs(BACKUP_DIR, exist_ok=True)
    p   = urlparse(DB_URL)
    ts  = datetime.datetime.now().strftime("%Y%m%d_%H%M%S")
    out = os.path.join(BACKUP_DIR, f"sipuhh_{ts}.sql.gz")

    env = os.environ.copy()
    env["PGPASSWORD"] = unquote(p.password or "")
    env["PGSSLMODE"]  = "require"
    args = [
        "pg_dump",
        f"--host={p.hostname}",
        f"--port={p.port or 5432}",
        f"--username={unquote(p.username or '')}",
        f"--dbname={p.path.lstrip('/')}",
        "--no-password",
        "--no-owner",
        "--no-privileges",
    ]

    log.info("mulai pg_dump → %s", out)
    try:
        with gzip.open(out, "wb") as gz:
            proc = subprocess.Popen(args, stdout=subprocess.PIPE,
                                    stderr=subprocess.PIPE, env=env)
            for chunk in iter(lambda: proc.stdout.read(65536), b""):
                gz.write(chunk)
            proc.stdout.close()
            err = proc.stderr.read().decode(errors="replace")
            rc  = proc.wait()
    except Exception as e:
        log.error("backup error: %s", e)
        _cleanup(out)
        return 1

    if rc != 0:
        log.error("pg_dump gagal (rc=%s): %s", rc, err.strip()[:500])
        _cleanup(out)
        return 1

    size = os.path.getsize(out) if os.path.exists(out) else 0
    if size < 200:  # sanity: dump kosong/korup
        log.error("dump terlalu kecil (%s byte) — dianggap gagal", size)
        _cleanup(out)
        return 1

    log.info("sukses %s (%.1f KB)", os.path.basename(out), size / 1024)
    rotate()
    return 0


def _cleanup(path):
    try:
        if os.path.exists(path):
            os.remove(path)
    except OSError:
        pass


if __name__ == "__main__":
    sys.exit(main())
