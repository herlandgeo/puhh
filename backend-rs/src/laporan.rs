//! `/api/laporan/*` (JSON) — padanan `routes/laporan.py`: petugas, rekap PSDH/DR (per SKSHHK dan per
//! No. LHP; tarif satuan per No. LHP × spesies × sortimen dari `t_tarif_psdh_lhp`), daftar pembeli. Unduhan Excel ada di `laporan_*_xlsx.rs`.

use crate::auth::AppState;
use crate::db::{self, Param};
use crate::guard::{ApiError, AuthUser};
use crate::industri::{baris, baris1, galat, jawab, Baris, Hasil, Q};
use crate::py::{arg, benar, bulat2, float_py, galat_500, kosong, repr_float, sql, teks_atau_none, teks_strip, Badan};
use axum::{
    extract::{Query, State},
    http::StatusCode,
    routing::{get, post, put},
    Router,
};
use chrono::NaiveDate;
use serde_json::{json, Value};
use std::collections::{BTreeMap, BTreeSet, HashMap};

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/laporan/petugas", get(petugas))
        .route("/api/laporan/psdh", get(psdh_daftar))
        .route("/api/laporan/psdh/input", post(psdh_input))
        .route("/api/laporan/psdh/lhp-list", get(psdh_lhp_daftar))
        .route("/api/laporan/psdh/lhp-detail", get(psdh_lhp_detail))
        .route("/api/laporan/psdh/input-lhp", post(psdh_input_lhp))
        .route("/api/laporan/psdh/tarif-lhp", put(tarif_lhp_simpan))
        .route("/api/laporan/rekap-penjualan/pembeli", get(pembeli))
}

// ── pembantu ────────────────────────────────────────────────

/// Kurs bawaan bila tarif DR ber-USD tanpa kurs.
pub(crate) const KURS_USD: f64 = 16000.0;

/// Tarif satuan PSDH/DR satu (No. LHP, spesies, sortimen) dari `t_tarif_psdh_lhp`.
#[derive(Clone, Debug, PartialEq)]
pub(crate) struct Tarif {
    pub(crate) psdh: f64,
    pub(crate) dr_nilai: f64,
    pub(crate) dr_mata_uang: String,
    pub(crate) kurs: Option<f64>,
}

/// Estimasi (PSDH Rp, DR Rp, DR US$) untuk volume `vol`. Bulat ke rupiah (ties-to-even,
/// sama dengan hitungan lama).
pub(crate) fn estimasi(vol: f64, t: &Tarif) -> (i64, i64, Option<f64>) {
    let psdh = (vol * t.psdh).round_ties_even() as i64;
    if t.dr_mata_uang == "USD" {
        let kurs = t.kurs.filter(|k| *k > 0.0).unwrap_or(KURS_USD);
        (psdh, (vol * t.dr_nilai * kurs).round_ties_even() as i64, Some(bulat2(vol * t.dr_nilai)))
    } else {
        (psdh, (vol * t.dr_nilai).round_ties_even() as i64, None)
    }
}

/// Spesies dicocokkan tak peka huruf & spasi tepi (sama dengan indeks unik migrasi 0057).
pub(crate) fn norm_jenis(j: &str) -> String {
    j.trim().to_lowercase()
}

/// Tarif PSDH/DR per No. LHP × spesies × sortimen. LHP/spesies tanpa tarif = estimasi KOSONG
/// (tidak ditebak dari tarif tahunan — tarif satuan berbeda di tiap LHP).
pub(crate) struct TarifLhp {
    peta: HashMap<(String, String, String), Tarif>,
}

impl TarifLhp {
    /// Muat tarif satu LHP (`Some`) atau semua LHP (`None`).
    pub(crate) async fn muat(s: &AppState, no_lhp: Option<&str>) -> Result<TarifLhp, ApiError> {
        let mut p = Param::default();
        let mut q = "SELECT no_lhp, jenis, sortimen, psdh_rp::float AS psdh_rp, dr_nilai::float AS dr_nilai,
                            dr_mata_uang, kurs_usd::float AS kurs_usd
                     FROM t_tarif_psdh_lhp"
            .to_string();
        if let Some(n) = no_lhp {
            q.push_str(&format!(" WHERE no_lhp={}", p.ikat_str(n)));
        }
        let rows = baris(s, &p, &q).await?;
        let peta = rows
            .iter()
            .map(|r| {
                let teks = |k: &str| r.get(k).and_then(Value::as_str).unwrap_or("").to_string();
                (
                    (teks("no_lhp"), norm_jenis(&teks("jenis")), teks("sortimen")),
                    Tarif {
                        psdh: r.get("psdh_rp").and_then(Value::as_f64).unwrap_or(0.0),
                        dr_nilai: r.get("dr_nilai").and_then(Value::as_f64).unwrap_or(0.0),
                        dr_mata_uang: teks("dr_mata_uang"),
                        kurs: r.get("kurs_usd").and_then(Value::as_f64),
                    },
                )
            })
            .collect();
        Ok(TarifLhp { peta })
    }

    pub(crate) fn cari(&self, no_lhp: &str, jenis: Option<&str>, sortimen: &str) -> Option<&Tarif> {
        self.peta.get(&(no_lhp.to_string(), norm_jenis(jenis.unwrap_or("")), sortimen.to_string()))
    }

    /// Isi kolom tarif satuan + estimasi pada baris `r`; `true` bila tarifnya ada.
    pub(crate) fn terapkan(&self, r: &mut Baris, vol: f64, no_lhp: &str, jenis: Option<&str>, sortimen: &str) -> bool {
        match self.cari(no_lhp, jenis, sortimen) {
            Some(t) => {
                let (psdh, dr, dr_usd) = estimasi(vol, t);
                r.insert("tarif_source".into(), json!("lhp"));
                r.insert("tarif_psdh_rp".into(), json!(t.psdh));
                r.insert("tarif_dr_nilai".into(), json!(t.dr_nilai));
                r.insert("tarif_dr_mata_uang".into(), json!(t.dr_mata_uang));
                r.insert("tarif_kurs_usd".into(), json!(t.kurs));
                r.insert("estimasi_psdh_idr".into(), json!(psdh));
                r.insert("estimasi_dr_idr".into(), json!(dr));
                r.insert("estimasi_dr_usd".into(), json!(dr_usd));
                true
            }
            None => {
                r.insert("tarif_source".into(), json!("kosong"));
                for k in ["tarif_psdh_rp", "tarif_dr_nilai", "tarif_dr_mata_uang", "tarif_kurs_usd", "estimasi_psdh_idr", "estimasi_dr_idr", "estimasi_dr_usd"] {
                    r.insert(k.into(), Value::Null);
                }
                false
            }
        }
    }
}

