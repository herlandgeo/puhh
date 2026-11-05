"""
database.py — Koneksi PostgreSQL untuk SIPUHH v2
Menggunakan psycopg2 dengan connection pool sederhana.
"""
import logging

import os
import psycopg2
import psycopg2.pool
import psycopg2.extras
from contextlib import contextmanager

# Connection pool — min 2, max 20 koneksi
_pool: psycopg2.pool.ThreadedConnectionPool = None

def init_pool(database_url: str = None):
    global _pool
    url = database_url or os.environ["DATABASE_URL"]
    # Fail fast (5s) when Supabase unreachable — prevents 30s+ startup freeze
    if 'connect_timeout' not in url:
        sep = '&' if '?' in url else '?'
        url = f"{url}{sep}connect_timeout=5"
    # Keepalive TCP: pooler Supabase memutus koneksi diam tanpa memberi tahu,
    # dan membangun koneksi baru ke sana memakan ~6 detik (TCP+TLS+auth lintas
    # benua). Dengan keepalive, koneksi di pool tetap hidup sehingga permintaan
    # berikutnya tidak menunggu sambungan baru.
    for opsi, nilai in (("keepalives", "1"), ("keepalives_idle", "30"),
                        ("keepalives_interval", "10"), ("keepalives_count", "5"),
                        ("application_name", "sipuhh")):
        if opsi not in url:
            sep = '&' if '?' in url else '?'
            url = f"{url}{sep}{opsi}={nilai}"
    # Pool ramping (1..4): session pooler Supabase hanya 15 client, dibagi
    # dengan server Rust (maks 5) dan pengguna lain -> cegah EMAXCONNSESSION.
    # minconn 1 tetap menjaga satu koneksi hangat untuk layar pertama.
    _pool = psycopg2.pool.ThreadedConnectionPool(
        minconn=1, maxconn=4, dsn=url
    )
    return _pool


def get_pool():
    global _pool
    if _pool is None:
        init_pool()
    return _pool


def _acquire_live_conn(pool, retries: int = 3):
    """Ambil koneksi yang benar-benar hidup dari pool.

    Supabase pooler kadang memutus koneksi idle → koneksi tersimpan di pool jadi
    'mati'. Tanpa validasi, request berikutnya gagal (econnrefused / connection
    already closed) — inilah penyebab login kadang error setelah aplikasi idle.
    Di sini koneksi mati dibuang & diganti yang baru sebelum dipakai.
    """
    last_err = None
    for _ in range(retries):
        conn = pool.getconn()
        try:
            if conn.closed:
                raise psycopg2.OperationalError("connection closed")
            cur = conn.cursor()
            cur.execute("SELECT 1")
            cur.close()
            return conn
        except psycopg2.Error as e:
            last_err = e
            try:
                pool.putconn(conn, close=True)   # buang koneksi rusak dari pool
            except Exception:
                pass
    raise last_err or psycopg2.OperationalError("tidak ada koneksi database yang hidup")


def _tandai_pengguna(conn):
    """Beri tahu basis data siapa yang sedang bekerja.

    Trigger audit (migrasi 0046) membaca setelan ini untuk mengisi kolom
    user_id, sehingga perubahan data bisa ditelusuri ke orangnya. Di luar
    konteks permintaan web (skrip, migrasi) nilainya dikosongkan.
    """
    uid = ""
    try:
        from flask import has_request_context
        if has_request_context():
            from flask_jwt_extended import get_jwt_identity, verify_jwt_in_request
            try:
                verify_jwt_in_request(optional=True)
                ident = get_jwt_identity()
                if ident is not None and str(ident).isdigit():
                    uid = str(ident)
            except Exception:
                uid = ""
    except Exception:
        uid = ""
    try:
        with conn.cursor() as cur:
            cur.execute("SELECT set_config('sipuhh.user_id', %s, false)", (uid,))
    except Exception:
        # pencatatan audit tidak boleh menghalangi pekerjaan, tapi jangan senyap
        logging.getLogger(__name__).warning("Gagal menandai pengguna untuk audit trigger", exc_info=True)


@contextmanager
def get_conn():
    """Context manager — ambil koneksi hidup dari pool, kembalikan setelah selesai."""
    pool = get_pool()
    conn = _acquire_live_conn(pool)
    _tandai_pengguna(conn)
    try:
        yield conn
        conn.commit()
    except Exception:
        try: conn.rollback()
        except Exception: pass
        raise
    finally:
        pool.putconn(conn)


def query(sql: str, params=None, one: bool = False):
    """Jalankan SELECT, kembalikan list dict atau satu dict."""
    with get_conn() as conn:
        cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
        cur.execute(sql, params or ())
        if one:
            row = cur.fetchone()
            return dict(row) if row else None
        rows = cur.fetchall()
        return [dict(r) for r in rows]


def execute(sql: str, params=None):
    """Jalankan INSERT/UPDATE/DELETE, kembalikan rowcount."""
    with get_conn() as conn:
        cur = conn.cursor()
        cur.execute(sql, params or ())
        return cur.rowcount


def execute_returning(sql: str, params=None):
    """Jalankan INSERT ... RETURNING, kembalikan dict row pertama."""
    with get_conn() as conn:
        cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
        cur.execute(sql, params or ())
        row = cur.fetchone()
        return dict(row) if row else None


def execute_many(sql: str, params_list: list):
    """Bulk insert dengan executemany."""
    with get_conn() as conn:
        cur = conn.cursor()
        psycopg2.extras.execute_batch(cur, sql, params_list, page_size=500)
        return cur.rowcount


@contextmanager
def transaction():
    """
    Context manager untuk operasi multi-statement yang harus atomic.
    Semua query di dalam blok ini berbagi satu koneksi dan satu transaksi.

    Contoh pakai:
        with transaction() as conn:
            cur = conn.cursor()
            cur.execute("INSERT ...")
            cur.execute("UPDATE ...")
        # commit otomatis di sini; rollback jika ada exception
    """
    pool = get_pool()
    conn = _acquire_live_conn(pool)
    try:
        yield conn
        conn.commit()
    except Exception:
        try: conn.rollback()
        except Exception: pass
        raise
    finally:
        pool.putconn(conn)
