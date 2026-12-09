//! `/api/lhp/*` JSON — padanan `routes/lhp.py`: daftar, ringkasan, stok, rekap, detail, `next-id`,
//! `lhc-pending`, dan tulis sederhana (tambah, ubah, void, `batch`).
//!
//! Masih Flask: seluruh ekspor/templat/unggah.
//!
//! `audit()` manual di Flask TIDAK pernah menulis apa pun: `json.dumps` gagal pada `Decimal`/
//! `datetime` dan galatnya ditelan. Jejak audit LHP hanya dari trigger DB (UPDATE/DELETE), jadi
//! Rust sengaja tidak menulis audit manual.
//!
//! Rute statis (mis. `/export`, `/stok`) didaftarkan sebelum `GET /{id}`, kalau tidak
//! jalur itu ditelan sebagai "ID kayu".

use crate::auth::AppState;
use crate::db::{self, Baris, Param};
use crate::diameter::{sql_kelas_expr, KELAS_ORDER};
use crate::guard::{ApiError, AuthUser};
use crate::galat::ramah_sqlx;
use crate::py::{ada, arg, arg_int, benar, bulat2, float_py, galat_500, int_py, repr_float, sql, Badan};
use sqlx::{Postgres, Row};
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
        .route("/api/lhp/generate-dari-lhc", post(generate_dari_lhc))
        .route("/api/lhp/generate-dari-pengukuran", post(generate_dari_pengukuran))
        .route("/api/lhp/stats", get(statistik))
        .route("/api/lhp/rekap", get(rekap))
        .route("/api/lhp/ringkas", get(ringkas))
        .route("/api/lhp/next-id", get(next_id))
        .route("/api/lhp/lhc-pending", get(lhc_pending))
        .route("/api/lhp/{id}", get(detail).put(ubah).delete(void))
        .route("/api/lhp/{id}/pulihkan", post(pulihkan))
        // harus mendahului {id}
        .route("/api/lhp/stok", get(stok))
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
        // sesuai petunjuk kotak cari: ID batang, barcode, No. LHP (+ jenis, petak)
        w.push(format!("(id_kayu ILIKE {n} OR id_barcode ILIKE {n} OR no_lhp ILIKE {n} OR jenis ILIKE {n} OR petak ILIKE {n})"));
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
    if !arg(&a, "sortimen").is_empty() {
        // dari diameter, bukan kolom sortimen (data lama tersimpan 'KB' semua)
        w.push(format!("({})={}", crate::diameter::sql_sortimen_expr("diameter_rata_cm"), p.ikat_str(arg(&a, "sortimen"))));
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
    // satu perjalanan, satu koneksi (dulu try_join paralel menyita seluruh pool)
    let mut h = db::banyak(&s.pool, &[(&sql_sum, &p), (&sql_blok, &p), (&sql_kel, &p), (&sql_diam, &p)]).await?.into_iter();
    let sm = h.next().unwrap_or_default();
    let per_blok = db::jadi_daftar(h.next().unwrap_or_default());
    let per_kel = db::jadi_daftar(h.next().unwrap_or_default());
    let per_diam = db::jadi_daftar(h.next().unwrap_or_default());
    Ok(Json(json!({
        "summary": sm.into_iter().next().map(Value::Object).unwrap_or(Value::Null),
        "per_blok": per_blok, "per_kelompok": per_kel, "per_diameter": per_diam,
    }))
    .into_response())
}

// ── rekap ──────────────────────────────────────────────────

/// Ringkasan satu No. LHP untuk kartu sorot: kelompok × sortimen (dari diameter), status batang,
/// kelengkapan tarif PSDH/DR, dan pembayaran (NTPN). LHP stapel ikut dari `t_stapel_meter_lhp`.
/// SATU kueri (basis data jauh).
fn sql_ringkas() -> String {
    format!(
        "WITH b AS (SELECT * FROM t_lhp_batang WHERE no_lhp = $1 AND status_baris <> 'VOID'),
              -- grup tarif sama dengan laporan PSDH/DR (jenis × kelompok × sortimen)
              g AS (SELECT DISTINCT jenis, kelompok_jenis, LOWER(TRIM(jenis)) AS j, {srt} AS s FROM b)
         SELECT json_build_object(
           'no_lhp', $1::text,
           'tanggal', (SELECT MIN(tanggal_lhp) FROM b),
           'batang', (SELECT COUNT(*) FROM b),
           'volume', (SELECT COALESCE(SUM(volume_m3), 0) FROM b),
           'blok', (SELECT COALESCE(json_agg(DISTINCT kode_blok), '[]') FROM b WHERE COALESCE(kode_blok, '') <> ''),
           'tpk', (SELECT COALESCE(json_agg(DISTINCT tpk_hutan), '[]') FROM b WHERE COALESCE(tpk_hutan, '') <> ''),
           'kontraktor', (SELECT COALESCE(json_agg(DISTINCT kontraktor), '[]') FROM b WHERE COALESCE(kontraktor, '') <> ''),
           'grup', (SELECT COALESCE(json_agg(x ORDER BY x.kelompok, x.sortimen), '[]') FROM (
               SELECT COALESCE(kelompok_jenis, '-') AS kelompok, {srt} AS sortimen, COUNT(*) AS batang,
                      COALESCE(SUM(volume_m3), 0) AS volume
                 FROM b GROUP BY 1, 2) x),
           'status', (SELECT COALESCE(json_object_agg(st, n), '{{}}') FROM (
               SELECT status_baris::text AS st, COUNT(*) AS n FROM b GROUP BY 1) x),
           'tarif_grup', (SELECT COUNT(*) FROM g),
           'tarif_terisi', (SELECT COUNT(*) FROM g WHERE EXISTS (SELECT 1 FROM t_tarif_psdh_lhp t
               WHERE t.no_lhp = $1 AND LOWER(TRIM(t.jenis)) = g.j AND t.sortimen = g.s)),
           'ntpn_psdh', (SELECT COUNT(*) FROM b WHERE EXISTS (SELECT 1 FROM t_dr_psdh d
               WHERE d.id_barcode_ref = b.id_barcode AND COALESCE(d.ntpn_psdh, '') <> '')),
           'ntpn_dr', (SELECT COUNT(*) FROM b WHERE EXISTS (SELECT 1 FROM t_dr_psdh d
               WHERE d.id_barcode_ref = b.id_barcode AND COALESCE(d.ntpn_dr, '') <> '')),
           'stapel', (SELECT CASE WHEN COUNT(*) = 0 THEN NULL ELSE json_build_object(
               'baris', COUNT(*), 'volume', COALESCE(SUM(total_volume), 0)) END
               FROM t_stapel_meter_lhp WHERE no_lhp = $1))",
        srt = crate::diameter::sql_sortimen_expr("diameter_rata_cm"),
    )
}

