#!/bin/bash
# ============================================================
# SIPUHH v2 — Script Reset Data Transaksional
# ============================================================
# Hapus SEMUA data operasional (LHP, penjualan, bucking, scan log)
# PERHATIAN: Operasi ini TIDAK BISA DIBATALKAN!

set -e

echo "=================================================="
echo "  SIPUHH v2 — Reset Data Transaksional"
echo "=================================================="
echo ""
echo "⚠️  PERINGATAN: Script ini akan menghapus SEMUA data:"
echo "   • LHP Batang"
echo "   • Penjualan"
echo "   • Bucking & Potongan"
echo "   • Scan Log"
echo "   • Pengukuran / LHC"
echo "   • Audit Log"
echo ""
echo "   Data master (user, jenis kayu, blok, dll) AKAN DIPERTAHANKAN"
echo ""
read -p "Lanjutkan? Ketik 'RESET' untuk melanjutkan: " confirm

if [ "$confirm" != "RESET" ]; then
    echo "Dibatalkan."
    exit 0
fi

echo ""
echo "⏳ Menjalankan reset data (pastikan docker compose berjalan)..."
docker compose exec -T db psql -U sipuhh_user sipuhh < ./scripts/reset_data_transaksional.sql

if [ $? -eq 0 ]; then
    echo ""
    echo "✓ Reset data berhasil!"
    echo ""
    echo "Status sekarang:"
    docker compose exec -T db psql -U sipuhh_user sipuhh -c "
    SELECT 'scan_log' AS tabel, COUNT(*) AS sisa FROM t_scan_log
    UNION ALL SELECT 'penjualan', COUNT(*) FROM t_penjualan
    UNION ALL SELECT 'bucking_potongan', COUNT(*) FROM t_bucking_potongan
    UNION ALL SELECT 'lhp_batang', COUNT(*) FROM t_lhp_batang
    UNION ALL SELECT 'lhc_pengukuran', COUNT(*) FROM t_lhc_pengukuran
    UNION ALL SELECT 'audit_log', COUNT(*) FROM audit_log
    UNION ALL SELECT 'm_user', COUNT(*) FROM m_user;
    "
else
    echo "✗ Reset data gagal"
    exit 1
fi

echo ""
echo "=================================================="
echo "  Reset data selesai!"
echo "=================================================="
echo ""
