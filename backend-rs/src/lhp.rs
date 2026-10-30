//! `/api/lhp/*` JSON — padanan `routes/lhp.py`: daftar, ringkasan, rekap, detail, `next-id`,
//! `lhc-pending`, dan tulis sederhana (tambah, ubah, void, `batch`).
//!
//! Masih Flask (tahap berikutnya): `stok`, seluruh ekspor/templat/unggah, serta
//! `generate-dari-lhc` / `generate-dari-pengukuran` (transaksi + `SELECT FOR UPDATE`).
//!
//! `audit()` manual di Flask TIDAK pernah menulis apa pun: `json.dumps` gagal pada `Decimal`/
//! `datetime` dan galatnya ditelan. Jejak audit LHP hanya dari trigger DB (UPDATE/DELETE), jadi
//! Rust sengaja tidak menulis audit manual.
//!
//! Rute statis yang belum diporting didaftarkan eksplisit ke proxy: tanpa itu `GET /{id}` milik
//! Rust akan menelan jalur seperti `/export` atau `/stok` sebagai "ID kayu".

use crate::auth::AppState;
use crate::db::{self, Baris, Param};
use crate::diameter::{sql_kelas_expr, KELAS_ORDER};
use crate::guard::{ApiError, AuthUser};
use crate::proxy::teruskan;
use crate::py::{ada, arg, arg_int, benar, bulat2, float_py, galat_500, int_py, sql, Badan};
use crate::urutan::{sql_urut_blok, sql_urut_sortimen_lhp};
use axum::{
    extract::{Path, Query, State},
    http::StatusCode,
    response::{IntoResponse, Response},
    routing::{get, post},
    Json, Router,
};
use serde_json::{json, Map, Value};
use std::collections::HashMap;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/lhp", get(daftar).post(tambah))
        .route("/api/lhp/batch", post(batch))
        .route("/api/lhp/stats", get(statistik))
        .route("/api/lhp/rekap", get(rekap))
        .route("/api/lhp/next-id", get(next_id))
        .route("/api/lhp/lhc-pending", get(lhc_pending))
        .route("/api/lhp/{id}", get(detail).put(ubah).delete(void))
        // belum diporting -> Flask (harus mendahului {id})
        .route("/api/lhp/stok", get(teruskan))
        .route("/api/lhp/export", get(teruskan))
        .route("/api/lhp/export-stok", get(teruskan))
        .route("/api/lhp/export-rekap-kontraktor", get(teruskan))
        .route("/api/lhp/export-rekap-daftar", get(teruskan))
        .route("/api/lhp/template", get(teruskan))
}

type Hasil = Result<Response, ApiError>;
type Q = Query<HashMap<String, String>>;

/// `SORT_COLS`.
const SORT_COLS: [&str; 8] =
    ["id_kayu", "jenis", "kode_blok", "volume_m3", "diameter_rata_cm", "created_at", "status_baris", "kelompok_jenis"];

/// `_kelas_diameter_terpilih`: '10-19 cm,40-49 cm' → kelas sah saja.
fn kelas_terpilih(raw: &str) -> Vec<String> {
    raw.split(',').map(str::trim).filter(|x| !x.is_empty() && KELAS_ORDER.contains(x)).map(String::from).collect()
}

const URUT_KELAS: &str = "CASE kelompok_diameter
            WHEN '10-19 cm' THEN 1 WHEN '20-29 cm' THEN 2
            WHEN '30-39 cm' THEN 3 WHEN '40-49 cm' THEN 4
            WHEN '50-59 cm' THEN 5 WHEN '60 cm Up' THEN 6
            ELSE 7 END";

// ── daftar ─────────────────────────────────────────────────

