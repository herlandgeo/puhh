//! Layanan `pemasaran` untuk plugin Pemasaran (lewat `plugin_host`). Tiga kelompok:
//!
//! * **stok** — stok kayu berdiameter ≥ 40 cm: batang AKTIF utuh, ditambah potongan bucking AKTIF
//!   bila induknya ≥ 40 cm (potongan ikut stok karena induknya termasuk kelas 40 cm up).
//! * **baca** — pembacaan data buyers, kontrak/PO, BAP, PSDH/DR, rekap & nominal penjualan. Tidak
//!   menduplikasi kueri: permintaan diteruskan ke endpoint JSON yang sudah ada, sebagai akun pengguna
//!   (hak akses dan penjagaan rute tetap berlaku), dan hanya jalur dari daftar `BACA` yang diizinkan.
//! * **ajukan** — tulisan buyers/kontrak/harga. Tidak pernah langsung menulis: setiap permintaan
//!   masuk `t_persetujuan` (modul `pemasaran`) dan baru dijalankan setelah disetujui penyetuju yang
//!   ditentukan di Alur Persetujuan (mis. Manager Pemasaran) atau superadmin.

use crate::auth::AppState;
use crate::db;
use crate::guard::{ApiError, AuthUser};
use crate::persetujuan::{self, Catatan, MODUL_PEMASARAN};
use axum::http::{Method, StatusCode};
use serde_json::{json, Value};

/// Diameter minimum (cm) kelas "40 up" yang masuk stok pemasaran.
pub const DIAMETER_MIN: f64 = 40.0;

/// Jalur GET yang boleh dibaca plugin: sama dengan layar Pembeli, Penjualan, dan Laporan.
const BACA: &[&str] = &[
    "/api/customer",
    "/api/laporan/bap",
    "/api/laporan/psdh",
    "/api/laporan/nominal-penjualan",
    "/api/laporan/rekap-bulanan/preview",
    "/api/master/blok",
    "/api/penjualan/rekap",
    "/api/penjualan/rekap_skshhk",
    "/api/penjualan/stats",
    "/api/persetujuan",
];

/// Jalur baca yang diizinkan (tanpa berkas unduhan/ekspor/pratinjau).
pub fn baca_boleh(jalur: &str) -> bool {
    let path = jalur.split_once('?').map_or(jalur, |(p, _)| p);
    let di_daftar = BACA.iter().any(|p| path == *p || path.starts_with(&format!("{p}/")));
    // rekap bulanan memang pratinjau JSON (sheet & baris); pratinjau HTML BAP lewat `unduh`, bukan di sini
    let pratinjau_json = path.starts_with("/api/laporan/rekap-bulanan/");
    let berkas = ["/download", "/export", "/lampiran", "/bapb"].iter().any(|k| path.contains(k))
        || (path.contains("/preview") && !pratinjau_json);
    di_daftar && !berkas && !path.contains("..")
}

/// Berkas unduhan/pratinjau yang boleh diambil plugin (Excel, PDF, dan pratinjau HTML BAP).
/// Tiap jalur persis; BAP berbentuk `/api/laporan/bap/{id_ba}/(preview|download)` (id_ba: huruf, angka, '-', '_').
const UNDUH: &[&str] = &[
    "/api/laporan/rekap-bulanan/download",
    "/api/laporan/nominal-penjualan/download",
    "/api/laporan/psdh/download",
    "/api/penjualan/rekap-skshhk/export",
    "/api/dashboard/report/excel",
    "/api/dashboard/report/pdf",
];

