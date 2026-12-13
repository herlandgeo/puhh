//! `/api/dashboard/*` — padanan `routes/dashboard.py` + `services/trend_mingguan_service.py`
//! (bagian JSON). Unduhan trend ada di `dashboard_xlsx.rs`; `/report/excel|pdf` tetap Flask.
//!
//! Flask menjalankan kueri overview satu per satu (±12 perjalanan ke Supabase); di sini
//! semuanya serentak. SQL & konversi angka (`int()`, `float()`, `round(x, 2)`) sama.

use crate::auth::AppState;
use crate::db::{self, Baris};
use crate::guard::{ApiError, AuthUser};
use crate::urutan::sql_urut_blok;
use axum::{
    extract::{Query, State},
    routing::get,
    Json, Router,
};
use chrono::{Datelike, Duration, NaiveDate};
use serde_json::{json, Map, Value};
use sqlx::Row;
use std::collections::{BTreeMap, BTreeSet, HashMap};

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/dashboard/overview", get(overview))
        .route("/api/dashboard/alert", get(alert))
        .route("/api/dashboard/search", get(global_search))
        .route("/api/dashboard/trend-jual-mingguan", get(trend_jual_mingguan))
}

type Hasil = Result<Json<Value>, ApiError>;
type Q = Query<HashMap<String, String>>;

/// `float(x or 0)` atas nilai JSON (NUMERIC datang sebagai string).
fn f(v: &Value) -> f64 {
    match v {
        Value::Number(n) => n.as_f64().unwrap_or(0.0),
        Value::String(s) => s.parse().unwrap_or(0.0),
        _ => 0.0,
    }
}
/// `int(x or 0)`.
fn i(v: &Value) -> i64 {
    match v {
        Value::Number(n) => n.as_i64().unwrap_or(0),
        Value::String(s) => s.parse().unwrap_or(0),
        _ => 0,
    }
}
/// `round(x, n)` Python: dibulatkan dari nilai biner tepatnya (setengah-genap), sama
/// dengan pemformatan desimal tepat Rust.
pub fn round_py(x: f64, n: usize) -> f64 {
    format!("{x:.n$}").parse().unwrap_or(x)
}
/// `int(request.args.get(k) or 0) or None` (galat → None).
fn arg_int(a: &HashMap<String, String>, k: &str) -> Option<i64> {
    a.get(k).filter(|s| !s.is_empty()).and_then(|s| s.trim().parse().ok()).filter(|n| *n != 0)
}
fn periode(a: &HashMap<String, String>) -> (Option<i64>, Option<i64>) {
    let tahun = arg_int(a, "tahun");
    let bulan = arg_int(a, "bulan").filter(|b| (1..=12).contains(b));
    (tahun, bulan)
}
fn pertama(v: Vec<Baris>) -> Baris {
    v.into_iter().next().unwrap_or_default()
}
fn arr(v: Vec<Baris>) -> Value {
    Value::Array(v.into_iter().map(Value::Object).collect())
}

