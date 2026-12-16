//! `/api/gis/*` — padanan `routes/gis.py`: titik pohon, koordinat, layer GIS, batas petak
//! (unggah GeoJSON / Esri JSON + reproyeksi), dan monitoring realisasi per petak.
//!
//! `POST /api/gis/parse-shp` (pembaca SHP biner, padanan pyshp): `gis_shp.rs`.
//!
//! Catatan kolom: `t_gis_layers.geojson` berjenis TEXT (Flask `json.loads`), `style` JSONB.

use crate::auth::AppState;
use crate::dashboard::round_py;
use crate::db::{self, Param};
use crate::guard::{ApiError, AuthUser};
use crate::industri::{baris, baris1, galat, jawab, Baris, Hasil, Q};
use crate::py::{arg, arg_int, float_py, galat_500, str_py, Badan};
use axum::{
    body::to_bytes,
    extract::{DefaultBodyLimit, FromRequest, Multipart, Path, Query, Request, State},
    http::{header, StatusCode},
    routing::{delete, get, post, put},
    Router,
};
use serde_json::{json, Map, Value};
use std::collections::{BTreeMap, HashMap};
use std::f64::consts::PI;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/gis/points", get(titik))
        .route("/api/gis/save-koordinat", post(simpan_koordinat))
        .route("/api/gis/layers", get(daftar_layer))
        .route("/api/gis/layers/{id}/style", put(ubah_style))
        .route("/api/gis/layers/{id}", delete(hapus_layer))
        .route("/api/gis/petak-geojson", get(petak_get).post(petak_unggah).delete(petak_hapus_semua))
        .route("/api/gis/petak-geojson/{id}", delete(petak_hapus_satu))
        .route("/api/gis/monitoring", get(monitoring))
        // `MAX_CONTENT_LENGTH` Flask = 50 MB.
        .layer(DefaultBodyLimit::max(50 * 1024 * 1024))
}

const PREFIX_PETAK: &str = "petak::";
const LAYER_PETAK_LAMA: &str = "batas_petak";

/// Nama layer milik batas petak (hanya admin).
pub(crate) fn nama_petak(nama: &str) -> bool {
    nama.starts_with(PREFIX_PETAK) || nama == LAYER_PETAK_LAMA
}

const KANDIDAT_PETAK: [&str; 8] = ["petak", "no_petak", "nama_petak", "nama", "kode_petak", "id_petak", "blok_petak", "label"];
const KANDIDAT_LUAS: [&str; 10] = ["luas", "luas_ha", "luas_m2", "area", "area_ha", "shape_area", "shape__area", "st_area", "hektar", "ha"];
const KANDIDAT_BLOK: [&str; 6] = ["blok", "blok_rkt", "kode_blok", "nama_blok", "rkt", "blok_rk"];

// ── helper Python ────────────────────────────────────────────

/// `bool(x)` Python untuk nilai JSON.
fn truthy(v: Option<&Value>) -> bool {
    match v {
        None | Some(Value::Null) => false,
        Some(Value::Bool(b)) => *b,
        Some(Value::Number(n)) => n.as_f64().map(|f| f != 0.0).unwrap_or(true),
        Some(Value::String(s)) => !s.is_empty(),
        Some(Value::Array(a)) => !a.is_empty(),
        Some(Value::Object(o)) => !o.is_empty(),
    }
}

/// `x or y` Python: nilai pertama yang truthy, selain itu `None`.
fn atau<'a>(a: Option<&'a Value>, b: Option<&'a Value>) -> Option<&'a Value> {
    if truthy(a) { a } else if truthy(b) { b } else { None }
}

fn teks(v: Option<&Value>) -> Option<String> {
    v.and_then(Value::as_str).map(String::from)
}

fn baca_json_teks(v: &Value) -> Option<Value> {
    match v {
        Value::String(s) => serde_json::from_str(s).ok(),
        other => Some(other.clone()),
    }
}

// ── points & koordinat ───────────────────────────────────────

