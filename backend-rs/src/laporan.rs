//! `/api/laporan/*` (JSON) — padanan `routes/laporan.py`: petugas, rekap PSDH/DR (per SKSHHK dan per
//! No. LHP), daftar pembeli. Unduhan Excel ada di `laporan_*_xlsx.rs`.

use crate::auth::AppState;
use crate::db::{self, Param};
use crate::guard::{ApiError, AuthUser};
use crate::industri::{baris, baris1, galat, jawab, Baris, Hasil, Q};
use crate::py::{arg, benar, bulat2, galat_500, sql, Badan};
use axum::{
    extract::{Query, State},
    http::StatusCode,
    routing::{get, post},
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
        .route("/api/laporan/rekap-penjualan/pembeli", get(pembeli))
}

// ── pembantu ────────────────────────────────────────────────

const KURS_USD: f64 = 16000.0;

fn tarif_bawaan(kj: &str) -> Option<(f64, f64)> {
    match kj {
        "Meranti" => Some((17920.0, 16.0)),
        "RC" => Some((10125.0, 9.0)),
        _ => None,
    }
}

#[derive(Clone)]
struct Tarif {
    tahun: i64,
    psdh: f64,
    dr_nilai: f64,
    dr_mata_uang: String,
    kurs: Option<f64>,
}

/// `_tarif_picker`: tarif master per (kode_jenis, sortimen) urut tahun menurun + peta nama→kode.
pub(crate) struct Pemilih {
    master: HashMap<(String, String), Vec<Tarif>>,
    nama2kode: HashMap<String, String>,
}

impl Pemilih {
    pub(crate) async fn muat(s: &AppState) -> Result<Pemilih, ApiError> {
        let kosong = Param::default();
        let rows = baris(
            s,
            &kosong,
            "SELECT kode_jenis,sortimen,tahun_berlaku, psdh_rp::float AS psdh_rp, dr_nilai::float AS dr_nilai,
                    dr_mata_uang, kurs_usd::float AS kurs_usd
             FROM m_tarif_psdh_dr",
        )
        .await?;
        let mut master: HashMap<(String, String), Vec<Tarif>> = HashMap::new();
        for r in rows {
            let teks = |k: &str| r.get(k).and_then(Value::as_str).unwrap_or("").to_string();
            master.entry((teks("kode_jenis"), teks("sortimen"))).or_default().push(Tarif {
                tahun: r.get("tahun_berlaku").and_then(Value::as_i64).unwrap_or(0),
                psdh: r.get("psdh_rp").and_then(Value::as_f64).unwrap_or(0.0),
                dr_nilai: r.get("dr_nilai").and_then(Value::as_f64).unwrap_or(0.0),
                dr_mata_uang: teks("dr_mata_uang"),
                kurs: r.get("kurs_usd").and_then(Value::as_f64),
            });
        }
        for l in master.values_mut() {
            l.sort_by(|a, b| b.tahun.cmp(&a.tahun));
        }
        let jenis = baris(s, &kosong, "SELECT kode_jenis,nama_jenis FROM m_jenis_kayu").await?;
        let nama2kode = jenis
            .iter()
            .map(|j| {
                let nama = j.get("nama_jenis").and_then(Value::as_str).unwrap_or("").trim().to_lowercase();
                (nama, j.get("kode_jenis").and_then(Value::as_str).unwrap_or("").to_string())
            })
            .collect();
        Ok(Pemilih { master, nama2kode })
    }

    fn pilih(&self, jenis: Option<&str>, sortimen: &str, tahun: Option<i64>) -> Option<&Tarif> {
        let kode = self.nama2kode.get(&jenis.unwrap_or("").trim().to_lowercase())?;
        let tahun = tahun.filter(|t| *t != 0)?;
        self.master.get(&(kode.clone(), sortimen.to_string()))?.iter().find(|t| t.tahun <= tahun)
    }

