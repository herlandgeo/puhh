//! `/api/customer/*` — padanan `routes/customer.py`, bagian BACA.
//! Bagian tulis ada di `customer_tulis.rs`.
//!
//! `rekap_po` dan `po-alerts` di Flask menjalankan 1–2 kueri per PO berurutan; di sini kueri
//! per PO dijalankan serentak. Perhitungan tahap harga meniru `nominal_penjualan_service`
//! (`susun_tahap_berlabel`, `alokasi_berurutan`) apa adanya, termasuk urutan penjumlahan float.

use crate::auth::AppState;
use crate::dashboard::round_py;
use crate::db::{self, Baris};
use crate::guard::{ApiError, AuthUser};
use axum::{
    extract::{Path, Query, State},
    http::StatusCode,
    routing::get,
    Json, Router,
};
use chrono::NaiveDate;
use serde_json::{json, Map, Value};
use std::collections::HashMap;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/customer", get(list_customer))
        .route("/api/customer/dropdown", get(dropdown))
        .route("/api/customer/po-alerts", get(po_alerts))
        .route("/api/customer/blok-list", get(blok_list))
        .route("/api/customer/{id}", get(detail_customer))
        .route("/api/customer/{id}/rekap_po", get(rekap_po))
        .route("/api/customer/{id}/po", get(list_po))
        .route("/api/customer/{id}/po/{po}/blok", get(list_po_blok))
        .route("/api/customer/{id}/po/{po}/perpanjangan", get(list_perpanjangan))
        .route("/api/customer/{id}/lokasi", get(list_lokasi))
}

type Hasil = Result<Json<Value>, ApiError>;
type Q = Query<HashMap<String, String>>;

// ── pembantu angka & tanggal ───────────────────────────────

/// NUMERIC/angka → Some(float); NULL → None.
pub fn opt(v: &Value) -> Option<f64> {
    match v {
        Value::Number(n) => n.as_f64(),
        Value::String(s) => s.parse().ok(),
        _ => None,
    }
}
/// `float(x or 0)`.
pub fn f0(v: &Value) -> f64 {
    opt(v).unwrap_or(0.0)
}
/// `float(x) if x else None` (Decimal 0 dianggap kosong).
pub fn f_atau_none(v: &Value) -> Option<f64> {
    opt(v).filter(|x| *x != 0.0)
}
/// Tanggal dari JSON ala Flask (`http_date`) → NaiveDate.
pub fn tanggal(v: &Value) -> Option<NaiveDate> {
    let s = v.as_str()?;
    chrono::NaiveDateTime::parse_from_str(s, "%a, %d %b %Y %H:%M:%S GMT").ok().map(|t| t.date())
}
/// `str(date)` → "YYYY-MM-DD".
fn tanggal_str(v: &Value) -> Value {
    tanggal(v).map(|d| json!(d.format("%Y-%m-%d").to_string())).unwrap_or(Value::Null)
}
fn tidak_ada(msg: &str) -> ApiError {
    ApiError::new(StatusCode::NOT_FOUND, msg)
}

// ── daftar & detail ────────────────────────────────────────

async fn list_customer(_u: AuthUser, State(s): State<AppState>, Query(a): Q) -> Hasil {
    let cari = a.get("q").map(|v| v.trim().to_string()).unwrap_or_default();
    let status = a.get("status").cloned().unwrap_or_else(|| "Aktif".into());
    let mut p = db::Param::default();
    let mut w = Vec::new();
    if !cari.is_empty() {
        let pola = format!("%{cari}%");
        let (x, y) = (p.ikat_str(&pola), p.ikat_str(&pola));
        w.push(format!("(nama_customer ILIKE {x} OR kode_customer ILIKE {y})"));
    }
    if !status.is_empty() && status != "semua" {
        w.push(format!("status={}", p.ikat_str(&status)));
    }
    let w = if w.is_empty() { String::new() } else { format!("WHERE {}", w.join(" AND ")) };
    let sql = format!("SELECT * FROM m_customer {w} ORDER BY nama_customer");
    Ok(Json(db::daftar(&s.pool, p.kueri(&sql)).await?))
}

async fn detail_customer(_u: AuthUser, State(s): State<AppState>, Path(id): Path<i32>) -> Hasil {
    let mut c = s.pool.acquire().await.map_err(db::galat_db)?;
    match db::satu(&mut c, sqlx::query("SELECT * FROM m_customer WHERE id=$1").bind(id)).await? {
        Some(r) => Ok(Json(Value::Object(r))),
        None => Err(tidak_ada("Tidak ditemukan")),
    }
}

async fn list_po(_u: AuthUser, State(s): State<AppState>, Path(id): Path<i32>) -> Hasil {
    let q = sqlx::query("SELECT * FROM m_customer_po WHERE id_customer=$1 ORDER BY created_at").bind(id);
    Ok(Json(db::daftar(&s.pool, q).await?))
}

pub const SQL_LIST_BLOK: &str = "
    SELECT b.id, b.id_po, b.kode_blok, m.nama_blok, b.volume_meranti_m3, b.volume_rc_m3, b.volume_ki_m3,
           b.harga_meranti_rp, b.harga_rc_rp, b.harga_ki_rp, b.keterangan
    FROM m_customer_po_blok b LEFT JOIN m_blok_rkt m ON m.kode_blok = b.kode_blok
    WHERE {kondisi} ORDER BY b.id_po, b.id";

pub const SQL_BLOK_PP: &str = "
    SELECT b.id, b.id_perpanjangan, b.kode_blok, m.nama_blok,
           b.volume_meranti_m3, b.volume_rc_m3, b.volume_ki_m3,
           b.harga_meranti_rp, b.harga_rc_rp, b.harga_ki_rp, b.keterangan
    FROM m_customer_perpanjangan_blok b LEFT JOIN m_blok_rkt m ON m.kode_blok = b.kode_blok
    WHERE {kondisi} ORDER BY b.id_perpanjangan, b.id";

pub async fn po_milik(c: &mut sqlx::PgConnection, id: i32, po: i32) -> Result<bool, ApiError> {
    Ok(db::satu(c, sqlx::query("SELECT 1 FROM m_customer_po WHERE id=$1 AND id_customer=$2").bind(po).bind(id))
        .await?
        .is_some())
}

pub async fn blok_po(c: &mut sqlx::PgConnection, po: i32) -> Result<Vec<Baris>, ApiError> {
    db::semua_di(c, sqlx::query(&SQL_LIST_BLOK.replace("{kondisi}", "b.id_po=$1")).bind(po)).await
}

async fn list_po_blok(_u: AuthUser, State(s): State<AppState>, Path((id, po)): Path<(i32, i32)>) -> Hasil {
    let mut c = s.pool.acquire().await.map_err(db::galat_db)?;
    if !po_milik(&mut c, id, po).await? {
        return Err(tidak_ada("PO tidak ditemukan"));
    }
    Ok(Json(json!(blok_po(&mut c, po).await?)))
}

