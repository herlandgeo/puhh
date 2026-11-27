//! `/api/lhc/*` JSON — padanan `routes/lhc.py`: daftar berhalaman, rekap, daftar blok, hapus.
//!
//! Kelas diameter & sortimen dihitung dari `diameter_cm` (`diameter.rs`), bukan kolom tersimpan.

use crate::aktivitas::ip_klien;
use crate::auth::AppState;
use crate::db::{self, Param};
use crate::diameter::{sql_kelas_expr, sql_sortimen_expr};
use crate::guard::{ApiError, AuthUser};
use crate::py::{arg, arg_int, benar, sql, Badan};
use crate::urutan::sql_urut_blok;
use axum::{
    extract::{ConnectInfo, Path, Query, State},
    http::{HeaderMap, StatusCode},
    response::{IntoResponse, Response},
    routing::{delete, get},
    Json, Router,
};
use serde_json::{json, Value};
use std::{collections::HashMap, net::SocketAddr};

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/lhc", get(daftar))
        .route("/api/lhc/rekap", get(rekap))
        .route("/api/lhc/blok-list", get(daftar_blok))
        .route("/api/lhc/hapus-blok", delete(hapus_blok))
        .route("/api/lhc/{id}", delete(hapus))
}

type Hasil = Result<Response, ApiError>;
type Q = Query<HashMap<String, String>>;

// ── daftar ─────────────────────────────────────────────────

async fn daftar(_u: AuthUser, State(s): State<AppState>, Query(a): Q) -> Hasil {
    let page = arg_int(&a, "page", 1)?.max(1);
    let per_page = arg_int(&a, "per_page", 50)?.clamp(10, 200);
    let kelas = sql_kelas_expr("diameter_cm");
    let sortimen = sql_sortimen_expr("diameter_cm");

    let mut p = Param::default();
    let mut w = Vec::new();
    if !arg(&a, "blok").is_empty() {
        w.push(format!("kode_blok={}", p.ikat_str(arg(&a, "blok"))));
    }
    if !arg(&a, "kelompok").is_empty() {
        w.push(format!("kelompok_jenis={}", p.ikat_str(arg(&a, "kelompok"))));
    }
    // tahun = tahun tanggal LHC (bukan tahun RKT)
    if !arg(&a, "tahun").is_empty() {
        w.push(format!("EXTRACT(YEAR FROM tanggal_lhc)::text={}", p.ikat_str(arg(&a, "tahun"))));
    }
    // filter memakai kelas/sortimen hasil hitung, jadi penulisan lama yang berbeda tetap tersaring
    if !arg(&a, "kel_diam").is_empty() {
        w.push(format!("({kelas})={}", p.ikat_str(arg(&a, "kel_diam"))));
    }
    if !arg(&a, "sortimen").is_empty() {
        w.push(format!("({sortimen})={}", p.ikat_str(arg(&a, "sortimen"))));
    }
    let cari = arg(&a, "q").trim();
    if !cari.is_empty() {
        let n = p.ikat(Some(format!("%{cari}%")));
        w.push(format!(
            "(jenis ILIKE {n} OR id_petak ILIKE {n} OR no_pohon ILIKE {n} OR kode_blok ILIKE {n} OR id_barcode ILIKE {n})"
        ));
    }
    let w = if w.is_empty() { String::new() } else { format!("WHERE {}", w.join(" AND ")) };

    let sql_n = format!("SELECT COUNT(*) AS n FROM t_lhc {w}");
    let mut p2 = Param(p.0.clone());
    let n_lim = p2.ikat(Some(per_page.to_string()));
    let n_off = p2.ikat(Some(((page - 1) * per_page).to_string()));
    let sql_rows = format!(
        "SELECT id, no_dokumen, tanggal_lhc, tahun_rkt, kode_blok, id_petak, id_barcode,
                no_pohon, jenis, kelompok_jenis, diameter_cm, tinggi_m, volume_m3,
                faktor_eksploitasi,
                ({kelas})    AS kelompok_diameter,
                ({sortimen}) AS sortimen,
                koordinat_x, koordinat_y, created_at
         FROM t_lhc {w}
         ORDER BY tanggal_lhc DESC NULLS LAST, kode_blok, id_petak, no_pohon
         LIMIT {n_lim}::bigint OFFSET {n_off}::bigint"
    );

    let (total, rows) = tokio::try_join!(db::semua(&s.pool, p.kueri(&sql_n)), db::daftar(&s.pool, p2.kueri(&sql_rows)))?;
    let total = total.first().and_then(|r| r.get("n")).and_then(Value::as_i64).unwrap_or(0);
    let total_pages = if total > 0 { (total + per_page - 1) / per_page } else { 1 };
    Ok(Json(json!({
        "data": rows, "total": total, "page": page, "per_page": per_page, "total_pages": total_pages,
    }))
    .into_response())
}

