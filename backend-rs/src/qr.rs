//! `/api/qr/*` — padanan `routes/qr.py` + `services/qr_service.py`: QR batang, scan TPK,
//! pindah TPK, riwayat scan, konfigurasi WhatsApp (Fonnte), antrean QR (batch pending),
//! ringkasan volume, dan Excel barcode.
//!
//! Beda dengan Flask (bentuk jawaban tetap sama): pencarian banyak ID (generate-batch,
//! detail batch, pindah TPK) memakai paling banyak empat kueri untuk seluruh daftar, bukan
//! dua-tiga kueri per ID — basis data jauh, jumlah perjalanan yang menentukan kecepatan.
//! Excel barcode memakai gaya laporan seragam (header biru `8FAADC`).

use crate::auth::AppState;
use crate::db::{self, Baris, Param};
use crate::guard::{ApiError, AuthUser};
use crate::industri::cd_lampiran;
use crate::py::{arg, arg_int, benar, galat_500, sql, str_py, strip_atau_kosong, Badan};
use axum::{
    extract::{Path, Query, State},
    http::{header, StatusCode},
    response::{IntoResponse, Response},
    routing::{get, post},
    Json, Router,
};
use base64::Engine;
use rust_xlsxwriter::{Color, Format, FormatAlign, FormatBorder, Workbook};
use serde_json::{json, Map, Value};
use sqlx::PgConnection;
use std::collections::{HashMap, HashSet};

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/qr/generate/{id_kayu}", get(generate))
        .route("/api/qr/generate-batch", post(generate_batch))
        .route("/api/qr/scan", post(scan))
        .route("/api/qr/tpk-list", get(tpk_list))
        .route("/api/qr/pindah-tpk", post(pindah_tpk))
        .route("/api/qr/riwayat", get(riwayat))
        .route("/api/qr/riwayat/{id_kayu}", get(riwayat_batang))
        .route("/api/qr/wa-config", get(wa_config).put(simpan_wa_config))
        .route("/api/qr/wa-test", post(wa_test))
        .route("/api/qr/barcode-excel", get(barcode_excel))
        .route("/api/qr/batch-pending", get(daftar_batch).post(simpan_batch))
        .route("/api/qr/ringkas-volume", post(ringkas_volume))
        .route("/api/qr/batch-pending/{bid}", get(detail_batch).put(ubah_batch).delete(hapus_batch))
        .route("/api/qr/batch-pending/{bid}/kirim", post(kirim_batch))
}

type Hasil = Result<Response, ApiError>;
type Q = Query<HashMap<String, String>>;

fn salah(msg: &str) -> Hasil {
    Err(ApiError::new(StatusCode::BAD_REQUEST, msg))
}
fn ok() -> Hasil {
    Ok(Json(json!({ "ok": true })).into_response())
}
fn batch_tak_ada() -> Hasil {
    Err(ApiError::new(StatusCode::NOT_FOUND, "Batch tidak ditemukan"))
}
fn teks(b: &Baris, k: &str) -> Option<String> {
    b.get(k).and_then(Value::as_str).map(str::to_string)
}
/// `x or y` untuk teks kolom: kosong / NULL → `y`.
fn atau(b: &Baris, k: &str, y: &str) -> String {
    teks(b, k).filter(|s| !s.is_empty()).unwrap_or_else(|| y.to_string())
}
/// Waktu UTC untuk kolom `timestamptz` (sesi DB selalu UTC). Dulu `Local`: di desktop (jam WITA)
/// scan_at tersimpan 8 jam ke depan.
fn sekarang() -> chrono::NaiveDateTime {
    chrono::Utc::now().naive_utc()
}
/// `datetime.isoformat()` Python.
fn iso(t: chrono::NaiveDateTime) -> String {
    if t.and_utc().timestamp_subsec_micros() == 0 {
        t.format("%Y-%m-%dT%H:%M:%S").to_string()
    } else {
        t.format("%Y-%m-%dT%H:%M:%S%.6f").to_string()
    }
}
fn bulat4(x: f64) -> f64 {
    format!("{x:.4}").parse().unwrap_or(x)
}

/// `(d.get(k) or bawaan)` lalu dipakai sebagai teks; nilai "benar" bukan teks → 500 seperti `.upper()`.
fn teks_atau(d: &Map<String, Value>, k: &str, bawaan: &str) -> Result<String, ApiError> {
    match d.get(k) {
        v if !benar(v) => Ok(bawaan.to_string()),
        Some(Value::String(s)) => Ok(s.clone()),
        _ => Err(galat_500()),
    }
}

/// `[str(i).strip().upper() for i in d.get('ids', []) if str(i).strip()]`.
/// Gambar QR & pencocokan ID dibuat per ID.
fn batas_ids(v: Vec<String>) -> Result<Vec<String>, ApiError> {
    if v.len() > crate::py::MAKS_ID {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, &format!("Maksimal {} ID sekali kirim", crate::py::MAKS_ID)));
    }
    Ok(v)
}

fn ids_upper(v: Option<&Value>) -> Result<Vec<String>, ApiError> {
    let mentah: Vec<String> = match v {
        None => Vec::new(),
        Some(Value::Array(a)) => a.iter().map(str_py).collect(),
        Some(Value::String(s)) => s.chars().map(String::from).collect(),
        Some(Value::Object(o)) => o.keys().cloned().collect(),
        _ => return Err(galat_500()),
    };
    let v: Vec<String> = mentah.iter().map(|s| s.trim().to_uppercase()).filter(|s| !s.is_empty()).collect();
    batas_ids(v)
}

// ── QR & WhatsApp (services/qr_service.py) ────────────────────────────────

/// PNG QR (koreksi galat M, kotak 10 px, tepi 2 kotak, hitam-putih 1 bit) seperti `qrcode` + PIL.
pub fn qr_png(data: &str) -> Option<Vec<u8>> {
    let kode = qrcode::QrCode::with_error_correction_level(data.as_bytes(), qrcode::EcLevel::M).ok()?;
    let lebar = kode.width();
    let warna = kode.to_colors();
    const KOTAK: usize = 10;
    const TEPI: usize = 2;
    let sisi = (lebar + 2 * TEPI) * KOTAK;
    let per_baris = sisi.div_ceil(8);
    let mut piksel = vec![0xFFu8; per_baris * sisi]; // 1 = putih
    for y in 0..sisi {
        let my = y / KOTAK;
        if my < TEPI || my >= lebar + TEPI {
            continue;
        }
        for x in 0..sisi {
            let mx = x / KOTAK;
            if mx < TEPI || mx >= lebar + TEPI {
                continue;
            }
            if warna[(my - TEPI) * lebar + (mx - TEPI)] == qrcode::Color::Dark {
                piksel[y * per_baris + x / 8] &= !(0x80 >> (x % 8));
            }
        }
    }
    let mut keluar = Vec::new();
    {
        let mut enc = png::Encoder::new(&mut keluar, sisi as u32, sisi as u32);
        enc.set_color(png::ColorType::Grayscale);
        enc.set_depth(png::BitDepth::One);
        let mut w = enc.write_header().ok()?;
        w.write_image_data(&piksel).ok()?;
    }
    Some(keluar)
}

fn qr_data_uri(data: &str) -> Result<String, ApiError> {
    let png = qr_png(data).ok_or_else(galat_500)?;
    Ok(format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(png)))
}

