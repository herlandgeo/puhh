//! `/api/auth/*` bagian manajemen user — padanan `routes/auth.py`:
//! daftar user, buat/ubah/nonaktifkan, ganti password, denyut online, setup admin awal.
//!
//! Login/refresh/logout/me ada di `auth.rs` (masih di balik `RS_AUTH=1`); quick-login dan
//! token perangkat masih Flask.
//!
//! Beda yang disengaja: `_pastikan_kolom_online` (ALTER TABLE ... IF NOT EXISTS) tidak
//! ditiru — kolom `last_seen`/`last_halaman` sudah dibuat migrasi 0051, dan skema milik Alembic.

use crate::auth::AppState;
use crate::db::{self, Param};
use crate::guard::{role_level, ApiError, AuthUser};
use crate::py::{benar, sql, Badan};
use axum::{
    extract::{Path, State},
    http::StatusCode,
    response::{IntoResponse, Response},
    routing::{get, post, put},
    Json, Router,
};
use serde_json::{json, Map, Value};

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/auth/users", get(daftar_user))
        .route("/api/auth/ping", post(ping))
        .route("/api/auth/online", get(online))
        .route("/api/auth/user", post(buat_user))
        .route("/api/auth/user/{id}", put(ubah_user).delete(nonaktifkan_user))
        .route("/api/auth/user/{id}/password", put(ganti_password))
        .route("/api/auth/setup", post(setup_admin))
}

type Hasil = Result<Response, ApiError>;
type D = Map<String, Value>;

const BATAS_ONLINE_DETIK: i32 = 180;
/// `VALID_ROLES` = ROLE_LEVEL + industri.
const ROLE_SAH: [&str; 6] = ["viewer", "monitor", "operator", "admin", "superadmin", "industri"];

fn galat(status: StatusCode, msg: &str) -> Hasil {
    Err(ApiError::new(status, msg))
}

/// Galat yang di Flask berupa exception tak tertangkap (500).
fn galat_server() -> ApiError {
    ApiError::new(StatusCode::INTERNAL_SERVER_ERROR, "Terjadi kesalahan pada server")
}

/// `int(get_jwt_identity())`.
fn id_saya(u: &AuthUser) -> Result<i32, ApiError> {
    u.0.sub.parse().map_err(|_| galat_server())
}

/// `f"Role tidak valid. Pilih: {sorted(VALID_ROLES)}"`.
fn pesan_role() -> String {
    let mut r = ROLE_SAH.to_vec();
    r.sort();
    format!("Role tidak valid. Pilih: [{}]", r.iter().map(|s| format!("'{s}'")).collect::<Vec<_>>().join(", "))
}

/// `v in VALID_ROLES` (bukan teks → tidak ada di himpunan).
fn role_sah(v: Option<&Value>) -> bool {
    matches!(v, Some(Value::String(s)) if ROLE_SAH.contains(&s.as_str()))
}

/// Teks yang dipakai Python sebagai `str` (`.lower()`, `.encode()`); selain teks → 500.
fn teks<'a>(d: &'a D, k: &str) -> Result<&'a str, ApiError> {
    d.get(k).and_then(Value::as_str).ok_or_else(galat_server)
}

/// `bcrypt.hashpw(pw, gensalt(12))` — berat, jangan di thread async.
async fn hash_password(pw: &str) -> Result<String, ApiError> {
    let pw = pw.to_string();
    tokio::task::spawn_blocking(move || bcrypt::hash(pw, 12))
        .await
        .map_err(|_| galat_server())?
        .map_err(|_| galat_server())
}

/// `check_password`: galat apa pun = tidak cocok.
async fn cek_password(pw: String, hash: String) -> bool {
    tokio::task::spawn_blocking(move || bcrypt::verify(pw, &hash).unwrap_or(false))
        .await
        .unwrap_or(false)
}

/// `bagian` dari badan: kosong/null = tanpa bagian; selain itu wajib ada di master Bagian.
async fn bagian_sah(c: &mut sqlx::PgConnection, v: Option<&Value>) -> Result<Option<String>, ApiError> {
    let nama = match v {
        None | Some(Value::Null) => return Ok(None),
        Some(Value::String(t)) if t.trim().is_empty() => return Ok(None),
        Some(Value::String(t)) => t.trim().to_string(),
        _ => return Err(ApiError::new(StatusCode::BAD_REQUEST, "Bagian tidak valid")),
    };
    let ada = db::satu(c, sqlx::query("SELECT 1 AS ok FROM m_bagian WHERE nama=$1").bind(&nama)).await?.is_some();
    if !ada {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, &format!("Bagian '{nama}' tidak ada di Master → Bagian")));
    }
    Ok(Some(nama))
}

