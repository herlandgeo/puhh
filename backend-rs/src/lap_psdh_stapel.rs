//! PSDH/DR kayu STAPEL — terpisah dari batang (tab "Stapel" di Laporan → PSDH/DR).
//!
//! Satuan = No. LHP stapel (`t_stapel_meter_lhp`, volume = Σ total_volume). Tarif satuan & billing/NTPN
//! disimpan per No. LHP di `t_psdh_stapel` (migrasi 0059; dibuat juga di sini bila belum ada).
//! Estimasi = volume × tarif (rumus sama dengan batang, `laporan::estimasi`); tanpa tarif = kosong.
//!
//! - `GET /api/laporan/psdh/stapel` — daftar per No. LHP stapel + ringkasan.
//! - `PUT /api/laporan/psdh/stapel` — simpan tarif + billing satu No. LHP (operator+).

use crate::auth::AppState;
use crate::db;
use crate::guard::{ApiError, AuthUser};
use crate::industri::{galat, jawab, Hasil};
use crate::laporan::{angka_tarif, estimasi, mata_uang, Tarif};
use crate::py::{bulat2, Badan};
use axum::{extract::State, http::StatusCode, routing::get, Router};
use chrono::NaiveDate;
use serde_json::{json, Value};
use std::sync::atomic::{AtomicBool, Ordering};

pub fn router() -> Router<AppState> {
    Router::new().route("/api/laporan/psdh/stapel", get(daftar).put(simpan))
}

static SIAP: AtomicBool = AtomicBool::new(false);

/// `CREATE TABLE IF NOT EXISTS` sekali per proses (sama dengan migrasi 0059, tanpa trigger audit),
/// supaya layar tidak galat bila migrasi belum dijalankan di server.
async fn pastikan_tabel(s: &AppState) -> Result<(), ApiError> {
    if SIAP.load(Ordering::Relaxed) || crate::db::skema_dikelola_server() {
        return Ok(());
    }
    sqlx::query(
        "CREATE TABLE IF NOT EXISTS t_psdh_stapel (
            id SERIAL PRIMARY KEY,
            no_lhp VARCHAR(100) NOT NULL UNIQUE,
            psdh_rp NUMERIC(14,2) CHECK (psdh_rp IS NULL OR psdh_rp >= 0),
            dr_nilai NUMERIC(14,2) CHECK (dr_nilai IS NULL OR dr_nilai >= 0),
            dr_mata_uang VARCHAR(3) NOT NULL DEFAULT 'IDR' CHECK (dr_mata_uang IN ('IDR','USD')),
            kurs_usd NUMERIC(12,2) CHECK (kurs_usd IS NULL OR kurs_usd > 0),
            kode_billing_psdh VARCHAR(50), ntpn_psdh VARCHAR(50), tanggal_psdh DATE,
            kode_billing_dr VARCHAR(50), ntpn_dr VARCHAR(50), tanggal_dr DATE,
            updated_by VARCHAR(100),
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW())",
    )
    .persistent(false)
    .execute(&s.pool)
    .await
    .map_err(db::galat_db)?;
    SIAP.store(true, Ordering::Relaxed);
    Ok(())
}

/// Satu No. LHP stapel siap tampil/tulis.
pub(crate) struct Stapel {
    pub no: String,
    pub tgl: Option<NaiveDate>,
    pub tumpukan: i64,
    pub vol: f64,
    pub tarif: Option<Tarif>,
    pub psdh: Option<i64>,
    pub dr: Option<i64>,
    pub billing_psdh: String,
    pub ntpn_psdh: String,
    pub tgl_psdh: Option<NaiveDate>,
    pub billing_dr: String,
    pub ntpn_dr: String,
    pub tgl_dr: Option<NaiveDate>,
}

impl Stapel {
    pub fn lunas_psdh(&self) -> bool {
        !self.ntpn_psdh.is_empty()
    }
    pub fn lunas_dr(&self) -> bool {
        !self.ntpn_dr.is_empty()
    }
}

fn tgl(v: Option<&Value>) -> Option<NaiveDate> {
    v.and_then(Value::as_str).and_then(|t| NaiveDate::parse_from_str(t.get(..10)?, "%Y-%m-%d").ok())
}