/// Jumlah estimasi yang boleh kosong: kosong + kosong = kosong, kosong + x = x.
fn tambah_opsi(a: Option<i64>, b: Option<i64>) -> Option<i64> {
    match (a, b) {
        (None, None) => None,
        (a, b) => Some(a.unwrap_or(0) + b.unwrap_or(0)),
    }
}

fn opsi_int(r: &Baris, k: &str) -> Option<i64> {
    r.get(k).and_then(Value::as_i64)
}

pub(crate) fn sortimen_baris(r: &Baris) -> String {
    match r.get("sortimen").and_then(Value::as_str) {
        Some(x) if !x.is_empty() => x.to_string(),
        _ => "KB".to_string(),
    }
}

fn float_atau_nol(v: Option<&Value>) -> f64 {
    match v {
        Some(Value::Number(n)) => n.as_f64().unwrap_or(0.0),
        Some(Value::String(s)) => s.parse().unwrap_or(0.0),
        _ => 0.0,
    }
}

fn int_kunci(r: &Baris, k: &str) -> i64 {
    r.get(k).and_then(Value::as_i64).unwrap_or(0)
}

fn tanggal_http(iso: &str) -> Value {
    match NaiveDate::parse_from_str(iso, "%Y-%m-%d") {
        Ok(d) => Value::String(db::tanggal_http(d)),
        Err(_) => Value::Null,
    }
}

/// Ambil dan buang kolom bantu `_tgl` (tanggal ISO) dari baris.
fn ambil_tgl(r: &mut Baris) -> Option<String> {
    match r.remove("_tgl") {
        Some(Value::String(t)) => Some(t),
        _ => None,
    }
}

pub(crate) const SORTIMEN: &str = "CASE WHEN l.diameter_rata_cm IS NULL THEN '' WHEN l.diameter_rata_cm <= 19 THEN 'KBK'
        WHEN l.diameter_rata_cm <= 29 THEN 'KBS' ELSE 'KB' END";

// ── petugas & pembeli ───────────────────────────────────────

async fn petugas(_u: AuthUser, State(s): State<AppState>, Query(a): Q) -> Hasil {
    let jenis = arg(&a, "jenis");
    let mut p = Param::default();
    let mut q = "SELECT id, nama, jabatan, no_reg, jenis FROM m_petugas WHERE status='Aktif'".to_string();
    if !jenis.is_empty() {
        q.push_str(&format!(" AND jenis={}", p.ikat_str(jenis)));
    }
    q.push_str(" ORDER BY jenis, nama");
    jawab(StatusCode::OK, json!(baris(&s, &p, &q).await?))
}

async fn pembeli(_u: AuthUser, State(s): State<AppState>) -> Hasil {
    let rows = baris(
        &s,
        &Param::default(),
        "SELECT DISTINCT pembeli FROM t_penjualan WHERE is_bucking = FALSE AND pembeli IS NOT NULL ORDER BY pembeli",
    )
    .await?;
    jawab(StatusCode::OK, json!(rows.iter().map(|r| r.get("pembeli").cloned().unwrap_or(Value::Null)).collect::<Vec<_>>()))
}

// ── PSDH per SKSHHK ─────────────────────────────────────────

async fn psdh_daftar(_u: AuthUser, State(s): State<AppState>, Query(a): Q) -> Hasil {
    let (tgl_dari, tgl_ke, status) = (arg(&a, "tgl_dari"), arg(&a, "tgl_ke"), arg(&a, "status"));
    let mut rows = daftar_skshhk(&s, tgl_dari, tgl_ke).await?;
    if !status.is_empty() {
        rows.retain(|r| r.get("status_psdh").and_then(Value::as_str) == Some(status));
    }
    let total_vol: f64 = rows.iter().map(|r| float_atau_nol(r.get("volume_m3"))).sum();
    let belum = rows.iter().filter(|r| r.get("status_psdh").and_then(Value::as_str) == Some("Belum")).count();
    let tarif_kosong = rows.iter().filter(|r| r.get("tarif_lengkap") == Some(&json!(false))).count();
    jawab(
        StatusCode::OK,
        json!({
            "summary": {
                "total_skshhk": rows.len(), "belum_bayar": belum, "total_volume": bulat2(total_vol),
                "estimasi_psdh": rows.iter().map(|r| int_kunci(r, "estimasi_psdh_idr")).sum::<i64>(),
                "estimasi_dr": rows.iter().map(|r| int_kunci(r, "estimasi_dr_idr")).sum::<i64>(),
                "tarif_kosong": tarif_kosong,
            },
            "rows": rows,
        }),
    )
}