/// `urllib.parse.urlencode` (quote_plus).
fn urlencode(pasangan: &[(&str, &str)]) -> String {
    let kode = |s: &str| {
        let mut o = String::new();
        for b in s.bytes() {
            match b {
                b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'_' | b'.' | b'-' | b'~' => o.push(b as char),
                b' ' => o.push('+'),
                _ => o.push_str(&format!("%{b:02X}")),
            }
        }
        o
    };
    pasangan.iter().map(|(k, v)| format!("{}={}", kode(k), kode(v))).collect::<Vec<_>>().join("&")
}

/// `kirim_wa()` → `{ok, response, error}` lewat Fonnte.
async fn kirim_wa(nomor: &str, pesan: &str, token: &str) -> Value {
    if token.is_empty() {
        return json!({ "ok": false, "error": "Token WA belum dikonfigurasi" });
    }
    let gagal = |e: String| {
        eprintln!("WA send error: {e}");
        json!({ "ok": false, "error": e, "response": {} })
    };
    let klien = match reqwest::Client::builder().timeout(std::time::Duration::from_secs(10)).build() {
        Ok(k) => k,
        Err(e) => return gagal(e.to_string()),
    };
    let jawab = klien
        .post("https://api.fonnte.com/send")
        .header("Authorization", token)
        .header("Content-Type", "application/x-www-form-urlencoded")
        .body(urlencode(&[("target", nomor), ("message", pesan)]))
        .send()
        .await;
    let jawab = match jawab {
        Ok(j) => j,
        Err(e) => return gagal(e.to_string()),
    };
    let st = jawab.status();
    if !st.is_success() {
        return gagal(format!("HTTP Error {}: {}", st.as_u16(), st.canonical_reason().unwrap_or("")));
    }
    let badan: Value = match jawab.bytes().await.map(|b| serde_json::from_slice(&b)) {
        Ok(Ok(v)) => v,
        Ok(Err(e)) => return gagal(e.to_string()),
        Err(e) => return gagal(e.to_string()),
    };
    let ok = matches!(badan.get("status"), Some(Value::Bool(true))) || badan.get("status") == Some(&json!("true"));
    let error = if ok { Value::Null } else { badan.get("reason").cloned().unwrap_or(Value::Null) };
    json!({ "ok": ok, "response": badan, "error": error })
}

/// `pesan_scan()`.
pub fn pesan_scan(id_kayu: &str, aksi: &str, jenis: &str, kode_tpk: &str, petugas: &str, waktu: &str) -> String {
    let ikon = if aksi == "MASUK" { "🔵" } else { "🟡" };
    format!(
        "{ikon} *SCAN KAYU - {aksi}*\n━━━━━━━━━━━━━━━━━━\nID Kayu : *{id_kayu}*\nJenis   : {jenis}\nTPK     : {kode_tpk}\n\
         Petugas : {petugas}\nWaktu   : {waktu}\n━━━━━━━━━━━━━━━━━━\n_PUHH&IN · PT. ITCI Kartika Utama_"
    )
}

async fn token_wa(c: &mut PgConnection) -> Result<Option<String>, ApiError> {
    let r = db::satu(c, sqlx::query("SELECT token, aktif FROM m_wa_config WHERE aktif=TRUE LIMIT 1")).await?;
    // `cfg['token'] if cfg else None`: token kosong tetap dianggap tidak ada saat dipakai.
    Ok(r.and_then(|b| teks(&b, "token")))
}

// ── Pencarian batang / potongan / stapel ──────────────────────────────────

/// Hasil `_cari_batang_atau_potongan()` untuk satu ID.
struct Temuan {
    info: Map<String, Value>,
    qr_data: String,
}

/// `_cari_batang_atau_potongan()` untuk banyak ID sekaligus (≤ 3 kueri) + `_potongan_aktif()`
/// untuk batang DIBUCKING (1 kueri). Pencocokan per ID sama dengan versi Flask.
async fn cari_banyak(
    c: &mut PgConnection,
    ids: &[String],
) -> Result<(HashMap<String, Temuan>, HashMap<String, Value>), ApiError> {
    let mut hasil: HashMap<String, Temuan> = HashMap::new();
    let unik: Vec<String> = {
        let mut lihat = HashSet::new();
        ids.iter().filter(|i| lihat.insert((*i).clone())).cloned().collect()
    };
    if unik.is_empty() {
        return Ok((hasil, HashMap::new()));
    }

    let batang = db::semua_di(
        c,
        sqlx::query(
            "SELECT id_kayu, id_barcode, jenis, kelompok_jenis, volume_m3,
                    kode_blok, status_baris, diameter_rata_cm, panjang_m
             FROM t_lhp_batang WHERE id_kayu = ANY($1)",
        )
        .bind(&unik),
    )
    .await?;
    for b in batang {
        let id = teks(&b, "id_kayu").unwrap_or_default();
        if !hasil.contains_key(&id) {
            let qr_data = atau(&b, "id_barcode", &id);
            hasil.insert(id, Temuan { info: b, qr_data });
        }
    }

    let sisa: Vec<String> = unik.iter().filter(|i| !hasil.contains_key(*i)).cloned().collect();
    if !sisa.is_empty() {
        let pot = db::semua_di(
            c,
            sqlx::query(
                "SELECT b.id_potongan, b.id_barcode_potongan, b.id_batang_induk,
                        b.panjang_m, b.diameter_rata_cm, b.volume_m3, b.status,
                        lb.jenis, lb.kelompok_jenis, lb.kode_blok
                 FROM t_bucking b
                 JOIN t_lhp_batang lb ON lb.id_kayu = b.id_batang_induk
                 WHERE b.id_potongan = ANY($1) OR b.id_barcode_potongan = ANY($1)",
            )
            .bind(&sisa),
        )
        .await?;
        for id in &sisa {
            let Some(p) = pot.iter().find(|p| {
                teks(p, "id_potongan").as_deref() == Some(id) || teks(p, "id_barcode_potongan").as_deref() == Some(id)
            }) else {
                continue;
            };
            let g = |k: &str| p.get(k).cloned().unwrap_or(Value::Null);
            let mut info = Map::new();
            info.insert("id_kayu".into(), g("id_potongan"));
            info.insert("id_barcode".into(), g("id_barcode_potongan"));
            info.insert("id_batang_induk".into(), g("id_batang_induk"));
            info.insert("jenis".into(), g("jenis"));
            info.insert("kelompok_jenis".into(), g("kelompok_jenis"));
            info.insert("volume_m3".into(), g("volume_m3"));
            info.insert("kode_blok".into(), g("kode_blok"));
            info.insert("status_baris".into(), g("status"));
            info.insert("diameter_rata_cm".into(), g("diameter_rata_cm"));
            info.insert("panjang_m".into(), g("panjang_m"));
            info.insert("tipe".into(), json!("potongan"));
            let qr_data = atau(p, "id_barcode_potongan", &teks(p, "id_potongan").unwrap_or_default());
            hasil.insert(id.clone(), Temuan { info, qr_data });
        }
    }

    let sisa: Vec<String> = unik.iter().filter(|i| !hasil.contains_key(*i)).cloned().collect();
    if !sisa.is_empty() {
        let stp = db::semua_di(
            c,
            sqlx::query(
                "SELECT id_stapel, id_barcode, kelompok_jenis, jenis,
                        volume_sm, volume_konversi, panjang, lebar, tinggi
                 FROM t_stapel_meter
                 WHERE id_stapel = ANY($1) OR id_barcode = ANY($1)",
            )
            .bind(&sisa),
        )
        .await?;
        for id in &sisa {
            let Some(s) = stp
                .iter()
                .find(|s| teks(s, "id_stapel").as_deref() == Some(id) || teks(s, "id_barcode").as_deref() == Some(id))
            else {
                continue;
            };
            let g = |k: &str| s.get(k).cloned().unwrap_or(Value::Null);
            let mut info = Map::new();
            info.insert("id_kayu".into(), g("id_stapel"));
            info.insert("id_barcode".into(), g("id_barcode"));
            info.insert("jenis".into(), g("jenis"));
            info.insert("kelompok_jenis".into(), g("kelompok_jenis"));
            info.insert("volume_m3".into(), g("volume_sm"));
            info.insert("status_baris".into(), json!("AKTIF"));
            info.insert("tipe".into(), json!("stapel"));
            let qr_data = atau(s, "id_barcode", &teks(s, "id_stapel").unwrap_or_default());
            hasil.insert(id.clone(), Temuan { info, qr_data });
        }
    }

    // _potongan_aktif() untuk batang DIBUCKING
    let induk: Vec<String> = hasil
        .values()
        .filter(|t| t.info.get("status_baris").and_then(Value::as_str) == Some("DIBUCKING"))
        .filter_map(|t| t.info.get("id_kayu").and_then(Value::as_str).map(str::to_string))
        .collect::<HashSet<_>>()
        .into_iter()
        .collect();
    let mut aktif: HashMap<String, Value> = HashMap::new();
    if !induk.is_empty() {
        let rows = db::semua_di(
            c,
            sqlx::query(
                "SELECT id_batang_induk, id_potongan, volume_m3::float AS vol FROM t_bucking
                 WHERE id_batang_induk = ANY($1) AND status='AKTIF'
                 ORDER BY id_batang_induk, no_urut_potongan",
            )
            .bind(&induk),
        )
        .await?;
        for i in &induk {
            aktif.insert(i.clone(), json!([]));
        }
        for r in rows {
            let k = teks(&r, "id_batang_induk").unwrap_or_default();
            if let Some(Value::Array(a)) = aktif.get_mut(&k) {
                a.push(json!({ "id": r.get("id_potongan"), "vol": r.get("vol") }));
            }
        }
    }
    Ok((hasil, aktif))
}

