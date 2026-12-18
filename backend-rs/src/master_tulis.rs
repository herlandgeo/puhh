//! `/api/master/*` — bagian TULIS (POST/PUT/DELETE), padanan `routes/master.py`.
//!
//! Aturan penerjemahan dari Python:
//! - validasi, urutan pemeriksaan, pesan galat, dan kode status disalin apa adanya;
//! - nilai dikirim ke SQL sebagai teks lalu di-cast (`py::sql`), seperti literal psycopg2;
//! - `str(x)`, `int(x)`, `float(x)`, `x or y` memakai semantik Python (`crate::py`).
//!
//! Satu perbedaan disengaja: `sync-kelompok` memakai satu UPDATE per tabel (8 perintah),
//! bukan per jenis × tabel. Hasilnya sama karena `nama_jenis` unik tanpa memandang huruf;
//! jumlah perjalanan ke Supabase turun dari ±8×N jadi 8.
//!
//! `/rencana-operasional/upload`, dan `/template`-nya).

use crate::auth::AppState;
use crate::db::{self, Param};
use crate::guard::{ApiError, AuthUser};
use crate::py::{benar, float_py, int_py, kosong, repr_float, sql, str_py, teks_atau_none, teks_strip, Badan};
use axum::{
    extract::{Path, State},
    http::StatusCode,
    response::{IntoResponse, Response},
    routing::{delete, get, post, put},
    Json, Router,
};
use serde_json::{json, Map, Value};

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/master/blok", post(tambah_blok))
        .route("/api/master/blok/{kode}", put(edit_blok).delete(hapus_blok))
        .route("/api/master/blok/{kode}/carry-over", get(pratinjau_co).post(carry_over))
        .route("/api/master/blok/sync", post(sync_blok))
        .route("/api/master/blok/sync-dari-pengukuran", post(sync_blok))
        .route("/api/master/jenis", post(tambah_jenis))
        .route("/api/master/jenis/{kode}", put(edit_jenis))
        .route("/api/master/jenis/sync-kelompok", post(sync_kelompok))
        .route("/api/master/jenis/sync-dari-pengukuran", post(sync_jenis_dari_pengukuran))
        .route("/api/master/tarif-psdh", post(upsert_tarif_psdh))
        .route("/api/master/tarif-psdh/{id}", delete(delete_tarif_psdh))
        .route("/api/master/luas-petak", post(upsert_luas_petak))
        .route("/api/master/luas-petak/{id}", delete(delete_luas_petak))
        .route("/api/master/tpk", post(tambah_tpk))
        .route("/api/master/tpk/{kode}", put(edit_tpk))
        .route("/api/master/tpn", post(tambah_tpn))
        .route("/api/master/tpn/{kode}", put(edit_tpn).delete(delete_tpn))
        .route("/api/master/kontraktor", post(tambah_kontraktor))
        .route("/api/master/kontraktor/{kode}", put(edit_kontraktor))
        .route("/api/master/petugas", post(tambah_petugas))
        .route("/api/master/petugas/{id}", put(edit_petugas).delete(delete_petugas))
        .route("/api/master/rencana-operasional", post(tambah_rencana_op))
        .route("/api/master/rencana-operasional/{id}", put(edit_rencana_op).delete(delete_rencana_op))
}

type Hasil = Result<Response, ApiError>;
type D = Map<String, Value>;

const IZIN: &str = "master_data";

fn ok() -> Hasil {
    Ok(Json(json!({ "ok": true })).into_response())
}
fn dibuat(v: Value) -> Hasil {
    Ok((StatusCode::CREATED, Json(v)).into_response())
}
fn galat(status: StatusCode, msg: &str) -> Hasil {
    Err(ApiError::new(status, msg))
}
fn salah(msg: &str) -> Hasil {
    galat(StatusCode::BAD_REQUEST, msg)
}
fn baris(r: Option<db::Baris>) -> Value {
    r.map(Value::Object).unwrap_or(Value::Null)
}
/// `for f, l in [...]: if not d.get(f): return 400 "<l> wajib diisi"`.
fn wajib(d: &D, kolom: &[(&str, &str)]) -> Result<(), ApiError> {
    for (f, l) in kolom {
        if !benar(d.get(*f)) {
            return Err(ApiError::new(StatusCode::BAD_REQUEST, &format!("{l} wajib diisi")));
        }
    }
    Ok(())
}
/// Tambah `kolom=$n<cast>` ke daftar SET.
fn set(p: &mut Param, sets: &mut Vec<String>, kolom: &str, cast: &str, v: Option<String>) {
    let n = p.ikat(v);
    sets.push(format!("{kolom}={n}{cast}"));
}

// ── BLOK RKT ───────────────────────────────────────────────

const JENIS_HUTAN_BLOK: [&str; 3] = ["THPB", "TPTJ", "HTI"];

/// `_luas_blok`: kosong → None, selain itu angka ≥ 0.
fn luas_blok(v: Option<&Value>) -> Result<Option<f64>, ApiError> {
    match v {
        None | Some(Value::Null) => return Ok(None),
        Some(Value::String(s)) if s.trim().is_empty() => return Ok(None),
        _ => {}
    }
    let n: f64 = str_py(v.unwrap())
        .trim()
        .replace(',', ".")
        .parse()
        .map_err(|_| ApiError::new(StatusCode::BAD_REQUEST, "Luas (Ha) harus berupa angka"))?;
    if !n.is_finite() || n < 0.0 {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "Luas (Ha) harus angka positif"));
    }
    Ok(Some(n))
}

fn pesan_jenis_hutan() -> String {
    format!("Jenis hutan harus salah satu dari {}", JENIS_HUTAN_BLOK.join(", "))
}

async fn tambah_blok(u: AuthUser, State(s): State<AppState>, Badan(d): Badan) -> Hasil {
    u.butuh_role("operator")?;
    u.butuh_izin(&s.pool, IZIN).await?;
    let kode = teks_strip(&d, "kode_blok");
    let nama = teks_strip(&d, "nama_blok");
    if kode.is_empty() {
        return salah("Kode Blok wajib diisi");
    }
    if nama.is_empty() {
        return salah("Nama Blok wajib diisi");
    }
    let jenis = Some(teks_strip(&d, "jenis_hutan")).filter(|j| !j.is_empty()).unwrap_or_else(|| "THPB".into());
    if !JENIS_HUTAN_BLOK.contains(&jenis.as_str()) {
        return salah(&pesan_jenis_hutan());
    }
    let luas = luas_blok(d.get("luas_ha"))?;
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    // Pembanding tak peka huruf: "thpb-x" dan "THPB-X" dianggap blok yang sama.
    if db::satu(&mut c, sqlx::query("SELECT 1 FROM m_blok_rkt WHERE LOWER(kode_blok)=LOWER($1)").bind(&kode))
        .await?
        .is_some()
    {
        return galat(StatusCode::CONFLICT, "Kode blok sudah ada (huruf besar/kecil tidak dibedakan)");
    }
    let tahun = teks_atau_none(&d, "tahun_rkt");
    if tahun.as_deref().is_some_and(tahun_panjang) {
        return salah("Tahun RKT tidak valid");
    }
    let r = db::satu(
        &mut c,
        sqlx::query(
            "INSERT INTO m_blok_rkt(kode_blok,nama_blok,tahun_rkt,luas_ha,jenis_hutan)
             VALUES($1,$2,$3,$4::numeric,$5) RETURNING *",
        )
        .bind(&kode)
        .bind(&nama)
        .bind(tahun)
        .bind(luas.map(repr_float))
        .bind(&jenis),
    )
    .await?;
    dibuat(json!({ "ok": true, "data": baris(r) }))
}

