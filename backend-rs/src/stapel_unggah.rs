//! `GET /api/stapel-meter/template` dan `POST /api/stapel-meter/upload` — padanan
//! `routes/stapel_meter.py` (`template_stapel`, `upload_stapel`).

use crate::auth::AppState;
use crate::db::{self, Param};
use crate::galat::{ramah_sqlx, GENERIK};
use crate::guard::{ApiError, AuthUser};
use crate::industri::{cd_lampiran, galat, jawab, Hasil};
use crate::industri_xlsx::{margin_bawaan, simpan, tulis, F, V, MIME_XLSX};
use crate::py::{bulat2, float_py, galat_500, repr_float};
use crate::unggah::{buka_aktif, Sel};
use axum::{
    extract::{DefaultBodyLimit, Multipart, State},
    http::{header, StatusCode},
    response::IntoResponse,
    routing::{get, post},
    Router,
};
use rust_xlsxwriter::{FormatAlign, Workbook, XlsxError};
use serde_json::{json, Value};
use std::collections::HashMap;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/stapel-meter/template", get(templat))
        .route("/api/stapel-meter/upload", post(unggah).layer(DefaultBodyLimit::max(50 * 1024 * 1024)))
}

fn galat_xlsx(e: XlsxError) -> ApiError {
    eprintln!("Galat Excel stapel: {e}");
    galat_500()
}

async fn templat(_u: AuthUser) -> Hasil {
    let e = galat_xlsx;
    let mut wb = Workbook::new();
    let ws = wb.add_worksheet();
    ws.set_name("Stapel Meter").map_err(e)?;
    margin_bawaan(ws);
    let hdr = F::new("DIN Light", 10.0).tebal().warna(0xFFFFFF).latar(0x1E3A5F).rata(FormatAlign::Center).bungkus();
    let judul = [
        "Tanggal (YYYY-MM-DD)", "Jenis Kayu", "Panjang (m)", "Lebar (m)", "Tinggi (m)", "Volume SM (auto-hitung)", "Konversi",
        "Volume Setelah Konversi (auto-hitung)", "Keterangan",
    ];
    for (i, h) in judul.iter().enumerate() {
        tulis(ws, 0, i as u16, V::T(h), &hdr).map_err(e)?;
    }
    ws.set_row_height(0, 32).map_err(e)?;
    for (i, w) in [22.0, 20.0, 15.0, 15.0, 15.0, 15.0, 12.0, 30.0, 25.0].iter().enumerate() {
        ws.set_column_width(i as u16, *w).map_err(e)?;
    }
    let contoh = [
        ("2026-04-21", "Meranti Merah", 4.5, 1.2, 1.0, 0.63, ""),
        ("2026-04-21", "Bangkirai", 5.0, 1.5, 0.8, 0.63, "Tumpukkan A"),
        ("2026-04-22", "Ulin", 3.0, 1.0, 0.9, 0.63, ""),
    ];
    let biasa = F::new("Calibri", 11.0);
    for (ri, (tgl, jenis, p, l, t, kv, ket)) in contoh.iter().enumerate() {
        let r = 1 + ri as u32;
        let vsm = bulat2(p * l * t);
        let vkv = bulat2(vsm * kv);
        tulis(ws, r, 0, V::T(tgl), &biasa).map_err(e)?;
        tulis(ws, r, 1, V::T(jenis), &biasa).map_err(e)?;
        for (c, n) in [(2u16, *p), (3, *l), (4, *t), (5, vsm), (6, *kv), (7, vkv)] {
            tulis(ws, r, c, V::N(n), &biasa).map_err(e)?;
        }
        if !ket.is_empty() {
            tulis(ws, r, 8, V::T(ket), &biasa).map_err(e)?;
        }
    }
    let ws2 = wb.add_worksheet();
    ws2.set_name("Petunjuk").map_err(e)?;
    margin_bawaan(ws2);
    let baris = [
        "PETUNJUK PENGISIAN TEMPLATE STAPEL METER",
        "",
        "1. Tanggal   : Format YYYY-MM-DD (contoh: 2026-04-21)",
        "2. Jenis Kayu: Nama jenis kayu (Meranti Merah, Bangkirai, Ulin, dll)",
        "3. Panjang   : Panjang tumpukan dalam meter",
        "4. Lebar     : Lebar tumpukan dalam meter",
        "5. Tinggi    : Tinggi tumpukan dalam meter",
        "6. Volume SM = ROUND(Panjang × Lebar × Tinggi, 2)  - dihitung otomatis saat upload",
        "7. Konversi  : Nilai konversi (default 0.63)",
        "8. Volume Setelah Konversi = ROUND(Volume SM × Konversi, 2)  - dihitung otomatis",
        "9. Keterangan: Opsional",
        "",
        "Catatan: Kolom Volume SM dan Volume Setelah Konversi di template ini hanya referensi.",
        "Sistem akan menghitung ulang kedua nilai tersebut secara otomatis saat upload.",
    ];
    for (i, t) in baris.iter().enumerate() {
        if !t.is_empty() {
            tulis(ws2, i as u32, 0, V::T(t), &biasa).map_err(e)?;
        }
    }
    ws2.set_column_width(0, 70).map_err(e)?;
    let bytes = simpan(wb).map_err(e)?;
    Ok((
        [
            (header::CONTENT_TYPE, MIME_XLSX.to_string()),
            (header::CONTENT_DISPOSITION, cd_lampiran("PUHH_Template_Stapel_Meter.xlsx")),
        ],
        bytes,
    )
        .into_response())
}