pub fn unduh_boleh(jalur: &str) -> bool {
    let path = jalur.split_once('?').map_or(jalur, |(p, _)| p);
    if UNDUH.contains(&path) {
        return true;
    }
    let bagian: Vec<&str> = path.split('/').collect();
    matches!(bagian.as_slice(), ["", "api", "laporan", "bap", id, "preview" | "download"]
        if !id.is_empty() && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_'))
}

/// Jalur `/api/preview?target=…` untuk pratinjau berkas unduhan (tombol Pratinjau aplikasi utama).
/// `target` dikodekan supaya `?`, `=`, `&` di dalamnya tidak terbaca sebagai parameter milik `/api/preview`.
fn kode_target(t: &str) -> String {
    t.replace('%', "%25").replace('?', "%3F").replace('=', "%3D").replace('&', "%26")
}

/// Ambil berkas: pratinjau HTML dikembalikan sebagai teks; berkas lain dalam base64 beserta namanya.
/// Pratinjau = `jalur: "/api/preview"` + `target` (jalur unduhan yang juga harus lolos `unduh_boleh`).
pub async fn unduh(s: &AppState, u: &AuthUser, a: &Value) -> Result<Value, ApiError> {
    use base64::Engine;
    let jalur = a.get("jalur").and_then(Value::as_str).unwrap_or("");
    let jalur = if jalur == "/api/preview" {
        let target = a.get("target").and_then(Value::as_str).unwrap_or("");
        if !unduh_boleh(target) {
            return Err(ApiError::new(StatusCode::FORBIDDEN, "Berkas ini tidak tersedia untuk plugin Pemasaran"));
        }
        format!("/api/preview?target={}", kode_target(target))
    } else if unduh_boleh(jalur) {
        jalur.to_string()
    } else {
        return Err(ApiError::new(StatusCode::FORBIDDEN, "Berkas ini tidak tersedia untuk plugin Pemasaran"));
    };
    let jalur = jalur.as_str();
    let (kode, tipe, isi) = persetujuan::ambil_sebagai(s, &u.0, Method::GET, jalur, None, Vec::new())
        .await
        .map_err(|e| ApiError::new(StatusCode::BAD_GATEWAY, &e))?;
    if !(200..300).contains(&kode) {
        let pesan = serde_json::from_slice::<Value>(&isi)
            .ok()
            .and_then(|v| v.get("error").and_then(Value::as_str).map(String::from))
            .unwrap_or_else(|| "Berkas belum bisa dibuat".to_string());
        return Err(ApiError::new(StatusCode::from_u16(kode).unwrap_or(StatusCode::BAD_GATEWAY), &pesan));
    }
    if tipe.starts_with("text/html") {
        return Ok(json!({ "tipe": "html", "teks": String::from_utf8_lossy(&isi) }));
    }
    Ok(json!({
        "tipe": tipe,
        "nama": nama_berkas(jalur, &tipe),
        "base64": base64::engine::general_purpose::STANDARD.encode(&isi),
    }))
}

/// Nama unduhan dari jalur (`/api/laporan/bap/42/download` → `laporan-bap-42-download.docx`).
fn nama_berkas(jalur: &str, tipe: &str) -> String {
    let path = jalur.split_once('?').map_or(jalur, |(p, _)| p);
    let slug = path.trim_start_matches("/api/").replace('/', "-");
    let ext = if tipe.contains("pdf") {
        "pdf"
    } else if tipe.contains("spreadsheet") {
        "xlsx"
    } else if tipe.contains("wordprocessing") {
        "docx"
    } else {
        "bin"
    };
    format!("{slug}.{ext}")
}

/// Tulisan yang boleh diajukan plugin: buyers & kontrak di bawah `/api/customer` (tanpa hapus).
pub fn ajukan_boleh(metode: &str, jalur: &str) -> bool {
    matches!(metode, "POST" | "PUT")
        && !jalur.contains('?')
        && !jalur.contains("..")
        && (jalur == "/api/customer" || jalur.starts_with("/api/customer/"))
}

/// Batang & potongan stok dengan diameter dalam ($1, $2]: batang AKTIF utuh + potongan bucking AKTIF,
/// masing-masing menurut diameternya SENDIRI — sama dengan Stok Kayu LHP (`lhp::stok`, `sql_kelas_expr`:
/// ≤39 = 30-39 cm, jadi "40 up" = diameter > 39). Dulu potongan dipilih menurut diameter induknya,
/// sehingga total plugin berbeda dari stok LHP.
const SQL_STOK: &str = "
SELECT b.id_kayu AS id, 'batang' AS asal, b.kelompok_jenis, b.no_lhp, b.id_barcode,
       b.diameter_rata_cm::float8 AS diameter, b.volume_m3::float8 AS volume
  FROM t_lhp_batang b
 WHERE b.status_baris = 'AKTIF' AND b.diameter_rata_cm > $1 AND b.diameter_rata_cm <= $2
UNION ALL
SELECT k.id_potongan, 'bucking', induk.kelompok_jenis, induk.no_lhp, k.id_barcode_potongan,
       k.diameter_rata_cm::float8, k.volume_m3::float8
  FROM t_bucking k JOIN t_lhp_batang induk ON induk.id_kayu = k.id_batang_induk
 WHERE k.status = 'AKTIF' AND k.diameter_rata_cm > $1 AND k.diameter_rata_cm <= $2";

/// Batas atas "tanpa batas" untuk rentang 40 cm up.
const TANPA_BATAS: f64 = 1.0e9;

/// Ringkasan satu rentang diameter (`lo`/`hi` = placeholder batas): total, per kelompok jenis, per kelas.
fn sql_ringkas(lo: &str, hi: &str) -> String {
    let src = format!("({}) s", SQL_STOK.replace("$1", lo).replace("$2", hi));
    format!(
        "json_build_object(
           'total', (SELECT json_build_object('batang', COUNT(*), 'volume', COALESCE(SUM(volume),0)::float8,
                                              'dari_bucking', COUNT(*) FILTER (WHERE asal = 'bucking')) FROM {src}),
           'per_kelompok', (SELECT COALESCE(json_agg(x ORDER BY x.kelompok_jenis, x.asal), '[]'::json) FROM (
               SELECT COALESCE(kelompok_jenis,'-') AS kelompok_jenis, asal, COUNT(*)::bigint AS batang,
                      COALESCE(SUM(volume),0)::float8 AS volume FROM {src} GROUP BY 1, 2) x),
           'per_kelas', (SELECT COALESCE(json_agg(x ORDER BY x.kelas), '[]'::json) FROM (
               SELECT CASE WHEN diameter > 59 THEN '60 cm up' WHEN diameter > 49 THEN '50-59 cm'
                           WHEN diameter > 39 THEN '40-49 cm' ELSE '30-39 cm' END AS kelas,
                      COUNT(*)::bigint AS batang, COALESCE(SUM(volume),0)::float8 AS volume FROM {src} GROUP BY 1) x))"
    )
}

