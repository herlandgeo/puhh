#!/bin/bash
# ============================================================
# SIPUHH v2 — Script Backup Database
# ============================================================
# Backup database PostgreSQL sebelum reset data

set -e

BACKUP_DIR="./backups"
TIMESTAMP=$(date +%Y%m%d_%H%M%S)
BACKUP_FILE="$BACKUP_DIR/sipuhh_backup_$TIMESTAMP.sql"

# Buat folder backup jika belum ada
mkdir -p "$BACKUP_DIR"

echo "=================================================="
echo "  SIPUHH v2 — Backup Database"
echo "=================================================="
echo ""
echo "📍 Backup dir: $BACKUP_DIR"
echo "📄 File: $BACKUP_FILE"
echo ""

# Cek apakah docker container berjalan
if ! docker exec sipuhh_db pg_isready -U sipuhh_user > /dev/null 2>&1; then
    echo "✗ Database tidak terhubung. Pastikan docker compose telah dijalankan:"
    echo "  docker compose up -d"
    exit 1
fi

echo "⏳ Backing up database (ini mungkin memakan waktu beberapa menit)..."
docker compose exec -T db pg_dump -U sipuhh_user sipuhh > "$BACKUP_FILE"

if [ -f "$BACKUP_FILE" ]; then
    SIZE=$(du -h "$BACKUP_FILE" | cut -f1)
    echo "✓ Backup berhasil dibuat!"
    echo "  File size: $SIZE"
    echo "  Lokasi: $BACKUP_FILE"
else
    echo "✗ Backup gagal"
    exit 1
fi

echo ""
echo "=================================================="
echo "  Backup selesai!"
echo "=================================================="
echo ""