/// `_blok_perpanjangan`: {id_perpanjangan: [baris blok]} dalam satu kueri.
pub async fn blok_perpanjangan(c: &mut sqlx::PgConnection, ids: &[i32]) -> Result<HashMap<i64, Vec<Value>>, ApiError> {
    let mut hasil: HashMap<i64, Vec<Value>> = ids.iter().map(|i| (*i as i64, Vec::new())).collect();
    if !ids.is_empty() {
        let q = SQL_BLOK_PP.replace("{kondisi}", "b.id_perpanjangan = ANY($1)");
        for b in db::semua_di(c, sqlx::query(&q).bind(ids.to_vec())).await? {
            let k = b["id_perpanjangan"].as_i64().unwrap_or(0);
            hasil.entry(k).or_default().push(Value::Object(b));
        }
    }
    Ok(hasil)
}

async fn list_perpanjangan(_u: AuthUser, State(s): State<AppState>, Path((_id, po)): Path<(i32, i32)>) -> Hasil {
    let mut c = s.pool.acquire().await.map_err(db::galat_db)?;
    let rows = db::semua_di(
        &mut c,
        sqlx::query(&format!(
            "SELECT pp.*, ({mm})::float8 AS mutasi_meranti, ({mr})::float8 AS mutasi_rc
               FROM m_customer_perpanjangan pp WHERE pp.id_po=$1 ORDER BY pp.tgl_berakhir DESC NULLS LAST, pp.id DESC",
            mm = mutasi_tahap("Meranti", "pp.id_po", "pp.id"),
            mr = mutasi_tahap("RC", "pp.id_po", "pp.id"),
        ))
        .bind(po),
    )
    .await?;
    let ids: Vec<i32> = rows.iter().filter_map(|r| r["id"].as_i64()).map(|i| i as i32).collect();
    let mut peta = blok_perpanjangan(&mut c, &ids).await?;
    let out: Vec<Value> = rows
        .into_iter()
        .map(|mut r| {
            let k = r["id"].as_i64().unwrap_or(0);
            r.insert("blok".into(), Value::Array(peta.remove(&k).unwrap_or_default()));
            Value::Object(r)
        })
        .collect();
    Ok(Json(Value::Array(out)))
}

async fn list_lokasi(_u: AuthUser, State(s): State<AppState>, Path(id): Path<i32>) -> Hasil {
    let q = sqlx::query("SELECT * FROM m_customer_lokasi WHERE id_customer=$1 ORDER BY jenis, urutan, id").bind(id);
    Ok(Json(db::daftar(&s.pool, q).await?))
}

async fn dropdown(_u: AuthUser, State(s): State<AppState>) -> Hasil {
    let q = sqlx::query(
        "SELECT c.id AS value, c.nama_customer AS label, c.kode_customer, c.no_iui, c.no_kontrak, c.no_po, c.alamat,
            COALESCE(
                json_agg(
                    json_build_object('id', p.id, 'no', p.no_po_kontrak,
                                      'tgl_mulai', p.tgl_mulai, 'tgl_berakhir', p.tgl_berakhir,
                                      'status', p.status,
                                      -- blok kontrak (PO + perpanjangan): dipakai memilih PO bawaan per batang
                                      'blok', (SELECT COALESCE(json_agg(DISTINCT LOWER(TRIM(x.kode_blok))), '[]'::json)
                                               FROM (SELECT kode_blok FROM m_customer_po_blok WHERE id_po = p.id
                                                     UNION ALL
                                                     SELECT eb.kode_blok FROM m_customer_perpanjangan_blok eb
                                                     JOIN m_customer_perpanjangan pp ON pp.id = eb.id_perpanjangan
                                                     WHERE pp.id_po = p.id) x))
                    ORDER BY p.created_at
                ) FILTER (WHERE p.id IS NOT NULL),
                '[]'::json
            ) AS po_list,
            COALESCE(
                (SELECT json_agg(
                    json_build_object('id', l.id, 'jenis', l.jenis,
                                      'label', l.label, 'nilai', l.nilai,
                                      'urutan', l.urutan)
                    ORDER BY l.jenis, l.urutan, l.id
                ) FROM m_customer_lokasi l
                WHERE l.id_customer = c.id AND l.aktif = TRUE),
                '[]'::json
            ) AS lokasi_list
         FROM m_customer c
         LEFT JOIN m_customer_po p ON p.id_customer = c.id AND p.status = 'Aktif'
         WHERE c.status = 'Aktif'
         GROUP BY c.id
         ORDER BY c.nama_customer",
    );
    Ok(Json(db::daftar(&s.pool, q).await?))
}

// ── tahap harga (nominal_penjualan_service) ────────────────

/// Label tahap: kontrak awal atau id perpanjangan.
#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug)]
pub enum Label {
    Awal,
    Pp(i64),
}

/// (kapasitas|None, harga, label)
pub type Tahap = (Option<f64>, f64, Label);

pub struct Ext {
    pub id: i64,
    pub judul: Value,
    pub vol: [f64; 3],
    pub harga: [f64; 3],
}

/// `susun_tahap_berlabel` untuk satu kelompok (indeks k).
pub fn susun_tahap(k: usize, harga_po: f64, vol_awal: f64, harga_blok_awal: f64, ext: &[Ext]) -> Vec<Tahap> {
    let harga_awal = if harga_blok_awal != 0.0 { harga_blok_awal } else { harga_po };
    let tambahan: Vec<&Ext> = ext.iter().filter(|e| e.vol[k] > 0.0).collect();
    if tambahan.is_empty() {
        return vec![(None, harga_awal, Label::Awal)];
    }
    let mut t = Vec::new();
    if vol_awal > 0.0 {
        t.push((Some(vol_awal), harga_awal, Label::Awal));
    }
    for e in tambahan {
        t.push((Some(e.vol[k]), if e.harga[k] != 0.0 { e.harga[k] } else { harga_awal }, Label::Pp(e.id)));
    }
    t
}

/// `alokasi_berurutan`: pecah `volume` yang dijual setelah `sebelum` ke tahap berurutan.
pub fn alokasi_berurutan(sebelum: f64, volume: f64, tahap: &[Tahap]) -> Vec<(Label, f64, f64)> {
    if volume <= 0.0 || tahap.is_empty() {
        return Vec::new();
    }
    let (mulai, akhir) = (sebelum, sebelum + volume);
    let mut hasil = Vec::new();
    let mut bawah = 0.0f64;
    for (kap, harga, label) in tahap {
        let atas = match kap {
            None => f64::INFINITY,
            Some(k) => bawah + k,
        };
        let tumpang = akhir.min(atas) - mulai.max(bawah);
        if tumpang > 0.0 {
            hasil.push((*label, tumpang, tumpang * harga));
        }
        bawah = atas;
        if kap.is_none() {
            return hasil;
        }
    }
    let dari = mulai.max(bawah);
    if akhir > dari {
        let (_, harga, label) = tahap[tahap.len() - 1];
        hasil.push((label, akhir - dari, (akhir - dari) * harga));
    }
    hasil
}

