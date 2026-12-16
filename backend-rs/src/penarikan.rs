//! `/api/penarikan/*` JSON — padanan `routes/penarikan.py` (bagian daftar, tulis `t_penarikan_kayu`,
//! riwayat, petak, ringkasan LHC).
//!
//! `klaim/*`, `tidak-diukur/*`, `rencana-petak`, `petak-rencana`, `bap-excel`.
//!
//! Audit: `_audit` Flask menulis baris manual `t_penarikan_kayu` DI SAMPING trigger DB; keduanya
//! dibuat di sini juga. Data lama/baru memakai `_serialize` (isoformat, NUMERIC → float).

use crate::auth::AppState;
use crate::db::{self, Baris, Param};
use crate::diameter::{sql_kelas_expr, KELAS_ORDER};
use crate::guard::{ApiError, AuthUser};
use crate::py::{arg, arg_int, benar, bulat2, float_py, galat_500, int_py, repr_float, sql, str_py, strip_atau_kosong, Badan};
use axum::{
    extract::{ConnectInfo, DefaultBodyLimit, Multipart, Path, Query, State},
    http::{header, StatusCode},
    response::{IntoResponse, Response},
    routing::{delete, get, post, put},
    Json, Router,
};
use serde_json::{json, Map, Value};
use std::{collections::HashMap, net::SocketAddr};

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/penarikan", get(daftar).post(buat))
        .route("/api/penarikan/petak-list", get(petak_list))
        .route("/api/penarikan/rekap-bulanan", get(rekap_bulanan))
        .route("/api/penarikan/lhc-summary", get(lhc_summary))
        .route("/api/penarikan/kelas-diameter", get(kelas_diameter))
        .route("/api/penarikan/petak-rencana", get(petak_rencana))
        .route("/api/penarikan/neraca", get(neraca))
        .route("/api/penarikan/neraca/download", get(neraca_download))
        .route("/api/penarikan/rekap-pengukuran", get(rekap_pengukuran))
        .route("/api/penarikan/rekap-pengukuran/download", get(rekap_download))
        .route("/api/penarikan/tidak-diukur", get(tdk_daftar).post(tdk_buat))
        .route("/api/penarikan/tidak-diukur/{rid}", put(tdk_ubah).delete(tdk_hapus))
        .route("/api/penarikan/rencana-petak", get(detail_rencana_petak))
        .route("/api/penarikan/klaim", get(klaim_daftar).post(klaim_buat))
        .route("/api/penarikan/klaim/resolve", post(klaim_resolve))
        .route("/api/penarikan/klaim/tracking", get(klaim_tracking))
        .route("/api/penarikan/klaim/rekap", get(klaim_rekap))
        .route("/api/penarikan/klaim/export", get(klaim_export))
        .route("/api/penarikan/template", get(templat_penarikan))
        .route("/api/penarikan/upload", post(unggah_penarikan).layer(DefaultBodyLimit::max(50 * 1024 * 1024)))
        .route("/api/penarikan/tidak-diukur/template", get(templat_tidak_diukur))
        .route("/api/penarikan/tidak-diukur/upload", post(unggah_tidak_diukur).layer(DefaultBodyLimit::max(50 * 1024 * 1024)))
        .route("/api/penarikan/rekap-pengukuran/belum-klaim", get(belum_klaim_export))
        .route("/api/penarikan/klaim/{id_kayu}", delete(klaim_hapus))
        .route("/api/penarikan/hapus-semua", post(hapus_semua))
        .route("/api/penarikan/{id}", put(ubah).delete(hapus))
        .route("/api/penarikan/{id}/history", get(riwayat))
}

type Hasil = Result<Response, ApiError>;
type Q = Query<HashMap<String, String>>;
fn berhasil(status: StatusCode, v: Value) -> Hasil {
    Ok((status, Json(v)).into_response())
}

fn salah(pesan: &str) -> Hasil {
    berhasil(StatusCode::BAD_REQUEST, json!({ "error": pesan }))
}

/// `_num(v)`: `float(v) if v not in (None, "") else None`; galat konversi → None.
fn num_opt(v: Option<&Value>) -> Option<f64> {
    match v {
        None | Some(Value::Null) => None,
        Some(Value::String(t)) if t.is_empty() => None,
        v => float_py(v),
    }
}

/// `_int(v)`: `int(v) if v not in (None, "") else None`; galat konversi → None.
fn int_opt(v: Option<&Value>) -> Option<i64> {
    match v {
        None | Some(Value::Null) => None,
        Some(Value::String(t)) if t.is_empty() => None,
        v => int_py(v),
    }
}

/// `v or None` → teks SQL.
fn teks_atau_null(v: Option<&Value>) -> Option<String> {
    if benar(v) { sql(v) } else { None }
}

/// Audit manual `t_penarikan_kayu` (padanan `_audit`). Peer address = `request.remote_addr`.
async fn catat_audit(
    c: &mut sqlx::PgConnection,
    aksi: &str,
    id: i32,
    lama: Option<&Baris>,
    baru: Option<&Map<String, Value>>,
    uid: Option<i32>,
    ip: &str,
) -> Result<(), ApiError> {
    sqlx::query(
        "INSERT INTO audit_log(tabel, record_id, aksi, data_lama, data_baru, user_id, ip_address)
         VALUES('t_penarikan_kayu', $1, $2, $3::jsonb, $4::jsonb, $5, $6)",
    )
    .bind(id.to_string())
    .bind(aksi)
    .bind(lama.map(|m| Value::Object(m.clone()).to_string()))
    .bind(baru.map(|m| Value::Object(m.clone()).to_string()))
    .bind(uid)
    .bind(ip)
    .execute(c)
    .await
    .map_err(db::galat_db)?;
    Ok(())
}

// ── daftar ─────────────────────────────────────────────────

async fn daftar(_u: AuthUser, State(s): State<AppState>, Query(a): Q) -> Hasil {
    let page = arg_int(&a, "page", 1)?;
    let per_page = arg_int(&a, "per_page", 50)?;
    let mut p = Param::default();
    let mut w = vec!["1=1".to_string()];
    if !arg(&a, "kode_blok").is_empty() {
        w.push(format!("p.kode_blok = {}", p.ikat_str(arg(&a, "kode_blok"))));
    }
    let id_petak = arg(&a, "id_petak");
    if !id_petak.is_empty() {
        // beberapa petak dipisah koma (IN), satu petak → LIKE; huruf besar dan spasi diabaikan
        let daftar: Vec<String> = id_petak.split(',').map(|x| x.trim().to_uppercase()).filter(|x| !x.is_empty()).collect();
        if daftar.len() > 1 {
            let ph: Vec<String> = daftar.iter().map(|x| p.ikat_str(x)).collect();
            w.push(format!("UPPER(TRIM(p.id_petak)) IN ({})", ph.join(",")));
        } else if let Some(satu) = daftar.first() {
            w.push(format!("UPPER(TRIM(p.id_petak)) LIKE {}", p.ikat(Some(format!("%{satu}%")))));
        }
    }
    if !arg(&a, "tgl_dari").is_empty() {
        w.push(format!("p.tanggal >= {}::date", p.ikat_str(arg(&a, "tgl_dari"))));
    }
    if !arg(&a, "tgl_ke").is_empty() {
        w.push(format!("p.tanggal <= {}::date", p.ikat_str(arg(&a, "tgl_ke"))));
    }
    if !arg(&a, "bulan").is_empty() {
        w.push(format!("EXTRACT(MONTH FROM p.tanggal) = {}::int", p.ikat_str(arg(&a, "bulan"))));
    }
    if !arg(&a, "tahun").is_empty() {
        w.push(format!("EXTRACT(YEAR FROM p.tanggal) = {}::int", p.ikat_str(arg(&a, "tahun"))));
    }
    let wstr = w.join(" AND ");
    // total pohon seluruh hasil penyaring (bukan hanya halaman yang dikirim)
    let sql_n = format!("SELECT COUNT(*) AS n, COALESCE(SUM(p.jumlah_pohon),0)::bigint AS pohon FROM t_penarikan_kayu p WHERE {wstr}");
    let mut p2 = Param(p.0.clone());
    let n_lim = p2.ikat(Some(per_page.to_string()));
    let n_off = p2.ikat(Some(((page - 1) * per_page).to_string()));
    let sql_rows = format!(
        "SELECT p.*, b.nama_blok, k.nama_kontraktor
         FROM t_penarikan_kayu p
         LEFT JOIN m_blok_rkt b ON b.kode_blok = p.kode_blok
         LEFT JOIN m_kontraktor k ON k.kode_kontraktor = p.kode_kontraktor
         WHERE {wstr}
         ORDER BY p.tanggal DESC, p.kode_blok, p.id_petak
         LIMIT {n_lim}::bigint OFFSET {n_off}::bigint"
    );
    let mut h = db::banyak(&s.pool, &[(&sql_n, &p), (&sql_rows, &p2)]).await?.into_iter();
    let (total, rows) = (h.next().unwrap_or_default(), db::jadi_daftar(h.next().unwrap_or_default()));
    let pohon = total.first().and_then(|r| r.get("pohon")).and_then(Value::as_i64).unwrap_or(0);
    let total = total.first().and_then(|r| r.get("n")).and_then(Value::as_i64).unwrap_or(0);
    berhasil(
        StatusCode::OK,
        json!({ "total": total, "total_pohon": pohon, "page": page, "per_page": per_page, "data": rows }),
    )
}

/// Rekap penarikan per blok × petak × bulan (YYYY-MM); layar memutarnya jadi kolom bulan.
/// Penyaring: `tahun`, `tgl_dari`, `tgl_ke`, `kode_blok`.
async fn rekap_bulanan(_u: AuthUser, State(s): State<AppState>, Query(a): Q) -> Hasil {
    let mut p = Param::default();
    let mut w = vec!["p.tanggal IS NOT NULL".to_string()];
    if !arg(&a, "kode_blok").is_empty() {
        w.push(format!("p.kode_blok = {}", p.ikat_str(arg(&a, "kode_blok"))));
    }
    if !arg(&a, "tahun").is_empty() {
        w.push(format!("EXTRACT(YEAR FROM p.tanggal) = {}::int", p.ikat_str(arg(&a, "tahun"))));
    }
    if !arg(&a, "tgl_dari").is_empty() {
        w.push(format!("p.tanggal >= {}::date", p.ikat_str(arg(&a, "tgl_dari"))));
    }
    if !arg(&a, "tgl_ke").is_empty() {
        w.push(format!("p.tanggal <= {}::date", p.ikat_str(arg(&a, "tgl_ke"))));
    }
    let sql = format!(
        "SELECT p.kode_blok, MAX(b.nama_blok) AS nama_blok, UPPER(TRIM(p.id_petak)) AS id_petak,
                TO_CHAR(p.tanggal, 'YYYY-MM') AS bulan,
                COALESCE(SUM(p.jumlah_pohon),0)::int AS pohon, COALESCE(SUM(p.jumlah_tebangan),0)::int AS tebangan,
                COALESCE(SUM(p.volume_m3),0)::float8 AS volume
         FROM t_penarikan_kayu p LEFT JOIN m_blok_rkt b ON b.kode_blok = p.kode_blok
         WHERE {}
         GROUP BY p.kode_blok, UPPER(TRIM(p.id_petak)), TO_CHAR(p.tanggal, 'YYYY-MM')
         ORDER BY p.kode_blok, 3, 4",
        w.join(" AND ")
    );
    let rows = db::daftar(&s.pool, p.kueri(&sql)).await?;
    berhasil(StatusCode::OK, json!({ "data": rows }))
}

// ── petak & ringkasan LHC ──────────────────────────────────

async fn petak_list(_u: AuthUser, State(s): State<AppState>, Query(a): Q) -> Hasil {
    let kode = arg(&a, "kode_blok");
    let rows = if kode.is_empty() {
        db::daftar(
            &s.pool,
            sqlx::query("SELECT DISTINCT kode_blok, id_petak FROM t_lhc WHERE id_petak IS NOT NULL ORDER BY kode_blok, id_petak"),
        )
        .await?
    } else {
        db::daftar(
            &s.pool,
            sqlx::query("SELECT DISTINCT id_petak FROM t_lhc WHERE kode_blok=$1 AND id_petak IS NOT NULL ORDER BY id_petak")
                .bind(kode.to_string()),
        )
        .await?
    };
    berhasil(StatusCode::OK, rows)
}

async fn lhc_summary(_u: AuthUser, State(s): State<AppState>, Query(a): Q) -> Hasil {
    let kode = arg(&a, "kode_blok");
    let mut p = Param::default();
    let w = if kode.is_empty() { "1=1".to_string() } else { format!("l.kode_blok = {}", p.ikat_str(kode)) };
    let sql_q = format!(
        "SELECT l.kode_blok, l.id_petak, b.nama_blok, b.luas_ha,
                COUNT(*) AS jumlah_pohon,
                ROUND(SUM(l.volume_m3)::numeric, 2) AS volume_m3
         FROM t_lhc l
         LEFT JOIN m_blok_rkt b ON b.kode_blok = l.kode_blok
         WHERE {w}
         GROUP BY l.kode_blok, l.id_petak, b.nama_blok, b.luas_ha
         ORDER BY l.kode_blok, l.id_petak"
    );
    berhasil(StatusCode::OK, db::daftar(&s.pool, p.kueri(&sql_q)).await?)
}

async fn kelas_diameter(_u: AuthUser) -> Hasil {
    berhasil(StatusCode::OK, json!(KELAS_ORDER))
}

// ── rencana petak (untuk mengisi kolom yang tidak diketik) ──