/// Angka tahun dipakai sebagai kunci urut (int) di semua daftar blok: terlalu panjang = daftar gagal total.
fn tahun_panjang(t: &str) -> bool {
    t.chars().filter(char::is_ascii_digit).count() > 8
}

async fn edit_blok(u: AuthUser, State(s): State<AppState>, Path(kode): Path<String>, Badan(d): Badan) -> Hasil {
    u.butuh_role("operator")?;
    u.butuh_izin(&s.pool, IZIN).await?;
    if teks_atau_none(&d, "tahun_rkt").as_deref().is_some_and(tahun_panjang) {
        return salah("Tahun RKT tidak valid");
    }
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    if db::satu(&mut c, sqlx::query("SELECT 1 FROM m_blok_rkt WHERE kode_blok=$1").bind(&kode)).await?.is_none() {
        return galat(StatusCode::NOT_FOUND, "Blok tidak ditemukan");
    }
    let (mut p, mut sets) = (Param::default(), Vec::new());
    if d.contains_key("nama_blok") {
        let nama = teks_strip(&d, "nama_blok");
        if nama.is_empty() {
            return salah("Nama Blok wajib diisi");
        }
        set(&mut p, &mut sets, "nama_blok", "", Some(nama));
    }
    if d.contains_key("tahun_rkt") {
        set(&mut p, &mut sets, "tahun_rkt", "", teks_atau_none(&d, "tahun_rkt"));
    }
    if d.contains_key("luas_ha") {
        let luas = luas_blok(d.get("luas_ha"))?;
        set(&mut p, &mut sets, "luas_ha", "::numeric", luas.map(repr_float));
    }
    if d.contains_key("jenis_hutan") {
        let jenis = teks_atau_none(&d, "jenis_hutan");
        if jenis.as_deref().is_some_and(|j| !JENIS_HUTAN_BLOK.contains(&j)) {
            return salah(&pesan_jenis_hutan());
        }
        set(&mut p, &mut sets, "jenis_hutan", "", jenis);
    }
    if let Some(st) = d.get("status") {
        if !matches!(st.as_str(), Some("Aktif") | Some("Nonaktif")) {
            return salah("Status harus Aktif atau Nonaktif");
        }
        set(&mut p, &mut sets, "status", "::status_aktif", sql(Some(st)));
    }
    if sets.is_empty() {
        return salah("Tidak ada perubahan");
    }
    let w = p.ikat_str(&kode);
    let q = format!("UPDATE m_blok_rkt SET {} WHERE kode_blok={w}", sets.join(","));
    db::jalankan(&mut c, p.kueri(&q)).await?;
    ok()
}

/// `_tahun_blok`: 4 digit terakhir yang berdiri sendiri; blok CO (carry over) +1.
fn tahun_blok(kode: &str) -> String {
    let mut terakhir: Option<i32> = None;
    let mut run = String::new();
    for ch in kode.chars().chain(std::iter::once(' ')) {
        if ch.is_ascii_digit() {
            run.push(ch);
        } else {
            if run.len() == 4 {
                terakhir = run.parse().ok();
            }
            run.clear();
        }
    }
    let Some(mut tahun) = terakhir else {
        return crate::db::hari_ini_wita().format("%Y").to_string();
    };
    if blok_co(&kode.to_uppercase()) {
        tahun += 1;
    }
    tahun.to_string()
}

/// `re.search(r"(^|[-\s])CO([-\s]|$)", kode)`.
fn blok_co(k: &str) -> bool {
    let c: Vec<char> = k.chars().collect();
    let pemisah = |x: char| x == '-' || x.is_whitespace();
    (0..c.len().saturating_sub(1)).any(|i| {
        c[i] == 'C' && c[i + 1] == 'O'
            && (i == 0 || pemisah(c[i - 1]))
            && (i + 2 == c.len() || pemisah(c[i + 2]))
    })
}

fn jenis_blok(kode: &str) -> &'static str {
    let k = kode.to_uppercase();
    JENIS_HUTAN_BLOK.iter().find(|j| k.contains(*j)).copied().unwrap_or("THPB")
}

async fn sync_blok(u: AuthUser, State(s): State<AppState>) -> Hasil {
    u.butuh_role("operator")?;
    u.butuh_izin(&s.pool, IZIN).await?;
    // Blok master harus mencakup semua blok yang dipakai data lapangan & rencana.
    let gabung = ["t_lhc", "t_lhc_pengukuran", "t_lhp_batang", "m_rencana_operasional"]
        .iter()
        .map(|t| format!("SELECT TRIM(kode_blok) AS kode_blok FROM {t}"))
        .collect::<Vec<_>>()
        .join(" UNION ");
    let sql_baru = format!(
        "SELECT DISTINCT s.kode_blok FROM ({gabung}) s
         WHERE COALESCE(s.kode_blok, '') <> ''
           AND NOT EXISTS (SELECT 1 FROM m_blok_rkt b WHERE LOWER(b.kode_blok)=LOWER(s.kode_blok))
         ORDER BY 1"
    );
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    let baru = db::semua_di(&mut c, sqlx::query(&sql_baru)).await?;
    let mut tambah = Vec::new();
    for b in baru {
        let kode = b.get("kode_blok").and_then(Value::as_str).unwrap_or_default().to_string();
        db::jalankan(
            &mut c,
            sqlx::query(
                "INSERT INTO m_blok_rkt(kode_blok, nama_blok, tahun_rkt, jenis_hutan)
                 VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING",
            )
            .bind(&kode)
            .bind(&kode)
            .bind(tahun_blok(&kode))
            .bind(jenis_blok(&kode)),
        )
        .await?;
        tambah.push(Value::String(kode));
    }
    let n = tambah.len();
    Ok(Json(json!({ "ok": true, "ditambahkan": tambah, "jumlah": n })).into_response())
}

/// Semua tabel yang menyimpan kode blok; blok hanya boleh dihapus bila tak satu pun memakainya.
const TABEL_BERBLOK: [(&str, &str); 15] = [
    ("t_lhc", "LHC"), ("t_lhc_pengukuran", "Pengukuran"), ("t_lhp_batang", "LHP"), ("t_penarikan_kayu", "Penarikan"),
    ("t_klaim_penarikan", "Klaim Penarikan"), ("t_tidak_diukur", "Tidak Diukur"), ("t_lapor_sipashut", "Lapor SIPASHUT"),
    ("t_laporan_harian", "Laporan Harian"), ("t_realisasi_luas_petak", "Realisasi Luas Petak"), ("m_luas_petak", "Luas Petak"),
    ("m_rencana_operasional", "Rencana Operasional"), ("m_tpn", "TPn"), ("m_petak", "Batas Petak"),
    ("m_customer_po_blok", "Blok PO Pembeli"), ("m_customer_perpanjangan_blok", "Blok Perpanjangan PO"),
];

async fn hapus_blok(u: AuthUser, State(s): State<AppState>, Path(kode): Path<String>) -> Hasil {
    u.butuh_role("operator")?;
    u.butuh_izin(&s.pool, IZIN).await?;
    let mut tx = db::transaksi(&s.pool, &u.uid()).await?;
    let q = TABEL_BERBLOK
        .iter()
        .map(|(t, nama)| format!("SELECT '{nama}' AS tabel WHERE EXISTS (SELECT 1 FROM {t} WHERE LOWER(TRIM(kode_blok))=LOWER(TRIM($1)))"))
        .collect::<Vec<_>>()
        .join(" UNION ALL ");
    let dipakai = db::semua_di(&mut tx, sqlx::query(&q).bind(&kode)).await?;
    if !dipakai.is_empty() {
        let nama: Vec<&str> = dipakai.iter().filter_map(|r| r.get("tabel").and_then(Value::as_str)).collect();
        return galat(StatusCode::CONFLICT, &format!("Blok tidak bisa dihapus, masih ada datanya di: {}", nama.join(", ")));
    }
    if db::jalankan(&mut tx, sqlx::query("DELETE FROM m_blok_rkt WHERE kode_blok=$1").bind(&kode)).await? == 0 {
        return galat(StatusCode::NOT_FOUND, "Blok tidak ditemukan");
    }
    tx.commit().await.map_err(db::galat_db)?;
    ok()
}