/// Stok ≥ 40 cm (utama, dengan daftar batang) dan stok 30–39 cm (terpisah, tanpa daftar).
/// SATU kueri: dulu 7 perjalanan berurutan ke basis data jauh membuat dashboard plugin terasa berat.
pub async fn stok(s: &AppState, a: &Value) -> Result<Value, ApiError> {
    let batas = a.get("batas").and_then(Value::as_i64).unwrap_or(500).clamp(1, 2000);
    // `min` = mulai diameter: hanya 30 atau 40 (bawaan); nilai lain diabaikan
    let min = match a.get("min").and_then(|v| v.as_f64().or_else(|| v.as_str().and_then(|t| t.parse().ok()))) {
        Some(m) if m == 30.0 => 30.0,
        _ => DIAMETER_MIN,
    };
    let sql = format!(
        "SELECT {} AS utama, {} AS kelas_30,
                (SELECT COALESCE(json_agg(d), '[]'::json) FROM (
                    SELECT * FROM ({SQL_STOK}) s ORDER BY volume DESC NULLS LAST, id LIMIT {batas}) d) AS batang",
        sql_ringkas("$1", "$2"),
        sql_ringkas("$3", "$4"),
    );
    let (utama, kelas_30, daftar): (Value, Value, Value) = sqlx::query_as(&sql)
        // batas bawah eksklusif = kelas mulai − 1 (kelas 40-49 = diameter > 39)
        .bind(min - 1.0)
        .bind(TANPA_BATAS)
        .bind(29.0f64)
        .bind(DIAMETER_MIN - 1.0)
        .persistent(false)
        .fetch_one(&s.pool)
        .await
        .map_err(db::galat_db)?;
    Ok(json!({
        "diameter_min": min,
        "total": utama["total"],
        "per_kelompok": utama["per_kelompok"],
        "per_kelas": utama["per_kelas"],
        "batang": daftar,
        "batas": batas,
        "kelas_30": kelas_30,
    }))
}