/// `_rencana_petak(petak, tahun, kode_blok)`: baris rencana operasional terbaru untuk petak.
async fn rencana_petak(
    c: &mut sqlx::PgConnection,
    petak: &str,
    tahun: Option<&str>,
    kode_blok: &str,
) -> Result<Option<Baris>, ApiError> {
    if petak.is_empty() {
        return Ok(None);
    }
    let mut p = Param::default();
    let mut w = vec![format!("UPPER(TRIM(r.petak)) = UPPER(TRIM({}))", p.ikat_str(petak))];
    if let Some(t) = tahun.filter(|t| !t.is_empty()) {
        // int(tahun): teks bukan angka → ValueError (500)
        let n = int_py(Some(&Value::String(t.to_string()))).ok_or_else(galat_500)?;
        w.push(format!("r.tahun = {}::int", p.ikat(Some(n.to_string()))));
    }
    if !kode_blok.is_empty() {
        w.push(format!(
            "UPPER(REGEXP_REPLACE(r.kode_blok,'[^A-Za-z0-9]','','g')) = UPPER(REGEXP_REPLACE({},'[^A-Za-z0-9]','','g'))",
            p.ikat_str(kode_blok)
        ));
    }
    let sql_q = format!(
        "SELECT r.tahun, r.kode_blok, r.petak, r.luas_ha::float AS luas_ha, r.pohon,
                r.volume_m3::float AS volume_m3, r.bulan_penebangan, r.bulan_pengukuran, r.bulan_lhp,
                r.kode_kontraktor, k.nama_kontraktor
         FROM m_rencana_operasional r
         LEFT JOIN m_kontraktor k ON k.kode_kontraktor = r.kode_kontraktor
         WHERE {}
         ORDER BY r.tahun DESC LIMIT 1",
        w.join(" AND ")
    );
    db::satu(c, p.kueri(&sql_q)).await
}

/// `_kode_kontraktor(teks)`: kode bila cocok (kode atau nama), selain itu 20 karakter pertama huruf besar.
async fn kode_kontraktor(c: &mut sqlx::PgConnection, teks: &str) -> Result<Option<String>, ApiError> {
    let t = teks.trim();
    if t.is_empty() {
        return Ok(None);
    }
    let r = db::satu(
        c,
        sqlx::query(
            "SELECT kode_kontraktor FROM m_kontraktor
             WHERE UPPER(TRIM(kode_kontraktor)) = UPPER($1) OR UPPER(TRIM(nama_kontraktor)) = UPPER($1)
             LIMIT 1",
        )
        .bind(t),
    )
    .await?;
    Ok(match r {
        Some(row) => row.get("kode_kontraktor").and_then(Value::as_str).map(String::from),
        None => Some(t.chars().take(20).collect::<String>().to_uppercase()),
    })
}

// ── tulis ──────────────────────────────────────────────────

async fn buat(
    u: AuthUser,
    State(s): State<AppState>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    Badan(d): Badan,
) -> Hasil {
    u.butuh_role("operator")?;
    if !benar(d.get("id_petak")) {
        return salah("Petak wajib diisi");
    }
    if !benar(d.get("tanggal")) {
        return salah("Tanggal penarikan wajib diisi");
    }
    let petak = match d.get("id_petak") {
        Some(Value::String(t)) => t.clone(),
        _ => return Err(galat_500()),
    };
    // d.get("tahun") or (str(tanggal)[:4] or None)
    let tahun = if benar(d.get("tahun")) {
        Some(str_py(d.get("tahun").unwrap()))
    } else {
        Some(str_py(d.get("tanggal").unwrap()).chars().take(4).collect::<String>()).filter(|t| !t.is_empty())
    };
    let kode_arg = if benar(d.get("kode_blok")) { str_py(d.get("kode_blok").unwrap()) } else { String::new() };

    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    let ren = rencana_petak(&mut c, &petak, tahun.as_deref(), &kode_arg).await?;
    let ren_blok = ren.as_ref().and_then(|r| r.get("kode_blok")).and_then(Value::as_str).unwrap_or("").to_string();
    let kode_blok = if benar(d.get("kode_blok")) {
        strip_atau_kosong(d.get("kode_blok"))?
    } else {
        ren_blok.trim().to_string()
    };
    if kode_blok.is_empty() {
        return salah("Blok tidak ditemukan. Isi Rencana Operasional untuk petak ini lebih dulu, atau pilih blok.");
    }
    let ren_luas = ren.as_ref().and_then(|r| r.get("luas_ha")).and_then(Value::as_f64);
    let ren_volume = ren.as_ref().and_then(|r| r.get("volume_m3")).and_then(Value::as_f64);
    let luas = if matches!(d.get("luas_ha"), None | Some(Value::Null)) || d.get("luas_ha") == Some(&json!("")) {
        ren_luas
    } else {
        num_opt(d.get("luas_ha"))
    };
    let volume = if matches!(d.get("volume_m3"), None | Some(Value::Null)) || d.get("volume_m3") == Some(&json!("")) {
        ren_volume
    } else {
        num_opt(d.get("volume_m3"))
    };
    let ren_kontraktor = ren.as_ref().and_then(|r| r.get("kode_kontraktor")).and_then(Value::as_str).map(String::from);
    let kontraktor_arg = if benar(d.get("kode_kontraktor")) {
        str_py(d.get("kode_kontraktor").unwrap())
    } else {
        ren_kontraktor.unwrap_or_default()
    };
    let kontraktor = kode_kontraktor(&mut c, &kontraktor_arg).await?;
    let created_by = u.0.username.clone().filter(|x| !x.is_empty()).unwrap_or_else(|| u.0.sub.clone());

    let mut p = Param::default();
    let sql_ins = format!(
        "INSERT INTO t_penarikan_kayu
            (kode_blok, id_petak, tanggal_tebang, jumlah_tebangan, tanggal, jumlah_pohon, luas_ha, volume_m3,
             keterangan, no_bap, kode_kontraktor, created_by)
         VALUES ({}, {}, {}::date, {}::int, {}::date, {}::int, {}::numeric, {}::numeric, {}, {}, {}, {})
         RETURNING id, kode_blok, id_petak, tanggal_tebang, jumlah_tebangan, tanggal, jumlah_pohon,
                   luas_ha::float AS luas_ha, volume_m3::float AS volume_m3, keterangan, no_bap,
                   kode_kontraktor, created_by, created_at",
        p.ikat(Some(kode_blok)),
        p.ikat(Some(strip_atau_kosong(d.get("id_petak"))?.to_uppercase())),
        p.ikat(teks_atau_null(d.get("tanggal_tebang"))),
        p.ikat(int_opt(d.get("jumlah_tebangan")).map(|n| n.to_string())),
        p.ikat(sql(d.get("tanggal"))),
        p.ikat(int_opt(d.get("jumlah_pohon")).map(|n| n.to_string())),
        p.ikat(luas.map(repr_float)),
        p.ikat(volume.map(repr_float)),
        p.ikat(teks_atau_null(d.get("keterangan"))),
        p.ikat(teks_atau_null(d.get("no_bap"))),
        p.ikat(kontraktor),
        p.ikat(Some(created_by)),
    );
    let row = p.kueri(&sql_ins).fetch_one(&mut *c).await.map_err(db::galat_db)?;
    let r_json = db::baris_ke_json(&row);
    let r_audit = db::baris_ke_json_iso(&row);
    let id = r_audit.get("id").and_then(Value::as_i64).unwrap_or(0) as i32;
    let uid = u.0.sub.parse::<i32>().ok();
    catat_audit(&mut c, "INSERT", id, None, Some(&r_audit), uid, &addr.ip().to_string()).await?;
    berhasil(StatusCode::CREATED, json!({ "ok": true, "data": r_json }))
}

async fn ubah(
    u: AuthUser,
    State(s): State<AppState>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    Path(id): Path<i32>,
    Badan(d): Badan,
) -> Hasil {
    u.butuh_role("operator")?;
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    let Some(row) = sqlx::query("SELECT * FROM t_penarikan_kayu WHERE id=$1").bind(id).fetch_optional(&mut *c).await.map_err(db::galat_db)?
    else {
        return berhasil(StatusCode::NOT_FOUND, json!({ "error": "Tidak ditemukan" }));
    };
    let lama_iso = db::baris_ke_json_iso(&row);

    const KOLOM: [(&str, &str); 11] = [
        ("kode_blok", ""),
        ("id_petak", ""),
        ("tanggal_tebang", "::date"),
        ("jumlah_tebangan", "::int"),
        ("tanggal", "::date"),
        ("jumlah_pohon", "::int"),
        ("luas_ha", "::numeric"),
        ("volume_m3", "::numeric"),
        ("keterangan", ""),
        ("no_bap", ""),
        ("kode_kontraktor", ""),
    ];
    let mut p = Param::default();
    let mut sets = Vec::new();
    for (kolom, cast) in KOLOM {
        if let Some(v) = d.get(kolom) {
            // string kosong (sesudah strip) → NULL; nilai lain diteruskan apa adanya
            let nilai = match v {
                Value::String(t) if t.trim().is_empty() => None,
                v => sql(Some(v)),
            };
            sets.push(format!("{kolom}={}{cast}", p.ikat(nilai)));
        }
    }
    if sets.is_empty() {
        return salah("Tidak ada perubahan");
    }
    sets.push("updated_at=NOW()".to_string());
    let n_id = p.ikat(Some(id.to_string()));
    let sql_upd = format!("UPDATE t_penarikan_kayu SET {} WHERE id={n_id}::int", sets.join(","));
    db::jalankan(&mut c, p.kueri(&sql_upd)).await?;
    let uid = u.0.sub.parse::<i32>().ok();
    catat_audit(&mut c, "UPDATE", id, Some(&lama_iso), Some(&d), uid, &addr.ip().to_string()).await?;
    berhasil(StatusCode::OK, json!({ "ok": true }))
}

async fn hapus(u: AuthUser, State(s): State<AppState>, ConnectInfo(addr): ConnectInfo<SocketAddr>, Path(id): Path<i32>) -> Hasil {
    u.butuh_role("operator")?;
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    let Some(row) = sqlx::query("SELECT * FROM t_penarikan_kayu WHERE id=$1").bind(id).fetch_optional(&mut *c).await.map_err(db::galat_db)?
    else {
        return berhasil(StatusCode::NOT_FOUND, json!({ "error": "Tidak ditemukan" }));
    };
    let lama_iso = db::baris_ke_json_iso(&row);
    db::jalankan(&mut c, sqlx::query("DELETE FROM t_penarikan_kayu WHERE id=$1").bind(id)).await?;
    let uid = u.0.sub.parse::<i32>().ok();
    catat_audit(&mut c, "DELETE", id, Some(&lama_iso), None, uid, &addr.ip().to_string()).await?;
    berhasil(StatusCode::OK, json!({ "ok": true }))
}

/// POST `/api/penarikan/hapus-semua` {konfirmasi:"HAPUS"} (superadmin): kosongkan Laporan Penarikan
/// sebelum unggah ulang. Semua baris yang dihapus disimpan di satu audit_log (data_lama) untuk pemulihan.
async fn hapus_semua(u: AuthUser, State(s): State<AppState>, ConnectInfo(addr): ConnectInfo<SocketAddr>, Json(d): Json<Map<String, Value>>) -> Hasil {
    u.butuh_role("superadmin")?;
    if d.get("konfirmasi").and_then(Value::as_str) != Some("HAPUS") {
        return salah("Ketik HAPUS untuk konfirmasi");
    }
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    // satu pernyataan = atomik: hapus + salinan audit sekaligus
    let n: i64 = sqlx::query_scalar(
        "WITH d AS (DELETE FROM t_penarikan_kayu RETURNING *),
              a AS (INSERT INTO audit_log(tabel, record_id, aksi, data_lama, user_id, ip_address)
                    SELECT 't_penarikan_kayu', 'SEMUA', 'DELETE', jsonb_agg(to_jsonb(d)), $1, $2 FROM d HAVING COUNT(*) > 0)
         SELECT COUNT(*) FROM d",
    )
    .bind(u.0.sub.parse::<i32>().ok())
    .bind(addr.ip().to_string())
    .fetch_one(&mut *c)
    .await
    .map_err(db::galat_db)?;
    berhasil(StatusCode::OK, json!({ "ok": true, "dihapus": n }))
}

// ── riwayat ────────────────────────────────────────────────

async fn riwayat(_u: AuthUser, State(s): State<AppState>, Path(id): Path<i32>) -> Hasil {
    let rows = db::daftar(
        &s.pool,
        sqlx::query(
            "SELECT a.id, a.aksi, a.data_lama, a.data_baru, a.ip_address, a.created_at, u.username, u.nama AS user_nama
             FROM audit_log a
             LEFT JOIN m_user u ON u.id = a.user_id
             WHERE a.tabel = 't_penarikan_kayu' AND a.record_id = $1
             ORDER BY a.created_at ASC",
        )
        .bind(id.to_string()),
    )
    .await?;
    berhasil(StatusCode::OK, rows)
}

// ── petak untuk filter & detail rencana ────────────────────

/// `petak-rencana`: petak dari Rencana Operasional; bila kosong, cadangan dari data lapangan.
async fn petak_rencana(_u: AuthUser, State(s): State<AppState>, Query(a): Q) -> Hasil {
    let tahun = arg(&a, "tahun");
    let kode = arg(&a, "kode_blok");
    let mut p = Param::default();
    let mut w = vec!["petak IS NOT NULL".to_string(), "TRIM(petak) <> ''".to_string()];
    if !tahun.is_empty() {
        let n = int_py(Some(&Value::String(tahun.to_string()))).ok_or_else(galat_500)?;
        w.push(format!("tahun = {}::int", p.ikat(Some(n.to_string()))));
    }
    if !kode.is_empty() {
        w.push(format!(
            "UPPER(REGEXP_REPLACE(kode_blok,'[^A-Za-z0-9]','','g')) = UPPER(REGEXP_REPLACE({},'[^A-Za-z0-9]','','g'))",
            p.ikat_str(kode)
        ));
    }
    let sql_rencana = format!(
        "SELECT UPPER(TRIM(petak)) AS petak, MIN(kode_blok) AS kode_blok
         FROM m_rencana_operasional WHERE {}
         GROUP BY UPPER(TRIM(petak)) ORDER BY 1",
        w.join(" AND ")
    );
    let rows = db::daftar(&s.pool, p.kueri(&sql_rencana)).await?;
    if rows.as_array().is_some_and(|a| !a.is_empty()) {
        return berhasil(StatusCode::OK, json!({ "sumber": "rencana_operasional", "rows": rows }));
    }

    // cadangan: petak yang ada datanya (pengukuran + inventarisasi LHC), satu baris per petak
    let mut p2 = Param::default();
    let w2 = if kode.is_empty() {
        String::new()
    } else {
        format!(
            "WHERE UPPER(REGEXP_REPLACE(kode_blok,'[^A-Za-z0-9]','','g')) = UPPER(REGEXP_REPLACE({},'[^A-Za-z0-9]','','g'))",
            p2.ikat_str(kode)
        )
    };
    let sql_lapangan = format!(
        "SELECT UPPER(petak) AS petak, MIN(kode_blok) AS kode_blok
         FROM (
            SELECT kode_blok, TRIM(petak) AS petak
            FROM t_lhc_pengukuran WHERE petak IS NOT NULL AND TRIM(petak) <> ''
            UNION
            SELECT kode_blok, TRIM(id_petak)
            FROM t_lhc WHERE id_petak IS NOT NULL AND TRIM(id_petak) <> ''
         ) x {w2}
         GROUP BY UPPER(petak) ORDER BY 1"
    );
    let rows = db::daftar(&s.pool, p2.kueri(&sql_lapangan)).await?;
    berhasil(StatusCode::OK, json!({ "sumber": "data_lapangan", "rows": rows }))
}

