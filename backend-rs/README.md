# backend-rs — backend Rust SIPUHH (pengganti Flask bertahap)

Rencana & kemajuan: `docs/RENCANA_MIGRASI_RUST.md`.

**Pintu depan:** rute yang sudah diporting dilayani Rust; selain itu (termasuk metode yang
belum diporting pada jalur yang sama) diteruskan utuh ke `FLASK_URL` (bawaan
`http://127.0.0.1:5000`). Sudah dilayani Rust: seluruh `/api/master/*` JSON — 13 GET (`src/master.rs`) dan 25 POST/PUT/DELETE
(`src/master_tulis.rs`); unggah/templat Excel master masih Flask. Juga audit, dashboard,
customer/PO, manajemen user (`src/user.rs`) dan admin JSON (`src/admin.rs`) — lihat rencana.
Auth Rust (login, quick-login/token perangkat, forget-device, refresh, logout, me) aktif bawaan;
`RS_AUTH=0` mengembalikannya ke Flask.

Uji paritas terhadap Flask yang sedang jalan:

```bash
python tests/paritas.py        # baca: GET + tulis tanpa token, aman untuk DB mana pun
python tests/paritas_tulis.py  # tulis: HANYA DB uji (menolak selain database lokal sipuhh_uji)
python tests/paritas_auth.py   # auth + pemakaian silang token Flask<->Rust (HANYA DB uji)
```

Untuk uji tulis, Flask & Rust dijalankan dengan `DATABASE_URL` = `TEST_DATABASE_URL` dari
`backend/.env.uji`.

## Modul auth

Eksperimen porting bertahap backend Flask → Rust (axum + sqlx). Belum dipakai produksi,
tidak menyentuh `backend/`. Port bawaan **5001** (`RS_PORT`), Flask tetap 5000.

Sudah: `POST /api/auth/login`, `POST /api/auth/refresh`, `POST /api/auth/logout`,
`GET /api/auth/me`, `GET /api/health`, extractor `AuthUser`/`RefreshUser`, `role_required`,
`edit_required` (`butuh_edit`), `industri_required` (`butuh_industri`), dan middleware
`guard_industri` (padanan `_guard_industri` di `app.py`).

Manajemen user, ganti password, ping/online, dan setup ada di `src/user.rs` (selalu aktif).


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
