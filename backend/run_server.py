"""
Entry point PyInstaller — jalankan Flask sebagai sidecar Tauri.
File ini BUKAN untuk development; gunakan app.py langsung untuk dev.
"""
import os
import socket
import sys
from pathlib import Path

PORT = 5000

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

if __name__ == '__main__':
    app.run(
        host='127.0.0.1',
        port=PORT,
        debug=False,
        use_reloader=False,
        threaded=True,
    )