/// Satu kartu QR (atau `{id_kayu, error}`) seperti di generate-batch / detail batch.
fn kartu(id: &str, t: Option<&Temuan>, aktif: &HashMap<String, Value>) -> Result<Value, ApiError> {
    let Some(t) = t else {
        return Ok(json!({ "id_kayu": id, "error": format!("ID '{id}' tidak ditemukan") }));
    };
    let mut m = Map::new();
    m.insert("id_kayu".into(), json!(id));
    m.insert("qr_data".into(), json!(t.qr_data));
    m.insert("qr_base64".into(), json!(qr_data_uri(&t.qr_data)?));
    m.insert("batang".into(), Value::Object(t.info.clone()));
    if t.info.get("status_baris").and_then(Value::as_str) == Some("DIBUCKING") {
        let k = t.info.get("id_kayu").and_then(Value::as_str).unwrap_or_default();
        m.insert("potongan_aktif".into(), aktif.get(k).cloned().unwrap_or_else(|| json!([])));
    }
    Ok(Value::Object(m))
}

async fn kartu_banyak(s: &AppState, ids: &[String]) -> Result<Vec<Value>, ApiError> {
    let mut c = s.pool.acquire().await.map_err(db::galat_db)?;
    let (temu, aktif) = cari_banyak(&mut c, ids).await?;
    drop(c);
    ids.iter().map(|id| kartu(id, temu.get(id), &aktif)).collect()
}

// ── Generate ──────────────────────────────────────────────────────────────

async fn generate(_u: AuthUser, State(s): State<AppState>, Path(id): Path<String>, Query(a): Q) -> Hasil {
    let id = id.to_uppercase();
    let mut c = s.pool.acquire().await.map_err(db::galat_db)?;
    let (mut temu, _) = cari_banyak(&mut c, std::slice::from_ref(&id)).await?;
    drop(c);
    let Some(t) = temu.remove(&id) else {
        return Err(ApiError::new(StatusCode::NOT_FOUND, &format!("ID '{id}' tidak ditemukan")));
    };
    if a.get("fmt").map(String::as_str) == Some("img") {
        let png = qr_png(&t.qr_data).ok_or_else(galat_500)?;
        return Ok((
            [
                (header::CONTENT_TYPE, "image/png".to_string()),
                (header::CONTENT_DISPOSITION, format!("inline; filename=QR_{id}.png")),
            ],
            png,
        )
            .into_response());
    }
    Ok(Json(json!({
        "id_kayu": id,
        "qr_data": t.qr_data,
        "qr_base64": qr_data_uri(&t.qr_data)?,
        "batang": t.info,
    }))
    .into_response())
}

async fn generate_batch(_u: AuthUser, State(s): State<AppState>, Badan(d): Badan) -> Hasil {
    let ids = ids_upper(d.get("ids"))?;
    if ids.is_empty() {
        return salah("Daftar ID tidak boleh kosong");
    }
    if ids.len() > 200 {
        return salah("Maksimal 200 ID sekaligus");
    }
    Ok(Json(Value::Array(kartu_banyak(&s, &ids).await?)).into_response())
}

// ── Scan MASUK/KELUAR ─────────────────────────────────────────────────────