// ── CARRY OVER ─────────────────────────────────────────────

/// Kode blok CO: `-CO` disisipkan sebelum tahun (`THPB-KUKAR-RKT 2026` → `THPB-KUKAR-RKT-CO 2026`).
/// None = blok sudah CO, atau kodenya tidak diakhiri tahun.
fn kode_co(kode: &str) -> Option<String> {
    let k = kode.trim();
    if blok_co(&k.to_uppercase()) {
        return None;
    }
    let awalan = k.trim_end_matches(|c: char| c.is_ascii_digit());
    if k.len() - awalan.len() != 4 {
        return None;
    }
    let tahun = &k[awalan.len()..];
    let awalan = awalan.trim_end_matches(|c: char| c == '-' || c.is_whitespace());
    (!awalan.is_empty()).then(|| format!("{awalan}-CO {tahun}"))
}

/// Tujuan pindah: blok biasa → blok CO-nya (belum tentu ada di master); blok CO → blok asal di master.
fn blok_tujuan(asal: &str, master: &[(String, Option<String>)]) -> Option<(String, String)> {
    let sama = |a: &str, b: &str| a.to_lowercase() == b.to_lowercase();
    let (kode, tahun) = if blok_co(&asal.to_uppercase()) {
        let (k, t) = master.iter().find(|(k, _)| kode_co(k).is_some_and(|co| sama(&co, asal)))?;
        (k.clone(), t.clone())
    } else {
        let baru = kode_co(asal)?;
        match master.iter().find(|(k, _)| sama(k, &baru)) {
            Some((k, t)) => (k.clone(), t.clone()),
            None => (baru, None),
        }
    };
    let tahun = tahun.filter(|t| !t.is_empty()).unwrap_or_else(|| tahun_blok(&kode));
    Some((kode, tahun))
}

/// Pohon LHC satu blok. `diukur` = sudah ada di Pengukuran (ikut pindah); `kunci` = petaknya sudah ada di Buku Ukur / LHP
/// (dicocokkan lewat blok+petak di dokumen itu ATAU barcode pohonnya), jadi petaknya tidak boleh dipindah.
const SQL_POHON_CO: &str = r"WITH produksi AS (
    SELECT UPPER(regexp_replace(TRIM(id_barcode), '\.\d+$', '')) AS bc, kode_blok, UPPER(TRIM(petak)) AS petak
      FROM t_lhp_batang WHERE status_baris <> 'VOID'
    UNION ALL
    SELECT UPPER(regexp_replace(TRIM(p.id_barcode), '\.\d+$', '')), p.kode_blok, UPPER(TRIM(p.petak))
      FROM t_buku_ukur b JOIN t_lhc_pengukuran p ON p.id_kayu = b.id_batang
), lhc AS (
    SELECT id, UPPER(TRIM(id_petak)) AS petak, UPPER(TRIM(COALESCE(id_barcode, ''))) AS bc
      FROM t_lhc WHERE kode_blok = $1 AND COALESCE(TRIM(id_petak), '') <> ''
), kunci AS (
    SELECT COALESCE(petak, '') AS petak FROM produksi WHERE kode_blok = $1
    UNION
    SELECT petak FROM lhc WHERE bc IN (SELECT bc FROM produksi WHERE bc IS NOT NULL AND bc <> '')
), pohon AS (
    SELECT id, petak,
           bc IN (SELECT UPPER(regexp_replace(TRIM(id_barcode), '\.\d+$', ''))
                    FROM t_lhc_pengukuran WHERE id_barcode IS NOT NULL) AS diukur,
           petak IN (SELECT petak FROM kunci) AS kunci
      FROM lhc
)";

async fn tujuan_co(c: &mut sqlx::PgConnection, asal: &str) -> Result<(String, String), ApiError> {
    let master: Vec<(String, Option<String>)> = db::semua_di(c, sqlx::query("SELECT kode_blok, tahun_rkt FROM m_blok_rkt"))
        .await?
        .iter()
        .map(|r| {
            let t = |k: &str| r.get(k).and_then(Value::as_str).map(str::to_string);
            (t("kode_blok").unwrap_or_default(), t("tahun_rkt"))
        })
        .collect();
    if !master.iter().any(|(k, _)| k == asal) {
        return Err(ApiError::new(StatusCode::NOT_FOUND, "Blok tidak ditemukan"));
    }
    blok_tujuan(asal, &master).ok_or_else(|| {
        ApiError::new(StatusCode::BAD_REQUEST, "Kode blok tidak diakhiri tahun, atau blok asal dari blok CO ini tidak ada di master")
    })
}

async fn pratinjau_co(u: AuthUser, State(s): State<AppState>, Path(asal): Path<String>) -> Hasil {
    u.butuh_role("operator")?;
    u.butuh_izin(&s.pool, IZIN).await?;
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    let (tujuan, tahun) = tujuan_co(&mut c, &asal).await?;
    let q = format!(
        "{SQL_POHON_CO} SELECT petak, COUNT(*) AS pindah, COUNT(*) FILTER (WHERE diukur) AS diukur,
         bool_or(kunci) AS terkunci FROM pohon GROUP BY petak ORDER BY petak"
    );
    let petak = db::semua_di(&mut c, sqlx::query(&q).bind(&asal)).await?;
    Ok(Json(json!({ "tujuan": tujuan, "tahun_rkt": tahun, "petak": petak })).into_response())
}