async fn daftar(_u: AuthUser, State(s): State<AppState>, Query(a): Q) -> Hasil {
    let page = arg_int(&a, "page", 1)?.max(1);
    let per_page = arg_int(&a, "per_page", 50)?.clamp(10, 200);
    let mut p = Param::default();
    let mut w = vec!["1=1".to_string()];
    let cari = arg(&a, "q").trim();
    if !cari.is_empty() {
        let n = p.ikat(Some(format!("%{cari}%")));
        w.push(format!("(id_kayu ILIKE {n} OR jenis ILIKE {n} OR petak ILIKE {n})"));
    }
    if !arg(&a, "blok").is_empty() {
        w.push(format!("kode_blok={}", p.ikat_str(arg(&a, "blok"))));
    }
    if !arg(&a, "jenis").is_empty() {
        w.push(format!("jenis ILIKE {}", p.ikat(Some(format!("%{}%", arg(&a, "jenis"))))));
    }
    if !arg(&a, "kelompok").is_empty() {
        w.push(format!("kelompok_jenis={}", p.ikat_str(arg(&a, "kelompok"))));
    }
    let kel = kelas_terpilih(arg(&a, "kelompok_diameter"));
    if !kel.is_empty() {
        // kelas diderive dari diameter asli (kolom tersimpan bisa basi)
        let ph: Vec<String> = kel.iter().map(|k| p.ikat_str(k)).collect();
        w.push(format!("({}) IN ({})", sql_kelas_expr("diameter_rata_cm"), ph.join(",")));
    }
    let status = a.get("status").map(String::as_str).unwrap_or("AKTIF");
    if !status.is_empty() && status != "semua" {
        w.push(format!("status_baris={}::text::status_batang", p.ikat(Some(status.to_uppercase()))));
    }
    if !arg(&a, "tgl_dari").is_empty() {
        w.push(format!("tanggal_lhp>={}::date", p.ikat_str(arg(&a, "tgl_dari"))));
    }
    if !arg(&a, "tgl_sampai").is_empty() {
        w.push(format!("tanggal_lhp<={}::date", p.ikat_str(arg(&a, "tgl_sampai"))));
    }
    let sort_by = a.get("sort").map(String::as_str).filter(|c| SORT_COLS.contains(c)).unwrap_or("id_kayu");
    let arah = if a.get("dir").is_some_and(|d| d.to_lowercase() == "desc") { "DESC" } else { "ASC" };
    let urut = if sort_by == "id_kayu" {
        format!("lpad(regexp_replace(id_kayu, '[^0-9]', '', 'g') || '0', 10, '0') {arah}, id_kayu {arah}")
    } else {
        format!("{sort_by} {arah}")
    };
    let wstr = w.join(" AND ");
    let sql_n = format!("SELECT COUNT(*) AS n FROM t_lhp_batang WHERE {wstr}");
    let mut p2 = Param(p.0.clone());
    let n_lim = p2.ikat(Some(per_page.to_string()));
    let n_off = p2.ikat(Some(((page - 1) * per_page).to_string()));
    let sql_rows = format!(
        "SELECT id_kayu, id_barcode, tahun_produksi, kode_blok, petak,
                jenis, kelompok_jenis, no_pohon, panjang_m,
                diameter_pangkal_cm, diameter_ujung_cm, diameter_rata_cm,
                volume_m3, gr, pct_gr, vol_gr, kelompok_diameter,
                sortimen, kontraktor, status_baris, keterangan,
                no_lhp, tanggal_lhp, sumber_pengukuran_id,
                created_at, updated_at
         FROM t_lhp_batang WHERE {wstr}
         ORDER BY {urut}
         LIMIT {n_lim}::bigint OFFSET {n_off}::bigint"
    );
    let (total, rows) = tokio::try_join!(db::semua(&s.pool, p.kueri(&sql_n)), db::daftar(&s.pool, p2.kueri(&sql_rows)))?;
    let total = total.first().and_then(|r| r.get("n")).and_then(Value::as_i64).unwrap_or(0);
    let total_pages = if total > 0 { (total + per_page - 1) / per_page } else { 1 };
    Ok(Json(json!({
        "data": rows,
        "pagination": { "page": page, "per_page": per_page, "total": total, "total_pages": total_pages },
    }))
    .into_response())
}

// ── statistik ──────────────────────────────────────────────

async fn statistik(_u: AuthUser, State(s): State<AppState>, Query(a): Q) -> Hasil {
    let blok = arg(&a, "blok");
    let mut p = Param::default();
    let w = if blok.is_empty() { String::new() } else { format!("WHERE kode_blok={}", p.ikat_str(blok)) };
    let sql_sum = format!(
        "SELECT COUNT(*) AS total_batang,
                ROUND(SUM(volume_m3)::numeric, 2)  AS total_volume,
                COUNT(*) FILTER(WHERE status_baris='AKTIF')    AS stok_batang,
                ROUND(SUM(volume_m3) FILTER(WHERE status_baris='AKTIF')::numeric, 2) AS stok_volume,
                COUNT(*) FILTER(WHERE status_baris='TERJUAL')  AS terjual_batang,
                ROUND(SUM(volume_m3) FILTER(WHERE status_baris='TERJUAL')::numeric, 2) AS terjual_volume,
                COUNT(*) FILTER(WHERE sumber_pengukuran_id IS NOT NULL) AS dari_lhc,
                ROUND(AVG(diameter_rata_cm)::numeric,1) AS rata_diameter
         FROM t_lhp_batang {w}"
    );
    let sql_blok = format!(
        "SELECT kode_blok AS blok,
                COUNT(*) AS batang, ROUND(SUM(volume_m3)::numeric, 2) AS volume,
                COUNT(*) FILTER(WHERE status_baris='AKTIF')   AS stok,
                COUNT(*) FILTER(WHERE status_baris='TERJUAL') AS terjual
         FROM t_lhp_batang {w} GROUP BY kode_blok ORDER BY {}",
        sql_urut_blok("kode_blok", None)
    );
    let sql_kel = format!(
        "SELECT kelompok_jenis, COUNT(*) AS batang, ROUND(SUM(volume_m3)::numeric, 2) AS volume
         FROM t_lhp_batang {w} GROUP BY kelompok_jenis"
    );
    let sql_diam = format!(
        "SELECT kelompok_diameter, COUNT(*) AS batang, ROUND(SUM(volume_m3)::numeric, 2) AS volume
         FROM t_lhp_batang {w} GROUP BY kelompok_diameter ORDER BY {URUT_KELAS}"
    );
    let (sm, per_blok, per_kel, per_diam) = tokio::try_join!(
        db::semua(&s.pool, p.kueri(&sql_sum)),
        db::daftar(&s.pool, p.kueri(&sql_blok)),
        db::daftar(&s.pool, p.kueri(&sql_kel)),
        db::daftar(&s.pool, p.kueri(&sql_diam)),
    )?;
    Ok(Json(json!({
        "summary": sm.into_iter().next().map(Value::Object).unwrap_or(Value::Null),
        "per_blok": per_blok, "per_kelompok": per_kel, "per_diameter": per_diam,
    }))
    .into_response())
}

// ── rekap ──────────────────────────────────────────────────