async fn titik(_u: AuthUser, State(s): State<AppState>, Query(a): Q) -> Hasil {
    let blok = arg(&a, "blok").to_string();
    let limit = arg_int(&a, "limit", 5000)?.min(10000);

    let mut p = Param::default();
    let mut w = vec![
        "l.koordinat_x IS NOT NULL".to_string(),
        "l.koordinat_y IS NOT NULL".to_string(),
        "l.koordinat_x != 0".to_string(),
        "l.koordinat_y != 0".to_string(),
    ];
    if !blok.is_empty() {
        w.push(format!("l.kode_blok = {}", p.ikat_str(&blok)));
    }
    let lim = p.ikat_str(&limit.to_string());
    let points = baris(
        &s,
        &p,
        &format!(
            "SELECT l.id, l.no_pohon, l.jenis, l.kelompok_jenis, l.kode_blok,
                    COALESCE(m.nama_blok, l.kode_blok) AS nama_blok,
                    ROUND(l.volume_m3::numeric, 2) AS volume,
                    l.koordinat_x::float AS lng, l.koordinat_y::float AS lat,
                    CASE
                        WHEN pk.status_lhp = 'SUDAH_LHP' AND EXISTS (
                            SELECT 1 FROM t_penjualan p WHERE p.id_kayu = pk.id_lhp_kayu) THEN 'dijual'
                        WHEN pk.status_lhp = 'SUDAH_LHP' THEN 'lhp'
                        WHEN pk.id_kayu IS NOT NULL THEN 'ukur'
                        ELSE 'lhc'
                    END AS status_gis
             FROM t_lhc l
             LEFT JOIN t_lhc_pengukuran pk ON pk.id_barcode = l.id_barcode
             LEFT JOIN m_blok_rkt m ON m.kode_blok = l.kode_blok
             WHERE {} ORDER BY l.kode_blok, l.no_pohon LIMIT {lim}::bigint",
            w.join(" AND ")
        ),
    )
    .await?;

    let blok_list = baris(
        &s,
        &Param::default(),
        "SELECT DISTINCT l.kode_blok, COALESCE(m.nama_blok, l.kode_blok) AS nama_blok
         FROM t_lhc l LEFT JOIN m_blok_rkt m ON m.kode_blok = l.kode_blok
         WHERE l.koordinat_x IS NOT NULL AND l.koordinat_y IS NOT NULL
           AND l.koordinat_x != 0 AND l.koordinat_y != 0
         ORDER BY l.kode_blok",
    )
    .await?;

    let summary = baris1(
        &s,
        &Param::default(),
        "SELECT COUNT(*) AS total,
                COUNT(*) FILTER(WHERE pk.status_lhp = 'SUDAH_LHP'
                    AND EXISTS (SELECT 1 FROM t_penjualan p WHERE p.id_kayu = pk.id_lhp_kayu)) AS dijual,
                COUNT(*) FILTER(WHERE pk.status_lhp = 'SUDAH_LHP') AS lhp,
                COUNT(*) FILTER(WHERE pk.id_kayu IS NOT NULL AND COALESCE(pk.status_lhp,'') != 'SUDAH_LHP') AS ukur,
                COUNT(*) FILTER(WHERE pk.id_kayu IS NULL) AS lhc_only
         FROM t_lhc l LEFT JOIN t_lhc_pengukuran pk ON pk.id_barcode = l.id_barcode
         WHERE l.koordinat_x IS NOT NULL AND l.koordinat_y IS NOT NULL
           AND l.koordinat_x != 0 AND l.koordinat_y != 0",
    )
    .await?
    .unwrap_or_default();

    let n = points.len();
    jawab(
        StatusCode::OK,
        json!({ "points": points, "total": n, "blok_list": blok_list, "summary": summary }),
    )
}

async fn simpan_koordinat(u: AuthUser, State(s): State<AppState>, Badan(d): Badan) -> Hasil {
    u.butuh_role("operator")?;
    let titik = match d.get("points") {
        v if !truthy(v) => return galat(StatusCode::BAD_REQUEST, "Data kosong"),
        Some(Value::Array(a)) if a.len() > crate::py::MAKS_ID => {
            return galat(StatusCode::BAD_REQUEST, &format!("Maksimal {} titik sekali kirim", crate::py::MAKS_ID))
        }
        Some(Value::Array(a)) => a.clone(),
        _ => return Err(galat_500()),
    };

    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    let (mut updated, mut skipped) = (0u64, 0u64);
    let mut errors: Vec<Value> = Vec::new();
    for t in &titik {
        let Some(o) = t.as_object() else { return Err(galat_500()) };
        let id_val = atau(o.get("id_barcode"), o.get("no_pohon"))
            .map(str_py)
            .unwrap_or_default()
            .trim()
            .to_string();
        let (lat, lng) = (o.get("lat"), o.get("lng"));
        let ada = |v: Option<&Value>| v.map(|x| !x.is_null()).unwrap_or(false);
        if id_val.is_empty() || !ada(lat) || !ada(lng) {
            skipped += 1;
            continue;
        }
        let (Some(x), Some(y)) = (float_py(lng), float_py(lat)) else {
            errors.push(json!({ "id": id_val, "error": "Koordinat bukan angka" }));
            continue;
        };
        let mut p = Param::default();
        let (px, py, pi, pn) = (
            p.ikat_str(&crate::py::repr_float(x)),
            p.ikat_str(&crate::py::repr_float(y)),
            p.ikat_str(&id_val),
            p.ikat_str(&id_val),
        );
        let sql = format!(
            "UPDATE t_lhc SET koordinat_x={px}::float8, koordinat_y={py}::float8
             WHERE id_barcode={pi} OR no_pohon::text={pn}"
        );
        match db::jalankan(&mut c, p.kueri(&sql)).await {
            Ok(rc) if rc > 0 => updated += 1,
            Ok(_) => skipped += 1,
            Err(e) => errors.push(json!({ "id": id_val, "error": e.body.get("error").cloned().unwrap_or(Value::Null) })),
        }
    }

    let n_err = errors.len();
    errors.truncate(20);
    jawab(
        StatusCode::OK,
        json!({ "ok": true, "updated": updated, "skipped": skipped, "errors": n_err, "error_detail": errors }),
    )
}

// ── layer CRUD ───────────────────────────────────────────────

async fn daftar_layer(_u: AuthUser, State(s): State<AppState>) -> Hasil {
    let rows = baris(
        &s,
        &Param::default(),
        "SELECT id, name, geojson, style, created_by, created_at FROM t_gis_layers ORDER BY created_at ASC",
    )
    .await?;
    jawab(StatusCode::OK, json!({ "layers": rows }))
}