/// Baris PSDH/DR per SKSHHK × spesies × sortimen (tarif per No. LHP asal batang, billing ikut LHP).
/// Dipakai layar (`/laporan/psdh`) dan lembar Excel "Per SKSHHK (Penjualan)".
pub(crate) async fn daftar_skshhk(s: &AppState, tgl_dari: &str, tgl_ke: &str) -> Result<Vec<Baris>, ApiError> {
    let mut p = Param::default();
    let mut w = vec!["p.is_bucking=FALSE".to_string()];
    if !tgl_dari.is_empty() {
        w.push(format!("p.tanggal_skshhk>={}::date", p.ikat_str(tgl_dari)));
    }
    if !tgl_ke.is_empty() {
        w.push(format!("p.tanggal_skshhk<={}::date", p.ikat_str(tgl_ke)));
    }
    // Dipecah juga per No. LHP: batang satu SKSHHK bisa berasal dari beberapa LHP yang tarif
    // satuannya berbeda. Hasilnya digabung lagi per SKSHHK × spesies × sortimen di bawah.
    let pecahan = baris(
        s,
        &p,
        &format!(
            // PSDH/DR dibayar per LHP, tetapi baris t_dr_psdh sering hanya ada untuk sebagian batang LHP
            // (mis. dulu diisi per SKSHHK): batang tanpa baris memakai pembayaran LHP-nya, sama dengan
            // status di tab Per No. LHP (psdh_lhp_daftar).
            "WITH bl AS (
               SELECT l.no_lhp, MAX(d.kode_billing_psdh) AS kode_billing_psdh, MAX(d.ntpn_psdh) AS ntpn_psdh,
                      MAX(d.tanggal_psdh) AS tanggal_psdh, MAX(d.kode_billing_dr) AS kode_billing_dr,
                      MAX(d.ntpn_dr) AS ntpn_dr, MAX(d.tanggal_dr) AS tanggal_dr
               FROM t_lhp_batang l JOIN t_dr_psdh d ON d.id_barcode_ref = l.id_barcode
               WHERE l.status_baris <> 'VOID' GROUP BY l.no_lhp)
             SELECT p.no_skshhk,p.tanggal_skshhk,p.pembeli,p.no_dkb,l.kelompok_jenis,l.jenis,
                    ({SORTIMEN}) AS sortimen, COALESCE(l.no_lhp,'') AS no_lhp,
                    COUNT(*) AS jumlah_batang, ROUND(SUM(p.volume_jual)::numeric, 2)::float AS volume_m3,
                    COALESCE(MAX(d.kode_billing_psdh), MAX(bl.kode_billing_psdh)) AS kode_billing_psdh,
                    COALESCE(MAX(d.ntpn_psdh), MAX(bl.ntpn_psdh)) AS ntpn_psdh,
                    COALESCE(MAX(d.tanggal_psdh), MAX(bl.tanggal_psdh)) AS tanggal_psdh,
                    COALESCE(MAX(d.kode_billing_dr), MAX(bl.kode_billing_dr)) AS kode_billing_dr,
                    COALESCE(MAX(d.ntpn_dr), MAX(bl.ntpn_dr)) AS ntpn_dr,
                    COALESCE(MAX(d.tanggal_dr), MAX(bl.tanggal_dr)) AS tanggal_dr
             FROM t_penjualan p JOIN t_lhp_batang l ON l.id_kayu=p.id_kayu
             -- l = satu-satunya batang id_kayu ini (PK); dulu subkueri berkorelasi = nested loop penjualan × billing
             LEFT JOIN t_dr_psdh d ON d.id_barcode_ref = l.id_barcode
             LEFT JOIN bl ON bl.no_lhp = l.no_lhp
             WHERE {}
             GROUP BY p.no_skshhk,p.tanggal_skshhk,p.pembeli,p.no_dkb,l.kelompok_jenis,l.jenis,({SORTIMEN}),l.no_lhp
             ORDER BY p.tanggal_skshhk DESC,p.no_skshhk,l.kelompok_jenis,l.jenis,l.no_lhp",
            w.join(" AND ")
        ),
    )
    .await?;
    let tarif = TarifLhp::muat(s, None).await?;
    Ok(gabung_per_skshhk(pecahan, &tarif))
}

/// Gabungkan pecahan (SKSHHK × spesies × sortimen × No. LHP) jadi satu baris per SKSHHK × spesies ×
/// sortimen. Estimasi = Σ estimasi tiap LHP (pecahan tanpa tarif tidak ikut dijumlah, baris diberi
/// `tarif_lengkap=false`). Tarif satuan ditampilkan hanya bila sama di semua LHP-nya.
fn gabung_per_skshhk(pecahan: Vec<Baris>, tarif: &TarifLhp) -> Vec<Baris> {
    const TARIF_SATUAN: [&str; 4] = ["tarif_psdh_rp", "tarif_dr_nilai", "tarif_dr_mata_uang", "tarif_kurs_usd"];
    const BILLING: [&str; 6] = ["kode_billing_psdh", "ntpn_psdh", "tanggal_psdh", "kode_billing_dr", "ntpn_dr", "tanggal_dr"];
    let mut hasil: Vec<Baris> = Vec::new();
    let mut indeks: HashMap<String, usize> = HashMap::new();
    for mut r in pecahan {
        let no_lhp = match r.remove("no_lhp") {
            Some(Value::String(t)) => t,
            _ => String::new(),
        };
        let vol = float_atau_nol(r.get("volume_m3"));
        let jenis = r.get("jenis").and_then(Value::as_str).map(String::from);
        let srt = sortimen_baris(&r);
        let ada = tarif.terapkan(&mut r, vol, &no_lhp, jenis.as_deref(), &srt);
        let kunci = json!([
            r.get("no_skshhk"), r.get("tanggal_skshhk"), r.get("pembeli"), r.get("no_dkb"),
            r.get("kelompok_jenis"), r.get("jenis"), r.get("sortimen")
        ])
        .to_string();
        match indeks.get(&kunci) {
            None => {
                r.insert("tarif_lengkap".into(), json!(ada));
                indeks.insert(kunci, hasil.len());
                hasil.push(r);
            }
            Some(&i) => {
                let g = &mut hasil[i];
                let n = int_kunci(g, "jumlah_batang") + int_kunci(&r, "jumlah_batang");
                g.insert("jumlah_batang".into(), json!(n));
                g.insert("volume_m3".into(), json!(bulat2(float_atau_nol(g.get("volume_m3")) + vol)));
                for k in ["estimasi_psdh_idr", "estimasi_dr_idr"] {
                    g.insert(k.into(), json!(tambah_opsi(opsi_int(g, k), opsi_int(&r, k))));
                }
                let usd = match (g.get("estimasi_dr_usd").and_then(Value::as_f64), r.get("estimasi_dr_usd").and_then(Value::as_f64)) {
                    (None, None) => Value::Null,
                    (a, b) => json!(bulat2(a.unwrap_or(0.0) + b.unwrap_or(0.0))),
                };
                g.insert("estimasi_dr_usd".into(), usd);
                let lengkap = g.get("tarif_lengkap") == Some(&json!(true)) && ada;
                g.insert("tarif_lengkap".into(), json!(lengkap));
                if g.get("tarif_source") != r.get("tarif_source") {
                    g.insert("tarif_source".into(), json!("sebagian"));
                }
                for k in TARIF_SATUAN {
                    if g.get(k) != r.get(k) {
                        g.insert(k.into(), Value::Null);
                    }
                }
                // MAX(...) seperti kueri lama: nilai terbesar yang tidak kosong
                for k in BILLING {
                    let lebih = match (g.get(k).and_then(Value::as_str), r.get(k).and_then(Value::as_str)) {
                        (Some(a), Some(b)) => b > a,
                        (None, Some(_)) => true,
                        _ => false,
                    };
                    if lebih {
                        let v = r.get(k).cloned().unwrap_or(Value::Null);
                        g.insert(k.into(), v);
                    }
                }
            }
        }
    }
    for g in hasil.iter_mut() {
        for (k, st) in [("ntpn_psdh", "status_psdh"), ("ntpn_dr", "status_dr")] {
            let bayar = benar(g.get(k));
            g.insert(st.into(), json!(if bayar { "Bayar" } else { "Belum" }));
        }
    }
    hasil
}

