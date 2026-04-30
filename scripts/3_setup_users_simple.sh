#!/bin/bash
# SIPUHH v2 — Setup User Admin & Preview (Non-interactive)
# ============================================================

set -e

BASE_URL="http://localhost"
echo "========================================="
echo "  SIPUHH v2 — Setup User"
echo "========================================="
echo ""

# Step 1: Cek apakah sudah ada user
echo "1️⃣  Checking if user exists..."
USERS=$(curl -s -X POST "$BASE_URL/api/auth/login" \
  -H "Content-Type: application/json" \
  -d '{"username":"test","password":"test"}' \
  2>/dev/null || echo '{"error":"no users"}')

if echo "$USERS" | grep -q "setup sudah dilakukan\|User tidak ditemukan"; then
    echo "✓ User sudah ada"
    echo ""
    echo "2️⃣  Login sebagai superadmin (MANUAL INPUT):"
    read -p "Username superadmin: " SU_USER
    read -sp "Password superadmin: " SU_PASS
    echo ""

    LOGIN=$(curl -s -X POST "$BASE_URL/api/auth/login" \
      -H "Content-Type: application/json" \
      -d "{\"username\":\"$SU_USER\",\"password\":\"$SU_PASS\"}")

    TOKEN=$(echo "$LOGIN" | grep -o '"access_token":"[^"]*' | cut -d'"' -f4)
    if [ -z "$TOKEN" ]; then
        echo "✗ Login failed"
        exit 1
    fi
    echo "✓ Login berhasil"
else
    echo "✓ Belum ada user, setup superadmin"
    echo ""
    echo "2️⃣  Setup Superadmin (MANUAL INPUT):"
    read -p "Nama lengkap: " SU_NAMA
    read -p "Username: " SU_USER
    read -sp "Password (minimal 8 karakter): " SU_PASS
    echo ""

    SETUP=$(curl -s -X POST "$BASE_URL/api/auth/setup" \
      -H "Content-Type: application/json" \
      -d "{\"username\":\"$SU_USER\",\"nama\":\"$SU_NAMA\",\"password\":\"$SU_PASS\"}")

    if ! echo "$SETUP" | grep -q '"ok":true'; then
        echo "✗ Setup superadmin failed"
        echo "$SETUP"
        exit 1
    fi
    echo "✓ Superadmin created"

    # Login untuk dapatkan token
    sleep 1
    LOGIN=$(curl -s -X POST "$BASE_URL/api/auth/login" \
      -H "Content-Type: application/json" \
      -d "{\"username\":\"$SU_USER\",\"password\":\"$SU_PASS\"}")

    TOKEN=$(echo "$LOGIN" | grep -o '"access_token":"[^"]*' | cut -d'"' -f4)
    if [ -z "$TOKEN" ]; then
        echo "✗ Login after setup failed"
        exit 1
    fi
    echo "✓ Login berhasil"
fi

echo ""
echo "3️⃣  Creating user admin..."
ADMIN=$(curl -s -X POST "$BASE_URL/api/auth/user" \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer $TOKEN" \
  -d '{
    "username":"admin",
    "nama":"Administrator",
    "jabatan":"Admin Sistem",
    "password":"Admin@12345",
    "role":"admin"
  }')

if echo "$ADMIN" | grep -q '"username":"admin'; then
    echo "✓ User admin berhasil dibuat"
    echo "  Username : admin"
    echo "  Password : Admin@12345"
    echo "  Role     : admin (NO edit/delete)"
elif echo "$ADMIN" | grep -q "sudah dipakai"; then
    echo "⚠ User admin sudah ada"
else
    echo "✗ Gagal membuat admin"
    echo "$ADMIN"
fi

echo ""
echo "4️⃣  Creating user preview..."
PREVIEW=$(curl -s -X POST "$BASE_URL/api/auth/user" \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer $TOKEN" \
  -d '{
    "username":"preview",
    "nama":"User Preview",
    "jabatan":"Viewer",
    "password":"Preview@12345",
    "role":"viewer"
  }')

if echo "$PREVIEW" | grep -q '"username":"preview'; then
    echo "✓ User preview berhasil dibuat"
    echo "  Username : preview"
    echo "  Password : Preview@12345"
    echo "  Role     : viewer (read-only)"
elif echo "$PREVIEW" | grep -q "sudah dipakai"; then
    echo "⚠ User preview sudah ada"
else
    echo "✗ Gagal membuat preview"
    echo "$PREVIEW"
fi

echo ""
echo "========================================="
echo "  ✓ SETUP SELESAI!"
echo "========================================="
echo ""
echo "Login credentials:"
echo "  admin    / Admin@12345 (NO edit/delete)"
echo "  preview  / Preview@12345 (read-only)"
echo ""
echo "⚠️  Ganti password setelah login!"
echo ""
