//! `POST /api/lhp/upload` — padanan `routes/lhp.py::upload_lhp`: tiga kolom (ID Batang, No. LHP,
//! Tanggal LHP); data lain diambil dari `t_lhc_pengukuran` (status BELUM_LHP).

use crate::auth::AppState;
use crate::db::{self, Param};
use crate::guard::{ApiError, AuthUser};
use crate::industri::{baris1, galat, jawab, tgl_iso, Baris, Hasil};
use crate::py::{galat_500, repr_float, sql};
use crate::unggah::{buka_aktif, Sel};
use axum::{
    extract::{DefaultBodyLimit, Multipart, State},
    http::StatusCode,
    routing::post,
    Router,
};
use chrono::Datelike;
use serde_json::{json, Value};
use std::collections::HashMap;

pub fn router() -> Router<AppState> {
    Router::new().route("/api/lhp/upload", post(unggah).layer(DefaultBodyLimit::max(50 * 1024 * 1024)))
}

fn alias(k: &str) -> Option<&'static str> {
    Some(match k {
        "id batang" | "id_batang" | "id kayu" => "id_batang",
        "no. lhp" | "no lhp" | "nomor lhp" | "no_lhp" => "no_lhp",
        "tanggal lhp" | "tgl lhp" | "tanggal_lhp" | "tgl" => "tanggal_lhp",
        _ => return None,
    })
}

async fn ambil_berkas(mp: &mut Multipart) -> Result<Option<(String, Vec<u8>)>, ApiError> {
    let mut hasil = None;
    while let Some(f) = mp.next_field().await.map_err(|_| galat_500())? {
        if f.name() == Some("file") && hasil.is_none() {
            let nama = f.file_name().map(String::from).unwrap_or_default();
            let data = f.bytes().await.map_err(|_| galat_500())?;
            if !nama.is_empty() {
                hasil = Some((nama, data.to_vec()));
            }
        }
    }
    Ok(hasil)
}

fn angka(r: &Baris, k: &str) -> f64 {
    match r.get(k) {
        Some(Value::Number(n)) => n.as_f64().unwrap_or(0.0),
        Some(Value::String(s)) => s.parse().unwrap_or(0.0),
        _ => 0.0,
    }
}