async fn ringkas(_u: AuthUser, State(s): State<AppState>, Query(a): Q) -> Result<Response, ApiError> {
    let no = arg(&a, "no").trim().to_string();
    if no.is_empty() || no.len() > 200 {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "Isi No. LHP"));
    }
    let (v,): (Value,) = sqlx::query_as(&sql_ringkas()).bind(&no).persistent(false)
        .fetch_one(&s.pool).await.map_err(db::galat_db)?;
    Ok(Json(v).into_response())
}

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
    // satu perjalanan, satu koneksi (dulu try_join paralel menyita seluruh pool)
    let mut h = db::banyak(&s.pool, &[(&sql_sum, &p), (&sql_no_lhp, &p), (&sql_blok, &p), (&sql_kel, &p), (&sql_diam, &p), (&sql_bulan, &p), (&sql_kon, &p), (&sql_daftar, &tanpa)]).await?.into_iter();
    let summary = h.next().unwrap_or_default();
    let per_no_lhp = db::jadi_daftar(h.next().unwrap_or_default());
    let per_blok = db::jadi_daftar(h.next().unwrap_or_default());
    let per_kel = db::jadi_daftar(h.next().unwrap_or_default());
    let per_diam = db::jadi_daftar(h.next().unwrap_or_default());
    let per_bulan = db::jadi_daftar(h.next().unwrap_or_default());
    let per_kon = db::jadi_daftar(h.next().unwrap_or_default());
    let no_lhp_list = db::jadi_daftar(h.next().unwrap_or_default());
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

/// Kolom LHP yang boleh diubah lewat PUT oleh operator/superadmin.
const EDITABLE: [&str; 2] = ["no_lhp", "tanggal_lhp"];
/// Data ukur (superadmin saja). Batang yang berasal dari Pengukuran diubah LEWAT pengukurannya
/// (`pengukuran::ubah_ukur`), jadi Pengukuran & LHP selalu sama; tanpa pengukuran asal diubah langsung.
const UKUR: [(&str, &str); 12] = [
    ("id_barcode", ""), ("kode_blok", ""), ("petak", ""), ("jenis", ""), ("kelompok_jenis", ""), ("no_pohon", ""),
    ("panjang_m", "::numeric"), ("diameter_pangkal_cm", "::numeric"), ("diameter_ujung_cm", "::numeric"),
    ("diameter_rata_cm", "::numeric"), ("pct_gr", "::numeric"), ("kontraktor", ""),
];

async fn ubah(u: AuthUser, State(s): State<AppState>, Path(id): Path<String>, Badan(d): Badan) -> Hasil {
    u.butuh_edit()?;
    let id = id.to_uppercase();
    let adalah_ukur = |k: &str| UKUR.iter().any(|(f, _)| *f == k);
    if let Some(k) = d.keys().find(|k| !EDITABLE.contains(&k.as_str()) && !adalah_ukur(k) && !matches!(k.as_str(), "keterangan" | "id_kayu")) {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, &format!("Kolom {k} tidak bisa diubah di LHP")));
    }
    let ukur: Map<String, Value> = d.iter().filter(|(k, _)| adalah_ukur(k)).map(|(k, v)| (k.clone(), v.clone())).collect();
    let id_baru = match d.get("id_kayu") {
        None => None,
        Some(Value::String(t)) if !t.trim().is_empty() => Some(t.trim().to_uppercase()),
        Some(_) => return Err(ApiError::new(StatusCode::BAD_REQUEST, "ID Batang tidak boleh kosong")),
    };
    if (!ukur.is_empty() || d.contains_key("keterangan") || id_baru.is_some()) && u.role() != "superadmin" {
        return Err(ApiError::new(StatusCode::FORBIDDEN, "Data ukur hanya bisa diubah superadmin"));
    }
    let mut tx = db::transaksi(&s.pool, &u.uid()).await?;
    let galat = |e: sqlx::Error| db::galat_db(e);
    let lama: Option<(String, Option<i32>)> =
        sqlx::query_as("SELECT status_baris::text, sumber_pengukuran_id FROM t_lhp_batang WHERE id_kayu=$1 FOR UPDATE")
            .bind(&id)
            .fetch_optional(&mut *tx)
            .await
            .map_err(galat)?;
    let Some((status, sumber)) = lama else {
        return Err(ApiError::new(StatusCode::NOT_FOUND, "ID tidak ditemukan"));
    };
    if status == "TERJUAL" && !matches!(u.role(), "admin" | "superadmin") {
        return Err(ApiError::new(StatusCode::FORBIDDEN, "Batang sudah terjual, butuh role admin"));
    }
    let mut ikut_pengukuran = false;
    let mut id_ukur = None;
    if !ukur.is_empty() || id_baru.is_some() {
        if !matches!(status.as_str(), "AKTIF" | "VOID") {
            return Err(ApiError::new(StatusCode::BAD_REQUEST, &format!("Batang berstatus {status}, data ukur/ID tidak bisa diubah")));
        }
        let pid: Option<(i32, Option<String>)> = sqlx::query_as(
            "SELECT id, id_kayu FROM t_lhc_pengukuran
             WHERE id=$1 OR id_lhp_kayu=$2 OR id_barcode=(SELECT id_barcode FROM t_lhp_batang WHERE id_kayu=$2)
             ORDER BY (id=$1) DESC, (id_lhp_kayu=$2) DESC LIMIT 1",
        )
        .bind(sumber)
        .bind(&id)
        .fetch_optional(&mut *tx)
        .await
        .map_err(galat)?;
        id_ukur = pid.as_ref().and_then(|(_, k)| k.clone());
        if let Some(pid) = pid.filter(|_| !ukur.is_empty()).map(|(p, _)| p) {
            crate::pengukuran::ubah_ukur(&mut tx, pid, &ukur, Some(&id)).await?;
            ikut_pengukuran = true;
        }
    }
    let mut p = Param::default();
    let mut sets = Vec::new();
    for f in EDITABLE.iter().chain(&["keterangan"]) {
        if d.contains_key(*f) {
            let n = p.ikat(skalar(d.get(*f))?.map(|t| t.trim().to_string()).filter(|t| !t.is_empty()));
            sets.push(format!("{f}={n}{}", if *f == "tanggal_lhp" { "::date" } else { "" }));
        }
    }
    if !ikut_pengukuran {
        for (f, cast) in UKUR {
            if ukur.contains_key(f) {
                let n = p.ikat(skalar(ukur.get(f))?.map(|t| t.trim().to_string()).filter(|t| !t.is_empty()));
                sets.push(if f == "no_pohon" {
                    format!("no_pohon=CASE WHEN {n} ~ '^-?[0-9]+$' THEN {n}::int END")
                } else {
                    format!("{f}={n}{cast}")
                });
            }
        }
    }
    if sets.is_empty() && !ikut_pengukuran && id_baru.is_none() {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "Tidak ada field yang diubah"));
    }
    if !sets.is_empty() {
        let n_id = p.ikat(Some(id.clone()));
        let sql_upd = format!("UPDATE t_lhp_batang SET {}, updated_at=NOW() WHERE id_kayu={n_id}", sets.join(","));
        p.kueri(&sql_upd).execute(&mut *tx).await.map_err(galat)?;
    }
    if !ikut_pengukuran && !ukur.is_empty() {
        // tanpa pengukuran asal: hitung ulang di LHP dengan rumus yang sama (SNI, D rata dipotong 2 desimal)
        let sortimen = crate::diameter::sql_sortimen_expr("diameter_rata_cm");
        sqlx::query(&format!(
            "UPDATE t_lhp_batang SET
                volume_m3 = ROUND(0.7854 * POWER(TRUNC(COALESCE(diameter_rata_cm,0), 2), 2) * COALESCE(panjang_m,0) / 10000, 2),
                vol_gr = ROUND(ROUND(0.7854 * POWER(TRUNC(COALESCE(diameter_rata_cm,0), 2), 2) * COALESCE(panjang_m,0) / 10000, 2)
                               * COALESCE(pct_gr,0) / 100, 2),
                sortimen = COALESCE(NULLIF({sortimen}, ''), sortimen)
             WHERE id_kayu=$1"
        ))
        .bind(&id)
        .execute(&mut *tx)
        .await
        .map_err(galat)?;
    }
    // tanggal LHP di pengukuran asalnya ikut
    sqlx::query(
        "UPDATE t_lhc_pengukuran p SET tgl_lhp=l.tanggal_lhp FROM t_lhp_batang l
         WHERE l.id_kayu=$1 AND p.id=l.sumber_pengukuran_id AND p.id_lhp_kayu=l.id_kayu",
    )
    .bind(&id)
    .execute(&mut *tx)
    .await
    .map_err(galat)?;
    // ganti ID paling akhir: semua UPDATE di atas masih memakai ID lama
    let id = match id_baru {
        Some(baru) => {
            let lama: Vec<String> = std::iter::once(id).chain(id_ukur).collect();
            crate::pengukuran::ganti_id_kayu(&mut tx, &lama, &baru).await?;
            baru
        }
        None => id,
    };
    tx.commit().await.map_err(galat)?;
    let baru = db::semua(&s.pool, sqlx::query("SELECT * FROM t_lhp_batang WHERE id_kayu=$1").bind(&id)).await?.into_iter().next();
    Ok(Json(json!({ "ok": true, "batang": baru, "ikut_pengukuran": ikut_pengukuran })).into_response())
}