/// Simpan billing/NTPN ke tiap barcode: UPDATE bila sudah ada, kalau tidak INSERT.
async fn simpan_billing(
    s: &AppState,
    u: &AuthUser,
    d: &serde_json::Map<String, Value>,
    barcodes: &[String],
    nomor_elhp: Option<String>,
    perbarui_elhp: bool,
) -> Result<usize, ApiError> {
    // dua kueri untuk semua batang dalam satu transaksi: dulu 2 kueri PER batang (ratusan perjalanan ke
    // Supabase) melewati batas tunggu peramban, sehingga persetujuan tampak "gagal" padahal tetap tertulis
    let mut tx = db::transaksi(&s.pool, &u.uid()).await?;
    let mut p = Param::default();
    let v = [
        p.ikat(sql(d.get("kode_billing_psdh"))),
        p.ikat(sql(d.get("ntpn_psdh"))),
        p.ikat(sql(d.get("tanggal_psdh"))),
        p.ikat(sql(d.get("kode_billing_dr"))),
        p.ikat(sql(d.get("ntpn_dr"))),
        p.ikat(sql(d.get("tanggal_dr"))),
    ];
    let el = p.ikat(nomor_elhp);
    let bc = p.ikat_str(&json!(barcodes).to_string());
    let daftar = format!("SELECT DISTINCT jsonb_array_elements_text({bc}::jsonb)");
    let ganti = p.ikat_str(if perbarui_elhp { "true" } else { "false" });
    db::jalankan(
        &mut tx,
        p.kueri(&format!(
            "UPDATE t_dr_psdh SET kode_billing_psdh={},ntpn_psdh={},tanggal_psdh=NULLIF({},'')::date,
                    kode_billing_dr={},ntpn_dr={},tanggal_dr=NULLIF({},'')::date,
                    nomor_elhp = CASE WHEN {ganti}::bool THEN {el} ELSE nomor_elhp END
             WHERE id_barcode_ref IN ({daftar})",
            v[0], v[1], v[2], v[3], v[4], v[5]
        )),
    )
    .await?;
    db::jalankan(
        &mut tx,
        p.kueri(&format!(
            "INSERT INTO t_dr_psdh(kode_billing_psdh,ntpn_psdh,tanggal_psdh,kode_billing_dr,ntpn_dr,tanggal_dr,nomor_elhp,id_barcode_ref)
             SELECT {},{},NULLIF({},'')::date,{},{},NULLIF({},'')::date,{el},b FROM ({daftar}) x(b)
             WHERE NOT EXISTS (SELECT 1 FROM t_dr_psdh t WHERE t.id_barcode_ref = x.b)",
            v[0], v[1], v[2], v[3], v[4], v[5]
        )),
    )
    .await?;
    tx.commit().await.map_err(db::galat_db)?;
    Ok(barcodes.len())
}

async fn psdh_input(u: AuthUser, State(s): State<AppState>, Badan(d): Badan) -> Hasil {
    u.butuh_role("operator")?;
    if !benar(d.get("no_skshhk")) {
        return galat(StatusCode::BAD_REQUEST, "no_skshhk wajib");
    }
    let no = match d.get("no_skshhk") {
        Some(Value::String(t)) => t.clone(),
        _ => return Err(galat_500()),
    };
    let mut p = Param::default();
    let n = p.ikat_str(&no);
    let rows = baris(
        &s,
        &p,
        &format!(
            "SELECT l.id_barcode,l.id_kayu FROM t_penjualan p JOIN t_lhp_batang l ON l.id_kayu=p.id_kayu
             WHERE p.no_skshhk={n} AND p.is_bucking=FALSE AND l.id_barcode IS NOT NULL"
        ),
    )
    .await?;
    if rows.is_empty() {
        return galat(StatusCode::NOT_FOUND, "SKSHHK tidak ditemukan");
    }
    let barcodes: Vec<String> = rows.iter().filter_map(|r| r.get("id_barcode").and_then(Value::as_str).map(String::from)).collect();
    let elhp = match d.get("nomor_elhp") {
        None => Some(String::new()),
        v => sql(v),
    };
    let updated = simpan_billing(&s, &u, &d, &barcodes, elhp, false).await?;
    jawab(StatusCode::OK, json!({ "ok": true, "no_skshhk": no, "updated": updated }))
}

// ── PSDH per No. LHP ────────────────────────────────────────