async fn scan(u: AuthUser, State(s): State<AppState>, Badan(d): Badan) -> Hasil {
    u.butuh_role("operator")?;
    let barcode = strip_atau_kosong(d.get("barcode"))?;
    let id_kayu = strip_atau_kosong(d.get("id_kayu"))?.to_uppercase();
    let aksi = teks_atau(&d, "aksi", "")?.to_uppercase();
    let kode_tpk = teks_atau(&d, "kode_tpk", "TPK-ANT-KM0")?.to_uppercase();
    // d.get(k, '') apa adanya (None tetap NULL)
    let mentah = |k: &str| if d.contains_key(k) { sql(d.get(k)) } else { Some(String::new()) };
    let petugas = mentah("petugas");
    let no_sk = mentah("no_skshhk");
    let ket = mentah("keterangan");

    if aksi != "MASUK" && aksi != "KELUAR" {
        return salah("Aksi harus MASUK atau KELUAR");
    }
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    let batang = if !barcode.is_empty() {
        db::satu(&mut c, sqlx::query("SELECT id_kayu, jenis FROM t_lhp_batang WHERE id_barcode=$1").bind(&barcode)).await?
    } else if !id_kayu.is_empty() {
        db::satu(&mut c, sqlx::query("SELECT id_kayu, jenis FROM t_lhp_batang WHERE id_kayu=$1").bind(&id_kayu)).await?
    } else {
        return salah("Wajib isi barcode atau id_kayu");
    };
    let Some(batang) = batang else {
        let dicari = if barcode.is_empty() { &id_kayu } else { &barcode };
        return Err(ApiError {
            status: StatusCode::NOT_FOUND,
            body: json!({ "error": "Batang tidak ditemukan", "barcode": dicari }),
        });
    };
    let id_k = teks(&batang, "id_kayu").unwrap_or_default();

    let last = db::satu(
        &mut c,
        sqlx::query("SELECT aksi::text AS aksi FROM t_scan_log WHERE id_kayu=$1 ORDER BY id DESC LIMIT 1").bind(&id_k),
    )
    .await?
    .and_then(|b| teks(&b, "aksi"));
    if aksi == "MASUK" {
        if last.as_deref() == Some("MASUK") {
            return Err(ApiError {
                status: StatusCode::CONFLICT,
                body: json!({ "error": format!("Batang {id_k} sudah scan MASUK sebelumnya"), "last_aksi": "MASUK" }),
            });
        }
    } else if last.as_deref() != Some("MASUK") {
        return Err(ApiError {
            status: StatusCode::CONFLICT,
            body: json!({ "error": format!("Batang {id_k} belum scan MASUK terlebih dahulu"), "last_aksi": last }),
        });
    }

    let now = sekarang();
    let log = db::satu(
        &mut c,
        sqlx::query(
            "INSERT INTO t_scan_log (id_kayu, aksi, kode_tpk, no_skshhk, petugas, keterangan, scan_at)
             VALUES ($1, $2::text::aksi_scan, $3, $4, $5, $6, $7::text::timestamp)
             RETURNING id",
        )
        .bind(&id_k)
        .bind(&aksi)
        .bind(&kode_tpk)
        .bind(no_sk.as_deref())
        .bind(petugas.as_deref())
        .bind(ket.as_deref())
        .bind(now.format("%Y-%m-%d %H:%M:%S%.6f").to_string()),
    )
    .await?
    .ok_or_else(galat_500)?;
    let log_id = log.get("id").cloned().unwrap_or(Value::Null);

    let mut wa_sent = false;
    let token = token_wa(&mut c).await?;
    let target = match d.get("wa_target") {
        v if !benar(v) => String::new(),
        Some(v) => str_py(v),
        None => String::new(),
    };
    if let Some(token) = token.filter(|t| !t.is_empty()) {
        // nomor bebas + token perusahaan: batasi supaya tak jadi pengirim pesan massal
        if !target.is_empty() && s.limiter.izinkan("wa-scan", u.uid(), 60, std::time::Duration::from_secs(300)) {
            let jenis = match batang.get("jenis") {
                Some(Value::String(j)) => j.clone(),
                _ => "None".into(),
            };
            let nama_petugas = match &petugas {
                Some(p) if !p.is_empty() => p.clone(),
                _ => "Sistem".into(),
            };
            let pesan = pesan_scan(&id_k, &aksi, &jenis, &kode_tpk, &nama_petugas, &now.format("%d/%m/%Y %H:%M").to_string());
            let h = kirim_wa(&target, &pesan, &token).await;
            wa_sent = h.get("ok") == Some(&Value::Bool(true));
            if wa_sent {
                db::jalankan(&mut c, sqlx::query("UPDATE t_scan_log SET wa_sent=TRUE WHERE id=$1").bind(log_id.as_i64().unwrap_or(0) as i32))
                    .await?;
            }
        }
    }

    Ok(Json(json!({
        "ok": true,
        "aksi": aksi,
        "id_kayu": id_k,
        "jenis": batang.get("jenis"),
        "kode_tpk": kode_tpk,
        "scan_at": iso(now),
        "wa_sent": wa_sent,
        "log_id": log_id,
    }))
    .into_response())
}

// ── TPK & pindah TPK ──────────────────────────────────────────────────────

async fn tpk_list(_u: AuthUser, State(s): State<AppState>) -> Hasil {
    Ok(Json(
        db::daftar(
            &s.pool,
            sqlx::query(
                "SELECT kode_tpk, nama_tpk, jenis_tpk, lokasi
                 FROM m_tpk
                 WHERE COALESCE(status,'Aktif') <> 'Nonaktif'
                 ORDER BY jenis_tpk DESC, kode_tpk",
            ),
        )
        .await?,
    )
    .into_response())
}

/// Daftar ID untuk pindah TPK: list → `str(x).strip()`, teks → dipecah spasi/koma/titik koma.
fn ids_pindah(v: Option<&Value>) -> Result<Vec<String>, ApiError> {
    let mentah: Vec<String> = match v {
        v if !benar(v) => Vec::new(),
        Some(Value::String(s)) => s.split(|c: char| c.is_whitespace() || c == ',' || c == ';').map(str::to_string).collect(),
        Some(Value::Array(a)) => a.iter().map(str_py).collect(),
        Some(Value::Object(o)) => o.keys().cloned().collect(),
        _ => return Err(galat_500()),
    };
    batas_ids(mentah.iter().map(|s| s.trim().to_string()).filter(|s| !s.is_empty()).collect())
}