fn alias(h: &str) -> Option<&'static str> {
    Some(match h {
        "tanggal (yyyy-mm-dd)" | "tanggal" => "tanggal",
        "jenis kayu" | "jenis" => "jenis",
        "panjang (m)" | "panjang" => "panjang",
        "lebar (m)" | "lebar" => "lebar",
        "tinggi (m)" | "tinggi" => "tinggi",
        "konversi (default 0.63)" | "konversi" => "konversi",
        "keterangan" => "keterangan",
        _ => return None,
    })
}

/// `float(v or default)`: galat → alasan dari `ramah` (ValueError bawaan / TypeError).
fn angka(v: &Sel, bawaan: f64) -> Result<f64, &'static str> {
    if !v.benar() {
        return Ok(bawaan);
    }
    match v {
        Sel::Tgl(_) => Err(GENERIK),
        x => float_py(x.nilai().as_ref()).ok_or("Format angka atau tanggal tidak valid."),
    }
}

async fn unggah(u: AuthUser, State(s): State<AppState>, mut mp: Multipart) -> Hasil {
    u.butuh_role("operator")?;
    let mut berkas: Option<(String, Vec<u8>)> = None;
    while let Some(f) = mp.next_field().await.map_err(|_| galat_500())? {
        if f.name() == Some("file") && berkas.is_none() {
            let nama = f.file_name().map(String::from).unwrap_or_default();
            let data = f.bytes().await.map_err(|_| galat_500())?;
            if !nama.is_empty() {
                berkas = Some((nama, data.to_vec()));
            }
        }
    }
    let Some((nama, bytes)) = berkas else {
        return galat(StatusCode::BAD_REQUEST, "Berkas tidak ditemukan");
    };
    let nama = nama.to_lowercase();
    if !(nama.ends_with(".xlsx") || nama.ends_with(".xls")) {
        return galat(StatusCode::BAD_REQUEST, "Hanya berkas .xlsx/.xls yang didukung");
    }
    let lembar = buka_aktif(&bytes).map_err(|_| galat_500())?;
    let mut col_map: HashMap<&'static str, u32> = HashMap::new();
    for c in 1..=lembar.max_kolom() {
        let h = lembar.sel(1, c).teks_strip().to_lowercase();
        if let Some(k) = alias(&h) {
            col_map.insert(k, c);
        }
    }
    let gv = |r: u32, k: &str| -> Sel { col_map.get(k).map_or(Sel::Kosong, |c| lembar.sel(r, *c)) };

    let uid = u.uid();
    let (mut berhasil, mut gagal) = (0i64, 0i64);
    let mut errors: Vec<Value> = Vec::new();
    let mut c = db::koneksi_tulis(&s.pool, &uid).await?;

    for ri in 2..=lembar.max_row {
        let tanggal = gv(ri, "tanggal");
        let jenis = gv(ri, "jenis").teks_strip();
        if !tanggal.benar() && jenis.is_empty() {
            continue;
        }
        let angka4 = (|| -> Result<(f64, f64, f64, f64), &'static str> {
            Ok((angka(&gv(ri, "panjang"), 0.0)?, angka(&gv(ri, "lebar"), 0.0)?, angka(&gv(ri, "tinggi"), 0.0)?, angka(&gv(ri, "konversi"), 0.63)?))
        })();
        let (panjang, lebar, tinggi, konversi) = match angka4 {
            Ok(x) => x,
            Err(alasan) => {
                gagal += 1;
                errors.push(json!({ "baris": ri, "error": format!("Nilai angka tidak valid. {alasan}") }));
                continue;
            }
        };
        if jenis.is_empty() || panjang <= 0.0 || lebar <= 0.0 || tinggi <= 0.0 {
            gagal += 1;
            errors.push(json!({ "baris": ri, "error": "Jenis/Panjang/Lebar/Tinggi wajib & > 0" }));
            continue;
        }
        let tgl = match &tanggal {
            Sel::Tgl(t) => t.format("%Y-%m-%d").to_string(),
            x => x.py_str().chars().take(10).collect(),
        };
        let volume_sm = bulat2(panjang * lebar * tinggi);
        let volume_konversi = bulat2(volume_sm * konversi);
        let keterangan = gv(ri, "keterangan").teks();

        let mut p = Param::default();
        let v = [
            p.ikat_str(&tgl),
            p.ikat_str(&jenis),
            p.ikat_str(&repr_float(panjang)),
            p.ikat_str(&repr_float(lebar)),
            p.ikat_str(&repr_float(tinggi)),
            p.ikat_str(&repr_float(volume_sm)),
            p.ikat_str(&repr_float(konversi)),
            p.ikat_str(&repr_float(volume_konversi)),
            p.ikat_str(&keterangan),
            p.ikat_str(&uid),
        ];
        let sql_ins = format!(
            "INSERT INTO t_stapel_meter (tanggal, jenis, panjang, lebar, tinggi, volume_sm, konversi, volume_konversi, keterangan, created_by)
             VALUES ({}::date, {}, {}::numeric, {}::numeric, {}::numeric, {}::numeric, {}::numeric, {}::numeric, {}, {}::int)",
            v[0], v[1], v[2], v[3], v[4], v[5], v[6], v[7], v[8], v[9]
        );
        match p.kueri(&sql_ins).execute(&mut *c).await {
            Ok(_) => berhasil += 1,
            Err(e) => {
                gagal += 1;
                errors.push(json!({ "baris": ri, "error": ramah_sqlx(&e) }));
            }
        }
    }
    jawab(
        StatusCode::OK,
        json!({
            "ok": true, "pesan": format!("{berhasil} data berhasil diimport"), "berhasil": berhasil, "gagal": gagal,
            "total_baris": berhasil + gagal, "detail_error": errors.iter().take(10).collect::<Vec<_>>(),
        }),
    )
}