async fn rekap(_u: AuthUser, State(s): State<AppState>, Query(a): Q) -> Hasil {
    let mut p = Param::default();
    // setiap syarat ditulis sekali dengan penanda `{c}` untuk awalan kolom ("" atau "l.")
    let mut syarat: Vec<String> = vec![];
    let status = a.get("status").map(String::as_str).unwrap_or("semua");
    if !status.is_empty() && status != "semua" {
        let n = p.ikat(Some(status.to_uppercase()));
        syarat.push(format!("{{c}}status_baris = {n}::text::status_batang"));
    } else {
        syarat.push("{c}status_baris != 'VOID'".to_string());
    }
    if !arg(&a, "no_lhp").is_empty() {
        syarat.push(format!("{{c}}no_lhp = {}", p.ikat_str(arg(&a, "no_lhp"))));
    }
    if !arg(&a, "blok").is_empty() {
        syarat.push(format!("{{c}}kode_blok = {}", p.ikat_str(arg(&a, "blok"))));
    }
    if !arg(&a, "bulan").is_empty() {
        syarat.push(format!("TO_CHAR({{c}}tanggal_lhp,'YYYY-MM') = {}", p.ikat_str(arg(&a, "bulan"))));
    }
    if !arg(&a, "tgl_dari").is_empty() {
        syarat.push(format!("{{c}}tanggal_lhp >= {}::date", p.ikat_str(arg(&a, "tgl_dari"))));
    }
    if !arg(&a, "tgl_sampai").is_empty() {
        syarat.push(format!("{{c}}tanggal_lhp <= {}::date", p.ikat_str(arg(&a, "tgl_sampai"))));
    }
    let bentuk = |awalan: &str| format!("1=1 AND {}", syarat.iter().map(|x| x.replace("{c}", awalan)).collect::<Vec<_>>().join(" AND "));
    let w = bentuk("");
    let wkon = bentuk("l.");

    let sql_sum = format!(
        "SELECT COUNT(*) AS total_batang,
                ROUND(COALESCE(SUM(volume_m3),0)::numeric, 2) AS total_volume,
                COUNT(DISTINCT no_lhp) FILTER(WHERE no_lhp IS NOT NULL AND no_lhp != '') AS jumlah_lhp,
                ROUND(COALESCE(SUM(volume_m3) FILTER(WHERE kelompok_jenis='Meranti'),0)::numeric, 2) AS meranti_volume,
                ROUND(COALESCE(SUM(volume_m3) FILTER(WHERE kelompok_jenis='RC'),0)::numeric, 2) AS rc_volume
         FROM t_lhp_batang WHERE {w}"
    );
    let sql_no_lhp = format!(
        "SELECT COALESCE(no_lhp,'-') AS no_lhp,
                TO_CHAR(tanggal_lhp,'YYYY-MM-DD') AS tanggal_lhp,
                COUNT(*) AS batang,
                ROUND(COALESCE(SUM(volume_m3),0)::numeric, 2) AS volume,
                ROUND(COALESCE(SUM(volume_m3) FILTER(WHERE kelompok_jenis='Meranti'),0)::numeric, 2) AS meranti_volume,
                ROUND(COALESCE(SUM(volume_m3) FILTER(WHERE kelompok_jenis='RC'),0)::numeric, 2) AS rc_volume,
                COUNT(DISTINCT kode_blok) AS jumlah_blok
         FROM t_lhp_batang WHERE {w}
         GROUP BY no_lhp, tanggal_lhp
         ORDER BY tanggal_lhp DESC NULLS LAST, {}, no_lhp",
        sql_urut_sortimen_lhp("no_lhp")
    );
    let sql_blok = format!(
        "SELECT kode_blok AS blok, COUNT(*) AS batang,
                ROUND(COALESCE(SUM(volume_m3),0)::numeric, 2) AS volume,
                COUNT(DISTINCT no_lhp) FILTER(WHERE no_lhp IS NOT NULL) AS jumlah_lhp,
                ROUND(COALESCE(SUM(volume_m3) FILTER(WHERE kelompok_jenis='Meranti'),0)::numeric, 2) AS meranti_volume,
                ROUND(COALESCE(SUM(volume_m3) FILTER(WHERE kelompok_jenis='RC'),0)::numeric, 2) AS rc_volume
         FROM t_lhp_batang WHERE {w}
         GROUP BY kode_blok ORDER BY {}",
        sql_urut_blok("kode_blok", None)
    );
    let sql_kel = format!(
        "SELECT kelompok_jenis, COUNT(*) AS batang,
                ROUND(COALESCE(SUM(volume_m3),0)::numeric, 2) AS volume,
                ROUND(AVG(diameter_rata_cm)::numeric,1) AS avg_diameter
         FROM t_lhp_batang WHERE {w} GROUP BY kelompok_jenis"
    );
    let sql_diam = format!(
        "SELECT kelompok_diameter, COUNT(*) AS batang,
                ROUND(COALESCE(SUM(volume_m3),0)::numeric, 2) AS volume
         FROM t_lhp_batang WHERE {w} GROUP BY kelompok_diameter ORDER BY {URUT_KELAS}"
    );
    let sql_bulan = format!(
        "SELECT TO_CHAR(tanggal_lhp,'YYYY-MM') AS bulan, COUNT(*) AS batang,
                ROUND(COALESCE(SUM(volume_m3),0)::numeric, 2) AS volume,
                COUNT(DISTINCT no_lhp) FILTER(WHERE no_lhp IS NOT NULL) AS jumlah_lhp
         FROM t_lhp_batang WHERE {w} AND tanggal_lhp IS NOT NULL
         GROUP BY TO_CHAR(tanggal_lhp,'YYYY-MM') ORDER BY bulan DESC"
    );
    // kontraktor dari t_lhc_pengukuran (kolom t_lhp_batang.kontraktor umumnya kosong)
    let sql_kon = format!(
        "SELECT COALESCE(NULLIF(TRIM(pk.kontraktor),''), NULLIF(TRIM(l.kontraktor),''), '(Tidak dicatat)') AS kontraktor,
                COUNT(*) AS batang,
                ROUND(COALESCE(SUM(l.volume_m3),0)::numeric, 2) AS volume,
                ROUND(COALESCE(SUM(l.volume_m3) FILTER(WHERE l.kelompok_jenis='Meranti'),0)::numeric, 2) AS meranti_volume,
                ROUND(COALESCE(SUM(l.volume_m3) FILTER(WHERE l.kelompok_jenis='RC'),0)::numeric, 2) AS rc_volume,
                ROUND(COALESCE(SUM(l.volume_m3) FILTER(WHERE l.kelompok_jenis='KI'),0)::numeric, 2) AS ki_volume,
                COUNT(*) FILTER(WHERE l.kelompok_jenis='Meranti') AS meranti_batang,
                COUNT(*) FILTER(WHERE l.kelompok_jenis='RC') AS rc_batang,
                COUNT(*) FILTER(WHERE l.kelompok_jenis='KI') AS ki_batang,
                COUNT(DISTINCT l.no_lhp) FILTER(WHERE l.no_lhp IS NOT NULL AND l.no_lhp != '') AS jumlah_lhp,
                COUNT(DISTINCT l.kode_blok) FILTER(WHERE l.kode_blok IS NOT NULL) AS jumlah_blok,
                ROUND(AVG(l.diameter_rata_cm)::numeric,1) AS avg_diameter
         FROM t_lhp_batang l
         LEFT JOIN t_lhc_pengukuran pk ON pk.id_lhp_kayu = l.id_kayu
         WHERE {wkon}
         GROUP BY COALESCE(NULLIF(TRIM(pk.kontraktor),''), NULLIF(TRIM(l.kontraktor),''), '(Tidak dicatat)')
         ORDER BY volume DESC"
    );
    let sql_daftar = format!(
        "SELECT * FROM (
            SELECT DISTINCT no_lhp, TO_CHAR(tanggal_lhp,'YYYY-MM-DD') AS tanggal_lhp
            FROM t_lhp_batang
            WHERE no_lhp IS NOT NULL AND no_lhp != '' AND status_baris != 'VOID'
         ) x ORDER BY tanggal_lhp DESC NULLS LAST, {}, no_lhp",
        sql_urut_sortimen_lhp("no_lhp")
    );
    let tanpa = Param::default();
    let (summary, per_no_lhp, per_blok, per_kel, per_diam, per_bulan, per_kon, no_lhp_list) = tokio::try_join!(
        db::semua(&s.pool, p.kueri(&sql_sum)),
        db::daftar(&s.pool, p.kueri(&sql_no_lhp)),
        db::daftar(&s.pool, p.kueri(&sql_blok)),
        db::daftar(&s.pool, p.kueri(&sql_kel)),
        db::daftar(&s.pool, p.kueri(&sql_diam)),
        db::daftar(&s.pool, p.kueri(&sql_bulan)),
        db::daftar(&s.pool, p.kueri(&sql_kon)),
        db::daftar(&s.pool, tanpa.kueri(&sql_daftar)),
    )?;
    Ok(Json(json!({
        "summary": summary.into_iter().next().map(Value::Object).unwrap_or(Value::Null),
        "per_no_lhp": per_no_lhp, "per_blok": per_blok, "per_kelompok": per_kel,
        "per_diameter": per_diam, "per_bulan": per_bulan, "per_kontraktor": per_kon,
        "no_lhp_list": no_lhp_list,
    }))
    .into_response())
}