async fn ada_layer(s: &AppState, id: i64) -> Result<bool, ApiError> {
    let mut p = Param::default();
    let i = p.ikat_str(&id.to_string());
    Ok(baris1(s, &p, &format!("SELECT 1 AS x FROM t_gis_layers WHERE id={i}::int")).await?.is_some())
}

async fn ubah_style(u: AuthUser, State(s): State<AppState>, Path(id): Path<i64>, Badan(d): Badan) -> Hasil {
    u.butuh_role("operator")?;
    let style = d.get("style").cloned().unwrap_or_else(|| json!({}));
    if !ada_layer(&s, id).await? {
        return galat(StatusCode::NOT_FOUND, "Layer tidak ditemukan");
    }
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    let mut p = Param::default();
    let (st, i) = (p.ikat_str(&style.to_string()), p.ikat_str(&id.to_string()));
    db::jalankan(
        &mut c,
        p.kueri(&format!("UPDATE t_gis_layers SET style={st}::jsonb, updated_at=NOW() WHERE id={i}::int")),
    )
    .await?;
    jawab(StatusCode::OK, json!({ "ok": true }))
}

async fn hapus_layer(u: AuthUser, State(s): State<AppState>, Path(id): Path<i64>) -> Hasil {
    u.butuh_role("operator")?;
    let mut p = Param::default();
    let i = p.ikat_str(&id.to_string());
    let Some(l) = baris1(&s, &p, &format!("SELECT name FROM t_gis_layers WHERE id={i}::int")).await? else {
        return galat(StatusCode::NOT_FOUND, "Layer tidak ditemukan");
    };
    // batas petak dikelola admin (petak_hapus_*), bukan lewat rute layer umum
    if nama_petak(l.get("name").and_then(Value::as_str).unwrap_or("")) {
        u.butuh_role("admin")?;
    }
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    let mut p = Param::default();
    let i = p.ikat_str(&id.to_string());
    db::jalankan(&mut c, p.kueri(&format!("DELETE FROM t_gis_layers WHERE id={i}::int"))).await?;
    jawab(StatusCode::OK, json!({ "ok": true }))
}

// ── batas petak: baca ────────────────────────────────────────

async fn petak_rows(s: &AppState) -> Result<Vec<Baris>, ApiError> {
    let mut p = Param::default();
    let (a, b) = (p.ikat_str(&format!("{PREFIX_PETAK}%")), p.ikat_str(LAYER_PETAK_LAMA));
    baris(
        s,
        &p,
        &format!("SELECT id, name, geojson, style FROM t_gis_layers WHERE name LIKE {a} OR name={b} ORDER BY id"),
    )
    .await
}

async fn petak_get(_u: AuthUser, State(s): State<AppState>) -> Hasil {
    let rows = petak_rows(&s).await?;
    if rows.is_empty() {
        return jawab(StatusCode::OK, json!({ "geojson": null, "petak_key": null, "count": 0, "layers": [] }));
    }

    let mut semua: Vec<Value> = Vec::new();
    let mut layers: Vec<Value> = Vec::new();
    for row in &rows {
        let gj = row.get("geojson").and_then(baca_json_teks).unwrap_or(Value::Null);
        let st = row
            .get("style")
            .and_then(|v| if v.is_null() { Some(json!({})) } else { baca_json_teks(v) })
            .unwrap_or(json!({}));
        let feats: Vec<Value> = gj.get("features").and_then(Value::as_array).cloned().unwrap_or_default();
        let kunci = |k: &str| st.get(k).and_then(Value::as_str).map(String::from);
        let (pk, lk, bk) = (kunci("petak_key"), kunci("luas_key"), kunci("blok_key"));
        let nama = row.get("name").and_then(Value::as_str).unwrap_or("").to_string();
        let src = if truthy(st.get("src")) {
            st.get("src").map(str_py).unwrap_or_default()
        } else {
            nama.strip_prefix(PREFIX_PETAK).map(String::from).unwrap_or(nama.clone())
        };

        let mut fieldset: std::collections::BTreeSet<String> = Default::default();
        let mut feats_out = Vec::with_capacity(feats.len());
        for mut f in feats {
            // Python: `p = f.get("properties") or {}` — properti kosong/hilang tidak disimpan kembali.
            let asal = f.get("properties").filter(|v| truthy(Some(*v))).cloned();
            let mut p: Map<String, Value> = asal.as_ref().and_then(|v| v.as_object().cloned()).unwrap_or_default();
            if !p.contains_key("_petak") {
                if let Some(k) = &pk {
                    p.insert("_petak".into(), p.get(k).cloned().unwrap_or(Value::Null));
                }
            }
            if !p.contains_key("_luas") {
                if let Some(k) = &lk {
                    p.insert("_luas".into(), p.get(k).cloned().unwrap_or(Value::Null));
                }
            }
            if !p.contains_key("_blok") {
                if let Some(k) = &bk {
                    p.insert("_blok".into(), p.get(k).cloned().unwrap_or(Value::Null));
                }
            }
            if !p.contains_key("_src") {
                p.insert("_src".into(), json!(src));
            }
            for k in p.keys() {
                if !k.starts_with('_') {
                    fieldset.insert(k.clone());
                }
            }
            if let Some(o) = f.as_object_mut() {
                if asal.is_some() {
                    o.insert("properties".into(), Value::Object(p));
                }
            }
            feats_out.push(f);
        }
        let n = feats_out.len();
        semua.extend(feats_out);
        layers.push(json!({
            "id": row.get("id").cloned().unwrap_or(Value::Null),
            "name": src,
            "count": n,
            "petak_key": pk,
            "luas_key": lk,
            "blok_key": bk,
            "fields": fieldset.into_iter().collect::<Vec<_>>(),
        }));
    }

    let total = semua.len();
    jawab(
        StatusCode::OK,
        json!({
            "geojson": { "type": "FeatureCollection", "features": semua },
            "petak_key": "_petak",
            "luas_key": "_luas",
            "count": total,
            "layers": layers,
        }),
    )
}

