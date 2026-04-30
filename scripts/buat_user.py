#!/usr/bin/env python3
"""
SIPUHH v2 — Script Buat User Admin & Viewer
============================================================
Jalankan script ini SETELAH backend berjalan.
Script ini akan membuat 2 user baru:
  1. admin   — bisa upload/input/cetak, tidak bisa edit/hapus
  2. preview — hanya bisa melihat data (read-only)

Cara pakai:
  python scripts/buat_user.py

Atau tentukan URL backend yang berbeda:
  python scripts/buat_user.py --url http://localhost:5000
============================================================
"""

import sys
import argparse
import requests
import getpass

def create_user_with_superadmin(base_url, superadmin_token, user_data):
    """Buat user baru menggunakan token superadmin."""
    resp = requests.post(
        f"{base_url}/api/auth/user",
        json=user_data,
        headers={"Authorization": f"Bearer {superadmin_token}"},
        timeout=10
    )
    return resp

def login(base_url, username, password):
    """Login dan dapatkan token."""
    resp = requests.post(
        f"{base_url}/api/auth/login",
        json={"username": username, "password": password},
        timeout=10
    )
    return resp

def setup_superadmin(base_url, nama, username, password):
    """Setup admin pertama jika belum ada user."""
    resp = requests.post(
        f"{base_url}/api/auth/setup",
        json={"username": username, "nama": nama, "password": password},
        timeout=10
    )
    return resp

def main():
    parser = argparse.ArgumentParser(description="Buat user SIPUHH v2")
    parser.add_argument("--url", default="http://localhost:5000",
                        help="URL backend SIPUHH (default: http://localhost:5000)")
    args = parser.parse_args()

    base_url = args.url.rstrip("/")
    print(f"\n{'='*55}")
    print(f"  SIPUHH v2 — Manajemen User")
    print(f"  Backend: {base_url}")
    print(f"{'='*55}\n")

    # Cek apakah perlu setup superadmin dulu
    print("Opsi:")
    print("  1. Login sebagai superadmin yang sudah ada")
    print("  2. Setup superadmin baru (hanya jika belum ada user)")
    choice = input("\nPilih [1/2]: ").strip()

    if choice == "2":
        print("\n--- Setup Superadmin Pertama ---")
        nama = input("Nama lengkap: ").strip()
        username = input("Username: ").strip()
        password = getpass.getpass("Password (min 8 karakter): ")
        
        resp = setup_superadmin(base_url, nama, username, password)
        if resp.status_code == 201:
            print(f"✓ Superadmin '{username}' berhasil dibuat!")
            # Login untuk dapatkan token
            login_resp = login(base_url, username, password)
            if login_resp.status_code != 200:
                print("✗ Gagal login setelah setup. Coba login manual.")
                sys.exit(1)
            token = login_resp.json().get("access_token")
        else:
            print(f"✗ Setup gagal: {resp.json().get('error', 'Unknown error')}")
            sys.exit(1)
    else:
        print("\n--- Login Superadmin ---")
        username = input("Username superadmin: ").strip()
        password = getpass.getpass("Password: ")
        
        resp = login(base_url, username, password)
        if resp.status_code != 200:
            print(f"✗ Login gagal: {resp.json().get('error', 'Cek username/password')}")
            sys.exit(1)
        
        user_data = resp.json()
        role = user_data.get("user", {}).get("role", "")
        if role != "superadmin":
            print(f"✗ User '{username}' memiliki role '{role}'. Butuh role 'superadmin'.")
            sys.exit(1)
        
        token = user_data.get("access_token")
        print(f"✓ Login berhasil sebagai superadmin '{username}'")

    # Buat user-user baru
    users_to_create = [
        {
            "username": "admin",
            "nama": "Administrator SIPUHH",
            "jabatan": "Admin Sistem",
            "password": "admin123456",
            "role": "admin",
            "keterangan": "Upload/input/cetak, TIDAK bisa edit/hapus"
        },
        {
            "username": "preview",
            "nama": "User Preview",
            "jabatan": "Viewer",
            "password": "preview123456",
            "role": "viewer",
            "keterangan": "Hanya bisa melihat data"
        },
    ]

    print(f"\n{'='*55}")
    print("  Membuat User Baru")
    print(f"{'='*55}")

    for u in users_to_create:
        print(f"\n→ Membuat user '{u['username']}' (role: {u['role']})...")
        resp = create_user_with_superadmin(base_url, token, {
            "username": u["username"],
            "nama": u["nama"],
            "jabatan": u["jabatan"],
            "password": u["password"],
            "role": u["role"],
        })
        
        if resp.status_code == 201:
            print(f"  ✓ User '{u['username']}' berhasil dibuat!")
            print(f"    Role     : {u['role']}")
            print(f"    Password : {u['password']}")
            print(f"    Akses    : {u['keterangan']}")
        elif resp.status_code == 409:
            print(f"  ⚠ User '{u['username']}' sudah ada, dilewati.")
        else:
            err = resp.json().get("error", "Unknown error")
            print(f"  ✗ Gagal: {err}")

    print(f"\n{'='*55}")
    print("  Selesai!")
    print(f"{'='*55}")
    print("\n⚠ PENTING: Ganti password default setelah login pertama!")
    print("  - admin    / admin123456")
    print("  - preview  / preview123456")
    print()

if __name__ == "__main__":
    main()