async fn psdh_lhp_daftar(_u: AuthUser, State(s): State<AppState>) -> Hasil {
    let kosong = Param::default();
    let grp = baris(
        &s,
        &kosong,
        &format!(
            "SELECT l.no_lhp, l.jenis, l.kelompok_jenis, ({SORTIMEN}) AS sortimen,
                    MIN(l.tanggal_lhp)::text AS _tgl, COUNT(*) AS batang, ROUND(SUM(l.volume_m3)::numeric, 2)::float AS volume_m3
             FROM t_lhp_batang l WHERE l.no_lhp IS NOT NULL AND l.status_baris <> 'VOID'
             GROUP BY l.no_lhp, l.jenis, l.kelompok_jenis, ({SORTIMEN})"
        ),
    )
    .await?;
    let bayar = baris(
        &s,
        &kosong,
        "SELECT l.no_lhp,
                CASE WHEN MAX(d.ntpn_psdh) IS NOT NULL THEN 'Bayar' ELSE 'Belum' END AS status_psdh,
                CASE WHEN MAX(d.ntpn_dr)   IS NOT NULL THEN 'Bayar' ELSE 'Belum' END AS status_dr,
                MAX(d.ntpn_psdh) AS ntpn_psdh, TO_CHAR(MAX(d.tanggal_psdh), 'YYYY-MM-DD') AS tanggal_psdh,
                MAX(d.ntpn_dr) AS ntpn_dr, TO_CHAR(MAX(d.tanggal_dr), 'YYYY-MM-DD') AS tanggal_dr
         FROM t_lhp_batang l LEFT JOIN t_dr_psdh d ON d.id_barcode_ref=l.id_barcode
         WHERE l.no_lhp IS NOT NULL AND l.status_baris <> 'VOID' GROUP BY l.no_lhp",
    )
    .await?;
    let st: HashMap<String, &Baris> =
        bayar.iter().filter_map(|b| Some((b.get("no_lhp")?.as_str()?.to_string(), b))).collect();

    struct Akum {
        tgl: Option<String>,
        batang: i64,
        vol: f64,
        psdh: Option<i64>,
        dr: Option<i64>,
        grup: i64,
        terisi: i64,
    }
    let tarif = TarifLhp::muat(&s, None).await?;
    let mut acc: BTreeMap<String, Akum> = BTreeMap::new();
    let mut urutan: Vec<String> = Vec::new();
    for mut r in grp {
        let tgl = ambil_tgl(&mut r);
        let vol = float_atau_nol(r.get("volume_m3"));
        let jenis = r.get("jenis").and_then(Value::as_str).map(String::from);
        let no = r.get("no_lhp").and_then(Value::as_str).unwrap_or("").to_string();
        let srt = sortimen_baris(&r);
        let ada = tarif.terapkan(&mut r, vol, &no, jenis.as_deref(), &srt);
        if !acc.contains_key(&no) {
            urutan.push(no.clone());
        }
        let a = acc.entry(no).or_insert(Akum { tgl: tgl.clone(), batang: 0, vol: 0.0, psdh: None, dr: None, grup: 0, terisi: 0 });
        a.batang += int_kunci(&r, "batang");
        a.vol += vol;
        a.psdh = tambah_opsi(a.psdh, opsi_int(&r, "estimasi_psdh_idr"));
        a.dr = tambah_opsi(a.dr, opsi_int(&r, "estimasi_dr_idr"));
        a.grup += 1;
        if ada {
            a.terisi += 1;
        }
        if let Some(t) = &tgl {
            if a.tgl.as_ref().map_or(true, |x| t < x) {
                a.tgl = Some(t.clone());
            }
        }
    }
    let mut keluar: Vec<(Option<String>, String, Value)> = Vec::new();
    for no in urutan {
        let a = &acc[&no];
        let b = st.get(&no);
        let status = |k: &str| b.and_then(|m| m.get(k)).and_then(Value::as_str).unwrap_or("Belum").to_string();
        let teks = |k: &str| b.and_then(|m| m.get(k)).cloned().unwrap_or(Value::Null);
        keluar.push((
            a.tgl.clone(),
            no.clone(),
            json!({
                "no_lhp": no, "tanggal_lhp": a.tgl.as_deref().map(tanggal_http).unwrap_or(Value::Null), "batang": a.batang,
                "volume_m3": bulat2(a.vol), "estimasi_psdh": a.psdh, "estimasi_dr": a.dr,
                "tarif_lengkap": a.terisi == a.grup, "tarif_terisi": a.terisi, "tarif_grup": a.grup,
                "status_psdh": status("status_psdh"), "status_dr": status("status_dr"),
                "ntpn_psdh": teks("ntpn_psdh"), "tanggal_psdh": teks("tanggal_psdh"),
                "ntpn_dr": teks("ntpn_dr"), "tanggal_dr": teks("tanggal_dr"),
            }),
        ));
    }
    keluar.sort_by(|x, y| {
        let kx = (x.0.clone().unwrap_or_else(|| "0001-01-01".into()), x.1.clone());
        let ky = (y.0.clone().unwrap_or_else(|| "0001-01-01".into()), y.1.clone());
        ky.cmp(&kx)
    });
    jawab(StatusCode::OK, Value::Array(keluar.into_iter().map(|k| k.2).collect()))
}

async fn psdh_lhp_detail(_u: AuthUser, State(s): State<AppState>, Query(a): Q) -> Hasil {
    let no_lhp = arg(&a, "no_lhp").trim();
    if no_lhp.is_empty() {
        return galat(StatusCode::BAD_REQUEST, "no_lhp wajib");
    }
    let mut p = Param::default();
    let n = p.ikat_str(no_lhp);
    let mut rows = baris(
        &s,
        &p,
        &format!(
            "SELECT l.jenis, l.kelompok_jenis, ({SORTIMEN}) AS sortimen, MIN(l.tanggal_lhp) AS tanggal_lhp,
                    MIN(l.tanggal_lhp)::text AS _tgl, COUNT(*) AS jumlah_batang, ROUND(SUM(l.volume_m3)::numeric, 2)::float AS volume_m3
             FROM t_lhp_batang l WHERE l.no_lhp={n} AND l.status_baris <> 'VOID'
             GROUP BY l.jenis, l.kelompok_jenis, ({SORTIMEN}) ORDER BY l.kelompok_jenis, l.jenis"
        ),
    )
    .await?;
    if rows.is_empty() {
        return galat(StatusCode::NOT_FOUND, "No. LHP tidak ditemukan");
    }
    let mut q = Param::default();
    let n2 = q.ikat_str(no_lhp);
    let billing = baris1(
        &s,
        &q,
        &format!(
            "SELECT MAX(d.kode_billing_psdh) AS kode_billing_psdh, MAX(d.ntpn_psdh) AS ntpn_psdh,
                    MAX(d.tanggal_psdh) AS tanggal_psdh, MAX(d.kode_billing_dr) AS kode_billing_dr,
                    MAX(d.ntpn_dr) AS ntpn_dr, MAX(d.tanggal_dr) AS tanggal_dr
             FROM t_dr_psdh d WHERE d.id_barcode_ref IN (SELECT id_barcode FROM t_lhp_batang WHERE no_lhp={n2} AND id_barcode IS NOT NULL)"
        ),
    )
    .await?
    .unwrap_or_default();
    let tarif = TarifLhp::muat(&s, Some(no_lhp)).await?;
    let mut kosong = 0usize;
    for r in rows.iter_mut() {
        ambil_tgl(r);
        let vol = float_atau_nol(r.get("volume_m3"));
        let jenis = r.get("jenis").and_then(Value::as_str).map(String::from);
        let sortimen = sortimen_baris(r);
        r.insert("sortimen".into(), json!(sortimen));
        if !tarif.terapkan(r, vol, no_lhp, jenis.as_deref(), &sortimen) {
            kosong += 1;
        }
    }
    let jumlah = |k: &str| rows.iter().fold(None, |a, r| tambah_opsi(a, opsi_int(r, k)));
    let bayar_psdh = benar(billing.get("ntpn_psdh"));
    let bayar_dr = benar(billing.get("ntpn_dr"));
    jawab(
        StatusCode::OK,
        json!({
            "no_lhp": no_lhp,
            "rows": rows,
            "billing": billing,
            "summary": {
                "jumlah_batang": rows.iter().map(|r| int_kunci(r, "jumlah_batang")).sum::<i64>(),
                "total_volume": bulat2(rows.iter().map(|r| float_atau_nol(r.get("volume_m3"))).sum()),
                "estimasi_psdh": jumlah("estimasi_psdh_idr"),
                "estimasi_dr": jumlah("estimasi_dr_idr"),
                "status_psdh": if bayar_psdh { "Bayar" } else { "Belum" },
                "status_dr": if bayar_dr { "Bayar" } else { "Belum" },
                "tarif_kosong": kosong,
                "tarif_lengkap": kosong == 0,
            },
        }),
    )
}