async fn pindah_tpk(u: AuthUser, State(s): State<AppState>, Badan(d): Badan) -> Hasil {
    u.butuh_role("operator")?;
    let ids = ids_pindah(d.get("ids"))?;
    if ids.is_empty() {
        return salah("Isi minimal satu ID batang / barcode");
    }
    let tujuan = strip_atau_kosong(d.get("kode_tpk"))?.to_uppercase();
    let petugas = strip_atau_kosong(d.get("petugas"))?;
    let ket = strip_atau_kosong(d.get("keterangan"))?;
    let no_sk = strip_atau_kosong(d.get("no_skshhk"))?;

    let mut tx = db::transaksi(&s.pool, &u.uid()).await?;
    let Some(tpk) =
        db::satu(&mut tx, sqlx::query("SELECT kode_tpk, nama_tpk FROM m_tpk WHERE UPPER(kode_tpk)=$1").bind(&tujuan)).await?
    else {
        return salah("TPK tujuan tidak dikenal");
    };
    let kode_tujuan = teks(&tpk, "kode_tpk").unwrap_or_default();
    let nama_tujuan = tpk.get("nama_tpk").map(str_py).unwrap_or_else(|| "None".into());

    // _cari_batang() untuk seluruh daftar: batang (id/barcode), lalu potongan → batang induk.
    let besar: Vec<String> = ids.iter().map(|t| t.to_uppercase()).collect::<HashSet<_>>().into_iter().collect();
    const KOLOM: &str = "id_kayu, id_barcode, jenis, kelompok_jenis, volume_m3::float AS volume_m3, status_baris, tpk_hutan";
    let batang = db::semua_di(
        &mut tx,
        sqlx::query(&format!("SELECT {KOLOM} FROM t_lhp_batang WHERE UPPER(id_kayu) = ANY($1) OR UPPER(id_barcode) = ANY($1)"))
            .bind(&besar),
    )
    .await?;
    let mut peta_batang: HashMap<String, &Baris> = HashMap::new();
    for b in &batang {
        for k in ["id_kayu", "id_barcode"] {
            if let Some(x) = teks(b, k) {
                peta_batang.entry(x.to_uppercase()).or_insert(b);
            }
        }
    }
    let cocok_batang = |u: &str| peta_batang.get(u).copied();
    let sisa: Vec<String> = besar.iter().filter(|u| cocok_batang(u).is_none()).cloned().collect();
    let mut potongan: Vec<Baris> = Vec::new();
    let mut induk_map: HashMap<String, Baris> = HashMap::new();
    if !sisa.is_empty() {
        potongan = db::semua_di(
            &mut tx,
            sqlx::query(
                "SELECT id_potongan, id_barcode_potongan, id_batang_induk FROM t_bucking
                 WHERE UPPER(id_potongan) = ANY($1) OR UPPER(COALESCE(id_barcode_potongan,'')) = ANY($1)",
            )
            .bind(&sisa),
        )
        .await?;
        let induk: Vec<String> =
            potongan.iter().filter_map(|p| teks(p, "id_batang_induk")).collect::<HashSet<_>>().into_iter().collect();
        if !induk.is_empty() {
            for b in db::semua_di(
                &mut tx,
                sqlx::query(&format!("SELECT {KOLOM} FROM t_lhp_batang WHERE id_kayu = ANY($1)")).bind(&induk),
            )
            .await?
            {
                induk_map.insert(teks(&b, "id_kayu").unwrap_or_default(), b);
            }
        }
    }
    let cari = |t: &str| -> (Option<Baris>, Option<&'static str>) {
        let u = t.to_uppercase();
        if let Some(b) = cocok_batang(&u) {
            return (Some(b.clone()), None);
        }
        let pot = potongan.iter().find(|p| {
            teks(p, "id_potongan").map(|x| x.to_uppercase()).as_deref() == Some(u.as_str())
                || teks(p, "id_barcode_potongan").unwrap_or_default().to_uppercase() == u
        });
        match pot {
            Some(p) => {
                let b = teks(p, "id_batang_induk").and_then(|i| induk_map.get(&i).cloned());
                (b, Some("potongan bucking, dipindahkan lewat batang induknya"))
            }
            None => (None, None),
        }
    };

    let tambahan = if ket.is_empty() { String::new() } else { format!(" · {ket}") };
    let (mut berhasil, mut dilewati, mut gagal) = (Vec::new(), Vec::new(), Vec::new());
    let mut sudah: HashSet<String> = HashSet::new();
    let mut dipindah: Vec<String> = Vec::new();
    // baris t_scan_log berurutan: KELUAR (bila ada asal) lalu MASUK, per batang
    let (mut l_id, mut l_aksi, mut l_tpk, mut l_ket) = (Vec::new(), Vec::new(), Vec::new(), Vec::new());
    for t in &ids {
        let (b, catatan) = cari(t);
        let Some(b) = b else {
            gagal.push(json!({ "input": t, "alasan": "tidak ditemukan" }));
            continue;
        };
        let idk = teks(&b, "id_kayu").unwrap_or_default();
        if !sudah.insert(idk.clone()) {
            dilewati.push(json!({ "input": t, "id_kayu": idk, "alasan": "ID ganda dalam daftar" }));
            continue;
        }
        if teks(&b, "status_baris").as_deref() == Some("VOID") {
            gagal.push(json!({ "input": t, "id_kayu": idk, "alasan": "batang VOID" }));
            continue;
        }
        let asal = teks(&b, "tpk_hutan");
        if asal.clone().unwrap_or_default().to_uppercase() == kode_tujuan.to_uppercase() {
            dilewati.push(json!({ "input": t, "id_kayu": idk, "alasan": format!("sudah di {nama_tujuan}") }));
            continue;
        }
        dipindah.push(idk.clone());
        let asal_ada = asal.clone().filter(|a| !a.is_empty());
        if let Some(a) = &asal_ada {
            l_id.push(idk.clone());
            l_aksi.push("KELUAR".to_string());
            l_tpk.push(a.clone());
            l_ket.push(format!("Pindah ke {nama_tujuan}{tambahan}"));
        }
        l_id.push(idk.clone());
        l_aksi.push("MASUK".to_string());
        l_tpk.push(kode_tujuan.clone());
        l_ket.push(match &asal_ada {
            Some(a) => format!("Pindah dari {a}{tambahan}"),
            None => format!("Penempatan awal{tambahan}"),
        });
        berhasil.push(json!({
            "input": t, "id_kayu": idk, "jenis": b.get("jenis"),
            "volume_m3": b.get("volume_m3"), "asal": asal, "tujuan": kode_tujuan,
            "catatan": catatan, "status_baris": b.get("status_baris"),
        }));
    }

    if !dipindah.is_empty() {
        db::jalankan(
            &mut tx,
            sqlx::query("UPDATE t_lhp_batang SET tpk_hutan=$1 WHERE id_kayu = ANY($2)").bind(&kode_tujuan).bind(&dipindah),
        )
        .await?;
        let now = sekarang().format("%Y-%m-%d %H:%M:%S%.6f").to_string();
        db::jalankan(
            &mut tx,
            sqlx::query(
                "INSERT INTO t_scan_log (id_kayu, aksi, kode_tpk, no_skshhk, petugas, keterangan, scan_at)
                 SELECT u.i, u.a::aksi_scan, u.k, $5, $6, u.ket, $7::text::timestamp
                 FROM unnest($1::text[], $2::text[], $3::text[], $4::text[]) WITH ORDINALITY AS u(i, a, k, ket, n)
                 ORDER BY u.n",
            )
            .bind(&l_id)
            .bind(&l_aksi)
            .bind(&l_tpk)
            .bind(&l_ket)
            .bind(&no_sk)
            .bind(&petugas)
            .bind(&now),
        )
        .await?;
    }
    tx.commit().await.map_err(db::galat_db)?;

    let vol: f64 = berhasil.iter().map(|x| x.get("volume_m3").and_then(Value::as_f64).unwrap_or(0.0)).sum();
    Ok(Json(json!({
        "ok": true,
        "tujuan": kode_tujuan, "nama_tujuan": tpk.get("nama_tpk"),
        "ringkas": {
            "berhasil": berhasil.len(), "dilewati": dilewati.len(), "gagal": gagal.len(),
            "volume_m3": crate::py::bulat2(vol),
        },
        "berhasil": berhasil, "dilewati": dilewati, "gagal": gagal,
    }))
    .into_response())
}

// ── Riwayat ───────────────────────────────────────────────────────────────

async fn riwayat(_u: AuthUser, State(s): State<AppState>, Query(a): Q) -> Hasil {
    let limit = arg_int(&a, "limit", 50)?.min(200);
    let mut p = Param::default();
    let mut w = vec!["1=1".to_string()];
    if !arg(&a, "aksi").is_empty() {
        w.push(format!("s.aksi={}::text::aksi_scan", p.ikat(Some(arg(&a, "aksi").to_uppercase()))));
    }
    if !arg(&a, "tpk").is_empty() {
        w.push(format!("s.kode_tpk={}", p.ikat_str(arg(&a, "tpk"))));
    }
    if !arg(&a, "tgl_dari").is_empty() {
        w.push(format!("s.scan_at::date>={}::date", p.ikat_str(arg(&a, "tgl_dari"))));
    }
    if !arg(&a, "tgl_ke").is_empty() {
        w.push(format!("s.scan_at::date<={}::date", p.ikat_str(arg(&a, "tgl_ke"))));
    }
    let cari = arg(&a, "q");
    if !cari.is_empty() {
        let like = format!("%{cari}%");
        let (x, y, z) = (p.ikat_str(&like), p.ikat_str(&like), p.ikat_str(&like));
        w.push(format!("(s.id_kayu ILIKE {x} OR l.jenis ILIKE {y} OR s.petugas ILIKE {z})"));
    }
    let lim = p.ikat(Some(limit.to_string()));
    let q = format!(
        "SELECT s.id, s.id_kayu, s.aksi, s.kode_tpk, s.no_skshhk,
                s.petugas, s.keterangan, s.wa_sent, s.scan_at,
                l.jenis, l.kelompok_jenis, l.volume_m3, l.status_baris
         FROM t_scan_log s
         LEFT JOIN t_lhp_batang l ON l.id_kayu=s.id_kayu
         WHERE {}
         ORDER BY s.id DESC LIMIT {lim}::bigint",
        w.join(" AND ")
    );
    Ok(Json(db::daftar(&s.pool, p.kueri(&q)).await?).into_response())
}

async fn riwayat_batang(_u: AuthUser, State(s): State<AppState>, Path(id): Path<String>) -> Hasil {
    Ok(Json(
        db::daftar(
            &s.pool,
            sqlx::query(
                "SELECT id, aksi, kode_tpk, no_skshhk, petugas,
                        keterangan, wa_sent, scan_at
                 FROM t_scan_log WHERE id_kayu=$1 ORDER BY id DESC",
            )
            .bind(id.to_uppercase()),
        )
        .await?,
    )
    .into_response())
}