/// Tiap batang LHP (bukan VOID) dan potongan bucking ≥ diameter `$2` sebagai satu peristiwa masuk–keluar.
/// Batang masuk pada tanggal LHP, keluar pada peristiwa PERTAMA: terjual, di-bucking, atau diafkir;
/// potongan masuk pada tanggal bucking, keluar saat terjual/diafkir (aturan stok Rekap Bulanan & tren
/// stok Dashboard). Keluar sebelum masuk (salah tanggal) dianggap pada tanggal masuk, jadi
/// stok awal + masuk − keluar = stok akhir selalu tepat.
const SQL_MUTASI: &str = "
WITH b AS (
  SELECT make_date($1::int, m, 1) AS awal, (make_date($1::int, m, 1) + INTERVAL '1 month - 1 day')::date AS akhir
  FROM generate_series(1, 12) m WHERE make_date($1::int, m, 1) <= (NOW() AT TIME ZONE 'Asia/Makassar')::date
), jual AS (
  SELECT id_kayu, is_bucking, MIN(tanggal_skshhk) AS t FROM t_penjualan GROUP BY 1, 2
), afk AS (
  SELECT ab.id_kayu, ab.is_bucking, MIN(a.tanggal) AS t FROM t_afkir_kb_batang ab JOIN t_afkir_kb a ON a.id = ab.afkir_id GROUP BY 1, 2
), bck AS (
  SELECT k.id_batang_induk AS id, MIN(COALESCE(k.tanggal_bucking, l.tanggal_lhp, l.created_at::date)) AS t
  FROM t_bucking k JOIN t_lhp_batang l ON l.id_kayu = k.id_batang_induk GROUP BY 1
), item AS (
  SELECT COALESCE(l.kelompok_jenis, 'RC') AS kel, l.volume_m3 AS vol, 'lhp' AS jm,
         COALESCE(l.tanggal_lhp, l.created_at::date) AS masuk, x.t AS keluar, x.j AS jk
  FROM t_lhp_batang l
  LEFT JOIN jual j ON j.id_kayu = l.id_kayu AND NOT j.is_bucking
  LEFT JOIN afk f ON f.id_kayu = l.id_kayu AND NOT f.is_bucking
  LEFT JOIN bck ON bck.id = l.id_kayu
  LEFT JOIN LATERAL (SELECT v.t, v.j FROM (VALUES (j.t, 'jual'), (bck.t, 'bucking'), (f.t, 'afkir')) v(t, j)
                     WHERE v.t IS NOT NULL ORDER BY v.t LIMIT 1) x ON TRUE
  WHERE l.status_baris <> 'VOID' AND l.diameter_rata_cm > $2
  UNION ALL
  SELECT COALESCE(i.kelompok_jenis, 'RC'), k.volume_m3, 'bucking',
         COALESCE(k.tanggal_bucking, i.tanggal_lhp, i.created_at::date), x.t, x.j
  FROM t_bucking k JOIN t_lhp_batang i ON i.id_kayu = k.id_batang_induk
  LEFT JOIN jual j ON j.id_kayu = k.id_potongan AND j.is_bucking
  LEFT JOIN afk f ON f.id_kayu = k.id_potongan AND f.is_bucking
  LEFT JOIN LATERAL (SELECT v.t, v.j FROM (VALUES (j.t, 'jual'), (f.t, 'afkir')) v(t, j)
                     WHERE v.t IS NOT NULL ORDER BY v.t LIMIT 1) x ON TRUE
  WHERE k.diameter_rata_cm > $2
), ev AS (
  SELECT kel, vol, jm, masuk, CASE WHEN keluar < masuk THEN masuk ELSE keluar END AS keluar, jk FROM item
)
SELECT COALESCE(json_agg(r ORDER BY r.bulan, r.kelompok), '[]'::json) FROM (
  SELECT TO_CHAR(b.awal, 'YYYY-MM') AS bulan, e.kel AS kelompok,
         ROUND(COALESCE(SUM(e.vol) FILTER (WHERE e.masuk < b.awal AND (e.keluar IS NULL OR e.keluar >= b.awal)), 0), 2)::float8 AS awal,
         ROUND(COALESCE(SUM(e.vol) FILTER (WHERE e.masuk BETWEEN b.awal AND b.akhir AND e.jm = 'lhp'), 0), 2)::float8 AS masuk_lhp,
         ROUND(COALESCE(SUM(e.vol) FILTER (WHERE e.masuk BETWEEN b.awal AND b.akhir AND e.jm = 'bucking'), 0), 2)::float8 AS masuk_bucking,
         ROUND(COALESCE(SUM(e.vol) FILTER (WHERE e.keluar BETWEEN b.awal AND b.akhir AND e.jk = 'jual'), 0), 2)::float8 AS keluar_jual,
         ROUND(COALESCE(SUM(e.vol) FILTER (WHERE e.keluar BETWEEN b.awal AND b.akhir AND e.jk = 'bucking'), 0), 2)::float8 AS keluar_bucking,
         ROUND(COALESCE(SUM(e.vol) FILTER (WHERE e.keluar BETWEEN b.awal AND b.akhir AND e.jk = 'afkir'), 0), 2)::float8 AS keluar_afkir,
         ROUND(COALESCE(SUM(e.vol) FILTER (WHERE e.masuk <= b.akhir AND (e.keluar IS NULL OR e.keluar > b.akhir)), 0), 2)::float8 AS akhir
  FROM b CROSS JOIN ev e
  WHERE e.masuk <= b.akhir AND (e.keluar IS NULL OR e.keluar >= b.awal)
  GROUP BY b.awal, e.kel
) r";

