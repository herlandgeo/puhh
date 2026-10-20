# -*- mode: python ; coding: utf-8 -*-
"""
PyInstaller spec untuk sipuhh-backend sidecar Tauri.
Jalankan dari direktori backend/:
    python -m PyInstaller sipuhh-backend.spec --noconfirm
Output: dist/sipuhh-backend-x86_64-pc-windows-msvc.exe
"""
from pathlib import Path
from PyInstaller.utils.hooks import (
    collect_all, collect_submodules, collect_data_files
)

backend_dir  = Path(SPECPATH)
frontend_dist = backend_dir.parent / 'frontend' / 'dist'

# ── Kumpulkan data files penting ─────────────────────────
extra_datas = []
extra_binaries = []
extra_hidden = []

# Flask ecosystem — harus collect_all untuk dapat data files
for pkg in [
    'flask', 'flask_jwt_extended', 'flask_cors', 'flask_limiter',
    'werkzeug', 'click', 'jinja2', 'itsdangerous',
    'qrcode', 'PIL',
]:
    try:
        d, b, h = collect_all(pkg)
        extra_datas    += d
        extra_binaries += b
        extra_hidden   += h
    except Exception as e:
        print(f"WARNING collect_all({pkg}): {e}")

# Data files yang kritis (font, schema, dll)
for pkg in ['reportlab', 'openpyxl', 'docxtpl', 'mammoth']:
    try:
        extra_datas += collect_data_files(pkg, include_py_files=False)
    except Exception as e:
        print(f"WARNING collect_data_files({pkg}): {e}")

# Submodules psycopg2
extra_hidden += collect_submodules('psycopg2')
extra_hidden += collect_submodules('limits')
extra_hidden += collect_submodules('flask_limiter')

a = Analysis(
    ['run_server.py'],
    pathex=[str(backend_dir)],
    binaries=extra_binaries,
    datas=extra_datas + [
        (str(backend_dir / '.env'),   '.'),
        (str(frontend_dist),          'frontend_dist'),
        ('templates',                 'templates'),
        ('logo_arsari.png',           '.'),
        ('assets',                    'assets'),
        # Font DIN ikut dibundel: halaman pratinjau menyematkannya lewat
        # @font-face, supaya tampilannya sama walau font tidak terpasang di
        # komputer pengguna (tanpa ini peramban memakai font pengganti yang
        # jauh lebih lebar dan teksnya saling menimpa).
        ('fonts',                     'fonts'),
    ],
    hiddenimports=list(set(extra_hidden)) + [
        # psycopg2-binary C extension
        'psycopg2._psycopg',
        'psycopg2.extensions',
        'psycopg2.pool',
        'psycopg2.extras',
        'psycopg2.errorcodes',
        # PIL/Pillow
        'PIL._imaging',
        'PIL.Image',
        'PIL.ImageDraw',
        'PIL.ImageFont',
        'PIL.ImageFilter',
        # QR
        'qrcode.image.pil',
        'qrcode.image.base',
        'qrcode.constants',
        # openpyxl
        'openpyxl.styles.fills',
        'openpyxl.styles.fonts',
        'openpyxl.styles.borders',
        'openpyxl.styles.alignment',
        'openpyxl.styles.numbers',
        'openpyxl.utils.cell',
        'openpyxl.drawing.image',
        # reportlab
        'reportlab.lib.pagesizes',
        'reportlab.lib.styles',
        'reportlab.lib.units',
        'reportlab.lib.colors',
        'reportlab.platypus.tables',
        'reportlab.pdfgen.canvas',
        # misc
        'limits.storage.memory',
        'limits.strategies',
        'flask_limiter.util',
        'bcrypt',
        'shapefile',
        'mammoth',
        # pypdf: penggabung PDF pratinjau (dipakai bila ada LibreOffice)
        'pypdf',
        'dotenv',
        'csv',
        'zipfile',
        'io',
        'subprocess',
        'psutil',
        'psutil._pswindows',
        'psutil._psutil_windows',
    ],
    hookspath=[],
    runtime_hooks=[],
    # Ukuran: yang dikecualikan di bawah TIDAK dipakai kode backend, tapi terseret
    # karena terpasang di komputer pembangun (numpy+OpenBLAS saja 46 MB, ditarik
    # lewat pytest; pywin32 dari docx2pdf; pandas/scipy/matplotlib dari paket
    # lain). Backend memakai Flask, psycopg2, openpyxl, reportlab, python-docx,
    # qrcode/Pillow, bcrypt - tidak satu pun butuh pustaka numerik.
    excludes=[
        'gunicorn', 'alembic', 'tkinter', 'unittest', 'test',
        'numpy', 'scipy', 'pandas', 'matplotlib', 'contourpy', 'shapely', 'rasterio', 'streamlit',
        'pytest', '_pytest', 'pygments', 'IPython', 'rich', 'pydeck',
        'pythoncom', 'pywintypes', 'win32com', 'win32api', 'win32con', 'win32gui', 'win32ui',
        'win32pipe', 'win32file', 'win32event', 'win32process', 'win32clipboard', 'win32print',
        'win32security', 'win32service', 'win32trace', 'win32pdh', 'win32net', 'win32wnet', 'pythonwin',
        'docx2pdf', 'tqdm', 'soundfile', 'dashscope', 'pdfminer',   # bs4 TIDAK: dipakai htmldocx (editor template Word)
        'sqlalchemy', 'cryptography', 'cffi', 'pycparser',
    ],
    # noarchive=True: ekstrak semua module ke disk → __file__ valid
    # path navigation seperti Path(__file__).parent.parent/"templates" berfungsi
    noarchive=True,
)

pyz = PYZ(a.pure)

exe = EXE(
    pyz,
    a.scripts,
    a.binaries,
    a.zipfiles,
    a.datas,
    [],
    name='sipuhh-backend-x86_64-pc-windows-msvc',
    debug=False,
    strip=False,
    upx=False,        # UPX off — terkadang corrupt PIL/psycopg2 binary
    runtime_tmpdir=None,
    console=False,
    icon=None,
)
