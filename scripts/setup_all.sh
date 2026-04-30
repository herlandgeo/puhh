#!/bin/bash
# ============================================================
# SIPUHH v2 — Master Script: Backup + Reset + Setup User
# ============================================================
# Menjalankan semua langkah dalam satu command

set -e

SCRIPT_DIR="$( cd "$( dirname "${BASH_SOURCE[0]}" )" && pwd )"

echo ""
echo "╔════════════════════════════════════════════════════╗"
echo "║  SIPUHH v2 — Complete Setup & Data Reset          ║"
echo "║  PT. ITCI Kartika Utama                            ║"
echo "╚════════════════════════════════════════════════════╝"
echo ""

# Step 1: Backup
echo "Step 1/3: BACKUP DATABASE"
echo "───────────────────────────────────────────────────"
if [ -f "$SCRIPT_DIR/1_backup_database.sh" ]; then
    chmod +x "$SCRIPT_DIR/1_backup_database.sh"
    source "$SCRIPT_DIR/1_backup_database.sh"
else
    echo "✗ Script backup tidak ditemukan"
    exit 1
fi

# Step 2: Reset Data
echo ""
echo "Step 2/3: RESET DATA TRANSAKSIONAL"
echo "───────────────────────────────────────────────────"
if [ -f "$SCRIPT_DIR/2_reset_data.sh" ]; then
    chmod +x "$SCRIPT_DIR/2_reset_data.sh"
    source "$SCRIPT_DIR/2_reset_data.sh"
else
    echo "✗ Script reset tidak ditemukan"
    exit 1
fi

# Step 3: Setup User
echo ""
echo "Step 3/3: SETUP USER ADMIN & PREVIEW"
echo "───────────────────────────────────────────────────"
if [ -f "$SCRIPT_DIR/3_setup_users.py" ]; then
    # Cek apakah Python tersedia
    if ! command -v python3 &> /dev/null; then
        echo "✗ Python3 tidak ditemukan. Silakan install Python3."
        exit 1
    fi

    # Cek apakah requests terinstall
    if ! python3 -c "import requests" 2>/dev/null; then
        echo "⏳ Menginstall requests..."
        pip3 install requests --quiet
    fi

    python3 "$SCRIPT_DIR/3_setup_users.py"
else
    echo "✗ Script setup user tidak ditemukan"
    exit 1
fi

echo ""
echo "╔════════════════════════════════════════════════════╗"
echo "║  ✓ SETUP SELESAI!                                  ║"
echo "╚════════════════════════════════════════════════════╝"
echo ""
echo "Langkah selanjutnya:"
echo "  1. Backup sudah disimpan di ./backups/"
echo "  2. Semua data transaksional sudah dihapus"
echo "  3. User admin dan preview sudah siap"
echo ""
echo "Akses aplikasi: http://localhost"
echo ""