// ── Konfigurasi WhatsApp ──────────────────────────────────────────────────

async fn wa_config(u: AuthUser, State(s): State<AppState>) -> Hasil {
    u.butuh_role("admin")?;
    // token sengaja tidak dikirim ke peramban
    let mut c = s.pool.acquire().await.map_err(db::galat_db)?;
    let r = db::satu(
        &mut c,
        sqlx::query("SELECT id, device_id, nomor_wa, aktif, keterangan, updated_at FROM m_wa_config LIMIT 1"),
    )
    .await?;
    Ok(Json(Value::Object(r.unwrap_or_default())).into_response())
}

async fn simpan_wa_config(u: AuthUser, State(s): State<AppState>, Badan(d): Badan) -> Hasil {
    u.butuh_role("admin")?;
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    let ada = db::satu(&mut c, sqlx::query("SELECT id FROM m_wa_config LIMIT 1")).await?;
    let cast = |f: &str| if f == "aktif" { "::boolean" } else { "" };
    if let Some(row) = ada {
        let mut p = Param::default();
        let mut sets = Vec::new();
        for f in ["device_id", "token", "nomor_wa", "aktif", "keterangan"] {
            if d.contains_key(f) {
                sets.push(format!("{f}={}{}", p.ikat(sql(d.get(f))), cast(f)));
            }
        }
        if !sets.is_empty() {
            let id = p.ikat(row.get("id").map(str_py));
            let q = format!("UPDATE m_wa_config SET {}, updated_at=NOW() WHERE id={id}::int", sets.join(", "));
            db::jalankan(&mut c, p.kueri(&q)).await?;
        }
    } else {
        let mut p = Param::default();
        let aktif = if d.contains_key("aktif") { sql(d.get("aktif")) } else { Some("false".into()) };
        let q = format!(
            "INSERT INTO m_wa_config (device_id, token, nomor_wa, aktif, keterangan) VALUES ({}, {}, {}, {}::boolean, {})",
            p.ikat(sql(d.get("device_id"))),
            p.ikat(sql(d.get("token"))),
            p.ikat(sql(d.get("nomor_wa"))),
            p.ikat(aktif),
            p.ikat(sql(d.get("keterangan"))),
        );
        db::jalankan(&mut c, p.kueri(&q)).await?;
    }
    Ok(Json(json!({ "ok": true, "pesan": "Konfigurasi WA disimpan" })).into_response())
}

async fn wa_test(u: AuthUser, State(s): State<AppState>, Badan(d): Badan) -> Hasil {
    u.butuh_role("admin")?;
    let nomor = match d.get("nomor") {
        None => String::new(),
        Some(v) if !benar(Some(v)) => String::new(),
        Some(v) => str_py(v),
    };
    let mut c = s.pool.acquire().await.map_err(db::galat_db)?;
    let token = token_wa(&mut c).await?.filter(|t| !t.is_empty());
    drop(c);
    let tolak = |msg: &str| Err(ApiError { status: StatusCode::BAD_REQUEST, body: json!({ "ok": false, "error": msg }) });
    let Some(token) = token else {
        return tolak("Token WA belum dikonfigurasi");
    };
    if nomor.is_empty() {
        return tolak("Nomor tujuan wajib diisi");
    }
    let h = kirim_wa(&nomor, "✅ Pesan uji dari PUHH&IN - PT. ITCI Kartika Utama", &token).await;
    Ok(Json(h).into_response())
}

// ── Excel barcode ─────────────────────────────────────────────────────────

/// Kolom No · ID Batang · ID Barcode, urut sesuai masukan; yang tak dikenal ditulis merah miring.
pub fn barcode_xlsx(ids: &[String], peta: &HashMap<String, Option<String>>) -> Result<Vec<u8>, rust_xlsxwriter::XlsxError> {
    let mut wb = Workbook::new();
    let ws = wb.add_worksheet();
    ws.set_name("Barcode")?;
    ws.set_column_width(0, 6)?;
    ws.set_column_width(1, 22)?;
    ws.set_column_width(2, 34)?;
    let dasar = Format::new().set_font_name("DIN Light").set_border(FormatBorder::Thin).set_border_color(Color::Black);
    let kepala = dasar
        .clone()
        .set_bold()
        .set_font_color(Color::Black)
        .set_background_color(Color::RGB(0x8FAADC))
        .set_align(FormatAlign::Center);
    let hilang = dasar.clone().set_font_color(Color::RGB(0xB91C1C)).set_italic();
    for (c, t) in ["No", "ID Batang", "ID Barcode"].iter().enumerate() {
        ws.write_string_with_format(0, c as u16, *t, &kepala)?;
    }
    for (i, idb) in ids.iter().enumerate() {
        let r = (i + 1) as u32;
        ws.write_number_with_format(r, 0, (i + 1) as f64, &dasar)?;
        ws.write_string_with_format(r, 1, idb, &dasar)?;
        match peta.get(idb) {
            None => ws.write_string_with_format(r, 2, "(tidak ditemukan)", &hilang)?,
            Some(Some(b)) => ws.write_string_with_format(r, 2, b, &dasar)?,
            Some(None) => ws.write_blank(r, 2, &dasar)?,
        };
    }
    wb.save_to_buffer()
}

async fn barcode_excel(_u: AuthUser, State(s): State<AppState>, Query(a): Q) -> Hasil {
    let ids: Vec<String> = arg(&a, "ids")
        .split(|c: char| c.is_whitespace() || c == ',' || c == ';')
        .map(|x| x.trim().to_uppercase())
        .filter(|x| !x.is_empty())
        .collect();
    if ids.is_empty() {
        return salah("Parameter ids kosong");
    }
    let rows = db::semua(
        &s.pool,
        sqlx::query(
            "SELECT id_kayu AS id_batang, id_barcode
             FROM t_lhp_batang WHERE UPPER(id_kayu) = ANY($1)
             UNION ALL
             SELECT id_potongan AS id_batang, id_barcode_potongan AS id_barcode
             FROM t_bucking WHERE UPPER(id_potongan) = ANY($1)",
        )
        .bind(&ids),
    )
    .await?;
    // dict comprehension: baris terakhir dengan kunci sama menang
    let mut peta: HashMap<String, Option<String>> = HashMap::new();
    for r in rows {
        peta.insert(teks(&r, "id_batang").unwrap_or_default().to_uppercase(), teks(&r, "id_barcode"));
    }
    let isi = barcode_xlsx(&ids, &peta).map_err(|e| {
        eprintln!("Galat Excel barcode: {e}");
        galat_500()
    })?;
    Ok((
        [
            (header::CONTENT_TYPE, crate::laporan_xlsx::MIME_XLSX.to_string()),
            (header::CONTENT_DISPOSITION, cd_lampiran("PUHH_Barcode_Batang.xlsx")),
        ],
        isi,
    )
        .into_response())
}

// ── Antrean QR (batch pending) ────────────────────────────────────────────