async fn unggah(u: AuthUser, State(s): State<AppState>, mut mp: Multipart) -> Hasil {
    u.butuh_role("operator")?;
    let Some((nama, bytes)) = ambil_berkas(&mut mp).await? else {
        return galat(StatusCode::BAD_REQUEST, "File tidak ditemukan");
    };
    if !(nama.ends_with(".xlsx") || nama.ends_with(".xls")) {
        return galat(StatusCode::BAD_REQUEST, "Hanya file .xlsx yang didukung");
    }
    let uid: i32 = u.0.sub.parse().map_err(|_| galat_500())?;

    let lembar = match buka_aktif(&bytes) {
        Ok(l) => l,
        Err(e) => return galat(StatusCode::BAD_REQUEST, &format!("Gagal membaca file: {e}")),
    };
    let lebar = lembar.max_kolom();
    let tinggi = lembar.max_row.max(1);
    let baris_sel = |r: u32| -> Vec<Sel> { (1..=lebar).map(|c| lembar.sel(r, c)).collect() };
    if tinggi < 2 {
        return galat(StatusCode::BAD_REQUEST, "File kosong atau tidak punya data");
    }

    // header di 10 baris pertama
    let mut peta: HashMap<&'static str, usize> = HashMap::new();
    let mut header_idx: Option<u32> = None;
    for ri in 0..tinggi.min(10) {
        let raw = baris_sel(ri + 1);
        let mut tmp: HashMap<&'static str, usize> = HashMap::new();
        for (ci, c) in raw.iter().enumerate() {
            let h = if c.benar() { c.py_str().trim().to_lowercase() } else { String::new() };
            if let Some(k) = alias(&h) {
                tmp.entry(k).or_insert(ci);
            }
        }
        if tmp.contains_key("id_batang") && tmp.contains_key("no_lhp") {
            peta = tmp;
            header_idx = Some(ri);
            break;
        }
    }
    let Some(header_idx) = header_idx else {
        return galat(
            StatusCode::BAD_REQUEST,
            "Header kolom tidak ditemukan (ID Batang, No. LHP, Tanggal LHP). Gunakan template yang disediakan.",
        );
    };
    let hilang: Vec<&str> = ["id_batang", "no_lhp", "tanggal_lhp"].into_iter().filter(|k| !peta.contains_key(k)).collect();
    if !hilang.is_empty() {
        return galat(StatusCode::BAD_REQUEST, &format!("Kolom tidak ditemukan: {}. Gunakan template yang disediakan.", hilang.join(", ")));
    }

    let (mut inserted, mut skipped) = (0i64, 0i64);
    let mut errors: Vec<Value> = Vec::new();
    let now = chrono::Local::now().naive_local().format("%Y-%m-%d %H:%M:%S%.6f").to_string();
    let tahun = chrono::Local::now().date_naive().year();
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;

    for ri in (header_idx + 1)..tinggi {
        let row = baris_sel(ri + 1);
        let row_idx = ri + 1; // enumerate(data_rows, header_row_idx + 2) → baris Excel 1-based
        let sel_id = &row[peta["id_batang"]];
        let id_batang = if sel_id.benar() { sel_id.py_str().trim().to_uppercase() } else { String::new() };
        let sel_lhp = &row[peta["no_lhp"]];
        let no_lhp_val = if sel_lhp.benar() { sel_lhp.py_str().trim().to_string() } else { String::new() };
        let tgl_raw = &row[peta["tanggal_lhp"]];
        if id_batang.is_empty() || id_batang == "NONE" {
            continue;
        }
        let tgl_lhp: Option<String> = if tgl_raw.benar() {
            match tgl_raw {
                Sel::Tgl(t) => Some(t.format("%Y-%m-%d").to_string()),
                x => {
                    let t: String = x.py_str().trim().chars().take(10).collect();
                    tgl_iso(&t)
                        .filter(|_| x.py_str().trim().len() == 10 || x.py_str().trim().len() == 8)
                        .map(|d| d.format("%Y-%m-%d").to_string())
                }
            }
        } else {
            None
        };

        let mut p = Param::default();
        let i = p.ikat_str(&id_batang);
        if baris1(&s, &p, &format!("SELECT 1 FROM t_lhp_batang WHERE id_kayu={i}")).await?.is_some() {
            errors.push(json!({ "baris": row_idx, "id_batang": id_batang, "error": "ID Batang sudah ada di LHP (duplikat tidak diizinkan)" }));
            skipped += 1;
            continue;
        }
        let mut p = Param::default();
        let i = p.ikat_str(&id_batang);
        let Some(lhc) = baris1(&s, &p, &format!("SELECT * FROM t_lhc_pengukuran WHERE id_kayu={i} AND status_lhp='BELUM_LHP'")).await? else {
            errors.push(json!({ "baris": row_idx, "id_batang": id_batang, "error": "ID Batang tidak ditemukan di Data Pengukuran atau sudah jadi LHP" }));
            continue;
        };

        let d_rata = angka(&lhc, "diameter_rata_cm");
        let panjang = angka(&lhc, "panjang_m");
        let mut volume = angka(&lhc, "volume_m3");
        if volume == 0.0 {
            let r = (d_rata / 100.0) / 2.0;
            volume = crate::py::bulat2(std::f64::consts::PI * r * r * panjang);
        }
        let lhc_id = lhc.get("id").and_then(Value::as_i64).unwrap_or(0);

        let mut p = Param::default();
        let v = [
            p.ikat_str(&id_batang),
            p.ikat(sql(lhc.get("id_barcode"))),
            p.ikat_str(&tahun.to_string()),
            p.ikat(sql(lhc.get("kode_blok"))),
            p.ikat_str("TPK-HTN-KM88"),
            p.ikat(sql(lhc.get("petak"))),
            p.ikat(sql(lhc.get("jenis"))),
            p.ikat(sql(lhc.get("kelompok_jenis"))),
            p.ikat(sql(lhc.get("no_pohon"))),
            p.ikat_str(&repr_float(panjang)),
            p.ikat_str(&repr_float(angka(&lhc, "diameter_pangkal_cm"))),
            p.ikat_str(&repr_float(angka(&lhc, "diameter_ujung_cm"))),
            p.ikat_str(&repr_float(d_rata)),
            p.ikat_str(&repr_float(volume)),
            p.ikat(sql(lhc.get("keterangan"))),
            p.ikat(if no_lhp_val.is_empty() { None } else { Some(no_lhp_val.clone()) }),
            p.ikat(tgl_lhp.clone()),
            p.ikat_str(&lhc_id.to_string()),
            p.ikat_str(&uid.to_string()),
        ];
        let sql_ins = format!(
            "INSERT INTO t_lhp_batang
               (id_kayu, id_barcode, tahun_produksi, kode_blok, tpk_hutan, petak, jenis, kelompok_jenis, no_pohon,
                panjang_m, diameter_pangkal_cm, diameter_ujung_cm, diameter_rata_cm, volume_m3, gr, pct_gr, vol_gr,
                keterangan, sortimen, no_lhp, tanggal_lhp, status_baris, sumber_pengukuran_id, created_by)
             VALUES ({}, {}, {}::smallint, {}, {}, {}, {}, {}, {}::int, {}::numeric, {}::numeric, {}::numeric, {}::numeric,
                     {}::numeric, 0, 0, 0, {}, 'KB', {}, {}::date, 'AKTIF', {}::int, {}::int)",
            v[0], v[1], v[2], v[3], v[4], v[5], v[6], v[7], v[8], v[9], v[10], v[11], v[12], v[13], v[14], v[15], v[16], v[17], v[18]
        );
        let hasil = async {
            p.kueri(&sql_ins).execute(&mut *c).await?;
            let mut pu = Param::default();
            let w = [pu.ikat_str(&id_batang), pu.ikat_str(&now), pu.ikat_str(&uid.to_string()), pu.ikat_str(&lhc_id.to_string())];
            pu.kueri(&format!(
                "UPDATE t_lhc_pengukuran SET status_lhp='SUDAH_LHP', id_lhp_kayu={}, tgl_lhp={}::timestamp, created_by_lhp={}::int
                 WHERE id={}::int",
                w[0], w[1], w[2], w[3]
            ))
            .execute(&mut *c)
            .await?;
            Ok::<(), sqlx::Error>(())
        }
        .await;
        match hasil {
            Ok(()) => inserted += 1,
            Err(e) => errors.push(json!({ "baris": row_idx, "id_batang": id_batang, "error": crate::galat::ramah_sqlx(&e) })),
        }
    }

    let ok = inserted > 0;
    let lain = errors.len() as i64 - skipped;
    let mut pesan = format!("{inserted} data baru berhasil diinsert");
    if skipped > 0 {
        pesan.push_str(&format!(", {skipped} ID sudah ada (dilewati)"));
    }
    if lain > 0 {
        pesan.push_str(&format!(", {lain} error lainnya"));
    }
    jawab(
        if ok { StatusCode::CREATED } else { StatusCode::BAD_REQUEST },
        json!({
            "ok": ok, "inserted": inserted, "skipped": skipped, "errors": lain,
            "error_detail": errors.iter().take(50).collect::<Vec<_>>(), "pesan": pesan,
        }),
    )
}