// ── batas petak: proyeksi & normalisasi ──────────────────────

/// Inverse Web Mercator (EPSG:3857/102100) → [lng, lat] WGS84.
fn merc_inv(x: f64, y: f64) -> [f64; 2] {
    const R: f64 = 6378137.0;
    let lng = (x / R) * (180.0 / PI);
    let lat = (2.0 * (y / R).exp().atan() - PI / 2.0) * (180.0 / PI);
    [round_py(lng, 7), round_py(lat, 7)]
}

/// Inverse UTM (WGS84) → [lng, lat]. `zone` 1–60, `south` = belahan selatan.
fn utm_inv(easting: f64, northing: f64, zone: i64, south: bool) -> [f64; 2] {
    let a: f64 = 6378137.0;
    let f: f64 = 1.0 / 298.257223563;
    let e2: f64 = f * (2.0 - f);
    let k0 = 0.9996;
    let x = easting - 500000.0;
    let y = northing - if south { 10000000.0 } else { 0.0 };
    let m = y / k0;
    let mu = m / (a * (1.0 - e2 / 4.0 - 3.0 * e2.powf(2.0) / 64.0 - 5.0 * e2.powf(3.0) / 256.0));
    let e1 = (1.0 - (1.0 - e2).sqrt()) / (1.0 + (1.0 - e2).sqrt());
    let fp = mu
        + (3.0 * e1 / 2.0 - 27.0 * e1.powf(3.0) / 32.0) * (2.0 * mu).sin()
        + (21.0 * e1.powf(2.0) / 16.0 - 55.0 * e1.powf(4.0) / 32.0) * (4.0 * mu).sin()
        + (151.0 * e1.powf(3.0) / 96.0) * (6.0 * mu).sin()
        + (1097.0 * e1.powf(4.0) / 512.0) * (8.0 * mu).sin();
    let e2p = e2 / (1.0 - e2);
    let c1 = e2p * fp.cos().powf(2.0);
    let t1 = fp.tan().powf(2.0);
    let r1 = a * (1.0 - e2) / (1.0 - e2 * fp.sin().powf(2.0)).powf(1.5);
    let n1 = a / (1.0 - e2 * fp.sin().powf(2.0)).sqrt();
    let d = x / (n1 * k0);
    let lat = fp
        - (n1 * fp.tan() / r1)
            * (d.powf(2.0) / 2.0
                - (5.0 + 3.0 * t1 + 10.0 * c1 - 4.0 * c1.powf(2.0) - 9.0 * e2p) * d.powf(4.0) / 24.0
                + (61.0 + 90.0 * t1 + 298.0 * c1 + 45.0 * t1.powf(2.0) - 252.0 * e2p - 3.0 * c1.powf(2.0)) * d.powf(6.0) / 720.0);
    let lon0 = ((zone - 1) * 6 - 180 + 3) as f64 * (PI / 180.0);
    let lon = lon0
        + (d - (1.0 + 2.0 * t1 + c1) * d.powf(3.0) / 6.0
            + (5.0 - 2.0 * c1 + 28.0 * t1 - 3.0 * c1.powf(2.0) + 8.0 * e2p + 24.0 * t1.powf(2.0)) * d.powf(5.0) / 120.0)
            / fp.cos();
    [round_py(lon * (180.0 / PI), 7), round_py(lat * (180.0 / PI), 7)]
}

#[derive(Clone, Copy)]
enum Proyeksi {
    Auto,
    Wgs,
    Merc,
    Utm(i64, bool),
}

fn proyeksi_dari(crs: &str) -> Proyeksi {
    let c = crs.trim().to_lowercase();
    if c.is_empty() || c == "auto" {
        return Proyeksi::Auto;
    }
    if matches!(c.as_str(), "4326" | "geographic" | "wgs84") {
        return Proyeksi::Wgs;
    }
    if matches!(c.as_str(), "3857" | "web_mercator" | "webmercator" | "mercator") {
        return Proyeksi::Merc;
    }
    // ^utm[ _-]?(\d{1,2})\s*([ns])$
    if let Some(sisa) = c.strip_prefix("utm") {
        let sisa = sisa.strip_prefix([' ', '_', '-']).unwrap_or(sisa);
        if let Some(huruf) = sisa.chars().last().filter(|h| *h == 'n' || *h == 's') {
            let depan = sisa[..sisa.len() - 1].trim_end();
            let digit: String = depan.chars().rev().take_while(|ch| ch.is_ascii_digit()).collect();
            let digit: String = digit.chars().rev().collect();
            if (1..=2).contains(&digit.len()) && depan[..depan.len() - digit.len()].is_empty() {
                return Proyeksi::Utm(digit.parse().unwrap_or(0), huruf == 's');
            }
        }
    }
    Proyeksi::Wgs
}