/// Yang pindah: `t_lhc` dan `t_lhc_pengukuran` petak itu; rencana operasional dan dokumen lain tetap.
async fn carry_over(u: AuthUser, State(s): State<AppState>, Path(asal): Path<String>, Badan(d): Badan) -> Hasil {
    u.butuh_role("operator")?;
    u.butuh_izin(&s.pool, IZIN).await?;
    let petak: Vec<String> = d
        .get("petak")
        .and_then(Value::as_array)
        .map(|a| a.iter().filter_map(Value::as_str).map(|x| x.trim().to_uppercase()).filter(|x| !x.is_empty()).collect())
        .unwrap_or_default();
    if petak.is_empty() {
        return salah("Pilih minimal satu petak");
    }
    let mut tx = db::transaksi(&s.pool, &u.uid()).await?;
    let (tujuan, tahun) = tujuan_co(&mut tx, &asal).await?;
    let q = format!("{SQL_POHON_CO} SELECT DISTINCT petak FROM pohon WHERE kunci AND petak = ANY($2) ORDER BY petak");
    let ditolak = db::semua_di(&mut tx, sqlx::query(&q).bind(&asal).bind(&petak)).await?;
    if !ditolak.is_empty() {
        let nama: Vec<&str> = ditolak.iter().filter_map(|r| r.get("petak").and_then(Value::as_str)).collect();
        return salah(&format!("Petak sudah ada di Buku Ukur/LHP, tidak bisa dipindahkan: {}", nama.join(", ")));
    }
    db::jalankan(
        &mut tx,
        sqlx::query(
            "INSERT INTO m_blok_rkt(kode_blok, nama_blok, tahun_rkt, jenis_hutan)
             SELECT $2, $2, $3, jenis_hutan FROM m_blok_rkt WHERE kode_blok=$1
             ON CONFLICT DO NOTHING",
        )
        .bind(&asal)
        .bind(&tujuan)
        .bind(&tahun),
    )
    .await?;
    // Pengukuran dulu: pencocokan barcodenya membaca pohon yang masih di blok asal.
    // Ikuti barcode pohonnya; petak pengukuran (sering sub-petak, kadang kode petak lain) hanya dipakai bila pohonnya tak ada di LHC.
    let q = format!(
        "{SQL_POHON_CO} UPDATE t_lhc_pengukuran SET kode_blok=$2
         WHERE kode_blok=$1 AND (
            UPPER(regexp_replace(TRIM(COALESCE(id_barcode, '')), '\\.\\d+$', '')) IN
               (SELECT bc FROM lhc WHERE bc <> '' AND petak = ANY($3))
            OR (UPPER(TRIM(petak)) = ANY($3)
                AND UPPER(regexp_replace(TRIM(COALESCE(id_barcode, '')), '\\.\\d+$', '')) NOT IN
                    (SELECT bc FROM lhc WHERE bc <> '')))"
    );
    let diukur = db::jalankan(&mut tx, sqlx::query(&q).bind(&asal).bind(&tujuan).bind(&petak)).await?;
    let q = format!(
        "{SQL_POHON_CO} UPDATE t_lhc SET kode_blok=$2, tahun_rkt=$3
         WHERE id IN (SELECT id FROM pohon WHERE NOT kunci AND petak = ANY($4))"
    );
    let jumlah = db::jalankan(&mut tx, sqlx::query(&q).bind(&asal).bind(&tujuan).bind(&tahun).bind(&petak)).await?;
    if jumlah == 0 {
        // transaksi dibatalkan, jadi blok CO kosong tidak ikut terbuat
        return salah("Tidak ada pohon LHC di petak yang dipilih");
    }
    tx.commit().await.map_err(db::galat_db)?;
    Ok(Json(json!({ "ok": true, "tujuan": tujuan, "jumlah": jumlah, "diukur": diukur })).into_response())
}

// ── JENIS KAYU ─────────────────────────────────────────────

/// Tabel transaksi yang menyimpan kelompok_jenis + kolom nama spesies.
const PROP_KELOMPOK: [(&str, &str); 8] = [
    ("t_lhc", "jenis"),
    ("t_lhc_pengukuran", "jenis"),
    ("t_lhp_batang", "jenis"),
    ("t_stapel_meter", "jenis"),
    ("t_klaim_penarikan", "jenis"),
    ("t_lapor_sipashut", "jenis"),
    ("t_produksi_bahan", "jenis"),
    ("t_produksi_hasil", "jenis_kayu"),
];

async fn tambah_jenis(u: AuthUser, State(s): State<AppState>, Badan(d): Badan) -> Hasil {
    u.butuh_role("operator")?;
    u.butuh_izin(&s.pool, IZIN).await?;
    wajib(&d, &[("kode_jenis", "Kode"), ("nama_jenis", "Nama"), ("kelompok", "Kelompok")])?;
    if !matches!(d["kelompok"].as_str(), Some("Meranti") | Some("RC")) {
        return salah("Kelompok harus Meranti atau RC");
    }
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    if db::satu(&mut c, sqlx::query("SELECT 1 FROM m_jenis_kayu WHERE kode_jenis=$1").bind(sql(d.get("kode_jenis"))))
        .await?
        .is_some()
    {
        return galat(StatusCode::CONFLICT, "Kode sudah ada");
    }
    // d.get("tarif_psdh", 0): nilai bawaan hanya bila kuncinya tidak ada
    let tarif = |k: &str| if d.contains_key(k) { sql(d.get(k)) } else { Some("0".into()) };
    let r = db::satu(
        &mut c,
        sqlx::query(
            "INSERT INTO m_jenis_kayu(kode_jenis,nama_jenis,kelompok,tarif_psdh,tarif_dr)
             VALUES($1,$2,$3,$4::numeric,$5::numeric) RETURNING *",
        )
        .bind(sql(d.get("kode_jenis")))
        .bind(sql(d.get("nama_jenis")))
        .bind(sql(d.get("kelompok")))
        .bind(tarif("tarif_psdh"))
        .bind(tarif("tarif_dr")),
    )
    .await?;
    dibuat(json!({ "ok": true, "data": baris(r) }))
}

async fn edit_jenis(u: AuthUser, State(s): State<AppState>, Path(kode): Path<String>, Badan(d): Badan) -> Hasil {
    u.butuh_role("operator")?;
    u.butuh_izin(&s.pool, IZIN).await?;
    // Edit jenis (termasuk KODE & KELOMPOK) HANYA superadmin: kelompok merambat ke transaksi.
    if u.0.role.as_deref().unwrap_or("") != "superadmin" {
        return galat(StatusCode::FORBIDDEN, "Hanya superadmin yang boleh mengubah jenis kayu");
    }
    let lama = db::satu(
        &mut *s.pool.acquire().await.map_err(db::galat_db)?,
        sqlx::query("SELECT kode_jenis,nama_jenis,kelompok FROM m_jenis_kayu WHERE kode_jenis=$1").bind(&kode),
    )
    .await?;
    let Some(lama) = lama else {
        return galat(StatusCode::NOT_FOUND, "Tidak ditemukan");
    };
    let kode_lama = lama["kode_jenis"].as_str().unwrap_or_default().to_string();
    // (str(d.get("kode_jenis", old)) or "").strip() or old
    let kode_baru = Some(str_py(d.get("kode_jenis").unwrap_or(&lama["kode_jenis"])).trim().to_string())
        .filter(|k| !k.is_empty())
        .unwrap_or_else(|| kode_lama.clone());
    let kel_baru = d.get("kelompok").cloned().unwrap_or_else(|| lama["kelompok"].clone());
    let nama_lama = sql(Some(&lama["nama_jenis"]));

    let mut tx = db::transaksi(&s.pool, &u.uid()).await?;
    if kode_baru != kode_lama
        && db::satu(&mut tx, sqlx::query("SELECT 1 FROM m_jenis_kayu WHERE kode_jenis=$1").bind(&kode_baru))
            .await?
            .is_some()
    {
        return galat(StatusCode::CONFLICT, &format!("Kode '{kode_baru}' sudah dipakai jenis lain"));
    }
    let (mut p, mut sets) = (Param::default(), Vec::new());
    for (f, cast) in [("nama_jenis", ""), ("kelompok", ""), ("tarif_psdh", "::numeric"), ("tarif_dr", "::numeric"), ("status", "::status_aktif")] {
        if d.contains_key(f) {
            set(&mut p, &mut sets, f, cast, sql(d.get(f)));
        }
    }
    // Ganti KODE (PK): pindahkan FK tarif dulu, lalu ubah kolom kode.
    if kode_baru != kode_lama {
        db::jalankan(
            &mut tx,
            sqlx::query("UPDATE m_tarif_psdh_dr SET kode_jenis=$1 WHERE kode_jenis=$2").bind(&kode_baru).bind(&kode_lama),
        )
        .await?;
        set(&mut p, &mut sets, "kode_jenis", "", Some(kode_baru.clone()));
    }
    if !sets.is_empty() {
        let w = p.ikat_str(&kode_lama);
        let q = format!("UPDATE m_jenis_kayu SET {} WHERE kode_jenis={w}", sets.join(","));
        db::jalankan(&mut tx, p.kueri(&q)).await?;
    }
    // Propagasi KELOMPOK (cocokkan nama spesies lama); selalu jalan supaya baris basi ikut selaras.
    let mut propagasi = Map::new();
    let mut total = 0u64;
    if benar(Some(&kel_baru)) {
        let kel = sql(Some(&kel_baru));
        for (tbl, kol) in PROP_KELOMPOK {
            let q = format!(
                "UPDATE {tbl} SET kelompok_jenis=$1 WHERE lower({kol})=lower($2) AND kelompok_jenis IS DISTINCT FROM $1"
            );
            let n = db::jalankan(&mut tx, sqlx::query(&q).bind(&kel).bind(&nama_lama)).await?;
            if n > 0 {
                propagasi.insert(tbl.into(), json!(n));
                total += n;
            }
        }
    }
    tx.commit().await.map_err(db::galat_db)?;
    Ok(Json(json!({ "ok": true, "kode_jenis": kode_baru, "propagated": propagasi, "propagated_total": total }))
        .into_response())
}

