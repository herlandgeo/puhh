//! `/api/laporan-harian/*` — padanan `routes/laporan_harian.py`: angka produksi per tanggal
//! (dihitung dari tabel transaksi) digabung dengan catatan lapangan manual (`t_laporan_harian`).

use crate::auth::AppState;
use crate::db::{self, Param};
use crate::guard::{ApiError, AuthUser};
use crate::py::{arg, bulat2, galat_500, strip_atau_kosong, Badan};
use axum::{
    extract::{Path, Query, State},
    http::{header, StatusCode},
    response::{IntoResponse, Response},
    routing::{delete, get, post},
    Json, Router,
};
use serde_json::{json, Map, Value};
use std::collections::{BTreeMap, HashMap};

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/laporan-harian", get(daftar))
        .route("/api/laporan-harian/catatan", post(simpan_catatan))
        .route("/api/laporan-harian/catatan/{cid}", delete(hapus_catatan))
        .route("/api/laporan-harian/download", get(unduh))
}

type Hasil = Result<Response, ApiError>;
type Q = Query<HashMap<String, String>>;

fn jawab(status: StatusCode, v: Value) -> Hasil {
    Ok((status, Json(v)).into_response())
}

/// (kunci, tabel, kolom tanggal, kolom volume, ikut filter blok)
const SUMBER: [(&str, &str, &str, &str, bool); 7] = [
    ("lhc", "t_lhc", "tanggal_lhc", "volume_m3", true),
    ("pengukuran", "t_lhc_pengukuran", "tanggal_pengukuran", "volume_m3", true),
    ("lhp", "t_lhp_batang", "tanggal_lhp", "volume_m3", true),
    ("bucking", "t_bucking", "tanggal_bucking", "volume_m3", false),
    ("penarikan", "t_penarikan_kayu", "tanggal", "volume_m3", true),
    ("penjualan", "t_penjualan", "tanggal_skshhk", "volume_jual", false),
    ("stapel", "t_stapel_meter", "tanggal", "volume_konversi", false),
];
pub const KUNCI_GRUP: [&str; 7] = ["lhc", "pengukuran", "lhp", "bucking", "penarikan", "penjualan", "stapel"];

/// `_rentang`: rentang tanggal dari parameter (bawaan bulan berjalan), dipotong 10 huruf.
fn rentang(a: &HashMap<String, String>) -> (String, String) {
    let hari_ini = chrono::Local::now().date_naive();
    let dari = match arg(a, "tgl_dari") {
        "" => hari_ini.format("%Y-%m-01").to_string(),
        t => t.to_string(),
    };
    let ke = match arg(a, "tgl_ke") {
        "" => hari_ini.format("%Y-%m-%d").to_string(),
        t => t.to_string(),
    };
    (dari.chars().take(10).collect(), ke.chars().take(10).collect())
}

/// Satu angka sumber: (jumlah, volume).
type Angka = (i64, f64);

async fn angka_otomatis(s: &AppState, dari: &str, ke: &str, blok: &str) -> Result<BTreeMap<String, HashMap<&'static str, Angka>>, ApiError> {
    let mut per_tgl: BTreeMap<String, HashMap<&'static str, Angka>> = BTreeMap::new();
    for (kunci, tabel, kol_tgl, kol_vol, pakai_blok) in SUMBER {
        let mut p = Param::default();
        let a = p.ikat_str(dari);
        let b = p.ikat_str(ke);
        let w_blok = if pakai_blok && !blok.is_empty() { format!(" AND kode_blok = {}", p.ikat_str(blok)) } else { String::new() };
        let sql_q = format!(
            "SELECT ({kol_tgl}::date)::text AS tanggal, COUNT(*) AS jumlah,
                    ROUND(COALESCE(SUM({kol_vol}),0)::numeric,2)::float AS volume
             FROM {tabel} WHERE {kol_tgl} BETWEEN {a}::date AND {b}::date{w_blok}
             GROUP BY 1"
        );
        for r in db::semua(&s.pool, p.kueri(&sql_q)).await? {
            let tgl = r.get("tanggal").and_then(Value::as_str).unwrap_or("").to_string();
            let jumlah = r.get("jumlah").and_then(Value::as_i64).unwrap_or(0);
            let volume = r.get("volume").and_then(Value::as_f64).unwrap_or(0.0);
            per_tgl.entry(tgl).or_default().insert(kunci, (jumlah, volume));
        }
    }
    Ok(per_tgl)
}

