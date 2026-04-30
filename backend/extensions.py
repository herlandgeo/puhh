"""
extensions.py — Flask extension instances (inisialisasi di app.py via init_app)
"""
from flask_limiter import Limiter
from flask_limiter.util import get_remote_address

# storage_uri="memory://" cukup untuk single-server.
# Ganti ke "redis://redis:6379" kalau nanti pakai Redis.
limiter = Limiter(
    key_func=get_remote_address,
    default_limits=[],
    storage_uri="memory://",
)