/// Mutasi stok bulanan (volume m³) satu tahun per kelompok jenis: stok awal, masuk (LHP, potongan
/// bucking), keluar (terjual, di-bucking, diafkir), stok akhir. SATU kueri. `min` sama dengan `stok`.
pub async fn mutasi(s: &AppState, a: &Value) -> Result<Value, ApiError> {
    let tahun = a.get("tahun").and_then(Value::as_i64).filter(|t| (2000..=2200).contains(t))
        .ok_or_else(|| ApiError::new(StatusCode::BAD_REQUEST, "Tahun tidak sah"))?;
    let min = match a.get("min").and_then(Value::as_f64) {
        Some(m) if m == 30.0 => 30.0,
        Some(m) if m == 0.0 => 0.0,
        _ => DIAMETER_MIN,
    };
    let (rows,): (Value,) = sqlx::query_as(SQL_MUTASI)
        .bind(tahun as i32)
        .bind(if min > 0.0 { min - 1.0 } else { -1.0 })
        .persistent(false)
        .fetch_one(&s.pool)
        .await
        .map_err(db::galat_db)?;
    Ok(json!({ "tahun": tahun, "diameter_min": min, "bulan": rows }))
}

fn laporan_wajar(v: &Value, dalam: usize) -> bool {
    match v {
        Value::String(t) => t.len() <= 300,
        Value::Array(a) => dalam < 6 && a.len() <= 2_000 && a.iter().all(|x| laporan_wajar(x, dalam + 1)),
        Value::Object(o) => dalam < 6 && o.len() <= 100 && o.values().all(|x| laporan_wajar(x, dalam + 1)),
        _ => true,
    }
}

/// Laporan PDF dari data yang tampil di plugin (isinya dikirim plugin; tidak ada kueri tambahan).
pub async fn pdf(_s: &AppState, a: &Value) -> Result<Value, ApiError> {
    use base64::Engine;
    let laporan = a.get("laporan").cloned().unwrap_or(Value::Null);
    if !laporan.is_object() {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "Data laporan tidak lengkap"));
    }
    let tahun = laporan.get("tahun").and_then(Value::as_i64).unwrap_or(0);
    // isi dikirim plugin apa adanya: batasi jumlah baris dan panjang teksnya
    if !laporan_wajar(&laporan, 0) {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "Data laporan terlalu besar"));
    }
    let bytes = tokio::task::spawn_blocking(move || crate::dash_pdf::susun_pemasaran(&laporan))
        .await
        .ok()
        .and_then(Result::ok)
        .ok_or_else(|| ApiError::new(StatusCode::INTERNAL_SERVER_ERROR, "PDF laporan pemasaran gagal dibuat"))?;
    Ok(json!({
        "tipe": "application/pdf",
        "nama": format!("laporan-pemasaran-{tahun}.pdf"),
        "base64": base64::engine::general_purpose::STANDARD.encode(&bytes),
    }))
}

/// Baca jalur JSON dengan akun pengguna. Galat dari endpoint diteruskan sebagai pesan.
pub async fn baca(s: &AppState, u: &AuthUser, a: &Value) -> Result<Value, ApiError> {
    let jalur = a.get("jalur").and_then(Value::as_str).unwrap_or("");
    if !baca_boleh(jalur) {
        return Err(ApiError::new(StatusCode::FORBIDDEN, "Jalur ini tidak tersedia untuk plugin Pemasaran"));
    }
    let (kode, isi) = persetujuan::kirim_sebagai(s, &u.0, Method::GET, jalur, None, Vec::new())
        .await
        .map_err(|e| ApiError::new(StatusCode::BAD_GATEWAY, &e))?;
    if !(200..300).contains(&kode) {
        let pesan = isi.get("error").and_then(Value::as_str).unwrap_or("Gagal membaca data");
        return Err(ApiError::new(StatusCode::from_u16(kode).unwrap_or(StatusCode::BAD_GATEWAY), pesan));
    }
    Ok(isi)
}