// ── Tarif PSDH/DR per No. LHP ───────────────────────────────

/// Angka tarif opsional: kosong → None, selain itu harus angka ≥ 0.
pub(crate) fn angka_tarif(v: Option<&Value>, nama: &str) -> Result<Option<f64>, String> {
    if kosong(v) {
        return Ok(None);
    }
    match float_py(v) {
        Some(x) if x.is_finite() && x >= 0.0 => Ok(Some(x)),
        _ => Err(format!("{nama} harus angka ≥ 0")),
    }
}

/// Mata uang DR: kosong = IDR.
pub(crate) fn mata_uang(m: &str) -> Result<String, String> {
    match m.trim().to_uppercase().as_str() {
        "" | "IDR" => Ok("IDR".into()),
        "USD" => Ok("USD".into()),
        x => Err(format!("mata uang DR '{x}' tidak dikenal (IDR/USD)")),
    }
}

/// Satu baris tarif yang sudah divalidasi (`jenis` = ejaan persis di `t_lhp_batang`).
pub(crate) struct IsiTarif {
    pub(crate) jenis: String,
    pub(crate) sortimen: String,
    pub(crate) psdh: Option<f64>,
    pub(crate) dr: Option<f64>,
    pub(crate) mata: String,
    pub(crate) kurs: Option<f64>,
    pub(crate) ket: Option<String>,
}

/// Kombinasi (spesies ternormalisasi, sortimen) → ejaan spesies asli, per No. LHP, untuk daftar LHP.
pub(crate) async fn kombinasi_sah(s: &AppState, no_lhp: &[String]) -> Result<HashMap<(String, String, String), String>, ApiError> {
    if no_lhp.is_empty() {
        return Ok(HashMap::new());
    }
    let mut p = Param::default();
    let daftar = p.ikat_str(&json!(no_lhp).to_string());
    let rows = baris(
        s,
        &p,
        &format!(
            "SELECT DISTINCT l.no_lhp, l.jenis, ({SORTIMEN}) AS sortimen FROM t_lhp_batang l
             WHERE l.no_lhp IN (SELECT jsonb_array_elements_text({daftar}::jsonb))
               AND l.status_baris <> 'VOID' AND l.jenis IS NOT NULL"
        ),
    )
    .await?;
    Ok(rows
        .iter()
        .filter_map(|r| {
            let no = r.get("no_lhp")?.as_str()?.to_string();
            let j = r.get("jenis")?.as_str()?.to_string();
            Some(((no, norm_jenis(&j), sortimen_baris(r)), j))
        })
        .collect())
}

/// Upsert satu tarif; mengembalikan jumlah baris yang benar-benar berubah (0 = nilainya sama).
pub(crate) async fn tulis_tarif(
    tx: &mut sqlx::Transaction<'static, sqlx::Postgres>,
    no_lhp: &str,
    x: &IsiTarif,
    oleh: &Option<String>,
) -> Result<u64, ApiError> {
    if x.psdh.is_none() && x.dr.is_none() {
        return Ok(sqlx::query(
            "DELETE FROM t_tarif_psdh_lhp WHERE no_lhp=$1 AND LOWER(TRIM(jenis))=LOWER(TRIM($2)) AND sortimen=$3",
        )
        .bind(no_lhp)
        .bind(&x.jenis)
        .bind(&x.sortimen)
        .execute(&mut **tx)
        .await
        .map_err(db::galat_db)?
        .rows_affected());
    }
    Ok(sqlx::query(
        "INSERT INTO t_tarif_psdh_lhp
             (no_lhp, jenis, sortimen, psdh_rp, dr_nilai, dr_mata_uang, kurs_usd, keterangan, updated_by)
         VALUES ($1,$2,$3,$4::numeric,$5::numeric,$6,$7::numeric,$8,$9)
         ON CONFLICT (no_lhp, (LOWER(TRIM(jenis))), sortimen) DO UPDATE SET
             psdh_rp=EXCLUDED.psdh_rp, dr_nilai=EXCLUDED.dr_nilai, dr_mata_uang=EXCLUDED.dr_mata_uang,
             kurs_usd=EXCLUDED.kurs_usd, keterangan=EXCLUDED.keterangan,
             updated_by=EXCLUDED.updated_by, updated_at=NOW()
         WHERE (t_tarif_psdh_lhp.psdh_rp, t_tarif_psdh_lhp.dr_nilai, t_tarif_psdh_lhp.dr_mata_uang,
                t_tarif_psdh_lhp.kurs_usd, t_tarif_psdh_lhp.keterangan)
               IS DISTINCT FROM
               (EXCLUDED.psdh_rp, EXCLUDED.dr_nilai, EXCLUDED.dr_mata_uang, EXCLUDED.kurs_usd, EXCLUDED.keterangan)",
    )
    .bind(no_lhp)
    .bind(&x.jenis)
    .bind(&x.sortimen)
    .bind(repr_float(x.psdh.unwrap_or(0.0)))
    .bind(repr_float(x.dr.unwrap_or(0.0)))
    .bind(&x.mata)
    .bind(x.kurs.map(repr_float))
    .bind(&x.ket)
    .bind(oleh)
    .execute(&mut **tx)
    .await
    .map_err(db::galat_db)?
    .rows_affected())
}