fn proyeksikan(p: Proyeksi, x: f64, y: f64) -> [f64; 2] {
    match p {
        Proyeksi::Merc => merc_inv(x, y),
        Proyeksi::Utm(z, s) => utm_inv(x, y, z, s),
        _ => [x, y],
    }
}

/// Koordinat pertama (x, y) dari bentuk bersarang.
fn xy_pertama(v: &Value) -> Option<(f64, f64)> {
    let mut cur = v;
    while let Some(a) = cur.as_array() {
        if a.is_empty() {
            return None;
        }
        if a[0].is_number() {
            break;
        }
        cur = &a[0];
    }
    let a = cur.as_array()?;
    if a.len() < 2 {
        return None;
    }
    Some((a[0].as_f64()?, a[1].as_f64()?))
}

/// Terapkan `p` ke semua koordinat (bersarang). Pasangan angka diganti `[x', y']`.
fn ubah_koordinat(v: &mut Value, p: Proyeksi) {
    let Some(a) = v.as_array_mut() else { return };
    if a.first().map(Value::is_number).unwrap_or(false) {
        if let (Some(x), Some(y)) = (a.first().and_then(Value::as_f64), a.get(1).and_then(Value::as_f64)) {
            let [nx, ny] = proyeksikan(p, x, y);
            *v = json!([nx, ny]);
        }
        return;
    }
    for c in a.iter_mut() {
        ubah_koordinat(c, p);
    }
}

/// `_apply_crs`: reproyeksi seluruh fitur ke WGS84. Kembalikan nama CRS yang dipakai, atau `None`.
fn terapkan_crs(fc: &mut Value, crs: &str) -> Option<String> {
    let mut p = proyeksi_dari(crs);
    let mut nama = crs.to_string();
    if let Proyeksi::Auto = p {
        let mut xy = None;
        for f in fc["features"].as_array().into_iter().flatten() {
            xy = f.get("geometry").and_then(|g| g.get("coordinates")).and_then(xy_pertama);
            if xy.is_some() {
                break;
            }
        }
        match xy {
            Some((x, y)) if x.abs() > 180.0 || y.abs() > 90.0 => {
                p = Proyeksi::Merc;
                nama = "web_mercator".into();
            }
            _ => return None,
        }
    }
    if let Proyeksi::Wgs = p {
        return Some("wgs84".into());
    }
    for f in fc["features"].as_array_mut().into_iter().flatten() {
        if let Some(c) = f.get_mut("geometry").and_then(|g| g.get_mut("coordinates")) {
            ubah_koordinat(c, p);
        }
    }
    Some(nama)
}

/// `_esri_feature_to_geojson`.
fn esri_ke_geojson(f: &Value) -> Value {
    let g = f.get("geometry").cloned().unwrap_or(json!({}));
    let props = atau(f.get("attributes"), f.get("properties")).cloned().unwrap_or(json!({}));
    let geom = if let Some(r) = g.get("rings") {
        json!({ "type": "Polygon", "coordinates": r })
    } else if let Some(p) = g.get("paths").and_then(Value::as_array) {
        if p.len() == 1 {
            json!({ "type": "LineString", "coordinates": p[0] })
        } else {
            json!({ "type": "MultiLineString", "coordinates": p })
        }
    } else if let (Some(x), Some(y)) = (g.get("x"), g.get("y")) {
        json!({ "type": "Point", "coordinates": [x, y] })
    } else {
        Value::Null
    };
    json!({ "type": "Feature", "properties": props, "geometry": geom })
}

fn fc_dari_fitur(fitur: Vec<Value>) -> Value {
    json!({ "type": "FeatureCollection", "features": fitur })
}

/// `_normalize_fc`: GeoJSON / Esri JSON / list → FeatureCollection. `None` = tak dikenali.
fn normalisasi_fc(gj: Value) -> Option<Value> {
    let gj = match gj {
        Value::Array(a) => fc_dari_fitur(a),
        v => v,
    };
    let o = gj.as_object()?;
    let fitur0 = o.get("features").and_then(Value::as_array).and_then(|a| a.first().cloned());
    let is_esri = o.contains_key("geometryType")
        || fitur0.as_ref().map(|f| {
            f.get("attributes").is_some()
                || f.get("geometry")
                    .and_then(Value::as_object)
                    .map(|g| g.contains_key("rings") || g.contains_key("paths") || g.contains_key("x"))
                    .unwrap_or(false)
        }).unwrap_or(false);
    if is_esri {
        let feats = o.get("features").and_then(Value::as_array).cloned().unwrap_or_default();
        let hasil: Vec<Value> = feats.iter().map(esri_ke_geojson).filter(|f| truthy(f.get("geometry"))).collect();
        return Some(fc_dari_fitur(hasil));
    }
    match o.get("type").and_then(Value::as_str) {
        Some("FeatureCollection") => Some(gj),
        Some("Feature") => Some(fc_dari_fitur(vec![gj])),
        Some("Polygon" | "MultiPolygon" | "LineString" | "MultiLineString" | "Point" | "MultiPoint") => {
            Some(fc_dari_fitur(vec![json!({ "type": "Feature", "properties": {}, "geometry": gj })]))
        }
        Some("GeometryCollection") => {
            let g = o.get("geometries").and_then(Value::as_array).cloned().unwrap_or_default();
            Some(fc_dari_fitur(
                g.into_iter().map(|x| json!({ "type": "Feature", "properties": {}, "geometry": x })).collect(),
            ))
        }
        _ => None,
    }
}