/// `rencana-petak`: detail rencana operasional satu petak (`{"ada": false}` bila tidak ada).
async fn detail_rencana_petak(_u: AuthUser, State(s): State<AppState>, Query(a): Q) -> Hasil {
    let mut c = s.pool.acquire().await.map_err(db::galat_db)?;
    let tahun = if arg(&a, "tahun").is_empty() { None } else { Some(arg(&a, "tahun")) };
    match rencana_petak(&mut c, arg(&a, "petak"), tahun, arg(&a, "kode_blok")).await? {
        None => berhasil(StatusCode::OK, json!({ "ada": false })),
        Some(mut r) => {
            r.insert("ada".to_string(), json!(true));
            berhasil(StatusCode::OK, Value::Object(r))
        }
    }
}

// ── klaim pembayaran penarikan (per batang) ────────────────

/// `request.get_json().get(k) or []` lalu iterasi: list → unsur; teks → satu unsur; objek → kuncinya.
fn daftar_ids(d: &Map<String, Value>, kunci: &str) -> Result<Vec<Value>, ApiError> {
    Ok(match d.get(kunci) {
        Some(Value::Array(a)) if a.len() > crate::py::MAKS_ID => {
            return Err(ApiError::new(StatusCode::BAD_REQUEST, &format!("Maksimal {} ID sekali kirim", crate::py::MAKS_ID)))
        }
        Some(Value::Array(a)) => a.clone(),
        Some(Value::String(t)) if !t.is_empty() => vec![Value::String(t.clone())],
        Some(Value::Object(o)) => o.keys().map(|k| Value::String(k.clone())).collect(),
        v if !benar(v) => vec![],
        _ => return Err(galat_500()),
    })
}

/// `str(raw or "").strip()`.
fn teks_input(v: &Value) -> String {
    if benar(Some(v)) { str_py(v).trim().to_string() } else { String::new() }
}

/// `_resolve_batang`: batang di t_lhp_batang (id_kayu atau id_barcode) dengan kontraktor dari pengukuran;
/// bila belum di LHP, diambil dari t_lhc_pengukuran.
async fn resolve_batang(c: &mut sqlx::PgConnection, input: &str) -> Result<Option<Baris>, ApiError> {
    db::satu(
        c,
        sqlx::query(
            r"SELECT l.id_kayu, l.id_barcode, l.kelompok_jenis, l.jenis,
                     l.kode_blok, l.petak, l.volume_m3::float AS volume_m3,
                     COALESCE(l.kontraktor,
                       (SELECT kontraktor FROM t_lhc_pengukuran WHERE id = l.sumber_pengukuran_id),
                       (SELECT kontraktor FROM t_lhc_pengukuran
                        WHERE regexp_replace(id_barcode, '\.\d+$', '') = l.id_barcode LIMIT 1)
                     ) AS kontraktor
              FROM t_lhp_batang l
              WHERE l.id_kayu = $1 OR l.id_barcode = $1
              UNION ALL
              -- batang yang sudah diukur tapi belum masuk LHP tetap bisa diklaim
              SELECT p.id_kayu, p.id_barcode, p.kelompok_jenis, p.jenis,
                     p.kode_blok, p.petak, p.volume_m3::float, p.kontraktor
              FROM t_lhc_pengukuran p
              WHERE (p.id_kayu = $1 OR p.id_barcode = $1)
                AND NOT EXISTS (SELECT 1 FROM t_lhp_batang l
                                WHERE l.id_kayu = $1 OR l.id_barcode = $1)
              LIMIT 1",
        )
        .bind(input),
    )
    .await
}

/// Batang sebuah klaim (alias `l`): dari LHP, atau dari Pengukuran bila belum di-LHP.
const KLAIM_BATANG: &str = "LEFT JOIN LATERAL (
        SELECT no_pohon, diameter_rata_cm, 1 AS urut FROM t_lhp_batang WHERE id_kayu = k.id_kayu
        UNION ALL
        SELECT NULLIF(REGEXP_REPLACE(COALESCE(no_pohon,''),'[^0-9]','','g'),'')::int,
               diameter_rata_cm, 2 FROM t_lhc_pengukuran WHERE id_kayu = k.id_kayu
        ORDER BY urut LIMIT 1) l ON true";

/// `_filter_klaim` (alias `k.`, `l.`): daftar syarat WHERE dan parameternya.
fn saring_klaim(blok: &str, petak: &str, q: &str, tgl_dr: &str, tgl_ke: &str, diameter: &str, p: &mut Param) -> Vec<String> {
    let mut w = vec![];
    if !blok.is_empty() {
        w.push(format!("k.kode_blok={}", p.ikat_str(blok)));
    }
    let daftar: Vec<String> = petak.split(',').map(|x| x.trim().to_uppercase()).filter(|x| !x.is_empty()).collect();
    if daftar.len() > 1 {
        let ph: Vec<String> = daftar.iter().map(|x| p.ikat_str(x)).collect();
        w.push(format!("UPPER(TRIM(k.petak)) IN ({})", ph.join(",")));
    } else if let Some(satu) = daftar.first() {
        w.push(format!("UPPER(TRIM(k.petak)) LIKE {}", p.ikat(Some(format!("%{satu}%")))));
    }
    if !tgl_dr.is_empty() {
        w.push(format!("k.tanggal_klaim>={}::date", p.ikat_str(tgl_dr)));
    }
    if !tgl_ke.is_empty() {
        w.push(format!("k.tanggal_klaim<={}::date", p.ikat_str(tgl_ke)));
    }
    if !q.is_empty() {
        let n = p.ikat(Some(format!("%{q}%")));
        w.push(format!("(k.id_kayu ILIKE {n} OR k.id_barcode ILIKE {n} OR k.jenis ILIKE {n})"));
    }
    let kelas: Vec<String> = kelas_dipilih(diameter);
    if !kelas.is_empty() {
        let ph: Vec<String> = kelas.iter().map(|k| p.ikat_str(k)).collect();
        w.push(format!("({}) IN ({})", sql_kelas_expr("l.diameter_rata_cm"), ph.join(",")));
    }
    w
}

/// `kelas_dipilih`: kelas sah saja dari daftar yang dipisah koma.
fn kelas_dipilih(raw: &str) -> Vec<String> {
    raw.split(',').map(str::trim).filter(|x| !x.is_empty() && KELAS_ORDER.contains(x)).map(String::from).collect()
}

async fn klaim_resolve(_u: AuthUser, State(s): State<AppState>, Badan(d): Badan) -> Hasil {
    let mut c = s.pool.acquire().await.map_err(db::galat_db)?;
    let mut out = Vec::new();
    let mut seen: std::collections::HashSet<String> = std::collections::HashSet::new();
    for raw in daftar_ids(&d, "ids")? {
        let i = teks_input(&raw);
        if i.is_empty() || !seen.insert(i.clone()) {
            continue;
        }
        let Some(b) = resolve_batang(&mut c, &i).await? else {
            out.push(json!({ "input": i, "found": false, "status": null, "pesan": "Tidak ditemukan di LHP maupun Pengukuran" }));
            continue;
        };
        let id_kayu = b.get("id_kayu").and_then(Value::as_str).unwrap_or_default().to_string();
        let sudah = db::satu(
            &mut c,
            sqlx::query("SELECT tanggal_klaim::text AS tanggal_klaim FROM t_klaim_penarikan WHERE id_kayu=$1").bind(&id_kayu),
        )
        .await?;
        let ambil = |k: &str| b.get(k).cloned().unwrap_or(Value::Null);
        out.push(json!({
            "input": i, "found": true,
            "id_kayu": ambil("id_kayu"), "id_barcode": ambil("id_barcode"),
            "kelompok_jenis": ambil("kelompok_jenis"), "jenis": ambil("jenis"),
            "kode_blok": ambil("kode_blok"), "petak": ambil("petak"),
            "kontraktor": ambil("kontraktor"), "volume_m3": ambil("volume_m3"),
            "status": if sudah.is_some() { "sudah" } else { "belum" },
            "tanggal_klaim": sudah.and_then(|r| r.get("tanggal_klaim").cloned()).unwrap_or(Value::Null),
        }));
    }
    berhasil(StatusCode::OK, json!({ "data": out }))
}

async fn klaim_daftar(_u: AuthUser, State(s): State<AppState>, Query(a): Q) -> Hasil {
    let mut p = Param::default();
    let w = saring_klaim(
        arg(&a, "kode_blok"),
        arg(&a, "petak"),
        arg(&a, "q").trim(),
        arg(&a, "tgl_dari").trim(),
        arg(&a, "tgl_ke").trim(),
        arg(&a, "diameter"),
        &mut p,
    );
    let wstr = if w.is_empty() { String::new() } else { format!("WHERE {}", w.join(" AND ")) };
    let sql_rows = format!(
        "SELECT k.id, k.id_kayu, k.id_barcode, k.kelompok_jenis, k.jenis, k.kode_blok, k.petak, k.kontraktor,
                l.no_pohon, k.volume_m3::float AS volume_m3, k.tanggal_klaim, k.keterangan, k.created_at
         FROM t_klaim_penarikan k
         {KLAIM_BATANG}
         {wstr}
         ORDER BY k.tanggal_klaim DESC, k.id DESC LIMIT 1000"
    );
    let sql_tot = format!(
        "SELECT COUNT(*) AS n, ROUND(COALESCE(SUM(k.volume_m3),0)::numeric, 2)::float AS vol
         FROM t_klaim_penarikan k {KLAIM_BATANG} {wstr}"
    );
    let mut h = db::banyak(&s.pool, &[(&sql_rows, &p), (&sql_tot, &p)]).await?.into_iter();
    let (rows, tot) = (db::jadi_daftar(h.next().unwrap_or_default()), h.next().unwrap_or_default());
    let t = tot.first().cloned().unwrap_or_default();
    berhasil(
        StatusCode::OK,
        json!({ "data": rows, "total": t.get("n").cloned().unwrap_or(Value::Null), "total_volume": t.get("vol").cloned().unwrap_or(Value::Null) }),
    )
}

async fn klaim_buat(u: AuthUser, State(s): State<AppState>, Badan(d): Badan) -> Hasil {
    u.butuh_role("operator")?;
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    let hari_ini = crate::db::hari_ini_wita().format("%Y-%m-%d").to_string();
    // (d.get("tanggal_klaim") or "").strip() or str(date.today())
    let tanggal = match strip_atau_kosong(d.get("tanggal_klaim"))? {
        t if t.is_empty() => hari_ini,
        t => t,
    };
    let keterangan = strip_atau_kosong(d.get("keterangan"))?;
    let keterangan = if keterangan.is_empty() { None } else { Some(keterangan) };
    let periode = match strip_atau_kosong(d.get("periode_klaim"))? {
        t if t.is_empty() => tanggal.chars().take(7).collect(),
        t => t,
    };
    let no_tagihan = strip_atau_kosong(d.get("no_tagihan"))?;
    let no_tagihan = if no_tagihan.is_empty() { None } else { Some(no_tagihan) };
    let user = u.0.sub.clone();

    let mut tersimpan = 0i64;
    let mut dilewati = Vec::new();
    let mut seen: std::collections::HashSet<String> = std::collections::HashSet::new();
    for raw in daftar_ids(&d, "ids")? {
        let i = teks_input(&raw);
        if i.is_empty() || !seen.insert(i.clone()) {
            continue;
        }
        let Some(b) = resolve_batang(&mut c, &i).await? else {
            dilewati.push(json!({ "input": i, "alasan": "tidak ditemukan" }));
            continue;
        };
        let t = |k: &str| b.get(k).and_then(Value::as_str).map(String::from);
        let mut p = Param::default();
        let sql_ins = format!(
            "INSERT INTO t_klaim_penarikan
               (id_kayu, id_barcode, kelompok_jenis, jenis, kode_blok, petak, kontraktor, volume_m3,
                tanggal_klaim, periode_klaim, no_tagihan, keterangan, created_by)
             VALUES ({}, {}, {}, {}, {}, {}, {}, {}::numeric, {}::date, {}, {}, {}, {})
             ON CONFLICT (id_kayu) DO NOTHING",
            p.ikat(t("id_kayu")),
            p.ikat(t("id_barcode")),
            p.ikat(t("kelompok_jenis")),
            p.ikat(t("jenis")),
            p.ikat(t("kode_blok")),
            p.ikat(t("petak")),
            p.ikat(t("kontraktor")),
            p.ikat(b.get("volume_m3").and_then(Value::as_f64).map(repr_float)),
            p.ikat(Some(tanggal.clone())),
            p.ikat(Some(periode.clone())),
            p.ikat(no_tagihan.clone()),
            p.ikat(keterangan.clone()),
            p.ikat(Some(user.clone())),
        );
        let n = p.kueri(&sql_ins).execute(&mut *c).await.map_err(db::galat_db)?.rows_affected();
        if n > 0 {
            tersimpan += 1;
        } else {
            dilewati.push(json!({ "input": i, "alasan": "sudah diklaim" }));
        }
    }
    berhasil(StatusCode::OK, json!({ "ok": true, "tersimpan": tersimpan, "dilewati": dilewati }))
}