fn obj(r: Option<db::Baris>) -> Value {
    r.map(Value::Object).unwrap_or(Value::Null)
}

// ── daftar & online ────────────────────────────────────────

async fn daftar_user(u: AuthUser, State(s): State<AppState>) -> Hasil {
    u.butuh_izin(&s.pool, "lihat_users").await?;
    let v = db::daftar(
        &s.pool,
        sqlx::query(
            "SELECT id, username, nama, jabatan, no_hp, role, status,
                    last_login, created_at, to_jsonb(m_user)->>'bagian' AS bagian
             FROM m_user ORDER BY role, nama",
        ),
    )
    .await?;
    Ok(Json(v).into_response())
}

async fn ping(u: AuthUser, State(s): State<AppState>, Badan(d): Badan) -> Hasil {
    // str(d.get("halaman") or "")[:120]
    let halaman: String = match d.get("halaman") {
        v if benar(v) => crate::py::str_py(v.unwrap()).chars().take(120).collect(),
        _ => String::new(),
    };
    let id = id_saya(&u)?;
    // Tulis hanya bila denyut sebelumnya > 25 detik lalu (tab ganda tak menambah beban tulis).
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    db::jalankan(
        &mut c,
        sqlx::query(
            "UPDATE m_user SET last_seen = NOW(), last_halaman = $1
             WHERE id = $2 AND (last_seen IS NULL OR last_seen < NOW() - INTERVAL '25 seconds')",
        )
        .bind(halaman)
        .bind(id),
    )
    .await?;
    Ok(Json(json!({ "ok": true })).into_response())
}

async fn online(u: AuthUser, State(s): State<AppState>) -> Hasil {
    u.butuh_role("superadmin")?;
    let rows = db::daftar(
        &s.pool,
        sqlx::query(
            "SELECT id, username, nama, role, last_seen, last_halaman,
                    EXTRACT(EPOCH FROM (NOW() - last_seen))::int AS detik_lalu
             FROM m_user
             WHERE status = 'Aktif' AND last_seen > NOW() - make_interval(secs => $1)
             ORDER BY last_seen DESC",
        )
        .bind(BATAS_ONLINE_DETIK),
    )
    .await?;
    Ok(Json(json!({ "batas_detik": BATAS_ONLINE_DETIK, "online": rows })).into_response())
}

// ── buat / ubah / nonaktifkan ──────────────────────────────

async fn buat_user(u: AuthUser, State(s): State<AppState>, Badan(d): Badan) -> Hasil {
    u.butuh_role("superadmin")?;
    let kurang: Vec<&str> =
        ["username", "nama", "password", "role"].into_iter().filter(|f| !benar(d.get(*f))).collect();
    if !kurang.is_empty() {
        return galat(StatusCode::BAD_REQUEST, &format!("Field wajib: {}", kurang.join(", ")));
    }
    if !role_sah(d.get("role")) {
        return galat(StatusCode::BAD_REQUEST, &pesan_role());
    }
    let username = teks(&d, "username")?.to_lowercase();

    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    if db::satu(&mut c, sqlx::query("SELECT id FROM m_user WHERE username=$1").bind(&username)).await?.is_some() {
        return galat(StatusCode::CONFLICT, "Username sudah dipakai");
    }
    let bagian = bagian_sah(&mut c, d.get("bagian")).await?;
    let pw = teks(&d, "password")?;
    // sama dengan setup & ganti password: layar saja tidak cukup
    if pw.chars().count() < 8 {
        return galat(StatusCode::BAD_REQUEST, "Password minimal 8 karakter");
    }
    let hash = hash_password(pw).await?;
    let mut p = Param::default();
    let mut sql_ins = format!(
        "INSERT INTO m_user (username, nama, jabatan, no_hp, password_hash, role)
         VALUES ({}, {}, {}, {}, {}, {}::text::role_user)
         RETURNING id, username, nama, jabatan, role, status, created_at",
        p.ikat(Some(username)),
        p.ikat(sql(d.get("nama"))),
        p.ikat(sql(d.get("jabatan"))),
        p.ikat(sql(d.get("no_hp"))),
        p.ikat(Some(hash)),
        p.ikat(sql(d.get("role"))),
    );
    // kolom bagian hanya disebut bila diisi: basis data lama tanpa kolom itu tetap bisa menambah user
    if let Some(b) = bagian {
        let n = p.ikat(Some(b));
        sql_ins = sql_ins
            .replace("password_hash, role)", "password_hash, role, bagian)")
            .replace("::text::role_user)", &format!("::text::role_user, {n})"));
    }
    let user = db::satu(&mut c, p.kueri(&sql_ins)).await?;
    Ok((StatusCode::CREATED, Json(json!({ "ok": true, "user": obj(user) }))).into_response())
}