async fn overview(_u: AuthUser, State(s): State<AppState>, Query(a): Q) -> Hasil {
    let (tahun, bulan) = periode(&a);
    let df = |col: &str| {
        let mut t = String::new();
        if let Some(y) = tahun {
            t += &format!(" AND EXTRACT(YEAR FROM {col})={y}");
        }
        if let Some(m) = bulan {
            t += &format!(" AND EXTRACT(MONTH FROM {col})={m}");
        }
        t
    };
    let (f_lhp, f_lhc, f_pgk, f_bck, f_jual) =
        (df("tanggal_lhp"), df("tanggal_lhc"), df("tanggal_pengukuran"), df("b.tanggal_bucking"), df("tanggal_skshhk"));
    let berfilter = tahun.is_some() || bulan.is_some();

    let sql_lhp = format!(
        "SELECT
            COUNT(*)                                           AS lhp_total_batang,
            ROUND(COALESCE(SUM(volume_m3),0)::numeric,2)       AS lhp_total_volume,
            COUNT(*) FILTER(WHERE status_baris='AKTIF')        AS lhp_aktif_batang,
            ROUND(COALESCE(SUM(volume_m3) FILTER(WHERE status_baris='AKTIF'),0)::numeric,2) AS lhp_aktif_volume,
            COUNT(*) FILTER(WHERE status_baris='TERJUAL')      AS lhp_terjual_batang,
            ROUND(COALESCE(SUM(volume_m3) FILTER(WHERE status_baris='TERJUAL'),0)::numeric,2) AS lhp_terjual_volume,
            COUNT(*) FILTER(WHERE status_baris='DIBUCKING')    AS lhp_dibucking_batang,
            COUNT(DISTINCT no_lhp) FILTER(WHERE no_lhp IS NOT NULL AND no_lhp<>'') AS jumlah_lhp,
            COUNT(DISTINCT kode_blok) FILTER(WHERE kode_blok IS NOT NULL)          AS jumlah_blok
        FROM t_lhp_batang
        WHERE status_baris <> 'VOID' {f_lhp}"
    );
    let sql_bck = format!(
        "SELECT
            COUNT(*)                                          AS bck_unsold_batang,
            ROUND(COALESCE(SUM(b.volume_m3),0)::numeric,2)    AS bck_unsold_volume,
            (SELECT COUNT(*) FROM t_bucking b2 WHERE 1=1 {})  AS bck_total_potongan
        FROM t_bucking b
        WHERE NOT EXISTS (
            SELECT 1 FROM t_penjualan p
            WHERE p.id_kayu = b.id_potongan AND p.is_bucking = TRUE
        ) {f_bck}",
        df("b2.tanggal_bucking")
    );
    let sql_lhc = format!(
        "SELECT COUNT(*) AS lhc_total, 0 AS lhc_sudah, 0 AS lhc_belum,
                ROUND(COALESCE(SUM(volume_m3),0)::numeric,2) AS lhc_volume
         FROM t_lhc WHERE 1=1 {f_lhc}"
    );
    let sql_jual = if berfilter {
        format!(
            "SELECT COUNT(*)                                       AS batang,
                    ROUND(COALESCE(SUM(volume_jual),0)::numeric,2) AS volume,
                    COUNT(DISTINCT no_skshhk)                      AS skshhk,
                    COUNT(DISTINCT pembeli)                        AS pembeli
             FROM t_penjualan
             WHERE tanggal_skshhk IS NOT NULL {f_jual}"
        )
    } else {
        "SELECT
            COUNT(*) FILTER(WHERE DATE_TRUNC('month',tanggal_skshhk)=DATE_TRUNC('month',(NOW() AT TIME ZONE 'Asia/Makassar')::date))    AS bulan_batang,
            ROUND(COALESCE(SUM(volume_jual) FILTER(WHERE DATE_TRUNC('month',tanggal_skshhk)=DATE_TRUNC('month',(NOW() AT TIME ZONE 'Asia/Makassar')::date)),0)::numeric,2)   AS bulan_volume,
            COUNT(DISTINCT no_skshhk) FILTER(WHERE DATE_TRUNC('month',tanggal_skshhk)=DATE_TRUNC('month',(NOW() AT TIME ZONE 'Asia/Makassar')::date)) AS bulan_skshhk,
            COUNT(*) FILTER(WHERE EXTRACT(YEAR FROM tanggal_skshhk)=EXTRACT(YEAR FROM (NOW() AT TIME ZONE 'Asia/Makassar')::date))      AS tahun_batang,
            ROUND(COALESCE(SUM(volume_jual) FILTER(WHERE EXTRACT(YEAR FROM tanggal_skshhk)=EXTRACT(YEAR FROM (NOW() AT TIME ZONE 'Asia/Makassar')::date)),0)::numeric,2)      AS tahun_volume,
            COUNT(DISTINCT no_skshhk) FILTER(WHERE EXTRACT(YEAR FROM tanggal_skshhk)=EXTRACT(YEAR FROM (NOW() AT TIME ZONE 'Asia/Makassar')::date))    AS tahun_skshhk,
            COUNT(DISTINCT pembeli)  FILTER(WHERE EXTRACT(YEAR FROM tanggal_skshhk)=EXTRACT(YEAR FROM (NOW() AT TIME ZONE 'Asia/Makassar')::date))     AS tahun_pembeli,
            COUNT(*)                                                                                       AS total_batang,
            ROUND(COALESCE(SUM(volume_jual),0)::numeric,2)                                                AS total_volume,
            COUNT(DISTINCT no_skshhk)                                                                     AS total_skshhk
         FROM t_penjualan
         WHERE tanggal_skshhk IS NOT NULL"
            .to_string()
    };
    let sql_trend_jual = "SELECT TO_CHAR(tanggal_skshhk,'YYYY-MM') AS bulan, COUNT(*) AS batang,
               ROUND(COALESCE(SUM(volume_jual),0)::numeric,2) AS volume
        FROM t_penjualan
        WHERE tanggal_skshhk >= ((NOW() AT TIME ZONE 'Asia/Makassar')::date - INTERVAL '11 months')::date
        GROUP BY 1 ORDER BY 1";
    let sql_trend_lhp = "SELECT TO_CHAR(tanggal_lhp,'YYYY-MM') AS bulan, COUNT(*) AS batang,
               ROUND(COALESCE(SUM(volume_m3),0)::numeric,2) AS volume
        FROM t_lhp_batang
        WHERE tanggal_lhp >= ((NOW() AT TIME ZONE 'Asia/Makassar')::date - INTERVAL '11 months')::date
          AND status_baris <> 'VOID'
        GROUP BY 1 ORDER BY 1";
    let belum_terjual = "NOT EXISTS (SELECT 1 FROM t_penjualan p WHERE p.id_kayu=b.id_potongan AND p.is_bucking=TRUE)";
    let sql_kel = format!(
        "SELECT kelompok_jenis, SUM(batang) AS batang, ROUND(SUM(volume)::numeric,2) AS volume
        FROM (
            SELECT kelompok_jenis, COUNT(*) AS batang, SUM(volume_m3) AS volume
            FROM t_lhp_batang WHERE status_baris='AKTIF' {f_lhp}
            GROUP BY kelompok_jenis
            UNION ALL
            SELECT lp.kelompok_jenis, COUNT(*) AS batang, SUM(b.volume_m3) AS volume
            FROM t_bucking b
            JOIN t_lhp_batang lp ON lp.id_kayu=b.id_batang_induk
            WHERE {belum_terjual} {f_bck}
            GROUP BY lp.kelompok_jenis
        ) s
        GROUP BY kelompok_jenis
        ORDER BY volume DESC"
    );
    let sql_diam = format!(
        "SELECT kelompok_diameter, SUM(batang) AS batang, ROUND(SUM(volume)::numeric,2) AS volume
        FROM (
            SELECT {kel_l} AS kelompok_diameter, COUNT(*) AS batang, SUM(volume_m3) AS volume
            FROM t_lhp_batang WHERE status_baris='AKTIF' {f_lhp}
            GROUP BY 1
            UNION ALL
            SELECT {kel_b}, COUNT(*), SUM(b.volume_m3)
            FROM t_bucking b
            WHERE {belum_terjual} {f_bck}
            GROUP BY 1
        ) s
        GROUP BY kelompok_diameter
        ORDER BY CASE kelompok_diameter
            WHEN '10-19 cm' THEN 1 WHEN '20-29 cm' THEN 2
            WHEN '30-39 cm' THEN 3 WHEN '40-49 cm' THEN 4
            WHEN '50-59 cm' THEN 5 WHEN '60 cm Up' THEN 6
            ELSE 7 END",
        kel_l = crate::diameter::sql_kelas_expr("diameter_rata_cm"),
        kel_b = crate::diameter::sql_kelas_expr("b.diameter_rata_cm"),
    );
    let sql_top = format!(
        "SELECT pembeli, COUNT(*) AS batang,
               ROUND(COALESCE(SUM(volume_jual),0)::numeric,2) AS volume,
               COUNT(DISTINCT no_skshhk) AS skshhk, MAX(tanggal_skshhk) AS tgl_terakhir
        FROM t_penjualan
        WHERE pembeli IS NOT NULL AND pembeli <> '' {f_jual}
        GROUP BY pembeli ORDER BY volume DESC LIMIT 10"
    );
    let sql_blok = format!(
        "SELECT kode_blok AS blok, COUNT(*) AS batang,
               ROUND(COALESCE(SUM(volume_m3),0)::numeric,2) AS volume
        FROM t_lhp_batang
        WHERE status_baris='AKTIF' AND kode_blok IS NOT NULL {f_lhp}
        GROUP BY kode_blok
        ORDER BY {}",
        sql_urut_blok("kode_blok", None)
    );
    // LHC (pohon) ↔ pengukuran (segmen): barcode pengukuran tanpa akhiran .NN = barcode LHC
    let ada_ukur = r"EXISTS (SELECT 1 FROM t_lhc_pengukuran p WHERE regexp_replace(p.id_barcode, '\.\d+$', '') = lhc.id_barcode)";
    let ada_lhc = r"EXISTS (SELECT 1 FROM t_lhc lhc WHERE lhc.id_barcode = regexp_replace(p.id_barcode, '\.\d+$', ''))";
    let sql_lhc_side = format!(
        "SELECT COUNT(*) AS lhc_pohon, ROUND(COALESCE(SUM(lhc.volume_m3),0)::numeric,2) AS lhc_volume
         FROM t_lhc lhc
         WHERE lhc.id_barcode IS NOT NULL AND lhc.id_barcode <> '' {f_lhc} AND {ada_ukur}"
    );
    let sql_lhp_side = format!(
        "SELECT COUNT(*) AS lhp_batang, ROUND(COALESCE(SUM(p.volume_m3),0)::numeric,2) AS lhp_volume
         FROM t_lhc_pengukuran p
         WHERE p.id_barcode IS NOT NULL AND p.id_barcode <> '' {f_pgk} AND {ada_lhc}"
    );
    let sql_lhc_kel = format!(
        "SELECT lhc.kelompok_jenis, COUNT(*) AS lhc_pohon,
                ROUND(COALESCE(SUM(lhc.volume_m3),0)::numeric,2) AS lhc_volume
         FROM t_lhc lhc
         WHERE lhc.id_barcode IS NOT NULL AND lhc.id_barcode <> '' {f_lhc} AND {ada_ukur}
         GROUP BY lhc.kelompok_jenis"
    );
    let sql_lhp_kel = format!(
        "SELECT p.kelompok_jenis, COUNT(*) AS lhp_batang,
                ROUND(COALESCE(SUM(p.volume_m3),0)::numeric,2) AS lhp_volume
         FROM t_lhc_pengukuran p
         WHERE p.id_barcode IS NOT NULL AND p.id_barcode <> '' {f_pgk} AND {ada_lhc}
         GROUP BY p.kelompok_jenis"
    );

    // 14 kueri dalam SATU perjalanan (dulu 14 perjalanan berurutan: 7–35 dtk ke Supabase)
    let mut c = s.pool.acquire().await.map_err(db::galat_db)?;
    let mut h = db::semua_banyak(
        &mut c,
        &[&sql_lhp, &sql_bck, &sql_lhc, &sql_jual, sql_trend_jual, sql_trend_lhp, &sql_kel, &sql_diam, &sql_top, &sql_blok,
          &sql_lhc_side, &sql_lhp_side, &sql_lhc_kel, &sql_lhp_kel, SQL_TREND_STOK],
    )
    .await?
    .into_iter();
    let mut ambil = || h.next().unwrap_or_default();
    let (lhp, bck, lhc, jp, trend_jual, trend_lhp, stok_kel) = (ambil(), ambil(), ambil(), ambil(), ambil(), ambil(), ambil());
    let (stok_diam, top, stok_blok, lhc_side, lhp_side, lhc_kel, lhp_kel) = (ambil(), ambil(), ambil(), ambil(), ambil(), ambil(), ambil());
    let trend_stok = ambil();
    let (lhp, bck, lhc, lhc_side, lhp_side) = (pertama(lhp), pertama(bck), pertama(lhc), pertama(lhc_side), pertama(lhp_side));
    let g = |m: &Baris, k: &str| m.get(k).cloned().unwrap_or(Value::Null);

    let stok_batang = i(&g(&lhp, "lhp_aktif_batang")) + i(&g(&bck, "bck_unsold_batang"));
    let stok_volume = round_py(f(&g(&lhp, "lhp_aktif_volume")) + f(&g(&bck, "bck_unsold_volume")), 2);

    let penjualan = if berfilter {
        let jp = pertama(jp);
        let (b, v, k) = (i(&g(&jp, "batang")), f(&g(&jp, "volume")), i(&g(&jp, "skshhk")));
        json!({
            "bulan_batang": b, "bulan_volume": v, "bulan_skshhk": k,
            "tahun_batang": b, "tahun_volume": v, "tahun_skshhk": k,
            "tahun_pembeli": i(&g(&jp, "pembeli")),
            "total_batang": b, "total_volume": v, "total_skshhk": k,
        })
    } else {
        Value::Object(pertama(jp))
    };

    let (lhc_v, lhp_v) = (f(&g(&lhc_side, "lhc_volume")), f(&g(&lhp_side, "lhp_volume")));
    let total = json!({
        "lhc_pohon": i(&g(&lhc_side, "lhc_pohon")),
        "lhp_batang": i(&g(&lhp_side, "lhp_batang")),
        "lhc_volume": round_py(lhc_v, 2),
        "lhp_volume": round_py(lhp_v, 2),
        "selisih_volume": round_py(lhc_v - lhp_v, 2),
    });

    // kel_map berurutan sisip (dict Python), lalu urut stabil lhp_volume menurun
    let mut urut: Vec<String> = Vec::new();
    let mut peta: HashMap<String, [f64; 4]> = HashMap::new(); // pohon, batang, vol lhc, vol lhp
    let mut catat = |k: &Value, idx: usize, n: f64, vi: usize, v: f64| {
        let k = k.as_str().filter(|s| !s.is_empty()).unwrap_or("-").to_string();
        if !peta.contains_key(&k) {
            urut.push(k.clone());
        }
        let e = peta.entry(k).or_insert([0.0; 4]);
        e[idx] = n;
        e[vi] = v;
    };
    for r in &lhc_kel {
        catat(&g(r, "kelompok_jenis"), 0, i(&g(r, "lhc_pohon")) as f64, 2, f(&g(r, "lhc_volume")));
    }
    for r in &lhp_kel {
        catat(&g(r, "kelompok_jenis"), 1, i(&g(r, "lhp_batang")) as f64, 3, f(&g(r, "lhp_volume")));
    }
    let mut kelompok: Vec<(f64, Value)> = urut
        .iter()
        .map(|k| {
            let e = peta[k];
            let (lv, pv) = (round_py(e[2], 2), round_py(e[3], 2));
            (pv, json!({
                "kelompok_jenis": k, "lhc_pohon": e[0] as i64, "lhp_batang": e[1] as i64,
                "lhc_volume": lv, "lhp_volume": pv, "selisih_volume": round_py(lv - pv, 2),
            }))
        })
        .collect();
    kelompok.sort_by(|a, b| b.0.partial_cmp(&a.0).unwrap_or(std::cmp::Ordering::Equal));

    let total_batang = i(&g(&lhp, "lhp_total_batang"));
    let pct = if total_batang != 0 {
        round_py(i(&g(&lhp, "lhp_terjual_batang")) as f64 / total_batang as f64 * 100.0, 1)
    } else {
        0.0
    };

    Ok(Json(json!({
        "kpi": {
            "lhc_total": i(&g(&lhc, "lhc_total")),
            "lhc_belum": i(&g(&lhc, "lhc_belum")),
            "lhc_volume": f(&g(&lhc, "lhc_volume")),
            "lhp_total_batang": total_batang,
            "lhp_total_volume": f(&g(&lhp, "lhp_total_volume")),
            "lhp_aktif_batang": i(&g(&lhp, "lhp_aktif_batang")),
            "lhp_terjual_batang": i(&g(&lhp, "lhp_terjual_batang")),
            "lhp_terjual_volume": f(&g(&lhp, "lhp_terjual_volume")),
            "lhp_dibucking_batang": i(&g(&lhp, "lhp_dibucking_batang")),
            "bck_unsold_batang": i(&g(&bck, "bck_unsold_batang")),
            "bck_unsold_volume": f(&g(&bck, "bck_unsold_volume")),
            "stok_batang": stok_batang,
            "stok_volume": stok_volume,
            "jumlah_lhp": i(&g(&lhp, "jumlah_lhp")),
            "jumlah_blok": i(&g(&lhp, "jumlah_blok")),
            "pct_terjual": pct,
        },
        "penjualan": penjualan,
        "trend_jual": arr(trend_jual),
        "trend_lhp": arr(trend_lhp),
        "trend_stok": arr(trend_stok),
        "stok_kelompok": arr(stok_kel),
        "stok_diameter": arr(stok_diam),
        "top_pembeli": arr(top),
        "stok_blok": arr(stok_blok),
        "lhc_vs_lhp": { "total": total, "kelompok": kelompok.into_iter().map(|x| x.1).collect::<Vec<_>>() },
    })))
}