// ── rekap: kelompok jenis × kelas diameter × sortimen ──────

/// Penyaring rekap: blok, kelompok, kelas diameter, sortimen (sama dengan daftar `/lhc`).
/// `dengan_blok = false` dipakai ringkasan per blok, yang selalu menampilkan semua blok.
fn where_rekap(p: &mut Param, a: &HashMap<String, String>, dengan_blok: bool) -> String {
    let kelas = sql_kelas_expr("diameter_cm");
    let sortimen = sql_sortimen_expr("diameter_cm");
    let mut w = Vec::new();
    if dengan_blok && !arg(a, "blok").is_empty() {
        w.push(format!("kode_blok={}", p.ikat_str(arg(a, "blok"))));
    }
    if !arg(a, "kelompok").is_empty() {
        w.push(format!("kelompok_jenis={}", p.ikat_str(arg(a, "kelompok"))));
    }
    if !arg(a, "tahun").is_empty() {
        w.push(format!("EXTRACT(YEAR FROM tanggal_lhc)::text={}", p.ikat_str(arg(a, "tahun"))));
    }
    if !arg(a, "kel_diam").is_empty() {
        w.push(format!("({kelas})={}", p.ikat_str(arg(a, "kel_diam"))));
    }
    if !arg(a, "sortimen").is_empty() {
        w.push(format!("({sortimen})={}", p.ikat_str(arg(a, "sortimen"))));
    }
    if w.is_empty() { String::new() } else { format!("WHERE {}", w.join(" AND ")) }
}

