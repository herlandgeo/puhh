//! `POST /api/bucking/upload` — padanan `routes/bucking.py::upload_bucking`: potongan bucking dari Excel.

use crate::auth::AppState;
use crate::db::{self, Param};
use crate::galat::{ramah_sqlx, GENERIK};
use crate::guard::{ApiError, AuthUser};
use crate::industri::{baris, bulat, galat, jawab, Hasil};
use crate::py::{float_py, galat_500, repr_float};
use crate::unggah::{buka_aktif, Sel};
use axum::{
    extract::{DefaultBodyLimit, Multipart, State},
    http::StatusCode,
    routing::post,
    Router,
};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};

pub fn router() -> Router<AppState> {
    Router::new().route("/api/bucking/upload", post(unggah).layer(DefaultBodyLimit::max(50 * 1024 * 1024)))
}

async fn ambil_berkas(mp: &mut Multipart) -> Result<Option<Vec<u8>>, ApiError> {
    let mut hasil = None;
    while let Some(f) = mp.next_field().await.map_err(|_| galat_500())? {
        if f.name() == Some("file") && hasil.is_none() {
            let ada = f.file_name().is_some_and(|n| !n.is_empty());
            let data = f.bytes().await.map_err(|_| galat_500())?;
            if ada {
                hasil = Some(data.to_vec());
            }
        }
    }
    Ok(hasil)
}

struct BarisExcel {
    id_induk: String,
    tgl: Option<String>,
    panjang: Option<f64>,
    d_pangkal: Option<f64>,
    d_ujung: Option<f64>,
    d_rata: Option<f64>,
    volume: Option<f64>,
    keterangan: Option<String>,
    baris: u32,
}

/// `float(v) if v else None`: galat konversi → 500 (ValueError tak tertangkap di Flask).
fn angka_atau_none(v: &Sel) -> Result<Option<f64>, ApiError> {
    if !v.benar() {
        return Ok(None);
    }
    float_py(v.nilai().as_ref()).map(Some).ok_or_else(galat_500)
}

/// `hitung_volume(d_rata, panjang)` bucking (2 argumen).
fn hitung_volume(d_rata: f64, panjang: f64) -> f64 {
    if d_rata > 0.0 { crate::py::bulat2(d_rata * d_rata * 0.7854 / 10000.0 * panjang) } else { 0.0 }
}

fn pos(x: Option<f64>) -> bool {
    x.is_some_and(|v| v != 0.0)
}