async fn klaim_hapus(u: AuthUser, State(s): State<AppState>, Path(id_kayu): Path<String>) -> Hasil {
    u.butuh_role("operator")?;
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    let n = db::jalankan(&mut c, sqlx::query("DELETE FROM t_klaim_penarikan WHERE id_kayu=$1").bind(&id_kayu)).await?;
    if n == 0 {
        return berhasil(StatusCode::NOT_FOUND, json!({ "error": "Klaim tidak ditemukan" }));
    }
    berhasil(StatusCode::OK, json!({ "ok": true }))
}

// ── neraca petak: rencana vs LHC vs penarikan vs pengukuran ──

/// `_nilai_selisih`: kolom selisih, persen volume, dan status pada satu baris neraca.
fn nilai_selisih(r: &mut Map<String, Value>) {
    let int = |k: &str| r.get(k).and_then(Value::as_i64);
    let flt = |k: &str| r.get(k).and_then(Value::as_f64);
    let tarik = int("tarik_pohon");
    let ukur = int("ukur_pohon").unwrap_or(0);
    let tdk = int("tdk_pohon").unwrap_or(0);
    let ren_p = int("ren_pohon");
    let ren_v = flt("ren_vol").unwrap_or(0.0);
    let tebang = int("tebang_pohon");
    let ukur_vol = flt("ukur_vol").unwrap_or(0.0);

    // pohon ditarik yang belum berkas sebagai batang terukur maupun catatan kayu tidak diukur
    let selisih_lapangan = tarik.map(|t| t - ukur - tdk);
    let selisih_tebang = match (tarik, tebang) {
        (Some(t), Some(b)) => Some(t - b),
        _ => None,
    };
    let selisih_rencana = match (tarik, ren_p) {
        (Some(t), Some(rp)) => Some(t - rp),
        _ => None,
    };
    let selisih_ukur_ren = ren_p.map(|rp| ukur - rp);
    let persen_vol = if ren_v != 0.0 { Some(bulat1(ukur_vol / ren_v * 100.0)) } else { None };

    let status = if ukur == 0 && tarik.unwrap_or(0) == 0 && tdk == 0 {
        "BELUM MULAI"
    } else if selisih_rencana.is_some_and(|x| x > 0) || selisih_ukur_ren.is_some_and(|x| x > 0) {
        "LEBIH"
    } else if ren_p.is_none() {
        "DATA KURANG"
    } else if selisih_lapangan.is_some_and(|x| x != 0) {
        "PERIKSA"
    } else {
        "OK"
    };

    r.insert("selisih_lapangan".into(), selisih_lapangan.map_or(Value::Null, Value::from));
    r.insert("selisih_tebang".into(), selisih_tebang.map_or(Value::Null, Value::from));
    r.insert("selisih_rencana".into(), selisih_rencana.map_or(Value::Null, Value::from));
    r.insert("selisih_ukur_ren".into(), selisih_ukur_ren.map_or(Value::Null, Value::from));
    r.insert("persen_vol".into(), persen_vol.map_or(Value::Null, Value::from));
    r.insert("status".into(), json!(status));
}

/// `round(x, 1)` Python.
fn bulat1(x: f64) -> f64 {
    format!("{x:.1}").parse().unwrap_or(x)
}

/// `_ambil_neraca`: baris neraca per petak dan totalnya (dipakai JSON dan unduhan Excel).
async fn ambil_neraca(
    s: &AppState,
    kode: &str,
    tahun: &str,
    petak: &str,
) -> Result<(Vec<Map<String, Value>>, Map<String, Value>), ApiError> {

    let mut p = Param::default();
    let mut w_uk = vec!["p.petak IS NOT NULL".to_string(), "TRIM(p.petak) <> ''".to_string()];
    let mut w_tr = vec!["t.id_petak IS NOT NULL".to_string()];
    let mut w_td = vec!["1=1".to_string()];
    let mut w_rn = vec!["r.petak IS NOT NULL".to_string()];
    if !tahun.is_empty() {
        // int(tahun): teks bukan angka → ValueError (500)
        let n = int_py(Some(&Value::String(tahun.to_string()))).ok_or_else(galat_500)?;
        let v = p.ikat(Some(n.to_string()));
        w_uk.push(format!("EXTRACT(YEAR FROM p.tanggal_pengukuran) = {v}::int"));
        w_tr.push(format!("EXTRACT(YEAR FROM t.tanggal) = {v}::int"));
        w_td.push(format!("EXTRACT(YEAR FROM t.tanggal) = {v}::int"));
        w_rn.push(format!("r.tahun = {v}::int"));
    }
    let daftar: Vec<String> = petak.split(',').map(|x| x.trim().to_uppercase()).filter(|x| !x.is_empty()).collect();
    if !daftar.is_empty() {
        let ph: Vec<String> = daftar.iter().map(|x| p.ikat_str(x)).collect();
        w_uk.push(format!("UPPER(TRIM(p.petak)) IN ({})", ph.join(",")));
        w_tr.push(format!("UPPER(TRIM(t.id_petak)) IN ({})", ph.join(",")));
    }
    let w_luar = if kode.is_empty() {
        String::new()
    } else {
        format!(
            "WHERE UPPER(REGEXP_REPLACE(COALESCE(uk.kode_blok, tr.kode_blok),'[^A-Za-z0-9]','','g')) = UPPER(REGEXP_REPLACE({},'[^A-Za-z0-9]','','g'))",
            p.ikat_str(kode)
        )
    };
    let (wuk, wtr, wtd, wrn) = (w_uk.join(" AND "), w_tr.join(" AND "), w_td.join(" AND "), w_rn.join(" AND "));

    let sql_q = format!(
        r"WITH uk AS (
            SELECT UPPER(TRIM(p.petak))   AS petak_key,
                   MAX(TRIM(p.petak))     AS petak,
                   MAX(p.kode_blok)       AS kode_blok,
                   COUNT(*)::int          AS ukur_batang,
                   COUNT(DISTINCT REGEXP_REPLACE(p.id_barcode,'[.][0-9]+$',''))::int AS ukur_pohon,
                   COUNT(*) FILTER (WHERE p.id_barcode ~ '[.][0-9]+$')::int AS potongan,
                   ROUND(SUM(p.volume_m3)::numeric,2)::float AS ukur_vol,
                   COUNT(*) FILTER (
                       WHERE EXISTS (SELECT 1 FROM t_klaim_penarikan k WHERE k.id_kayu = COALESCE(p.id_lhp_kayu, p.id_kayu)))::int AS klaim_batang,
                   ROUND(COALESCE(SUM(p.volume_m3) FILTER (
                       WHERE EXISTS (SELECT 1 FROM t_klaim_penarikan k WHERE k.id_kayu = COALESCE(p.id_lhp_kayu, p.id_kayu))),0)::numeric,2)::float
                                          AS klaim_vol
            FROM t_lhc_pengukuran p
            WHERE {wuk}
            GROUP BY 1
        ),
        lhcx AS (
            -- satu baris per pohon terukur supaya volume LHC tidak berlipat untuk pohon yang dibucking
            SELECT pb.petak_key,
                   COUNT(*) FILTER (WHERE l.id_barcode IS NOT NULL)::int AS lhc_pohon,
                   ROUND(COALESCE(SUM(l.volume_m3),0)::numeric,2)::float AS lhc_vol,
                   COUNT(*) FILTER (WHERE l.id_barcode IS NULL)::int     AS tanpa_lhc
            FROM (
                SELECT DISTINCT UPPER(TRIM(p.petak)) AS petak_key,
                       REGEXP_REPLACE(p.id_barcode,'[.][0-9]+$','') AS base
                FROM t_lhc_pengukuran p
                WHERE {wuk}
            ) pb
            LEFT JOIN t_lhc l ON l.id_barcode = pb.base
            GROUP BY 1
        ),
        ren AS (
            SELECT UPPER(TRIM(r.petak))  AS petak_key,
                   SUM(r.pohon)::int     AS ren_pohon,
                   ROUND(COALESCE(SUM(r.volume_m3),0)::numeric,2)::float AS ren_vol,
                   ROUND(COALESCE(SUM(r.luas_ha),0)::numeric,2)::float   AS luas_ha
            FROM m_rencana_operasional r
            WHERE {wrn}
            GROUP BY 1
        ),
        tr AS (
            SELECT UPPER(TRIM(t.id_petak)) AS petak_key,
                   MAX(TRIM(t.id_petak))   AS petak_tarik,
                   MAX(t.kode_blok)        AS kode_blok,
                   SUM(t.jumlah_pohon)::int    AS tarik_pohon,
                   SUM(t.jumlah_tebangan)::int AS tebang_pohon
            FROM t_penarikan_kayu t
            WHERE {wtr}
            GROUP BY 1
        ),
        tdk AS (
            SELECT UPPER(TRIM(t.id_petak)) AS petak_key,
                   SUM(t.jumlah)::int      AS tdk_pohon
            FROM t_tidak_diukur t
            WHERE {wtd}
            GROUP BY 1
        )
        SELECT COALESCE(uk.kode_blok, tr.kode_blok)     AS kode_blok,
               COALESCE(uk.petak, tr.petak_tarik)       AS petak,
               ren.luas_ha, ren.ren_pohon, ren.ren_vol,
               COALESCE(lhcx.lhc_pohon,0)               AS lhc_pohon,
               COALESCE(lhcx.lhc_vol,0)::float          AS lhc_vol,
               COALESCE(lhcx.tanpa_lhc,0)               AS tanpa_lhc,
               tr.tebang_pohon, tr.tarik_pohon,
               COALESCE(uk.ukur_batang,0)               AS ukur_batang,
               COALESCE(uk.ukur_pohon,0)                AS ukur_pohon,
               COALESCE(uk.potongan,0)                  AS potongan,
               COALESCE(uk.ukur_vol,0)::float           AS ukur_vol,
               COALESCE(tdk.tdk_pohon,0)                AS tdk_pohon,
               COALESCE(uk.klaim_batang,0)              AS klaim_batang,
               COALESCE(uk.klaim_vol,0)::float          AS klaim_vol,
               (COALESCE(uk.ukur_batang,0) - COALESCE(uk.klaim_batang,0)) AS belum_batang,
               ROUND((COALESCE(uk.ukur_vol,0) - COALESCE(uk.klaim_vol,0))::numeric,2)::float AS belum_vol
        FROM uk
        FULL OUTER JOIN tr   ON tr.petak_key   = uk.petak_key
        LEFT JOIN lhcx       ON lhcx.petak_key = uk.petak_key
        LEFT JOIN ren        ON ren.petak_key  = COALESCE(uk.petak_key, tr.petak_key)
        LEFT JOIN tdk        ON tdk.petak_key  = COALESCE(uk.petak_key, tr.petak_key)
        {w_luar}
        ORDER BY 1, 2"
    );
    let hasil = db::daftar(&s.pool, p.kueri(&sql_q)).await?;
    let mut rows: Vec<Map<String, Value>> = hasil
        .as_array()
        .map(|a| a.iter().filter_map(|v| v.as_object().cloned()).collect())
        .unwrap_or_default();
    for r in rows.iter_mut() {
        nilai_selisih(r);
    }

    // total: jumlah tiap kolom (NULL dihitung 0), dibulatkan 2 desimal seperti Python
    let kunci = [
        "luas_ha", "ren_pohon", "ren_vol", "lhc_pohon", "lhc_vol", "tebang_pohon", "tarik_pohon", "ukur_batang",
        "ukur_pohon", "potongan", "ukur_vol", "tdk_pohon", "klaim_batang", "klaim_vol", "belum_batang", "belum_vol",
    ];
    let mut total = Map::new();
    for k in kunci {
        let jumlah: f64 = rows.iter().map(|r| r.get(k).and_then(Value::as_f64).unwrap_or(0.0)).sum();
        total.insert(k.to_string(), json!(bulat2(jumlah)));
    }
    total.insert("petak".into(), json!(rows.len()));
    Ok((rows, total))
}

async fn neraca(_u: AuthUser, State(s): State<AppState>, Query(a): Q) -> Hasil {
    let (rows, total) = ambil_neraca(&s, arg(&a, "kode_blok"), arg(&a, "tahun"), arg(&a, "petak")).await?;
    berhasil(StatusCode::OK, json!({ "rows": rows, "total": total }))
}

// ── kayu ditarik tetapi tidak diukur (t_tidak_diukur) ──────

/// Kolom teks opsional: `(v or "").strip() or None`.
fn teks_opsi(v: Option<&Value>) -> Result<Option<String>, ApiError> {
    let s = strip_atau_kosong(v)?;
    Ok(if s.is_empty() { None } else { Some(s) })
}

async fn tdk_daftar(_u: AuthUser, State(s): State<AppState>, Query(a): Q) -> Hasil {
    let mut p = Param::default();
    let mut w = vec!["1=1".to_string()];
    let tahun = arg(&a, "tahun");
    if !tahun.is_empty() {
        // int(tahun): teks bukan angka → ValueError (500)
        let n = int_py(Some(&Value::String(tahun.to_string()))).ok_or_else(galat_500)?;
        w.push(format!("EXTRACT(YEAR FROM t.tanggal)={}::int", p.ikat(Some(n.to_string()))));
    }
    let blok = arg(&a, "kode_blok");
    if !blok.is_empty() {
        w.push(format!(
            "UPPER(REGEXP_REPLACE(COALESCE(t.kode_blok,''),'[^A-Za-z0-9]','','g')) = UPPER(REGEXP_REPLACE({},'[^A-Za-z0-9]','','g'))",
            p.ikat_str(blok)
        ));
    }
    let daftar: Vec<String> = arg(&a, "petak").split(',').map(|x| x.trim().to_uppercase()).filter(|x| !x.is_empty()).collect();
    if daftar.len() > 1 {
        let ph: Vec<String> = daftar.iter().map(|x| p.ikat_str(x)).collect();
        w.push(format!("UPPER(TRIM(t.id_petak)) IN ({})", ph.join(",")));
    } else if let Some(satu) = daftar.first() {
        w.push(format!("UPPER(TRIM(t.id_petak)) LIKE {}", p.ikat(Some(format!("%{satu}%")))));
    }
    let wstr = w.join(" AND ");
    let sql_rows = format!(
        "SELECT t.id, t.tanggal, t.kode_blok, t.id_petak, t.jenis, t.jumlah, t.keterangan, t.created_by
         FROM t_tidak_diukur t WHERE {wstr}
         ORDER BY t.tanggal DESC, t.id DESC"
    );
    let sql_tot = format!("SELECT COALESCE(SUM(t.jumlah),0)::int AS n FROM t_tidak_diukur t WHERE {wstr}");
    let mut h = db::banyak(&s.pool, &[(&sql_rows, &p), (&sql_tot, &p)]).await?.into_iter();
    let (rows, tot) = (db::jadi_daftar(h.next().unwrap_or_default()), h.next().unwrap_or_default());
    let n = tot.first().and_then(|r| r.get("n")).cloned().unwrap_or(Value::Null);
    berhasil(StatusCode::OK, json!({ "data": rows, "total_pohon": n }))
}