async fn sync_kelompok(u: AuthUser, State(s): State<AppState>) -> Hasil {
    u.butuh_role("operator")?;
    u.butuh_izin(&s.pool, IZIN).await?;
    if u.0.role.as_deref().unwrap_or("") != "superadmin" {
        return galat(StatusCode::FORBIDDEN, "Hanya superadmin yang boleh menyinkron kelompok");
    }
    let mut tx = db::transaksi(&s.pool, &u.uid()).await?;
    let mut per_tabel = Map::new();
    let mut total = 0u64;
    for (tbl, kol) in PROP_KELOMPOK {
        let q = format!(
            "UPDATE {tbl} t SET kelompok_jenis=j.kelompok
             FROM m_jenis_kayu j
             WHERE j.nama_jenis IS NOT NULL AND j.nama_jenis <> ''
               AND j.kelompok IS NOT NULL AND j.kelompok <> ''
               AND lower(t.{kol})=lower(j.nama_jenis)
               AND t.kelompok_jenis IS DISTINCT FROM j.kelompok"
        );
        let n = db::jalankan(&mut tx, sqlx::query(&q)).await?;
        if n > 0 {
            per_tabel.insert(tbl.into(), json!(n));
            total += n;
        }
    }
    tx.commit().await.map_err(db::galat_db)?;
    Ok(Json(json!({ "ok": true, "total": total, "per_tabel": per_tabel })).into_response())
}

async fn sync_jenis_dari_pengukuran(u: AuthUser, State(s): State<AppState>) -> Hasil {
    u.butuh_role("operator")?;
    u.butuh_izin(&s.pool, IZIN).await?;
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    let baru = db::semua_di(
        &mut c,
        sqlx::query(
            "SELECT DISTINCT p.jenis, p.kelompok_jenis
             FROM t_lhc_pengukuran p
             WHERE p.jenis IS NOT NULL
               AND NOT EXISTS (
                   SELECT 1 FROM m_jenis_kayu j
                   WHERE LOWER(j.nama_jenis)=LOWER(p.jenis)
               )",
        ),
    )
    .await?;
    let mut tambah = Vec::new();
    for j in baru {
        let nama = j.get("jenis").and_then(Value::as_str).unwrap_or_default().to_string();
        let kel = j.get("kelompok_jenis").and_then(Value::as_str).filter(|k| !k.is_empty()).unwrap_or("RC").to_string();
        let prefix = if kel == "Meranti" { "MRT" } else { "RC" };
        let akhir = db::satu(
            &mut c,
            sqlx::query(&format!(
                "SELECT kode_jenis FROM m_jenis_kayu WHERE kode_jenis LIKE '{prefix}%' ORDER BY kode_jenis DESC LIMIT 1"
            )),
        )
        .await?;
        let mut n: i64 = 1;
        if let Some(a) = akhir {
            let k = a.get("kode_jenis").and_then(Value::as_str).unwrap_or_default();
            match k.replace(&format!("{prefix}-"), "").trim().parse::<i64>() {
                Ok(x) => n = x + 1,
                Err(_) => eprintln!("Gagal parse suffix kode_jenis '{k}', fallback n=1"),
            }
        }
        let kode = format!("{prefix}-{n:02}");
        db::jalankan(
            &mut c,
            sqlx::query("INSERT INTO m_jenis_kayu(kode_jenis,nama_jenis,kelompok) VALUES($1,$2,$3) ON CONFLICT DO NOTHING")
                .bind(&kode)
                .bind(&nama)
                .bind(&kel),
        )
        .await?;
        tambah.push(json!({ "kode": kode, "nama": nama, "kelompok": kel }));
    }
    let n = tambah.len();
    Ok(Json(json!({ "ok": true, "ditambahkan": tambah, "jumlah": n })).into_response())
}

// ── TARIF PSDH/DR ──────────────────────────────────────────

async fn upsert_tarif_psdh(u: AuthUser, State(s): State<AppState>, Badan(d): Badan) -> Hasil {
    u.butuh_role("operator")?;
    u.butuh_izin(&s.pool, IZIN).await?;
    let kode = teks_strip(&d, "kode_jenis");
    let sortimen = teks_strip(&d, "sortimen").to_uppercase();
    if kode.is_empty() {
        return salah("Jenis wajib dipilih");
    }
    if !["KB", "KBS", "KBK"].contains(&sortimen.as_str()) {
        return salah("Sortimen harus KB/KBS/KBK");
    }
    let Some(tahun) = int_py(d.get("tahun_berlaku")) else {
        return salah("Tahun berlaku wajib angka");
    };
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    if db::satu(&mut c, sqlx::query("SELECT 1 FROM m_jenis_kayu WHERE kode_jenis=$1").bind(&kode)).await?.is_none() {
        return salah("Jenis tidak ditemukan");
    }
    let mut mata = teks_strip(&d, "dr_mata_uang").to_uppercase();
    if mata.is_empty() {
        mata = "IDR".into();
    }
    if mata != "IDR" && mata != "USD" {
        mata = "IDR".into();
    }
    // _num(k, default): kosong/galat → default (bawaan 0 = int 0, bukan 0.0)
    let num = |k: &str, bawaan: Option<&str>| -> Option<String> {
        let v = d.get(k);
        if kosong(v) {
            return bawaan.map(String::from);
        }
        float_py(v).map(repr_float).or_else(|| bawaan.map(String::from))
    };
    let r = db::satu(
        &mut c,
        sqlx::query(
            "INSERT INTO m_tarif_psdh_dr
                (kode_jenis, sortimen, tahun_berlaku, psdh_rp, dr_nilai,
                 dr_mata_uang, kurs_usd, keterangan, updated_at)
             VALUES ($1,$2,$3::smallint,$4::numeric,$5::numeric,$6,$7::numeric,$8,NOW())
             ON CONFLICT (kode_jenis, sortimen, tahun_berlaku) DO UPDATE SET
                psdh_rp=EXCLUDED.psdh_rp, dr_nilai=EXCLUDED.dr_nilai,
                dr_mata_uang=EXCLUDED.dr_mata_uang, kurs_usd=EXCLUDED.kurs_usd,
                keterangan=EXCLUDED.keterangan, updated_at=NOW()
             RETURNING id",
        )
        .bind(&kode)
        .bind(&sortimen)
        .bind(tahun.to_string())
        .bind(num("psdh_rp", Some("0")))
        .bind(num("dr_nilai", Some("0")))
        .bind(&mata)
        .bind(num("kurs_usd", None))
        .bind(teks_atau_none(&d, "keterangan")),
    )
    .await?;
    dibuat(json!({ "ok": true, "id": baris(r)["id"] }))
}

async fn hapus_per_id(u: &AuthUser, s: &AppState, tabel: &str, id: i64) -> Hasil {
    u.butuh_role("operator")?;
    u.butuh_izin(&s.pool, IZIN).await?;
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    let n = db::jalankan(&mut c, sqlx::query(&format!("DELETE FROM {tabel} WHERE id=$1")).bind(id as i32)).await?;
    if n == 0 {
        return galat(StatusCode::NOT_FOUND, "Tidak ditemukan");
    }
    ok()
}