const KEL: [(&str, &str); 3] = [("Meranti", "meranti"), ("RC", "rc"), ("KI", "ki")];

/// Rincian satu blok dalam rekap (gabungan PO + perpanjangan).
struct Blok {
    kode_blok: Value,
    nama_blok: Value,
    keterangan: Value,
    ada_di_po: bool,
    harga: [Value; 3], // harga_<k>_rp dari PO blok (None bila hanya di perpanjangan)
    awal: [f64; 3],
    tambah: [f64; 3],
    ext: Vec<Ext>,
}

fn kel_normal(v: &Value) -> &'static str {
    match v.as_str() {
        Some("Meranti") => "Meranti",
        Some("KI") => "KI",
        _ => "RC",
    }
}

fn pct(vol: f64, kontrak: Option<f64>) -> Option<f64> {
    match kontrak {
        Some(k) if k != 0.0 && vol != 0.0 => Some(round_py(vol / k * 100.0, 1)),
        _ => None,
    }
}

fn warn(p: Option<f64>, status: &Value) -> Value {
    if matches!(status.as_str(), Some("Nonaktif") | Some("Selesai")) {
        return json!("selesai");
    }
    match p {
        Some(x) if x >= 90.0 => json!("kritis"),
        Some(x) if x >= 75.0 => json!("hampir"),
        _ => Value::Null,
    }
}

/// `_pelacakan_tahap`: penjualan sebuah blok per tahap harga menurut tanggal.
fn pelacakan_tahap(b: &Blok, po: &Baris, jual: &HashMap<(String, String, &str), Vec<f64>>, kunci_po: &str) -> (Vec<Value>, f64) {
    let judul: HashMap<i64, &Value> = b.ext.iter().map(|e| (e.id, &e.judul)).collect();
    let mut daftar = Vec::new();
    let mut total = 0.0f64;
    let blok_l = b.kode_blok.as_str().unwrap_or("").to_lowercase();
    for (ki, (kel, k)) in KEL.iter().enumerate() {
        let ext: Vec<Ext> = b
            .ext
            .iter()
            .filter(|e| e.vol[ki] > 0.0)
            .map(|e| Ext { id: e.id, judul: e.judul.clone(), vol: e.vol, harga: e.harga })
            .collect();
        let awal_vol = b.awal[ki];
        let tahap = susun_tahap(ki, f0(&po[&format!("harga_{k}_rp")]), awal_vol, f0(&b.harga[ki]), &ext);
        let mut kumulatif = 0.0f64;
        let mut hasil: HashMap<Label, (f64, f64)> = HashMap::new();
        if let Some(vols) = jual.get(&(kunci_po.to_string(), blok_l.clone(), *kel)) {
            for vol in vols {
                for (label, v, n) in alokasi_berurutan(kumulatif, *vol, &tahap) {
                    let h = hasil.entry(label).or_insert((0.0, 0.0));
                    h.0 += v;
                    h.1 += n;
                }
                kumulatif += vol;
            }
        }
        for (kap, harga, label) in &tahap {
            let h = hasil.get(label).copied().unwrap_or((0.0, 0.0));
            let (kuota, nama) = match label {
                Label::Awal => (Some(awal_vol).filter(|v| *v != 0.0), "Kontrak awal".to_string()),
                Label::Pp(id) => {
                    let j = judul.get(id).and_then(|v| v.as_str()).filter(|s| !s.is_empty());
                    (*kap, format!("Perpanjangan: {}", j.map(String::from).unwrap_or_else(|| format!("#{id}"))))
                }
            };
            if kuota.is_none() && h.0 <= 0.0 {
                continue;
            }
            total += h.1;
            daftar.push(json!({
                "kelompok": kel, "label": nama,
                "id_perpanjangan": match label { Label::Awal => Value::Null, Label::Pp(id) => json!(id) },
                "harga": round_py(*harga, 2),
                "kuota": kuota.map(|q| round_py(q, 4)),
                "terjual": round_py(h.0, 2),
                "sisa": kuota.map(|q| round_py(q - h.0, 2)),
                "nominal": round_py(h.1, 2),
            }));
        }
    }
    (daftar, round_py(total, 2))
}

const JOIN_KELOMPOK: &str = "
    FROM t_penjualan p
    LEFT JOIN t_lhp_batang l  ON l.id_kayu=p.id_kayu AND p.is_bucking=FALSE
    LEFT JOIN t_bucking bk    ON bk.id_potongan=p.id_kayu AND p.is_bucking=TRUE
    LEFT JOIN t_lhp_batang lb ON lb.id_kayu=bk.id_batang_induk";

/// Volume bersih mutasi sisa kontrak (masuk − keluar, m³) ke PO berpaling `po` untuk satu kelompok
/// (`Meranti`/`RC`); mutasi yang dibatalkan tidak dihitung. Lihat `mutasi_kontrak.rs`.
/// Masuk dihitung pada `kelompok_tujuan` (lintas kelompok, NULL = sama), keluar pada `kelompok`.
pub fn mutasi_bersih(kelompok: &str) -> String {
    // asal & tujuan bisa PO yang sama (perpanjangan/kelompok berbeda): masuk dan keluar dihitung terpisah
    format!(
        "COALESCE((SELECT SUM(CASE WHEN m.id_po_tujuan = po.id AND COALESCE(m.kelompok_tujuan, m.kelompok) = '{kelompok}' THEN m.volume_m3 ELSE 0 END)
                          - SUM(CASE WHEN m.id_po_asal = po.id AND m.kelompok = '{kelompok}' THEN m.volume_m3 ELSE 0 END)
            FROM t_mutasi_kontrak m WHERE '{kelompok}' IN (m.kelompok, COALESCE(m.kelompok_tujuan, m.kelompok)) AND m.dibatalkan_pada IS NULL
              AND po.id IN (m.id_po_asal, m.id_po_tujuan)), 0)"
    )
}

/// Mutasi bersih satu TAHAP kontrak: `pp` = ekspresi id perpanjangan (`NULL` = kontrak awal) pada PO `po`.
/// Masuk = `id_pp_tujuan` tahap ini, keluar = `id_pp_asal` tahap ini. Jumlah semua tahap = `mutasi_bersih`.
pub fn mutasi_tahap(kelompok: &str, po: &str, pp: &str) -> String {
    format!(
        "COALESCE((SELECT SUM(CASE WHEN m.id_po_tujuan = {po} AND m.id_pp_tujuan IS NOT DISTINCT FROM {pp}
                                     AND COALESCE(m.kelompok_tujuan, m.kelompok) = '{kelompok}' THEN m.volume_m3 ELSE 0 END)
                          - SUM(CASE WHEN m.id_po_asal = {po} AND m.id_pp_asal IS NOT DISTINCT FROM {pp}
                                     AND m.kelompok = '{kelompok}' THEN m.volume_m3 ELSE 0 END)
            FROM t_mutasi_kontrak m WHERE '{kelompok}' IN (m.kelompok, COALESCE(m.kelompok_tujuan, m.kelompok)) AND m.dibatalkan_pada IS NULL
              AND {po} IN (m.id_po_asal, m.id_po_tujuan)), 0)"
    )
}