async fn tdk_buat(u: AuthUser, State(s): State<AppState>, Badan(d): Badan) -> Hasil {
    u.butuh_role("operator")?;
    let petak = teks_input(d.get("id_petak").unwrap_or(&Value::Null)).to_uppercase();
    let tgl = strip_atau_kosong(d.get("tanggal"))?;
    if petak.is_empty() {
        return salah("Petak wajib diisi");
    }
    if tgl.is_empty() {
        return salah("Tanggal wajib diisi");
    }
    let Some(jumlah) = (if benar(d.get("jumlah")) { int_py(d.get("jumlah")) } else { Some(0) }) else {
        return salah("Jumlah harus angka");
    };

    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    // blok mengikuti Rencana Operasional petak (tahun = 4 huruf pertama tanggal)
    let t4: String = tgl.chars().take(4).collect();
    let ren = rencana_petak(&mut c, &petak, Some(&t4), "").await?;
    let ren_kb = ren.as_ref().and_then(|r| r.get("kode_blok")).and_then(Value::as_str).unwrap_or("").to_string();
    let kode_blok = if benar(d.get("kode_blok")) { strip_atau_kosong(d.get("kode_blok"))? } else { ren_kb.trim().to_string() };
    let kode_blok = if kode_blok.is_empty() { None } else { Some(kode_blok) };
    let jenis = teks_opsi(d.get("jenis"))?;
    let keterangan = teks_opsi(d.get("keterangan"))?;
    let created_by = u.0.username.clone().filter(|x| !x.is_empty()).unwrap_or_else(|| u.0.sub.clone());

    let mut p = Param::default();
    let sql_ins = format!(
        "INSERT INTO t_tidak_diukur (tanggal, kode_blok, id_petak, jenis, jumlah, keterangan, created_by)
         VALUES ({}::date, {}, {}, {}, {}::int, {}, {})
         RETURNING id",
        p.ikat(Some(tgl)),
        p.ikat(kode_blok),
        p.ikat(Some(petak)),
        p.ikat(jenis),
        p.ikat(Some(jumlah.to_string())),
        p.ikat(keterangan),
        p.ikat(Some(created_by)),
    );
    let row = p.kueri(&sql_ins).fetch_one(&mut *c).await.map_err(db::galat_db)?;
    let id = db::baris_ke_json(&row).get("id").cloned().unwrap_or(Value::Null);
    berhasil(StatusCode::CREATED, json!({ "ok": true, "id": id }))
}

async fn tdk_ubah(u: AuthUser, State(s): State<AppState>, Path(rid): Path<i32>, Badan(d): Badan) -> Hasil {
    u.butuh_role("operator")?;
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    let ada = db::satu(&mut c, sqlx::query("SELECT 1 FROM t_tidak_diukur WHERE id=$1").bind(rid)).await?;
    if ada.is_none() {
        return berhasil(StatusCode::NOT_FOUND, json!({ "error": "Tidak ditemukan" }));
    }

    let mut p = Param::default();
    let mut sets = Vec::new();
    for f in ["tanggal", "kode_blok", "id_petak", "jenis", "jumlah", "keterangan"] {
        let Some(raw) = d.get(f) else { continue };
        // string: di-strip, kosong → NULL, id_petak huruf besar (seperti Flask)
        let v = match raw {
            Value::String(t) => {
                let t = t.trim();
                if t.is_empty() {
                    Value::Null
                } else if f == "id_petak" {
                    json!(t.to_uppercase())
                } else {
                    json!(t)
                }
            }
            v => v.clone(),
        };
        if f == "jumlah" {
            let Some(n) = (if benar(Some(&v)) { int_py(Some(&v)) } else { Some(0) }) else {
                return salah("Jumlah harus angka");
            };
            sets.push(format!("jumlah={}::int", p.ikat(Some(n.to_string()))));
        } else {
            let cast = if f == "tanggal" { "::date" } else { "" };
            sets.push(format!("{f}={}{cast}", p.ikat(sql(Some(&v)))));
        }
    }
    if sets.is_empty() {
        return salah("Tidak ada perubahan");
    }
    sets.push("updated_at=NOW()".to_string());
    let n_id = p.ikat(Some(rid.to_string()));
    let sql_upd = format!("UPDATE t_tidak_diukur SET {} WHERE id={n_id}::int", sets.join(","));
    db::jalankan(&mut c, p.kueri(&sql_upd)).await?;
    berhasil(StatusCode::OK, json!({ "ok": true }))
}

async fn tdk_hapus(u: AuthUser, State(s): State<AppState>, Path(rid): Path<i32>) -> Hasil {
    u.butuh_role("operator")?;
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    let n = db::jalankan(&mut c, sqlx::query("DELETE FROM t_tidak_diukur WHERE id=$1").bind(rid)).await?;
    if n == 0 {
        return berhasil(StatusCode::NOT_FOUND, json!({ "error": "Tidak ditemukan" }));
    }
    berhasil(StatusCode::OK, json!({ "ok": true }))
}

// ── rekap penarikan & pengukuran (dari klaim) ──────────────

/// Sumber baris klaim untuk rekap: blok_key dan petak_key sudah dinormalisasi.
const DASAR_KLAIM: &str = r"
    SELECT COALESCE(k.periode_klaim, TO_CHAR(k.tanggal_klaim,'YYYY-MM')) AS periode,
           k.kode_blok,
           UPPER(REGEXP_REPLACE(COALESCE(k.kode_blok,''),'[^A-Za-z0-9]','','g')) AS blok_key,
           TRIM(k.petak) AS petak, UPPER(TRIM(k.petak)) AS petak_key,
           REGEXP_REPLACE(COALESCE(NULLIF(k.id_barcode,''), k.id_kayu),'[.][0-9]+$','') AS base,
           (COALESCE(k.id_barcode,'') ~ '[.][0-9]+$') AS potongan,
           k.volume_m3, k.kontraktor, k.tanggal_klaim
    FROM t_klaim_penarikan k
    WHERE k.petak IS NOT NULL AND TRIM(k.petak) <> ''";

/// `_ambil_rekap_klaim`: `{"periode": daftar (tanpa filter), "rows", "total"}`.
/// Dipakai JSON dan (nanti) unduhan Excel; selisih kumulatif per periode.
async fn rekap_klaim(
    s: &AppState,
    periode: &str,
    kode: &str,
    petak: &str,
    tgl_dari: &str,
    tgl_ke: &str,
) -> Result<Value, ApiError> {
    let mut p = Param::default();
    let mut w = vec!["TRUE".to_string()];
    if !periode.is_empty() {
        w.push(format!("periode = {}", p.ikat_str(periode)));
    }
    if !kode.is_empty() {
        // nama blok ditulis berbeda-beda, samakan lewat kunci tanpa tanda baca
        w.push(format!("blok_key = UPPER(REGEXP_REPLACE({},'[^A-Za-z0-9]','','g'))", p.ikat_str(kode)));
    }
    let daftar: Vec<String> = petak.split(',').map(|x| x.trim().to_uppercase()).filter(|x| !x.is_empty()).collect();
    if daftar.len() > 1 {
        let ph: Vec<String> = daftar.iter().map(|x| p.ikat_str(x)).collect();
        w.push(format!("petak_key IN ({})", ph.join(",")));
    } else if let Some(satu) = daftar.first() {
        // satu nilai → cocok sebagian, "C29" dapat C29A..C29E
        w.push(format!("petak_key LIKE {}", p.ikat(Some(format!("%{satu}%")))));
    }
    // tanggal klaim menyaring baris klaimnya; selisih tetap kumulatif per periode
    if !tgl_dari.is_empty() {
        w.push(format!("tanggal_klaim >= {}::date", p.ikat_str(tgl_dari)));
    }
    if !tgl_ke.is_empty() {
        w.push(format!("tanggal_klaim <= {}::date", p.ikat_str(tgl_ke)));
    }
    let wstr = w.join(" AND ");

    let sql_rows = format!(
        r"WITH dasar AS ({DASAR_KLAIM}),
        tr AS (
            SELECT UPPER(TRIM(id_petak)) AS petak_key, SUM(jumlah_pohon)::int AS tarik_pohon
            FROM t_penarikan_kayu WHERE id_petak IS NOT NULL GROUP BY 1
        ),
        grup AS (
            SELECT periode, blok_key, petak_key,
                   MAX(kode_blok) AS kode_blok, MAX(petak) AS petak,
                   COUNT(DISTINCT base)::int AS klaim_pohon,
                   COUNT(*)::int AS klaim_batang,
                   ROUND(COALESCE(SUM(volume_m3),0)::numeric,2)::float AS klaim_volume,
                   COUNT(*) FILTER (WHERE potongan)::int AS bucking_batang,
                   STRING_AGG(DISTINCT NULLIF(TRIM(kontraktor),''), ', ') AS kontraktor,
                   MIN(tanggal_klaim) AS tgl_awal, MAX(tanggal_klaim) AS tgl_akhir
            FROM dasar WHERE {wstr}
            GROUP BY 1,2,3
        )
        SELECT g.periode, g.kode_blok, g.petak, g.klaim_pohon, g.klaim_batang,
               g.klaim_volume, g.bucking_batang, g.kontraktor, g.tgl_awal, g.tgl_akhir,
               tr.tarik_pohon,
               CASE WHEN tr.tarik_pohon IS NULL THEN NULL
                    ELSE tr.tarik_pohon - (
                        SELECT COUNT(DISTINCT d.base) FROM dasar d
                        WHERE d.petak_key = g.petak_key AND d.blok_key = g.blok_key
                          AND d.periode <= g.periode)
               END::int AS selisih_pohon
        FROM grup g LEFT JOIN tr ON tr.petak_key = g.petak_key
        ORDER BY g.periode DESC, g.kode_blok, g.petak"
    );
    let rows = db::daftar(&s.pool, p.kueri(&sql_rows)).await?;

    // daftar periode untuk pilihan di layar: tidak ikut disaring
    let daftar_periode = db::daftar(
        &s.pool,
        sqlx::query(
            "SELECT COALESCE(k.periode_klaim, TO_CHAR(k.tanggal_klaim,'YYYY-MM')) AS periode,
                    COUNT(*)::int AS batang,
                    ROUND(COALESCE(SUM(k.volume_m3),0)::numeric,2)::float AS volume,
                    COUNT(DISTINCT UPPER(TRIM(k.petak)))::int AS petak
             FROM t_klaim_penarikan k
             WHERE k.petak IS NOT NULL AND TRIM(k.petak) <> ''
             GROUP BY 1 ORDER BY 1 DESC",
        ),
    )
    .await?;

    let arr = rows.as_array().cloned().unwrap_or_default();
    let jumlah_int = |k: &str| -> i64 { arr.iter().map(|r| r.get(k).and_then(Value::as_i64).unwrap_or(0)).sum() };
    let klaim_volume: f64 = arr.iter().map(|r| r.get("klaim_volume").and_then(Value::as_f64).unwrap_or(0.0)).sum();
    let petak_unik: std::collections::HashSet<(Option<String>, Option<String>)> = arr
        .iter()
        .map(|r| {
            (
                r.get("kode_blok").and_then(Value::as_str).map(String::from),
                r.get("petak").and_then(Value::as_str).map(String::from),
            )
        })
        .collect();
    let total = json!({
        "klaim_pohon": jumlah_int("klaim_pohon"),
        "klaim_batang": jumlah_int("klaim_batang"),
        "klaim_volume": bulat2(klaim_volume),
        "bucking_batang": jumlah_int("bucking_batang"),
        "petak": petak_unik.len(),
    });
    Ok(json!({ "periode": daftar_periode, "rows": rows, "total": total }))
}

// ── pelacakan klaim ────────────────────────────────────────

/// `_filter_blok`: pencocokan blok tanpa peduli tanda baca.
fn filter_blok(kolom: &str, kode: &str, p: &mut Param) -> Option<String> {
    if kode.is_empty() {
        return None;
    }
    Some(format!(
        "UPPER(REGEXP_REPLACE(COALESCE({kolom},''),'[^A-Za-z0-9]','','g')) = UPPER(REGEXP_REPLACE({},'[^A-Za-z0-9]','','g'))",
        p.ikat_str(kode)
    ))
}

