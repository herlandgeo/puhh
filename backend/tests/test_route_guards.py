"""
Setiap endpoint yang MENGUBAH data wajib punya pemeriksaan peran.

Pengujian ini membaca kode (bukan menjalankan request), sehingga endpoint baru
yang lupa diberi @role_required / @edit_required / @permission_required langsung
ketahuan — termasuk endpoint yang ditambahkan jauh di masa depan.

Pengecualian ditulis satu per satu beserta alasannya, supaya setiap celah yang
dibiarkan terbuka adalah keputusan sadar, bukan kelalaian.
"""
import ast
import pathlib

import pytest

DIR_ROUTES = pathlib.Path(__file__).resolve().parent.parent / "routes"

PENJAGA = {"role_required", "edit_required", "permission_required", "industri_required"}
METODE_TULIS = {"POST", "PUT", "DELETE", "PATCH"}

# endpoint tulis yang memang tidak boleh dibatasi peran, beserta alasannya
DIKECUALIKAN = {
    "auth.py": {
        "login":           "pintu masuk; dibatasi rate limit",
        "refresh":         "memperpanjang sesi pengguna yang sudah login",
        "logout":          "mengakhiri sesi sendiri",
        "change_password": "mengubah kata sandi sendiri",
        "forget_device":   "melupakan perangkat sendiri",
        "setup_admin":     "hanya jalan saat belum ada satu pun pengguna aktif",
        "quick_login":     "menukar token perangkat dengan sesi; belum ada peran saat dipanggil",
        "ping":            "tanda 'saya online' untuk akun sendiri; tak mengubah data usaha",
    },
    # POST dipakai hanya untuk mengirim daftar ID yang panjang; endpoint ini
    # membaca, tidak mengubah apa pun.
    "laporan.py":    {"sipashut_lapor_resolve": "POST tetapi hanya membaca"},
    "penarikan.py":  {"klaim_resolve":          "POST tetapi hanya membaca"},
    "pengukuran.py": {"cari_bulk":              "POST tetapi hanya membaca",
                      "lookup_buku_ukur":       "POST tetapi hanya membaca"},
    "qr.py":         {"generate_qr_batch":      "POST tetapi hanya membuat gambar QR, tidak menyimpan",
                      "ringkas_volume":         "POST tetapi hanya membaca (total volume dari ID yang diketik)"},
}


def _endpoint_tulis():
    """(berkas, nama fungsi, dekorator) untuk tiap route yang mengubah data."""
    hasil = []
    for berkas in sorted(DIR_ROUTES.glob("*.py")):
        pohon = ast.parse(berkas.read_text(encoding="utf-8"))
        for node in ast.walk(pohon):
            if not isinstance(node, ast.FunctionDef):
                continue
            dek = [ast.unparse(d) for d in node.decorator_list]
            rute = [d for d in dek if ".route(" in d]
            if not rute:
                continue
            metode = {m for m in METODE_TULIS if f'"{m}"' in " ".join(rute) or f"'{m}'" in " ".join(rute)}
            if metode:
                hasil.append((berkas.name, node.name, dek))
    return hasil


def test_ada_endpoint_tulis_yang_terbaca():
    # jaring pengaman: kalau pemindaian rusak, pengujian di bawah jadi semu
    assert len(_endpoint_tulis()) > 100


@pytest.mark.parametrize("berkas,fungsi,dekorator", _endpoint_tulis(),
                         ids=lambda v: v if isinstance(v, str) else "")
def test_endpoint_tulis_punya_penjaga_peran(berkas, fungsi, dekorator):
    if fungsi in DIKECUALIKAN.get(berkas, {}):
        pytest.skip(f"dikecualikan: {DIKECUALIKAN[berkas][fungsi]}")
    teks = " ".join(dekorator)
    assert any(p in teks for p in PENJAGA), (
        f"{berkas}:{fungsi} mengubah data tetapi hanya dilindungi @jwt_required. "
        f"Tambahkan @role_required(...) / @edit_required() / @permission_required(...), "
        f"atau daftarkan di DIKECUALIKAN beserta alasannya."
    )