// ── next-id ────────────────────────────────────────────────

async fn next_id(_u: AuthUser, State(s): State<AppState>, Query(a): Q) -> Hasil {
    let prefix = a.get("prefix").map(|x| x.to_uppercase()).unwrap_or_else(|| "A".to_string());
    let mut p = Param::default();
    let n_like = p.ikat(Some(format!("{prefix}%")));
    let sql_q = format!("SELECT id_kayu FROM t_lhp_batang WHERE id_kayu LIKE {n_like} ORDER BY id_kayu DESC LIMIT 1");
    let last = db::semua(&s.pool, p.kueri(&sql_q)).await?;
    let mut n: i64 = 1;
    if let Some(id) = last.first().and_then(|r| r.get("id_kayu")).and_then(Value::as_str) {
        let sisa: String = id.chars().skip(prefix.chars().count()).collect();
        match int_py(Some(&Value::String(sisa))) {
            Some(x) => n = x + 1,
            None => eprintln!("Gagal parse suffix ID '{id}' di next_id, fallback n=1"),
        }
    }
    Ok(Json(json!({ "next_id": format!("{prefix}{n:04}"), "prefix": prefix, "nomor": n })).into_response())
}

// ── lhc-pending ────────────────────────────────────────────

async fn lhc_pending(_u: AuthUser, State(s): State<AppState>, Query(a): Q) -> Hasil {
    let page = arg_int(&a, "page", 1)?.max(1);
    let per_page = arg_int(&a, "per_page", 100)?.clamp(10, 500);
    let mut p = Param::default();
    let mut w = vec!["status_lhp='BELUM_LHP'".to_string()];
    if !arg(&a, "blok").is_empty() {
        w.push(format!("kode_blok={}", p.ikat_str(arg(&a, "blok"))));
    }
    if !arg(&a, "petak").is_empty() {
        w.push(format!("petak={}", p.ikat_str(arg(&a, "petak"))));
    }
    let wstr = format!("WHERE {}", w.join(" AND "));
    let sql_n = format!("SELECT COUNT(*) AS n FROM t_lhc_pengukuran {wstr}");
    let mut p2 = Param(p.0.clone());
    let n_lim = p2.ikat(Some(per_page.to_string()));
    let n_off = p2.ikat(Some(((page - 1) * per_page).to_string()));
    let sql_rows = format!(
        "SELECT id, id_kayu, id_barcode, tanggal_pengukuran, kode_blok, petak,
                jenis, kelompok_jenis, no_pohon, panjang_m,
                diameter_pangkal_cm, diameter_ujung_cm, diameter_rata_cm,
                volume_m3, kelompok_diameter, keterangan, status_lhp
         FROM t_lhc_pengukuran {wstr}
         ORDER BY kode_blok, petak, no_pohon
         LIMIT {n_lim}::bigint OFFSET {n_off}::bigint"
    );
    let tanpa = Param::default();
    let (total, rows, summary) = tokio::try_join!(
        db::semua(&s.pool, p.kueri(&sql_n)),
        db::daftar(&s.pool, p2.kueri(&sql_rows)),
        db::daftar(
            &s.pool,
            tanpa.kueri(
                "SELECT kode_blok, petak, COUNT(*) AS batang, COALESCE(SUM(volume_m3),0) AS volume,
                        COUNT(*) FILTER(WHERE status_lhp='BELUM_LHP') AS belum_lhp,
                        COUNT(*) FILTER(WHERE status_lhp='SUDAH_LHP') AS sudah_lhp
                 FROM t_lhc_pengukuran GROUP BY kode_blok, petak ORDER BY kode_blok, petak",
            ),
        ),
    )?;
    let total = total.first().and_then(|r| r.get("n")).and_then(Value::as_i64).unwrap_or(0);
    let total_pages = if total > 0 { (total + per_page - 1) / per_page } else { 1 };
    Ok(Json(json!({
        "data": rows, "total": total, "page": page, "per_page": per_page,
        "total_pages": total_pages, "summary_blok": summary,
    }))
    .into_response())
}