/// `fc["features"] = [f for f in fc["features"] if f.get("geometry")]`. `Err` = bukan daftar.
fn saring_geometri(fc: &mut Value) -> Result<(), ()> {
    let fitur = fc.get_mut("features").and_then(Value::as_array_mut).ok_or(())?;
    fitur.retain(|f| truthy(f.get("geometry")));
    Ok(())
}

fn jumlah_fitur(fc: &Value) -> usize {
    fc.get("features").and_then(Value::as_array).map(Vec::len).unwrap_or(0)
}

/// `_detect_petak_luas` → (kunci petak, kunci luas).
fn deteksi_petak_luas(props0: &Map<String, Value>, req_petak: &str, req_luas: &str) -> (Option<String>, Option<String>) {
    let pl: HashMap<String, String> = props0.keys().map(|k| (k.to_lowercase(), k.clone())).collect();
    let mut petak = if props0.contains_key(req_petak) { Some(req_petak.to_string()) } else { None };
    if petak.is_none() {
        petak = KANDIDAT_PETAK.iter().find_map(|c| pl.get(*c).cloned());
        // Python: kunci pertama dokumen (urutan sisipan JSON) — di sini urutan alfabetis (Map BTreeMap).
        if petak.is_none() {
            petak = props0.keys().next().cloned();
        }
    }
    let mut luas = if props0.contains_key(req_luas) { Some(req_luas.to_string()) } else { None };
    if luas.is_none() {
        luas = KANDIDAT_LUAS.iter().find_map(|c| pl.get(*c).cloned());
    }
    (petak, luas)
}

// ── batas petak: unggah / hapus ──────────────────────────────

fn gagal_baca() -> ApiError {
    ApiError::new(StatusCode::BAD_REQUEST, "Berkas bukan JSON valid (cek format / encoding)")
}

fn nonkosong(v: Option<&String>) -> Option<&str> {
    v.map(String::as_str).filter(|s| !s.is_empty())
}