async fn ubah_user(u: AuthUser, State(s): State<AppState>, Path(id): Path<i32>, Badan(d): Badan) -> Hasil {
    u.butuh_izin(&s.pool, "tambah_user").await?;
    let saya = id_saya(&u)?;
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;

    let target = db::satu(&mut c, sqlx::query("SELECT role FROM m_user WHERE id=$1").bind(id)).await?;
    let Some(target) = target else {
        return galat(StatusCode::NOT_FOUND, "User tidak ditemukan");
    };
    // akun pemanggil sudah tak ada di DB → Flask TypeError (500)
    let sekarang = db::satu(&mut c, sqlx::query("SELECT role FROM m_user WHERE id=$1 AND status='Aktif'").bind(saya))
        .await?
        .ok_or_else(galat_server)?;
    let lvl = |b: &db::Baris| role_level(b.get("role").and_then(Value::as_str).unwrap_or(""));
    if lvl(&sekarang) <= lvl(&target) && saya != id {
        return galat(StatusCode::FORBIDDEN, "Tidak boleh edit user dengan role sama atau lebih tinggi");
    }

    let mut boleh: Vec<(&str, &str)> = vec![("nama", ""), ("jabatan", ""), ("no_hp", "")];
    // role & status milik sendiri tak bisa diubah sendiri; role pemanggil dari basis data, bukan token
    if saya != id {
        boleh.push(("status", "::text::status_aktif"));
    }
    if saya != id && sekarang.get("role").and_then(Value::as_str) == Some("superadmin") {
        boleh.push(("role", "::text::role_user"));
        if d.contains_key("role") && !role_sah(d.get("role")) {
            return galat(StatusCode::BAD_REQUEST, &pesan_role());
        }
    }
    let mut p = Param::default();
    let mut sets = Vec::new();
    for (f, cast) in boleh {
        if d.contains_key(f) {
            let n = p.ikat(sql(d.get(f)));
            sets.push(format!("{f}={n}{cast}"));
        }
    }
    // bagian menentukan batasan modul: hanya superadmin, seperti role
    if d.contains_key("bagian") && sekarang.get("role").and_then(Value::as_str) == Some("superadmin") {
        let b = bagian_sah(&mut c, d.get("bagian")).await?;
        sets.push(format!("bagian={}", p.ikat(b)));
    }
    if sets.is_empty() {
        return galat(StatusCode::BAD_REQUEST, "Tidak ada field yang diubah");
    }
    let n = p.ikat(Some(id.to_string()));
    let sql_upd = format!("UPDATE m_user SET {}, updated_at=NOW() WHERE id={n}::int", sets.join(", "));
    db::jalankan(&mut c, p.kueri(&sql_upd)).await?;
    crate::akses::buang_cache(id);
    let user = db::satu(
        &mut c,
        sqlx::query(
            "SELECT id, username, nama, jabatan, no_hp, role, status, to_jsonb(m_user)->>'bagian' AS bagian FROM m_user WHERE id=$1",
        )
        .bind(id),
    )
    .await?;
    Ok(Json(json!({ "ok": true, "user": obj(user) })).into_response())
}