async fn void(u: AuthUser, State(s): State<AppState>, Path(id): Path<String>, Badan(d): Badan) -> Hasil {
    u.butuh_edit()?;
    let id = id.to_uppercase();
    // baris dikunci: penjualan/bucking batang yang sama menunggu sampai VOID selesai
    let mut c = db::transaksi(&s.pool, &u.uid()).await?;
    let Some(lama) = db::satu(&mut c, sqlx::query("SELECT * FROM t_lhp_batang WHERE id_kayu=$1 FOR UPDATE").bind(&id)).await? else {
        return Err(ApiError::new(StatusCode::NOT_FOUND, "ID tidak ditemukan"));
    };
    let tolak = match lama.get("status_baris").and_then(Value::as_str) {
        Some("TERJUAL") => Some("Batang sudah terjual, tidak bisa dihapus"),
        Some("DIBUCKING") => Some("Batang sudah dibucking. Hapus potongannya dulu."),
        Some("AFKIR") => Some("Batang sudah masuk dokumen DKDS/Afkir. Hapus dari dokumennya dulu."),
        Some("VOID") => Some("Batang sudah VOID"),
        _ => None,
    };
    if let Some(m) = tolak {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, m));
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
    c.commit().await.map_err(db::galat_db)?;
    Ok(Json(json!({ "ok": true, "pesan": format!("Batang {id} di-void") })).into_response())
}

/// Kembalikan batang VOID ke AKTIF (superadmin): penanda `[VOID: …]` dibuang dari keterangan dan
/// pengukuran asalnya ditautkan lagi bila belum dipakai batang lain.
async fn pulihkan(u: AuthUser, State(s): State<AppState>, Path(id): Path<String>) -> Hasil {
    if u.role() != "superadmin" {
        return Err(ApiError::new(StatusCode::FORBIDDEN, "Hanya superadmin yang bisa memulihkan batang VOID"));
    }
    let id = id.to_uppercase();
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    let r = db::satu(
        &mut c,
        sqlx::query(
            "WITH b AS (
                UPDATE t_lhp_batang SET status_baris='AKTIF',
                    keterangan=NULLIF(TRIM(regexp_replace(COALESCE(keterangan,''), '\\s*\\[VOID:[^\\]]*\\]', '', 'g')), ''),
                    updated_at=NOW()
                WHERE id_kayu=$1 AND status_baris='VOID'
                RETURNING id_kayu, sumber_pengukuran_id, tanggal_lhp),
             p AS (
                UPDATE t_lhc_pengukuran p SET status_lhp='SUDAH_LHP', id_lhp_kayu=b.id_kayu, tgl_lhp=b.tanggal_lhp
                FROM b WHERE p.id=b.sumber_pengukuran_id AND p.id_lhp_kayu IS NULL)
             SELECT id_kayu FROM b",
        )
        .bind(&id),
    )
    .await?;
    if r.is_none() {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "Batang tidak ditemukan atau statusnya bukan VOID"));
    }
    Ok(Json(json!({ "ok": true, "pesan": format!("Batang {id} dipulihkan ke AKTIF") })).into_response())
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

// ═══ STOK (batang utuh AKTIF + potongan bucking AKTIF) ═════

/// Filter batang utuh (`wb` / `wb_l` di Flask). `alias`: kolom diawali "l." (JOIN pengukuran).
fn saring_batang(a: &HashMap<String, String>, kel: &[String], p: &mut Param, alias: bool) -> String {
    let c = if alias { "l." } else { "" };
    let mut w = vec![format!("{c}status_baris='AKTIF'")];
    if !arg(a, "blok").is_empty() {
        w.push(format!("{c}kode_blok={}", p.ikat_str(arg(a, "blok"))));
    }
    if !arg(a, "kelompok").is_empty() {
        w.push(format!("{c}kelompok_jenis={}", p.ikat_str(arg(a, "kelompok"))));
    }
    if !kel.is_empty() {
        let ph: Vec<String> = kel.iter().map(|k| p.ikat_str(k)).collect();
        w.push(format!("({}) IN ({})", sql_kelas_expr(&format!("{c}diameter_rata_cm")), ph.join(",")));
    }
    if !arg(a, "no_lhp").is_empty() {
        w.push(format!("{c}no_lhp={}", p.ikat_str(arg(a, "no_lhp"))));
    }
    if !arg(a, "bulan").is_empty() {
        w.push(format!("TO_CHAR({c}tanggal_lhp,'YYYY-MM')={}", p.ikat_str(arg(a, "bulan"))));
    }
    if !arg(a, "tgl_dari").is_empty() {
        w.push(format!("{c}tanggal_lhp>={}::date", p.ikat_str(arg(a, "tgl_dari"))));
    }
    if !arg(a, "tgl_sampai").is_empty() {
        w.push(format!("{c}tanggal_lhp<={}::date", p.ikat_str(arg(a, "tgl_sampai"))));
    }
    w.join(" AND ")
}