async fn rekap(_u: AuthUser, State(s): State<AppState>, Query(a): Q) -> Hasil {
    let mut p = Param::default();
    let w = where_rekap(&mut p, &a, true);
    let mut pb = Param::default();
    let wb = where_rekap(&mut pb, &a, false);
    let kelas = sql_kelas_expr("diameter_cm");
    let sortimen = sql_sortimen_expr("diameter_cm");

    let sql_summary = format!(
        "SELECT
            COUNT(*)                                              AS total_pohon,
            COALESCE(SUM(volume_m3), 0)                          AS total_volume,
            COALESCE(AVG(diameter_cm), 0)                        AS avg_diameter,
            COALESCE(AVG(tinggi_m), 0)                           AS avg_tinggi,
            COUNT(DISTINCT kode_blok)                            AS jumlah_blok,
            COUNT(DISTINCT jenis)                                AS jumlah_jenis,
            COUNT(*) FILTER(WHERE kelompok_jenis='Meranti')      AS meranti_pohon,
            COALESCE(SUM(volume_m3) FILTER(WHERE kelompok_jenis='Meranti'), 0) AS meranti_volume,
            COUNT(*) FILTER(WHERE kelompok_jenis='RC')           AS rc_pohon,
            COALESCE(SUM(volume_m3) FILTER(WHERE kelompok_jenis='RC'), 0)      AS rc_volume,
            COALESCE(AVG(faktor_eksploitasi), 0.700)             AS avg_fe
         FROM t_lhc {w}"
    );
    let sql_kel = format!(
        "SELECT kelompok_jenis, COUNT(*) AS pohon, COALESCE(SUM(volume_m3),0) AS volume,
                COALESCE(AVG(diameter_cm),0) AS avg_diameter
         FROM t_lhc {w} GROUP BY kelompok_jenis ORDER BY kelompok_jenis"
    );
    let sql_diam = format!(
        "SELECT ({kelas}) AS kelompok_diameter, kelompok_jenis, COUNT(*) AS pohon,
                COALESCE(SUM(volume_m3),0) AS volume
         FROM t_lhc {w}
         GROUP BY ({kelas}), kelompok_jenis
         ORDER BY
            CASE ({kelas})
                WHEN '10-19 cm' THEN 1 WHEN '20-29 cm' THEN 2 WHEN '30-39 cm' THEN 3
                WHEN '40-49 cm' THEN 4 WHEN '50-59 cm' THEN 5 WHEN '60 cm Up' THEN 6 ELSE 7 END,
            kelompok_jenis"
    );
    let sql_sort = format!(
        "SELECT ({sortimen}) AS sortimen, kelompok_jenis, COUNT(*) AS pohon,
                COALESCE(SUM(volume_m3),0) AS volume, COALESCE(AVG(diameter_cm),0) AS avg_diameter
         FROM t_lhc {w}
         GROUP BY ({sortimen}), kelompok_jenis ORDER BY 1, kelompok_jenis"
    );
    let sql_blok = format!(
        "SELECT kode_blok, id_petak, COUNT(*) AS pohon, COALESCE(SUM(volume_m3),0) AS volume,
                COUNT(DISTINCT jenis) AS jenis,
                COUNT(*) FILTER(WHERE kelompok_jenis='Meranti') AS meranti,
                COUNT(*) FILTER(WHERE kelompok_jenis='RC')      AS rc
         FROM t_lhc {w} GROUP BY kode_blok, id_petak ORDER BY kode_blok, id_petak"
    );
    let sql_jenis = format!(
        "SELECT jenis, kelompok_jenis, ({sortimen}) AS sortimen, COUNT(*) AS pohon,
                COALESCE(SUM(volume_m3),0) AS volume, COALESCE(AVG(diameter_cm),0) AS avg_diameter
         FROM t_lhc {w}
         GROUP BY jenis, kelompok_jenis, ({sortimen})
         ORDER BY pohon DESC LIMIT 20"
    );
    // ringkasan per blok selalu semua blok (filter blok tidak berlaku), filter lain tetap
    let sql_blok_sum = format!(
        "SELECT kode_blok, COUNT(*) AS pohon, COALESCE(SUM(volume_m3),0) AS volume,
                COUNT(DISTINCT id_petak) AS jumlah_petak, COUNT(DISTINCT jenis) AS jumlah_jenis,
                COUNT(*) FILTER(WHERE kelompok_jenis='Meranti') AS meranti_pohon,
                COALESCE(SUM(volume_m3) FILTER(WHERE kelompok_jenis='Meranti'),0) AS meranti_volume,
                COUNT(*) FILTER(WHERE kelompok_jenis='RC')      AS rc_pohon,
                COALESCE(SUM(volume_m3) FILTER(WHERE kelompok_jenis='RC'),0)      AS rc_volume,
                COUNT(*) FILTER(WHERE ({sortimen}) = 'KBK') AS kbk,
                COUNT(*) FILTER(WHERE ({sortimen}) = 'KBS') AS kbs,
                COUNT(*) FILTER(WHERE ({sortimen}) = 'KB')  AS kb
         FROM t_lhc {wb}
         GROUP BY kode_blok ORDER BY {}",
        sql_urut_blok("kode_blok", None)
    );

    // 7 kueri serentak: basis data jauh, jumlah perjalanan yang menentukan waktu tunggu.
    // satu perjalanan, satu koneksi (dulu try_join paralel menyita seluruh pool)
    let mut h = db::banyak(&s.pool, &[(&sql_summary, &p), (&sql_kel, &p), (&sql_diam, &p), (&sql_sort, &p), (&sql_blok, &p), (&sql_jenis, &p), (&sql_blok_sum, &pb)]).await?.into_iter();
    let summary = h.next().unwrap_or_default();
    let per_kelompok = db::jadi_daftar(h.next().unwrap_or_default());
    let per_kel_diam = db::jadi_daftar(h.next().unwrap_or_default());
    let per_sortimen = db::jadi_daftar(h.next().unwrap_or_default());
    let per_blok = db::jadi_daftar(h.next().unwrap_or_default());
    let per_jenis = db::jadi_daftar(h.next().unwrap_or_default());
    let per_blok_summary = db::jadi_daftar(h.next().unwrap_or_default());
    Ok(Json(json!({
        "summary": summary.into_iter().next().map(Value::Object).unwrap_or(Value::Null),
        "per_kelompok": per_kelompok,
        "per_kel_diam": per_kel_diam,
        "per_sortimen": per_sortimen,
        "per_blok": per_blok,
        "per_blok_summary": per_blok_summary,
        "per_jenis": per_jenis,
    }))
    .into_response())
}

