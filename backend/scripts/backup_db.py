#!/usr/bin/env python3
"""
backup_db.py — Backup PostgreSQL terjadwal (pg_dump → gzip → rotasi).

Dijalankan langsung (Windows: lewat scripts/backup_db.ps1) atau di dalam container.

Env:
    DATABASE_URL   wajib (Supabase pooler, sslmode require)
    BACKUP_DIR     direktori output (default /backup) — mount ke host agar persist
    PG_DUMP        jalur pg_dump bila tidak ada di PATH (Windows: dicari di Program Files)
    BACKUP_KEEP    jumlah file disimpan, sisanya dirotasi (default 14, 0 = simpan semua)

Output: BACKUP_DIR/sipuhh_YYYYMMDD_HHMMSS.sql.gz (plain SQL, restore via psql).
Exit: 0 sukses · 1 gagal dump · 2 konfigurasi kurang.
"""
import os
import sys
import gzip
import glob
import re
import shutil
import logging
import datetime
import subprocess
from urllib.parse import parse_qs, urlparse, unquote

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


def cari_pg_dump():
    """PG_DUMP → PATH → versi terbaru di Program Files (Task Scheduler tak punya PATH PostgreSQL)."""
    ada = os.environ.get("PG_DUMP") or shutil.which("pg_dump")
    if ada:
        return ada
    pola = os.path.join(os.environ.get("ProgramFiles", ""), "PostgreSQL", "*", "bin", "pg_dump.exe")
    versi = lambda f: int((re.search(r"PostgreSQL.(\d+)", f) or [0, 0])[1])
    return max(glob.glob(pola), key=versi, default=None)


def main():
    if not DB_URL:
        log.error("DATABASE_URL kosong — set di .env")
        return 2

    pg_dump = cari_pg_dump()
    if not pg_dump:
        log.error("pg_dump tidak ditemukan — pasang PostgreSQL atau isi PG_DUMP")
        return 2

    os.makedirs(BACKUP_DIR, exist_ok=True)
    p   = urlparse(DB_URL)
    ts  = datetime.datetime.now().strftime("%Y%m%d_%H%M%S")
    jadi = os.path.join(BACKUP_DIR, f"sipuhh_{ts}.sql.gz")
    out = jadi + ".part"  # nama akhir hanya untuk dump yang lengkap

    env = os.environ.copy()
    env["PGPASSWORD"] = unquote(p.password or "")
    env["PGSSLMODE"]  = parse_qs(p.query).get("sslmode", ["require"])[0]  # dari URL; bawaan wajib SSL
    args = [
        pg_dump,
        f"--host={p.hostname}",
        f"--port={p.port or 5432}",
        f"--username={unquote(p.username or '')}",
        f"--dbname={p.path.lstrip('/')}",
        "--no-password",
        "--no-owner",
        "--no-privileges",
    ]

    log.info("mulai %s -> %s", pg_dump, jadi)
    ekor = b""
    try:
        with gzip.open(out, "wb") as gz:
            proc = subprocess.Popen(args, stdout=subprocess.PIPE,
                                    stderr=subprocess.PIPE, env=env)
            for chunk in iter(lambda: proc.stdout.read(65536), b""):
                gz.write(chunk)
                ekor = (ekor + chunk)[-500:]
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

    if b"PostgreSQL database dump complete" not in ekor:
        log.error("dump tidak lengkap — dianggap gagal")
        _cleanup(out)
        return 1

    os.replace(out, jadi)
    log.info("sukses %s (%.1f KB)", os.path.basename(jadi), os.path.getsize(jadi) / 1024)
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
