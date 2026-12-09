//! `/api/admin/*` JSON — padanan `routes/admin.py`: konfigurasi landing & GitHub,
//! tanda tangan rekap (baca), matriks hak akses, daftar tabel query editor.
//!
//! Berkas (`/uploads/*`, unggah foto/audio/TTD, hapus TTD): `admin_berkas.rs`; query editor: `admin_query.rs`.
//! Backup ZIP (`/backup`): `admin_backup.rs`.

use crate::auth::AppState;
use crate::db::{self, Param};
use crate::guard::{ApiError, AuthUser};
use crate::py::{benar, Badan};
use axum::{
    extract::{Path, State},
    http::StatusCode,
    response::{IntoResponse, Response},
    routing::{get, post, put},
    Json, Router,
};
use serde_json::{json, Map, Value};
use std::collections::BTreeMap;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/admin/landing-config", get(landing_config))
        .route("/api/admin/landing-audio-toggle", post(toggle_audio))
        .route(
            "/api/admin/rekap-ttd-signature",
            get(ttd_signature)
                .post(crate::admin_berkas::unggah_ttd)
                .delete(crate::admin_berkas::hapus_ttd)
                .layer(axum::extract::DefaultBodyLimit::max(50 * 1024 * 1024)),
        )
        .route("/api/admin/config/github", get(github_baca).post(github_simpan))
        .route("/api/admin/tables", get(daftar_tabel))
        .route("/api/admin/permissions", get(daftar_izin))
        .route("/api/admin/permissions/{feature_key}", put(ubah_izin))
}

type Hasil = Result<Response, ApiError>;

fn galat_server() -> ApiError {
    ApiError::new(StatusCode::INTERNAL_SERVER_ERROR, "Terjadi kesalahan pada server")
}

/// `{r["key"]: r["value"] for r in rows}` — nilai NULL tetap `null`.
async fn konfigurasi(s: &AppState, sql: &'static str) -> Result<Map<String, Value>, ApiError> {
    let rows = db::semua(&s.pool, sqlx::query(sql)).await?;
    Ok(rows
        .into_iter()
        .filter_map(|mut r| {
            let k = r.remove("key")?.as_str()?.to_string();
            Some((k, r.remove("value").unwrap_or(Value::Null)))
        })
        .collect())
}

/// `cfg.get(k, "")`.
fn ambil(cfg: &Map<String, Value>, k: &str) -> Value {
    cfg.get(k).cloned().unwrap_or_else(|| json!(""))
}

// ── landing (publik) ───────────────────────────────────────

async fn landing_config(State(s): State<AppState>) -> Hasil {
    // `_` di LIKE sengaja tetap wildcard, sama dengan Flask.
    let cfg = konfigurasi(&s, "SELECT key, value FROM t_app_config WHERE key LIKE 'landing_%'").await?;
    let audio_on = cfg.get("landing_audio_enabled").map_or(true, |v| v.as_str() == Some("true"));
    Ok(Json(json!({
        "photo_url": ambil(&cfg, "landing_photo_url"),
        "audio_url": ambil(&cfg, "landing_audio_url"),
        "audio_enabled": audio_on,
    }))
    .into_response())
}

async fn toggle_audio(u: AuthUser, State(s): State<AppState>, Badan(d): Badan) -> Hasil {
    u.butuh_role("superadmin")?;
    // (get_json() or {}).get("enabled", True); jawaban memantulkan nilai mentahnya
    let enabled = d.get("enabled").cloned().unwrap_or(Value::Bool(true));
    let nilai = if benar(Some(&enabled)) { "true" } else { "false" };
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    db::jalankan(
        &mut c,
        // upsert: basis data tanpa baris ini dulu menjawab "ok" tanpa menyimpan apa-apa
        sqlx::query(
            "INSERT INTO t_app_config (key, value) VALUES ('landing_audio_enabled', $1)
             ON CONFLICT (key) DO UPDATE SET value=$1, updated_at=NOW()",
        )
        .bind(nilai),
    )
    .await?;
    Ok(Json(json!({ "ok": true, "enabled": enabled })).into_response())
}

async fn ttd_signature(_u: AuthUser, State(s): State<AppState>) -> Hasil {
    let mut c = s.pool.acquire().await.map_err(db::galat_db)?;
    let row = db::satu(&mut c, sqlx::query("SELECT value FROM t_app_config WHERE key='rekap_ttd_signature'")).await?;
    let url = row.and_then(|mut r| r.remove("value")).filter(|v| benar(Some(v))).unwrap_or_else(|| json!(""));
    Ok(Json(json!({ "url": url })).into_response())
}

// ── GitHub (cek pembaruan) ─────────────────────────────────

const IZIN_CONFIG: &str = "view_app_config";

async fn github_baca(u: AuthUser, State(s): State<AppState>) -> Hasil {
    u.butuh_izin(&s.pool, IZIN_CONFIG).await?;
    let sa = u.role() == "superadmin";
    let cfg = konfigurasi(&s, "SELECT key, value FROM t_app_config WHERE key IN ('github_repo','github_token')").await?;
    Ok(Json(json!({
        "github_repo": ambil(&cfg, "github_repo"),
        // token hanya untuk superadmin
        "github_token": if sa { ambil(&cfg, "github_token") } else { json!("") },
    }))
    .into_response())
}