/// Filter potongan bucking (`wp` di Flask); selalu memakai alias `b.` dan `l.`.
fn saring_potongan(a: &HashMap<String, String>, kel: &[String], p: &mut Param) -> String {
    let mut w = vec!["b.status='AKTIF'".to_string()];
    if !arg(a, "blok").is_empty() {
        w.push(format!("l.kode_blok={}", p.ikat_str(arg(a, "blok"))));
    }
    if !arg(a, "kelompok").is_empty() {
        w.push(format!("l.kelompok_jenis={}", p.ikat_str(arg(a, "kelompok"))));
    }
    if !kel.is_empty() {
        let ph: Vec<String> = kel.iter().map(|k| p.ikat_str(k)).collect();
        w.push(format!("({}) IN ({})", sql_kelas_expr("b.diameter_rata_cm"), ph.join(",")));
    }
    if !arg(a, "no_lhp").is_empty() {
        w.push(format!("l.no_lhp={}", p.ikat_str(arg(a, "no_lhp"))));
    }
    if !arg(a, "bulan").is_empty() {
        w.push(format!("TO_CHAR(b.tanggal_bucking,'YYYY-MM')={}", p.ikat_str(arg(a, "bulan"))));
    }
    if !arg(a, "tgl_dari").is_empty() {
        w.push(format!("b.tanggal_bucking>={}::date", p.ikat_str(arg(a, "tgl_dari"))));
    }
    if !arg(a, "tgl_sampai").is_empty() {
        w.push(format!("b.tanggal_bucking<={}::date", p.ikat_str(arg(a, "tgl_sampai"))));
    }
    w.join(" AND ")
}

/// `max(1, int(request.args.get(k, 1)))`.
fn halaman_stok(a: &HashMap<String, String>, k: &str) -> Result<i64, ApiError> {
    Ok(arg_int(a, k, 1)?.max(1))
}

