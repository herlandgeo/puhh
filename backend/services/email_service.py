"""
services/email_service.py - Kirim email dengan lampiran via SMTP
Menggunakan smtplib bawaan Python (tidak perlu library tambahan)
"""
import smtplib
import ssl
from email.mime.multipart import MIMEMultipart
from email.mime.text import MIMEText
from email.mime.base import MIMEBase
from email import encoders
from database import query


def _get_config():
    """Ambil konfigurasi SMTP aktif dari DB."""
    return query(
        "SELECT * FROM m_email_config WHERE aktif=TRUE ORDER BY id LIMIT 1",
        one=True
    )


def kirim_email(to_email: str, subject: str, body_html: str,
                attachment_bytes: bytes = None, attachment_name: str = None,
                attachment_mime: str = "application/octet-stream") -> dict:
    """
    Kirim email dengan atau tanpa lampiran.
    Returns: {"ok": True} atau {"ok": False, "error": "..."}
    """
    cfg = _get_config()
    if not cfg:
        return {"ok": False, "error": "Konfigurasi email belum diatur"}

    try:
        msg = MIMEMultipart("mixed")
        msg["Subject"] = subject
        msg["From"]    = f"{cfg['from_name']} <{cfg['from_email']}>"
        msg["To"]      = to_email

        # Body HTML
        msg.attach(MIMEText(body_html, "html", "utf-8"))

        # Lampiran (opsional)
        if attachment_bytes and attachment_name:
            part = MIMEBase(*attachment_mime.split("/", 1))
            part.set_payload(attachment_bytes)
            encoders.encode_base64(part)
            part.add_header(
                "Content-Disposition",
                f'attachment; filename="{attachment_name}"'
            )
            msg.attach(part)

        # Koneksi SMTP
        context = ssl.create_default_context()
        port = int(cfg["smtp_port"])

        if cfg["use_tls"]:
            # STARTTLS (port 587)
            with smtplib.SMTP(cfg["smtp_host"], port, timeout=15) as server:
                server.ehlo()
                server.starttls(context=context)
                server.ehlo()
                server.login(cfg["smtp_user"], cfg["smtp_pass"])
                server.sendmail(cfg["from_email"], to_email, msg.as_bytes())
        else:
            # SSL langsung (port 465)
            with smtplib.SMTP_SSL(cfg["smtp_host"], port, context=context, timeout=15) as server:
                server.login(cfg["smtp_user"], cfg["smtp_pass"])
                server.sendmail(cfg["from_email"], to_email, msg.as_bytes())

        return {"ok": True}

    except smtplib.SMTPAuthenticationError:
        return {"ok": False, "error": "Autentikasi SMTP gagal - cek username/password"}
    except smtplib.SMTPConnectError:
        return {"ok": False, "error": f"Tidak dapat terhubung ke server {cfg['smtp_host']}:{cfg['smtp_port']}"}
    except Exception as e:
        return {"ok": False, "error": str(e)}


def config_tersedia() -> bool:
    return bool(_get_config())