/// `GET /klaim/tracking`: per periode (kumulatif + sisa), umur belum klaim, per kontraktor.
/// Rekap klaim pembayaran: total, per periode (bulan klaim), per kontraktor, dan per blok.
/// Memakai penyaring yang sama dengan daftar klaim (saring_klaim), tanpa batas 1000 baris.
async fn klaim_rekap(_u: AuthUser, State(s): State<AppState>, Query(a): Query<HashMap<String, String>>) -> Hasil {
    let mut p = Param::default();
    let w = saring_klaim(
        arg(&a, "kode_blok"),
        arg(&a, "petak"),
        arg(&a, "q").trim(),
        arg(&a, "tgl_dari").trim(),
        arg(&a, "tgl_ke").trim(),
        arg(&a, "diameter"),
        &mut p,
    );
    let wstr = if w.is_empty() { String::new() } else { format!("WHERE {}", w.join(" AND ")) };
    let dari = format!("FROM t_klaim_penarikan k {KLAIM_BATANG}");
    let sql_total = format!(
        "SELECT COUNT(*) AS batang, ROUND(COALESCE(SUM(k.volume_m3),0)::numeric, 2)::float AS volume,
                COUNT(DISTINCT k.kode_blok) AS blok, COUNT(DISTINCT k.petak) AS petak
         {dari} {wstr}"
    );
    let sql_periode = format!(
        "SELECT TO_CHAR(k.tanggal_klaim, 'YYYY-MM') AS periode, COUNT(*) AS batang,
                ROUND(COALESCE(SUM(k.volume_m3),0)::numeric, 2)::float AS volume
         {dari} {wstr} GROUP BY 1 ORDER BY 1 DESC"
    );
    let sql_kontraktor = format!(
        "SELECT COALESCE(NULLIF(TRIM(k.kontraktor),''), '(Tidak dicatat)') AS kontraktor, COUNT(*) AS batang,
                ROUND(COALESCE(SUM(k.volume_m3),0)::numeric, 2)::float AS volume
         {dari} {wstr} GROUP BY 1 ORDER BY batang DESC"
    );
    let sql_blok = format!(
        "SELECT k.kode_blok, COUNT(DISTINCT k.petak) AS petak, COUNT(*) AS batang,
                ROUND(COALESCE(SUM(k.volume_m3),0)::numeric, 2)::float AS volume
         {dari} {wstr} GROUP BY k.kode_blok ORDER BY k.kode_blok"
    );
    let mut h = db::banyak(&s.pool, &[(&sql_total, &p), (&sql_periode, &p), (&sql_kontraktor, &p), (&sql_blok, &p)]).await?.into_iter();
    let (total, per_periode, per_kontraktor, per_blok) = (h.next().unwrap_or_default(), db::jadi_daftar(h.next().unwrap_or_default()), db::jadi_daftar(h.next().unwrap_or_default()), db::jadi_daftar(h.next().unwrap_or_default()));
    berhasil(
        StatusCode::OK,
        json!({
            "total": total.first().cloned().map(Value::Object).unwrap_or(Value::Null),
            "per_periode": per_periode,
            "per_kontraktor": per_kontraktor,
            "per_blok": per_blok,
        }),
    )
}

async fn klaim_tracking(_u: AuthUser, State(s): State<AppState>, Query(a): Q) -> Hasil {
    let tahun = arg(&a, "tahun");
    let blok = arg(&a, "kode_blok");

    // total batang terukur dalam cakupan filter
    let mut pu = Param::default();
    let mut w_uk = vec!["1=1".to_string()];
    if !tahun.is_empty() {
        let n = int_py(Some(&Value::String(tahun.to_string()))).ok_or_else(galat_500)?;
        w_uk.push(format!("EXTRACT(YEAR FROM p.tanggal_pengukuran) = {}::int", pu.ikat_str(&n.to_string())));
    }
    if let Some(k) = filter_blok("p.kode_blok", blok, &mut pu) {
        w_uk.push(k);
    }
    let wuk = w_uk.join(" AND ");
    let tot = db::daftar(
        &s.pool,
        pu.kueri(&format!(
            "SELECT COUNT(*)::int AS batang, ROUND(COALESCE(SUM(p.volume_m3),0)::numeric,2)::float AS volume
             FROM t_lhc_pengukuran p WHERE {wuk}"
        )),
    )
    .await?;
    let tot = tot.as_array().and_then(|a| a.first()).cloned().unwrap_or_else(|| json!({ "batang": 0, "volume": 0 }));
    let tot_b = tot.get("batang").and_then(Value::as_i64).unwrap_or(0);
    let tot_v = tot.get("volume").and_then(Value::as_f64).unwrap_or(0.0);

    // klaim per periode
    let mut pk = Param::default();
    let mut w_k = vec!["k.periode_klaim IS NOT NULL".to_string()];
    if !tahun.is_empty() {
        w_k.push(format!("LEFT(k.periode_klaim,4) = {}", pk.ikat_str(tahun)));
    }
    if let Some(k) = filter_blok("k.kode_blok", blok, &mut pk) {
        w_k.push(k);
    }
    let wk = w_k.join(" AND ");
    let periode = db::daftar(
        &s.pool,
        pk.kueri(&format!(
            "SELECT k.periode_klaim AS periode, COUNT(*)::int AS batang,
                    ROUND(COALESCE(SUM(k.volume_m3),0)::numeric,2)::float AS volume,
                    COUNT(DISTINCT k.petak)::int AS petak,
                    STRING_AGG(DISTINCT NULLIF(TRIM(k.no_tagihan),''), ', ') AS no_tagihan,
                    MIN(k.tanggal_klaim) AS tgl_awal, MAX(k.tanggal_klaim) AS tgl_akhir
             FROM t_klaim_penarikan k WHERE {wk} GROUP BY 1 ORDER BY 1"
        )),
    )
    .await?;
    let mut periode: Vec<Value> = periode.as_array().cloned().unwrap_or_default();
    let (mut kum_b, mut kum_v) = (0i64, 0.0f64);
    for r in periode.iter_mut() {
        kum_b += r.get("batang").and_then(Value::as_i64).unwrap_or(0);
        kum_v += r.get("volume").and_then(Value::as_f64).unwrap_or(0.0);
        if let Some(o) = r.as_object_mut() {
            o.insert("kumulatif_batang".into(), json!(kum_b));
            o.insert("kumulatif_volume".into(), json!(bulat2(kum_v)));
            o.insert("sisa_batang".into(), json!(tot_b - kum_b));
            o.insert("sisa_volume".into(), json!(bulat2(tot_v - kum_v)));
        }
    }

    // umur kayu yang belum diklaim
    let umur = db::daftar(
        &s.pool,
        pu.kueri(&format!(
            "SELECT CASE
                      WHEN p.tanggal_pengukuran IS NULL THEN 'Tanpa tanggal'
                      WHEN (NOW() AT TIME ZONE 'Asia/Makassar')::date - p.tanggal_pengukuran <= 30 THEN '0-30 hari'
                      WHEN (NOW() AT TIME ZONE 'Asia/Makassar')::date - p.tanggal_pengukuran <= 60 THEN '31-60 hari'
                      WHEN (NOW() AT TIME ZONE 'Asia/Makassar')::date - p.tanggal_pengukuran <= 90 THEN '61-90 hari'
                      ELSE 'Lebih dari 90 hari'
                    END AS kelompok,
                    COUNT(*)::int AS batang,
                    ROUND(COALESCE(SUM(p.volume_m3),0)::numeric,2)::float AS volume,
                    MIN(p.tanggal_pengukuran) AS tertua
             FROM t_lhc_pengukuran p
             WHERE {wuk}
               AND NOT EXISTS (SELECT 1 FROM t_klaim_penarikan k WHERE k.id_kayu = COALESCE(p.id_lhp_kayu, p.id_kayu))
             GROUP BY 1"
        )),
    )
    .await?;
    let mut umur: Vec<Value> = umur.as_array().cloned().unwrap_or_default();
    let urut = |v: &Value| match v.get("kelompok").and_then(Value::as_str).unwrap_or("") {
        "0-30 hari" => 1,
        "31-60 hari" => 2,
        "61-90 hari" => 3,
        "Lebih dari 90 hari" => 4,
        "Tanpa tanggal" => 5,
        _ => 9,
    };
    umur.sort_by_key(urut);

    // per kontraktor
    let kontraktor = db::daftar(
        &s.pool,
        pk.kueri(&format!(
            "SELECT COALESCE(NULLIF(TRIM(k.kontraktor),''),'(tanpa kontraktor)') AS kontraktor,
                    COUNT(*)::int AS batang,
                    ROUND(COALESCE(SUM(k.volume_m3),0)::numeric,2)::float AS volume,
                    COUNT(DISTINCT k.periode_klaim)::int AS periode
             FROM t_klaim_penarikan k WHERE {wk} GROUP BY 1 ORDER BY 2 DESC"
        )),
    )
    .await?;

    let sudah_b: i64 = periode.iter().map(|r| r.get("batang").and_then(Value::as_i64).unwrap_or(0)).sum();
    let sudah_v = bulat2(periode.iter().map(|r| r.get("volume").and_then(Value::as_f64).unwrap_or(0.0)).sum());
    berhasil(
        StatusCode::OK,
        json!({
            "periode": periode,
            "umur": umur,
            "kontraktor": kontraktor,
            "total": {
                "ukur_batang": tot_b,
                "ukur_volume": tot_v,
                "klaim_batang": sudah_b,
                "klaim_volume": sudah_v,
                "belum_batang": tot_b - sudah_b,
                "belum_volume": bulat2(tot_v - sudah_v),
            },
        }),
    )
}

async fn rekap_pengukuran(_u: AuthUser, State(s): State<AppState>, Query(a): Q) -> Hasil {
    let v = rekap_klaim(
        &s,
        arg(&a, "periode"),
        arg(&a, "kode_blok"),
        arg(&a, "petak"),
        arg(&a, "tgl_dari").trim(),
        arg(&a, "tgl_ke").trim(),
    )
    .await?;
    berhasil(StatusCode::OK, v)
}

// ── unduhan Excel klaim ────────────────────────────────────

/// `klaim/export`: daftar klaim per petak (sheet), mengikuti filter layar.
async fn klaim_export(_u: AuthUser, State(s): State<AppState>, Query(a): Q) -> Result<Response, ApiError> {
    let blok = arg(&a, "kode_blok");
    let petak = arg(&a, "petak");
    let q = arg(&a, "q").trim();
    let diameter = arg(&a, "diameter");
    let mut p = Param::default();
    let w = saring_klaim(blok, petak, q, arg(&a, "tgl_dari").trim(), arg(&a, "tgl_ke").trim(), diameter, &mut p);
    let wstr = if w.is_empty() { String::new() } else { format!("WHERE {}", w.join(" AND ")) };
    let sql_q = format!(
        "SELECT k.id_kayu, k.id_barcode, k.kode_blok, k.petak, k.jenis,
                l.no_pohon, k.volume_m3::float AS volume_m3, k.tanggal_klaim, k.keterangan
         FROM t_klaim_penarikan k
         {KLAIM_BATANG}
         {wstr}
         ORDER BY k.kode_blok, k.petak, l.no_pohon, k.id_kayu"
    );
    let rows = db::daftar(&s.pool, p.kueri(&sql_q)).await?;
    let arr: Vec<Map<String, Value>> = rows
        .as_array()
        .map(|a| a.iter().filter_map(|v| v.as_object().cloned()).collect())
        .unwrap_or_default();

    // keterangan di kepala lembar, sama dengan `bagian` Flask
    let mut bagian: Vec<String> = Vec::new();
    if !blok.is_empty() {
        bagian.push(format!("Blok {blok}"));
    }
    if !petak.is_empty() {
        bagian.push(format!("Petak {petak}"));
    }
    if !q.is_empty() {
        bagian.push(format!("Pencarian '{q}'"));
    }
    let kelas = kelas_dipilih(diameter);
    if !kelas.is_empty() {
        bagian.push(format!("Diameter {}", kelas.join(", ")));
    }
    let info = bagian.join(" · ");

    let sekarang = crate::db::hari_ini_wita();
    let tgl = sekarang.format("%d-%m-%Y").to_string();
    let bytes = crate::laporan_xlsx::klaim_xlsx(&arr, &info, crate::laporan_xlsx::JUDUL_KLAIM, &tgl).map_err(|e| {
        eprintln!("Galat Excel klaim: {e}");
        galat_500()
    })?;
    let nama = format!("PUHH_Klaim_Penarikan_{}.xlsx", sekarang.format("%Y%m%d"));
    Ok((
        [
            (header::CONTENT_TYPE, crate::laporan_xlsx::MIME_XLSX.to_string()),
            (header::CONTENT_DISPOSITION, crate::industri::cd_lampiran(&nama)),
        ],
        bytes,
    )
        .into_response())
}

// ── unduhan Excel rekap penarikan & pengukuran ─────────────

/// Petugas penanda tangan: yang dipilih lewat `param`, selain itu yang pertama menurut jabatannya.
async fn petugas_ttd(
    s: &AppState,
    a: &HashMap<String, String>,
    param: &str,
    jabatan_bawaan: &str,
) -> Result<Map<String, Value>, ApiError> {
    let pid = arg(a, param);
    if !pid.is_empty() {
        let mut p = Param::default();
        let n = p.ikat_str(pid);
        let sql_q = format!("SELECT nama, jabatan, no_reg FROM m_petugas WHERE id={n}::int");
        if let Some(r) = db::semua(&s.pool, p.kueri(&sql_q)).await?.into_iter().next() {
            return Ok(r);
        }
    }
    let baris = db::semua(
        &s.pool,
        sqlx::query(
            "SELECT nama, jabatan, no_reg FROM m_petugas
             WHERE jabatan = $1 AND COALESCE(status,'Aktif') <> 'Nonaktif'
             ORDER BY id LIMIT 1",
        )
        .bind(jabatan_bawaan),
    )
    .await?;
    Ok(baris.into_iter().next().unwrap_or_else(|| {
        let mut m = Map::new();
        m.insert("jabatan".to_string(), json!(jabatan_bawaan));
        m
    }))
}