/// Stok akhir bulan 12 bulan terakhir: batang LHP + potongan bucking yang belum terjual/di-bucking/
/// diafkir pada akhir bulan itu (aturan sama dengan stok `lap_rekap_bulanan`). `stok_lhp` = bagian stok
/// yang berasal dari LHP bulan itu (tanggal LHP induk ≥ awal bulan), `stok_lama` = sisanya.
const SQL_TREND_STOK: &str = "WITH b AS (
        SELECT awal, (awal + INTERVAL '1 month - 1 day')::date AS akhir
        FROM (SELECT (DATE_TRUNC('month', (NOW() AT TIME ZONE 'Asia/Makassar')::date) - MAKE_INTERVAL(months => g))::date AS awal
              FROM GENERATE_SERIES(0, 11) g) x
    ), stok AS (
        SELECT b.awal, COALESCE(l.tanggal_lhp, l.created_at::date) AS tgl_lhp, l.volume_m3
        FROM b JOIN t_lhp_batang l ON l.status_baris <> 'VOID' AND COALESCE(l.tanggal_lhp, l.created_at::date) <= b.akhir
        WHERE NOT EXISTS (SELECT 1 FROM t_penjualan p WHERE p.id_kayu = l.id_kayu AND p.is_bucking = FALSE AND p.tanggal_skshhk <= b.akhir)
          AND NOT EXISTS (SELECT 1 FROM t_bucking k WHERE k.id_batang_induk = l.id_kayu
                          AND COALESCE(k.tanggal_bucking, l.tanggal_lhp, l.created_at::date) <= b.akhir)
          AND NOT EXISTS (SELECT 1 FROM t_afkir_kb_batang ab JOIN t_afkir_kb a ON a.id = ab.afkir_id
                          WHERE ab.id_kayu = l.id_kayu AND ab.is_bucking = FALSE AND a.tanggal <= b.akhir)
        UNION ALL
        SELECT b.awal, COALESCE(lb.tanggal_lhp, lb.created_at::date), k.volume_m3
        FROM b JOIN t_bucking k ON TRUE JOIN t_lhp_batang lb ON lb.id_kayu = k.id_batang_induk
        WHERE COALESCE(k.tanggal_bucking, lb.tanggal_lhp, lb.created_at::date) <= b.akhir
          AND NOT EXISTS (SELECT 1 FROM t_penjualan p WHERE p.id_kayu = k.id_potongan AND p.is_bucking = TRUE AND p.tanggal_skshhk <= b.akhir)
          AND NOT EXISTS (SELECT 1 FROM t_afkir_kb_batang ab JOIN t_afkir_kb a ON a.id = ab.afkir_id
                          WHERE ab.id_kayu = k.id_potongan AND ab.is_bucking = TRUE AND a.tanggal <= b.akhir)
    )
    SELECT TO_CHAR(b.awal, 'YYYY-MM') AS bulan,
           ROUND(COALESCE(SUM(s.volume_m3) FILTER (WHERE s.tgl_lhp < b.awal), 0)::numeric, 2) AS stok_lama,
           ROUND(COALESCE(SUM(s.volume_m3) FILTER (WHERE s.tgl_lhp >= b.awal), 0)::numeric, 2) AS stok_lhp
    FROM b LEFT JOIN stok s ON s.awal = b.awal
    GROUP BY b.awal ORDER BY b.awal";