// ── detail ─────────────────────────────────────────────────

async fn detail(_u: AuthUser, State(s): State<AppState>, Path(id): Path<String>) -> Hasil {
    let mut c = s.pool.acquire().await.map_err(db::galat_db)?;
    let kunci = id.to_uppercase();
    let batang = db::satu(
        &mut c,
        sqlx::query(
            "SELECT l.*,
                    p.no_skshhk, p.tanggal_skshhk, p.pembeli, p.volume_jual,
                    s.aksi AS scan_terakhir, s.scan_at, s.kode_tpk,
                    lhc.id_kayu AS lhc_id_batang, lhc.tanggal_pengukuran,
                    lhc.kode_blok AS lhc_blok
             FROM t_lhp_batang l
             LEFT JOIN t_penjualan p ON p.id_kayu=l.id_kayu AND p.is_bucking=FALSE
             LEFT JOIN LATERAL(
                 SELECT aksi,scan_at,kode_tpk FROM t_scan_log
                 WHERE id_kayu=l.id_kayu ORDER BY id DESC LIMIT 1
             ) s ON TRUE
             LEFT JOIN t_lhc_pengukuran lhc ON lhc.id=l.sumber_pengukuran_id
             WHERE l.id_kayu=$1",
        )
        .bind(&kunci),
    )
    .await?;
    let Some(mut batang) = batang else {
        return Err(ApiError::new(StatusCode::NOT_FOUND, &format!("ID '{id}' tidak ditemukan")));
    };
    let scans = db::semua_di(
        &mut c,
        sqlx::query("SELECT aksi,kode_tpk,petugas,scan_at,wa_sent FROM t_scan_log WHERE id_kayu=$1 ORDER BY id DESC LIMIT 10")
            .bind(&kunci),
    )
    .await?;
    batang.insert("riwayat_scan".into(), Value::Array(scans.into_iter().map(Value::Object).collect()));
    Ok(Json(Value::Object(batang)).into_response())
}


// ═══ TULIS ═════════════════════════════════════════════════

type D = Map<String, Value>;

/// `validasi(d, partial)`: daftar pesan galat. Nilai `kelompok_jenis` yang tak bisa di-hash
/// (daftar/objek) membuat Python melempar TypeError → 500.
fn validasi(d: &D, partial: bool) -> Result<Vec<String>, ApiError> {
    let mut errs = Vec::new();
    if !partial {
        for (f, lbl) in [("id_kayu", "ID Kayu"), ("jenis", "Jenis"), ("kelompok_jenis", "Kelompok"), ("panjang_m", "Panjang"), ("diameter_rata_cm", "Diameter")] {
            if !benar(d.get(f)) {
                errs.push(format!("{lbl} wajib diisi"));
            }
        }
    }
    if benar(d.get("kelompok_jenis")) {
        match d.get("kelompok_jenis") {
            Some(Value::Array(_)) | Some(Value::Object(_)) => return Err(galat_500()),
            Some(Value::String(t)) if t == "Meranti" || t == "RC" => {}
            _ => errs.push("Kelompok harus: Meranti atau RC".to_string()),
        }
    }
    for f in ["panjang_m", "diameter_rata_cm", "diameter_pangkal_cm", "diameter_ujung_cm", "volume_m3"] {
        if let Some(v) = ada(d, f) {
            match float_py(Some(v)) {
                Some(x) if x < 0.0 => errs.push(format!("{f} tidak boleh negatif")),
                Some(_) => {}
                None => errs.push(format!("{f} harus angka")),
            }
        }
    }
    Ok(errs)
}

/// `float(v)` tanpa `or 0`; galat konversi → 500 (uncaught di Flask).
fn fl(v: Option<&Value>) -> Result<f64, ApiError> {
    float_py(v).ok_or_else(galat_500)
}

/// `float(d.get(k) or 0)`.
fn fl0(d: &D, k: &str) -> Result<f64, ApiError> {
    if benar(d.get(k)) { fl(d.get(k)) } else { Ok(0.0) }
}