    /// `_apply_tarif`: isi estimasi dan sumber tarif pada baris `r`.
    pub(crate) fn terapkan(&self, r: &mut Baris, vol: f64, jenis: Option<&str>, sortimen: &str, tahun: Option<i64>, tak_terverifikasi: &mut BTreeSet<String>) {
        if let Some(tm) = self.pilih(jenis, sortimen, tahun) {
            r.insert("tarif_unverified".into(), json!(false));
            r.insert("tarif_source".into(), json!("master"));
            r.insert("estimasi_psdh_idr".into(), json!((vol * tm.psdh).round_ties_even() as i64));
            if tm.dr_mata_uang == "USD" {
                let kurs = tm.kurs.filter(|k| *k != 0.0).unwrap_or(KURS_USD);
                r.insert("estimasi_dr_usd".into(), json!(bulat2(vol * tm.dr_nilai)));
                r.insert("estimasi_dr_idr".into(), json!((vol * tm.dr_nilai * kurs).round_ties_even() as i64));
            } else {
                r.insert("estimasi_dr_usd".into(), Value::Null);
                r.insert("estimasi_dr_idr".into(), json!((vol * tm.dr_nilai).round_ties_even() as i64));
            }
            return;
        }
        let kj = match r.get("kelompok_jenis").and_then(Value::as_str) {
            Some(k) if !k.is_empty() => k.to_string(),
            _ => "RC".to_string(),
        };
        let (psdh, dr_usd) = match tarif_bawaan(&kj) {
            Some(t) => {
                r.insert("tarif_unverified".into(), json!(false));
                r.insert("tarif_source".into(), json!("fallback"));
                t
            }
            None => {
                r.insert("tarif_unverified".into(), json!(true));
                r.insert("tarif_source".into(), json!("fallback"));
                r.insert(
                    "tarif_warning".into(),
                    json!(format!(
                        "Tarif PSDH/DR kelompok '{kj}' BELUM TERVERIFIKASI - estimasi pakai tarif fallback sementara, wajib verifikasi PNBP"
                    )),
                );
                tak_terverifikasi.insert(kj.clone());
                (10125.0, 9.0)
            }
        };
        r.insert("estimasi_psdh_idr".into(), json!((vol * psdh).round_ties_even() as i64));
        r.insert("estimasi_dr_usd".into(), json!(bulat2(vol * dr_usd)));
        r.insert("estimasi_dr_idr".into(), json!((vol * dr_usd * KURS_USD).round_ties_even() as i64));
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

fn tahun_dari(t: Option<&str>) -> Option<i64> {
    let t = t?;
    t.get(0..4)?.parse().ok()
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

const SORTIMEN: &str = "CASE WHEN l.diameter_rata_cm IS NULL THEN '' WHEN l.diameter_rata_cm <= 19 THEN 'KBK'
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
    let mut p = Param::default();
    let mut w = vec!["p.is_bucking=FALSE".to_string()];
    if !tgl_dari.is_empty() {
        w.push(format!("p.tanggal_skshhk>={}::date", p.ikat_str(tgl_dari)));
    }
    if !tgl_ke.is_empty() {
        w.push(format!("p.tanggal_skshhk<={}::date", p.ikat_str(tgl_ke)));
    }
    let mut rows = baris(
        &s,
        &p,
        &format!(
            "SELECT p.no_skshhk,p.tanggal_skshhk,p.tanggal_skshhk::text AS _tgl,p.pembeli,p.no_dkb,l.kelompok_jenis,l.jenis,
                    ({SORTIMEN}) AS sortimen,
                    COUNT(*) AS jumlah_batang, ROUND(SUM(p.volume_jual)::numeric, 2) AS volume_m3,
                    MAX(d.kode_billing_psdh) AS kode_billing_psdh, MAX(d.ntpn_psdh) AS ntpn_psdh,
                    MAX(d.tanggal_psdh) AS tanggal_psdh, MAX(d.kode_billing_dr) AS kode_billing_dr,
                    MAX(d.ntpn_dr) AS ntpn_dr, MAX(d.tanggal_dr) AS tanggal_dr,
                    CASE WHEN MAX(d.ntpn_psdh) IS NOT NULL THEN 'Bayar' ELSE 'Belum' END AS status_psdh,
                    CASE WHEN MAX(d.ntpn_dr) IS NOT NULL THEN 'Bayar' ELSE 'Belum' END AS status_dr
             FROM t_penjualan p JOIN t_lhp_batang l ON l.id_kayu=p.id_kayu
             LEFT JOIN t_dr_psdh d ON d.id_barcode_ref IN(
                 SELECT id_barcode FROM t_lhp_batang WHERE id_kayu=p.id_kayu AND id_barcode IS NOT NULL)
             WHERE {}
             GROUP BY p.no_skshhk,p.tanggal_skshhk,p.pembeli,p.no_dkb,l.kelompok_jenis,l.jenis,({SORTIMEN})
             ORDER BY p.tanggal_skshhk DESC,p.no_skshhk",
            w.join(" AND ")
        ),
    )
    .await?;
    if !status.is_empty() {
        rows.retain(|r| r.get("status_psdh").and_then(Value::as_str) == Some(status));
    }
    let pilih = Pemilih::muat(&s).await?;
    let mut tak: BTreeSet<String> = BTreeSet::new();
    for r in rows.iter_mut() {
        let tgl = ambil_tgl(r);
        let vol = float_atau_nol(r.get("volume_m3"));
        let jenis = r.get("jenis").and_then(Value::as_str).map(String::from);
        let sortimen = match r.get("sortimen").and_then(Value::as_str) {
            Some(x) if !x.is_empty() => x.to_string(),
            _ => "KB".to_string(),
        };
        pilih.terapkan(r, vol, jenis.as_deref(), &sortimen, tahun_dari(tgl.as_deref()), &mut tak);
    }
    let total_vol: f64 = rows.iter().map(|r| float_atau_nol(r.get("volume_m3"))).sum();
    let belum = rows.iter().filter(|r| r.get("status_psdh").and_then(Value::as_str) == Some("Belum")).count();
    jawab(
        StatusCode::OK,
        json!({
            "summary": {
                "total_skshhk": rows.len(), "belum_bayar": belum, "total_volume": bulat2(total_vol),
                "estimasi_psdh": rows.iter().map(|r| int_kunci(r, "estimasi_psdh_idr")).sum::<i64>(),
                "estimasi_dr": rows.iter().map(|r| int_kunci(r, "estimasi_dr_idr")).sum::<i64>(),
                "tarif_unverified_kelompok": tak.iter().collect::<Vec<_>>(),
            },
            "rows": rows,
        }),
    )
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
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    let mut n = 0usize;
    for b in barcodes {
        let mut q = Param::default();
        let bc = q.ikat_str(b);
        let ada = baris1(s, &q, &format!("SELECT id FROM t_dr_psdh WHERE id_barcode_ref={bc}")).await?;
        let mut p = Param::default();
        let v = [
            p.ikat(sql(d.get("kode_billing_psdh"))),
            p.ikat(sql(d.get("ntpn_psdh"))),
            p.ikat(sql(d.get("tanggal_psdh"))),
            p.ikat(sql(d.get("kode_billing_dr"))),
            p.ikat(sql(d.get("ntpn_dr"))),
            p.ikat(sql(d.get("tanggal_dr"))),
        ];
        if ada.is_some() {
            let elhp = if perbarui_elhp { format!(", nomor_elhp={}", p.ikat(nomor_elhp.clone())) } else { String::new() };
            let k = p.ikat_str(b);
            db::jalankan(
                &mut c,
                p.kueri(&format!(
                    "UPDATE t_dr_psdh SET kode_billing_psdh={},ntpn_psdh={},tanggal_psdh={}::date,
                            kode_billing_dr={},ntpn_dr={},tanggal_dr={}::date{elhp} WHERE id_barcode_ref={k}",
                    v[0], v[1], v[2], v[3], v[4], v[5]
                )),
            )
            .await?;
        } else {
            let el = p.ikat(nomor_elhp.clone());
            let k = p.ikat_str(b);
            db::jalankan(
                &mut c,
                p.kueri(&format!(
                    "INSERT INTO t_dr_psdh(kode_billing_psdh,ntpn_psdh,tanggal_psdh,kode_billing_dr,ntpn_dr,tanggal_dr,nomor_elhp,id_barcode_ref)
                     VALUES({},{},{}::date,{},{},{}::date,{el},{k})",
                    v[0], v[1], v[2], v[3], v[4], v[5]
                )),
            )
            .await?;
        }
        n += 1;
    }
    Ok(n)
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
                CASE WHEN MAX(d.ntpn_dr)   IS NOT NULL THEN 'Bayar' ELSE 'Belum' END AS status_dr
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
        psdh: i64,
        dr: i64,
        lengkap: bool,
    }
    let pilih = Pemilih::muat(&s).await?;
    let mut tak: BTreeSet<String> = BTreeSet::new();
    let mut acc: BTreeMap<String, Akum> = BTreeMap::new();
    let mut urutan: Vec<String> = Vec::new();
    for mut r in grp {
        let tgl = ambil_tgl(&mut r);
        let vol = float_atau_nol(r.get("volume_m3"));
        let jenis = r.get("jenis").and_then(Value::as_str).map(String::from);
        let sortimen = match r.get("sortimen").and_then(Value::as_str) {
            Some(x) if !x.is_empty() => x.to_string(),
            _ => "KB".to_string(),
        };
        pilih.terapkan(&mut r, vol, jenis.as_deref(), &sortimen, tahun_dari(tgl.as_deref()), &mut tak);
        let no = r.get("no_lhp").and_then(Value::as_str).unwrap_or("").to_string();
        if !acc.contains_key(&no) {
            urutan.push(no.clone());
        }
        let a = acc.entry(no).or_insert(Akum { tgl: tgl.clone(), batang: 0, vol: 0.0, psdh: 0, dr: 0, lengkap: true });
        a.batang += int_kunci(&r, "batang");
        a.vol += vol;
        a.psdh += int_kunci(&r, "estimasi_psdh_idr");
        a.dr += int_kunci(&r, "estimasi_dr_idr");
        if r.get("tarif_source").and_then(Value::as_str) != Some("master") {
            a.lengkap = false;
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
        keluar.push((
            a.tgl.clone(),
            no.clone(),
            json!({
                "no_lhp": no, "tanggal_lhp": a.tgl.as_deref().map(tanggal_http).unwrap_or(Value::Null), "batang": a.batang,
                "volume_m3": bulat2(a.vol), "estimasi_psdh": a.psdh, "estimasi_dr": a.dr, "tarif_lengkap": a.lengkap,
                "status_psdh": status("status_psdh"), "status_dr": status("status_dr"),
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
    let pilih = Pemilih::muat(&s).await?;
    let mut tak: BTreeSet<String> = BTreeSet::new();
    for r in rows.iter_mut() {
        let tgl = ambil_tgl(r);
        let vol = float_atau_nol(r.get("volume_m3"));
        let jenis = r.get("jenis").and_then(Value::as_str).map(String::from);
        let sortimen = match r.get("sortimen").and_then(Value::as_str) {
            Some(x) if !x.is_empty() => x.to_string(),
            _ => "KB".to_string(),
        };
        pilih.terapkan(r, vol, jenis.as_deref(), &sortimen, tahun_dari(tgl.as_deref()), &mut tak);
    }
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
                "estimasi_psdh": rows.iter().map(|r| int_kunci(r, "estimasi_psdh_idr")).sum::<i64>(),
                "estimasi_dr": rows.iter().map(|r| int_kunci(r, "estimasi_dr_idr")).sum::<i64>(),
                "status_psdh": if bayar_psdh { "Bayar" } else { "Belum" },
                "status_dr": if bayar_dr { "Bayar" } else { "Belum" },
                "tarif_unverified_kelompok": tak.iter().collect::<Vec<_>>(),
            },
        }),
    )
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