async fn github_simpan(u: AuthUser, State(s): State<AppState>, Badan(d): Badan) -> Hasil {
    // sumber pembaruan menentukan installer yang dipasang SEMUA komputer
    u.butuh_role("superadmin")?;
    // (data.get(k) or "").strip(): nilai bukan teks yang "benar" → AttributeError (500)
    let strip = |k: &str| -> Result<String, ApiError> {
        match d.get(k) {
            v if !benar(v) => Ok(String::new()),
            Some(Value::String(t)) => Ok(t.trim().to_string()),
            _ => Err(galat_server()),
        }
    };
    let pasangan = [("github_repo", strip("github_repo")?), ("github_token", strip("github_token")?)];
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    for (k, v) in pasangan {
        db::jalankan(
            &mut c,
            sqlx::query(
                "INSERT INTO t_app_config (key, value) VALUES ($1, $2)
                 ON CONFLICT (key) DO UPDATE SET value=$2, updated_at=NOW()",
            )
            .bind(k)
            .bind(v),
        )
        .await?;
    }
    Ok(Json(json!({ "ok": true })).into_response())
}

// ── query editor: daftar tabel ─────────────────────────────

async fn daftar_tabel(u: AuthUser, State(s): State<AppState>) -> Hasil {
    u.butuh_role("superadmin")?;
    let (tabel, kolom) = tokio::try_join!(
        db::semua(
            &s.pool,
            sqlx::query(
                "SELECT table_name,
                        (SELECT COUNT(*) FROM information_schema.columns
                         WHERE table_name = t.table_name AND table_schema='public') AS col_count
                 FROM information_schema.tables t
                 WHERE table_schema='public' AND table_type='BASE TABLE'
                 ORDER BY table_name",
            ),
        ),
        db::semua(
            &s.pool,
            sqlx::query(
                "SELECT table_name, column_name, data_type
                 FROM information_schema.columns
                 WHERE table_schema='public'
                 ORDER BY table_name, ordinal_position",
            ),
        ),
    )?;
    let mut peta: BTreeMap<String, Vec<Value>> = BTreeMap::new();
    for c in kolom {
        let t = c.get("table_name").and_then(Value::as_str).unwrap_or("").to_string();
        peta.entry(t).or_default().push(json!({ "name": c.get("column_name"), "type": c.get("data_type") }));
    }
    let tables: Vec<Value> = tabel
        .into_iter()
        .map(|r| {
            let nama = r.get("table_name").and_then(Value::as_str).unwrap_or("").to_string();
            json!({
                "name": nama,
                "col_count": r.get("col_count"),
                "columns": peta.remove(&nama).unwrap_or_default(),
            })
        })
        .collect();
    Ok(Json(json!({ "tables": tables })).into_response())
}

// ── matriks hak akses ──────────────────────────────────────

async fn daftar_izin(u: AuthUser, State(s): State<AppState>) -> Hasil {
    // sengaja role_required("admin"), bukan permission_required: operator tak boleh menaikkan haknya
    u.butuh_role("admin")?;
    let v = db::daftar(
        &s.pool,
        sqlx::query(
            "SELECT feature_key, feature_label, feature_group,
                    viewer, monitor, operator, admin_role, superadmin,
                    is_locked, lock_note, sort_order
             FROM m_role_permission
             ORDER BY sort_order, id",
        ),
    )
    .await?;
    Ok(Json(v).into_response())
}

async fn ubah_izin(u: AuthUser, State(s): State<AppState>, Path(fitur): Path<String>, Badan(d): Badan) -> Hasil {
    u.butuh_role("superadmin")?;
    let uid: i32 = u.0.sub.parse().map_err(|_| galat_server())?;
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    let Some(baris) = db::satu(&mut c, sqlx::query("SELECT is_locked FROM m_role_permission WHERE feature_key=$1").bind(&fitur))
        .await?
    else {
        return Err(ApiError::new(StatusCode::NOT_FOUND, "Feature tidak ditemukan"));
    };
    // superadmin selalu lolos (butuh_izin) dan admin pada fitur terkunci diblokir di kode (butuh_edit):
    // mencentangnya hanya membuat matriks menampilkan hak yang tidak berlaku
    if d.contains_key("superadmin") {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "Hak superadmin tidak bisa diubah"));
    }
    if d.contains_key("admin_role") && baris.get("is_locked").and_then(Value::as_bool).unwrap_or(false) {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "Hak admin pada fitur ini terkunci"));
    }
    let mut p = Param::default();
    let mut sets = Vec::new();
    for kol in ["viewer", "monitor", "operator", "admin_role"] {
        if d.contains_key(kol) {
            let n = p.ikat(Some(benar(d.get(kol)).to_string()));
            sets.push(format!("{kol}={n}::boolean"));
        }
    }
    if sets.is_empty() {
        return Ok(Json(json!({ "ok": true })).into_response());
    }
    let n_uid = p.ikat(Some(uid.to_string()));
    let n_key = p.ikat(Some(fitur));
    let sql_upd = format!(
        "UPDATE m_role_permission SET {}, updated_at=NOW(), updated_by={n_uid}::int WHERE feature_key={n_key}",
        sets.join(", ")
    );
    db::jalankan(&mut c, p.kueri(&sql_upd)).await?;
    crate::izin::buang_matriks();
    Ok(Json(json!({ "ok": true })).into_response())
}