/// `rekap-pengukuran/download`: Excel rekap klaim, satu sheet per periode klaim + blok.
async fn rekap_download(_u: AuthUser, State(s): State<AppState>, Query(a): Q) -> Result<Response, ApiError> {
    let tgl_dr = arg(&a, "tgl_dari").trim();
    let tgl_ke = arg(&a, "tgl_ke").trim();
    let data = rekap_klaim(&s, arg(&a, "periode"), arg(&a, "kode_blok"), arg(&a, "petak"), tgl_dr, tgl_ke).await?;
    let rows: Vec<Map<String, Value>> = data
        .get("rows")
        .and_then(Value::as_array)
        .map(|a| a.iter().filter_map(|v| v.as_object().cloned()).collect())
        .unwrap_or_default();
    let dibuat = petugas_ttd(&s, &a, "ttd_dibuat_id", "Staff Produksi").await?;
    let diperiksa = petugas_ttd(&s, &a, "ttd_diperiksa_id", "Kasie. PUHH & PHH").await?;

    // filter yang dipakai ikut dicetak supaya berkas tidak salah dibaca
    let mut bagian: Vec<String> = Vec::new();
    if !arg(&a, "periode").is_empty() {
        bagian.push(format!("Periode {}", arg(&a, "periode")));
    }
    if !arg(&a, "kode_blok").is_empty() {
        bagian.push(format!("Blok {}", arg(&a, "kode_blok")));
    }
    if !arg(&a, "petak").is_empty() {
        bagian.push(format!("Petak {}", arg(&a, "petak")));
    }
    if !tgl_dr.is_empty() || !tgl_ke.is_empty() {
        bagian.push(format!(
            "Tanggal klaim {} s.d {}",
            if tgl_dr.is_empty() { "…" } else { tgl_dr },
            if tgl_ke.is_empty() { "…" } else { tgl_ke },
        ));
    }
    let info = bagian.join(" · ");

    let sekarang = crate::db::hari_ini_wita();
    let tgl_ind = crate::laporan_xlsx::tgl_indonesia(sekarang);
    let bytes = crate::laporan_xlsx::rekap_xlsx(&rows, &dibuat, &diperiksa, &info, &tgl_ind).map_err(|e| {
        eprintln!("Galat Excel rekap: {e}");
        galat_500()
    })?;
    let nama = format!("PUHH_Rekap_Penarikan_Pengukuran_{}.xlsx", sekarang.format("%Y%m%d"));
    Ok((
        [
            (header::CONTENT_TYPE, crate::laporan_xlsx::MIME_XLSX.to_string()),
            (header::CONTENT_DISPOSITION, crate::industri::cd_lampiran(&nama)),
        ],
        bytes,
    )
        .into_response())
}

// ── unduhan Excel neraca ───────────────────────────────────

/// `neraca/download`: Excel neraca petak (satu sheet), kolom selisih dan total sebagai rumus.
async fn neraca_download(_u: AuthUser, State(s): State<AppState>, Query(a): Q) -> Result<Response, ApiError> {
    let tahun = arg(&a, "tahun");
    let blok = arg(&a, "kode_blok");
    let petak = arg(&a, "petak");
    let stat = arg(&a, "status").to_uppercase();

    let (mut rows, _total) = ambil_neraca(&s, blok, tahun, petak).await?;
    if !stat.is_empty() {
        rows.retain(|r| r.get("status").and_then(Value::as_str) == Some(stat.as_str()));
    }

    let mut bagian: Vec<String> = Vec::new();
    if !tahun.is_empty() {
        bagian.push(format!("Tahun {tahun}"));
    }
    if !blok.is_empty() {
        bagian.push(format!("Blok {blok}"));
    }
    if !petak.is_empty() {
        bagian.push(format!("Petak {petak}"));
    }
    if !stat.is_empty() {
        bagian.push(format!("Status {stat}"));
    }
    let info = bagian.join(" · ");

    let sekarang = crate::db::hari_ini_wita();
    let bytes = crate::laporan_xlsx::neraca_xlsx(&rows, &info, &sekarang.format("%d-%m-%Y").to_string()).map_err(|e| {
        eprintln!("Galat Excel neraca: {e}");
        galat_500()
    })?;
    let nama = format!("PUHH_Neraca_Petak_{}.xlsx", sekarang.format("%Y%m%d"));
    Ok((
        [
            (header::CONTENT_TYPE, crate::laporan_xlsx::MIME_XLSX.to_string()),
            (header::CONTENT_DISPOSITION, crate::industri::cd_lampiran(&nama)),
        ],
        bytes,
    )
        .into_response())
}

/// `rekap-pengukuran/belum-klaim`: Excel batang pengukuran yang BELUM diklaim, bentuk sama dengan klaim.
async fn belum_klaim_export(_u: AuthUser, State(s): State<AppState>, Query(a): Q) -> Result<Response, ApiError> {
    let tahun = arg(&a, "tahun");
    let kode = arg(&a, "kode_blok");
    let petak = arg(&a, "petak");
    let diameter = arg(&a, "diameter");

    let mut p = Param::default();
    let mut w = vec![
        "p.petak IS NOT NULL".to_string(),
        "NOT EXISTS (SELECT 1 FROM t_klaim_penarikan k WHERE k.id_kayu = COALESCE(p.id_lhp_kayu, p.id_kayu))".to_string(),
    ];
    if !tahun.is_empty() {
        // int(tahun): teks bukan angka → ValueError (500)
        let n = int_py(Some(&Value::String(tahun.to_string()))).ok_or_else(galat_500)?;
        w.push(format!("EXTRACT(YEAR FROM p.tanggal_pengukuran) = {}::int", p.ikat(Some(n.to_string()))));
    }
    if !kode.is_empty() {
        w.push(format!(
            "UPPER(REGEXP_REPLACE(p.kode_blok,'[^A-Za-z0-9]','','g')) = UPPER(REGEXP_REPLACE({},'[^A-Za-z0-9]','','g'))",
            p.ikat_str(kode)
        ));
    }
    let daftar_petak: Vec<String> = petak.split(',').map(|x| x.trim().to_uppercase()).filter(|x| !x.is_empty()).collect();
    if daftar_petak.len() > 1 {
        let ph: Vec<String> = daftar_petak.iter().map(|x| p.ikat_str(x)).collect();
        w.push(format!("UPPER(TRIM(p.petak)) IN ({})", ph.join(",")));
    } else if let Some(satu) = daftar_petak.first() {
        w.push(format!("UPPER(TRIM(p.petak)) LIKE {}", p.ikat(Some(format!("%{satu}%")))));
    }
    let kelas = kelas_dipilih(diameter);
    if !kelas.is_empty() {
        let ph: Vec<String> = kelas.iter().map(|k| p.ikat_str(k)).collect();
        w.push(format!("({}) IN ({})", sql_kelas_expr("p.diameter_rata_cm"), ph.join(",")));
    }

    // No. Pohon disimpan sebagai teks; diambil angkanya saja agar bisa diurut dan jadi bilangan
    let sql_q = format!(
        "SELECT p.kode_blok, p.petak, p.id_barcode, p.id_kayu, p.jenis,
                NULLIF(REGEXP_REPLACE(COALESCE(p.no_pohon,''),'[^0-9]','','g'),'')::int AS no_pohon,
                p.volume_m3::float AS volume_m3, p.keterangan
         FROM t_lhc_pengukuran p
         WHERE {}
         ORDER BY p.kode_blok, p.petak,
                  NULLIF(REGEXP_REPLACE(COALESCE(p.no_pohon,''),'[^0-9]','','g'),'')::int,
                  p.id_barcode",
        w.join(" AND ")
    );
    let rows = db::daftar(&s.pool, p.kueri(&sql_q)).await?;
    let arr: Vec<Map<String, Value>> = rows
        .as_array()
        .map(|a| a.iter().filter_map(|v| v.as_object().cloned()).collect())
        .unwrap_or_default();

    let mut bagian: Vec<String> = vec!["belum klaim pembayaran".to_string()];
    if !tahun.is_empty() {
        bagian.push(format!("Tahun {tahun}"));
    }
    if !kode.is_empty() {
        bagian.push(format!("Blok {kode}"));
    }
    if !daftar_petak.is_empty() {
        bagian.push(format!("Petak {}", daftar_petak.join(", ")));
    }
    if !kelas.is_empty() {
        bagian.push(format!("Diameter {}", kelas.join(", ")));
    }
    let info = bagian.join(" · ");

    let sekarang = crate::db::hari_ini_wita();
    let bytes = crate::laporan_xlsx::klaim_xlsx(
        &arr,
        &info,
        crate::laporan_xlsx::JUDUL_BELUM_KLAIM,
        &sekarang.format("%d-%m-%Y").to_string(),
    )
    .map_err(|e| {
        eprintln!("Galat Excel belum klaim: {e}");
        galat_500()
    })?;
    let nama = format!("PUHH_Belum_Klaim_Penarikan_{}.xlsx", sekarang.format("%Y%m%d"));
    Ok((
        [
            (header::CONTENT_TYPE, crate::laporan_xlsx::MIME_XLSX.to_string()),
            (header::CONTENT_DISPOSITION, crate::industri::cd_lampiran(&nama)),
        ],
        bytes,
    )
        .into_response())
}

// ── templat Excel unggah ───────────────────────────────────

/// Baris rujukan (kolom A, kolom B) dari hasil kueri dua kolom.
fn pasangan(rows: &[Map<String, Value>], a: &str, b: &str) -> Vec<(Option<String>, Option<String>)> {
    rows.iter()
        .map(|r| {
            (
                r.get(a).and_then(Value::as_str).map(String::from),
                r.get(b).and_then(Value::as_str).map(String::from),
            )
        })
        .collect()
}

/// Daftar petak untuk lembar rujukan: dari Rencana Operasional, selain itu dari data lapangan.
async fn petak_rujukan(s: &AppState) -> Result<Vec<(Option<String>, Option<String>)>, ApiError> {
    let rencana = db::semua(
        &s.pool,
        sqlx::query(
            "SELECT UPPER(TRIM(petak)) AS petak, MIN(kode_blok) AS kode_blok
             FROM m_rencana_operasional WHERE petak IS NOT NULL
             GROUP BY UPPER(TRIM(petak)) ORDER BY 1",
        ),
    )
    .await?;
    if !rencana.is_empty() {
        return Ok(pasangan(&rencana, "petak", "kode_blok"));
    }
    let lapangan = db::semua(
        &s.pool,
        sqlx::query(
            "SELECT petak, MIN(kode_blok) AS kode_blok FROM (
                SELECT UPPER(TRIM(petak)) AS petak, kode_blok
                FROM t_lhc_pengukuran WHERE petak IS NOT NULL AND TRIM(petak) <> ''
                UNION
                SELECT UPPER(TRIM(id_petak)), kode_blok
                FROM t_lhc WHERE id_petak IS NOT NULL AND TRIM(id_petak) <> ''
             ) x GROUP BY petak ORDER BY 1",
        ),
    )
    .await?;
    Ok(pasangan(&lapangan, "petak", "kode_blok"))
}

fn berkas_xlsx(bytes: Vec<u8>, nama: &str) -> Response {
    (
        [
            (header::CONTENT_TYPE, crate::laporan_xlsx::MIME_XLSX.to_string()),
            (header::CONTENT_DISPOSITION, crate::industri::cd_lampiran(&nama)),
        ],
        bytes,
    )
        .into_response()
}

/// `template`: templat unggah Data Penarikan Kayu.
async fn templat_penarikan(_u: AuthUser, State(s): State<AppState>) -> Result<Response, ApiError> {
    use crate::templat_xlsx::{templat_unggah, Templat, KOLOM_PENARIKAN, PETUNJUK_PENARIKAN};
    let kontraktor = db::semua(&s.pool, sqlx::query("SELECT kode_kontraktor, nama_kontraktor FROM m_kontraktor ORDER BY 1")).await?;
    let t = Templat {
        nama_sheet: "Penarikan",
        kolom: &KOLOM_PENARIKAN,
        lebar_tambah: 4,
        petak: petak_rujukan(&s).await?,
        rujukan_nama: "Daftar Kontraktor",
        rujukan_judul: ("Kode", "Nama Kontraktor"),
        rujukan_lebar: (16.0, 36.0),
        rujukan_baris: pasangan(&kontraktor, "kode_kontraktor", "nama_kontraktor"),
        petunjuk: &PETUNJUK_PENARIKAN,
    };
    let bytes = templat_unggah(&t).map_err(|e| {
        eprintln!("Galat templat penarikan: {e}");
        galat_500()
    })?;
    Ok(berkas_xlsx(bytes, "PUHH_Template_Penarikan_Kayu.xlsx"))
}

/// `tidak-diukur/template`: templat unggah Kayu Tidak Diukur.
async fn templat_tidak_diukur(_u: AuthUser, State(s): State<AppState>) -> Result<Response, ApiError> {
    use crate::templat_xlsx::{templat_unggah, Templat, KOLOM_TIDAK_DIUKUR, PETUNJUK_TIDAK_DIUKUR};
    let jenis = db::semua(&s.pool, sqlx::query("SELECT nama_jenis, kelompok FROM m_jenis_kayu ORDER BY 1")).await?;
    let t = Templat {
        nama_sheet: "Tidak Diukur",
        kolom: &KOLOM_TIDAK_DIUKUR,
        lebar_tambah: 6,
        petak: petak_rujukan(&s).await?,
        rujukan_nama: "Daftar Jenis",
        rujukan_judul: ("Nama Jenis", "Kelompok"),
        rujukan_lebar: (30.0, 18.0),
        rujukan_baris: pasangan(&jenis, "nama_jenis", "kelompok"),
        petunjuk: &PETUNJUK_TIDAK_DIUKUR,
    };
    let bytes = templat_unggah(&t).map_err(|e| {
        eprintln!("Galat templat tidak-diukur: {e}");
        galat_500()
    })?;
    Ok(berkas_xlsx(bytes, "PUHH_Template_Kayu_Tidak_Diukur.xlsx"))
}

// ── unggah Excel ───────────────────────────────────────────

/// Berkas pada field `file` multipart; None bila tidak ada atau namanya kosong (seperti `request.files.get`).
async fn ambil_berkas(mp: &mut Multipart) -> Result<Option<Vec<u8>>, ApiError> {
    let mut hasil = None;
    while let Some(f) = mp.next_field().await.map_err(|_| galat_500())? {
        if f.name() == Some("file") && hasil.is_none() {
            let punya_nama = f.file_name().is_some_and(|n| !n.is_empty());
            let data = f.bytes().await.map_err(|_| galat_500())?;
            if punya_nama {
                hasil = Some(data.to_vec());
            }
        }
    }
    Ok(hasil)
}

/// Kolom judul → nomor kolom (1-based) menurut label (tanpa peduli huruf) atau kuncinya.
fn peta_judul(lembar: &crate::unggah::Lembar, kolom: &[(&str, &str, bool)]) -> HashMap<String, u32> {
    let mut judul = HashMap::new();
    for i in 1..=lembar.max_kolom() {
        let teks = lembar.sel(1, i).teks_strip().to_lowercase();
        for (k, label, _) in kolom {
            if teks == label.to_lowercase() || teks == *k {
                judul.insert(k.to_string(), i);
            }
        }
    }
    judul
}