/// Satu baris laporan: tanggal, tujuh angka otomatis, dan catatan manual.
pub struct BarisHarian {
    pub tanggal: String,
    pub angka: HashMap<&'static str, Angka>,
    pub catatan: Vec<Map<String, Value>>,
}

pub async fn data_harian(s: &AppState, dari: &str, ke: &str, blok: &str) -> Result<Vec<BarisHarian>, ApiError> {
    let otomatis = angka_otomatis(s, dari, ke, blok).await?;

    let mut p = Param::default();
    let a = p.ikat_str(dari);
    let b = p.ikat_str(ke);
    let w_blok = if blok.is_empty() { String::new() } else { format!(" AND h.kode_blok = {}", p.ikat_str(blok)) };
    let sql_c = format!(
        "SELECT h.*, u.nama AS nama_pembuat, h.tanggal::text AS tgl_iso
         FROM t_laporan_harian h
         LEFT JOIN m_user u ON u.id = h.created_by
         WHERE h.tanggal BETWEEN {a}::date AND {b}::date{w_blok}
         ORDER BY h.tanggal, h.kode_blok NULLS FIRST, h.petak NULLS FIRST"
    );
    let mut per_tgl: BTreeMap<String, Vec<Map<String, Value>>> = BTreeMap::new();
    for mut c in db::semua(&s.pool, p.kueri(&sql_c)).await? {
        let tgl = c.remove("tgl_iso").and_then(|v| v.as_str().map(String::from)).unwrap_or_default();
        per_tgl.entry(tgl).or_default().push(c);
    }

    let mut tanggal: Vec<String> = otomatis.keys().chain(per_tgl.keys()).cloned().collect();
    tanggal.sort();
    tanggal.dedup();
    tanggal.reverse();
    Ok(tanggal
        .into_iter()
        .map(|t| BarisHarian {
            angka: otomatis.get(&t).cloned().unwrap_or_default(),
            catatan: per_tgl.remove(&t).unwrap_or_default(),
            tanggal: t,
        })
        .collect())
}

fn angka_json(b: &BarisHarian, k: &str) -> Value {
    let (j, v) = b.angka.get(k).copied().unwrap_or((0, 0.0));
    json!({ "jumlah": j, "volume": v })
}

async fn daftar(_u: AuthUser, State(s): State<AppState>, Query(a): Q) -> Hasil {
    let (dari, ke) = rentang(&a);
    let baris = data_harian(&s, &dari, &ke, arg(&a, "kode_blok")).await?;
    let mut total = Map::new();
    for k in KUNCI_GRUP {
        let jumlah: i64 = baris.iter().map(|b| b.angka.get(k).map_or(0, |x| x.0)).sum();
        let volume: f64 = baris.iter().map(|b| b.angka.get(k).map_or(0.0, |x| x.1)).sum();
        total.insert(k.to_string(), json!({ "jumlah": jumlah, "volume": bulat2(volume) }));
    }
    let isi: Vec<Value> = baris
        .iter()
        .map(|b| {
            let mut m = Map::new();
            m.insert("tanggal".into(), json!(b.tanggal));
            for k in KUNCI_GRUP {
                m.insert(k.to_string(), angka_json(b, k));
            }
            m.insert("catatan".into(), Value::Array(b.catatan.iter().cloned().map(Value::Object).collect()));
            Value::Object(m)
        })
        .collect();
    jawab(StatusCode::OK, json!({ "tgl_dari": dari, "tgl_ke": ke, "baris": isi, "total": total }))
}

/// `date.fromisoformat`: YYYY-MM-DD atau YYYYMMDD (Python 3.11+).
fn iso_valid(t: &str) -> bool {
    let bersih = if t.len() == 8 && t.chars().all(|c| c.is_ascii_digit()) {
        format!("{}-{}-{}", &t[..4], &t[4..6], &t[6..])
    } else {
        t.to_string()
    };
    chrono::NaiveDate::parse_from_str(&bersih, "%Y-%m-%d").is_ok() && bersih.len() == 10
}