/// Semua No. LHP stapel (urut tanggal), opsional disaring tahun LHP / No. LHP.
pub(crate) async fn muat(s: &AppState, tahun: Option<i32>, no_lhp: &str) -> Result<Vec<Stapel>, ApiError> {
    pastikan_tabel(s).await?;
    let rows = db::semua(
        &s.pool,
        sqlx::query(
            "SELECT l.no_lhp, MIN(l.tanggal)::text AS tanggal, COUNT(*) AS tumpukan,
                    SUM(l.total_volume)::float8 AS volume,
                    MAX(t.psdh_rp)::float8 AS psdh_rp, MAX(t.dr_nilai)::float8 AS dr_nilai,
                    MAX(t.dr_mata_uang) AS dr_mata_uang, MAX(t.kurs_usd)::float8 AS kurs_usd,
                    MAX(t.kode_billing_psdh) AS kode_billing_psdh, MAX(t.ntpn_psdh) AS ntpn_psdh,
                    MAX(t.tanggal_psdh)::text AS tanggal_psdh, MAX(t.kode_billing_dr) AS kode_billing_dr,
                    MAX(t.ntpn_dr) AS ntpn_dr, MAX(t.tanggal_dr)::text AS tanggal_dr
             FROM t_stapel_meter_lhp l LEFT JOIN t_psdh_stapel t ON t.no_lhp = l.no_lhp
             WHERE ($1::int IS NULL OR EXTRACT(YEAR FROM l.tanggal)::int = $1)
               AND ($2 = '' OR l.no_lhp = $2)
             GROUP BY l.no_lhp ORDER BY MIN(l.tanggal), l.no_lhp",
        )
        .bind(tahun)
        .bind(no_lhp),
    )
    .await?;
    Ok(rows
        .iter()
        .map(|r| {
            let teks = |k: &str| r.get(k).and_then(Value::as_str).unwrap_or("").trim().to_string();
            let angka = |k: &str| r.get(k).and_then(Value::as_f64);
            let vol = bulat2(angka("volume").unwrap_or(0.0));
            let tarif = (angka("psdh_rp").is_some() || angka("dr_nilai").is_some()).then(|| Tarif {
                psdh: angka("psdh_rp").unwrap_or(0.0),
                dr_nilai: angka("dr_nilai").unwrap_or(0.0),
                dr_mata_uang: if teks("dr_mata_uang").is_empty() { "IDR".into() } else { teks("dr_mata_uang") },
                kurs: angka("kurs_usd"),
            });
            let (psdh, dr) = match &tarif {
                Some(t) => {
                    let (p, d, _) = estimasi(vol, t);
                    (Some(p), Some(d))
                }
                None => (None, None),
            };
            Stapel {
                no: teks("no_lhp"),
                tgl: tgl(r.get("tanggal")),
                tumpukan: r.get("tumpukan").and_then(Value::as_i64).unwrap_or(0),
                vol,
                tarif,
                psdh,
                dr,
                billing_psdh: teks("kode_billing_psdh"),
                ntpn_psdh: teks("ntpn_psdh"),
                tgl_psdh: tgl(r.get("tanggal_psdh")),
                billing_dr: teks("kode_billing_dr"),
                ntpn_dr: teks("ntpn_dr"),
                tgl_dr: tgl(r.get("tanggal_dr")),
            }
        })
        .collect())
}

fn iso(d: Option<NaiveDate>) -> Value {
    d.map(|d| json!(d.format("%Y-%m-%d").to_string())).unwrap_or(Value::Null)
}

async fn daftar(u: AuthUser, State(s): State<AppState>) -> Hasil {
    u.butuh_role("viewer")?;
    let d = muat(&s, None, "").await?;
    let rows: Vec<Value> = d
        .iter()
        .map(|x| {
            json!({
                "no_lhp": x.no, "tanggal_lhp": iso(x.tgl), "tumpukan": x.tumpukan, "volume_m3": x.vol,
                "tarif_psdh_rp": x.tarif.as_ref().map(|t| t.psdh), "tarif_dr_nilai": x.tarif.as_ref().map(|t| t.dr_nilai),
                "tarif_dr_mata_uang": x.tarif.as_ref().map(|t| t.dr_mata_uang.clone()),
                "tarif_kurs_usd": x.tarif.as_ref().and_then(|t| t.kurs),
                "tarif_ada": x.tarif.is_some(), "estimasi_psdh": x.psdh, "estimasi_dr": x.dr,
                "kode_billing_psdh": x.billing_psdh, "ntpn_psdh": x.ntpn_psdh, "tanggal_psdh": iso(x.tgl_psdh),
                "kode_billing_dr": x.billing_dr, "ntpn_dr": x.ntpn_dr, "tanggal_dr": iso(x.tgl_dr),
                "status_psdh": if x.lunas_psdh() { "Bayar" } else { "Belum" },
                "status_dr": if x.lunas_dr() { "Bayar" } else { "Belum" },
            })
        })
        .collect();
    jawab(
        StatusCode::OK,
        json!({
            "summary": {
                "jumlah_lhp": d.len(),
                "total_volume": bulat2(d.iter().map(|x| x.vol).sum()),
                "estimasi_psdh": d.iter().filter_map(|x| x.psdh).sum::<i64>(),
                "estimasi_dr": d.iter().filter_map(|x| x.dr).sum::<i64>(),
                "belum": d.iter().filter(|x| !x.lunas_psdh() || !x.lunas_dr()).count(),
                "tarif_kosong": d.iter().filter(|x| x.tarif.is_none()).count(),
            },
            "rows": rows,
        }),
    )
}