const KOLOM_UNGGAH_TARIK: [(&str, &str, bool); 8] = [
    ("id_petak", "Petak", true),
    ("tanggal_tebang", "Tanggal Tebang", false),
    ("jumlah_tebangan", "Tebangan (Pohon)", false),
    ("tanggal", "Tanggal Penarikan", true),
    ("jumlah_pohon", "Penarikan (Pohon)", false),
    ("no_bap", "No. BAP", false),
    ("kode_kontraktor", "Kontraktor", false),
    ("keterangan", "Keterangan", false),
];

/// Simpan satu baris penarikan: perbarui bila Petak + Tanggal sudah ada, selain itu tambah.
/// `Ok(true)` = diperbarui, `Ok(false)` = baru.
#[allow(clippy::too_many_arguments)]
async fn simpan_penarikan(
    c: &mut sqlx::PgConnection,
    petak: &str,
    tgl: &str,
    kode_blok: &str,
    tebang: Option<String>,
    jum_tebang: Option<i64>,
    jum_pohon: Option<i64>,
    luas: Option<f64>,
    volume: Option<f64>,
    no_bap: Option<String>,
    ktr: Option<String>,
    ket: Option<String>,
    created_by: &str,
) -> Result<bool, sqlx::Error> {
    let mut p = Param::default();
    let n_petak = p.ikat_str(petak);
    let n_tgl = p.ikat_str(tgl);
    let cari = format!("SELECT id FROM t_penarikan_kayu WHERE UPPER(TRIM(id_petak))={n_petak} AND tanggal={n_tgl}::date");
    let ada = p.kueri(&cari).fetch_optional(&mut *c).await?;

    let mut q = Param::default();
    let v = [
        q.ikat(Some(kode_blok.to_string())),
        format!("{}::date", q.ikat(tebang)),
        format!("{}::int", q.ikat(jum_tebang.map(|n| n.to_string()))),
        format!("{}::int", q.ikat(jum_pohon.map(|n| n.to_string()))),
        format!("{}::numeric", q.ikat(luas.map(repr_float))),
        format!("{}::numeric", q.ikat(volume.map(repr_float))),
        q.ikat(no_bap),
        q.ikat(ktr),
        q.ikat(ket),
    ];
    if let Some(row) = ada {
        let id: i32 = sqlx::Row::get(&row, "id");
        let n_id = q.ikat(Some(id.to_string()));
        let sql_u = format!(
            "UPDATE t_penarikan_kayu SET kode_blok={}, tanggal_tebang={}, jumlah_tebangan={}, jumlah_pohon={},
                    luas_ha={}, volume_m3={}, no_bap={}, kode_kontraktor={}, keterangan={}, updated_at=NOW()
             WHERE id={n_id}::int",
            v[0], v[1], v[2], v[3], v[4], v[5], v[6], v[7], v[8]
        );
        q.kueri(&sql_u).execute(&mut *c).await?;
        Ok(true)
    } else {
        let n_p = q.ikat(Some(petak.to_string()));
        let n_t = q.ikat(Some(tgl.to_string()));
        let n_by = q.ikat(Some(created_by.to_string()));
        let sql_i = format!(
            "INSERT INTO t_penarikan_kayu (id_petak, tanggal, kode_blok, tanggal_tebang, jumlah_tebangan, jumlah_pohon,
                    luas_ha, volume_m3, no_bap, kode_kontraktor, keterangan, created_by)
             VALUES ({n_p}, {n_t}::date, {}, {}, {}, {}, {}, {}, {}, {}, {}, {n_by})",
            v[0], v[1], v[2], v[3], v[4], v[5], v[6], v[7], v[8]
        );
        q.kueri(&sql_i).execute(&mut *c).await?;
        Ok(false)
    }
}

/// `upload`: unggah Data Penarikan Kayu. Blok, luas, dan volume dari Rencana Operasional;
/// Petak + Tanggal Penarikan yang sama diperbarui, bukan digandakan.
async fn unggah_penarikan(u: AuthUser, State(s): State<AppState>, mut mp: Multipart) -> Hasil {
    use crate::unggah::{buka, int_float_py, tgl_py, Sel};
    u.butuh_role("operator")?;
    let Some(bytes) = ambil_berkas(&mut mp).await? else {
        return salah("Berkas belum dipilih");
    };
    let Ok(lembar) = buka(&bytes, "Penarikan") else {
        return salah("Berkas tidak bisa dibaca. Pastikan berformat .xlsx");
    };
    let judul = peta_judul(&lembar, &KOLOM_UNGGAH_TARIK);
    let kurang: Vec<&str> = KOLOM_UNGGAH_TARIK
        .iter()
        .filter(|(k, _, wajib)| *wajib && !judul.contains_key(*k))
        .map(|(_, l, _)| *l)
        .collect();
    if !kurang.is_empty() {
        return salah(&format!("Kolom wajib tidak ditemukan: {}", kurang.join(", ")));
    }
    let ambil = |baris: u32, k: &str| -> Sel { judul.get(k).map_or(Sel::Kosong, |c| lembar.sel(baris, *c)) };

    let created_by = u.0.username.clone().filter(|x| !x.is_empty()).unwrap_or_else(|| u.0.sub.clone());
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    let (mut baru, mut diperbarui, mut dilewati) = (0i64, 0i64, 0i64);
    let mut galat: Vec<String> = Vec::new();

    for no in 2..=lembar.max_row {
        let petak = ambil(no, "id_petak").teks_strip().to_uppercase();
        let tgl = tgl_py(&ambil(no, "tanggal"));
        let Some(tgl) = tgl.filter(|_| !petak.is_empty()) else {
            dilewati += 1;
            continue;
        };
        if petak == "AAB43A" && ambil(no, "keterangan").teks_strip() == "Contoh, hapus baris ini" {
            dilewati += 1;
            continue;
        }

        let tahun: String = tgl.chars().take(4).collect();
        let ren = rencana_petak(&mut c, &petak, Some(&tahun), "").await?;
        let kode_blok = ren.as_ref().and_then(|r| r.get("kode_blok")).and_then(Value::as_str).map(String::from);
        let Some(kode_blok) = kode_blok.filter(|k| !k.is_empty()) else {
            dilewati += 1;
            if galat.len() < 10 {
                galat.push(format!("Baris {no}: petak {petak} belum ada di Rencana Operasional"));
            }
            continue;
        };

        let sel_ktr = ambil(no, "kode_kontraktor");
        let teks_ktr = if sel_ktr.benar() {
            sel_ktr.py_str()
        } else {
            ren.as_ref().and_then(|r| r.get("kode_kontraktor")).and_then(Value::as_str).unwrap_or("").to_string()
        };
        let ktr = kode_kontraktor(&mut c, &teks_ktr).await?.filter(|k| !k.is_empty());
        let luas = ren.as_ref().and_then(|r| r.get("luas_ha")).and_then(Value::as_f64);
        let volume = ren.as_ref().and_then(|r| r.get("volume_m3")).and_then(Value::as_f64);
        let strip_atau_none = |k: &str| -> Option<String> {
            let t = ambil(no, k).teks_strip();
            if t.is_empty() { None } else { Some(t) }
        };

        let hasil = simpan_penarikan(
            &mut c,
            &petak,
            &tgl,
            &kode_blok,
            tgl_py(&ambil(no, "tanggal_tebang")),
            int_float_py(&ambil(no, "jumlah_tebangan")),
            int_float_py(&ambil(no, "jumlah_pohon")),
            luas,
            volume,
            strip_atau_none("no_bap"),
            ktr,
            strip_atau_none("keterangan"),
            &created_by,
        )
        .await;
        match hasil {
            Ok(true) => diperbarui += 1,
            Ok(false) => baru += 1,
            Err(e) => {
                dilewati += 1;
                if galat.len() < 10 {
                    galat.push(format!("Baris {no}: {}", crate::galat::nama_kelas_psycopg(&e)));
                }
            }
        }
    }
    berhasil(StatusCode::OK, json!({ "ok": true, "baru": baru, "diperbarui": diperbarui, "dilewati": dilewati, "galat": galat }))
}

const KOLOM_UNGGAH_TDK: [(&str, &str, bool); 5] = [
    ("tanggal", "Tanggal", true),
    ("id_petak", "Petak", true),
    ("jenis", "Jenis", false),
    ("jumlah", "Jumlah (Pohon)", false),
    ("keterangan", "Keterangan", false),
];

/// Simpan satu baris kayu tidak diukur: perbarui bila Tanggal + Petak + Jenis sama, selain itu tambah.
/// `Ok(true)` = diperbarui, `Ok(false)` = baru.
#[allow(clippy::too_many_arguments)]
async fn simpan_tdk(
    c: &mut sqlx::PgConnection,
    petak: &str,
    tgl: &str,
    jenis: Option<String>,
    kode_blok: Option<String>,
    jumlah: i64,
    ket: Option<String>,
    created_by: &str,
) -> Result<bool, sqlx::Error> {
    let mut p = Param::default();
    let n_petak = p.ikat_str(petak);
    let n_tgl = p.ikat_str(tgl);
    let n_jenis = p.ikat(jenis.clone());
    let cari = format!(
        "SELECT id FROM t_tidak_diukur
         WHERE UPPER(TRIM(id_petak))={n_petak} AND tanggal={n_tgl}::date
           AND COALESCE(UPPER(TRIM(jenis)),'')=COALESCE(UPPER(TRIM({n_jenis}::text)),'')"
    );
    let ada = p.kueri(&cari).fetch_optional(&mut *c).await?;

    let mut q = Param::default();
    if let Some(row) = ada {
        let id: i32 = sqlx::Row::get(&row, "id");
        let sql_u = format!(
            "UPDATE t_tidak_diukur SET kode_blok={}, jenis={}, jumlah={}::int, keterangan={}, updated_at=NOW()
             WHERE id={}::int",
            q.ikat(kode_blok),
            q.ikat(jenis),
            q.ikat(Some(jumlah.to_string())),
            q.ikat(ket),
            q.ikat(Some(id.to_string())),
        );
        q.kueri(&sql_u).execute(&mut *c).await?;
        Ok(true)
    } else {
        let sql_i = format!(
            "INSERT INTO t_tidak_diukur (tanggal, kode_blok, id_petak, jenis, jumlah, keterangan, created_by)
             VALUES ({}::date, {}, {}, {}, {}::int, {}, {})",
            q.ikat(Some(tgl.to_string())),
            q.ikat(kode_blok),
            q.ikat(Some(petak.to_string())),
            q.ikat(jenis),
            q.ikat(Some(jumlah.to_string())),
            q.ikat(ket),
            q.ikat(Some(created_by.to_string())),
        );
        q.kueri(&sql_i).execute(&mut *c).await?;
        Ok(false)
    }
}

/// `tidak-diukur/upload`: unggah Kayu Tidak Diukur. Blok dari Rencana Operasional petak (kosong
/// bila belum terdaftar, baris tetap disimpan); Tanggal + Petak + Jenis yang sama diperbarui.
async fn unggah_tidak_diukur(u: AuthUser, State(s): State<AppState>, mut mp: Multipart) -> Hasil {
    use crate::unggah::{buka, int_float_py, tgl_py, Sel};
    u.butuh_role("operator")?;
    let Some(bytes) = ambil_berkas(&mut mp).await? else {
        return salah("Berkas belum dipilih");
    };
    let Ok(lembar) = buka(&bytes, "Tidak Diukur") else {
        return salah("Berkas tidak bisa dibaca. Pastikan berformat .xlsx");
    };
    let judul = peta_judul(&lembar, &KOLOM_UNGGAH_TDK);
    let kurang: Vec<&str> = KOLOM_UNGGAH_TDK
        .iter()
        .filter(|(k, _, wajib)| *wajib && !judul.contains_key(*k))
        .map(|(_, l, _)| *l)
        .collect();
    if !kurang.is_empty() {
        return salah(&format!("Kolom wajib tidak ditemukan: {}", kurang.join(", ")));
    }
    let ambil = |baris: u32, k: &str| -> Sel { judul.get(k).map_or(Sel::Kosong, |c| lembar.sel(baris, *c)) };

    let created_by = u.0.username.clone().filter(|x| !x.is_empty()).unwrap_or_else(|| u.0.sub.clone());
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    let (mut baru, mut diperbarui, mut dilewati) = (0i64, 0i64, 0i64);
    let mut galat: Vec<String> = Vec::new();

    for no in 2..=lembar.max_row {
        let petak = ambil(no, "id_petak").teks_strip().to_uppercase();
        let tgl = tgl_py(&ambil(no, "tanggal"));
        let Some(tgl) = tgl.filter(|_| !petak.is_empty()) else {
            dilewati += 1;
            continue;
        };
        let ket = ambil(no, "keterangan").teks_strip();
        if petak == "AAB43A" && ket == "Contoh, hapus baris ini" {
            dilewati += 1;
            continue;
        }

        let jenis = Some(ambil(no, "jenis").teks_strip()).filter(|j| !j.is_empty());
        let tahun: String = tgl.chars().take(4).collect();
        let ren = rencana_petak(&mut c, &petak, Some(&tahun), "").await?;
        let kode_blok = ren.as_ref().and_then(|r| r.get("kode_blok")).and_then(Value::as_str).map(String::from);
        // `_int`: kosong atau tidak terbaca dianggap 0
        let jumlah = int_float_py(&ambil(no, "jumlah")).unwrap_or(0);

        let hasil = simpan_tdk(&mut c, &petak, &tgl, jenis, kode_blok, jumlah, Some(ket).filter(|k| !k.is_empty()), &created_by).await;
        match hasil {
            Ok(true) => diperbarui += 1,
            Ok(false) => baru += 1,
            Err(e) => {
                dilewati += 1;
                if galat.len() < 10 {
                    galat.push(format!("Baris {no}: {}", crate::galat::nama_kelas_psycopg(&e)));
                }
            }
        }
    }
    berhasil(StatusCode::OK, json!({ "ok": true, "baru": baru, "diperbarui": diperbarui, "dilewati": dilewati, "galat": galat }))
}