async fn delete_tarif_psdh(u: AuthUser, State(s): State<AppState>, Path(id): Path<i64>) -> Hasil {
    hapus_per_id(&u, &s, "m_tarif_psdh_dr", id).await
}

// ── LUAS PETAK ─────────────────────────────────────────────

async fn upsert_luas_petak(u: AuthUser, State(s): State<AppState>, Badan(d): Badan) -> Hasil {
    u.butuh_role("operator")?;
    u.butuh_izin(&s.pool, IZIN).await?;
    let blok = teks_strip(&d, "kode_blok");
    let petak = teks_strip(&d, "petak");
    if blok.is_empty() || petak.is_empty() {
        return salah("Blok & petak wajib diisi");
    }
    // float(d.get("luas_rencana_ha") or 0)
    let v = d.get("luas_rencana_ha");
    let luas = if benar(v) { float_py(v) } else { Some(0.0) };
    let Some(luas) = luas else {
        return salah("Luas rencana harus angka");
    };
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    // Edit membawa id: baris ITU yang dipindah. Upsert per (blok, petak) akan meninggalkan baris lama.
    let id = d.get("id").and_then(Value::as_i64);
    if let Some(id) = id {
        let q = sqlx::query("SELECT 1 FROM m_luas_petak WHERE kode_blok=$1 AND petak=$2 AND id<>$3");
        if db::satu(&mut c, q.bind(&blok).bind(&petak).bind(id as i32)).await?.is_some() {
            return galat(StatusCode::CONFLICT, "Petak itu sudah ada di blok tersebut; hapus salah satu barisnya");
        }
    }
    let q = if id.is_some() {
        "UPDATE m_luas_petak SET kode_blok=$1, petak=$2, luas_rencana_ha=$3::numeric,
                keterangan=$4, updated_at=NOW()
         WHERE id=$5 RETURNING id"
    } else {
        "INSERT INTO m_luas_petak (kode_blok, petak, luas_rencana_ha, keterangan, updated_at)
         VALUES ($1,$2,$3::numeric,$4,NOW())
         ON CONFLICT (kode_blok, petak) DO UPDATE SET
            luas_rencana_ha=EXCLUDED.luas_rencana_ha,
            keterangan=EXCLUDED.keterangan, updated_at=NOW()
         RETURNING id"
    };
    let mut q = sqlx::query(q)
        .bind(&blok)
        .bind(&petak)
        .bind(repr_float(luas))
        .bind(teks_atau_none(&d, "keterangan"));
    if let Some(id) = id {
        q = q.bind(id as i32);
    }
    let Some(r) = db::satu(&mut c, q).await? else {
        return galat(StatusCode::NOT_FOUND, "Data tidak ditemukan");
    };
    dibuat(json!({ "ok": true, "id": r["id"] }))
}

async fn delete_luas_petak(u: AuthUser, State(s): State<AppState>, Path(id): Path<i64>) -> Hasil {
    hapus_per_id(&u, &s, "m_luas_petak", id).await
}

// ── TPK ────────────────────────────────────────────────────

async fn tambah_tpk(u: AuthUser, State(s): State<AppState>, Badan(d): Badan) -> Hasil {
    u.butuh_role("operator")?;
    u.butuh_izin(&s.pool, IZIN).await?;
    wajib(&d, &[("kode_tpk", "Kode TPK"), ("nama_tpk", "Nama TPK")])?;
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    if db::satu(&mut c, sqlx::query("SELECT 1 FROM m_tpk WHERE kode_tpk=$1").bind(sql(d.get("kode_tpk")))).await?.is_some() {
        return galat(StatusCode::CONFLICT, "Kode TPK sudah ada");
    }
    let jenis = if d.contains_key("jenis_tpk") { sql(d.get("jenis_tpk")) } else { Some("Antara".into()) };
    let r = db::satu(
        &mut c,
        sqlx::query(
            "INSERT INTO m_tpk(kode_tpk,nama_tpk,jenis_tpk,lokasi,kapasitas_m3,no_hp_petugas)
             VALUES($1,$2,$3::jenis_tpk_enum,$4,$5::numeric,$6) RETURNING *",
        )
        .bind(sql(d.get("kode_tpk")))
        .bind(sql(d.get("nama_tpk")))
        .bind(jenis)
        .bind(sql(d.get("lokasi")))
        .bind(sql(d.get("kapasitas_m3")))
        .bind(sql(d.get("no_hp_petugas"))),
    )
    .await?;
    dibuat(json!({ "ok": true, "data": baris(r) }))
}

async fn edit_tpk(u: AuthUser, State(s): State<AppState>, Path(kode): Path<String>, Badan(d): Badan) -> Hasil {
    u.butuh_role("operator")?;
    u.butuh_izin(&s.pool, IZIN).await?;
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    if db::satu(&mut c, sqlx::query("SELECT 1 FROM m_tpk WHERE kode_tpk=$1").bind(&kode)).await?.is_none() {
        return galat(StatusCode::NOT_FOUND, "Tidak ditemukan");
    }
    let (mut p, mut sets) = (Param::default(), Vec::new());
    for (f, cast) in [
        ("nama_tpk", ""), ("jenis_tpk", "::jenis_tpk_enum"), ("lokasi", ""),
        ("kapasitas_m3", "::numeric"), ("no_hp_petugas", ""), ("status", "::status_aktif"),
    ] {
        if d.contains_key(f) {
            set(&mut p, &mut sets, f, cast, sql(d.get(f)));
        }
    }
    if sets.is_empty() {
        return salah("Tidak ada perubahan");
    }
    let w = p.ikat_str(&kode);
    let q = format!("UPDATE m_tpk SET {} WHERE kode_tpk={w}", sets.join(","));
    db::jalankan(&mut c, p.kueri(&q)).await?;
    ok()
}

// ── TPn ────────────────────────────────────────────────────

async fn tambah_tpn(u: AuthUser, State(s): State<AppState>, Badan(d): Badan) -> Hasil {
    u.butuh_role("operator")?;
    u.butuh_izin(&s.pool, IZIN).await?;
    wajib(&d, &[("kode_tpn", "Kode TPn"), ("nama_tpn", "Nama TPn")])?;
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    if db::satu(&mut c, sqlx::query("SELECT 1 FROM m_tpn WHERE kode_tpn=$1").bind(sql(d.get("kode_tpn")))).await?.is_some() {
        return galat(StatusCode::CONFLICT, "Kode TPn sudah ada");
    }
    let kapasitas = if benar(d.get("kapasitas_m3")) { sql(d.get("kapasitas_m3")) } else { None };
    let r = db::satu(
        &mut c,
        sqlx::query(
            "INSERT INTO m_tpn(kode_tpn,nama_tpn,kode_blok,petak,lokasi,koordinat,kapasitas_m3,no_hp_petugas)
             VALUES($1,$2,$3,$4,$5,$6,$7::numeric,$8) RETURNING *",
        )
        .bind(sql(d.get("kode_tpn")))
        .bind(sql(d.get("nama_tpn")))
        .bind(sql(d.get("kode_blok")))
        .bind(sql(d.get("petak")))
        .bind(sql(d.get("lokasi")))
        .bind(sql(d.get("koordinat")))
        .bind(kapasitas)
        .bind(sql(d.get("no_hp_petugas"))),
    )
    .await?;
    dibuat(json!({ "ok": true, "data": baris(r) }))
}

