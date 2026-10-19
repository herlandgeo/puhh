"""Bangkitkan token + hash bcrypt memakai pustaka ASLI backend Flask
(flask-jwt-extended + bcrypt) untuk uji kompatibilitas di compat.rs.

Jalankan: python tests/gen_py_fixtures.py   (dari backend-rs/)
Rahasia di bawah HANYA untuk uji, bukan rahasia produksi.
"""
import datetime
import json
import pathlib

import bcrypt
from flask import Flask
from flask_jwt_extended import JWTManager, create_access_token, create_refresh_token

SECRET = "test-secret-0123456789abcdef0123456789abcdef"

app = Flask(__name__)
app.config.update(
    JWT_SECRET_KEY=SECRET,
    JWT_TOKEN_LOCATION=["headers", "cookies"],
    JWT_COOKIE_CSRF_PROTECT=True,
)
JWTManager(app)

extra = {"username": "herlan", "nama": "Herlan", "role": "operator"}
# Masa berlaku panjang: fixture disimpan di repo, jangan basi setelah 15 menit.
AWET = datetime.timedelta(days=3650)
with app.app_context():
    fx = {
        "secret": SECRET,
        "access_token": create_access_token(
            identity="7", additional_claims=extra, expires_delta=AWET),
        "refresh_token": create_refresh_token(
            identity="7", additional_claims=extra, expires_delta=AWET),
        "expired_token": create_access_token(
            identity="7", additional_claims=extra,
            expires_delta=datetime.timedelta(seconds=-60)),
        "password": "rahasia123",
        "bcrypt_hash": bcrypt.hashpw(b"rahasia123", bcrypt.gensalt(12)).decode(),
    }

out = pathlib.Path(__file__).parent / "fixtures" / "py_compat.json"
out.parent.mkdir(exist_ok=True)
out.write_text(json.dumps(fx, indent=2), encoding="utf-8")
print("tulis", out)