async fn stok(_u: AuthUser, State(s): State<AppState>, Query(a): Q) -> Hasil {
    let kel = kelas_terpilih(arg(&a, "kelompok_diameter"));
    let page_b = halaman_stok(&a, "page_b")?;
    let page_p = halaman_stok(&a, "page_p")?;
    let per_page: i64 = 50;

    // Empat Param, masing-masing berisi tepat parameter yang dipakai satu kueri (urutan ikat
    // = urutan kemunculan di Flask: batang dulu, lalu potongan).
    let mut pb = Param::default();
    let wb = saring_batang(&a, &kel, &mut pb, false);
    let mut pp = Param::default();
    let wp = saring_potongan(&a, &kel, &mut pp);
    let mut pc = Param::default(); // wb + wp (tanpa alias)
    let wbc = saring_batang(&a, &kel, &mut pc, false);
    let wpc = saring_potongan(&a, &kel, &mut pc);
    let mut pl = Param::default(); // wb_l + wp (alias l.)
    let wbl = saring_batang(&a, &kel, &mut pl, true);
    let wpl = saring_potongan(&a, &kel, &mut pl);

    let sql_sum_b = format!("SELECT COUNT(*) AS total_batang, COALESCE(SUM(volume_m3),0)::float AS total_volume FROM t_lhp_batang WHERE {wb}");
    let sql_sum_p = format!(
        "SELECT COUNT(*) AS total_potongan, COALESCE(SUM(b.volume_m3),0)::float AS total_volume
         FROM t_bucking b LEFT JOIN t_lhp_batang l ON l.id_kayu=b.id_batang_induk WHERE {wp}"
    );
    let sql_jenis_b = format!(
        "SELECT kelompok_jenis, COUNT(*) AS batang, ROUND(COALESCE(SUM(volume_m3),0)::numeric, 2)::float AS volume
         FROM t_lhp_batang WHERE {wb} GROUP BY kelompok_jenis ORDER BY kelompok_jenis"
    );
    let sql_jenis_p = format!(
        "SELECT l.kelompok_jenis, COUNT(*) AS potongan, ROUND(COALESCE(SUM(b.volume_m3),0)::numeric, 2)::float AS volume
         FROM t_bucking b LEFT JOIN t_lhp_batang l ON l.id_kayu=b.id_batang_induk
         WHERE {wp} GROUP BY l.kelompok_jenis ORDER BY l.kelompok_jenis"
    );
    let sql_blok = format!(
        "SELECT x.kode_blok, COALESCE(m.nama_blok, x.kode_blok) AS nama_blok,
                SUM(CASE WHEN src='batang'   THEN batang ELSE 0 END)::int   AS batang_utuh,
                SUM(CASE WHEN src='batang'   THEN volume ELSE 0 END)::float AS vol_batang,
                SUM(CASE WHEN src='potongan' THEN batang ELSE 0 END)::int   AS potongan,
                SUM(CASE WHEN src='potongan' THEN volume ELSE 0 END)::float AS vol_potongan
         FROM (
            SELECT kode_blok, COUNT(*) AS batang, COALESCE(SUM(volume_m3),0) AS volume, 'batang' AS src
            FROM t_lhp_batang WHERE {wbc} GROUP BY kode_blok
            UNION ALL
            SELECT l.kode_blok, COUNT(*) AS batang, COALESCE(SUM(b.volume_m3),0) AS volume, 'potongan' AS src
            FROM t_bucking b LEFT JOIN t_lhp_batang l ON l.id_kayu=b.id_batang_induk
            WHERE {wpc} GROUP BY l.kode_blok
         ) x
         LEFT JOIN m_blok_rkt m ON m.kode_blok = x.kode_blok
         GROUP BY x.kode_blok, m.nama_blok
         ORDER BY {}",
        sql_urut_blok("x.kode_blok", None)
    );
    let sql_kontraktor = format!(
        "SELECT kontraktor, x.kode_blok, COALESCE(m.nama_blok, x.kode_blok) AS nama_blok, kelompok_jenis,
                SUM(CASE WHEN src='batang'   THEN cnt ELSE 0 END)::int   AS batang_utuh,
                SUM(CASE WHEN src='batang'   THEN vol ELSE 0 END)::float AS vol_batang,
                SUM(CASE WHEN src='potongan' THEN cnt ELSE 0 END)::int   AS potongan,
                SUM(CASE WHEN src='potongan' THEN vol ELSE 0 END)::float AS vol_potongan
         FROM (
            SELECT COALESCE(NULLIF(TRIM(pk.kontraktor),''), '(Tidak dicatat)') AS kontraktor,
                   l.kode_blok, l.kelompok_jenis,
                   COUNT(*) AS cnt, COALESCE(SUM(l.volume_m3),0) AS vol, 'batang' AS src
            FROM t_lhp_batang l
            LEFT JOIN t_lhc_pengukuran pk ON pk.id_lhp_kayu = l.id_kayu
            WHERE {wbl}
            GROUP BY COALESCE(NULLIF(TRIM(pk.kontraktor),''), '(Tidak dicatat)'), l.kode_blok, l.kelompok_jenis
            UNION ALL
            SELECT COALESCE(NULLIF(TRIM(pk.kontraktor),''), '(Tidak dicatat)') AS kontraktor,
                   l.kode_blok, l.kelompok_jenis,
                   COUNT(*) AS cnt, COALESCE(SUM(b.volume_m3),0) AS vol, 'potongan' AS src
            FROM t_bucking b
            LEFT JOIN t_lhp_batang l ON l.id_kayu = b.id_batang_induk
            LEFT JOIN t_lhc_pengukuran pk ON pk.id_lhp_kayu = l.id_kayu
            WHERE {wpl}
            GROUP BY COALESCE(NULLIF(TRIM(pk.kontraktor),''), '(Tidak dicatat)'), l.kode_blok, l.kelompok_jenis
         ) x
         LEFT JOIN m_blok_rkt m ON m.kode_blok = x.kode_blok
         GROUP BY kontraktor, x.kode_blok, m.nama_blok, kelompok_jenis
         ORDER BY kontraktor, {}, kelompok_jenis",
        sql_urut_blok("x.kode_blok", None)
    );
    let sql_kon_diam = format!(
        "SELECT kontraktor, kelompok_jenis, kelas_diameter,
                SUM(CASE WHEN src='batang'   THEN cnt ELSE 0 END)::int   AS batang_utuh,
                SUM(CASE WHEN src='batang'   THEN vol ELSE 0 END)::float AS vol_batang,
                SUM(CASE WHEN src='potongan' THEN cnt ELSE 0 END)::int   AS potongan,
                SUM(CASE WHEN src='potongan' THEN vol ELSE 0 END)::float AS vol_potongan,
                SUM(cnt)::int   AS total_batang,
                SUM(vol)::float AS total_volume
         FROM (
            SELECT COALESCE(NULLIF(TRIM(pk.kontraktor),''), '(Tidak dicatat)') AS kontraktor,
                   COALESCE(NULLIF(TRIM(l.kelompok_jenis),''), '-') AS kelompok_jenis,
                   ({k_l}) AS kelas_diameter,
                   COUNT(*) AS cnt, COALESCE(SUM(l.volume_m3),0) AS vol, 'batang' AS src
            FROM t_lhp_batang l
            LEFT JOIN t_lhc_pengukuran pk ON pk.id_lhp_kayu = l.id_kayu
            WHERE {wbl}
            GROUP BY 1, 2, 3
            UNION ALL
            SELECT COALESCE(NULLIF(TRIM(pk.kontraktor),''), '(Tidak dicatat)') AS kontraktor,
                   COALESCE(NULLIF(TRIM(l.kelompok_jenis),''), '-') AS kelompok_jenis,
                   ({k_b}) AS kelas_diameter,
                   COUNT(*) AS cnt, COALESCE(SUM(b.volume_m3),0) AS vol, 'potongan' AS src
            FROM t_bucking b
            LEFT JOIN t_lhp_batang l      ON l.id_kayu = b.id_batang_induk
            LEFT JOIN t_lhc_pengukuran pk ON pk.id_lhp_kayu = l.id_kayu
            WHERE {wpl}
            GROUP BY 1, 2, 3
         ) x
         GROUP BY kontraktor, kelompok_jenis, kelas_diameter
         ORDER BY kontraktor, kelompok_jenis, kelas_diameter",
        k_l = sql_kelas_expr("l.diameter_rata_cm"),
        k_b = sql_kelas_expr("b.diameter_rata_cm"),
    );

    // baris data (paginasi): salinan Param + LIMIT/OFFSET
    let mut pbr = Param(pb.0.clone());
    let lim_b = pbr.ikat(Some(per_page.to_string()));
    let off_b = pbr.ikat(Some(((page_b - 1) * per_page).to_string()));
    let sql_batang = format!(
        "SELECT id_kayu, jenis, kelompok_jenis, kode_blok, petak, no_lhp, tanggal_lhp, panjang_m,
                diameter_rata_cm, volume_m3, kelompok_diameter
         FROM t_lhp_batang WHERE {wb}
         ORDER BY kode_blok, lpad(regexp_replace(id_kayu,'[^0-9]','','g')||'0',10,'0'), id_kayu
         LIMIT {lim_b}::bigint OFFSET {off_b}::bigint"
    );
    let mut ppr = Param(pp.0.clone());
    let lim_p = ppr.ikat(Some(per_page.to_string()));
    let off_p = ppr.ikat(Some(((page_p - 1) * per_page).to_string()));
    let sql_potongan = format!(
        "SELECT b.id_potongan, b.id_batang_induk, b.panjang_m, b.diameter_rata_cm, b.volume_m3, b.status,
                b.tanggal_bucking, l.jenis, l.kelompok_jenis, l.kode_blok, l.no_lhp, l.kelompok_diameter
         FROM t_bucking b LEFT JOIN t_lhp_batang l ON l.id_kayu=b.id_batang_induk
         WHERE {wp}
         ORDER BY b.id_batang_induk, b.no_urut_potongan
         LIMIT {lim_p}::bigint OFFSET {off_p}::bigint"
    );

    let sql_kel_diam = format!(
        "SELECT kelompok_jenis, kel_diam,
                SUM(CASE WHEN src='batang'   THEN cnt ELSE 0 END)::int   AS batang,
                ROUND(SUM(CASE WHEN src='batang'   THEN vol ELSE 0 END)::numeric, 2)::float AS vol_batang,
                SUM(CASE WHEN src='potongan' THEN cnt ELSE 0 END)::int   AS potongan,
                ROUND(SUM(CASE WHEN src='potongan' THEN vol ELSE 0 END)::numeric, 2)::float AS vol_potongan
         FROM (
            SELECT kelompok_jenis, kelompok_diameter AS kel_diam,
                   COUNT(*) AS cnt, COALESCE(SUM(volume_m3),0) AS vol, 'batang' AS src
            FROM t_lhp_batang WHERE {wbc}
            GROUP BY kelompok_jenis, kelompok_diameter
            UNION ALL
            SELECT l.kelompok_jenis, {kel_b} AS kel_diam,
                   COUNT(*) AS cnt, COALESCE(SUM(b.volume_m3),0) AS vol, 'potongan' AS src
            FROM t_bucking b
            LEFT JOIN t_lhp_batang l ON l.id_kayu = b.id_batang_induk
            WHERE {wpc}
            GROUP BY l.kelompok_jenis, {kel_b}
         ) x
         GROUP BY kelompok_jenis, kel_diam
         ORDER BY kelompok_jenis,
                  CASE kel_diam WHEN '10-19 cm' THEN 1 WHEN '20-29 cm' THEN 2 WHEN '30-39 cm' THEN 3
                                WHEN '40-49 cm' THEN 4 WHEN '50-59 cm' THEN 5 WHEN '60 cm Up' THEN 6 ELSE 99 END",
        kel_b = "CASE WHEN b.diameter_rata_cm <= 19 THEN '10-19 cm' WHEN b.diameter_rata_cm <= 29 THEN '20-29 cm' WHEN b.diameter_rata_cm <= 39 THEN '30-39 cm' WHEN b.diameter_rata_cm <= 49 THEN '40-49 cm' WHEN b.diameter_rata_cm <= 59 THEN '50-59 cm' ELSE '60 cm Up' END",
    );

    let sql_nolhp = "SELECT * FROM (SELECT DISTINCT no_lhp, tanggal_lhp FROM t_lhp_batang WHERE no_lhp IS NOT NULL) x
                     ORDER BY tanggal_lhp DESC NULLS LAST, ".to_string()
        + &sql_urut_sortimen_lhp("no_lhp") + ", no_lhp";

    let tanpa = Param::default();
    // satu perjalanan, satu koneksi (dulu try_join paralel menyita seluruh pool)
    let mut h = db::banyak(&s.pool, &[(&sql_sum_b, &pb), (&sql_sum_p, &pp), (&sql_jenis_b, &pb), (&sql_jenis_p, &pp), (&sql_blok, &pc), (&sql_kontraktor, &pl), (&sql_kon_diam, &pl), (&sql_batang, &pbr), (&sql_potongan, &ppr), (&sql_kel_diam, &pc), (&sql_nolhp, &tanpa)]).await?.into_iter();
    let sum_b = h.next().unwrap_or_default();
    let sum_p = h.next().unwrap_or_default();
    let jenis_b = db::jadi_daftar(h.next().unwrap_or_default());
    let jenis_p = db::jadi_daftar(h.next().unwrap_or_default());
    let per_blok = db::jadi_daftar(h.next().unwrap_or_default());
    let kontraktor = db::jadi_daftar(h.next().unwrap_or_default());
    let kon_diam = db::jadi_daftar(h.next().unwrap_or_default());
    let batang = db::jadi_daftar(h.next().unwrap_or_default());
    let potongan = db::jadi_daftar(h.next().unwrap_or_default());
    let kel_diam = db::jadi_daftar(h.next().unwrap_or_default());
    let no_lhp = db::jadi_daftar(h.next().unwrap_or_default());

    let sb = sum_b.into_iter().next().unwrap_or_default();
    let sp = sum_p.into_iter().next().unwrap_or_default();
    let n_b = sb.get("total_batang").and_then(Value::as_i64).unwrap_or(0);
    let n_p = sp.get("total_potongan").and_then(Value::as_i64).unwrap_or(0);
    let v_b = sb.get("total_volume").and_then(Value::as_f64).unwrap_or(0.0);
    let v_p = sp.get("total_volume").and_then(Value::as_f64).unwrap_or(0.0);
    let halaman_dari = |total: i64| if total > 0 { (total + per_page - 1) / per_page } else { 1 };

    Ok(Json(json!({
        "summary": {
            "batang_utuh": sb,
            "potongan": sp,
            "grand_total_batang": n_b + n_p,
            "grand_total_volume": v_b + v_p,
        },
        "per_jenis_batang": jenis_b,
        "per_jenis_potongan": jenis_p,
        "per_kelompok_diameter": kel_diam,
        "per_blok": per_blok,
        "per_kontraktor": kontraktor,
        "per_kontraktor_diameter": kon_diam,
        "kelas_diameter_urut": KELAS_ORDER,
        "batang": batang,
        "potongan": potongan,
        "pagination": {
            "batang": { "total": n_b, "total_pages": halaman_dari(n_b), "page": page_b },
            "potongan": { "total": n_p, "total_pages": halaman_dari(n_p), "page": page_p },
        },
        "no_lhp_list": no_lhp,
    }))
    .into_response())
}


