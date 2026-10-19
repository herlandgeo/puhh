# backend-rs — spike modul auth dalam Rust

Eksperimen porting bertahap backend Flask → Rust (axum + sqlx). Belum dipakai produksi,
tidak menyentuh `backend/`. Port bawaan **5001** (`RS_PORT`), Flask tetap 5000.

Sudah: `POST /api/auth/login`, `POST /api/auth/refresh`, `POST /api/auth/logout`,
`GET /api/auth/me`, `GET /api/health`, extractor `AuthUser`/`RefreshUser`, `role_required`.

Belum: quick-login/remember-token, manajemen user, ganti password, `permission_required`,
`edit_required`, audit/`before_request` guard industri, header IP di belakang proxy.

Token & cookie kompatibel dengan Flask-JWT-Extended (HS256, klaim `csrf`, cookie
`access_token_cookie`/`csrf_access_token`, header `X-CSRF-TOKEN`), jadi sesi lama tetap sah.

## Uji (tanpa DB)

```bash
cd backend-rs
python tests/gen_py_fixtures.py     # token + bcrypt dari pustaka Flask asli
cargo test                          # Python→Rust, extractor, CSRF, role; menulis rust_compat.json
python tests/verify_rust_tokens.py  # Rust→Python
```

## Jalan

Butuh `JWT_SECRET_KEY` dan `DATABASE_URL` (sama seperti `.env` backend). Login menulis
`m_user.last_login`, jadi arahkan ke DB uji, bukan produksi, kecuali memang disengaja.

```bash
cargo run
```