fn teks_opsi(d: &serde_json::Map<String, Value>, k: &str, maks: usize) -> Result<Option<String>, String> {
    match d.get(k) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(t)) if t.trim().is_empty() => Ok(None),
        Some(Value::String(t)) if t.trim().chars().count() <= maks => Ok(Some(t.trim().to_string())),
        Some(Value::String(_)) => Err(format!("{k} maks. {maks} karakter")),
        _ => Err(format!("{k} harus teks")),
    }
}

fn tgl_opsi(d: &serde_json::Map<String, Value>, k: &str) -> Result<Option<NaiveDate>, String> {
    match teks_opsi(d, k, 10)? {
        None => Ok(None),
        Some(t) => NaiveDate::parse_from_str(&t, "%Y-%m-%d").map(Some).map_err(|_| format!("{k} harus tanggal YYYY-MM-DD")),
    }
}

async fn simpan(u: AuthUser, State(s): State<AppState>, Badan(d): Badan) -> Hasil {
    u.butuh_role("operator")?;
    pastikan_tabel(&s).await?;
    let no_lhp = d.get("no_lhp").and_then(Value::as_str).unwrap_or("").trim().to_string();
    if no_lhp.is_empty() {
        return galat(StatusCode::BAD_REQUEST, "no_lhp wajib");
    }
    let ada = db::semua(&s.pool, sqlx::query("SELECT 1 AS x FROM t_stapel_meter_lhp WHERE no_lhp=$1 LIMIT 1").bind(&no_lhp)).await?;
    if ada.is_empty() {
        return galat(StatusCode::NOT_FOUND, "No. LHP stapel tidak ditemukan");
    }
    let isi = (|| -> Result<_, String> {
        let mata = mata_uang(d.get("dr_mata_uang").and_then(Value::as_str).unwrap_or(""))?;
        let kurs = angka_tarif(d.get("kurs_usd"), "Kurs USD")?.filter(|k| *k > 0.0);
        Ok((
            angka_tarif(d.get("psdh_rp"), "PSDH")?,
            angka_tarif(d.get("dr_nilai"), "DR")?,
            if mata == "USD" { kurs } else { None },
            mata,
            [
                teks_opsi(&d, "kode_billing_psdh", 50)?,
                teks_opsi(&d, "ntpn_psdh", 50)?,
                teks_opsi(&d, "kode_billing_dr", 50)?,
                teks_opsi(&d, "ntpn_dr", 50)?,
            ],
            tgl_opsi(&d, "tanggal_psdh")?,
            tgl_opsi(&d, "tanggal_dr")?,
        ))
    })();
    let (psdh, dr, kurs, mata, [bil_p, ntpn_p, bil_d, ntpn_d], tgl_p, tgl_d) = match isi {
        Ok(x) => x,
        Err(e) => return galat(StatusCode::BAD_REQUEST, &e),
    };
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    db::jalankan(
        &mut c,
        sqlx::query(
            "INSERT INTO t_psdh_stapel (no_lhp, psdh_rp, dr_nilai, dr_mata_uang, kurs_usd, kode_billing_psdh, ntpn_psdh,
                                        tanggal_psdh, kode_billing_dr, ntpn_dr, tanggal_dr, updated_by)
             VALUES ($1,$2::float8::numeric,$3::float8::numeric,$4,$5::float8::numeric,$6,$7,$8,$9,$10,$11,$12)
             ON CONFLICT (no_lhp) DO UPDATE SET psdh_rp=EXCLUDED.psdh_rp, dr_nilai=EXCLUDED.dr_nilai,
                 dr_mata_uang=EXCLUDED.dr_mata_uang, kurs_usd=EXCLUDED.kurs_usd,
                 kode_billing_psdh=EXCLUDED.kode_billing_psdh, ntpn_psdh=EXCLUDED.ntpn_psdh, tanggal_psdh=EXCLUDED.tanggal_psdh,
                 kode_billing_dr=EXCLUDED.kode_billing_dr, ntpn_dr=EXCLUDED.ntpn_dr, tanggal_dr=EXCLUDED.tanggal_dr,
                 updated_by=EXCLUDED.updated_by, updated_at=NOW()",
        )
        .bind(&no_lhp)
        .bind(psdh)
        .bind(dr)
        .bind(mata)
        .bind(kurs)
        .bind(bil_p)
        .bind(ntpn_p)
        .bind(tgl_p)
        .bind(bil_d)
        .bind(ntpn_d)
        .bind(tgl_d)
        .bind(u.0.username.clone()),
    )
    .await?;
    jawab(StatusCode::OK, json!({ "ok": true, "no_lhp": no_lhp }))
}