async fn edit_tpn(u: AuthUser, State(s): State<AppState>, Path(kode): Path<String>, Badan(d): Badan) -> Hasil {
    u.butuh_role("operator")?;
    u.butuh_izin(&s.pool, IZIN).await?;
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    if db::satu(&mut c, sqlx::query("SELECT 1 FROM m_tpn WHERE kode_tpn=$1").bind(&kode)).await?.is_none() {
        return galat(StatusCode::NOT_FOUND, "Tidak ditemukan");
    }
    let (mut p, mut sets) = (Param::default(), Vec::new());
    for (f, cast) in [
        ("nama_tpn", ""), ("kode_blok", ""), ("petak", ""), ("lokasi", ""), ("koordinat", ""),
        ("kapasitas_m3", "::numeric"), ("no_hp_petugas", ""), ("status", "::status_aktif"),
    ] {
        if let Some(v) = d.get(f) {
            // d[f] if d[f] != "" else None
            let v = if v.as_str() == Some("") { None } else { sql(Some(v)) };
            set(&mut p, &mut sets, f, cast, v);
        }
    }
    if sets.is_empty() {
        return salah("Tidak ada perubahan");
    }
    let w = p.ikat_str(&kode);
    let q = format!("UPDATE m_tpn SET {} WHERE kode_tpn={w}", sets.join(","));
    db::jalankan(&mut c, p.kueri(&q)).await?;
    ok()
}

async fn delete_tpn(u: AuthUser, State(s): State<AppState>, Path(kode): Path<String>) -> Hasil {
    u.butuh_role("operator")?;
    u.butuh_izin(&s.pool, IZIN).await?;
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    if db::jalankan(&mut c, sqlx::query("DELETE FROM m_tpn WHERE kode_tpn=$1").bind(&kode)).await? == 0 {
        return galat(StatusCode::NOT_FOUND, "Tidak ditemukan");
    }
    ok()
}

// ── KONTRAKTOR ─────────────────────────────────────────────

async fn tambah_kontraktor(u: AuthUser, State(s): State<AppState>, Badan(d): Badan) -> Hasil {
    u.butuh_role("operator")?;
    u.butuh_izin(&s.pool, IZIN).await?;
    wajib(&d, &[("kode_kontraktor", "Kode"), ("nama_kontraktor", "Nama")])?;
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    if db::satu(
        &mut c,
        sqlx::query("SELECT 1 FROM m_kontraktor WHERE kode_kontraktor=$1").bind(sql(d.get("kode_kontraktor"))),
    )
    .await?
    .is_some()
    {
        return galat(StatusCode::CONFLICT, "Kode sudah ada");
    }
    let r = db::satu(
        &mut c,
        sqlx::query("INSERT INTO m_kontraktor(kode_kontraktor,nama_kontraktor,no_kontrak) VALUES($1,$2,$3) RETURNING *")
            .bind(sql(d.get("kode_kontraktor")))
            .bind(sql(d.get("nama_kontraktor")))
            .bind(sql(d.get("no_kontrak"))),
    )
    .await?;
    dibuat(json!({ "ok": true, "data": baris(r) }))
}

async fn edit_kontraktor(u: AuthUser, State(s): State<AppState>, Path(kode): Path<String>, Badan(d): Badan) -> Hasil {
    u.butuh_role("operator")?;
    u.butuh_izin(&s.pool, IZIN).await?;
    let (mut p, mut sets) = (Param::default(), Vec::new());
    for (f, cast) in [("nama_kontraktor", ""), ("no_kontrak", ""), ("status", "::status_aktif")] {
        if d.contains_key(f) {
            set(&mut p, &mut sets, f, cast, sql(d.get(f)));
        }
    }
    if sets.is_empty() {
        return salah("Tidak ada perubahan");
    }
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    let w = p.ikat_str(&kode);
    let q = format!("UPDATE m_kontraktor SET {} WHERE kode_kontraktor={w}", sets.join(","));
    db::jalankan(&mut c, p.kueri(&q)).await?;
    ok()
}

// ── PETUGAS ────────────────────────────────────────────────

async fn tambah_petugas(u: AuthUser, State(s): State<AppState>, Badan(d): Badan) -> Hasil {
    u.butuh_role("operator")?;
    u.butuh_izin(&s.pool, IZIN).await?;
    wajib(&d, &[("nama", "Nama"), ("jabatan", "Jabatan"), ("jenis", "Jenis")])?;
    if !matches!(d["jenis"].as_str(), Some("pimpinan") | Some("ganisph") | Some("petugas")) {
        return salah("Jenis harus: pimpinan / ganisph / petugas");
    }
    let no_reg = if benar(d.get("no_reg")) { sql(d.get("no_reg")) } else { None };
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    let r = db::satu(
        &mut c,
        sqlx::query("INSERT INTO m_petugas (nama, jabatan, jenis, no_reg, status) VALUES ($1, $2, $3, $4, 'Aktif') RETURNING *")
            .bind(sql(d.get("nama")))
            .bind(sql(d.get("jabatan")))
            .bind(sql(d.get("jenis")))
            .bind(no_reg),
    )
    .await?;
    dibuat(json!({ "ok": true, "data": baris(r) }))
}

async fn edit_petugas(u: AuthUser, State(s): State<AppState>, Path(id): Path<i64>, Badan(d): Badan) -> Hasil {
    u.butuh_role("operator")?;
    u.butuh_izin(&s.pool, IZIN).await?;
    let id = id as i32;
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    if db::satu(&mut c, sqlx::query("SELECT 1 FROM m_petugas WHERE id=$1").bind(id)).await?.is_none() {
        return galat(StatusCode::NOT_FOUND, "Tidak ditemukan");
    }
    let (mut p, mut sets) = (Param::default(), Vec::new());
    for f in ["nama", "jabatan", "jenis", "no_reg", "status"] {
        if let Some(v) = d.get(f) {
            // no_reg: d[f] or None
            let v = if f == "no_reg" && !benar(Some(v)) { None } else { sql(Some(v)) };
            set(&mut p, &mut sets, f, "", v);
        }
    }
    if sets.is_empty() {
        return salah("Tidak ada perubahan");
    }
    let w = p.ikat(Some(id.to_string()));
    let q = format!("UPDATE m_petugas SET {} WHERE id={w}::int", sets.join(","));
    db::jalankan(&mut c, p.kueri(&q)).await?;
    let r = db::satu(&mut c, sqlx::query("SELECT * FROM m_petugas WHERE id=$1").bind(id)).await?;
    Ok(Json(json!({ "ok": true, "data": baris(r) })).into_response())
}

async fn delete_petugas(u: AuthUser, State(s): State<AppState>, Path(id): Path<i64>) -> Hasil {
    u.butuh_role("operator")?;
    u.butuh_izin(&s.pool, IZIN).await?;
    let id = id as i32;
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    if db::satu(&mut c, sqlx::query("SELECT 1 FROM m_petugas WHERE id=$1").bind(id)).await?.is_none() {
        return galat(StatusCode::NOT_FOUND, "Tidak ditemukan");
    }
    db::jalankan(&mut c, sqlx::query("UPDATE m_petugas SET status='Nonaktif' WHERE id=$1").bind(id)).await?;
    ok()
}

// ── RENCANA OPERASIONAL ────────────────────────────────────

pub(crate) fn numf(v: Option<&Value>) -> Option<String> {
    if kosong(v) { None } else { float_py(v).map(repr_float) }
}
pub(crate) fn numi(v: Option<&Value>) -> Option<String> {
    if kosong(v) { None } else { float_py(v).filter(|f| f.is_finite()).map(|f| (f.trunc() as i64).to_string()) }
}
pub(crate) fn bln(v: Option<&Value>) -> Option<String> {
    int_py(v).filter(|n| (1..=12).contains(n)).map(|n| n.to_string())
}