async fn daftar_blok(_u: AuthUser, State(s): State<AppState>) -> Hasil {
    let sql_q = format!(
        "SELECT kode_blok, COUNT(*) AS pohon, COALESCE(SUM(volume_m3),0) AS volume,
                MIN(tanggal_lhc) AS tgl_awal, MAX(tanggal_lhc) AS tgl_akhir
         FROM t_lhc GROUP BY kode_blok ORDER BY {}",
        sql_urut_blok("kode_blok", None)
    );
    Ok(Json(db::daftar(&s.pool, sqlx::query(&sql_q)).await?).into_response())
}

// ── hapus ──────────────────────────────────────────────────

async fn hapus(
    u: AuthUser,
    State(s): State<AppState>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    Path(id): Path<i32>,
) -> Hasil {
    u.butuh_edit()?;
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    let lama = sqlx::query("SELECT * FROM t_lhc WHERE id=$1")
        .bind(id)
        .fetch_optional(&mut *c)
        .await
        .map_err(db::galat_db)?;
    let Some(lama) = lama else {
        return Err(ApiError::new(StatusCode::NOT_FOUND, "Tidak ditemukan"));
    };
    db::jalankan(&mut c, sqlx::query("DELETE FROM t_lhc WHERE id=$1").bind(id)).await?;
    // audit_log("t_lhc", id, "DELETE", dict(old), None, _uid()) — gagal menulis jejak tidak menggagalkan hapus
    let uid: Option<i32> = u.0.sub.parse().ok();
    if let Err(e) = sqlx::query(
        "INSERT INTO audit_log(tabel, record_id, aksi, data_lama, data_baru, user_id, ip_address)
         VALUES('t_lhc', $1, 'DELETE', $2::jsonb, NULL, $3, $4)",
    )
    .bind(id.to_string())
    .bind(Value::Object(db::baris_ke_json_str_py(&lama)).to_string())
    .bind(uid)
    .bind(ip_klien(&headers, Some(addr)))
    .execute(&mut *c)
    .await
    {
        eprintln!("Gagal menulis audit_log: {e}");
    }
    Ok(Json(json!({ "ok": true })).into_response())
}

async fn hapus_blok(u: AuthUser, State(s): State<AppState>, Badan(d): Badan) -> Hasil {
    u.butuh_edit()?;
    // (get_json() or {}).get("kode_blok", "")
    if !benar(d.get("kode_blok")) {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "kode_blok wajib"));
    }
    let blok = sql(d.get("kode_blok"));
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    let n: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM t_lhc WHERE kode_blok=$1")
        .bind(&blok)
        .fetch_one(&mut *c)
        .await
        .map_err(db::galat_db)?;
    db::jalankan(&mut c, sqlx::query("DELETE FROM t_lhc WHERE kode_blok=$1").bind(&blok)).await?;
    Ok(Json(json!({ "ok": true, "pesan": format!("{n} data dihapus") })).into_response())
}