async fn petak_unggah(u: AuthUser, State(s): State<AppState>, req: Request) -> Hasil {
    u.butuh_role("admin")?;
    let uid: i64 = u.0.sub.parse().map_err(|_| galat_500())?;

    let multipart = req
        .headers()
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .map(|c| c.starts_with("multipart/form-data"))
        .unwrap_or(false);

    let mut form: HashMap<String, String> = HashMap::new();
    let mut berkas: Vec<(Option<String>, Vec<u8>)> = Vec::new();
    let mut badan_mentah: Vec<u8> = Vec::new();
    if multipart {
        let mut mp = Multipart::from_request(req, &s).await.map_err(|_| gagal_baca())?;
        while let Some(f) = mp.next_field().await.map_err(|_| gagal_baca())? {
            let nama = f.name().unwrap_or("").to_string();
            let nama_file = f.file_name().map(String::from);
            if nama == "file" && nama_file.is_some() {
                berkas.push((nama_file, f.bytes().await.map_err(|_| gagal_baca())?.to_vec()));
            } else {
                form.insert(nama, f.text().await.map_err(|_| gagal_baca())?);
            }
        }
    } else {
        badan_mentah = to_bytes(req.into_body(), 50 * 1024 * 1024).await.map_err(|_| gagal_baca())?.to_vec();
    }

    // `request.form.get(...) or default` — kosong = default.
    let crs_form = nonkosong(form.get("crs")).unwrap_or("auto").to_string();
    let mode = nonkosong(form.get("mode")).unwrap_or("append").to_string();
    let req_petak = form.get("petak_key").map(|x| x.trim().to_string()).unwrap_or_default();
    let req_luas = form.get("luas_key").map(|x| x.trim().to_string()).unwrap_or_default();
    let req_blok = form.get("blok_key").map(|x| x.trim().to_string()).unwrap_or_default();

    // (nama file, FeatureCollection)
    let mut parsed: Vec<(String, Value)> = Vec::new();
    let mut crs = crs_form;
    if !berkas.is_empty() {
        for (nama, bytes) in berkas {
            let teks_berkas = String::from_utf8(bytes).map_err(|_| gagal_baca())?;
            let teks_berkas = teks_berkas.strip_prefix('\u{feff}').unwrap_or(&teks_berkas).to_string();
            let v: Value = serde_json::from_str(&teks_berkas).map_err(|_| gagal_baca())?;
            if let Some(mut fc) = normalisasi_fc(v) {
                saring_geometri(&mut fc).map_err(|_| gagal_baca())?;
                if jumlah_fitur(&fc) > 0 {
                    parsed.push((nama.unwrap_or_else(|| "layer.geojson".into()), fc));
                }
            }
        }
    } else {
        // `request.get_json(silent=True) or {}`
        let body: Map<String, Value> = if multipart || badan_mentah.is_empty() {
            Map::new()
        } else {
            match serde_json::from_slice::<Value>(&badan_mentah).ok() {
                Some(Value::Object(o)) => o,
                Some(v) if truthy(Some(&v)) => return Err(gagal_baca()),
                _ => Map::new(),
            }
        };
        if let Some(c) = body.get("crs").filter(|v| truthy(Some(*v))) {
            crs = str_py(c);
        }
        let sumber = atau(body.get("geojson"), None).cloned().unwrap_or_else(|| Value::Object(body.clone()));
        if let Some(mut fc) = normalisasi_fc(sumber) {
            saring_geometri(&mut fc).map_err(|_| gagal_baca())?;
            if jumlah_fitur(&fc) > 0 {
                let nama = body.get("name").filter(|v| truthy(Some(*v))).map(str_py).unwrap_or_else(|| "layer.geojson".into());
                parsed.push((nama, fc));
            }
        }
    }

    if parsed.is_empty() {
        return galat(
            StatusCode::BAD_REQUEST,
            "Format tak dikenali. Pakai GeoJSON FeatureCollection atau Esri JSON (ArcGIS) dgn minimal 1 feature.",
        );
    }

    // hapus lama + sisip baru satu transaksi: gagal di tengah → peta lama tetap utuh
    let mut tx = db::transaksi(&s.pool, &u.uid()).await?;
    if mode == "replace" {
        let mut p = Param::default();
        let (a, b) = (p.ikat_str(&format!("{PREFIX_PETAK}%")), p.ikat_str(LAYER_PETAK_LAMA));
        db::jalankan(&mut *tx, p.kueri(&format!("DELETE FROM t_gis_layers WHERE name LIKE {a} OR name={b}"))).await?;
    }

    let mut added = 0usize;
    let mut reproj_any: Option<String> = None;
    let mut out_layers: Vec<Value> = Vec::new();
    for (fname, mut fc) in parsed {
        if let Some(r) = terapkan_crs(&mut fc, &crs) {
            if r != "wgs84" {
                reproj_any = Some(r);
            }
        }
        let props0 = fc["features"][0].get("properties").and_then(Value::as_object).cloned().unwrap_or_default();
        let (petak_key, luas_key) = deteksi_petak_luas(&props0, &req_petak, &req_luas);
        let pl: HashMap<String, String> = props0.keys().map(|k| (k.to_lowercase(), k.clone())).collect();
        let blok_key = if props0.contains_key(&req_blok) {
            Some(req_blok.clone())
        } else {
            KANDIDAT_BLOK.iter().find_map(|c| pl.get(*c).cloned())
        };

        let n = jumlah_fitur(&fc);
        if let Some(fitur) = fc.get_mut("features").and_then(Value::as_array_mut) {
            for f in fitur.iter_mut() {
                let Some(o) = f.as_object_mut() else { continue };
                let p = o.entry("properties").or_insert_with(|| json!({}));
                let Some(p) = p.as_object_mut() else { continue };
                p.insert("_src".into(), json!(fname));
                let ambil = |k: &Option<String>, p: &Map<String, Value>| k.as_ref().and_then(|k| p.get(k).cloned()).unwrap_or(Value::Null);
                let v = ambil(&petak_key, p);
                p.insert("_petak".into(), v);
                if luas_key.is_some() {
                    let v = ambil(&luas_key, p);
                    p.insert("_luas".into(), v);
                }
                if blok_key.is_some() {
                    let v = ambil(&blok_key, p);
                    p.insert("_blok".into(), v);
                }
            }
        }

        let lname = format!("{PREFIX_PETAK}{fname}");
        let mut p = Param::default();
        let nm = p.ikat_str(&lname);
        db::jalankan(&mut *tx, p.kueri(&format!("DELETE FROM t_gis_layers WHERE name={nm}"))).await?;
        let mut p = Param::default();
        let (vn, vg, vs, vu) = (
            p.ikat_str(&lname),
            p.ikat_str(&fc.to_string()),
            p.ikat_str(
                &json!({
                    "kind": "petak",
                    "petak_key": petak_key,
                    "luas_key": luas_key,
                    "blok_key": blok_key,
                    "src": fname,
                })
                .to_string(),
            ),
            p.ikat_str(&uid.to_string()),
        );
        db::jalankan(
            &mut *tx,
            p.kueri(&format!(
                "INSERT INTO t_gis_layers (name, geojson, style, created_by) VALUES ({vn}, {vg}, {vs}::jsonb, {vu}::int)"
            )),
        )
        .await?;
        added += n;
        out_layers.push(json!({
            "name": fname,
            "count": n,
            "petak_key": petak_key,
            "luas_key": luas_key,
            "blok_key": blok_key,
        }));
    }

    tx.commit().await.map_err(db::galat_db)?;

    let mut total = 0usize;
    for row in petak_rows(&s).await? {
        let gj = row.get("geojson").and_then(baca_json_teks).unwrap_or(Value::Null);
        total += jumlah_fitur(&gj);
    }
    jawab(
        StatusCode::OK,
        json!({
            "ok": true,
            "added": added,
            "count": total,
            "reprojected": reproj_any,
            "mode": mode,
            "layers": out_layers,
        }),
    )
}

async fn petak_hapus_semua(u: AuthUser, State(s): State<AppState>) -> Hasil {
    u.butuh_role("admin")?;
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    let mut p = Param::default();
    let (a, b) = (p.ikat_str(&format!("{PREFIX_PETAK}%")), p.ikat_str(LAYER_PETAK_LAMA));
    db::jalankan(&mut c, p.kueri(&format!("DELETE FROM t_gis_layers WHERE name LIKE {a} OR name={b}"))).await?;
    jawab(StatusCode::OK, json!({ "ok": true }))
}

