#!/usr/bin/env python3
"""
SIPUHH v2 — Script Setup User Admin & Viewer (Simplified)
============================================================
Script ini membuat 2 user setelah reset:
  1. admin   — bisa upload/input/cetak, TIDAK bisa edit/hapus
  2. preview — hanya bisa melihat data (read-only)

Cara pakai:
  python scripts/3_setup_users.py

Atau:
  python scripts/3_setup_users.py --url http://localhost:5000
"""

import sys
import argparse
import requests
import getpass
import time

def create_user(base_url, superadmin_token, user_data):
    """Buat user baru menggunakan token superadmin."""
    try:
        resp = requests.post(
            f"{base_url}/api/auth/user",
            json=user_data,
            headers={"Authorization": f"Bearer {superadmin_token}"},
            timeout=10
        )
        return resp
    except requests.exceptions.ConnectionError:
        print("✗ Tidak bisa terhubung ke backend. Pastikan backend berjalan di:", base_url)
        sys.exit(1)

def login(base_url, username, password):
    """Login dan dapatkan token."""
    try:
        resp = requests.post(
            f"{base_url}/api/auth/login",
            json={"username": username, "password": password},
            timeout=10
        )
        return resp
    except requests.exceptions.ConnectionError:
        print("✗ Tidak bisa terhubung ke backend.")
        sys.exit(1)

def setup_superadmin(base_url, nama, username, password):
    """Setup admin pertama jika belum ada user."""
    try:
        resp = requests.post(
            f"{base_url}/api/auth/setup",
            json={"username": username, "nama": nama, "password": password},
            timeout=10
        )
        return resp
    except requests.exceptions.ConnectionError:
        print("✗ Tidak bisa terhubung ke backend.")
        sys.exit(1)