// ═══ GENERATE LHP DARI LHC / PENGUKURAN ═══════════════════

/// Parameter bersama `generate-dari-lhc` dan `generate-dari-pengukuran` (nilai sudah diterjemahkan
/// dari body JSON seperti `d.get(k, bawaan)` di Python).
struct Gen {
    tahun: i64,
    tpk_hutan: Option<String>,
    kontraktor: Option<String>,
    prefix: String,
    no_lhp: Option<String>,
    tanggal_lhp: Option<String>,
}

/// `d.get(k, bawaan)` → nilai teks SQL (null tetap NULL, seperti psycopg2).
fn teks_dengan_bawaan(d: &D, k: &str, bawaan: Option<&str>) -> Result<Option<String>, ApiError> {
    match d.get(k) {
        None => Ok(bawaan.map(String::from)),
        v => skalar(v),
    }
}

/// Daftar id dari body. Urutan pemeriksaan = Flask: kosong → 400, > 500 → 400.
/// Nilai: bilangan bulat / teks angka cocok; null tidak cocok (dilewati); lainnya → galat server.
fn ambil_ids(d: &D, kunci: &str, pesan_kosong: &str) -> Result<Vec<i32>, ApiError> {
    let raw: Vec<Value> = match d.get(kunci) {
        None => vec![],
        Some(Value::Array(a)) => a.clone(),
        Some(v) if !benar(Some(v)) => vec![],
        Some(_) => return Err(galat_500()),
    };
    if raw.is_empty() {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, pesan_kosong));
    }
    if raw.len() > 500 {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "Maksimum 500 batang per proses"));
    }
    let mut ids = Vec::new();
    for v in &raw {
        match v {
            Value::Null => {}
            Value::Number(n) => {
                if let Some(i) = n.as_i64().and_then(|i| i32::try_from(i).ok()) {
                    ids.push(i);
                } else if let Some(f) = n.as_f64().filter(|f| f.fract() == 0.0) {
                    ids.push(f as i32);
                } // pecahan: tidak ada baris id yang cocok
            }
            Value::String(t) => ids.push(t.trim().parse::<i32>().map_err(|_| galat_500())?),
            _ => return Err(galat_500()),
        }
    }
    Ok(ids)
}

fn gen_dari_body(d: &D, pengukuran: bool) -> Result<Gen, ApiError> {
    let tahun = match d.get("tahun_produksi") {
        None => crate::db::hari_ini_wib().format("%Y").to_string().parse::<i64>().map_err(|_| galat_500())?,
        Some(v) => int_py(Some(v)).ok_or_else(galat_500)?,
    };
    let prefix = match d.get("prefix_id") {
        None => format!("A{}", tahun.to_string().chars().skip(2).collect::<String>()),
        // f"{prefix}%" di Python mengubah null menjadi teks "None"
        Some(v) => sql(Some(v)).unwrap_or_else(|| "None".to_string()),
    };
    let no_lhp = if pengukuran {
        teks_dengan_bawaan(d, "no_lhp", Some(""))?.filter(|s| !s.is_empty())
    } else {
        None
    };
    let tanggal_lhp = if pengukuran { teks_dengan_bawaan(d, "tanggal_lhp", None)? } else { None };
    Ok(Gen {
        tahun,
        tpk_hutan: teks_dengan_bawaan(d, "tpk_hutan", Some("TPK-HTN-KM88"))?,
        kontraktor: teks_dengan_bawaan(d, "kontraktor", Some(""))?,
        prefix,
        no_lhp,
        tanggal_lhp,
    })
}