/// `hitung_volume(d_cm, panjang)`: π·r²·panjang, 2 desimal.
fn hitung_volume(d_cm: f64, panjang: f64) -> f64 {
    let r = (d_cm / 100.0) / 2.0;
    bulat2(std::f64::consts::PI * r * r * panjang)
}

/// Nilai JSON mentah → teks SQL; daftar/objek tak bisa di-adapt psycopg2 → 500.
fn skalar(v: Option<&Value>) -> Result<Option<String>, ApiError> {
    match v {
        Some(Value::Array(_)) | Some(Value::Object(_)) => Err(galat_500()),
        v => Ok(sql(v)),
    }
}

fn f2(x: f64) -> Option<String> {
    Some(crate::py::repr_float(x))
}

fn berhasil(status: StatusCode, v: Value) -> Hasil {
    Ok((status, Json(v)).into_response())
}

/// Bahan INSERT yang sama untuk `tambah` dan `batch` (batch tanpa `no_skshhk_asal`).
struct Baru {
    id_kayu: String,
    d_rata: f64,
    panjang: f64,
    volume: f64,
    gr: f64,
    pct_gr: f64,
    vol_gr: f64,
    pangkal: f64,
    ujung: f64,
}

fn hitung_baru(d: &D) -> Result<Baru, ApiError> {
    let id_kayu = match d.get("id_kayu") {
        Some(Value::String(t)) => t.trim().to_uppercase(),
        _ => return Err(galat_500()), // d["id_kayu"].strip() pada bukan teks
    };
    let d_rata = fl(d.get("diameter_rata_cm"))?;
    let panjang = fl(d.get("panjang_m"))?;
    let mut volume = fl0(d, "volume_m3")?;
    if volume == 0.0 {
        volume = hitung_volume(d_rata, panjang);
    }
    let gr = fl0(d, "gr")?;
    let pct_gr = fl0(d, "pct_gr")?;
    let vol_gr = bulat2(volume * pct_gr / 100.0);
    Ok(Baru { id_kayu, d_rata, panjang, volume, gr, pct_gr, vol_gr, pangkal: fl0(d, "diameter_pangkal_cm")?, ujung: fl0(d, "diameter_ujung_cm")? })
}

async fn tambah(u: AuthUser, State(s): State<AppState>, Badan(d): Badan) -> Hasil {
    u.butuh_role("operator")?;
    let errs = validasi(&d, false)?;
    if !errs.is_empty() {
        return berhasil(StatusCode::BAD_REQUEST, json!({ "error": "Validasi gagal", "detail": errs }));
    }
    let b = hitung_baru(&d)?;
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    if db::satu(&mut c, sqlx::query("SELECT 1 FROM t_lhp_batang WHERE id_kayu=$1").bind(&b.id_kayu)).await?.is_some() {
        return Err(ApiError::new(StatusCode::CONFLICT, &format!("ID '{}' sudah ada", b.id_kayu)));
    }
    let uid: i32 = u.0.sub.parse().map_err(|_| galat_500())?;
    let mut p = Param::default();
    let tahun = if d.contains_key("tahun_produksi") { skalar(d.get("tahun_produksi"))? } else { Some("2024".to_string()) };
    let sortimen = if d.contains_key("sortimen") { skalar(d.get("sortimen"))? } else { Some("KB".to_string()) };
    let sql_ins = format!(
        "INSERT INTO t_lhp_batang(id_kayu,id_barcode,tahun_produksi,kode_blok,tahun_rkt,
            tpk_hutan,no_urut,petak,jenis,kelompok_jenis,no_pohon,panjang_m,
            diameter_pangkal_cm,diameter_ujung_cm,diameter_rata_cm,volume_m3,
            gr,pct_gr,vol_gr,keterangan,sortimen,kontraktor,no_skshhk_asal,
            status_baris,created_by)
         VALUES({},{},{}::smallint,{},{},{},{}::int,{},{},{},{}::int,{}::numeric,{}::numeric,{}::numeric,{}::numeric,{}::numeric,
                {}::numeric,{}::numeric,{}::numeric,{},{},{},{},'AKTIF',{}::int)
         RETURNING id_kayu,jenis,kelompok_jenis,volume_m3,diameter_rata_cm,
                   kelompok_diameter,status_baris,created_at",
        p.ikat(Some(b.id_kayu.clone())),
        p.ikat(skalar(d.get("id_barcode"))?),
        p.ikat(tahun),
        p.ikat(skalar(d.get("kode_blok"))?),
        p.ikat(skalar(d.get("tahun_rkt"))?),
        p.ikat(skalar(d.get("tpk_hutan"))?),
        p.ikat(skalar(d.get("no_urut"))?),
        p.ikat(skalar(d.get("petak"))?),
        p.ikat(skalar(d.get("jenis"))?),
        p.ikat(skalar(d.get("kelompok_jenis"))?),
        p.ikat(skalar(d.get("no_pohon"))?),
        p.ikat(f2(b.panjang)),
        p.ikat(f2(b.pangkal)),
        p.ikat(f2(b.ujung)),
        p.ikat(f2(b.d_rata)),
        p.ikat(f2(b.volume)),
        p.ikat(f2(b.gr)),
        p.ikat(f2(b.pct_gr)),
        p.ikat(f2(b.vol_gr)),
        p.ikat(skalar(d.get("keterangan"))?),
        p.ikat(sortimen),
        p.ikat(skalar(d.get("kontraktor"))?),
        p.ikat(skalar(d.get("no_skshhk_asal"))?),
        p.ikat(Some(uid.to_string())),
    );
    let batang = db::satu(&mut c, p.kueri(&sql_ins)).await?;
    berhasil(StatusCode::CREATED, json!({ "ok": true, "batang": batang }))
}