async fn simpan_catatan(u: AuthUser, State(s): State<AppState>, Badan(d): Badan) -> Hasil {
    u.butuh_role("operator")?;
    // (d.get("tanggal") or "")[:10]
    let tgl: String = match d.get("tanggal") {
        None | Some(Value::Null) => String::new(),
        Some(Value::String(t)) => t.chars().take(10).collect(),
        Some(v) if !crate::py::benar(Some(v)) => String::new(),
        Some(_) => return Err(galat_500()),
    };
    if tgl.is_empty() {
        return jawab(StatusCode::BAD_REQUEST, json!({ "error": "Tanggal wajib diisi" }));
    }
    if !iso_valid(&tgl) {
        return jawab(StatusCode::BAD_REQUEST, json!({ "error": "Tanggal tidak valid" }));
    }
    let uid: i32 = u.0.sub.parse().map_err(|_| galat_500())?;
    // int(tenaga) bila str(tenaga or "").strip().isdigit()
    let tenaga: Option<i64> = {
        let t = match d.get("tenaga_kerja") {
            Some(v) if crate::py::benar(Some(v)) => crate::py::str_py(v),
            _ => String::new(),
        };
        let t = t.trim();
        if !t.is_empty() && t.chars().all(|c| c.is_ascii_digit()) { t.parse().ok() } else { None }
    };
    let opsi = |k: &str| -> Result<Option<String>, ApiError> {
        let t = strip_atau_kosong(d.get(k))?;
        Ok(if t.is_empty() { None } else { Some(t) })
    };
    let (blok, petak, kegiatan, cuaca, alat, kendala, catatan) =
        (opsi("kode_blok")?, opsi("petak")?, opsi("kegiatan")?, opsi("cuaca")?, opsi("alat")?, opsi("kendala")?, opsi("catatan")?);

    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    let mut p = Param::default();
    let sql_i = format!(
        "INSERT INTO t_laporan_harian (tanggal, kode_blok, petak, kegiatan, cuaca, tenaga_kerja, alat, kendala, catatan, created_by)
         VALUES ({}::date, {}, {}, {}, {}, {}::int, {}, {}, {}, {}::int)
         ON CONFLICT (tanggal, COALESCE(kode_blok,''), COALESCE(petak,''))
         DO UPDATE SET kegiatan=EXCLUDED.kegiatan, cuaca=EXCLUDED.cuaca, tenaga_kerja=EXCLUDED.tenaga_kerja,
                       alat=EXCLUDED.alat, kendala=EXCLUDED.kendala, catatan=EXCLUDED.catatan, updated_at=NOW()
         RETURNING id",
        p.ikat(Some(tgl)),
        p.ikat(blok),
        p.ikat(petak),
        p.ikat(kegiatan),
        p.ikat(cuaca),
        p.ikat(tenaga.map(|n| n.to_string())),
        p.ikat(alat),
        p.ikat(kendala),
        p.ikat(catatan),
        p.ikat(Some(uid.to_string())),
    );
    let row = p.kueri(&sql_i).fetch_one(&mut *c).await.map_err(db::galat_db)?;
    let id = db::baris_ke_json(&row).get("id").cloned().unwrap_or(Value::Null);
    jawab(StatusCode::CREATED, json!({ "ok": true, "id": id }))
}

async fn hapus_catatan(u: AuthUser, State(s): State<AppState>, Path(cid): Path<i32>) -> Hasil {
    u.butuh_edit()?;
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    let n = db::jalankan(&mut c, sqlx::query("DELETE FROM t_laporan_harian WHERE id=$1").bind(cid)).await?;
    if n == 0 {
        return jawab(StatusCode::NOT_FOUND, json!({ "error": "Catatan tidak ditemukan" }));
    }
    jawab(StatusCode::OK, json!({ "ok": true }))
}

async fn unduh(_u: AuthUser, State(s): State<AppState>, Query(a): Q) -> Result<Response, ApiError> {
    let (dari, ke) = rentang(&a);
    let blok = arg(&a, "kode_blok");
    let baris = data_harian(&s, &dari, &ke, blok).await?;
    let tgl = chrono::Local::now().format("%d-%m-%Y").to_string();
    let bytes = crate::laporan_xlsx::harian_xlsx(&baris, &dari, &ke, blok, &tgl).map_err(|e| {
        eprintln!("Galat Excel laporan harian: {e}");
        galat_500()
    })?;
    let nama = format!("Laporan_Harian_{dari}_sd_{ke}.xlsx");
    Ok((
        [
            (header::CONTENT_TYPE, crate::laporan_xlsx::MIME_XLSX.to_string()),
            (header::CONTENT_DISPOSITION, format!("attachment; filename={nama}")),
        ],
        bytes,
    )
        .into_response())
}