/// `float(x or 0)` untuk kolom NUMERIC dari baris.
fn angka_baris(r: &Baris, k: &str) -> f64 {
    r.get(k).and_then(Value::as_str).and_then(|t| t.parse().ok()).unwrap_or(0.0)
}

/// INSERT + UPDATE status pengukuran untuk satu baris (dalam savepoint pemanggil).
async fn tulis_satu(
    tx: &mut sqlx::Transaction<'static, Postgres>,
    r: &Baris,
    id_kayu: &str,
    gen: &Gen,
    pengukuran: bool,
    uid: i32,
    now: &str,
) -> Result<(), sqlx::Error> {
    let lhc_id = r.get("id").and_then(Value::as_i64).unwrap_or(0);
    let d_rata = angka_baris(r, "diameter_rata_cm");
    let panjang = angka_baris(r, "panjang_m");
    let mut volume = angka_baris(r, "volume_m3");
    if volume == 0.0 {
        volume = hitung_volume(d_rata, panjang);
    }
    let mut p = Param::default();
    let sql_ins = if pengukuran {
        format!(
            "INSERT INTO t_lhp_batang
               (id_kayu, id_barcode, tahun_produksi, kode_blok, tahun_rkt, tpk_hutan, petak, jenis, kelompok_jenis,
                no_pohon, panjang_m, diameter_pangkal_cm, diameter_ujung_cm, diameter_rata_cm, volume_m3,
                gr, pct_gr, vol_gr, keterangan, sortimen, kontraktor, no_lhp, tanggal_lhp,
                status_baris, sumber_pengukuran_id, created_by)
             VALUES ({}, {}, {}::smallint, {}, {}, {}, {}, {}, {}, {}::int, {}::numeric, {}::numeric, {}::numeric, {}::numeric,
                     {}::numeric, 0, 0, 0, {}, 'KB', {}, {}, {}::date, 'AKTIF', {}::int, {}::int)",
            p.ikat(Some(id_kayu.to_string())),
            p.ikat(sql(r.get("id_barcode"))),
            p.ikat(Some(gen.tahun.to_string())),
            p.ikat(sql(r.get("kode_blok"))),
            p.ikat(Some(gen.tahun.to_string())),
            p.ikat(gen.tpk_hutan.clone()),
            p.ikat(sql(r.get("petak"))),
            p.ikat(sql(r.get("jenis"))),
            p.ikat(sql(r.get("kelompok_jenis"))),
            p.ikat(sql(r.get("no_pohon"))),
            p.ikat(Some(repr_float(panjang))),
            p.ikat(Some(repr_float(angka_baris(r, "diameter_pangkal_cm")))),
            p.ikat(Some(repr_float(angka_baris(r, "diameter_ujung_cm")))),
            p.ikat(Some(repr_float(d_rata))),
            p.ikat(Some(repr_float(volume))),
            p.ikat(sql(r.get("keterangan"))),
            p.ikat(gen.kontraktor.clone()),
            p.ikat(gen.no_lhp.clone()),
            p.ikat(gen.tanggal_lhp.clone()),
            p.ikat(Some(lhc_id.to_string())),
            p.ikat(Some(uid.to_string())),
        )
    } else {
        format!(
            "INSERT INTO t_lhp_batang
               (id_kayu, id_barcode, tahun_produksi, kode_blok, tahun_rkt, tpk_hutan, petak, jenis, kelompok_jenis,
                no_pohon, panjang_m, diameter_pangkal_cm, diameter_ujung_cm, diameter_rata_cm, volume_m3,
                gr, pct_gr, vol_gr, keterangan, sortimen, kontraktor, status_baris, sumber_pengukuran_id, created_by)
             VALUES ({}, {}, {}::smallint, {}, {}, {}, {}, {}, {}, {}::int, {}::numeric, {}::numeric, {}::numeric, {}::numeric,
                     {}::numeric, 0, 0, 0, {}, 'KB', {}, 'AKTIF', {}::int, {}::int)",
            p.ikat(Some(id_kayu.to_string())),
            p.ikat(sql(r.get("id_barcode"))),
            p.ikat(Some(gen.tahun.to_string())),
            p.ikat(sql(r.get("kode_blok"))),
            p.ikat(Some(gen.tahun.to_string())),
            p.ikat(gen.tpk_hutan.clone()),
            p.ikat(sql(r.get("petak"))),
            p.ikat(sql(r.get("jenis"))),
            p.ikat(sql(r.get("kelompok_jenis"))),
            p.ikat(sql(r.get("no_pohon"))),
            p.ikat(Some(repr_float(panjang))),
            p.ikat(Some(repr_float(angka_baris(r, "diameter_pangkal_cm")))),
            p.ikat(Some(repr_float(angka_baris(r, "diameter_ujung_cm")))),
            p.ikat(Some(repr_float(d_rata))),
            p.ikat(Some(repr_float(volume))),
            p.ikat(sql(r.get("keterangan"))),
            p.ikat(gen.kontraktor.clone()),
            p.ikat(Some(lhc_id.to_string())),
            p.ikat(Some(uid.to_string())),
        )
    };
    p.kueri(&sql_ins).execute(&mut **tx).await?;

    let mut pu = Param::default();
    let sql_upd = format!(
        "UPDATE t_lhc_pengukuran
         SET status_lhp='SUDAH_LHP', id_lhp_kayu={}, tgl_lhp={}::timestamp, created_by_lhp={}::int
         WHERE id={}::int",
        pu.ikat(Some(id_kayu.to_string())),
        pu.ikat(Some(now.to_string())),
        pu.ikat(Some(uid.to_string())),
        pu.ikat(Some(lhc_id.to_string())),
    );
    pu.kueri(&sql_upd).execute(&mut **tx).await?;
    Ok(())
}