/// PUT `/api/laporan/psdh/tarif-lhp` {no_lhp, tarif:[{jenis, sortimen, psdh_rp, dr_nilai,
/// dr_mata_uang, kurs_usd, keterangan}]}: simpan tarif satuan yang tertera di LHP. Hanya
/// kombinasi spesies × sortimen yang ada di LHP itu yang diterima; baris dengan PSDH & DR kosong
/// MENGHAPUS tarif kombinasi tersebut. Semua dalam satu transaksi (gagal satu = batal semua).
async fn tarif_lhp_simpan(u: AuthUser, State(s): State<AppState>, Query(a): Q, Badan(d): Badan) -> Hasil {
    u.butuh_role("operator")?;
    let uji = crate::persetujuan::nilai_uji(arg(&a, "uji"));
    let no_lhp = crate::py::strip_atau_kosong(d.get("no_lhp"))?;
    if no_lhp.is_empty() {
        return galat(StatusCode::BAD_REQUEST, "no_lhp wajib");
    }
    let Some(Value::Array(daftar)) = d.get("tarif") else {
        return galat(StatusCode::BAD_REQUEST, "tarif wajib berupa daftar");
    };
    let sah: HashMap<(String, String), String> = kombinasi_sah(&s, std::slice::from_ref(&no_lhp))
        .await?
        .into_iter()
        .map(|((_, j, srt), asli)| ((j, srt), asli))
        .collect();
    if sah.is_empty() {
        return galat(StatusCode::NOT_FOUND, "No. LHP tidak ditemukan");
    }

    let mut isi: Vec<IsiTarif> = Vec::new();
    let mut dilihat: BTreeSet<(String, String)> = BTreeSet::new();
    for (i, v) in daftar.iter().enumerate() {
        let no = i + 1;
        let Some(o) = v.as_object() else {
            return galat(StatusCode::BAD_REQUEST, &format!("Baris {no}: format tidak dikenal"));
        };
        let jenis_in = teks_strip(o, "jenis");
        let sortimen = teks_strip(o, "sortimen").to_uppercase();
        let kunci = (norm_jenis(&jenis_in), sortimen.clone());
        let Some(jenis) = sah.get(&kunci) else {
            return galat(StatusCode::BAD_REQUEST, &format!("Baris {no}: {jenis_in} · {sortimen} tidak ada di LHP ini"));
        };
        if !dilihat.insert(kunci) {
            return galat(StatusCode::BAD_REQUEST, &format!("Baris {no}: {jenis} · {sortimen} ganda"));
        }
        let cek = |r: Result<Option<f64>, String>| r.map_err(|e| format!("Baris {no} ({jenis}): {e}"));
        let hasil = (|| -> Result<IsiTarif, String> {
            let mata = mata_uang(&teks_strip(o, "dr_mata_uang")).map_err(|e| format!("Baris {no} ({jenis}): {e}"))?;
            let kurs = cek(angka_tarif(o.get("kurs_usd"), "Kurs USD"))?.filter(|k| *k > 0.0);
            Ok(IsiTarif {
                jenis: jenis.clone(),
                sortimen: sortimen.clone(),
                psdh: cek(angka_tarif(o.get("psdh_rp"), "PSDH"))?,
                dr: cek(angka_tarif(o.get("dr_nilai"), "DR"))?,
                kurs: if mata == "USD" { kurs } else { None },
                mata,
                ket: teks_atau_none(o, "keterangan"),
            })
        })();
        match hasil {
            Ok(x) => isi.push(x),
            Err(e) => return galat(StatusCode::BAD_REQUEST, &e),
        }
    }

    if uji {
        return jawab(StatusCode::OK, crate::lap_psdh::telaah_isian(&s, &no_lhp, &isi).await?);
    }
    let oleh = u.0.username.clone();
    let mut tx = db::transaksi(&s.pool, &u.uid()).await?;
    let (mut disimpan, mut dihapus) = (0u64, 0u64);
    for x in &isi {
        let n = tulis_tarif(&mut tx, &no_lhp, x, &oleh).await?;
        if x.psdh.is_none() && x.dr.is_none() {
            dihapus += n;
        } else {
            disimpan += 1;
        }
    }
    tx.commit().await.map_err(db::galat_db)?;
    jawab(StatusCode::OK, json!({ "ok": true, "no_lhp": no_lhp, "disimpan": disimpan, "dihapus": dihapus }))
}