async fn petak_hapus_satu(u: AuthUser, State(s): State<AppState>, Path(id): Path<i64>) -> Hasil {
    u.butuh_role("admin")?;
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    let mut p = Param::default();
    let i = p.ikat_str(&id.to_string());
    let (a, b) = (p.ikat_str(&format!("{PREFIX_PETAK}%")), p.ikat_str(LAYER_PETAK_LAMA));
    let n = db::jalankan(
        &mut c,
        p.kueri(&format!("DELETE FROM t_gis_layers WHERE id={i}::int AND (name LIKE {a} OR name={b})")),
    )
    .await?;
    if n == 0 {
        return galat(StatusCode::NOT_FOUND, "Layer tak ditemukan");
    }
    jawab(StatusCode::OK, json!({ "ok": true }))
}

// ── monitoring per petak ─────────────────────────────────────

fn norm_petak(s: &str) -> String {
    s.trim().to_uppercase().replace(' ', "")
}

/// Filter tahun seperti `_yr` Python: `tahun` 0/kosong = tanpa filter.
fn filter_tahun(p: &mut Param, kol: &str, tahun: Option<i64>) -> String {
    match tahun.filter(|t| *t != 0) {
        Some(t) => format!(" AND EXTRACT(YEAR FROM {kol})={}::int", p.ikat_str(&t.to_string())),
        None => String::new(),
    }
}

async fn monitoring(_u: AuthUser, State(s): State<AppState>, Query(a): Q) -> Hasil {
    let tahun_arg = arg(&a, "tahun");
    let tahun: Option<i64> = if tahun_arg.is_empty() {
        None
    } else {
        Some(tahun_arg.trim().parse().map_err(|_| galat_500())?)
    };

    let mut p1 = Param::default();
    let y1 = filter_tahun(&mut p1, "tanggal_pengukuran", tahun);
    let ukur = baris(
        &s,
        &p1,
        &format!(
            "SELECT COALESCE(kode_blok,'-') AS kode_blok, COALESCE(petak,'-') AS petak,
                    ROUND(SUM(volume_m3)::numeric,2)::float AS vol, COUNT(*)::int AS btg
             FROM t_lhc_pengukuran WHERE petak IS NOT NULL{y1} GROUP BY 1,2"
        ),
    )
    .await?;

    let mut p2 = Param::default();
    let y2 = filter_tahun(&mut p2, "tanggal_lhp", tahun);
    let lhp = baris(
        &s,
        &p2,
        &format!(
            "SELECT COALESCE(kode_blok,'-') AS kode_blok, COALESCE(petak,'-') AS petak,
                    ROUND(SUM(volume_m3)::numeric,2)::float AS vol, COUNT(*)::int AS btg
             FROM t_lhp_batang WHERE petak IS NOT NULL{y2} GROUP BY 1,2"
        ),
    )
    .await?;

    // Penjualan per petak: batang + potongan bucking → petak dari batang induk.
    let mut p3 = Param::default();
    let y3 = filter_tahun(&mut p3, "p.tanggal_skshhk", tahun);
    let y4 = filter_tahun(&mut p3, "p.tanggal_skshhk", tahun);
    let jual = baris(
        &s,
        &p3,
        &format!(
            "WITH j AS (
                SELECT l.petak AS petak, l.kode_blok AS kode_blok, p.volume_jual AS vol
                FROM t_penjualan p JOIN t_lhp_batang l ON l.id_kayu = p.id_kayu
                WHERE p.is_bucking = FALSE AND l.petak IS NOT NULL{y3}
                UNION ALL
                SELECT l.petak, l.kode_blok, p.volume_jual
                FROM t_penjualan p JOIN t_bucking b ON b.id_potongan = p.id_kayu
                     JOIN t_lhp_batang l ON l.id_kayu = b.id_batang_induk
                WHERE p.is_bucking = TRUE AND l.petak IS NOT NULL{y4}
            )
            SELECT COALESCE(kode_blok,'-') AS kode_blok, COALESCE(petak,'-') AS petak,
                   ROUND(SUM(vol)::numeric,2)::float AS vol, COUNT(*)::int AS btg
            FROM j GROUP BY 1,2"
        ),
    )
    .await?;

    let mut out: BTreeMap<String, Map<String, Value>> = BTreeMap::new();
    for (rows, pref) in [(&ukur, "ukur"), (&lhp, "lhp"), (&jual, "jual")] {
        for r in rows {
            let petak = teks(r.get("petak")).unwrap_or_default();
            let kode = teks(r.get("kode_blok")).unwrap_or_default();
            let k = norm_petak(&petak);
            let o = out.entry(k).or_insert_with(|| {
                let mut m = Map::new();
                m.insert("petak".into(), json!(petak));
                m.insert("kode_blok".into(), json!(kode));
                for kk in ["ukur", "lhp", "jual"] {
                    m.insert(format!("{kk}_vol"), json!(0.0));
                    m.insert(format!("{kk}_btg"), json!(0));
                }
                m
            });
            let vol = r.get("vol").and_then(Value::as_f64).unwrap_or(0.0);
            let btg = r.get("btg").and_then(Value::as_i64).unwrap_or(0);
            o.insert(format!("{pref}_vol"), json!(vol));
            o.insert(format!("{pref}_btg"), json!(btg));
            let kb = o.get("kode_blok").and_then(Value::as_str).unwrap_or("").to_string();
            if kb.is_empty() || kb == "-" {
                o.insert("kode_blok".into(), json!(kode));
            }
        }
    }

    let tahun_out = tahun.map(|t| json!(t)).unwrap_or(Value::Null);
    jawab(StatusCode::OK, json!({ "tahun": tahun_out, "petak": out }))
}