/// Inti `generate-dari-lhc` / `generate-dari-pengukuran`: satu transaksi, nomor urut diambil dari
/// baris berprefiks terakhir (FOR UPDATE), tiap baris dibungkus savepoint `sp_lhc_item`.
async fn generate(u: &AuthUser, s: &AppState, ids: Vec<i32>, gen: Gen, pengukuran: bool) -> Hasil {
    let uid: i32 = u.0.sub.parse().map_err(|_| galat_500())?;
    let sumber = if pengukuran { "Pengukuran" } else { "LHC" };
    let rows = if ids.is_empty() {
        vec![]
    } else {
        db::semua(
            &s.pool,
            sqlx::query(
                "SELECT id, id_kayu, id_barcode, kode_blok, petak, jenis, kelompok_jenis, no_pohon, keterangan,
                        diameter_pangkal_cm, diameter_ujung_cm, diameter_rata_cm, panjang_m, volume_m3
                 FROM t_lhc_pengukuran
                 WHERE id = ANY($1) AND status_lhp='BELUM_LHP'
                 ORDER BY kode_blok, petak, no_pohon",
            )
            .bind(ids),
        )
        .await?
    };
    if rows.is_empty() {
        let pesan = if pengukuran {
            "Tidak ada data Pengukuran valid (sudah jadi LHP atau tidak ditemukan)"
        } else {
            "Tidak ada data LHC valid (sudah jadi LHP atau tidak ditemukan)"
        };
        return berhasil(StatusCode::BAD_REQUEST, json!({ "error": pesan }));
    }

    let now = chrono::Local::now().naive_local().format("%Y-%m-%d %H:%M:%S%.6f").to_string();
    let mut tx = db::transaksi(&s.pool, &u.uid()).await?;

    // Kunci advisory per prefiks: FOR UPDATE di bawah tidak mengunci apa pun bila belum ada baris
    // berprefiks itu, sehingga dua permintaan bersamaan mengambil nomor yang sama (Flask ikut
    // begitu: satu batang gagal "Data yang sama sudah ada"). Kunci ini menunggu permintaan lain
    // selesai commit, lalu membaca nomor terakhir yang sudah tertulis.
    sqlx::query("SELECT pg_advisory_xact_lock(hashtext($1))")
        .bind(&gen.prefix)
        .execute(&mut *tx)
        .await
        .map_err(db::galat_db)?;

    // nomor urut: baris berprefiks terakhir, dikunci agar dua permintaan tidak mengambil nomor sama
    let terakhir: Option<String> = sqlx::query(
        "SELECT id_kayu FROM t_lhp_batang WHERE id_kayu LIKE $1 ORDER BY id_kayu DESC LIMIT 1 FOR UPDATE",
    )
    .bind(format!("{}%", gen.prefix))
    .fetch_optional(&mut *tx)
    .await
    .map_err(db::galat_db)?
    .map(|r| r.get::<String, _>("id_kayu"));
    let mut nomor: i64 = 1;
    if let Some(id) = terakhir {
        let sisa: String = id.chars().skip(gen.prefix.chars().count()).collect();
        match int_py(Some(&Value::String(sisa))) {
            Some(n) => nomor = n + 1,
            None => eprintln!("Gagal parse suffix ID '{id}', fallback nomor=1"),
        }
    }

    let (mut masuk, mut galat): (Vec<Value>, Vec<Value>) = (vec![], vec![]);
    for r in &rows {
        let lhc_id = r.get("id").and_then(Value::as_i64).unwrap_or(0);
        let mut id_kayu = format!("{}{:04}", gen.prefix, nomor);
        nomor += 1;
        while sqlx::query("SELECT 1 FROM t_lhp_batang WHERE id_kayu=$1")
            .bind(&id_kayu)
            .fetch_optional(&mut *tx)
            .await
            .map_err(db::galat_db)?
            .is_some()
        {
            id_kayu = format!("{}{:04}", gen.prefix, nomor);
            nomor += 1;
        }

        sqlx::query("SAVEPOINT sp_lhc_item").execute(&mut *tx).await.map_err(db::galat_db)?;
        match tulis_satu(&mut tx, r, &id_kayu, &gen, pengukuran, uid, &now).await {
            Ok(()) => {
                sqlx::query("RELEASE SAVEPOINT sp_lhc_item").execute(&mut *tx).await.map_err(db::galat_db)?;
                masuk.push(json!({ "lhc_id": lhc_id, "id_kayu": id_kayu, "jenis": sql(r.get("jenis")) }));
            }
            Err(e) => {
                sqlx::query("ROLLBACK TO SAVEPOINT sp_lhc_item").execute(&mut *tx).await.map_err(db::galat_db)?;
                let pesan = ramah_sqlx(&e);
                galat.push(if pengukuran {
                    json!({ "lhc_id": lhc_id, "error": pesan })
                } else {
                    json!({ "lhc_id": lhc_id, "id_batang": r.get("id_kayu").cloned().unwrap_or(Value::Null), "error": pesan })
                });
            }
        }
    }
    tx.commit().await.map_err(db::galat_db)?;

    let pesan = format!("{} batang LHP berhasil dibuat dari data {sumber}", masuk.len())
        + &if galat.is_empty() { String::new() } else { format!(", {} gagal", galat.len()) };
    let status = if masuk.is_empty() { StatusCode::BAD_REQUEST } else { StatusCode::CREATED };
    berhasil(
        status,
        json!({
            "ok": galat.is_empty(),
            "berhasil": masuk.len(),
            "gagal": galat.len(),
            "data": masuk.iter().take(50).cloned().collect::<Vec<_>>(),
            "errors": galat.iter().take(10).cloned().collect::<Vec<_>>(),
            "pesan": pesan,
        }),
    )
}

async fn generate_dari_lhc(u: AuthUser, State(s): State<AppState>, Badan(d): Badan) -> Hasil {
    u.butuh_role("operator")?;
    let ids = ambil_ids(&d, "lhc_ids", "lhc_ids tidak boleh kosong")?;
    let gen = gen_dari_body(&d, false)?;
    generate(&u, &s, ids, gen, false).await
}

/// Pengukuran → LHP memakai jalur yang sama dengan Unggah/Input ID (`lhp_unggah::simpan`): ID batang
/// pengukuran dipertahankan (Buku Ukur memakai ID itu), cukup No. LHP + tanggal, satu kueri untuk semua.
async fn generate_dari_pengukuran(u: AuthUser, State(s): State<AppState>, Badan(d): Badan) -> Hasil {
    u.butuh_role("operator")?;
    let ids = ambil_ids(&d, "pengukuran_ids", "pengukuran_ids tidak boleh kosong")?;
    let no_lhp = d.get("no_lhp").and_then(Value::as_str).unwrap_or("").trim().to_string();
    let tgl = d.get("tanggal_lhp").and_then(Value::as_str).and_then(|t| chrono::NaiveDate::parse_from_str(t.trim(), "%Y-%m-%d").ok());
    if no_lhp.is_empty() {
        return berhasil(StatusCode::BAD_REQUEST, json!({ "error": "No. LHP wajib diisi" }));
    }
    let Some(tgl) = tgl else {
        return berhasil(StatusCode::BAD_REQUEST, json!({ "error": "Tanggal LHP wajib diisi (YYYY-MM-DD)" }));
    };
    let rows = sqlx::query("SELECT UPPER(id_kayu) AS k FROM t_lhc_pengukuran WHERE id = ANY($1) AND id_kayu IS NOT NULL")
        .bind(&ids)
        .fetch_all(&s.pool)
        .await
        .map_err(db::galat_db)?;
    let items = rows
        .iter()
        .map(|r| crate::lhp_unggah::Item {
            baris: None,
            id: r.get("k"),
            no_lhp: Some(no_lhp.clone()),
            tgl: Some(tgl.format("%Y-%m-%d").to_string()),
        })
        .collect::<Vec<_>>();
    if items.is_empty() {
        return berhasil(StatusCode::BAD_REQUEST, json!({ "error": "Data Pengukuran tidak ditemukan" }));
    }
    crate::lhp_unggah::simpan(&s, &u, items).await
}