/// Tambahan volume sebuah perpanjangan (`pp`) ke kuota PO: volume kepala perpanjangan, atau jumlah blok yang
/// hanya ada di rincian perpanjangan bila lebih besar (kepala kosong tapi bloknya diisi). Blok itu bagian dari PO.
pub(crate) fn pp_tambah(k: &str) -> String {
    format!("GREATEST(COALESCE(pp.volume_{k}_m3,0), COALESCE((SELECT SUM(eb.volume_{k}_m3)
               FROM m_customer_perpanjangan_blok eb WHERE eb.id_perpanjangan = pp.id
                AND NOT EXISTS (SELECT 1 FROM m_customer_po_blok b WHERE b.id_po = pp.id_po
                                AND LOWER(TRIM(b.kode_blok)) = LOWER(TRIM(eb.kode_blok)))),0))")
}

async fn rekap_po(_u: AuthUser, State(s): State<AppState>, Path(id): Path<i32>) -> Hasil {
    Ok(Json(rekap_po_isi(&s, id).await?))
}

/// Isi `rekap_po` (juga dipakai `mutasi_kontrak` untuk menghitung sisa kontrak asal).
pub async fn rekap_po_isi(s: &AppState, id: i32) -> Result<Value, ApiError> {
    let pool = &s.pool;
    // Basis data jauh: seluruh kueri rekap dikirim dalam SATU perjalanan (`db::banyak`), serentak dengan
    // hitungan nominal dan realisasi olahan. Nama pembeli dibaca di SQL supaya tak perlu kueri lebih dulu.
    let nama = "(SELECT nama_customer FROM m_customer WHERE id=$1::int)";
    let sql_cust = "SELECT id, nama_customer FROM m_customer WHERE id=$1::int";
    // terjual (kayu bulat) & stapel per PO ikut di kueri PO (LATERAL), bukan dua kueri per PO
    let sql_pos = "SELECT po.id, po.no_po_kontrak,
               po.volume_meranti_m3 AS volume_meranti_awal,
               po.volume_rc_m3      AS volume_rc_awal,
               COALESCE(pv.tambah_meranti,0) AS tambah_meranti,
               COALESCE(pv.tambah_rc,0)      AS tambah_rc,
               {mm} AS mutasi_meranti, {mr} AS mutasi_rc,
               NULLIF(COALESCE(po.volume_meranti_m3,0) + COALESCE(pv.tambah_meranti,0) + {mm}, 0) AS volume_meranti_m3,
               NULLIF(COALESCE(po.volume_rc_m3,0) + COALESCE(pv.tambah_rc,0) + {mr}, 0)           AS volume_rc_m3,
               po.volume_stapel_meranti_m3, po.volume_stapel_rc_m3,
               po.harga_meranti_rp, po.harga_rc_rp, po.harga_ki_rp,
               po.tgl_mulai, po.tgl_berakhir, po.status, po.keterangan,
               (SELECT MAX(pp.tgl_berakhir) FROM m_customer_perpanjangan pp WHERE pp.id_po = po.id) AS tgl_perpanjangan,
               -- harga perpanjangan terakhir yang diisi (to_jsonb: tetap jalan di DB yang belum punya kolom harga)
               (SELECT (to_jsonb(pp)->>'harga_meranti_rp')::numeric FROM m_customer_perpanjangan pp WHERE pp.id_po = po.id
                   AND (to_jsonb(pp)->>'harga_meranti_rp')::numeric > 0 ORDER BY pp.id DESC LIMIT 1) AS harga_pp_meranti,
               (SELECT (to_jsonb(pp)->>'harga_rc_rp')::numeric FROM m_customer_perpanjangan pp WHERE pp.id_po = po.id
                   AND (to_jsonb(pp)->>'harga_rc_rp')::numeric > 0 ORDER BY pp.id DESC LIMIT 1) AS harga_pp_rc,
               sold.jml_skshhk, sold.batang, sold.volume_meranti, sold.volume_rc,
               stp.volume_stapel_meranti, stp.volume_stapel_rc, stp.volume_stapel
        FROM m_customer_po po
        LEFT JOIN (SELECT pp.id_po, SUM({tm}) AS tambah_meranti, SUM({tr}) AS tambah_rc
                   FROM m_customer_perpanjangan pp GROUP BY pp.id_po) pv ON pv.id_po = po.id
        LEFT JOIN LATERAL (
            SELECT COUNT(DISTINCT p.no_skshhk) AS jml_skshhk, COUNT(*) AS batang,
                   ROUND(COALESCE(SUM(p.volume_jual) FILTER(
                       WHERE COALESCE(lb.kelompok_jenis,l.kelompok_jenis)='Meranti'),0)::numeric, 2) AS volume_meranti,
                   ROUND(COALESCE(SUM(p.volume_jual) FILTER(
                       WHERE COALESCE(lb.kelompok_jenis,l.kelompok_jenis)='RC'),0)::numeric, 2)      AS volume_rc
            {JOIN_KELOMPOK}
            WHERE (p.id_customer = $1::int OR LOWER(TRIM(p.pembeli)) = LOWER(TRIM({nama})))
              AND LOWER(TRIM(p.po_perjanjian)) = LOWER(TRIM(po.no_po_kontrak))) sold ON TRUE
        LEFT JOIN LATERAL (
            SELECT ROUND(COALESCE(SUM(ps.volume) FILTER(WHERE ps.jenis ILIKE '%meranti%'),0)::numeric, 2) AS volume_stapel_meranti,
                   ROUND(COALESCE(SUM(ps.volume) FILTER(WHERE ps.jenis NOT ILIKE '%meranti%'),0)::numeric, 2) AS volume_stapel_rc,
                   ROUND(COALESCE(SUM(ps.volume),0)::numeric, 2) AS volume_stapel
            FROM t_penjualan_stapel ps
            WHERE ((ps.id_customer = $1::int AND LOWER(TRIM(ps.no_po)) = LOWER(TRIM(po.no_po_kontrak)))
                OR (ps.id_customer IS NULL AND LOWER(TRIM(ps.tujuan)) = LOWER(TRIM({nama}))
                    AND LOWER(TRIM(ps.no_po)) = LOWER(TRIM(po.no_po_kontrak))))) stp ON TRUE
        WHERE po.id_customer=$1::int ORDER BY po.created_at"
        .replace("{tm}", &pp_tambah("meranti")).replace("{tr}", &pp_tambah("rc"))
        .replace("{mm}", &mutasi_bersih("Meranti")).replace("{mr}", &mutasi_bersih("RC"))
        .replace("{JOIN_KELOMPOK}", JOIN_KELOMPOK).replace("{nama}", nama);
    let sql_blok = SQL_LIST_BLOK.replace("{kondisi}", "b.id_po IN (SELECT id FROM m_customer_po WHERE id_customer=$1)");
    let sql_ext = "SELECT pp.id_po, eb.kode_blok, m.nama_blok, eb.volume_meranti_m3, eb.volume_rc_m3, eb.volume_ki_m3,
                   eb.harga_meranti_rp, eb.harga_rc_rp, eb.harga_ki_rp, pp.id AS id_pp, pp.judul
            FROM m_customer_perpanjangan_blok eb
            JOIN m_customer_perpanjangan pp ON pp.id = eb.id_perpanjangan
            LEFT JOIN m_blok_rkt m ON m.kode_blok = eb.kode_blok
            WHERE pp.id_customer=$1 ORDER BY pp.id_po, pp.id, eb.id";
    let syarat_cust = format!("WHERE (p.id_customer=$1::int OR LOWER(TRIM(p.pembeli))=LOWER(TRIM({nama})))
              AND COALESCE(TRIM(p.po_perjanjian),'') <> ''");
    let sql_real = format!(
        "SELECT LOWER(TRIM(p.po_perjanjian)) AS po, COALESCE(lb.kode_blok, l.kode_blok) AS blok,
                COALESCE(lb.kelompok_jenis, l.kelompok_jenis) AS kel,
                ROUND(COALESCE(SUM(p.volume_jual),0)::numeric, 2) AS vol
         {JOIN_KELOMPOK} {syarat_cust} GROUP BY 1, 2, 3"
    );
    let sql_urut = format!(
        "SELECT LOWER(TRIM(p.po_perjanjian)) AS po, COALESCE(lb.kode_blok, l.kode_blok) AS blok,
                COALESCE(lb.kelompok_jenis, l.kelompok_jenis) AS kel, p.volume_jual AS vol
         {JOIN_KELOMPOK} {syarat_cust} ORDER BY p.tanggal_skshhk NULLS LAST, p.id"
    );
    let mut p = db::Param::default();
    p.ikat(Some(id.to_string()));
    let kueri = [(sql_cust, &p), (sql_pos.as_str(), &p), (sql_blok.as_str(), &p), (sql_ext, &p), (sql_real.as_str(), &p), (sql_urut.as_str(), &p)];
    // shortcut: paralel memakai sampai 3 koneksi pool (batas 3) selama layar ini dimuat; tiap cabang berisi
    // beberapa langkah sehingga berurutan menambah detik. Jadikan berurutan bila pengguna serentak sering antre.
    let (h, olahan, nominal) = tokio::try_join!(
        db::banyak(pool, &kueri),
        async {
            Ok(olahan_per_po(pool, "j.id_po_customer IN (SELECT id FROM m_customer_po WHERE id_customer = ANY($1))", vec![id]).await)
        },
        // pemasukan & harga per PO = hitungan nominal yang sama dengan Laporan Nominal (harga PO / blok / berjenjang)
        crate::lap_nominal::hitung(s, None, None),
    )?;
    let mut h = h.into_iter();
    let mut ambil = || h.next().unwrap_or_default();
    let (cust, pos, blok_rows, ext_rows, rr, ru) = (ambil(), ambil(), ambil(), ambil(), ambil(), ambil());
    if cust.is_empty() {
        return Err(tidak_ada("Tidak ditemukan"));
    }

    // blok per PO, urut sisip; indeks (id_po, kode_blok huruf kecil)
    let mut blok_by_po: HashMap<i64, Vec<Blok>> = HashMap::new();
    let mut idx: HashMap<(i64, String), (i64, usize)> = HashMap::new();
    for b in blok_rows {
        let po_id = b["id_po"].as_i64().unwrap_or(0);
        let kode = b["kode_blok"].as_str().unwrap_or("").to_lowercase();
        let v = blok_by_po.entry(po_id).or_default();
        v.push(Blok {
            kode_blok: b["kode_blok"].clone(),
            nama_blok: b["nama_blok"].clone(),
            keterangan: b["keterangan"].clone(),
            ada_di_po: true,
            harga: [b["harga_meranti_rp"].clone(), b["harga_rc_rp"].clone(), b["harga_ki_rp"].clone()],
            awal: [f0(&b["volume_meranti_m3"]), f0(&b["volume_rc_m3"]), f0(&b["volume_ki_m3"])],
            tambah: [0.0; 3],
            ext: Vec::new(),
        });
        idx.insert((po_id, kode), (po_id, v.len() - 1));
    }
    for e in ext_rows {
        let po_id = e["id_po"].as_i64().unwrap_or(0);
        let kode = e["kode_blok"].as_str().unwrap_or("").to_lowercase();
        let (p, i) = match idx.get(&(po_id, kode.clone())) {
            Some(x) => *x,
            None => {
                let v = blok_by_po.entry(po_id).or_default();
                v.push(Blok {
                    kode_blok: e["kode_blok"].clone(),
                    nama_blok: e["nama_blok"].clone(),
                    keterangan: Value::Null,
                    ada_di_po: false,
                    harga: [Value::Null, Value::Null, Value::Null],
                    awal: [0.0; 3],
                    tambah: [0.0; 3],
                    ext: Vec::new(),
                });
                idx.insert((po_id, kode), (po_id, v.len() - 1));
                (po_id, v.len() - 1)
            }
        };
        let d = &mut blok_by_po.get_mut(&p).unwrap()[i];
        let vol = [f0(&e["volume_meranti_m3"]), f0(&e["volume_rc_m3"]), f0(&e["volume_ki_m3"])];
        for k in 0..3 {
            d.tambah[k] += vol[k];
        }
        d.ext.push(Ext {
            id: e["id_pp"].as_i64().unwrap_or(0),
            judul: e["judul"].clone(),
            vol,
            harga: [f0(&e["harga_meranti_rp"]), f0(&e["harga_rc_rp"]), f0(&e["harga_ki_rp"])],
        });
    }

    // realisasi per (po, blok) dan penjualan berurutan per (po, blok, kelompok)
    let mut real: HashMap<(String, String), HashMap<&str, f64>> = HashMap::new();
    let mut jual: HashMap<(String, String, &str), Vec<f64>> = HashMap::new();
    {
        for r in rr {
            let kunci = (r["po"].as_str().unwrap_or("").to_string(), r["blok"].as_str().unwrap_or("").to_lowercase());
            *real.entry(kunci).or_default().entry(kel_normal(&r["kel"])).or_insert(0.0) += f0(&r["vol"]);
        }
        for r in ru {
            let kunci = (r["po"].as_str().unwrap_or("").to_string(), r["blok"].as_str().unwrap_or("").to_lowercase(), kel_normal(&r["kel"]));
            jual.entry(kunci).or_default().push(f0(&r["vol"]));
        }
    }

    let nominal_po: HashMap<String, &Value> = nominal["customers"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|c| c["id_customer"].as_i64() == Some(id as i64))
        .flat_map(|c| c["pos"].as_array().into_iter().flatten())
        .map(|p| (p["no_po"].as_str().unwrap_or("").trim().to_lowercase(), p))
        .collect();

    let mut result = Vec::new();
    let (mut total_m, mut total_r) = (0.0f64, 0.0f64);
    for po in &pos {
        let o = olahan.get(&po["id"].as_i64().unwrap_or(0)).copied().unwrap_or_default();
        let (sold, stapel) = (po, po);
        // realisasi kontrak = kayu bulat + kayu olahan Portal Industri yang memilih PO ini
        let (vm, vr) = (round_py(f0(&sold["volume_meranti"]) + o.meranti, 4), round_py(f0(&sold["volume_rc"]) + o.rc, 4));
        let (vsm, vsr, vs) = (f0(&stapel["volume_stapel_meranti"]), f0(&stapel["volume_stapel_rc"]), f0(&stapel["volume_stapel"]));
        total_m += vm;
        total_r += vr;
        let (pm, pr) = (pct(vm, opt(&po["volume_meranti_m3"])), pct(vr, opt(&po["volume_rc_m3"])));
        let (psm, psr) = (pct(vsm, opt(&po["volume_stapel_meranti_m3"])), pct(vsr, opt(&po["volume_stapel_rc_m3"])));
        let st = &po["status"];
        let kunci_po = po["no_po_kontrak"].as_str().unwrap_or("").trim().to_lowercase();

        let mut rincian = Vec::new();
        let mut pemasukan_blok = 0.0f64;
        for b in blok_by_po.get(&po["id"].as_i64().unwrap_or(0)).map(|v| v.as_slice()).unwrap_or(&[]) {
            let r = real.get(&(kunci_po.clone(), b.kode_blok.as_str().unwrap_or("").to_lowercase()));
            let mut item = Map::new();
            item.insert("kode_blok".into(), b.kode_blok.clone());
            item.insert("nama_blok".into(), b.nama_blok.clone());
            item.insert("keterangan".into(), b.keterangan.clone());
            item.insert("ada_di_po".into(), json!(b.ada_di_po));
            for (ki, (kel, k)) in KEL.iter().enumerate() {
                let efektif = b.awal[ki] + b.tambah[ki];
                let kontrak = Some(efektif).filter(|v| *v != 0.0);
                let terjual = round_py(r.and_then(|m| m.get(kel)).copied().unwrap_or(0.0), 2);
                let p = pct(terjual, kontrak);
                let mut tahap: Vec<Value> = Vec::new();
                if b.awal[ki] > 0.0 {
                    tahap.push(json!(f0(&b.harga[ki])));
                }
                tahap.extend(b.ext.iter().filter(|e| e.vol[ki] > 0.0).map(|e| json!(e.harga[ki])));
                item.insert(format!("volume_{k}_m3"), json!(kontrak));
                item.insert(format!("awal_{k}"), json!(b.awal[ki]));
                item.insert(format!("tambah_{k}"), json!(b.tambah[ki]));
                item.insert(format!("harga_tahap_{k}"), Value::Array(tahap));
                item.insert(format!("harga_{k}_rp"), json!(f_atau_none(&b.harga[ki]).unwrap_or(0.0)));
                item.insert(format!("terjual_{k}"), json!(terjual));
                item.insert(format!("pct_{k}"), json!(p));
                item.insert(format!("warning_{k}"), warn(p, st));
            }
            let (tahap_jual, pemasukan) = pelacakan_tahap(b, po, &jual, &kunci_po);
            pemasukan_blok += pemasukan;
            item.insert("tahap_jual".into(), json!(tahap_jual));
            item.insert("pemasukan".into(), json!(pemasukan));
            rincian.push(Value::Object(item));
        }

        // harga yang berlaku: harga perpanjangan terakhir bila volume awal sudah habis terjual (sisa kuota memakai
        // harga itu); selain itu harga kepala PO; bila kosong, rata-rata penjualan; bila belum terjual, harga blok
        let hitungan = nominal_po.get(&kunci_po);
        let efektif = |kel: &str, k: &str| -> f64 {
            let pp = f0(&po[&format!("harga_pp_{k}")]);
            let laku = if k == "meranti" { vm } else { vr };
            if pp > 0.0 && laku >= f0(&po[&format!("volume_{k}_awal")]) {
                return pp;
            }
            let kepala = f0(&po[&format!("harga_{k}_rp")]);
            let terjual = hitungan
                .and_then(|p| p["items"].as_array())
                .and_then(|a| a.iter().find(|i| i["kelompok"].as_str() == Some(kel)))
                .map_or(0.0, |i| f0(&i["harga"]));
            let blok = rincian
                .iter()
                .flat_map(|b| b[format!("harga_tahap_{k}")].as_array().into_iter().flatten())
                .map(f0)
                .filter(|h| *h > 0.0)
                .last()
                .unwrap_or(0.0);
            [kepala, terjual, blok].into_iter().find(|h| *h > 0.0).unwrap_or(0.0)
        };
        let (harga_m, harga_r) = (efektif("Meranti", "meranti"), efektif("RC", "rc"));
        let pemasukan = hitungan.map_or(0.0, |p| f0(&p["total_nominal"])) + o.nilai;

        let mut baris_po = json!({
            "id": po["id"],
            "no_po_kontrak": po["no_po_kontrak"],
            "status_po": st,
            "tgl_mulai": tanggal_str(&po["tgl_mulai"]),
            "tgl_berakhir": tanggal_str(&po["tgl_berakhir"]),
            "tgl_perpanjangan": tanggal_str(&po["tgl_perpanjangan"]),
            "keterangan": po["keterangan"],
            "volume_kontrak_meranti": f_atau_none(&po["volume_meranti_m3"]),
            "volume_kontrak_rc": f_atau_none(&po["volume_rc_m3"]),
            "volume_kontrak_meranti_awal": f_atau_none(&po["volume_meranti_awal"]),
            "volume_kontrak_rc_awal": f_atau_none(&po["volume_rc_awal"]),
            "tambah_meranti": f0(&po["tambah_meranti"]),
            "tambah_rc": f0(&po["tambah_rc"]),
            "mutasi_meranti": f0(&po["mutasi_meranti"]),
            "mutasi_rc": f0(&po["mutasi_rc"]),
            "volume_kontrak_stapel_meranti": f_atau_none(&po["volume_stapel_meranti_m3"]),
            "volume_kontrak_stapel_rc": f_atau_none(&po["volume_stapel_rc_m3"]),
            "harga_meranti_rp": f_atau_none(&po["harga_meranti_rp"]).unwrap_or(0.0),
            "harga_rc_rp": f_atau_none(&po["harga_rc_rp"]).unwrap_or(0.0),
            "harga_ki_rp": f_atau_none(&po["harga_ki_rp"]).unwrap_or(0.0),
            "blok": rincian,
            "pemasukan_blok": round_py(pemasukan_blok, 2),
            "jml_skshhk": sold.get("jml_skshhk").cloned().unwrap_or(Value::Null),
            "batang": sold.get("batang").cloned().unwrap_or(Value::Null),
            "volume_meranti": vm, "volume_rc": vr,
            "olahan_meranti": round_py(o.meranti, 4), "olahan_rc": round_py(o.rc, 4),
            "olahan_volume": round_py(o.total, 4), "olahan_nilai": round_py(o.nilai, 2),
            "volume_stapel_meranti": vsm, "volume_stapel_rc": vsr, "volume_stapel": vs,
            "pct_meranti": pm, "warning_meranti": warn(pm, st),
            "pct_rc": pr, "warning_rc": warn(pr, st),
            "pct_stapel_meranti": psm, "warning_stapel_meranti": warn(psm, st),
            "pct_stapel_rc": psr, "warning_stapel_rc": warn(psr, st),
        });
        baris_po["harga_meranti_efektif"] = json!(harga_m);
        baris_po["harga_rc_efektif"] = json!(harga_r);
        baris_po["pemasukan"] = json!(round_py(pemasukan, 2));
        result.push(baris_po);
    }
    Ok(json!({
        "total_meranti": round_py(total_m, 4),
        "total_rc": round_py(total_r, 4),
        "per_po": result,
    }))
}

#[derive(Clone, Copy, Default)]
struct Olahan {
    meranti: f64,
    rc: f64,
    total: f64,
    nilai: f64,
}

/// Penjualan kayu olahan per PO, satu kueri. Kelompok diambil per set ukuran (kepala dokumen bila tak ada
/// rincian); KI / tanpa kelompok hanya masuk `total`, tidak ke realisasi Meranti/RC.
/// `kondisi` memilih penjualan (`$1` = `ids`, int[]).
async fn olahan_per_po(pool: &sqlx::PgPool, kondisi: &str, ids: Vec<i32>) -> HashMap<i64, Olahan> {
    let sql = "SELECT j.id_po_customer AS id, COALESCE(NULLIF(i.kelompok_jenis,''), j.kelompok_jenis) AS kel,
                    COALESCE(SUM(COALESCE(i.volume_m3, j.volume_m3)),0)::float8 AS volume,
                    COALESCE(SUM(COALESCE(i.volume_m3, j.volume_m3) * COALESCE(j.harga_satuan,0)),0)::float8 AS nilai
               FROM t_penjualan_olahan j LEFT JOIN t_penjualan_olahan_item i ON i.penjualan_id = j.id
              WHERE {kondisi} GROUP BY 1, 2"
        .replace("{kondisi}", kondisi);
    let rows = db::semua(pool, sqlx::query(&sql).bind(ids)).await.unwrap_or_else(|e| {
        // kolom belum ada (skema belum dipasang) = belum ada penjualan olahan
        eprintln!("realisasi olahan tidak terbaca: {}", e.body);
        Vec::new()
    });
    let mut peta: HashMap<i64, Olahan> = HashMap::new();
    for r in rows {
        let o = peta.entry(r["id"].as_i64().unwrap_or(0)).or_default();
        let v = f0(&r["volume"]);
        match r["kel"].as_str().unwrap_or("") {
            "Meranti" => o.meranti += v,
            "RC" => o.rc += v,
            _ => {}
        }
        o.total += v;
        o.nilai += f0(&r["nilai"]);
    }
    peta
}

// ── peringatan PO ──────────────────────────────────────────

/// Kode blok RKT untuk pemilih blok PO (modul pembeli; `/api/master/blok` butuh modul master dan berat).
async fn blok_list(_u: AuthUser, State(s): State<AppState>) -> Hasil {
    let r = db::semua(&s.pool, sqlx::query("SELECT kode_blok, nama_blok FROM m_blok_rkt ORDER BY kode_blok")).await?;
    Ok(Json(json!(r)))
}

async fn po_alerts(_u: AuthUser, State(s): State<AppState>, Query(a): Q) -> Hasil {
    let days: i64 = match a.get("days") {
        None => 14,
        Some(v) => v.trim().parse().map_err(|_| ApiError::new(StatusCode::INTERNAL_SERVER_ERROR, "days harus angka"))?,
    };
    let ambang: f64 = match a.get("pct") {
        None => 85.0,
        Some(v) => v.trim().parse().map_err(|_| ApiError::new(StatusCode::INTERNAL_SERVER_ERROR, "pct harus angka"))?,
    };
    // semua=1 (app HP, menu Kontrak): semua PO aktif beserta realisasinya, termasuk yang sudah penuh / tanpa peringatan.
    let semua = a.get("semua").is_some_and(|v| v == "1");
    let pool = &s.pool;
    let sql_pos = format!(
        "SELECT po.id, po.id_customer, po.no_po_kontrak,
           COALESCE(po.volume_meranti_m3,0) + COALESCE((SELECT SUM({tm})
               FROM m_customer_perpanjangan pp WHERE pp.id_po = po.id),0) + {mm} AS volume_meranti_m3,
           COALESCE(po.volume_rc_m3,0) + COALESCE((SELECT SUM({tr})
               FROM m_customer_perpanjangan pp WHERE pp.id_po = po.id),0) + {mr} AS volume_rc_m3,
           po.tgl_mulai, po.status, c.nama_customer,
           COALESCE(GREATEST(po.tgl_berakhir,
                    (SELECT MAX(pp.tgl_berakhir) FROM m_customer_perpanjangan pp WHERE pp.id_po = po.id)),
                    po.tgl_berakhir) AS tgl_berakhir
         FROM m_customer_po po
         JOIN m_customer c ON c.id = po.id_customer
         WHERE po.status = 'Aktif'",
        tm = pp_tambah("meranti"),
        tr = pp_tambah("rc"),
        mm = mutasi_bersih("Meranti"),
        mr = mutasi_bersih("RC"),
    );
    let sql_sold = format!(
        "SELECT p.po_perjanjian AS po, LOWER(TRIM(COALESCE(lb.kode_blok, l.kode_blok))) AS blok,
                COALESCE(SUM(p.volume_jual) FILTER(
                    WHERE COALESCE(lb.kelompok_jenis,l.kelompok_jenis)='Meranti'),0)::float8 AS v_meranti,
                COALESCE(SUM(p.volume_jual) FILTER(
                    WHERE COALESCE(lb.kelompok_jenis,l.kelompok_jenis)='RC'),0)::float8      AS v_rc
         {JOIN_KELOMPOK} WHERE p.po_perjanjian = ANY($1) GROUP BY 1, 2"
    );
    let pos = db::semua(pool, sqlx::query(&sql_pos)).await?;
    // satu kueri untuk semua PO (dulu satu kueri per PO sekaligus, menghabiskan pool)
    let nomor: Vec<String> = pos.iter().filter_map(|po| crate::py::sql(Some(&po["no_po_kontrak"]))).collect();
    let rows = db::semua(pool, sqlx::query(&sql_sold).bind(nomor)).await?;

    let id_pos: Vec<i32> = pos.iter().filter_map(|p| p["id"].as_i64()).map(|i| i as i32).collect();
    let olahan = olahan_per_po(pool, "j.id_po_customer = ANY($1)", id_pos).await;
    let hari_ini = crate::db::hari_ini_wita();
    let mut alerts: Vec<(u8, i64, Value)> = Vec::new();
    for po in &pos {
        let no = crate::py::sql(Some(&po["no_po_kontrak"]));
        // realisasi PO = seluruh penjualan bernomor PO ini (blok perpanjangan termasuk, kuotanya juga)
        let (mut vm, mut vr) = (0.0, 0.0);
        for r in rows.iter().filter(|r| r["po"].as_str() == no.as_deref()) {
            vm += f0(&r["v_meranti"]);
            vr += f0(&r["v_rc"]);
        }
        let o = olahan.get(&po["id"].as_i64().unwrap_or(0)).copied().unwrap_or_default();
        vm += o.meranti;
        vr += o.rc;
        let satuan = [(Value::Null, f0(&po["volume_meranti_m3"]), f0(&po["volume_rc_m3"]), vm, vr, tanggal(&po["tgl_berakhir"]))];
        for (blok, km, kr, vm, vr, akhir) in satuan {
            let (vm, vr) = (round_py(vm, 2), round_py(vr, 2));
            // _vol_fully_used
            if !semua && !(km == 0.0 && kr == 0.0) && (km == 0.0 || vm >= km) && (kr == 0.0 || vr >= kr) {
                continue;
            }
            let pm = if km != 0.0 { vm / km * 100.0 } else { 0.0 };
            let pr = if kr != 0.0 { vr / kr * 100.0 } else { 0.0 };
            let sisa = akhir.map(|d| (d - hari_ini).num_days());
            let sd = akhir.map(|d| format!(" (s/d {})", d.format("%d/%m/%Y"))).unwrap_or_default();
            let mut alasan = Vec::new();
            let mut level: Option<&str> = None;
            if let Some(n) = sisa {
                if n < 0 {
                    alasan.push(format!("Kontrak/PO sudah lewat {} hari{sd}", n.abs()));
                    level = Some("danger");
                } else if n <= 3 {
                    alasan.push(format!("Kontrak/PO berakhir {n} hari lagi{sd}"));
                    level = Some("danger");
                } else if n <= days {
                    alasan.push(format!("Kontrak/PO berakhir {n} hari lagi{sd}"));
                    level = level.or(Some("warning"));
                }
            }
            if pm >= ambang {
                alasan.push(format!("Meranti {pm:.1}% terpakai"));
                level = if pm >= 95.0 { Some("danger") } else { level.or(Some("warning")) };
            }
            if pr >= ambang {
                alasan.push(format!("RC {pr:.1}% terpakai"));
                level = if pr >= 95.0 { Some("danger") } else { level.or(Some("warning")) };
            }
            if alasan.is_empty() && !semua {
                continue;
            }
            let urut0 = if level == Some("danger") { 0 } else { 1 };
            alerts.push((urut0, sisa.unwrap_or(9999), json!({
                "id": po["id"], "id_customer": po["id_customer"], "nama_customer": po["nama_customer"],
                "no_po_kontrak": po["no_po_kontrak"],
                // dulu: blok khusus perpanjangan jadi entri sendiri; kini selalu null (kunci dipertahankan untuk app HP lama)
                "blok": blok,
                "tgl_berakhir": akhir.map(|d| d.format("%Y-%m-%d").to_string()),
                "tgl_mulai": tanggal(&po["tgl_mulai"]).map(|d| d.format("%Y-%m-%d").to_string()),
                "hari_tersisa": sisa,
                "pct_meranti": round_py(pm, 1), "pct_rc": round_py(pr, 1),
                "volume_kontrak_meranti": Some(km).filter(|v| *v != 0.0),
                "volume_kontrak_rc": Some(kr).filter(|v| *v != 0.0),
                "volume_terjual_meranti": vm, "volume_terjual_rc": vr,
                "level": level, "reasons": alasan,
            })));
        }
    }
    alerts.sort_by_key(|a| (a.0, a.1)); // stabil, sama dengan list.sort Python
    let n = alerts.len();
    Ok(Json(json!({ "alerts": alerts.into_iter().map(|a| a.2).collect::<Vec<_>>(), "total": n })))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn alokasi_seperti_python() {
        // tahap: awal 10 m3 @100, perpanjangan #7 5 m3 @200
        let t = vec![(Some(10.0), 100.0, Label::Awal), (Some(5.0), 200.0, Label::Pp(7))];
        assert_eq!(alokasi_berurutan(8.0, 4.0, &t), vec![(Label::Awal, 2.0, 200.0), (Label::Pp(7), 2.0, 400.0)]);
        // melebihi seluruh kuota → sisa ke tahap terakhir
        assert_eq!(alokasi_berurutan(14.0, 3.0, &t), vec![(Label::Pp(7), 1.0, 200.0), (Label::Pp(7), 2.0, 400.0)]);
        // tahap tak terbatas
        assert_eq!(alokasi_berurutan(0.0, 3.0, &[(None, 50.0, Label::Awal)]), vec![(Label::Awal, 3.0, 150.0)]);
        assert!(alokasi_berurutan(0.0, 0.0, &t).is_empty());
    }

    fn ext(id: i64, vol: f64, harga: f64) -> Ext {
        Ext { id, judul: Value::Null, vol: [vol, 0.0, 0.0], harga: [harga, 0.0, 0.0] }
    }

    #[test]
    fn tahap_berjenjang_dan_nominal() {
        // tanpa perpanjangan: satu tahap tak terbatas, harga blok mengalahkan harga PO
        assert_eq!(susun_tahap(0, 100.0, 10.0, 120.0, &[]), vec![(None, 120.0, Label::Awal)]);
        // perpanjangan tanpa harga ikut harga awal; perpanjangan kelompok lain diabaikan
        let e = [ext(1, 5.0, 0.0), ext(2, 5.0, 300.0), Ext { id: 3, judul: Value::Null, vol: [0.0, 9.0, 0.0], harga: [0.0; 3] }];
        let t = susun_tahap(0, 100.0, 10.0, 0.0, &e);
        assert_eq!(t, vec![(Some(10.0), 100.0, Label::Awal), (Some(5.0), 100.0, Label::Pp(1)), (Some(5.0), 300.0, Label::Pp(2))]);
        // blok yang hanya ada di perpanjangan: tidak punya tahap awal
        assert_eq!(susun_tahap(0, 100.0, 0.0, 0.0, &e)[0].2, Label::Pp(1));
        // nominal satu tahun = jumlah nominal per bulan (sebelum = volume bulan-bulan lalu)
        let nominal = |seb: f64, vol: f64| alokasi_berurutan(seb, vol, &t).iter().map(|x| x.2).sum::<f64>();
        let setahun = nominal(0.0, 22.0); // 10@100 + 5@100 + 5@300 + 2 kelebihan @300
        assert_eq!(setahun, 1000.0 + 500.0 + 1500.0 + 600.0);
        assert_eq!(nominal(0.0, 12.0) + nominal(12.0, 10.0), setahun);
    }
}