async fn unggah(u: AuthUser, State(s): State<AppState>, mut mp: Multipart) -> Hasil {
    u.butuh_role("operator")?;
    let uid: i32 = u.0.sub.parse().map_err(|_| galat_500())?;
    let Some(bytes) = ambil_berkas(&mut mp).await? else {
        return galat(StatusCode::BAD_REQUEST, "File tidak ditemukan");
    };
    let lembar = match buka_aktif(&bytes) {
        Ok(l) => l,
        Err(_) => return galat(StatusCode::BAD_REQUEST, &format!("File tidak valid. {GENERIK}")),
    };
    let lebar = lembar.max_kolom();
    let tinggi = lembar.max_row.max(1);

    let mut excel: Vec<BarisExcel> = Vec::new();
    for r in 2..=tinggi {
        let row: Vec<Sel> = (1..=lebar).map(|c| lembar.sel(r, c)).collect();
        if !row.iter().any(Sel::benar) {
            continue;
        }
        let sel = |i: usize| row.get(i).cloned().unwrap_or(Sel::Kosong);
        let id_induk = if sel(0).benar() { sel(0).py_str().trim().to_uppercase() } else { String::new() };
        if id_induk.is_empty() || matches!(id_induk.to_lowercase().as_str(), "none" | "nan" | "no. batang induk") {
            continue;
        }
        let tgl = match sel(1) {
            Sel::Tgl(t) => Some(t.format("%Y-%m-%d").to_string()),
            x if x.benar() => Some(x.py_str().trim().chars().take(10).collect::<String>()),
            _ => None,
        };
        excel.push(BarisExcel {
            id_induk,
            tgl,
            panjang: angka_atau_none(&sel(2))?,
            d_pangkal: angka_atau_none(&sel(3))?,
            d_ujung: angka_atau_none(&sel(4))?,
            d_rata: angka_atau_none(&sel(5))?,
            volume: angka_atau_none(&sel(6))?,
            keterangan: if lebar > 7 && sel(7).benar() { Some(sel(7).py_str().trim().to_string()) } else { None },
            baris: r,
        });
    }
    if excel.is_empty() {
        return galat(StatusCode::BAD_REQUEST, "Tidak ada data valid");
    }

    let mut semua: Vec<&str> = excel.iter().map(|r| r.id_induk.as_str()).collect();
    semua.sort_unstable();
    semua.dedup();
    let daftar_ph = |p: &mut Param| semua.iter().map(|i| p.ikat_str(i)).collect::<Vec<_>>().join(",");

    let mut p = Param::default();
    let ph = daftar_ph(&mut p);
    let batang_map: HashMap<String, crate::industri::Baris> = baris(&s, &p, &format!("SELECT * FROM t_lhp_batang WHERE id_kayu IN ({ph})"))
        .await?
        .into_iter()
        .map(|b| (b.get("id_kayu").and_then(Value::as_str).unwrap_or("").to_string(), b))
        .collect();
    let mut p = Param::default();
    let ph = daftar_ph(&mut p);
    let mut urut_map: HashMap<String, i64> = HashMap::new();
    let mut vol_ada_map: HashMap<String, f64> = HashMap::new();
    for r in baris(
        &s,
        &p,
        &format!(
            "SELECT id_batang_induk, MAX(no_urut_potongan) AS n, COALESCE(SUM(volume_m3),0) AS vol FROM t_bucking
             WHERE id_batang_induk IN ({ph}) GROUP BY id_batang_induk"
        ),
    )
    .await?
    {
        let k = r.get("id_batang_induk").and_then(Value::as_str).unwrap_or("").to_string();
        urut_map.insert(k.clone(), r.get("n").and_then(Value::as_i64).unwrap_or(0));
        vol_ada_map.insert(k, r.get("vol").and_then(Value::as_str).and_then(|t| t.parse().ok()).unwrap_or(0.0));
    }
    let mut p = Param::default();
    let ph = daftar_ph(&mut p);
    let mut existing: HashSet<String> = baris(&s, &p, &format!("SELECT id_potongan FROM t_bucking WHERE id_batang_induk IN ({ph})"))
        .await?
        .iter()
        .filter_map(|r| r.get("id_potongan").and_then(Value::as_str).map(String::from))
        .collect();

    let super_admin = u.0.role.as_deref() == Some("superadmin");
    let mut inserted: Vec<String> = Vec::new();
    let mut errors: Vec<Value> = Vec::new();
    let mut counter: HashMap<String, i64> = HashMap::new();
    let mut vol_counter: HashMap<String, f64> = HashMap::new();
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;

    for r in &excel {
        let kid = &r.id_induk;
        let Some(batang) = batang_map.get(kid) else {
            errors.push(json!({ "baris": r.baris, "id_induk": kid, "error": "Batang tidak ditemukan di LHP" }));
            continue;
        };
        let status = batang.get("status_baris").and_then(Value::as_str).unwrap_or("");
        if status != "AKTIF" {
            errors.push(json!({ "baris": r.baris, "id_induk": kid, "error": format!("Batang status '{status}' - hanya batang AKTIF yang bisa di-upload bucking") }));
            continue;
        }
        if !pos(r.panjang) || (!pos(r.d_rata) && !(pos(r.d_pangkal) && pos(r.d_ujung))) {
            errors.push(json!({ "baris": r.baris, "id_induk": kid, "error": "Panjang dan Diameter wajib diisi" }));
            continue;
        }
        let base_urut = urut_map.get(kid).copied().unwrap_or(0);
        let cn = counter.entry(kid.clone()).or_insert(0);
        *cn += 1;
        let urut = base_urut + *cn;
        let urut_str = format!("{urut:02}");
        let id_potongan = format!("{kid}.{urut_str}");
        let barcode_induk = match batang.get("id_barcode").and_then(Value::as_str) {
            Some(b) if !b.is_empty() => b.to_string(),
            _ => kid.clone(),
        };
        let id_barcode_pot = format!("{barcode_induk}.{urut_str}");

        let d_pangkal = r.d_pangkal.unwrap_or(0.0);
        let d_ujung = r.d_ujung.unwrap_or(0.0);
        let d_rata = match r.d_rata.filter(|v| *v != 0.0) {
            Some(v) => v,
            None => {
                if d_pangkal != 0.0 && d_ujung != 0.0 { ((d_pangkal + d_ujung) / 2.0).floor() } else { 0.0 }
            }
        };
        let panjang = r.panjang.unwrap();
        let volume = match r.volume.filter(|v| *v != 0.0) {
            Some(v) => v,
            None => hitung_volume(d_rata, panjang),
        };

        if existing.contains(&id_potongan) {
            errors.push(json!({ "baris": r.baris, "id_induk": kid, "error": format!("{id_potongan} sudah ada, data duplikat") }));
            continue;
        }
        let vol_induk: f64 = batang.get("volume_m3").and_then(Value::as_str).and_then(|t| t.parse().ok()).unwrap_or(0.0);
        let vol_ada = vol_ada_map.get(kid).copied().unwrap_or(0.0);
        let vol_tambahan = vol_counter.get(kid).copied().unwrap_or(0.0);
        if !super_admin && vol_ada + vol_tambahan + volume > vol_induk + 0.01 {
            errors.push(json!({
                "baris": r.baris, "id_induk": kid,
                "error": format!("Total volume ({}) melebihi volume induk ({})", repr_float(bulat(vol_ada + vol_tambahan + volume, 2)), repr_float(vol_induk)),
            }));
            continue;
        }
        vol_counter.insert(kid.clone(), vol_tambahan + volume);
        existing.insert(id_potongan.clone());

        let mut p = Param::default();
        let v = [
            p.ikat_str(kid),
            p.ikat_str(&id_potongan),
            p.ikat_str(&id_barcode_pot),
            p.ikat_str(&urut.to_string()),
            p.ikat(r.tgl.clone()),
            p.ikat_str(&repr_float(panjang)),
            p.ikat_str(&repr_float(d_pangkal)),
            p.ikat_str(&repr_float(d_ujung)),
            p.ikat_str(&repr_float(d_rata)),
            p.ikat_str(&repr_float(volume)),
            p.ikat(r.keterangan.clone()),
            p.ikat_str(&uid.to_string()),
        ];
        let sql_ins = format!(
            "INSERT INTO t_bucking(id_batang_induk, id_potongan, id_barcode_potongan, no_urut_potongan, tanggal_bucking, panjang_m,
                                   diameter_pangkal_cm, diameter_ujung_cm, diameter_rata_cm, volume_m3, keterangan, status, created_by)
             VALUES({}, {}, {}, {}::int, {}::date, {}::numeric, {}::numeric, {}::numeric, {}::numeric, {}::numeric, {}, 'AKTIF', {}::int)",
            v[0], v[1], v[2], v[3], v[4], v[5], v[6], v[7], v[8], v[9], v[10], v[11]
        );
        match p.kueri(&sql_ins).execute(&mut *c).await {
            Ok(_) => inserted.push(id_potongan),
            Err(e) => errors.push(json!({ "baris": r.baris, "id_induk": kid, "error": ramah_sqlx(&e) })),
        }
    }

    if !inserted.is_empty() {
        let mut ids: Vec<&str> = inserted.iter().map(|p| p.split('.').next().unwrap_or("")).collect();
        ids.sort_unstable();
        ids.dedup();
        let mut p = Param::default();
        let ph: Vec<String> = ids.iter().map(|i| p.ikat_str(i)).collect();
        p.kueri(&format!("UPDATE t_lhp_batang SET status_baris='DIBUCKING', updated_at=now() WHERE id_kayu IN ({}) AND status_baris IN ('AKTIF','DIBUCKING')", ph.join(",")))
            .execute(&mut *c)
            .await
            .map_err(db::galat_db)?;
    }
    jawab(
        StatusCode::OK,
        json!({ "ok": !inserted.is_empty(), "inserted": inserted.len(), "errors": errors.len(), "error_detail": errors.iter().take(20).collect::<Vec<_>>() }),
    )
}