async fn ganti_password(u: AuthUser, State(s): State<AppState>, Path(id): Path<i32>, Badan(d): Badan) -> Hasil {
    let saya = id_saya(&u)?;
    if saya != id && u.role() != "superadmin" {
        return galat(StatusCode::FORBIDDEN, "Hanya superadmin yang bisa ganti password orang lain");
    }
    if saya == id && !s.limiter.izinkan("ganti-password", id, 10, std::time::Duration::from_secs(300)) {
        return galat(StatusCode::TOO_MANY_REQUESTS, "Terlalu banyak percobaan. Coba lagi dalam 5 menit.");
    }
    crate::skema_tambahan::pastikan(&s.pool).await;
    let mut c = db::transaksi(&s.pool, &u.uid()).await?;

    // Password lama hanya diperiksa saat mengganti password sendiri.
    if saya == id {
        let lama = d.get("password_lama");
        if !benar(lama) {
            return galat(StatusCode::BAD_REQUEST, "Password lama wajib diisi");
        }
        let row = db::satu(&mut c, sqlx::query("SELECT password_hash FROM m_user WHERE id=$1").bind(id))
            .await?
            .ok_or_else(galat_server)?;
        let hash = row.get("password_hash").and_then(Value::as_str).unwrap_or("").to_string();
        // bukan teks → .encode() gagal di dalam try → dianggap salah
        let cocok = match lama.and_then(Value::as_str) {
            Some(pw) => cek_password(pw.to_string(), hash).await,
            None => false,
        };
        if !cocok {
            return galat(StatusCode::UNAUTHORIZED, "Password lama salah");
        }
    }

    // `not new_pw or len(new_pw) < 8`: len() menghitung karakter (teks) atau elemen (daftar).
    let baru = d.get("password_baru");
    let pendek = match baru {
        _ if !benar(baru) => true,
        Some(Value::String(t)) => t.chars().count() < 8,
        Some(Value::Array(a)) => a.len() < 8,
        Some(Value::Object(o)) => o.len() < 8,
        _ => return Err(galat_server()), // len(angka/bool) → TypeError
    };
    if pendek {
        return galat(StatusCode::BAD_REQUEST, "Password baru minimal 8 karakter");
    }
    let hash = hash_password(baru.and_then(Value::as_str).ok_or_else(galat_server)?).await?;
    db::jalankan(
        &mut c,
        sqlx::query("UPDATE m_user SET password_hash=$1, updated_at=NOW(), sesi_sejak=to_timestamp($3) WHERE id=$2")
            .bind(hash)
            .bind(id)
            .bind(crate::jwt::now() as f64),
    )
    .await?;
    // perangkat tersimpan ikut dicabut: sandi sering diganti karena bocor
    db::jalankan(&mut c, sqlx::query("DELETE FROM t_remember_token WHERE user_id=$1").bind(id)).await?;
    c.commit().await.map_err(db::galat_db)?;
    crate::akses::buang_cache(id);
    Ok(Json(json!({ "ok": true, "pesan": "Password berhasil diubah" })).into_response())
}

async fn nonaktifkan_user(u: AuthUser, State(s): State<AppState>, Path(id): Path<i32>) -> Hasil {
    u.butuh_role("superadmin")?;
    if id_saya(&u)? == id {
        return galat(StatusCode::BAD_REQUEST, "Tidak bisa menonaktifkan diri sendiri");
    }
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    db::jalankan(
        &mut c,
        sqlx::query("UPDATE m_user SET status='Nonaktif', updated_at=NOW() WHERE id=$1").bind(id),
    )
    .await?;
    crate::akses::buang_cache(id);
    Ok(Json(json!({ "ok": true, "pesan": "User dinonaktifkan" })).into_response())
}

// ── setup admin awal ───────────────────────────────────────

/// Hanya bila belum ada user Aktif; setelah itu selalu 403.
async fn setup_admin(State(s): State<AppState>, Badan(d): Badan) -> Hasil {
    // tanpa token: sipuhh.user_id dikosongkan (koneksi pool bisa membawa milik pemakai sebelumnya)
    let mut c = db::koneksi_tulis(&s.pool, "").await?;
    let n: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM m_user WHERE status='Aktif'")
        .fetch_one(&mut *c)
        .await
        .map_err(db::galat_db)?;
    if n > 0 {
        return galat(StatusCode::FORBIDDEN, "Setup sudah dilakukan. Gunakan login.");
    }
    if ["username", "nama", "password"].iter().any(|f| !benar(d.get(*f))) {
        return galat(StatusCode::BAD_REQUEST, "Isi username, nama, dan password");
    }
    let pw = teks(&d, "password")?;
    if pw.chars().count() < 8 {
        return galat(StatusCode::BAD_REQUEST, "Password minimal 8 karakter");
    }
    let username = teks(&d, "username")?.to_lowercase();
    let hash = hash_password(pw).await?;
    let mut p = Param::default();
    let sql_ins = format!(
        "INSERT INTO m_user (username, nama, jabatan, password_hash, role)
         VALUES ({}, {}, 'Administrator', {}, 'superadmin')
         RETURNING id, username, nama, role",
        p.ikat(Some(username)),
        p.ikat(sql(d.get("nama"))),
        p.ikat(Some(hash)),
    );
    let user = db::satu(&mut c, p.kueri(&sql_ins)).await?;
    Ok((StatusCode::CREATED, Json(json!({ "ok": true, "pesan": "Admin berhasil dibuat", "user": obj(user) })))
        .into_response())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pesan_role_sama_dengan_python() {
        // f"Role tidak valid. Pilih: {sorted(VALID_ROLES)}"
        assert_eq!(
            pesan_role(),
            "Role tidak valid. Pilih: ['admin', 'industri', 'monitor', 'operator', 'superadmin', 'viewer']"
        );
        assert!(role_sah(Some(&json!("industri"))));
        assert!(!role_sah(Some(&json!("root"))));
        assert!(!role_sah(Some(&json!(null))));
        assert!(!role_sah(None));
    }
}
