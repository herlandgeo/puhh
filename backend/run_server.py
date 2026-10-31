"""
Entry point PyInstaller — jalankan Flask sebagai sidecar Tauri.
File ini BUKAN untuk development; gunakan app.py langsung untuk dev.
"""
import os
import socket
import sys
from pathlib import Path

# Port Flask. Dalam aplikasi terpasang Flask naik di 5002 (internal) dan sidecar Rust
# memegang 5000 lalu meneruskan rute yang belum diport (lihat frontend/src-tauri/src/lib.rs).
PORT = int(os.environ.get('SIPUHH_FLASK_PORT', '5000'))

def _port_in_use(port: int) -> bool:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.settimeout(0.5)
        return s.connect_ex(('127.0.0.1', port)) == 0

# Deteksi PyInstaller bundle
if getattr(sys, 'frozen', False):
    base_dir = Path(sys._MEIPASS)
    os.environ['SIPUHH_DIST'] = str(base_dir / 'frontend_dist')
    from dotenv import load_dotenv
    env_path = base_dir / '.env'
    if env_path.exists():
        load_dotenv(env_path, override=False)

if _port_in_use(PORT):
    # Kill proses lama yang masih pakai port ini (orphan dari sesi sebelumnya)
    killed = False
    try:
        import psutil
        # net_connections (psutil ≥5.9) menggantikan connections per-process
        try:
            all_conns = psutil.net_connections(kind='inet')
        except Exception:
            all_conns = []
        for conn in all_conns:
            if conn.laddr.port == PORT and conn.pid:
                try:
                    psutil.Process(conn.pid).kill()
                    killed = True
                except (psutil.NoSuchProcess, psutil.AccessDenied):
                    pass
    except ImportError:
        pass  # psutil tidak tersedia, coba cara lain
    if killed:
        import time; time.sleep(1)
    elif _port_in_use(PORT):
        # Paksa free pakai netstat+taskkill (Windows)
        import subprocess
        try:
            out = subprocess.check_output(
                f'netstat -ano | findstr :{PORT}', shell=True, text=True
            )
            for line in out.splitlines():
                parts = line.split()
                if parts and parts[-1].isdigit():
                    pid = int(parts[-1])
                    subprocess.call(f'taskkill /F /PID {pid}', shell=True,
                                    stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            import time; time.sleep(1)
        except Exception:
            pass  # Biarkan Flask gagal bind dan throw sendiri

from app import app


def _ikut_mati_dengan_induk():
    """Berhenti sendiri begitu jendela PUHH (proses induk) tidak ada lagi.

    Jendela yang ditutup paksa atau aplikasi yang crash meninggalkan sidecar
    hidup; berkasnya lalu terkunci sehingga pemasangan ulang meminta pengguna
    End Task sendiri. Pengawas ini menutup kemungkinan itu dari sisi sidecar,
    melengkapi taskkill di installer dan di lib.rs.

    PID induk dikirim Tauri lewat SIPUHH_PARENT_PID. Menebak lewat rantai
    proses tidak bisa diandalkan: PyInstaller onefile menjalankan dua proses
    bernama sama, sehingga induk langsungnya adalah bootloader-nya sendiri.
    """
    pid = (os.environ.get('SIPUHH_PARENT_PID') or '').strip()
    if not pid.isdigit():
        return
    pid = int(pid)

    def awasi():
        import ctypes
        SYNCHRONIZE = 0x0010_0000
        k32 = ctypes.windll.kernel32
        h = k32.OpenProcess(SYNCHRONIZE, False, pid)
        if not h:
            os._exit(0)          # induknya sudah tidak ada
        k32.WaitForSingleObject(h, 0xFFFFFFFF)
        os._exit(0)

    if os.name != 'nt':
        return
    import threading
    threading.Thread(target=awasi, daemon=True).start()
    # dilaporkan di /api/health supaya bisa dipastikan pengawasnya hidup
    os.environ['SIPUHH_INDUK_DIAWASI'] = str(pid)


if __name__ == '__main__':
    if getattr(sys, 'frozen', False):
        _ikut_mati_dengan_induk()
    app.run(
        host='127.0.0.1',
        port=PORT,
        debug=False,
        use_reloader=False,
        threaded=True,
    )