async fn simpan_batch(u: AuthUser, State(s): State<AppState>, Badan(d): Badan) -> Hasil {
    u.butuh_role("operator")?;
    let ids = ids_upper(d.get("ids"))?;
    if ids.is_empty() {
        return salah("Daftar ID tidak boleh kosong");
    }
    let mut nama = strip_atau_kosong(d.get("nama"))?;
    if nama.is_empty() {
        nama = format!("Batch {}", db::sekarang_wita().format("%d/%m/%Y %H:%M"));
    }
    let ket = if d.contains_key("keterangan") { sql(d.get("keterangan")) } else { Some(String::new()) };
    let opsional = |k: &str| strip_atau_kosong(d.get(k)).map(|t| Some(t).filter(|t| !t.is_empty()));
    let (pembeli, tujuan, alat, kendaraan) =
        (opsional("pembeli")?, opsional("tujuan")?, opsional("alat_angkut")?, opsional("jenis_kendaraan")?);
    let uid = u.0.sub.parse::<i32>().map_err(|_| galat_500())?;

    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    let row = db::satu(
        &mut c,
        sqlx::query(
            "INSERT INTO t_qr_batch (nama, ids_kayu, status, created_by, keterangan,
                                     pembeli, tujuan, alat_angkut, jenis_kendaraan)
             VALUES ($1, $2, 'PENDING', $3, $4, $5, $6, $7, $8)
             RETURNING id, nama, ids_kayu, status, created_at,
                       pembeli, tujuan, alat_angkut, jenis_kendaraan",
        )
        .bind(&nama)
        .bind(&ids)
        .bind(uid)
        .bind(ket.as_deref())
        .bind(pembeli)
        .bind(tujuan)
        .bind(alat)
        .bind(kendaraan),
    )
    .await?
    .ok_or_else(galat_500)?;
    Ok((StatusCode::CREATED, Json(json!({ "ok": true, "batch": row }))).into_response())
}

/// `_hitung_volume()`: total volume dari daftar ID, ≤ 3 kueri.
async fn hitung_volume(c: &mut PgConnection, ids: &[Value], mode: &str) -> Result<Value, ApiError> {
    let mut daftar: Vec<String> = Vec::new();
    for i in ids {
        let t = str_py(i).trim().to_uppercase();
        if !t.is_empty() && !daftar.contains(&t) {
            daftar.push(t);
        }
    }
    let mut volume: HashMap<String, f64> = HashMap::new();
    let mut ketemu: HashSet<String> = HashSet::new();
    let f = |b: &Baris| b.get("v").and_then(Value::as_f64).unwrap_or(0.0);
    let catat = |ketemu: &mut HashSet<String>, b: &Baris, kunci: [&str; 2], daftar: &[String]| {
        for k in kunci {
            let x = b.get(k).map(|v| if v.is_null() { String::new() } else { str_py(v) }).unwrap_or_default().to_uppercase();
            if daftar.contains(&x) {
                ketemu.insert(x);
            }
        }
    };
    let sisa_dari = |ketemu: &HashSet<String>| daftar.iter().filter(|i| !ketemu.contains(*i)).cloned().collect::<Vec<_>>();

    if mode == "pindah" {
        let sisa = daftar.clone();
        for r in db::semua_di(
            c,
            sqlx::query(
                "SELECT id_kayu, id_barcode, volume_m3::float AS v FROM t_lhp_batang
                 WHERE UPPER(id_kayu) = ANY($1) OR UPPER(id_barcode) = ANY($1)",
            )
            .bind(&sisa),
        )
        .await?
        {
            volume.insert(teks(&r, "id_kayu").unwrap_or_default(), f(&r));
            catat(&mut ketemu, &r, ["id_kayu", "id_barcode"], &daftar);
        }
        let sisa = sisa_dari(&ketemu);
        if !sisa.is_empty() {
            let pot = db::semua_di(
                c,
                sqlx::query(
                    "SELECT id_potongan, id_barcode_potongan, id_batang_induk FROM t_bucking
                     WHERE UPPER(id_potongan) = ANY($1)
                        OR UPPER(COALESCE(id_barcode_potongan, '')) = ANY($1)",
                )
                .bind(&sisa),
            )
            .await?;
            let mut induk: HashSet<String> = HashSet::new();
            for r in &pot {
                induk.insert(teks(r, "id_batang_induk").unwrap_or_default());
                catat(&mut ketemu, r, ["id_potongan", "id_barcode_potongan"], &daftar);
            }
            let butuh: Vec<String> = induk.into_iter().filter(|i| !volume.contains_key(i)).collect();
            if !butuh.is_empty() {
                for r in db::semua_di(
                    c,
                    sqlx::query("SELECT id_kayu, volume_m3::float AS v FROM t_lhp_batang WHERE id_kayu = ANY($1)").bind(&butuh),
                )
                .await?
                {
                    volume.insert(teks(&r, "id_kayu").unwrap_or_default(), f(&r));
                }
            }
        }
    } else {
        for r in db::semua_di(
            c,
            sqlx::query("SELECT id_kayu, volume_m3::float AS v FROM t_lhp_batang WHERE id_kayu = ANY($1)").bind(&daftar),
        )
        .await?
        {
            let id = teks(&r, "id_kayu").unwrap_or_default();
            volume.insert(format!("b\u{0}{id}"), f(&r));
            ketemu.insert(id.to_uppercase());
        }
        let sisa = sisa_dari(&ketemu);
        if !sisa.is_empty() {
            for r in db::semua_di(
                c,
                sqlx::query(
                    "SELECT id_potongan, id_barcode_potongan, volume_m3::float AS v FROM t_bucking
                     WHERE id_potongan = ANY($1) OR id_barcode_potongan = ANY($1)",
                )
                .bind(&sisa),
            )
            .await?
            {
                volume.insert(format!("p\u{0}{}", teks(&r, "id_potongan").unwrap_or_default()), f(&r));
                catat(&mut ketemu, &r, ["id_potongan", "id_barcode_potongan"], &daftar);
            }
        }
        let sisa = sisa_dari(&ketemu);
        if !sisa.is_empty() {
            for r in db::semua_di(
                c,
                sqlx::query(
                    "SELECT id_stapel, id_barcode, volume_sm::float AS v FROM t_stapel_meter
                     WHERE id_stapel = ANY($1) OR id_barcode = ANY($1)",
                )
                .bind(&sisa),
            )
            .await?
            {
                volume.insert(format!("s\u{0}{}", teks(&r, "id_stapel").unwrap_or_default()), f(&r));
                catat(&mut ketemu, &r, ["id_stapel", "id_barcode"], &daftar);
            }
        }
    }

    let total: f64 = volume.values().sum();
    Ok(json!({
        "jumlah": daftar.len(),
        "ditemukan": volume.len(),
        "tidak_ditemukan": sisa_dari(&ketemu),
        "total_volume": bulat4(total),
    }))
}

async fn ringkas_volume(_u: AuthUser, State(s): State<AppState>, Badan(d): Badan) -> Hasil {
    let Some(Value::Array(ids)) = d.get("ids") else {
        return salah("ids harus berupa daftar");
    };
    if ids.len() > 500 {
        return salah("Maksimal 500 ID sekaligus");
    }
    let mode = match d.get("mode").and_then(Value::as_str) {
        Some("pindah") => "pindah",
        _ => "qr",
    };
    let mut c = s.pool.acquire().await.map_err(db::galat_db)?;
    Ok(Json(hitung_volume(&mut c, ids, mode).await?).into_response())
}

async fn daftar_batch(_u: AuthUser, State(s): State<AppState>, Query(a): Q) -> Hasil {
    let status = a.get("status").map(|x| x.to_uppercase()).unwrap_or_else(|| "PENDING".into());
    Ok(Json(
        db::daftar(
            &s.pool,
            sqlx::query(
                "SELECT b.id, b.nama, b.ids_kayu, b.status, b.keterangan,
                        b.created_at, b.sent_at,
                        b.pembeli, b.tujuan, b.alat_angkut, b.jenis_kendaraan,
                        u.nama AS created_by_nama,
                        array_length(b.ids_kayu, 1) AS jumlah,
                        (COALESCE((SELECT SUM(l.volume_m3) FROM t_lhp_batang l WHERE l.id_kayu = ANY(b.ids_kayu)), 0)
                       + COALESCE((SELECT SUM(k.volume_m3) FROM t_bucking k WHERE k.id_potongan = ANY(b.ids_kayu)), 0)
                       + COALESCE((SELECT SUM(m.volume_sm) FROM t_stapel_meter m WHERE m.id_stapel = ANY(b.ids_kayu)), 0)
                        )::float AS total_volume
                 FROM t_qr_batch b
                 LEFT JOIN m_user u ON u.id = b.created_by
                 WHERE b.status = $1
                 ORDER BY b.id DESC
                 LIMIT 100",
            )
            .bind(status),
        )
        .await?,
    )
    .into_response())
}

