"""
services/qr_service.py
Generate QR code PNG dan kirim notifikasi WhatsApp via Fonnte API.
"""
import io
import base64
import hashlib
import urllib.request
import urllib.parse
import json
import logging

logger = logging.getLogger(__name__)


# ── QR Code Generator ──────────────────────────────────
def buat_qr_png(data: str, size: int = 300) -> bytes:
    """
    Generate QR code sebagai PNG bytes menggunakan qrcode library.
    Fallback ke representasi SVG sederhana jika library tidak ada.
    """
    try:
        import qrcode
        from qrcode.image.pil import PilImage
        qr = qrcode.QRCode(
            version=None,
            error_correction=qrcode.constants.ERROR_CORRECT_M,
            box_size=10,
            border=2,
        )
        qr.add_data(data)
        qr.make(fit=True)
        img = qr.make_image(image_factory=PilImage)
        buf = io.BytesIO()
        img.save(buf, format='PNG')
        buf.seek(0)
        return buf.getvalue()
    except Exception:
        logging.getLogger(__name__).warning("QR gaya gagal dibuat, pakai QR polos", exc_info=True)

    try:
        import qrcode
        qr = qrcode.make(data)
        buf = io.BytesIO()
        qr.save(buf, format='PNG')
        buf.seek(0)
        return buf.read()
    except ImportError:
        logger.warning("Pustaka qrcode tidak terpasang, QR diganti gambar SVG pengganti")

    # Fallback: SVG minimalis (untuk dev tanpa qrcode)
    svg = f'''<svg xmlns="http://www.w3.org/2000/svg" width="{size}" height="{size}">
  <rect width="{size}" height="{size}" fill="white"/>
  <text x="50%" y="45%" text-anchor="middle" font-size="12" fill="#333">QR: {data[:20]}</text>
  <text x="50%" y="60%" text-anchor="middle" font-size="10" fill="#666">(Install: pip install qrcode)</text>
</svg>'''
    return svg.encode()


def qr_base64(data: str) -> dict:
    """Return QR sebagai base64 data URI + raw bytes."""
    raw = buat_qr_png(data)
    is_svg = raw[:4] == b'<svg' or raw[:5] == b'<?xml'
    mime = 'image/svg+xml' if is_svg else 'image/png'
    b64  = base64.b64encode(raw).decode()
    return {
        'data_uri': f'data:{mime};base64,{b64}',
        'mime':     mime,
        'size':     len(raw),
    }


# ── WhatsApp Fonnte ─────────────────────────────────────
def kirim_wa(nomor_tujuan: str, pesan: str, token: str) -> dict:
    """
    Kirim pesan WA via Fonnte API.
    Returns: { ok: bool, response: dict, error: str|None }
    """
    if not token:
        return {'ok': False, 'error': 'Token WA belum dikonfigurasi'}

    url     = 'https://api.fonnte.com/send'
    payload = urllib.parse.urlencode({
        'target':  nomor_tujuan,
        'message': pesan,
    }).encode()

    req = urllib.request.Request(
        url, data=payload, method='POST',
        headers={
            'Authorization': token,
            'Content-Type':  'application/x-www-form-urlencoded',
        }
    )
    try:
        with urllib.request.urlopen(req, timeout=10) as resp:
            body = json.loads(resp.read().decode())
            ok   = body.get('status') is True or body.get('status') == 'true'
            return {'ok': ok, 'response': body, 'error': None if ok else body.get('reason')}
    except Exception as e:
        logger.error(f'WA send error: {e}')
        return {'ok': False, 'error': str(e), 'response': {}}


def pesan_scan(id_kayu: str, aksi: str, jenis: str,
               kode_tpk: str, petugas: str, waktu: str) -> str:
    """Template pesan WA untuk notifikasi scan."""
    ikon = '🔵' if aksi == 'MASUK' else '🟡'
    return (
        f"{ikon} *SCAN KAYU - {aksi}*\n"
        f"━━━━━━━━━━━━━━━━━━\n"
        f"ID Kayu : *{id_kayu}*\n"
        f"Jenis   : {jenis}\n"
        f"TPK     : {kode_tpk}\n"
        f"Petugas : {petugas}\n"
        f"Waktu   : {waktu}\n"
        f"━━━━━━━━━━━━━━━━━━\n"
        f"_SIPUHH · PT. ITCI Kartika Utama_"
    )
