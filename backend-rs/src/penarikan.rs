//! `/api/penarikan/*` JSON — padanan `routes/penarikan.py` (bagian daftar, tulis `t_penarikan_kayu`,
//! riwayat, petak, ringkasan LHC).
//!
//! Tetap di Flask (tahap berikutnya): template/unggah/ekspor Excel, `rekap-pengukuran`, `neraca`,
//! `klaim/*`, `tidak-diukur/*`, `rencana-petak`, `petak-rencana`, `bap-excel`.
//!
//! Audit: `_audit` Flask menulis baris manual `t_penarikan_kayu` DI SAMPING trigger DB; keduanya
//! dibuat di sini juga. Data lama/baru memakai `_serialize` (isoformat, NUMERIC → float).

use crate::auth::AppState;
use crate::db::{self, Baris, Param};
use crate::diameter::{sql_kelas_expr, KELAS_ORDER};
use crate::guard::{ApiError, AuthUser};
use crate::py::{arg, arg_int, benar, float_py, galat_500, int_py, repr_float, sql, str_py, strip_atau_kosong, Badan};
use axum::{
    extract::{ConnectInfo, Path, Query, State},
    http::StatusCode,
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
        .route("/api/penarikan/lhc-summary", get(lhc_summary))
        .route("/api/penarikan/kelas-diameter", get(kelas_diameter))
        .route("/api/penarikan/petak-rencana", get(petak_rencana))
        .route("/api/penarikan/rencana-petak", get(detail_rencana_petak))
        .route("/api/penarikan/klaim", get(klaim_daftar).post(klaim_buat))
        .route("/api/penarikan/klaim/resolve", post(klaim_resolve))
        .route("/api/penarikan/klaim/{id_kayu}", delete(klaim_hapus))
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
    let sql_n = format!("SELECT COUNT(*) AS n FROM t_penarikan_kayu p WHERE {wstr}");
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
    let (total, rows) = tokio::try_join!(db::semua(&s.pool, p.kueri(&sql_n)), db::daftar(&s.pool, p2.kueri(&sql_rows)))?;
    let total = total.first().and_then(|r| r.get("n")).and_then(Value::as_i64).unwrap_or(0);
    berhasil(
        StatusCode::OK,
        json!({ "total": total, "page": page, "per_page": per_page, "data": rows }),
    )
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

/// `_resolve_batang`: batang di t_lhp_batang (id_kayu atau id_barcode) dengan kontraktor dari pengukuran.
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
              LIMIT 1",
        )
        .bind(input),
    )
    .await
}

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
            out.push(json!({ "input": i, "found": false, "status": null, "pesan": "Tidak ditemukan di LHP" }));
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
         LEFT JOIN t_lhp_batang l ON l.id_kayu = k.id_kayu
         {wstr}
         ORDER BY k.tanggal_klaim DESC, k.id DESC LIMIT 1000"
    );
    let sql_tot = format!(
        "SELECT COUNT(*) AS n, ROUND(COALESCE(SUM(k.volume_m3),0)::numeric, 2)::float AS vol
         FROM t_klaim_penarikan k LEFT JOIN t_lhp_batang l ON l.id_kayu = k.id_kayu {wstr}"
    );
    let (rows, tot) = tokio::try_join!(db::daftar(&s.pool, p.kueri(&sql_rows)), db::semua(&s.pool, p.kueri(&sql_tot)))?;
    let t = tot.first().cloned().unwrap_or_default();
    berhasil(
        StatusCode::OK,
        json!({ "data": rows, "total": t.get("n").cloned().unwrap_or(Value::Null), "total_volume": t.get("vol").cloned().unwrap_or(Value::Null) }),
    )
}

async fn klaim_buat(u: AuthUser, State(s): State<AppState>, Badan(d): Badan) -> Hasil {
    u.butuh_role("operator")?;
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    let hari_ini = chrono::Local::now().format("%Y-%m-%d").to_string();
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