def main():
    parser = argparse.ArgumentParser(description="Setup user SIPUHH v2")
    parser.add_argument("--url", default="http://localhost:5000",
                        help="URL backend SIPUHH (default: http://localhost:5000)")
    parser.add_argument("--superadmin-user", default="superadmin",
                        help="Username untuk superadmin pertama")
    parser.add_argument("--superadmin-pass", default="",
                        help="Password untuk superadmin (kosong = input manual)")
    args = parser.parse_args()

    base_url = args.url.rstrip("/")

    print("\n" + "="*60)
    print("  SIPUHH v2 — Setup User Admin & Viewer")
    print("="*60)
    print(f"\n📍 Backend URL: {base_url}\n")

    # Cek koneksi backend
    try:
        health = requests.get(f"{base_url}/api/health", timeout=5)
        if health.status_code != 200:
            print("✗ Backend tidak merespon dengan baik.")
            sys.exit(1)
        print("✓ Backend terhubung")
    except:
        print("✗ Tidak bisa terhubung ke backend. Jalankan docker compose terlebih dahulu:")
        print(f"  docker compose up -d")
        sys.exit(1)

    # Cek apakah ada user
    try:
        test_login = requests.post(f"{base_url}/api/auth/login",
                                   json={"username": "test", "password": "test"},
                                   timeout=5)
        user_exists = test_login.status_code != 401 or "setup sudah dilakukan" not in test_login.text.lower()
    except:
        user_exists = False

    token = None

    if not user_exists:
        print("\n--- Setup Superadmin Pertama ---")
        print("Belum ada user di sistem. Buat superadmin pertama.\n")

        nama = input("Nama lengkap: ").strip() or "Administrator"
        username = input("Username [superadmin]: ").strip() or args.superadmin_user
        if args.superadmin_pass:
            password = args.superadmin_pass
        else:
            password = getpass.getpass("Password (minimal 8 karakter): ")

        if len(password) < 8:
            print("✗ Password minimal 8 karakter")
            sys.exit(1)

        print(f"\n⏳ Membuat superadmin '{username}'...")
        resp = setup_superadmin(base_url, nama, username, password)

        if resp.status_code == 201:
            print(f"✓ Superadmin '{username}' berhasil dibuat!")

            # Login untuk dapatkan token
            print("⏳ Login untuk mendapatkan token...")
            time.sleep(1)
            login_resp = login(base_url, username, password)
            if login_resp.status_code == 200:
                token = login_resp.json().get("access_token")
                print("✓ Login berhasil!")
            else:
                print("✗ Login gagal. Coba login manual di UI.")
                sys.exit(1)
        else:
            err = resp.json().get("error", "Unknown error")
            print(f"✗ Setup gagal: {err}")

            # Coba login dengan yang sudah ada
            print("\n--- Coba Login dengan User Ada ---")
            username = input("Username superadmin: ").strip()
            password = getpass.getpass("Password: ")
            login_resp = login(base_url, username, password)
            if login_resp.status_code == 200:
                data = login_resp.json()
                if data.get("user", {}).get("role") == "superadmin":
                    token = data.get("access_token")
                    print(f"✓ Login berhasil sebagai '{username}'")
                else:
                    print("✗ User ini bukan superadmin")
                    sys.exit(1)
            else:
                print("✗ Login gagal")
                sys.exit(1)
    else:
        print("\n--- Login Superadmin ---")
        username = input("Username superadmin: ").strip()
        password = getpass.getpass("Password: ")

        resp = login(base_url, username, password)
        if resp.status_code == 200:
            user_data = resp.json()
            role = user_data.get("user", {}).get("role", "")
            if role == "superadmin":
                token = user_data.get("access_token")
                print(f"✓ Login berhasil sebagai superadmin!")
            else:
                print(f"✗ User '{username}' bukan superadmin (role: {role})")
                sys.exit(1)
        else:
            print(f"✗ Login gagal")
            sys.exit(1)

    if not token:
        print("✗ Tidak bisa mendapatkan token")
        sys.exit(1)

    # Buat user-user baru
    users_to_create = [
        {
            "username": "admin",
            "nama": "Administrator",
            "jabatan": "Admin Sistem",
            "password": "Admin@12345",
            "role": "admin",
            "deskripsi": "Upload/input/cetak data, TIDAK bisa edit/hapus"
        },
        {
            "username": "preview",
            "nama": "User Preview",
            "jabatan": "Viewer",
            "password": "Preview@12345",
            "role": "viewer",
            "deskripsi": "Hanya melihat data (read-only)"
        },
    ]

    print("\n" + "="*60)
    print("  Membuat User Baru")
    print("="*60 + "\n")

    created_count = 0
    for u in users_to_create:
        print(f"→ Membuat user '{u['username']}' (role: {u['role']})...", end=" ")
        resp = create_user(base_url, token, {
            "username": u["username"],
            "nama": u["nama"],
            "jabatan": u.get("jabatan"),
            "password": u["password"],
            "role": u["role"],
        })

        if resp.status_code == 201:
            print("✓")
            print(f"  ├─ Role     : {u['role']}")
            print(f"  ├─ Password : {u['password']}")
            print(f"  └─ Akses    : {u['deskripsi']}\n")
            created_count += 1
        elif resp.status_code == 409:
            print("⚠ (sudah ada)")
        else:
            err = resp.json().get("error", "Unknown error")
            print(f"✗\n  Error: {err}\n")

    print("="*60)
    print("  Status Akhir")
    print("="*60)
    print(f"\n✓ User berhasil dibuat: {created_count}/2")
    print("\n📋 Kredensial Login:")
    print("  ┌─ admin  / Admin@12345")
    print("  │  └─ Role: admin (upload/input/cetak, TIDAK bisa edit/hapus)")
    print("  └─ preview / Preview@12345")
    print("     └─ Role: viewer (hanya lihat data)")
    print("\n⚠️  PENTING: Ganti password setelah login pertama!")
    print("\n" + "="*60 + "\n")

if __name__ == "__main__":
    main()