/// `_kode_kontraktor`: terima kode maupun nama kontraktor, kembalikan kodenya.
pub(crate) async fn kode_kontraktor(c: &mut sqlx::PgConnection, v: Option<&Value>) -> Result<Option<String>, ApiError> {
    let t = if benar(v) { str_py(v.unwrap()).trim().to_string() } else { String::new() };
    if t.is_empty() {
        return Ok(None);
    }
    let r = db::satu(
        c,
        sqlx::query(
            "SELECT kode_kontraktor FROM m_kontraktor
             WHERE UPPER(TRIM(kode_kontraktor)) = UPPER($1)
                OR UPPER(TRIM(nama_kontraktor))  = UPPER($1)
             LIMIT 1",
        )
        .bind(&t),
    )
    .await?;
    Ok(Some(match r.and_then(|r| r.get("kode_kontraktor").and_then(Value::as_str).map(String::from)) {
        Some(k) => k,
        None => t.chars().take(20).collect::<String>().to_uppercase(),
    }))
}

async fn tambah_rencana_op(u: AuthUser, State(s): State<AppState>, Badan(d): Badan) -> Hasil {
    u.butuh_role("operator")?;
    u.butuh_izin(&s.pool, IZIN).await?;
    wajib(&d, &[("tahun", "Tahun"), ("kode_blok", "Blok"), ("petak", "Petak")])?;
    let Some(tahun) = int_py(d.get("tahun")) else {
        return galat(StatusCode::INTERNAL_SERVER_ERROR, "Tahun harus angka");
    };
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    let blok = sql(d.get("kode_blok"));
    if db::satu(
        &mut c,
        sqlx::query("SELECT 1 FROM m_rencana_operasional WHERE tahun=$1 AND kode_blok=$2 AND petak=$3")
            .bind(tahun as i32)
            .bind(&blok)
            .bind(sql(d.get("petak"))),
    )
    .await?
    .is_some()
    {
        return galat(StatusCode::CONFLICT, "Rencana untuk blok/petak/tahun ini sudah ada");
    }
    let kontraktor = kode_kontraktor(&mut c, d.get("kode_kontraktor")).await?;
    let r = db::satu(
        &mut c,
        sqlx::query(
            "INSERT INTO m_rencana_operasional
                (tahun, kode_blok, petak, bulan_penebangan, bulan_pengukuran, bulan_lhp,
                 luas_ha, pohon, volume_m3, kode_kontraktor, keterangan)
             VALUES ($1::int,$2,$3,$4::smallint,$5::smallint,$6::smallint,$7::numeric,$8::int,$9::numeric,$10,$11)
             RETURNING id",
        )
        .bind(tahun.to_string())
        .bind(&blok)
        .bind(sql(d.get("petak")).map(|p| p.trim().to_string()))
        .bind(bln(d.get("bulan_penebangan")))
        .bind(bln(d.get("bulan_pengukuran")))
        .bind(bln(d.get("bulan_lhp")))
        .bind(numf(d.get("luas_ha")))
        .bind(numi(d.get("pohon")))
        .bind(numf(d.get("volume_m3")))
        .bind(kontraktor)
        .bind(teks_atau_none(&d, "keterangan")),
    )
    .await?;
    dibuat(json!({ "ok": true, "id": baris(r)["id"] }))
}

async fn edit_rencana_op(u: AuthUser, State(s): State<AppState>, Path(id): Path<i64>, Badan(d): Badan) -> Hasil {
    u.butuh_role("operator")?;
    u.butuh_izin(&s.pool, IZIN).await?;
    let id = id as i32;
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    if db::satu(&mut c, sqlx::query("SELECT 1 FROM m_rencana_operasional WHERE id=$1").bind(id)).await?.is_none() {
        return galat(StatusCode::NOT_FOUND, "Tidak ditemukan");
    }
    let (mut p, mut sets) = (Param::default(), Vec::new());
    for f in ["tahun", "kode_blok", "petak"] {
        if let Some(v) = d.get(f) {
            if f == "tahun" {
                let Some(t) = int_py(Some(v)) else {
                    return galat(StatusCode::INTERNAL_SERVER_ERROR, "Tahun harus angka");
                };
                set(&mut p, &mut sets, f, "::int", Some(t.to_string()));
            } else {
                set(&mut p, &mut sets, f, "", Some(str_py(v).trim().to_string()));
            }
        }
    }
    for f in ["bulan_penebangan", "bulan_pengukuran", "bulan_lhp"] {
        if d.contains_key(f) {
            set(&mut p, &mut sets, f, "::smallint", bln(d.get(f)));
        }
    }
    for f in ["luas_ha", "volume_m3"] {
        if d.contains_key(f) {
            set(&mut p, &mut sets, f, "::numeric", numf(d.get(f)));
        }
    }
    if d.contains_key("pohon") {
        set(&mut p, &mut sets, "pohon", "::int", numi(d.get("pohon")));
    }
    if d.contains_key("kode_kontraktor") {
        let k = kode_kontraktor(&mut c, d.get("kode_kontraktor")).await?;
        set(&mut p, &mut sets, "kode_kontraktor", "", k);
    }
    if d.contains_key("keterangan") {
        set(&mut p, &mut sets, "keterangan", "", teks_atau_none(&d, "keterangan"));
    }
    if sets.is_empty() {
        return salah("Tidak ada perubahan");
    }
    sets.push("updated_at=NOW()".into());
    let w = p.ikat(Some(id.to_string()));
    let q = format!("UPDATE m_rencana_operasional SET {} WHERE id={w}::int", sets.join(","));
    db::jalankan(&mut c, p.kueri(&q)).await?;
    ok()
}

async fn delete_rencana_op(u: AuthUser, State(s): State<AppState>, Path(id): Path<i64>) -> Hasil {
    hapus_per_id(&u, &s, "m_rencana_operasional", id).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tahun_blok_sama_dengan_python() {
        assert_eq!(tahun_blok("THPB-KUKAR-RKT 2026"), "2026");
        assert_eq!(tahun_blok("THPB-KUKAR-RKT-CO 2025"), "2026");
        assert_eq!(tahun_blok("THPB-KUKAR-RKT-2025"), "2025");
        assert_eq!(tahun_blok("BLOK 12345 2024"), "2024"); // 12345 bukan 4 digit berdiri sendiri
        assert_eq!(tahun_blok("COBA 2024"), "2024"); // 'CO' di 'COBA' bukan penanda carry over
        assert_eq!(jenis_blok("tptj-x"), "TPTJ");
        assert_eq!(jenis_blok("lain"), "THPB");
    }

    #[test]
    fn blok_carry_over_pergi_dan_kembali() {
        assert_eq!(kode_co("THPB-KUKAR-RKT 2026").as_deref(), Some("THPB-KUKAR-RKT-CO 2026"));
        assert_eq!(kode_co("THPB-KUKAR-RKT-2026").as_deref(), Some("THPB-KUKAR-RKT-CO 2026"));
        assert_eq!(kode_co("THPB-KUKAR-RKT-CO 2026"), None);
        assert_eq!(kode_co("THPB 12345"), None);
        assert_eq!(kode_co("2026"), None);
        let master = vec![("THPB-KUKAR-RKT-2026".to_string(), Some("2026".to_string()))];
        let pergi = blok_tujuan("THPB-KUKAR-RKT-2026", &master);
        assert_eq!(pergi, Some(("THPB-KUKAR-RKT-CO 2026".into(), "2027".into())));
        let kembali = blok_tujuan("THPB-KUKAR-RKT-CO 2026", &master);
        assert_eq!(kembali, Some(("THPB-KUKAR-RKT-2026".into(), "2026".into())));
        assert_eq!(blok_tujuan("LAIN-CO 2020", &master), None);
    }
}
