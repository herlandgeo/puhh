"""Arah sebaliknya: token buatan Rust harus diterima flask-jwt-extended asli
dan hash bcrypt Rust harus lolos bcrypt.checkpw Python.

Jalankan SETELAH `cargo test` (yang menulis fixtures/rust_compat.json).
"""
import json
import pathlib
import sys

import bcrypt
from flask import Flask
from flask_jwt_extended import JWTManager, decode_token

fx = json.loads((pathlib.Path(__file__).parent / "fixtures" / "rust_compat.json").read_text("utf-8"))

app = Flask(__name__)
app.config.update(JWT_SECRET_KEY=fx["secret"], JWT_TOKEN_LOCATION=["headers", "cookies"])
JWTManager(app)

gagal = []
with app.app_context():
    a = decode_token(fx["access_token"])
    r = decode_token(fx["refresh_token"])
    for nama, got, want in [
        ("access.type", a["type"], "access"),
        ("access.sub", a["sub"], "7"),
        ("access.role", a["role"], "operator"),
        ("access.username", a["username"], "herlan"),
        ("refresh.type", r["type"], "refresh"),
        ("access.csrf ada", bool(a.get("csrf")), True),
    ]:
        if got != want:
            gagal.append(f"{nama}: {got!r} != {want!r}")

if not bcrypt.checkpw(fx["password"].encode(), fx["bcrypt_hash"].encode()):
    gagal.append("bcrypt hash Rust ditolak Python")

if gagal:
    print("GAGAL:", *gagal, sep="\n  ")
    sys.exit(1)
print("OK: token & bcrypt buatan Rust diterima flask-jwt-extended/bcrypt Python")