async fn alert(_u: AuthUser) -> Json<Value> {
    Json(json!({ "total": 0, "alerts": [] }))
}

async fn global_search(u: AuthUser, State(s): State<AppState>, Query(a): Q) -> Hasil {
    let q = a.get("q").map(|v| v.trim()).unwrap_or_default();
    if q.chars().count() < 2 {
        return Ok(Json(json!({ "lhp": [], "penjualan": [], "customer": [] })));
    }
    let like = format!("%{q}%");
    let p = &s.pool;
    let (lhp, jual, cust) = tokio::try_join!(
        db::daftar(p, sqlx::query(
            "SELECT id_kayu, jenis, kode_blok, status_baris,
                    ROUND(volume_m3::numeric,2) AS volume_m3, tanggal_lhp
             FROM t_lhp_batang
             WHERE id_kayu ILIKE $1 OR id_barcode ILIKE $1 OR jenis ILIKE $1
             ORDER BY tanggal_lhp DESC NULLS LAST LIMIT 8").bind(&like)),
        db::daftar(p, sqlx::query(
            "SELECT p.id, p.id_kayu, p.no_skshhk, p.pembeli,
                    ROUND(p.volume_jual::numeric,2) AS volume_jual, p.tanggal_skshhk
             FROM t_penjualan p
             WHERE p.no_skshhk ILIKE $1 OR p.pembeli ILIKE $1 OR p.id_kayu ILIKE $1
             ORDER BY p.tanggal_skshhk DESC NULLS LAST LIMIT 8").bind(&like)),
        db::daftar(p, sqlx::query(
            "SELECT id, nama_customer AS nama, kode_customer, kota
             FROM m_customer
             WHERE nama_customer ILIKE $1 OR kode_customer ILIKE $1
             ORDER BY nama_customer LIMIT 6").bind(&like)),
    )?;
    // pengguna terbatas: hanya bagian dari modul yang boleh dibukanya
    let mut hasil = json!({ "lhp": lhp, "penjualan": jual, "customer": cust });
    for (bagian, modul) in [("lhp", "lhp"), ("penjualan", "penjualan"), ("customer", "pembeli")] {
        if !crate::akses::boleh(p, &u, modul).await? {
            hasil[bagian] = json!([]);
        }
    }
    Ok(Json(hasil))
}

// ── Trend penjualan mingguan × pembeli ─────────────────────

const BULAN_SHORT: [&str; 13] = ["", "Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];

async fn trend_jual_mingguan(_u: AuthUser, State(s): State<AppState>, Query(a): Q) -> Hasil {
    let (v, _, _, _) = hitung_trend(&s, &a).await?;
    Ok(Json(v))
}

/// `hitung_trend_mingguan(tahun, bulan, weeks_back)` + parameter yang terbaca dari kueri URL.
pub(crate) async fn hitung_trend(
    s: &AppState,
    a: &HashMap<String, String>,
) -> Result<(Value, Option<i64>, Option<i64>, i64), ApiError> {
    let (tahun, bulan) = periode(a);
    let weeks_back = a
        .get("weeks_back")
        .filter(|v| !v.is_empty())
        .map(|v| v.trim().parse::<i64>().unwrap_or(12)) // int(x or 12); galat → 12
        .unwrap_or(12)
        .clamp(1, 52);

    let mut w = vec!["tanggal_skshhk IS NOT NULL".to_string(), "pembeli IS NOT NULL".into(), "pembeli <> ''".into()];
    if let Some(y) = tahun {
        w.push(format!("EXTRACT(YEAR FROM tanggal_skshhk) = {y}"));
    }
    if let Some(m) = bulan {
        w.push(format!("EXTRACT(MONTH FROM tanggal_skshhk) = {m}"));
    }
    if tahun.is_none() && bulan.is_none() {
        w.push(format!("tanggal_skshhk >= ((NOW() AT TIME ZONE 'Asia/Makassar')::date - INTERVAL '{weeks_back} weeks')::date"));
    }
    let w = w.join(" AND ");
    let sql_minggu = format!(
        "SELECT date_trunc('week', tanggal_skshhk)::date AS minggu, pembeli,
                ROUND(COALESCE(SUM(volume_jual),0)::numeric, 2)::text AS volume,
                COUNT(*) AS batang, COUNT(DISTINCT no_skshhk) AS skshhk
         FROM t_penjualan WHERE {w} GROUP BY 1, 2 ORDER BY 1, 2"
    );
    let sql_bulan = format!(
        "SELECT date_trunc('month', tanggal_skshhk)::date AS bulan, pembeli,
                ROUND(COALESCE(SUM(volume_jual),0)::numeric, 2)::text AS volume
         FROM t_penjualan WHERE {w} GROUP BY 1, 2 ORDER BY 1, 2"
    );
    let (rm, rb) = tokio::try_join!(
        async { sqlx::query(&sql_minggu).fetch_all(&s.pool).await.map_err(db::galat_db) },
        async { sqlx::query(&sql_bulan).fetch_all(&s.pool).await.map_err(db::galat_db) },
    )?;

    // (minggu, pembeli) → (volume, batang, skshhk)
    let mut idx: HashMap<(NaiveDate, String), (f64, i64, i64)> = HashMap::new();
    let mut minggu_set = BTreeSet::new();
    let mut pembeli_set = BTreeSet::new();
    for r in &rm {
        let m: NaiveDate = r.try_get("minggu").map_err(db::galat_db)?;
        let p: String = r.try_get("pembeli").map_err(db::galat_db)?;
        let v: String = r.try_get("volume").map_err(db::galat_db)?;
        minggu_set.insert(m);
        pembeli_set.insert(p.clone());
        idx.insert((m, p), (v.parse().unwrap_or(0.0), r.try_get("batang").unwrap_or(0), r.try_get("skshhk").unwrap_or(0)));
    }

    let mut hitung_bulan: BTreeMap<(i32, u32), u32> = BTreeMap::new();
    let mut rows = Vec::new();
    for senin in &minggu_set {
        let n = hitung_bulan.entry((senin.year(), senin.month())).or_insert(0);
        *n += 1;
        let bln = BULAN_SHORT[senin.month() as usize];
        let iso = senin.iso_week();
        let mut row = Map::new();
        row.insert("minggu".into(), json!(format!("{}-W{:02}", iso.year(), iso.week())));
        row.insert("label".into(), json!(format!("{bln} W{n}")));
        row.insert("bulan_lbl".into(), json!(format!("{bln} {:02}", senin.year() % 100)));
        row.insert("tgl_mulai".into(), json!(senin.format("%Y-%m-%d").to_string()));
        row.insert("tgl_akhir".into(), json!((*senin + Duration::days(6)).format("%Y-%m-%d").to_string()));
        let (mut total, mut tb, mut tk) = (0.0f64, 0i64, 0i64);
        for p in &pembeli_set {
            let r = idx.get(&(*senin, p.clone()));
            let vol = r.map(|x| x.0).unwrap_or(0.0);
            row.insert(p.clone(), json!(round_py(vol, 2)));
            total += vol;
            if let Some((_, b, k)) = r {
                tb += b;
                tk += k;
            }
        }
        row.insert("__total__".into(), json!(round_py(total, 2)));
        row.insert("__batang__".into(), json!(tb));
        row.insert("__skshhk__".into(), json!(tk));
        rows.push(Value::Object(row));
    }

    // Total per BULAN langsung dari tanggal SKSHHK (minggu bisa melintasi dua bulan).
    let mut idx_bln: HashMap<(NaiveDate, String), f64> = HashMap::new();
    let mut bulan_set = BTreeSet::new();
    for r in &rb {
        let b: NaiveDate = r.try_get("bulan").map_err(db::galat_db)?;
        let p: String = r.try_get("pembeli").map_err(db::galat_db)?;
        let v: String = r.try_get("volume").map_err(db::galat_db)?;
        bulan_set.insert(b);
        idx_bln.insert((b, p), v.parse().unwrap_or(0.0));
    }
    let mut bulanan = Vec::new();
    for b in &bulan_set {
        let mut row = Map::new();
        row.insert("bulan".into(), json!(b.format("%Y-%m").to_string()));
        row.insert("label".into(), json!(format!("{} {:02}", BULAN_SHORT[b.month() as usize], b.year() % 100)));
        let mut total = 0.0f64;
        for p in &pembeli_set {
            let v = idx_bln.get(&(*b, p.clone())).copied().unwrap_or(0.0);
            row.insert(p.clone(), json!(round_py(v, 2)));
            total += v;
        }
        row.insert("__total__".into(), json!(round_py(total, 2)));
        bulanan.push(Value::Object(row));
    }

    let weeks: Vec<Value> = rows.iter().map(|r| r["minggu"].clone()).collect();
    Ok((
        json!({
            "tahun": tahun, "bulan": bulan, "weeks": weeks,
            "pembeli": pembeli_set.into_iter().collect::<Vec<_>>(),
            "rows": rows, "bulanan": bulanan,
        }),
        tahun,
        bulan,
        weeks_back,
    ))
}

#[cfg(test)]
mod tests {
    use super::round_py;

    #[test]
    fn round_seperti_python() {
        // round(2.675, 2) == 2.67 di Python (2.675 tersimpan sedikit di bawahnya)
        assert_eq!(round_py(2.675, 2), 2.67);
        assert_eq!(round_py(0.125, 2), 0.12); // setengah-genap
        assert_eq!(round_py(33.333333, 1), 33.3);
    }
}