/// Jenis kolom yang boleh diubah lewat PUT → cast SQL.
fn cast_kolom(k: &str) -> &'static str {
    match k {
        "panjang_m" | "diameter_pangkal_cm" | "diameter_ujung_cm" | "diameter_rata_cm" | "volume_m3" | "gr" | "pct_gr" | "vol_gr" => "::numeric",
        "no_urut" | "no_pohon" => "::int",
        "tahun_produksi" => "::smallint",
        _ => "",
    }
}

const EDITABLE: [&str; 21] = [
    "jenis", "kelompok_jenis", "petak", "kode_blok", "tahun_rkt", "panjang_m", "diameter_pangkal_cm", "diameter_ujung_cm",
    "diameter_rata_cm", "volume_m3", "gr", "pct_gr", "vol_gr", "keterangan", "sortimen", "kontraktor", "tpk_hutan",
    "no_urut", "no_pohon", "id_barcode", "tahun_produksi",
];

/// `float(row[k])` untuk kolom NUMERIC (None bila NULL → TypeError di Python).
fn dari_baris(row: &Baris, k: &str) -> Option<f64> {
    row.get(k).and_then(Value::as_str).and_then(|t| t.parse().ok())
}

async fn ubah(u: AuthUser, State(s): State<AppState>, Path(id): Path<String>, Badan(mut d): Badan) -> Hasil {
    u.butuh_edit()?;
    let id = id.to_uppercase();
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    let Some(lama) = db::satu(&mut c, sqlx::query("SELECT * FROM t_lhp_batang WHERE id_kayu=$1").bind(&id)).await? else {
        return Err(ApiError::new(StatusCode::NOT_FOUND, "ID tidak ditemukan"));
    };
    if lama.get("status_baris").and_then(Value::as_str) == Some("TERJUAL") && !matches!(u.role(), "admin" | "superadmin") {
        return Err(ApiError::new(StatusCode::FORBIDDEN, "Batang sudah terjual, butuh role admin"));
    }
    let errs = validasi(&d, true)?;
    if !errs.is_empty() {
        return berhasil(StatusCode::BAD_REQUEST, json!({ "error": "Validasi gagal", "detail": errs }));
    }
    let mut tambahan: Vec<String> = vec![];
    // volume dihitung ulang bila ukuran berubah dan volume tidak dikirim
    if (d.contains_key("diameter_rata_cm") || d.contains_key("panjang_m")) && !d.contains_key("volume_m3") {
        let dr = match d.get("diameter_rata_cm") { Some(v) => fl(Some(v))?, None => dari_baris(&lama, "diameter_rata_cm").ok_or_else(galat_500)? };
        let pj = match d.get("panjang_m") { Some(v) => fl(Some(v))?, None => dari_baris(&lama, "panjang_m").ok_or_else(galat_500)? };
        d.insert("volume_m3".into(), json!(hitung_volume(dr, pj)));
        tambahan.push("volume_m3".into());
    }
    if d.contains_key("pct_gr") || d.contains_key("volume_m3") {
        let vol = match d.get("volume_m3") { Some(v) => fl(Some(v))?, None => dari_baris(&lama, "volume_m3").ok_or_else(galat_500)? };
        let pct = match d.get("pct_gr") { Some(v) => fl(Some(v))?, None => dari_baris(&lama, "pct_gr").unwrap_or(0.0) };
        if !d.contains_key("vol_gr") {
            tambahan.push("vol_gr".into());
        }
        d.insert("vol_gr".into(), json!(bulat2(vol * pct / 100.0)));
    }
    let mut p = Param::default();
    let mut sets = Vec::new();
    for f in EDITABLE {
        if d.contains_key(f) {
            let n = p.ikat(skalar(d.get(f))?);
            sets.push(format!("{f}={n}{}", cast_kolom(f)));
        }
    }
    if sets.is_empty() {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "Tidak ada field yang diubah"));
    }
    let n_id = p.ikat(Some(id.clone()));
    let sql_upd = format!("UPDATE t_lhp_batang SET {}, updated_at=NOW() WHERE id_kayu={n_id}", sets.join(","));
    db::jalankan(&mut c, p.kueri(&sql_upd)).await?;
    let baru = db::satu(&mut c, sqlx::query("SELECT * FROM t_lhp_batang WHERE id_kayu=$1").bind(&id)).await?;
    let mut res = Json(json!({ "ok": true, "batang": baru })).into_response();
    res.extensions_mut().insert(crate::aktivitas::KolomTambahan(tambahan));
    Ok(res)
}

async fn void(u: AuthUser, State(s): State<AppState>, Path(id): Path<String>, Badan(d): Badan) -> Hasil {
    u.butuh_edit()?;
    let id = id.to_uppercase();
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    let Some(lama) = db::satu(&mut c, sqlx::query("SELECT * FROM t_lhp_batang WHERE id_kayu=$1").bind(&id)).await? else {
        return Err(ApiError::new(StatusCode::NOT_FOUND, "ID tidak ditemukan"));
    };
    if lama.get("status_baris").and_then(Value::as_str) == Some("TERJUAL") {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "Batang sudah terjual, tidak bisa dihapus"));
    }
    // alasan null → '||NULL||' menjadikan keterangan NULL (sama dengan Flask)
    let alasan = if d.contains_key("alasan") { skalar(d.get("alasan"))? } else { Some(String::new()) };
    db::jalankan(
        &mut c,
        sqlx::query(
            "UPDATE t_lhp_batang SET status_baris='VOID',
                    keterangan=COALESCE(keterangan,'')||' [VOID: '||$1||']',
                    updated_at=NOW() WHERE id_kayu=$2",
        )
        .bind(alasan)
        .bind(&id),
    )
    .await?;
    // dari LHC: kembalikan status pengukuran ke BELUM_LHP
    if let Some(sumber) = lama.get("sumber_pengukuran_id").and_then(Value::as_i64) {
        db::jalankan(
            &mut c,
            sqlx::query("UPDATE t_lhc_pengukuran SET status_lhp='BELUM_LHP', id_lhp_kayu=NULL, tgl_lhp=NULL WHERE id=$1")
                .bind(sumber as i32),
        )
        .await?;
    }
    Ok(Json(json!({ "ok": true, "pesan": format!("Batang {id} di-void") })).into_response())
}