/// Catat tulisan sebagai pengajuan menunggu persetujuan. Tidak menjalankan apa pun sekarang.
pub async fn ajukan(s: &AppState, u: &AuthUser, a: &Value) -> Result<Value, ApiError> {
    let metode = a.get("metode").and_then(Value::as_str).unwrap_or("").to_uppercase();
    let jalur = a.get("jalur").and_then(Value::as_str).unwrap_or("").to_string();
    if !ajukan_boleh(&metode, &jalur) {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "Tulisan ini tidak bisa diajukan dari plugin Pemasaran"));
    }
    let badan = a.get("badan").cloned().unwrap_or_else(|| json!({}));
    let bytes = serde_json::to_vec(&badan).map_err(|e| ApiError::new(StatusCode::BAD_REQUEST, &e.to_string()))?;
    let method = Method::from_bytes(metode.as_bytes()).map_err(|_| ApiError::new(StatusCode::BAD_REQUEST, "Metode tidak dikenal"))?;
    let ringkasan = persetujuan::ringkas(&method, &jalur, Some(&badan), None);
    let c = &u.0;
    let id = persetujuan::catat(
        &s.pool,
        Catatan {
            modul: MODUL_PEMASARAN.to_string(),
            ringkasan,
            metode,
            jalur,
            content_type: Some("application/json".to_string()),
            badan: bytes,
            badan_json: Some(badan),
            berkas: None,
            diajukan_oleh: c.sub.parse().ok(),
            diajukan_nama: c.nama.clone().or(c.username.clone()).unwrap_or_default(),
            diajukan_role: c.role.clone().unwrap_or_default(),
        },
    )
    .await
    .map_err(db::galat_db)?;
    Ok(json!({
        "id_persetujuan": id,
        "status": "menunggu",
        "pesan": format!("Dikirim untuk persetujuan (No. {id}). Data masuk setelah disetujui."),
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn baca_hanya_jalur_data_bukan_berkas() {
        assert!(baca_boleh("/api/customer"));
        assert!(baca_boleh("/api/master/blok"));
        assert!(baca_boleh("/api/customer/3/po?x=1"));
        assert!(baca_boleh("/api/laporan/psdh?tgl_dari=2026-01-01"));
        assert!(baca_boleh("/api/penjualan/rekap?tahun=2026"));
        assert!(!baca_boleh("/api/laporan/psdh/download?tahun=2026"));
        assert!(!baca_boleh("/api/laporan/bap/4/download"));
        assert!(!baca_boleh("/api/penjualan/rekap-skshhk/export"));
        assert!(baca_boleh("/api/laporan/rekap-bulanan/preview?tahun=2026&bulan=10"));
        assert!(!baca_boleh("/api/laporan/bap/42/preview"));
        assert!(!baca_boleh("/api/master/jenis"));
        assert!(!baca_boleh("/api/customer/../master"));
    }

    #[test]
    fn unduh_hanya_berkas_laporan_dan_bap_berangka() {
        assert!(unduh_boleh("/api/laporan/rekap-bulanan/download?tahun=2026&bulan=10"));
        assert!(unduh_boleh("/api/dashboard/report/pdf?tahun=2026&bulan=10"));
        assert!(unduh_boleh("/api/laporan/bap/42/preview"));
        assert!(unduh_boleh("/api/laporan/bap/423-BA-27102026/download"));
        assert!(!unduh_boleh("/api/laporan/bap/a%20b/download"));
        assert!(!unduh_boleh("/api/laporan/bap/../download"));
        assert!(!unduh_boleh("/api/laporan/bap/42/bapb"));
        assert!(!unduh_boleh("/api/laporan/bap/preview"));
        assert!(!unduh_boleh("/api/master/jenis"));
        assert!(!unduh_boleh("/api/customer/3/po"));
    }

    #[test]
    fn pratinjau_hanya_untuk_berkas_unduhan() {
        assert!(unduh_boleh("/api/laporan/rekap-bulanan/download?tahun=2026&bulan=10"));
        assert!(!unduh_boleh("/api/preview"));
        assert!(!unduh_boleh("/api/customer"));
        assert_eq!(kode_target("/api/x?a=1&b=2"), "/api/x%3Fa%3D1%26b%3D2");
    }

    #[test]
    fn ajukan_hanya_tulis_buyers_kontrak() {
        assert!(ajukan_boleh("POST", "/api/customer"));
        assert!(ajukan_boleh("POST", "/api/customer/3/po"));
        assert!(ajukan_boleh("PUT", "/api/customer/3/po/9/blok"));
        assert!(!ajukan_boleh("DELETE", "/api/customer/3"));
        assert!(!ajukan_boleh("GET", "/api/customer/3"));
        assert!(!ajukan_boleh("POST", "/api/master/jenis"));
        assert!(!ajukan_boleh("POST", "/api/customer?x=1"));
    }
}