async fn detail_batch(_u: AuthUser, State(s): State<AppState>, Path(bid): Path<i32>) -> Hasil {
    let mut c = s.pool.acquire().await.map_err(db::galat_db)?;
    let Some(batch) = db::satu(&mut c, sqlx::query("SELECT * FROM t_qr_batch WHERE id=$1").bind(bid)).await? else {
        return batch_tak_ada();
    };
    let ids: Vec<String> = match batch.get("ids_kayu") {
        Some(Value::Array(a)) => a.iter().map(|v| v.as_str().map(str::to_string).unwrap_or_else(|| str_py(v))).collect(),
        _ => Vec::new(),
    };
    let (temu, aktif) = cari_banyak(&mut c, &ids).await?;
    drop(c);
    // batch lama bisa tersimpan sebelum ada batas
    let items: Vec<Value> =
        ids.iter().take(crate::py::MAKS_ID).map(|id| kartu(id, temu.get(id), &aktif)).collect::<Result<_, _>>()?;
    Ok(Json(json!({ "batch": batch, "items": items })).into_response())
}

async fn ubah_batch(u: AuthUser, State(s): State<AppState>, Path(bid): Path<i32>, Badan(d): Badan) -> Hasil {
    u.butuh_role("operator")?;
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    if db::satu(&mut c, sqlx::query("SELECT id FROM t_qr_batch WHERE id=$1").bind(bid)).await?.is_none() {
        return batch_tak_ada();
    }
    let mut p = Param::default();
    let mut sets = Vec::new();
    for f in ["nama", "keterangan"] {
        if d.contains_key(f) {
            sets.push(format!("{f}={}", p.ikat(sql(d.get(f)))));
        }
    }
    for f in ["pembeli", "tujuan", "alat_angkut", "jenis_kendaraan"] {
        if d.contains_key(f) {
            let v = strip_atau_kosong(d.get(f))?;
            sets.push(format!("{f}={}", p.ikat(Some(v).filter(|v| !v.is_empty()))));
        }
    }
    let ids = match d.get("ids") {
        Some(Value::Array(_)) => Some(ids_upper(d.get("ids"))?),
        _ => None,
    };
    let n = p.0.len();
    if ids.is_some() {
        sets.push(format!("ids_kayu=${}", n + 1));
    }
    if !sets.is_empty() {
        let id_ke = n + 1 + usize::from(ids.is_some());
        let q = format!("UPDATE t_qr_batch SET {} WHERE id=${id_ke}", sets.join(", "));
        let mut kueri = p.kueri(&q);
        if let Some(ids) = ids {
            kueri = kueri.bind(ids);
        }
        db::jalankan(&mut c, kueri.bind(bid)).await?;
    }
    ok()
}

async fn kirim_batch(u: AuthUser, State(s): State<AppState>, Path(bid): Path<i32>) -> Hasil {
    u.butuh_role("operator")?;
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    if db::satu(&mut c, sqlx::query("SELECT id, status FROM t_qr_batch WHERE id=$1").bind(bid)).await?.is_none() {
        return batch_tak_ada();
    }
    db::jalankan(&mut c, sqlx::query("UPDATE t_qr_batch SET status='TERKIRIM', sent_at=NOW() WHERE id=$1").bind(bid)).await?;
    ok()
}

async fn hapus_batch(u: AuthUser, State(s): State<AppState>, Path(bid): Path<i32>) -> Hasil {
    u.butuh_role("operator")?;
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    if db::satu(&mut c, sqlx::query("SELECT id FROM t_qr_batch WHERE id=$1").bind(bid)).await?.is_none() {
        return batch_tak_ada();
    }
    db::jalankan(&mut c, sqlx::query("DELETE FROM t_qr_batch WHERE id=$1").bind(bid)).await?;
    ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn png_qr_sah() {
        let png = qr_png("1907A01ITCI0000000000796370").unwrap();
        assert_eq!(&png[..8], b"\x89PNG\r\n\x1a\n");
        let dec = png::Decoder::new(std::io::Cursor::new(&png));
        let r = dec.read_info().unwrap();
        let info = r.info();
        assert_eq!(info.width, info.height);
        assert_eq!(info.width % 10, 0);
        assert_eq!(info.bit_depth, png::BitDepth::One);
    }

    /// Gambar dibaca balik oleh pemindai QR: isinya harus persis data yang diminta.
    #[test]
    fn qr_terbaca_kembali() {
        for data in ["1907A01ITCI0000000000796370", "1907A01ITCI0000000000814101.01", "SM260049", "a2559.01"] {
            let png = qr_png(data).unwrap();
            let mut r = png::Decoder::new(std::io::Cursor::new(&png));
            r.set_transformations(png::Transformations::EXPAND);
            let mut r = r.read_info().unwrap();
            let mut buf = vec![0; r.output_buffer_size()];
            let fr = r.next_frame(&mut buf).unwrap();
            let (w, h) = (fr.width as usize, fr.height as usize);
            let mut img = rqrr::PreparedImage::prepare_from_greyscale(w, h, |x, y| buf[y * fr.line_size + x]);
            let grids = img.detect_grids();
            assert_eq!(grids.len(), 1, "{data}");
            assert_eq!(grids[0].decode().unwrap().1, data);
        }
    }

    #[test]
    fn urlencode_seperti_python() {
        assert_eq!(urlencode(&[("target", "0812 3"), ("message", "a&b=ü*")]), "target=0812+3&message=a%26b%3D%C3%BC%2A");
    }

    #[test]
    fn pesan_scan_sama() {
        let p = pesan_scan("A1", "KELUAR", "Meranti", "TPK-X", "Budi", "05/11/2026 08:00");
        assert!(p.starts_with("🟡 *SCAN KAYU - KELUAR*\n"));
        assert!(p.contains("\nID Kayu : *A1*\nJenis   : Meranti\nTPK     : TPK-X\nPetugas : Budi\nWaktu   : 05/11/2026 08:00\n"));
        assert!(p.ends_with("_PUHH&IN · PT. ITCI Kartika Utama_"));
    }

    #[test]
    fn ids_dinormalkan() {
        let v = json!([" a1 ", "", 5, "b2"]);
        assert_eq!(ids_upper(Some(&v)).unwrap(), vec!["A1", "5", "B2"]);
        assert_eq!(ids_pindah(Some(&json!("A1, b2;;c3\nd4"))).unwrap(), vec!["A1", "b2", "c3", "d4"]);
        assert!(ids_pindah(Some(&Value::Null)).unwrap().is_empty());
    }

    #[test]
    fn excel_barcode_terbentuk() {
        let mut peta = HashMap::new();
        peta.insert("A1".to_string(), Some("BC1".to_string()));
        peta.insert("A2".to_string(), None);
        let b = barcode_xlsx(&["A1".into(), "A2".into(), "X".into()], &peta).unwrap();
        assert_eq!(&b[..2], b"PK");
    }
}