async fn batch(u: AuthUser, State(s): State<AppState>, Badan(body): Badan) -> Hasil {
    u.butuh_role("operator")?;
    let items: Vec<Value> = match body.get("data") {
        None => vec![],
        Some(Value::Array(a)) => a.clone(),
        Some(v) if !benar(Some(v)) => vec![],
        Some(_) => return Err(galat_500()), // len()/enumerate() pada bukan daftar
    };
    if items.is_empty() {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "Field 'data' kosong"));
    }
    if items.len() > 1000 {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "Maks 1000 batang per request"));
    }
    let uid: i32 = u.0.sub.parse().map_err(|_| galat_500())?;
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    let (mut masuk, mut lewat, mut galat): (Vec<String>, Vec<String>, Vec<Value>) = (vec![], vec![], vec![]);
    for (i, it) in items.iter().enumerate() {
        let Value::Object(item) = it else { return Err(galat_500()) }; // validasi(item) pada bukan dict
        let errs = validasi(item, false)?;
        if !errs.is_empty() {
            galat.push(json!({ "index": i, "id_kayu": item.get("id_kayu").cloned().unwrap_or(Value::Null), "detail": errs }));
            continue;
        }
        let b = hitung_baru(item)?;
        if db::satu(&mut c, sqlx::query("SELECT 1 FROM t_lhp_batang WHERE id_kayu=$1").bind(&b.id_kayu)).await?.is_some() {
            lewat.push(b.id_kayu);
            continue;
        }
        let mut p = Param::default();
        let tahun = if item.contains_key("tahun_produksi") { skalar(item.get("tahun_produksi"))? } else { Some("2024".to_string()) };
        let sortimen = if item.contains_key("sortimen") { skalar(item.get("sortimen"))? } else { Some("KB".to_string()) };
        let sql_ins = format!(
            "INSERT INTO t_lhp_batang(id_kayu,id_barcode,tahun_produksi,kode_blok,tahun_rkt,
                tpk_hutan,no_urut,petak,jenis,kelompok_jenis,no_pohon,panjang_m,
                diameter_pangkal_cm,diameter_ujung_cm,diameter_rata_cm,volume_m3,
                gr,pct_gr,vol_gr,keterangan,sortimen,kontraktor,status_baris,created_by)
             VALUES({},{},{}::smallint,{},{},{},{}::int,{},{},{},{}::int,{}::numeric,{}::numeric,{}::numeric,{}::numeric,{}::numeric,
                    {}::numeric,{}::numeric,{}::numeric,{},{},{},'AKTIF',{}::int)",
            p.ikat(Some(b.id_kayu.clone())),
            p.ikat(skalar(item.get("id_barcode"))?),
            p.ikat(tahun),
            p.ikat(skalar(item.get("kode_blok"))?),
            p.ikat(skalar(item.get("tahun_rkt"))?),
            p.ikat(skalar(item.get("tpk_hutan"))?),
            p.ikat(skalar(item.get("no_urut"))?),
            p.ikat(skalar(item.get("petak"))?),
            p.ikat(skalar(item.get("jenis"))?),
            p.ikat(skalar(item.get("kelompok_jenis"))?),
            p.ikat(skalar(item.get("no_pohon"))?),
            p.ikat(f2(b.panjang)),
            p.ikat(f2(b.pangkal)),
            p.ikat(f2(b.ujung)),
            p.ikat(f2(b.d_rata)),
            p.ikat(f2(b.volume)),
            p.ikat(f2(b.gr)),
            p.ikat(f2(b.pct_gr)),
            p.ikat(f2(b.vol_gr)),
            p.ikat(skalar(item.get("keterangan"))?),
            p.ikat(sortimen),
            p.ikat(skalar(item.get("kontraktor"))?),
            p.ikat(Some(uid.to_string())),
        );
        match p.kueri(&sql_ins).execute(&mut *c).await {
            Ok(_) => masuk.push(b.id_kayu),
            // Flask: str(e) psycopg2 (memuat potongan SQL); di sini pesan server saja
            Err(e) => galat.push(json!({
                "index": i, "id_kayu": b.id_kayu,
                "detail": e.as_database_error().map(|d| d.message().to_string()).unwrap_or_else(|| e.to_string()),
            })),
        }
    }
    let ambil = |v: &Vec<String>, n: usize| v.iter().take(n).cloned().collect::<Vec<_>>();
    let status = if masuk.is_empty() { StatusCode::BAD_REQUEST } else { StatusCode::CREATED };
    berhasil(
        status,
        json!({
            "ok": galat.is_empty(), "inserted": masuk.len(), "skipped": lewat.len(), "errors": galat.len(),
            "inserted_ids": ambil(&masuk, 20), "skipped_ids": ambil(&lewat, 20),
            "error_detail": galat.iter().take(10).cloned().collect::<Vec<_>>(),
        }),
    )
}