async fn psdh_input_lhp(u: AuthUser, State(s): State<AppState>, Badan(d): Badan) -> Hasil {
    u.butuh_role("operator")?;
    let no_lhp = crate::py::strip_atau_kosong(d.get("no_lhp"))?;
    if no_lhp.is_empty() {
        return galat(StatusCode::BAD_REQUEST, "no_lhp wajib");
    }
    let mut p = Param::default();
    let n = p.ikat_str(&no_lhp);
    let rows = baris(
        &s,
        &p,
        &format!("SELECT id_barcode FROM t_lhp_batang WHERE no_lhp={n} AND status_baris <> 'VOID' AND id_barcode IS NOT NULL"),
    )
    .await?;
    if rows.is_empty() {
        return galat(StatusCode::NOT_FOUND, "No. LHP tidak ditemukan / tanpa barcode");
    }
    let barcodes: Vec<String> = rows.iter().filter_map(|r| r.get("id_barcode").and_then(Value::as_str).map(String::from)).collect();
    let updated = simpan_billing(&s, &u, &d, &barcodes, Some(no_lhp.clone()), true).await?;
    jawab(StatusCode::OK, json!({ "ok": true, "no_lhp": no_lhp, "updated": updated }))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tarif(psdh: f64, dr: f64, mata: &str, kurs: Option<f64>) -> Tarif {
        Tarif { psdh, dr_nilai: dr, dr_mata_uang: mata.into(), kurs }
    }

    fn baris(v: Value) -> Baris {
        v.as_object().unwrap().clone()
    }

    #[test]
    fn estimasi_idr_dan_usd() {
        assert_eq!(estimasi(12.34, &tarif(17920.0, 125000.0, "IDR", None)), (221133, 1542500, None));
        // USD tanpa kurs → 16000
        assert_eq!(estimasi(2.0, &tarif(0.0, 16.0, "USD", None)), (0, 512000, Some(32.0)));
        assert_eq!(estimasi(2.0, &tarif(0.0, 16.0, "USD", Some(15000.0))), (0, 480000, Some(32.0)));
    }

    #[test]
    fn tarif_dicocokkan_per_lhp_spesies_sortimen() {
        let mut peta = HashMap::new();
        peta.insert(("LHP-1".into(), "meranti merah".into(), "KB".into()), tarif(100.0, 10.0, "IDR", None));
        let t = TarifLhp { peta };
        let mut r = Baris::new();
        assert!(t.terapkan(&mut r, 2.0, "LHP-1", Some("  Meranti MERAH "), "KB"));
        assert_eq!(r["estimasi_psdh_idr"], json!(200));
        assert_eq!(r["tarif_source"], json!("lhp"));
        // LHP lain / sortimen lain → kosong, bukan tebakan
        let mut r2 = Baris::new();
        assert!(!t.terapkan(&mut r2, 2.0, "LHP-2", Some("Meranti Merah"), "KB"));
        assert_eq!(r2["estimasi_psdh_idr"], Value::Null);
        assert_eq!(r2["tarif_source"], json!("kosong"));
        assert!(!t.terapkan(&mut Baris::new(), 2.0, "LHP-1", Some("Meranti Merah"), "KBS"));
    }

    #[test]
    fn skshhk_dari_dua_lhp_dijumlah_per_tarif_masing_masing() {
        let mut peta = HashMap::new();
        peta.insert(("A".into(), "kapur".into(), "KB".into()), tarif(100.0, 10.0, "IDR", None));
        peta.insert(("B".into(), "kapur".into(), "KB".into()), tarif(200.0, 10.0, "IDR", None));
        let t = TarifLhp { peta };
        let dasar = |lhp: &str, vol: f64, ntpn: Value| {
            baris(json!({"no_skshhk":"S1","tanggal_skshhk":"x","pembeli":"P","no_dkb":null,"kelompok_jenis":"RC",
                          "jenis":"Kapur","sortimen":"KB","no_lhp":lhp,"jumlah_batang":2,"volume_m3":vol,
                          "kode_billing_psdh":null,"ntpn_psdh":ntpn,"tanggal_psdh":null,"kode_billing_dr":null,
                          "ntpn_dr":null,"tanggal_dr":null}))
        };
        let h = gabung_per_skshhk(vec![dasar("A", 1.5, Value::Null), dasar("B", 2.25, json!("N1"))], &t);
        assert_eq!(h.len(), 1);
        let g = &h[0];
        assert_eq!(g["jumlah_batang"], json!(4));
        assert_eq!(g["volume_m3"], json!(3.75));
        assert_eq!(g["estimasi_psdh_idr"], json!(150 + 450));
        assert_eq!(g["tarif_psdh_rp"], Value::Null); // beda antar-LHP → tidak ditampilkan
        assert_eq!(g["tarif_lengkap"], json!(true));
        assert_eq!(g["status_psdh"], json!("Bayar"));
        assert!(g.get("no_lhp").is_none());

        // satu LHP belum bertarif: estimasi hanya dari yang ada, ditandai tidak lengkap
        let h = gabung_per_skshhk(vec![dasar("A", 1.5, Value::Null), dasar("C", 2.0, Value::Null)], &t);
        assert_eq!(h[0]["estimasi_psdh_idr"], json!(150));
        assert_eq!(h[0]["tarif_lengkap"], json!(false));
        assert_eq!(h[0]["tarif_source"], json!("sebagian"));
        assert_eq!(h[0]["status_psdh"], json!("Belum"));
    }

    #[test]
    fn angka_tarif_validasi() {
        assert_eq!(angka_tarif(None, "PSDH"), Ok(None));
        assert_eq!(angka_tarif(Some(&json!("")), "PSDH"), Ok(None));
        assert_eq!(angka_tarif(Some(&json!("17920.5")), "PSDH"), Ok(Some(17920.5)));
        assert!(angka_tarif(Some(&json!(-1)), "PSDH").is_err());
        assert!(angka_tarif(Some(&json!("abc")), "PSDH").is_err());
    }
}

#[cfg(test)]
mod uji_estimasi {
    use super::{estimasi, Tarif, KURS_USD};

    fn rp(psdh: f64, dr: f64) -> Tarif {
        Tarif { psdh, dr_nilai: dr, dr_mata_uang: "IDR".into(), kurs: None }
    }

    #[test]
    fn bulat_ke_rupiah_genap_terdekat() {
        // 2,5 -> 2 (ties-to-even), 3,5 -> 4, 2,6 -> 3
        assert_eq!(estimasi(2.5, &rp(1.0, 0.0)).0, 2);
        assert_eq!(estimasi(3.5, &rp(1.0, 0.0)).0, 4);
        assert_eq!(estimasi(2.6, &rp(1.0, 0.0)).0, 3);
    }

    #[test]
    fn dr_usd_pakai_kurs_atau_bawaan() {
        let t = Tarif { psdh: 10.0, dr_nilai: 0.5, dr_mata_uang: "USD".into(), kurs: None };
        let (psdh, dr_rp, dr_usd) = estimasi(4.0, &t);
        assert_eq!(psdh, 40);
        assert_eq!(dr_rp, (4.0 * 0.5 * KURS_USD) as i64);
        assert_eq!(dr_usd, Some(2.0));
        // kurs 0 atau kosong memakai kurs bawaan, bukan nol
        let t0 = Tarif { kurs: Some(0.0), ..t };
        assert_eq!(estimasi(4.0, &t0).1, dr_rp);
    }

    #[test]
    fn volume_nol_tidak_menghasilkan_biaya() {
        assert_eq!(estimasi(0.0, &rp(5000.0, 3000.0)), (0, 0, None));
    }
}
