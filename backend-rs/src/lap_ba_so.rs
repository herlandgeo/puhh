//! Berita Acara Pemeriksaan Stock Opname — formulir ITCI.FRM.PUH.01.12.00.
//!
//! - `GET /api/laporan/ba-stok-opname?tahun=` — isian tersimpan (atau bawaan, tim & pimpinan dibawa
//!   dari tahun sebelumnya) + ringkasan angka untuk layar.
//! - `PUT /api/laporan/ba-stok-opname` {tahun, isian} — simpan isian manual (operator+), tabel
//!   `t_ba_stok_opname` (migrasi 0058).
//! - `GET /api/laporan/ba-stok-opname/download?tahun=` — Excel, susunan lembar mengikuti templat:
//!   BA (I–V, VIII–IX, tanda tangan), VI (jumlah keseluruhan), VII (stok per lokasi), Stock (mutasi
//!   bulanan per tahun produksi × TPK), PSDH-DR (per triwulan), dan daftar pemeriksa persediaan per TPK.
//!
//! Konvensi hitungan (keputusan pengguna 2026-12-04): stok = stok aplikasi (batang + potongan AKTIF).
//! LHP dihitung per batang induk (sama dengan dokumen LHP dan dasar PSDH/DR). Batang yang di-bucking
//! keluar pada tanggal bucking dan potongannya masuk pada tanggal itu; selisihnya (induk − potongan,
//! bisa negatif) ditulis di kolom pengurangan "DKDS / Kayu Afkir / Selisih Bucking", lalu potongan
//! keluar pada SKSHHK-nya sendiri. Jadi stok awal + LHP − SKSHHK − selisih = stok akhir. (Sebelumnya
//! induk keluar utuh pada SKSHHK potongan pertama, cocok dengan BA SO 2025 manual tetapi beda dengan
//! stok aplikasi.) Tahun produksi = tahun tanggal LHP. Kayu non batang per batang = stapel
//! (`t_stapel_meter_lhp`, Rimba Campuran); penjualan stapel dialokasikan FIFO ke LHP stapel tertua.
//! Penjualan bertujuan TPK (mis. "TPK Antara KM 0") = "Tujuan ke TPK Antara", selainnya "ke PBPHH".
//! DKDS/kayu afkir kayu bulat (`t_afkir_kb`) keluar pada tanggal dokumennya, di kolom pengurangan lain-lain. PSDH/DR dari tarif per No. LHP
//! (`t_tarif_psdh_lhp`) dan billing `t_dr_psdh`; LHP tanpa tarif tidak ikut dijumlah (diberi catatan).

use crate::auth::AppState;
use crate::bap::terbilang;
use crate::db::{self, Param};
use crate::guard::{ApiError, AuthUser};
use crate::industri::{baris, cd_lampiran, galat, jawab, tgl_iso, Baris, Hasil, Q};
use crate::industri_xlsx::{gabung, pasang_logo, simpan, tulis, F, V, MIME_XLSX};
use crate::laporan::{estimasi, TarifLhp, SORTIMEN};
use crate::py::{arg, bulat2, galat_500, Badan};
use axum::{
    extract::{Query, State},
    http::{header, StatusCode},
    response::IntoResponse,
    routing::get,
    Router,
};
use chrono::{Datelike, NaiveDate, Weekday};
use rust_xlsxwriter::{FormatAlign, Formula, Workbook, Worksheet, XlsxError};
use serde::{Deserialize, Deserializer, Serialize};
use serde_json::{json, Value};
use std::collections::{BTreeMap, BTreeSet, HashMap};

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/laporan/ba-stok-opname", get(ringkasan).put(simpan_isian))
        .route("/api/laporan/ba-stok-opname/download", get(unduh))
}

/// Kunci Master → Dokumen ISO (bawaan ITCI.FRM.PUH.01.12.00).
const KUNCI_ISO: &str = "ba_stok_opname";
const PERUSAHAAN: &str = "PT. ITCI KARTIKA UTAMA";
/// Logo lengkap (336×130) dengan rasio aslinya, sama dengan formulir industri; dulu 280×58 sehingga gepeng.
const LOGO: (u32, u32) = (196, 76);
const FONT: &str = "Arial";
const N0: &str = "#,##0;-#,##0;\"-\"";
const N2: &str = "#,##0.00;-#,##0.00;\"-\"";
const KEL: [&str; 3] = ["Meranti", "Rimba campuran", "Kayu Indah"];
const KEL_PSDH: [&str; 3] = ["Meranti", "R Camp", "Kayu Indah"];
const SORT: [&str; 3] = ["KB", "KBS", "KBK"];
/// Kolom pengurangan selain SKSHHK: DKDS/afkir (`Data::afkir`) + selisih bucking (`Data::bucking`), lihat `Data::lain`.
const LBL_LAIN: &str = "Berdasarkan DKDS / Kayu Afkir / Selisih Bucking";
const BULAN: [&str; 13] =
    ["", "Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "Nopember", "Desember"];
const BULAN_TGL: [&str; 13] =
    ["", "Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"];

// ═══ isian manual ═══════════════════════════════════════════

fn angka_longgar<'de, D: Deserializer<'de>>(d: D) -> Result<Option<f64>, D::Error> {
    Ok(match Value::deserialize(d)? {
        Value::Number(n) => n.as_f64(),
        Value::String(s) => {
            let t = s.trim().replace(' ', "");
            // "1.787,26" (Indonesia) atau "1787.26"
            let t = if t.contains(',') { t.replace('.', "").replace(',', ".") } else { t };
            t.parse().ok().filter(|x: &f64| x.is_finite())
        }
        _ => None,
    })
}

#[derive(Serialize, Deserialize, Default, Clone, Debug)]
#[serde(default)]
struct Orang {
    nama: String,
    jabatan: String,
}

#[derive(Serialize, Deserialize, Default, Clone, Debug)]
#[serde(default)]
struct Target {
    uraian: String,
    #[serde(deserialize_with = "angka_longgar")]
    luas: Option<f64>,
    #[serde(deserialize_with = "angka_longgar")]
    pohon: Option<f64>,
    #[serde(deserialize_with = "angka_longgar")]
    volume: Option<f64>,
}

#[derive(Serialize, Deserialize, Default, Clone, Debug)]
#[serde(default)]
struct Isian {
    tanggal_ba: String,
    tempat: String,
    nomor_surat_tugas: String,
    tanggal_surat_tugas: String,
    pemberi_tugas: String,
    wilayah: String,
    sk_nomor: String,
    sk_tanggal: String,
    sk_masa_berlaku: String,
    camp: String,
    target: Vec<Target>,
    tim: Vec<Orang>,
    pimpinan: Vec<Orang>,
    kesimpulan: String,
}

const KESIMPULAN: &str =
    "Hasil pemeriksaan berdasarkan laporan/administrasi dan pemeriksaan fisik di lapangan ternyata tidak ada perbedaan jenis maupun volume";

impl Isian {
    /// Isian bawaan untuk tahun SO `y`; `lalu` = isian tahun sebelumnya (tim, pimpinan, tempat dibawa).
    fn bawaan(y: i32, lalu: Option<Isian>) -> Isian {
        let l = lalu.unwrap_or_default();
        Isian {
            tanggal_ba: format!("{}-01-05", y + 1),
            tempat: l.tempat,
            pemberi_tugas: l.pemberi_tugas,
            wilayah: l.wilayah,
            sk_masa_berlaku: format!("{y}-12-31"),
            camp: l.camp,
            tim: l.tim,
            pimpinan: l.pimpinan,
            kesimpulan: l.kesimpulan,
            ..Default::default()
        }
        .lengkapi()
    }

    /// Isi bidang kosong dengan teks bawaan.
    fn lengkapi(mut self) -> Isian {
        let isi = |s: &mut String, v: &str| {
            if s.trim().is_empty() {
                *s = v.to_string();
            }
        };
        isi(&mut self.tempat, "Base Camp Kenangan");
        isi(&mut self.camp, "Base Camp Kenangan");
        isi(&mut self.pemberi_tugas, "Pimpinan PT. ITCI Kartika Utama");
        isi(&mut self.wilayah, "Kabupaten Kutai Kartanegara Provinsi Kalimantan Timur");
        isi(&mut self.kesimpulan, KESIMPULAN);
        if self.tim.is_empty() {
            self.tim = vec![Orang { nama: String::new(), jabatan: "GANISPH PKB".into() }];
        }
        if self.pimpinan.is_empty() {
            self.pimpinan = vec![Orang { nama: String::new(), jabatan: "GM Operasi".into() }];
        }
        self
    }
}

/// Isian tersimpan tahun `y` (bool = tersimpan). Tabel belum ada (migrasi 0058 belum jalan) = bawaan.
async fn muat_isian(s: &AppState, y: i32) -> (Isian, bool) {
    let mut p = Param::default();
    let t = p.ikat_str(&y.to_string());
    let q = format!("SELECT tahun, isian FROM t_ba_stok_opname WHERE tahun <= {t}::int ORDER BY tahun DESC LIMIT 1");
    match baris(s, &p, &q).await {
        Ok(rows) => match rows.first() {
            Some(r) => {
                let tahun = r.get("tahun").and_then(Value::as_i64).unwrap_or(0) as i32;
                let isi: Isian = r.get("isian").cloned().and_then(|v| serde_json::from_value(v).ok()).unwrap_or_default();
                if tahun == y {
                    (isi.lengkapi(), true)
                } else {
                    (Isian::bawaan(y, Some(isi)), false)
                }
            }
            None => (Isian::bawaan(y, None), false),
        },
        Err(_) => (Isian::bawaan(y, None), false),
    }
}

fn tahun_arg(a: &HashMap<String, String>) -> Result<i32, ApiError> {
    arg(a, "tahun")
        .trim()
        .parse::<i32>()
        .ok()
        .filter(|y| (2000..=2100).contains(y))
        .ok_or_else(|| ApiError::new(StatusCode::BAD_REQUEST, "tahun wajib (2000–2100)"))
}

async fn simpan_isian(u: AuthUser, State(s): State<AppState>, Badan(d): Badan) -> Hasil {
    u.butuh_role("operator")?;
    let y = d
        .get("tahun")
        .and_then(|v| v.as_i64().or_else(|| v.as_str().and_then(|t| t.trim().parse().ok())))
        .filter(|y| (2000..=2100).contains(y));
    let Some(y) = y else { return galat(StatusCode::BAD_REQUEST, "tahun wajib (2000–2100)") };
    let isi: Isian = match serde_json::from_value(d.get("isian").cloned().unwrap_or(Value::Null)) {
        Ok(x) => x,
        Err(e) => return galat(StatusCode::BAD_REQUEST, &format!("Isian tidak dikenali: {e}")),
    };
    for (lbl, t) in [("Tanggal BA", &isi.tanggal_ba), ("Tanggal surat tugas", &isi.tanggal_surat_tugas), ("Tanggal SK", &isi.sk_tanggal), ("Masa berlaku SK", &isi.sk_masa_berlaku)] {
        if !t.trim().is_empty() && tgl(t).is_none() {
            return galat(StatusCode::BAD_REQUEST, &format!("{lbl} tidak valid (YYYY-MM-DD)"));
        }
    }
    let mut isi = isi;
    isi.tim.retain(|o| !o.nama.trim().is_empty() || !o.jabatan.trim().is_empty());
    isi.pimpinan.retain(|o| !o.nama.trim().is_empty() || !o.jabatan.trim().is_empty());
    isi.target.retain(|t| !t.uraian.trim().is_empty() || t.luas.is_some() || t.volume.is_some());
    let teks = serde_json::to_string(&isi).map_err(|_| galat_500())?;
    let mut p = Param::default();
    let (ty, ti, tu) = (p.ikat_str(&y.to_string()), p.ikat_str(&teks), p.ikat_str(u.0.username.as_deref().unwrap_or("")));
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    db::jalankan(
        &mut c,
        p.kueri(&format!(
            "INSERT INTO t_ba_stok_opname(tahun, isian, updated_by, updated_at) VALUES ({ty}::int, {ti}::jsonb, {tu}, NOW())
             ON CONFLICT (tahun) DO UPDATE SET isian=EXCLUDED.isian, updated_by=EXCLUDED.updated_by, updated_at=NOW()"
        )),
    )
    .await?;
    jawab(StatusCode::OK, json!({ "ok": true, "tahun": y }))
}

// ═══ data ═══════════════════════════════════════════════════

fn tgl(s: &str) -> Option<NaiveDate> {
    let t: String = s.trim().chars().take(10).collect();
    tgl_iso(&t)
}

fn kel_idx(k: &str) -> usize {
    match k.trim().to_lowercase().as_str() {
        "meranti" | "mr" => 0,
        "ki" | "kayu indah" => 2,
        _ => 1,
    }
}

/// Jumlah per kelompok jenis: batang (pcs, vol) dan non batang per batang (vol).
#[derive(Clone, Copy, Default, Debug)]
struct Jml {
    pcs: [f64; 3],
    vol: [f64; 3],
    nb: [f64; 3],
}

impl Jml {
    fn tambah(&self, o: &Jml) -> Jml {
        let mut r = *self;
        for k in 0..3 {
            r.pcs[k] += o.pcs[k];
            r.vol[k] += o.vol[k];
            r.nb[k] += o.nb[k];
        }
        r
    }
    fn pcs_tot(&self) -> f64 {
        self.pcs.iter().sum()
    }
    /// Total volume dari nilai yang dibulatkan 2 desimal per sel (sama dengan angka di lembar).
    fn vol_tot(&self) -> f64 {
        (0..3).map(|k| bulat2(self.vol[k]) + bulat2(self.nb[k])).sum()
    }
    fn kosong(&self) -> bool {
        self.pcs_tot() == 0.0 && self.vol_tot().abs() < 0.005
    }
    fn json(&self) -> Value {
        json!({ "pcs": self.pcs_tot(), "vol": bulat2(self.vol_tot()), "vol_batang": bulat2((0..3).map(|k| bulat2(self.vol[k])).sum()),
                "vol_non_batang": bulat2((0..3).map(|k| bulat2(self.nb[k])).sum()),
                "kelompok": (0..3).map(|k| json!({ "kelompok": KEL[k], "pcs": self.pcs[k], "vol": bulat2(self.vol[k]), "vol_non_batang": bulat2(self.nb[k]) })).collect::<Vec<_>>() })
    }
}

struct Btg {
    thn: i32,
    blok: String,
    tpk: String,
    kel: usize,
    kel_raw: String,
    jenis: String,
    barcode: String,
    pjg: Option<f64>,
    dia: Option<f64>,
    vol: f64,
    lhp: NaiveDate,
    no_lhp: String,
    sortimen: String,
    keluar: Option<NaiveDate>,
    tujuan: String,
    /// Masuk stok: tanggal LHP; untuk potongan = tanggal bucking.
    masuk: NaiveDate,
    /// Potongan bucking: bukan penambahan LHP, masuk lewat selisih bucking.
    potong: bool,
    /// Batang induk yang di-bucking: `keluar` = tanggal bucking, bukan SKSHHK.
    dibucking: bool,
    /// Masuk dokumen DKDS/Afkir: `keluar` = tanggal dokumen.
    afkir: bool,
}

struct Lot {
    thn: i32,
    blok: String,
    tpk: String,
    no_lhp: String,
    tgl: NaiveDate,
    vol: f64,
    keluar: Vec<(NaiveDate, f64, String)>,
}

impl Btg {
    /// Keluar berdasarkan SKSHHK pada periode (induk yang di-bucking keluar lewat selisih bucking).
    fn keluar_skshhk(&self, dari: NaiveDate, ke: NaiveDate) -> bool {
        !self.dibucking && !self.afkir && self.keluar.is_some_and(|k| k >= dari && k <= ke)
    }
}

impl Lot {
    fn sisa(&self, d: NaiveDate) -> f64 {
        self.vol - self.keluar.iter().filter(|k| k.0 <= d).map(|k| k.1).sum::<f64>()
    }
}

#[derive(Default, Clone)]
struct Bayar {
    kb_psdh: String,
    ntpn_psdh: String,
    tgl_psdh: String,
    kb_dr: String,
    ntpn_dr: String,
    tgl_dr: String,
}

struct Tpk {
    kode: String,
    nama: String,
}

struct Data {
    y: i32,
    awal: NaiveDate,
    akhir: NaiveDate,
    akhir_lalu: NaiveDate,
    btg: Vec<Btg>,
    lot: Vec<Lot>,
    tpk: Vec<Tpk>,
    blok: HashMap<String, (String, String, String)>,
    bayar: HashMap<String, Bayar>,
    tarif: TarifLhp,
    tpn: Jml,
}

fn teks(r: &Baris, k: &str) -> String {
    match r.get(k) {
        Some(Value::String(s)) => s.trim().to_string(),
        Some(Value::Number(n)) => n.to_string(),
        _ => String::new(),
    }
}

fn angka(r: &Baris, k: &str) -> Option<f64> {
    match r.get(k) {
        Some(Value::Number(n)) => n.as_f64(),
        Some(Value::String(s)) => s.parse().ok(),
        _ => None,
    }
}

fn daftar(v: Option<&Value>) -> Vec<Baris> {
    v.and_then(Value::as_array).map(|a| a.iter().filter_map(|x| x.as_object().cloned()).collect()).unwrap_or_default()
}

/// Kunci blok dari No. LHP ("004/ITCIKU/LHP-KB/THPB.DPd-KUKAR-RKT2024/2024" → "thpbdpdkukarrkt2024").
fn kunci_lhp(no: &str) -> Option<String> {
    let seg = no.split('/').nth(3)?;
    let k: String = seg.chars().filter(|c| c.is_ascii_alphanumeric()).collect::<String>().to_lowercase();
    (!k.is_empty()).then_some(k)
}

fn ke_antara(tujuan: &str) -> bool {
    tujuan.to_lowercase().contains("tpk")
}

async fn muat(s: &AppState, y: i32) -> Result<Data, ApiError> {
    let akhir = NaiveDate::from_ymd_opt(y, 12, 31).ok_or_else(galat_500)?;
    let awal = NaiveDate::from_ymd_opt(y, 1, 1).ok_or_else(galat_500)?;
    let akhir_lalu = NaiveDate::from_ymd_opt(y - 1, 12, 31).ok_or_else(galat_500)?;
    let ak = akhir.to_string();

    // 1) batang LHP s/d akhir tahun + tanggal keluarnya
    let mut p = Param::default();
    let t = p.ikat_str(&ak);
    let rows = baris(
        s,
        &p,
        &format!(
            // Stok = stok aplikasi: batang induk yang di-bucking keluar pada tanggal bucking, potongannya
            // masuk pada tanggal itu dan keluar pada SKSHHK-nya sendiri (selisih bucking, lihat `Data::bucking`).
            "WITH jb AS (
                SELECT p.id_kayu, p.is_bucking, MAX(p.tanggal_skshhk) AS tgl,
                       MAX(COALESCE(NULLIF(TRIM(p.tujuan_skshhk),''), p.pembeli, '')) AS tujuan
                FROM t_penjualan p GROUP BY p.id_kayu, p.is_bucking),
             bk AS (
                SELECT id_batang_induk AS id_kayu, MIN(tanggal_bucking) AS tgl
                FROM t_bucking WHERE COALESCE(status,'') <> 'VOID' GROUP BY id_batang_induk),
             af AS (
                SELECT ab.id_kayu, ab.is_bucking, MIN(a.tanggal) AS tgl
                FROM t_afkir_kb_batang ab JOIN t_afkir_kb a ON a.id = ab.afkir_id GROUP BY ab.id_kayu, ab.is_bucking)
             SELECT EXTRACT(YEAR FROM l.tanggal_lhp)::int AS thn, COALESCE(l.kode_blok,'') AS blok,
                    COALESCE(l.tpk_hutan,'') AS tpk, COALESCE(l.kelompok_jenis,'') AS kel, COALESCE(l.jenis,'') AS jenis,
                    COALESCE(l.id_barcode, l.id_kayu) AS barcode, l.panjang_m::float8 AS pjg, l.diameter_rata_cm::float8 AS dia,
                    COALESCE(l.volume_m3,0)::float8 AS vol, l.tanggal_lhp::text AS lhp, l.tanggal_lhp::text AS masuk,
                    COALESCE(l.no_lhp,'') AS no_lhp, ({SORTIMEN}) AS sortimen, FALSE AS potong,
                    (l.status_baris::text = 'DIBUCKING' AND bk.tgl IS NOT NULL) AS dibucking,
                    (CASE WHEN l.status_baris::text = 'TERJUAL' THEN jb.tgl
                          WHEN l.status_baris::text = 'DIBUCKING' THEN bk.tgl
                          WHEN l.status_baris::text = 'AFKIR' THEN af.tgl END)::text AS keluar,
                    CASE WHEN l.status_baris::text = 'TERJUAL' THEN jb.tujuan ELSE '' END AS tujuan,
                    (l.status_baris::text = 'AFKIR' AND af.tgl IS NOT NULL) AS afkir
             FROM t_lhp_batang l LEFT JOIN jb ON jb.id_kayu = l.id_kayu AND NOT jb.is_bucking LEFT JOIN bk ON bk.id_kayu = l.id_kayu
             LEFT JOIN af ON af.id_kayu = l.id_kayu AND NOT af.is_bucking
             WHERE l.status_baris::text <> 'VOID' AND l.tanggal_lhp IS NOT NULL AND l.tanggal_lhp <= {t}::date
             UNION ALL
             SELECT EXTRACT(YEAR FROM l.tanggal_lhp)::int, COALESCE(l.kode_blok,''),
                    COALESCE(l.tpk_hutan,''), COALESCE(l.kelompok_jenis,''), COALESCE(l.jenis,''),
                    COALESCE(b.id_barcode_potongan, b.id_potongan), b.panjang_m::float8, b.diameter_rata_cm::float8,
                    COALESCE(b.volume_m3,0)::float8, l.tanggal_lhp::text, b.tanggal_bucking::text,
                    COALESCE(l.no_lhp,''), ({SORTIMEN}), TRUE, FALSE,
                    (CASE WHEN b.status = 'TERJUAL' THEN jb.tgl WHEN b.status = 'AFKIR' THEN af.tgl END)::text,
                    CASE WHEN b.status = 'TERJUAL' THEN jb.tujuan ELSE '' END,
                    (b.status = 'AFKIR' AND af.tgl IS NOT NULL)
             FROM t_bucking b JOIN t_lhp_batang l ON l.id_kayu = b.id_batang_induk
             LEFT JOIN jb ON jb.id_kayu = b.id_potongan AND jb.is_bucking
             LEFT JOIN af ON af.id_kayu = b.id_potongan AND af.is_bucking
             WHERE COALESCE(b.status,'') <> 'VOID' AND b.tanggal_bucking IS NOT NULL
               AND l.status_baris::text = 'DIBUCKING' AND l.tanggal_lhp IS NOT NULL AND l.tanggal_lhp <= {t}::date
             ORDER BY 10, 12, 6"
        ),
    )
    .await?;

    // 2) data kecil dalam satu perjalanan: TPK, blok, stapel, billing, pengukuran belum LHP
    let mut p = Param::default();
    let (t1, t2, t3, t4) = (p.ikat_str(&ak), p.ikat_str(&ak), p.ikat_str(&ak), p.ikat_str(&ak));
    let lain = baris(
        s,
        &p,
        &format!(
            "SELECT
               (SELECT json_agg(x ORDER BY x.jenis, x.kode_tpk) FROM (SELECT kode_tpk, nama_tpk, jenis_tpk::text AS jenis
                  FROM m_tpk WHERE status::text='Aktif' AND jenis_tpk::text IN ('Hutan','Antara')) x) AS tpk,
               (SELECT json_agg(x) FROM (SELECT kode_blok, nama_blok, COALESCE(jenis_hutan,'') AS jenis_hutan,
                  COALESCE(tahun_rkt,'') AS tahun_rkt FROM m_blok_rkt) x) AS blok,
               (SELECT json_agg(x ORDER BY x.tgl, x.no_lhp) FROM (SELECT COALESCE(no_lhp,'') AS no_lhp, tanggal::text AS tgl,
                  SUM(total_volume)::float8 AS vol FROM t_stapel_meter_lhp WHERE tanggal <= {t1}::date
                  GROUP BY no_lhp, tanggal) x) AS lot,
               (SELECT json_agg(x ORDER BY x.tgl, x.id) FROM (SELECT id, tanggal::text AS tgl, COALESCE(volume,0)::float8 AS vol,
                  COALESCE(tujuan,'') AS tujuan FROM t_penjualan_stapel WHERE tanggal <= {t2}::date) x) AS jual_stapel,
               (SELECT json_agg(x) FROM (
                  SELECT l.no_lhp, MAX(d.kode_billing_psdh) AS kb_psdh, MAX(d.ntpn_psdh) AS ntpn_psdh, MAX(d.tanggal_psdh)::text AS tgl_psdh,
                         MAX(d.kode_billing_dr) AS kb_dr, MAX(d.ntpn_dr) AS ntpn_dr, MAX(d.tanggal_dr)::text AS tgl_dr
                  FROM t_lhp_batang l JOIN t_dr_psdh d ON d.id_barcode_ref = l.id_barcode
                  WHERE l.no_lhp IS NOT NULL GROUP BY l.no_lhp
                  UNION ALL
                  SELECT d.nomor_elhp, MAX(d.kode_billing_psdh), MAX(d.ntpn_psdh), MAX(d.tanggal_psdh)::text,
                         MAX(d.kode_billing_dr), MAX(d.ntpn_dr), MAX(d.tanggal_dr)::text
                  FROM t_dr_psdh d WHERE COALESCE(d.nomor_elhp,'') <> '' GROUP BY d.nomor_elhp) x) AS bayar,
               (SELECT json_agg(x) FROM (SELECT COALESCE(p.kelompok_jenis,'') AS kel, COUNT(*)::int AS pcs,
                  COALESCE(SUM(p.volume_m3),0)::float8 AS vol
                  FROM t_lhc_pengukuran p WHERE p.tanggal_pengukuran <= {t3}::date
                    AND NOT EXISTS (SELECT 1 FROM t_lhp_batang l WHERE l.id_barcode = p.id_barcode AND l.tanggal_lhp <= {t4}::date)
                  GROUP BY 1) x) AS tpn"
        ),
    )
    .await?;
    let lain = lain.into_iter().next().unwrap_or_default();
    let tarif = TarifLhp::muat(s, None).await?;

    let mut tpk: Vec<Tpk> = daftar(lain.get("tpk")).iter().map(|r| Tpk { kode: teks(r, "kode_tpk"), nama: teks(r, "nama_tpk") }).collect();
    let blok: HashMap<String, (String, String, String)> = daftar(lain.get("blok"))
        .iter()
        .map(|r| (teks(r, "kode_blok"), (teks(r, "nama_blok"), teks(r, "jenis_hutan"), teks(r, "tahun_rkt"))))
        .collect();

    // TPK utama = TPK batang terbanyak (dipakai untuk batang tanpa TPK dan stapel)
    let mut hit: HashMap<String, usize> = HashMap::new();
    for r in &rows {
        let k = teks(r, "tpk");
        if !k.is_empty() {
            *hit.entry(k).or_default() += 1;
        }
    }
    let utama = hit
        .iter()
        .max_by(|a, b| a.1.cmp(b.1).then(b.0.cmp(a.0)))
        .map(|x| x.0.clone())
        .or_else(|| tpk.first().map(|t| t.kode.clone()))
        .unwrap_or_else(|| "TPK Hutan".into());

    let mut kunci_blok: HashMap<String, HashMap<String, usize>> = HashMap::new();
    let btg: Vec<Btg> = rows
        .iter()
        .filter_map(|r| {
            let lhp = tgl(&teks(r, "lhp"))?;
            let no_lhp = teks(r, "no_lhp");
            let blok = teks(r, "blok");
            if let Some(k) = kunci_lhp(&no_lhp) {
                *kunci_blok.entry(k).or_default().entry(blok.clone()).or_default() += 1;
            }
            let tpk_b = teks(r, "tpk");
            Some(Btg {
                thn: r.get("thn").and_then(Value::as_i64).unwrap_or(lhp.year() as i64) as i32,
                blok,
                tpk: if tpk_b.is_empty() { utama.clone() } else { tpk_b },
                kel: kel_idx(&teks(r, "kel")),
                kel_raw: teks(r, "kel"),
                jenis: teks(r, "jenis"),
                barcode: teks(r, "barcode"),
                pjg: angka(r, "pjg"),
                dia: angka(r, "dia"),
                vol: angka(r, "vol").unwrap_or(0.0),
                lhp,
                no_lhp,
                sortimen: teks(r, "sortimen"),
                keluar: tgl(&teks(r, "keluar")),
                tujuan: teks(r, "tujuan"),
                masuk: tgl(&teks(r, "masuk")).unwrap_or(lhp),
                potong: r.get("potong").and_then(Value::as_bool).unwrap_or(false),
                dibucking: r.get("dibucking").and_then(Value::as_bool).unwrap_or(false),
                afkir: r.get("afkir").and_then(Value::as_bool).unwrap_or(false),
            })
        })
        .collect();

    // stapel: blok dari kunci No. LHP batang yang sama, penjualan FIFO
    let blok_dari_kunci = |no: &str| -> String {
        kunci_lhp(no)
            .and_then(|k| kunci_blok.get(&k))
            .and_then(|m| m.iter().max_by(|a, b| a.1.cmp(b.1)).map(|x| x.0.clone()))
            .unwrap_or_default()
    };
    let mut lot: Vec<Lot> = daftar(lain.get("lot"))
        .iter()
        .filter_map(|r| {
            let d = tgl(&teks(r, "tgl"))?;
            let no = teks(r, "no_lhp");
            Some(Lot { thn: d.year(), blok: blok_dari_kunci(&no), tpk: utama.clone(), no_lhp: no, tgl: d, vol: angka(r, "vol").unwrap_or(0.0), keluar: vec![] })
        })
        .collect();
    for j in daftar(lain.get("jual_stapel")) {
        let Some(d) = tgl(&teks(&j, "tgl")) else { continue };
        let mut sisa = angka(&j, "vol").unwrap_or(0.0);
        let tujuan = teks(&j, "tujuan");
        for l in lot.iter_mut() {
            if sisa <= 1e-9 {
                break;
            }
            let ada = l.vol - l.keluar.iter().map(|k| k.1).sum::<f64>();
            if ada <= 1e-9 || l.tgl > d {
                continue;
            }
            let ambil = ada.min(sisa);
            l.keluar.push((d, ambil, tujuan.clone()));
            sisa -= ambil;
        }
    }

    let mut bayar: HashMap<String, Bayar> = HashMap::new();
    for r in daftar(lain.get("bayar")) {
        let no = teks(&r, "no_lhp");
        if no.is_empty() || bayar.contains_key(&no) {
            continue;
        }
        bayar.insert(
            no,
            Bayar {
                kb_psdh: teks(&r, "kb_psdh"),
                ntpn_psdh: teks(&r, "ntpn_psdh"),
                tgl_psdh: teks(&r, "tgl_psdh"),
                kb_dr: teks(&r, "kb_dr"),
                ntpn_dr: teks(&r, "ntpn_dr"),
                tgl_dr: teks(&r, "tgl_dr"),
            },
        );
    }

    let mut tpn = Jml::default();
    for r in daftar(lain.get("tpn")) {
        let k = kel_idx(&teks(&r, "kel"));
        tpn.pcs[k] += angka(&r, "pcs").unwrap_or(0.0);
        tpn.vol[k] += angka(&r, "vol").unwrap_or(0.0);
    }

    // TPK yang muncul di data tapi tidak ada di master tetap ditampilkan
    let kenal: BTreeSet<String> = tpk.iter().map(|t| t.kode.clone()).collect();
    let mut lain_tpk: BTreeSet<String> = btg.iter().map(|b| b.tpk.clone()).collect();
    lain_tpk.extend(lot.iter().map(|l| l.tpk.clone()));
    for k in lain_tpk {
        if !kenal.contains(&k) {
            tpk.push(Tpk { nama: k.clone(), kode: k });
        }
    }

    Ok(Data { y, awal, akhir, akhir_lalu, btg, lot, tpk, blok, bayar, tarif, tpn })
}

impl Data {
    fn stok(&self, d: NaiveDate, fb: impl Fn(&Btg) -> bool, fl: impl Fn(&Lot) -> bool) -> Jml {
        let mut j = Jml::default();
        for b in self.btg.iter().filter(|b| b.masuk <= d && b.keluar.is_none_or(|k| k > d) && fb(b)) {
            j.pcs[b.kel] += 1.0;
            j.vol[b.kel] += b.vol;
        }
        for l in self.lot.iter().filter(|l| l.tgl <= d && fl(l)) {
            j.nb[1] += l.sisa(d);
        }
        j
    }

    fn lhp(&self, dari: NaiveDate, ke: NaiveDate, fb: impl Fn(&Btg) -> bool, fl: impl Fn(&Lot) -> bool) -> Jml {
        let mut j = Jml::default();
        for b in self.btg.iter().filter(|b| !b.potong && b.lhp >= dari && b.lhp <= ke && fb(b)) {
            j.pcs[b.kel] += 1.0;
            j.vol[b.kel] += b.vol;
        }
        for l in self.lot.iter().filter(|l| l.tgl >= dari && l.tgl <= ke && fl(l)) {
            j.nb[1] += l.vol;
        }
        j
    }

    /// Keluar berdasarkan SKSHHK; `antara` = Some(true) hanya tujuan TPK, Some(false) selainnya.
    fn keluar(&self, dari: NaiveDate, ke: NaiveDate, antara: Option<bool>, fb: impl Fn(&Btg) -> bool, fl: impl Fn(&Lot) -> bool) -> Jml {
        let cocok = |t: &str| antara.is_none_or(|a| ke_antara(t) == a);
        let mut j = Jml::default();
        for b in self.btg.iter().filter(|b| b.keluar_skshhk(dari, ke) && cocok(&b.tujuan) && fb(b)) {
            j.pcs[b.kel] += 1.0;
            j.vol[b.kel] += b.vol;
        }
        for l in self.lot.iter().filter(|l| fl(l)) {
            for k in l.keluar.iter().filter(|k| k.0 >= dari && k.0 <= ke && cocok(&k.2)) {
                j.nb[1] += k.1;
            }
        }
        j
    }

    /// Selisih bucking (pengurangan lain-lain): batang induk yang di-bucking pada periode ini dikurangi
    /// potongannya yang masuk. Bisa negatif (potongan lebih banyak dari induknya). Dengan ini
    /// SO awal + LHP − SKSHHK − selisih = stok akhir = stok aplikasi (batang + potongan AKTIF).
    fn bucking(&self, dari: NaiveDate, ke: NaiveDate, fb: impl Fn(&Btg) -> bool) -> Jml {
        let mut j = Jml::default();
        for b in self.btg.iter().filter(|b| fb(b)) {
            let tanda = if b.dibucking && b.keluar.is_some_and(|k| k >= dari && k <= ke) {
                1.0
            } else if b.potong && b.masuk >= dari && b.masuk <= ke {
                -1.0
            } else {
                continue;
            };
            j.pcs[b.kel] += tanda;
            j.vol[b.kel] += tanda * b.vol;
        }
        j
    }

    /// Keluar lewat dokumen DKDS / Kayu Afkir pada periode (batang atau potongan).
    fn afkir(&self, dari: NaiveDate, ke: NaiveDate, fb: impl Fn(&Btg) -> bool) -> Jml {
        let mut j = Jml::default();
        for b in self.btg.iter().filter(|b| b.afkir && b.keluar.is_some_and(|k| k >= dari && k <= ke) && fb(b)) {
            j.pcs[b.kel] += 1.0;
            j.vol[b.kel] += b.vol;
        }
        j
    }

    /// Pengurangan lain-lain (selain SKSHHK) = DKDS/afkir + selisih bucking.
    fn lain(&self, dari: NaiveDate, ke: NaiveDate, fb: impl Fn(&Btg) -> bool + Copy) -> Jml {
        self.afkir(dari, ke, fb).tambah(&self.bucking(dari, ke, fb))
    }

    fn nama_tpk(&self, kode: &str) -> String {
        self.tpk.iter().find(|t| t.kode == kode).map(|t| t.nama.clone()).unwrap_or_else(|| kode.to_string())
    }

    fn label_blok(&self, kode: &str) -> String {
        if kode.is_empty() {
            return "Kayu Non Batang Per Batang (Stapel)".into();
        }
        let (nama, jh, trkt) = self.blok.get(kode).cloned().unwrap_or_else(|| (kode.to_string(), String::new(), String::new()));
        let digit: Vec<String> = kode
            .split(|c: char| !c.is_ascii_digit())
            .filter(|x| x.len() == 4)
            .map(String::from)
            .collect();
        let thn_kode = digit.last().cloned().unwrap_or_else(|| trkt.clone());
        let jh = if jh.is_empty() { kode.split('-').next().unwrap_or("").to_string() } else { jh };
        if jh.is_empty() || thn_kode.is_empty() {
            return format!("Blok {nama}");
        }
        if kode.to_uppercase().contains("-CO") && !trkt.is_empty() && trkt != thn_kode {
            format!("Blok {jh} RKTPH Tahun {trkt} Carry Over RKTPH Tahun {thn_kode}")
        } else {
            format!("Blok {jh} RKTPH Tahun {thn_kode}")
        }
    }

    /// Tahun produksi lama (< y) yang masih punya stok per 31 Des tahun lalu atau keluar tahun ini.
    fn tahun_lama(&self) -> Vec<i32> {
        let mut t: BTreeSet<i32> = BTreeSet::new();
        for b in &self.btg {
            if b.thn < self.y && b.keluar.is_none_or(|k| k > self.akhir_lalu) {
                t.insert(b.thn);
            }
        }
        for l in &self.lot {
            if l.thn < self.y && l.sisa(self.akhir_lalu) > 0.005 {
                t.insert(l.thn);
            }
        }
        t.into_iter().collect()
    }

    fn so_awal(&self) -> Jml {
        let y = self.y;
        self.stok(self.akhir_lalu, |b| b.thn < y, |l| l.thn < y)
    }
}

// ═══ PSDH/DR ════════════════════════════════════════════════

#[derive(Default, Clone)]
struct SelPsdh {
    vol: f64,
    kw_psdh: f64,
    kw_dr: f64,
    by_psdh: f64,
    by_dr: f64,
    tarif: Option<(f64, f64)>,
    beragam: bool,
    tanpa_tarif: bool,
}

struct Psdh {
    /// [triwulan][sortimen][kelompok]
    sel: Vec<[[SelPsdh; 3]; 3]>,
    lhp_tanpa_tarif: BTreeSet<String>,
}

impl Psdh {
    fn total(&self) -> SelPsdh {
        let mut t = SelPsdh::default();
        for tw in &self.sel {
            for s in tw {
                for c in s {
                    t.vol += bulat2(c.vol);
                    t.kw_psdh += c.kw_psdh;
                    t.kw_dr += c.kw_dr;
                    t.by_psdh += c.by_psdh;
                    t.by_dr += c.by_dr;
                }
            }
        }
        t
    }
}

fn hitung_psdh(d: &Data) -> Psdh {
    // grup No. LHP × spesies × kelompok × sortimen (volume dibulatkan per grup, sama dengan laporan PSDH/DR)
    let mut grup: BTreeMap<(String, String, usize, usize), f64> = BTreeMap::new();
    let mut tgl_lhp: HashMap<String, NaiveDate> = HashMap::new();
    for b in d.btg.iter().filter(|b| !b.potong && b.thn == d.y && !b.no_lhp.is_empty()) {
        let si = match b.sortimen.as_str() {
            "KBS" => 1,
            "KBK" => 2,
            _ => 0,
        };
        *grup.entry((b.no_lhp.clone(), b.jenis.clone(), b.kel, si)).or_default() += b.vol;
        let e = tgl_lhp.entry(b.no_lhp.clone()).or_insert(b.lhp);
        if b.lhp < *e {
            *e = b.lhp;
        }
    }
    let mut sel: Vec<[[SelPsdh; 3]; 3]> = (0..4).map(|_| Default::default()).collect();
    let mut tanpa: BTreeSet<String> = BTreeSet::new();
    for ((no, jenis, k, si), vol) in grup {
        let tw = tgl_lhp.get(&no).map(|t| (t.month0() / 3) as usize).unwrap_or(0);
        let c = &mut sel[tw][si][k];
        let vol = bulat2(vol);
        c.vol += vol;
        let by = d.bayar.get(&no).cloned().unwrap_or_default();
        match d.tarif.cari(&no, Some(&jenis), SORT[si]) {
            Some(t) => {
                let (p, r, _) = estimasi(vol, t);
                c.kw_psdh += p as f64;
                c.kw_dr += r as f64;
                if !by.ntpn_psdh.is_empty() {
                    c.by_psdh += p as f64;
                }
                if !by.ntpn_dr.is_empty() {
                    c.by_dr += r as f64;
                }
                let kurs = if t.dr_mata_uang == "USD" { t.kurs.filter(|k| *k > 0.0).unwrap_or(crate::laporan::KURS_USD) } else { 1.0 };
                let satuan = (t.psdh, t.dr_nilai * kurs);
                match c.tarif {
                    None if !c.beragam => c.tarif = Some(satuan),
                    Some(x) if x != satuan => {
                        c.tarif = None;
                        c.beragam = true;
                    }
                    _ => {}
                }
            }
            None => {
                c.tanpa_tarif = true;
                tanpa.insert(no.clone());
            }
        }
    }
    Psdh { sel, lhp_tanpa_tarif: tanpa }
}

// ═══ JSON layar ═════════════════════════════════════════════

async fn ringkasan(_u: AuthUser, State(s): State<AppState>, Query(a): Q) -> Hasil {
    let y = tahun_arg(&a)?;
    let (isian, tersimpan) = muat_isian(&s, y).await;
    let d = muat(&s, y).await?;
    let (so, yy) = (d.so_awal(), d.y);
    let lhp = d.lhp(d.awal, d.akhir, |_| true, |_| true);
    let keluar = d.keluar(d.awal, d.akhir, None, |_| true, |_| true);
    let bucking = d.bucking(d.awal, d.akhir, |_| true);
    let afkir = d.afkir(d.awal, d.akhir, |_| true);
    let akhir = d.stok(d.akhir, |_| true, |_| true);
    let ps = hitung_psdh(&d);
    let tot = ps.total();
    let per_tpk: Vec<Value> = d
        .tpk
        .iter()
        .map(|t| {
            let k = t.kode.clone();
            let k2 = k.clone();
            json!({ "kode_tpk": t.kode, "nama_tpk": t.nama, "stok": d.stok(d.akhir, |b| b.tpk == k, |l| l.tpk == k2).json() })
        })
        .collect();
    jawab(
        StatusCode::OK,
        json!({
            "tahun": y, "isian": isian, "tersimpan": tersimpan,
            "tahun_lama": d.tahun_lama(),
            "ringkasan": {
                "so_awal": so.json(), "lhp": lhp.json(), "keluar": keluar.json(), "bucking": bucking.json(), "afkir": afkir.json(), "stok_akhir": akhir.json(),
                "stok_akhir_lama": d.stok(d.akhir, |b| b.thn < yy, |l| l.thn < yy).json(),
                "stok_akhir_baru": d.stok(d.akhir, |b| b.thn == yy, |l| l.thn == yy).json(),
                "belum_lhp": d.tpn.json(), "per_tpk": per_tpk,
                "psdh": { "kewajiban_psdh": tot.kw_psdh, "kewajiban_dr": tot.kw_dr, "bayar_psdh": tot.by_psdh, "bayar_dr": tot.by_dr,
                          "volume_lhp": bulat2(tot.vol), "lhp_tanpa_tarif": ps.lhp_tanpa_tarif.iter().collect::<Vec<_>>() },
            }
        }),
    )
}

// ═══ Excel: pembantu ════════════════════════════════════════

fn galat_xlsx(x: XlsxError) -> ApiError {
    eprintln!("Galat Excel BA Stok Opname: {x}");
    galat_500()
}

fn kolom(c: u16) -> String {
    let mut n = c as u32 + 1;
    let mut s = String::new();
    while n > 0 {
        let m = (n - 1) % 26;
        s.insert(0, (b'A' + m as u8) as char);
        n = (n - 1) / 26;
    }
    s
}

fn sel(r: u32, c: u16) -> String {
    format!("{}{}", kolom(c), r + 1)
}

fn rumus(ws: &mut Worksheet, r: u32, c: u16, f: &str, nilai: f64, g: &F) -> Result<(), XlsxError> {
    let hasil = format!("{}", (nilai * 1e6).round() / 1e6);
    ws.write_formula_with_format(r, c, Formula::new(f).set_result(hasil), &g.format())?;
    Ok(())
}

fn tgl_panjang(d: NaiveDate) -> String {
    format!("{:02} {} {}", d.day(), BULAN_TGL[d.month() as usize], d.year())
}

fn tgl_isian(s: &str) -> String {
    tgl(s).map(tgl_panjang).unwrap_or_else(|| s.trim().to_string())
}

fn hari(d: NaiveDate) -> &'static str {
    match d.weekday() {
        Weekday::Mon => "Senin",
        Weekday::Tue => "Selasa",
        Weekday::Wed => "Rabu",
        Weekday::Thu => "Kamis",
        Weekday::Fri => "Jumat",
        Weekday::Sat => "Sabtu",
        Weekday::Sun => "Minggu",
    }
}

fn atau_titik(s: &str) -> String {
    if s.trim().is_empty() { "....................".into() } else { s.trim().to_string() }
}

fn vol_id(x: f64) -> String {
    let t = format!("{:.2}", x.abs());
    let (b, p) = t.split_once('.').unwrap_or((&t, "00"));
    let mut out = String::new();
    for (i, ch) in b.chars().enumerate() {
        if i > 0 && (b.len() - i) % 3 == 0 {
            out.push('.');
        }
        out.push(ch);
    }
    format!("{}{out},{p}", if x < 0.0 { "-" } else { "" })
}

fn f() -> F {
    F::new(FONT, 10.0)
}

// ═══ lembar BA (I–V, VIII–IX) ═══════════════════════════════

/// Lebar kolom lembar BA: A tepi, B romawi, C huruf, D nomor/NO, E-F jenis, G pcs, H vol, I keterangan.
const LEBAR_BA: [f64; 9] = [1.5, 4.5, 4.5, 6.0, 20.0, 14.0, 11.0, 13.0, 19.0];

struct Ba<'a> {
    ws: &'a mut Worksheet,
    r: u32,
    breaks: Vec<u32>,
    /// tinggi baris yang diatur sendiri (pt); baris lain = tinggi bawaan
    tinggi: HashMap<u32, f64>,
    /// baris awal halaman berjalan
    awal: u32,
}

/// Tinggi baris bawaan Arial 10 & ruang cetak A4 tegak (pt, setelah margin & kaki).
const TINGGI_BAWAAN: f64 = 12.75;
const RUANG_HALAMAN: f64 = 730.0;
/// Perkiraan tinggi satu tabel jenis kayu + judulnya.
const TINGGI_TABEL: f64 = 12.0 * TINGGI_BAWAAN + 3.0 * 13.2;

impl<'a> Ba<'a> {
    fn baru(ws: &'a mut Worksheet) -> Ba<'a> {
        Ba { ws, r: 0, breaks: vec![], tinggi: HashMap::new(), awal: 0 }
    }

    fn atur_tinggi(&mut self, r: u32, t: f64) -> Result<(), XlsxError> {
        self.tinggi.insert(r, t);
        self.ws.set_row_height(r, t)?;
        Ok(())
    }

    /// Pindah halaman bila blok setinggi `perlu` pt tidak muat lagi di halaman berjalan.
    fn jaga(&mut self, perlu: f64) {
        let pakai: f64 = (self.awal..self.r).map(|r| self.tinggi.get(&r).copied().unwrap_or(TINGGI_BAWAAN)).sum();
        if self.r > self.awal && pakai + perlu > RUANG_HALAMAN {
            self.pecah();
        }
    }

    /// Paragraf terbungkus dari kolom `c1` sampai I; tinggi baris diperkirakan dari panjang teks.
    fn paragraf(&mut self, c1: u16, t: &str, g: &F) -> Result<(), XlsxError> {
        let lebar: f64 = LEBAR_BA[c1 as usize..].iter().sum();
        let baris = ((t.chars().count() as f64) / (lebar * 1.12)).ceil().max(1.0);
        gabung(self.ws, self.r, c1, self.r, 8, V::T(t), &g.clone().bungkus().rata(FormatAlign::Justify))?;
        self.atur_tinggi(self.r, 13.2 * baris)?;
        self.r += 1;
        Ok(())
    }

    /// Judul bernomor: nomor di kolom `kol`, teks mulai kolom berikutnya (kolom ≥ D: digabung).
    fn judul(&mut self, kol: u16, nomor: &str, t: &str, tebal: bool) -> Result<(), XlsxError> {
        let g = if tebal { f().tebal() } else { f() };
        if kol >= 3 {
            let isi = if nomor.is_empty() { t.to_string() } else { format!("{nomor}  {t}") };
            self.paragraf(3, &isi, &g)
        } else {
            tulis(self.ws, self.r, kol, V::T(nomor), &g)?;
            self.paragraf(kol + 1, t, &g)
        }
    }

    fn kosong(&mut self, n: u32) {
        self.r += n;
    }

    fn label_isi(&mut self, kol: u16, label: &str, isi: &str) -> Result<(), XlsxError> {
        tulis(self.ws, self.r, kol, V::T(label), &f())?;
        tulis(self.ws, self.r, 5, V::T(":"), &f().rata(FormatAlign::Right))?;
        gabung(self.ws, self.r, 6, self.r, 8, V::T(isi), &f())?;
        self.r += 1;
        Ok(())
    }

    /// Tabel NO | JENIS KAYU | PCS | VOL (m³) | KETERANGAN (batang & non batang per batang).
    fn tabel_jenis(&mut self, j: &Jml, ket: &str) -> Result<(), XlsxError> {
        let ws = &mut *self.ws;
        let r0 = self.r;
        let h = f().garis().rata(FormatAlign::Center);
        tulis(ws, r0, 3, V::T("NO"), &h)?;
        gabung(ws, r0, 4, r0, 5, V::T("JENIS KAYU"), &h)?;
        tulis(ws, r0, 6, V::T("PCS"), &h)?;
        tulis(ws, r0, 7, V::T("VOL (m³)"), &h)?;
        tulis(ws, r0, 8, V::T("KETERANGAN"), &h)?;
        let c = f().garis();
        let cc = c.clone().rata(FormatAlign::Center);
        let n0 = c.clone().angka(N0);
        let n2 = c.clone().angka(N2);
        let mut r = r0 + 1;
        let mut sub = [0u32; 2];
        for (bi, &(romawi, judul)) in [("I", "Batang Perbatang"), ("II", "Non Batang Perbatang")].iter().enumerate() {
            tulis(ws, r, 3, V::T(romawi), &cc)?;
            gabung(ws, r, 4, r, 5, V::T(judul), &c)?;
            tulis(ws, r, 6, V::K, &c)?;
            tulis(ws, r, 7, V::K, &c)?;
            r += 1;
            let awal = r;
            for k in 0..3 {
                tulis(ws, r, 3, V::N((k + 1) as f64), &cc)?;
                gabung(ws, r, 4, r, 5, V::T(KEL[k]), &c)?;
                if bi == 0 {
                    tulis(ws, r, 6, V::N(j.pcs[k]), &n0)?;
                    tulis(ws, r, 7, V::N(bulat2(j.vol[k])), &n2)?;
                } else {
                    tulis(ws, r, 6, V::K, &n0)?;
                    tulis(ws, r, 7, V::N(bulat2(j.nb[k])), &n2)?;
                }
                r += 1;
            }
            tulis(ws, r, 3, V::K, &c)?;
            gabung(ws, r, 4, r, 5, V::T("Subtotal"), &c)?;
            let (p, v) = if bi == 0 {
                (j.pcs_tot(), (0..3).map(|k| bulat2(j.vol[k])).sum())
            } else {
                (0.0, (0..3).map(|k| bulat2(j.nb[k])).sum())
            };
            rumus(ws, r, 6, &format!("=SUM({}:{})", sel(awal, 6), sel(r - 1, 6)), p, &n0)?;
            rumus(ws, r, 7, &format!("=SUM({}:{})", sel(awal, 7), sel(r - 1, 7)), v, &n2)?;
            sub[bi] = r;
            r += 1;
        }
        gabung(ws, r0 + 1, 8, r - 1, 8, V::T(ket), &c.clone().bungkus().rata(FormatAlign::Top))?;
        let tb = f().garis().tebal();
        gabung(ws, r, 3, r, 5, V::T("JUMLAH"), &tb.clone().rata(FormatAlign::Center))?;
        rumus(ws, r, 6, &format!("={}+{}", sel(sub[0], 6), sel(sub[1], 6)), j.pcs_tot(), &tb.clone().angka(N0))?;
        rumus(ws, r, 7, &format!("={}+{}", sel(sub[0], 7), sel(sub[1], 7)), j.vol_tot(), &tb.clone().angka(N2))?;
        tulis(ws, r, 8, V::K, &tb)?;
        self.r = r + 2;
        Ok(())
    }

    fn periode(&mut self, t: &str) -> Result<(), XlsxError> {
        gabung(self.ws, self.r, 3, self.r, 8, V::T(t), &f().miring())?;
        self.r += 1;
        Ok(())
    }

    fn pecah(&mut self) {
        if self.r > 0 && self.breaks.last() != Some(&self.r) {
            self.breaks.push(self.r);
            self.awal = self.r;
        }
    }
}

fn lembar_ba(wb: &mut Workbook, d: &Data, isi: &Isian, ps: &Psdh, kode_form: &str) -> Result<(), XlsxError> {
    let y = d.y;
    let ws = wb.add_worksheet();
    ws.set_name("BA")?;
    for (i, w) in LEBAR_BA.iter().enumerate() {
        ws.set_column_width(i as u16, *w)?;
    }
    let mut b = Ba::baru(ws);

    // kop
    if !kode_form.is_empty() {
        tulis(b.ws, 0, 8, V::T(kode_form), &F::new(FONT, 9.0).rata(FormatAlign::Right))?;
    }
    pasang_logo(b.ws, 1, 1, LOGO.0, LOGO.1, 0, 0)?;
    b.r = 5;
    let judul_tahun = format!("TAHUN {y}");
    for (i, t) in ["BERITA ACARA PEMERIKSAAN STOK OPNAME", "PRODUKSI KAYU BULAT RKTPH", "PBPH PT ITCI KARTIKA UTAMA", judul_tahun.as_str()]
        .iter()
        .enumerate()
    {
        gabung(b.ws, b.r + i as u32, 1, b.r + i as u32, 8, V::T(t), &f().tebal().rata(FormatAlign::Center))?;
    }
    b.r += 5;

    let tba = tgl(&isi.tanggal_ba).unwrap_or_else(|| NaiveDate::from_ymd_opt(y + 1, 1, 5).unwrap_or(d.akhir));
    let pembuka = format!(
        "Pada hari ini {} tanggal {} bulan {} tahun {}, kami yang bertanda tangan di bawah ini :",
        hari(tba),
        terbilang(tba.day() as i64),
        BULAN_TGL[tba.month() as usize],
        terbilang(tba.year() as i64)
    );
    b.paragraf(1, &format!("          {pembuka}"), &f())?;
    b.kosong(1);
    for (i, o) in isi.tim.iter().enumerate() {
        tulis(b.ws, b.r, 2, V::T(&format!("{}.", i + 1)), &f().rata(FormatAlign::Right))?;
        b.label_isi(3, "Nama", &atau_titik(&o.nama))?;
        b.label_isi(3, "Jabatan", &atau_titik(&o.jabatan))?;
        b.kosong(1);
    }
    b.paragraf(
        1,
        &format!(
            "Selaku tim pelaksana kegiatan Stock Opname produksi kayu bulat RKT PBPH PT ITCI Kartika Utama Tahun {y}, berdasarkan Surat Tugas dari {} dengan Nomor : {} Tanggal {}",
            isi.pemberi_tugas.trim(),
            atau_titik(&isi.nomor_surat_tugas),
            if isi.tanggal_surat_tugas.trim().is_empty() { "....................".to_string() } else { tgl_isian(&isi.tanggal_surat_tugas) }
        ),
        &f(),
    )?;
    b.kosong(1);
    b.paragraf(
        1,
        &format!(
            "Selanjutnya secara bersama-sama telah melakukan Stock Opname Kayu Bulat RKT PBPH PT. ITCI KARTIKA UTAMA Tahun {y}, yang berlokasi di wilayah {}.",
            isi.wilayah.trim()
        ),
        &f(),
    )?;
    b.kosong(1);

    // I. DATA UMUM
    b.judul(1, "I.", "DATA UMUM", true)?;
    tulis(b.ws, b.r, 2, V::T("1."), &f())?;
    b.label_isi(3, "Nama Perusahaan", PERUSAHAAN)?;
    b.kosong(1);
    tulis(b.ws, b.r, 2, V::T("2."), &f())?;
    tulis(b.ws, b.r, 3, V::T("SK RKT PH"), &f())?;
    b.r += 1;
    b.label_isi(3, "Nomor", &atau_titik(&isi.sk_nomor))?;
    b.label_isi(3, "Tanggal", &if isi.sk_tanggal.trim().is_empty() { "....................".into() } else { tgl_isian(&isi.sk_tanggal).to_uppercase() })?;
    b.label_isi(3, "Masa Berlaku SK", &tgl(&isi.sk_masa_berlaku).map(|x| x.format("%d/%m/%Y").to_string()).unwrap_or_else(|| atau_titik(&isi.sk_masa_berlaku)))?;
    b.kosong(1);
    tulis(b.ws, b.r, 2, V::T("3."), &f())?;
    tulis(b.ws, b.r, 3, V::T("Letak/Lokasi"), &f())?;
    b.r += 1;
    b.label_isi(3, "Camp", &isi.camp)?;
    b.kosong(1);

    // II. TARGET RKTPH
    b.judul(1, "II.", &format!("TARGET RKTPH Tahun {y}"), true)?;
    let luas: f64 = isi.target.iter().filter_map(|t| t.luas).sum();
    let pohon: f64 = isi.target.iter().filter_map(|t| t.pohon).sum();
    let volume: f64 = isi.target.iter().filter_map(|t| t.volume).sum();
    b.label_isi(2, "Luas", &format!("{} Ha", vol_id(luas)))?;
    b.label_isi(2, "Produksi", &format!("{} Pohon - {} m³", vol_id(pohon).trim_end_matches(",00"), vol_id(volume)))?;
    b.kosong(1);
    gabung(b.ws, b.r, 2, b.r, 8, V::T("Dengan rincian target tebangan sebagai berikut ;"), &f())?;
    b.r += 1;
    {
        let ws = &mut *b.ws;
        let r0 = b.r;
        let h = f().garis().rata(FormatAlign::Center);
        tulis(ws, r0, 2, V::T("No"), &h)?;
        gabung(ws, r0, 3, r0, 5, V::T("Target"), &h)?;
        tulis(ws, r0, 6, V::T("Luas (Ha)"), &h)?;
        tulis(ws, r0, 7, V::T("Pohon (N)"), &h)?;
        tulis(ws, r0, 8, V::T("Volume (m³)"), &h)?;
        let c = f().garis();
        let mut r = r0 + 1;
        let daftar_t: Vec<Target> = if isi.target.is_empty() { vec![Target::default()] } else { isi.target.clone() };
        for (i, t) in daftar_t.iter().enumerate() {
            tulis(ws, r, 2, V::N((i + 1) as f64), &c.clone().rata(FormatAlign::Center))?;
            gabung(ws, r, 3, r, 5, V::T(&t.uraian), &c.clone().bungkus())?;
            let tinggi = ((t.uraian.chars().count() as f64) / 42.0).ceil().max(1.0) * 13.2;
            ws.set_row_height(r, tinggi)?;
            tulis(ws, r, 6, t.luas.map(V::N).unwrap_or(V::K), &c.clone().angka(N2))?;
            tulis(ws, r, 7, V::N(t.pohon.unwrap_or(0.0)), &c.clone().angka(N0))?;
            tulis(ws, r, 8, t.volume.map(V::N).unwrap_or(V::K), &c.clone().angka(N2))?;
            r += 1;
        }
        let tb = c.clone().tebal();
        gabung(ws, r, 2, r, 5, V::T("JUMLAH"), &tb.clone().rata(FormatAlign::Center))?;
        rumus(ws, r, 6, &format!("=SUM({}:{})", sel(r0 + 1, 6), sel(r - 1, 6)), luas, &tb.clone().angka(N2))?;
        rumus(ws, r, 7, &format!("=SUM({}:{})", sel(r0 + 1, 7), sel(r - 1, 7)), pohon, &tb.clone().angka(N0))?;
        rumus(ws, r, 8, &format!("=SUM({}:{})", sel(r0 + 1, 8), sel(r - 1, 8)), volume, &tb.clone().angka(N2))?;
        b.r = r + 1;
    }

    // III. STOCK SO TAHUN LALU
    b.jaga(TINGGI_TABEL + 30.0);
    b.judul(1, "III.", &format!("STOCK KAYU BULAT BERDASARKAN STOCK OPNAME (SO) PRODUKSI KAYU BULAT RKT PBPH PADA HUTAN ALAM TAHUN {} :", y - 1), true)?;
    let lama = d.tahun_lama();
    let daftar_lama: Vec<i32> = if lama.is_empty() { vec![y - 1] } else { lama.clone() };
    for (i, t) in daftar_lama.iter().enumerate() {
        let t = *t;
        if i > 0 {
            b.jaga(TINGGI_TABEL);
        }
        let j = d.stok(d.akhir_lalu, |b| b.thn == t, |l| l.thn == t);
        let mut blok: BTreeSet<String> = d.btg.iter().filter(|b| b.thn == t && b.keluar.is_none_or(|k| k > d.akhir_lalu)).map(|b| b.blok.clone()).collect();
        blok.retain(|x| !x.is_empty());
        tulis(b.ws, b.r, 2, V::T(&format!("{}.", (b'a' + i as u8) as char)), &f())?;
        b.paragraf(3, &format!("Stock Kayu Bulat Produksi Tahun {t} :"), &f())?;
        if !blok.is_empty() {
            let lbl: Vec<String> = blok.iter().map(|k| d.label_blok(k)).collect();
            b.paragraf(3, &lbl.join("; "), &f())?;
        }
        b.periode(&format!("(Per 31 Desember {})", y - 1))?;
        b.tabel_jenis(&j, "")?;
    }

    // IV. PENAMBAHAN LHP
    b.jaga(TINGGI_TABEL + 30.0);
    b.judul(1, "IV.", &format!("PENAMBAHAN STOCK KAYU BULAT BERDASARKAN LAPORAN HASIL PRODUKSI (LHP) TAHUN {y} :"), true)?;
    let mut blok_lhp: BTreeSet<String> = d.btg.iter().filter(|b| b.thn == y).map(|b| b.blok.clone()).collect();
    blok_lhp.extend(d.lot.iter().filter(|l| l.thn == y).map(|l| l.blok.clone()));
    let mut urut: Vec<String> = blok_lhp.into_iter().collect();
    // blok tahun berjalan dulu, carry over sesudahnya, stapel tanpa blok terakhir
    urut.sort_by_key(|k| (k.is_empty(), k.to_uppercase().contains("-CO"), k.clone()));
    let periode = format!("(Periode 1 Januari s/d 31 Desember {y})");
    if urut.is_empty() {
        b.paragraf(2, "Nihil", &f())?;
        b.kosong(1);
    }
    for (i, k) in urut.iter().enumerate() {
        let kk = k.clone();
        let kk2 = k.clone();
        let j = d.lhp(d.awal, d.akhir, |b| b.blok == kk, |l| l.blok == kk2);
        if i > 0 {
            b.jaga(TINGGI_TABEL);
        }
        tulis(b.ws, b.r, 2, V::T(&format!("{}.", (b'a' + (i % 26) as u8) as char)), &f())?;
        b.paragraf(3, &format!("Produksi Kayu Bulat pada {}", d.label_blok(k)), &f())?;
        b.periode(&periode)?;
        b.tabel_jenis(&j, "")?;
    }

    // V. PENGELUARAN
    b.jaga(TINGGI_TABEL + 100.0);
    b.judul(1, "V.", &format!("PENGELUARAN DAN ATAU PENGGUNAAN KAYU BULAT TAHUN {y}"), true)?;
    tulis(b.ws, b.r, 2, V::T("a."), &f())?;
    b.paragraf(3, "Pengeluaran Kayu Bulat berdasarkan Surat Keterangan Sah Hasil Hutan Kayu (SKSHHK) :", &f())?;
    let mut thn_keluar: BTreeSet<i32> = BTreeSet::new();
    for x in d.btg.iter().filter(|x| x.keluar_skshhk(d.awal, d.akhir)) {
        thn_keluar.insert(x.thn);
    }
    for l in &d.lot {
        if l.keluar.iter().any(|k| k.0 >= d.awal && k.0 <= d.akhir) {
            thn_keluar.insert(l.thn);
        }
    }
    if thn_keluar.is_empty() {
        b.paragraf(3, "Nihil", &f())?;
        b.kosong(1);
    }
    for (i1, t) in thn_keluar.iter().rev().enumerate() {
        let t = *t;
        let n1 = format!("{}.", i1 + 1);
        b.judul(3, &n1, &format!("Pengeluaran Kayu Bulat Produksi Tahun {t}"), false)?;
        let mut blok: BTreeSet<String> = d.btg.iter().filter(|x| x.thn == t && x.keluar_skshhk(d.awal, d.akhir)).map(|x| x.blok.clone()).collect();
        blok.extend(d.lot.iter().filter(|l| l.thn == t && l.keluar.iter().any(|k| k.0 >= d.awal && k.0 <= d.akhir)).map(|l| l.blok.clone()));
        let mut blok: Vec<String> = blok.into_iter().collect();
        blok.sort_by_key(|k| (k.is_empty(), k.to_uppercase().contains("-CO"), k.clone()));
        for (i2, bk) in blok.iter().enumerate() {
            let n2 = format!("{}{}.", n1, i2 + 1);
            b.judul(3, &n2, &format!("Pengeluaran Kayu Bulat Pada Produksi Kayu Bulat {}", d.label_blok(bk)), false)?;
            let mut tpk: BTreeSet<String> = d
                .btg
                .iter()
                .filter(|x| x.thn == t && &x.blok == bk && x.keluar_skshhk(d.awal, d.akhir))
                .map(|x| x.tpk.clone())
                .collect();
            tpk.extend(d.lot.iter().filter(|l| l.thn == t && &l.blok == bk && l.keluar.iter().any(|k| k.0 >= d.awal && k.0 <= d.akhir)).map(|l| l.tpk.clone()));
            for (i3, tk) in tpk.iter().enumerate() {
                let n3 = format!("{}{}.", n2, i3 + 1);
                b.judul(3, &n3, &format!("Pengeluaran Kayu Bulat di {} :", d.nama_tpk(tk)), false)?;
                let mut i4 = 0;
                for (antara, judul) in [(true, "Tujuan ke TPK Antara"), (false, "Tujuan ke PBPHH")] {
                    let (bk1, bk2, tk1, tk2) = (bk.clone(), bk.clone(), tk.clone(), tk.clone());
                    let j = d.keluar(d.awal, d.akhir, Some(antara), |x| x.thn == t && x.blok == bk1 && x.tpk == tk1, |l| l.thn == t && l.blok == bk2 && l.tpk == tk2);
                    if j.kosong() {
                        continue;
                    }
                    i4 += 1;
                    b.jaga(TINGGI_TABEL + 40.0);
                    let tujuan = if antara {
                        let mut daftar_t: BTreeSet<String> = d
                            .btg
                            .iter()
                            .filter(|x| x.thn == t && &x.blok == bk && &x.tpk == tk && x.keluar_skshhk(d.awal, d.akhir) && ke_antara(&x.tujuan))
                            .map(|x| x.tujuan.clone())
                            .collect();
                        daftar_t.retain(|x| !x.is_empty());
                        if daftar_t.is_empty() { judul.to_string() } else { format!("Tujuan ke {}", daftar_t.into_iter().collect::<Vec<_>>().join(", ")) }
                    } else {
                        judul.to_string()
                    };
                    b.judul(3, &format!("{}{}.", n3, i4), &tujuan, false)?;
                    b.periode(&periode)?;
                    b.tabel_jenis(&j, "")?;
                }
            }
        }
    }
    tulis(b.ws, b.r, 2, V::T("b."), &f())?;
    b.paragraf(3, "Pengeluaran Kayu Bulat berdasarkan Daftar Kayu Digunakan Sendiri (DKDS) / Kayu Afkir :", &f())?;
    let sa = d.afkir(d.awal, d.akhir, |_| true);
    if sa.kosong() {
        b.paragraf(3, "Nihil", &f())?;
    } else {
        b.periode(&periode)?;
        b.tabel_jenis(&sa, "")?;
    }
    b.kosong(1);
    let sb = d.bucking(d.awal, d.akhir, |_| true);
    if !sb.kosong() {
        b.jaga(TINGGI_TABEL + 40.0);
        tulis(b.ws, b.r, 2, V::T("c."), &f())?;
        b.paragraf(
            3,
            "Selisih Bucking (batang induk yang dipotong dikurangi potongannya yang masuk stok; angka negatif = potongan lebih banyak dari batang induknya) :",
            &f(),
        )?;
        b.periode(&periode)?;
        b.tabel_jenis(&sb, "")?;
    }

    // VIII. PSDH-DR
    b.jaga(16.0 * TINGGI_BAWAAN);
    let tot = ps.total();
    b.judul(1, "VIII.", "PENATAUSAHAAN HASIL HUTAN PSDH - DR", true)?;
    b.paragraf(2, "Berdasarkan hasil pemeriksaan Tata Usaha PSDH-DR Produksi Kayu Bulat diperoleh hasil sebagai berikut :", &f())?;
    for (no, judul, p, r) in [
        ("1.", format!("Kewajiban Pembayaran PSDH-DR Produksi Tahun {y}"), tot.kw_psdh, tot.kw_dr),
        ("2.", format!("Realisasi pembayaran PSDH-DR Produksi Tahun {y}"), tot.by_psdh, tot.by_dr),
        ("3.", format!("Tunggakan pembayaran PSDH-DR Produksi Tahun {y}"), tot.kw_psdh - tot.by_psdh, tot.kw_dr - tot.by_dr),
    ] {
        tulis(b.ws, b.r, 2, V::T(no), &f())?;
        b.paragraf(3, &judul, &f())?;
        for (lbl, n) in [("PSDH", p), ("DR", r)] {
            tulis(b.ws, b.r, 3, V::T("-"), &f().rata(FormatAlign::Center))?;
            tulis(b.ws, b.r, 4, V::T(lbl), &f())?;
            tulis(b.ws, b.r, 5, V::T(": Rp"), &f().rata(FormatAlign::Right))?;
            gabung(b.ws, b.r, 6, b.r, 7, V::N(n.round()), &f().angka("#,##0.00;-#,##0.00;\"-\"").rata(FormatAlign::Right))?;
            b.r += 1;
        }
        b.kosong(1);
    }
    if !ps.lhp_tanpa_tarif.is_empty() {
        b.paragraf(
            3,
            &format!(
                "Catatan: tarif PSDH/DR belum diisi untuk {} No. LHP Tahun {y} sehingga belum ikut dihitung (rincian di lembar PSDH-DR).",
                ps.lhp_tanpa_tarif.len()
            ),
            &f().miring(),
        )?;
        b.kosong(1);
    }

    // IX. PELANGGARAN
    b.jaga(14.0 * TINGGI_BAWAAN);
    let akhir = d.stok(d.akhir, |_| true, |_| true);
    b.judul(1, "IX.", "PELANGGARAN", true)?;
    tulis(b.ws, b.r, 2, V::T("1."), &f())?;
    b.paragraf(3, "Perusahaan telah melaksanakan pencatatan dan pendokumenan administrasi kayu sesuai dengan ketentuan yang berlaku.", &f())?;
    b.kosong(1);
    tulis(b.ws, b.r, 2, V::T("2."), &f())?;
    b.paragraf(3, "Stock Kayu Bulat Sejumlah :", &f())?;
    for (lbl, v) in [("Sudah di LHP kan", akhir.vol_tot()), ("Belum di LHP kan", d.tpn.vol_tot())] {
        tulis(b.ws, b.r, 3, V::T("-"), &f().rata(FormatAlign::Center))?;
        tulis(b.ws, b.r, 4, V::T(lbl), &f())?;
        tulis(b.ws, b.r, 5, V::T(":"), &f().rata(FormatAlign::Right))?;
        tulis(b.ws, b.r, 6, V::N(bulat2(v)), &f().angka(N2))?;
        tulis(b.ws, b.r, 7, V::T("m³"), &f())?;
        b.r += 1;
    }
    b.kosong(1);
    tulis(b.ws, b.r, 2, V::T("3."), &f())?;
    b.paragraf(3, isi.kesimpulan.trim(), &f())?;
    b.kosong(1);
    b.paragraf(
        1,
        &format!(
            "Demikian Berita Acara Stock Opname (SO) Produksi Kayu Bulat Tahun {y} per tanggal 31 Desember {y} ini dibuat di {} dengan sebenarnya untuk dipergunakan sebagaimana mestinya.",
            isi.tempat.trim()
        ),
        &f(),
    )?;
    b.kosong(2);

    // tanda tangan: kiri pimpinan, kanan tim
    b.jaga((isi.pimpinan.len().max(isi.tim.len()) * 6 + 3) as f64 * TINGGI_BAWAAN);
    let r0 = b.r;
    tulis(b.ws, r0, 6, V::T(&format!("{}, {}", isi.tempat.trim(), tgl_panjang(tba))), &f())?;
    tulis(b.ws, r0 + 1, 1, V::T("Pimpinan Perusahaan"), &f())?;
    tulis(b.ws, r0 + 1, 6, V::T("Tim Pemeriksa,"), &f())?;
    let blok_ttd = |ws: &mut Worksheet, r: u32, c: u16, o: &Orang| -> Result<(), XlsxError> {
        tulis(ws, r + 4, c, V::T(&atau_titik(&o.nama)), &f().tebal().bawah())?;
        tulis(ws, r + 5, c, V::T(o.jabatan.trim()), &f())
    };
    for (i, o) in isi.pimpinan.iter().enumerate() {
        blok_ttd(b.ws, r0 + 1 + i as u32 * 6, 1, o)?;
    }
    for (i, o) in isi.tim.iter().enumerate() {
        blok_ttd(b.ws, r0 + 1 + i as u32 * 6, 6, o)?;
    }
    let n = isi.pimpinan.len().max(isi.tim.len()) as u32;
    b.r = r0 + 2 + n * 6;

    let akhir_baris = b.r;
    let breaks = b.breaks.clone();
    let ws = b.ws;
    if !breaks.is_empty() {
        ws.set_page_breaks(&breaks)?;
    }
    ws.set_print_area(0, 0, akhir_baris, 8)?;
    ws.set_portrait();
    ws.set_paper_size(9);
    ws.set_margins(0.5, 0.5, 0.6, 0.6, 0.3, 0.3);
    ws.set_print_fit_to_pages(1, 0);
    ws.set_footer("&R&8Halaman &P");
    Ok(())
}

// ═══ lembar VI — jumlah keseluruhan ═════════════════════════

fn lembar_vi(wb: &mut Workbook, d: &Data) -> Result<(), XlsxError> {
    let y = d.y;
    let ws = wb.add_worksheet();
    ws.set_name("VI.")?;
    let lebar = [1.5, 4.5, 20.0, 8.0, 10.5, 8.0, 10.5, 8.0, 10.5, 8.0, 10.5, 8.0, 10.5, 8.0, 10.5, 8.0, 10.5];
    for (i, w) in lebar.iter().enumerate() {
        ws.set_column_width(i as u16, *w)?;
    }
    tulis(ws, 0, 1, V::T("VI."), &f().tebal())?;
    gabung(ws, 0, 2, 0, 12, V::T("JUMLAH KESELURUHAN STOCK KAYU BULAT ( TPn, TPK Hutan, TPK Antara )"), &f().tebal())?;

    let so = d.so_awal();
    let lhp = d.lhp(d.awal, d.akhir, |_| true, |_| true);
    let lama_k = d.keluar(d.awal, d.akhir, None, |b| b.thn < y, |l| l.thn < y);
    let baru_k = d.keluar(d.awal, d.akhir, None, |b| b.thn == y, |l| l.thn == y);
    let lama_b = d.lain(d.awal, d.akhir, |b| b.thn < y);
    let baru_b = d.lain(d.awal, d.akhir, |b| b.thn == y);

    let h = f().garis().rata(FormatAlign::Center).bungkus();
    let c = f().garis();
    let lama = d.tahun_lama();
    let lbl_lama = match (lama.first(), lama.last()) {
        (Some(a), Some(b)) if a != b => format!("Produksi RKT {a}–{b}"),
        (Some(a), _) => format!("Produksi RKT {a}"),
        _ => format!("Produksi RKT {}", y - 1),
    };

    // tabel 1
    let r0 = 2u32;
    gabung(ws, r0, 1, r0 + 3, 1, V::T("No"), &h)?;
    gabung(ws, r0, 2, r0 + 3, 2, V::T("Jenis Kayu"), &h)?;
    gabung(ws, r0, 3, r0 + 1, 4, V::T(&format!("Stock Opname Kayu Bulat Per 31 Desember {}", y - 1)), &h)?;
    gabung(ws, r0 + 2, 3, r0 + 2, 4, V::T(&format!("Stock Kayu Bulat {lbl_lama}")), &h)?;
    gabung(ws, r0, 5, r0 + 2, 6, V::T("Jumlah Stock"), &h)?;
    gabung(ws, r0, 7, r0 + 2, 8, V::T(&format!("Penambahan Berdasarkan LHP Tahun {y}")), &h)?;
    gabung(ws, r0, 9, r0 + 2, 10, V::T("Jumlah Penambahan Stock Kayu Bulat"), &h)?;
    for k in 0..4u16 {
        tulis(ws, r0 + 3, 3 + k * 2, V::T("pcs"), &h)?;
        tulis(ws, r0 + 3, 4 + k * 2, V::T("Vol (m³)"), &h)?;
    }
    ws.set_row_height(r0 + 1, 26.0)?;
    ws.set_row_height(r0 + 2, 40.0)?;
    // kolom isian: (indeks kolom pcs, data, rumus?) — rumus memakai kolom lain
    let r_akhir = isi_tabel_vi(ws, r0 + 4, &[
        Kol::Data(3, so),
        Kol::Rumus(5, Box::new(|r| (format!("={}", sel(r, 3)), format!("={}", sel(r, 4)))), so),
        Kol::Data(7, lhp),
        Kol::Rumus(9, Box::new(|r| (format!("={}+{}", sel(r, 5), sel(r, 7)), format!("={}+{}", sel(r, 6), sel(r, 8)))), so.tambah(&lhp)),
    ], &c)?;

    // tabel 2
    let r0 = r_akhir + 3;
    let stok_lama = d.stok(d.akhir, |b| b.thn < y, |l| l.thn < y);
    let stok_baru = d.stok(d.akhir, |b| b.thn == y, |l| l.thn == y);
    gabung(ws, r0, 1, r0 + 4, 1, V::T("No"), &h)?;
    gabung(ws, r0, 2, r0 + 4, 2, V::T("Jenis Kayu"), &h)?;
    gabung(ws, r0, 3, r0, 14, V::T(&format!("Pengurangan dan Stock Kayu Bulat (Periode 1 Januari s/d 31 Desember {y})")), &h)?;
    gabung(ws, r0 + 1, 3, r0 + 1, 8, V::T(&format!("Kayu Bulat {lbl_lama}")), &h)?;
    gabung(ws, r0 + 1, 9, r0 + 1, 14, V::T(&format!("Kayu Bulat Produksi RKT {y}")), &h)?;
    for base in [3u16, 9] {
        gabung(ws, r0 + 2, base, r0 + 2, base + 3, V::T("Pengurangan"), &h)?;
        gabung(ws, r0 + 2, base + 4, r0 + 3, base + 5, V::T("Stok Kayu Bulat"), &h)?;
        gabung(ws, r0 + 3, base, r0 + 3, base + 1, V::T("Berdasarkan SKSHHK"), &h)?;
        gabung(ws, r0 + 3, base + 2, r0 + 3, base + 3, V::T(LBL_LAIN), &h)?;
    }
    gabung(ws, r0, 15, r0 + 3, 16, V::T(&format!("Stock Kayu Bulat per 31 Desember {y}")), &h)?;
    for k in 0..7u16 {
        tulis(ws, r0 + 4, 3 + k * 2, V::T("pcs"), &h)?;
        tulis(ws, r0 + 4, 4 + k * 2, V::T("Vol (m³)"), &h)?;
    }
    ws.set_row_height(r0 + 3, 30.0)?;
    // stok lama = SO (tabel 1 kolom D/E) − SKSHHK − DKDS; stok baru = LHP (tabel 1 kolom H/I) − …
    let t1 = 2u32 + 4; // baris data pertama tabel 1
    let geser = (r0 + 5) - t1;
    let r_akhir2 = isi_tabel_vi(ws, r0 + 5, &[
        Kol::Data(3, lama_k),
        Kol::Data(5, lama_b),
        Kol::Rumus(7, Box::new(move |r| {
            let rt = r - geser;
            (format!("={}-({}+{})", sel(rt, 3), sel(r, 3), sel(r, 5)), format!("={}-({}+{})", sel(rt, 4), sel(r, 4), sel(r, 6)))
        }), stok_lama),
        Kol::Data(9, baru_k),
        Kol::Data(11, baru_b),
        Kol::Rumus(13, Box::new(move |r| {
            let rt = r - geser;
            (format!("={}-({}+{})", sel(rt, 7), sel(r, 9), sel(r, 11)), format!("={}-({}+{})", sel(rt, 8), sel(r, 10), sel(r, 12)))
        }), stok_baru),
        Kol::Rumus(15, Box::new(|r| (format!("={}+{}", sel(r, 7), sel(r, 13)), format!("={}+{}", sel(r, 8), sel(r, 14)))), stok_lama.tambah(&stok_baru)),
    ], &c)?;

    ws.set_print_area(0, 0, r_akhir2, 16)?;
    ws.set_landscape();
    ws.set_paper_size(9);
    ws.set_margins(0.4, 0.4, 0.6, 0.6, 0.3, 0.3);
    ws.set_print_fit_to_pages(1, 1);
    Ok(())
}

type RumusBaris = Box<dyn Fn(u32) -> (String, String)>;

enum Kol {
    /// kolom pcs, nilai
    Data(u16, Jml),
    /// kolom pcs, pembuat rumus (pcs, vol) per baris, nilai hasil (cache)
    Rumus(u16, RumusBaris, Jml),
}

/// Isi baris I Batang (3 + sub total), II Non batang (3 + sub total), Total. Mengembalikan baris Total.
fn isi_tabel_vi(ws: &mut Worksheet, r0: u32, kol: &[Kol], c: &F) -> Result<u32, XlsxError> {
    let cc = c.clone().rata(FormatAlign::Center);
    let n0 = c.clone().angka(N0);
    let n2 = c.clone().angka(N2);
    let tb = c.clone().tebal();
    let semua_kol: Vec<u16> = kol.iter().map(|k| match k { Kol::Data(x, _) | Kol::Rumus(x, _, _) => *x }).collect();
    let maks = semua_kol.iter().max().copied().unwrap_or(3) + 1;
    let mut r = r0;
    let mut sub = [0u32; 2];
    for bi in 0..2 {
        tulis(ws, r, 1, V::T(if bi == 0 { "I" } else { "II" }), &cc)?;
        tulis(ws, r, 2, V::T(if bi == 0 { "Batang Perbatang" } else { "Non Batang Perbatang" }), &c)?;
        for x in 3..=maks {
            tulis(ws, r, x, V::K, c)?;
        }
        r += 1;
        let awal = r;
        for k in 0..3 {
            tulis(ws, r, 1, V::N((k + 1) as f64), &cc)?;
            tulis(ws, r, 2, V::T(if k == 1 { "Rimba Campuran" } else { KEL[k] }), c)?;
            for kk in kol {
                let (x, j) = match kk { Kol::Data(x, j) | Kol::Rumus(x, _, j) => (*x, j) };
                let (pcs, vol) = if bi == 0 { (j.pcs[k], bulat2(j.vol[k])) } else { (0.0, bulat2(j.nb[k])) };
                match kk {
                    Kol::Data(..) => {
                        if bi == 0 { tulis(ws, r, x, V::N(pcs), &n0)? } else { tulis(ws, r, x, V::K, &n0)? }
                        tulis(ws, r, x + 1, V::N(vol), &n2)?;
                    }
                    Kol::Rumus(_, fr, _) => {
                        let (fp, fv) = fr(r);
                        if bi == 0 { rumus(ws, r, x, &fp, pcs, &n0)? } else { tulis(ws, r, x, V::K, &n0)? }
                        rumus(ws, r, x + 1, &fv, vol, &n2)?;
                    }
                }
            }
            r += 1;
        }
        tulis(ws, r, 1, V::K, c)?;
        tulis(ws, r, 2, V::T("Sub total"), c)?;
        for kk in kol {
            let (x, j) = match kk { Kol::Data(x, j) | Kol::Rumus(x, _, j) => (*x, j) };
            let (pcs, vol): (f64, f64) = if bi == 0 { (j.pcs_tot(), (0..3).map(|k| bulat2(j.vol[k])).sum()) } else { (0.0, (0..3).map(|k| bulat2(j.nb[k])).sum()) };
            rumus(ws, r, x, &format!("=SUM({}:{})", sel(awal, x), sel(r - 1, x)), pcs, &n0)?;
            rumus(ws, r, x + 1, &format!("=SUM({}:{})", sel(awal, x + 1), sel(r - 1, x + 1)), vol, &n2)?;
        }
        sub[bi] = r;
        r += 1;
    }
    gabung(ws, r, 1, r, 2, V::T("Total"), &tb.clone().rata(FormatAlign::Center))?;
    for kk in kol {
        let (x, j) = match kk { Kol::Data(x, j) | Kol::Rumus(x, _, j) => (*x, j) };
        rumus(ws, r, x, &format!("={}+{}", sel(sub[0], x), sel(sub[1], x)), j.pcs_tot(), &tb.clone().angka(N0))?;
        rumus(ws, r, x + 1, &format!("={}+{}", sel(sub[0], x + 1), sel(sub[1], x + 1)), j.vol_tot(), &tb.clone().angka(N2))?;
    }
    Ok(r)
}

// ═══ lembar VII — stok per lokasi ══════════════════════════

fn lembar_vii(wb: &mut Workbook, d: &Data) -> Result<(), XlsxError> {
    let y = d.y;
    let ws = wb.add_worksheet();
    ws.set_name("VII.")?;
    for (i, w) in LEBAR_BA.iter().enumerate() {
        ws.set_column_width(i as u16, *w)?;
    }
    let mut b = Ba::baru(ws);
    b.judul(1, "VII.", "BERDASARKAN HASIL PEMERIKSAAN / OPNAME DITEMUKAN KAYU BULAT YANG BERADA DI LOKASI SEBAGAI BERIKUT :", true)?;
    let per = format!("(Per 31 Desember {y})");
    tulis(b.ws, b.r, 2, V::T("a."), &f())?;
    b.paragraf(3, "Stock Kayu Bulat Di Hutan / TPn", &f())?;
    b.judul(3, "1.", &format!("Stock Kayu Bulat Produksi Tahun {y} — Belum di LHP-kan"), false)?;
    b.periode(&per)?;
    b.tabel_jenis(&d.tpn, "")?;
    for (i, t) in d.tpk.iter().enumerate() {
        let mut thn: BTreeSet<i32> = d.btg.iter().filter(|x| x.tpk == t.kode && x.lhp <= d.akhir && x.keluar.is_none_or(|k| k > d.akhir)).map(|x| x.thn).collect();
        thn.extend(d.lot.iter().filter(|l| l.tpk == t.kode && l.sisa(d.akhir) > 0.005).map(|l| l.thn));
        b.jaga(TINGGI_TABEL + 15.0);
        tulis(b.ws, b.r, 2, V::T(&format!("{}.", (b'b' + (i % 25) as u8) as char)), &f())?;
        b.paragraf(3, &format!("Stock Kayu Bulat di {}", t.nama), &f())?;
        if thn.is_empty() {
            b.periode(&per)?;
            b.tabel_jenis(&Jml::default(), "Nihil")?;
            continue;
        }
        // satu tabel per tahun produksi, terbaru dulu (sama dengan templat)
        for (n, th) in thn.iter().rev().enumerate() {
            let th = *th;
            let (a, a2) = (t.kode.clone(), t.kode.clone());
            let j = d.stok(d.akhir, |x| x.tpk == a && x.thn == th, |l| l.tpk == a2 && l.thn == th);
            if n > 0 {
                b.jaga(TINGGI_TABEL);
            }
            b.judul(3, &format!("{}.", n + 1), &format!("Stock Kayu Bulat Produksi Tahun {th}"), false)?;
            b.periode(&per)?;
            b.tabel_jenis(&j, "")?;
        }
    }
    let akhir = b.r;
    let breaks = b.breaks.clone();
    let ws = b.ws;
    if !breaks.is_empty() {
        ws.set_page_breaks(&breaks)?;
    }
    ws.set_print_area(0, 0, akhir, 8)?;
    ws.set_portrait();
    ws.set_paper_size(9);
    ws.set_margins(0.5, 0.5, 0.6, 0.6, 0.3, 0.3);
    ws.set_print_fit_to_pages(1, 0);
    Ok(())
}

// ═══ lembar Stock — mutasi bulanan ══════════════════════════

/// Satu baris bulanan: pcs & m³ per kelompok (m³ = batang + non batang).
fn baris_jml(ws: &mut Worksheet, r: u32, no: Option<usize>, label: &str, j: &Jml, c: &F) -> Result<(), XlsxError> {
    let cc = c.clone().rata(FormatAlign::Center);
    match no {
        Some(n) => tulis(ws, r, 0, V::N(n as f64), &cc)?,
        None => tulis(ws, r, 0, V::K, &cc)?,
    }
    tulis(ws, r, 1, V::T(label), c)?;
    let mut tp = 0.0;
    let mut tv = 0.0;
    for k in 0..3 {
        let v = bulat2(j.vol[k] + j.nb[k]);
        tulis(ws, r, 2 + k as u16 * 2, V::N(j.pcs[k]), &c.clone().angka(N0))?;
        tulis(ws, r, 3 + k as u16 * 2, V::N(v), &c.clone().angka(N2))?;
        tp += j.pcs[k];
        tv += v;
    }
    rumus(ws, r, 8, &format!("={}+{}+{}", sel(r, 2), sel(r, 4), sel(r, 6)), tp, &c.clone().angka(N0))?;
    rumus(ws, r, 9, &format!("={}+{}+{}", sel(r, 3), sel(r, 5), sel(r, 7)), tv, &c.clone().angka(N2))?;
    Ok(())
}

/// Baris jumlah dengan rumus per kolom (`f` membangun rumus dari huruf kolom).
fn baris_rumus(ws: &mut Worksheet, r: u32, label: &str, nilai: &Jml, fr: &dyn Fn(u16) -> String, c: &F) -> Result<(), XlsxError> {
    tulis(ws, r, 0, V::K, c)?;
    tulis(ws, r, 1, V::T(label), c)?;
    let mut tp = 0.0;
    let mut tv = 0.0;
    for k in 0..3 {
        let v = bulat2(nilai.vol[k]) + bulat2(nilai.nb[k]);
        rumus(ws, r, 2 + k as u16 * 2, &fr(2 + k as u16 * 2), nilai.pcs[k], &c.clone().angka(N0))?;
        rumus(ws, r, 3 + k as u16 * 2, &fr(3 + k as u16 * 2), v, &c.clone().angka(N2))?;
        tp += nilai.pcs[k];
        tv += v;
    }
    rumus(ws, r, 8, &fr(8), tp, &c.clone().angka(N0))?;
    rumus(ws, r, 9, &fr(9), tv, &c.clone().angka(N2))?;
    Ok(())
}

/// Jumlah per bulan dengan pembulatan per sel (agar total sama dengan SUM di lembar).
fn jumlah_bulan(b: &[Jml]) -> Jml {
    let mut t = Jml::default();
    for x in b {
        for k in 0..3 {
            t.pcs[k] += x.pcs[k];
            t.vol[k] += bulat2(x.vol[k] + x.nb[k]);
        }
    }
    t
}

fn ttd_tim(ws: &mut Worksheet, r: u32, isi: &Isian, tba: NaiveDate, c_akhir: u16) -> Result<u32, XlsxError> {
    let tengah = f().rata(FormatAlign::Center);
    gabung(ws, r, 0, r, c_akhir, V::T(&format!("{}, {}", isi.tempat.trim(), tgl_panjang(tba))), &tengah)?;
    gabung(ws, r + 1, 0, r + 1, c_akhir, V::T("Tim Pemeriksa :"), &tengah)?;
    let n = isi.tim.len().max(1);
    let per_baris = n.min(4);
    let lebar = (c_akhir as usize + 1) / per_baris;
    let mut rr = r + 2;
    for (i, o) in isi.tim.iter().enumerate() {
        let slot = i % per_baris;
        if i > 0 && slot == 0 {
            rr += 4;
        }
        let c1 = (slot * lebar) as u16;
        let c2 = if slot + 1 == per_baris { c_akhir } else { ((slot + 1) * lebar - 1) as u16 };
        if c2 > c1 {
            gabung(ws, rr + 3, c1, rr + 3, c2, V::T(&atau_titik(&o.nama)), &f().tebal().rata(FormatAlign::Center))?;
            gabung(ws, rr + 4, c1, rr + 4, c2, V::T(o.jabatan.trim()), &tengah)?;
        } else {
            tulis(ws, rr + 3, c1, V::T(&atau_titik(&o.nama)), &f().tebal().rata(FormatAlign::Center))?;
            tulis(ws, rr + 4, c1, V::T(o.jabatan.trim()), &tengah)?;
        }
    }
    Ok(rr + 5)
}

fn lembar_stock(wb: &mut Workbook, d: &Data, isi: &Isian, tba: NaiveDate) -> Result<(), XlsxError> {
    let y = d.y;
    let ws = wb.add_worksheet();
    ws.set_name("Stock")?;
    for (i, w) in [5.0, 30.0, 8.0, 11.0, 8.0, 11.0, 8.0, 11.0, 9.0, 12.0].iter().enumerate() {
        ws.set_column_width(i as u16, *w)?;
    }
    ws.set_default_row_height(10.5);
    let c = F::new(FONT, 8.0).garis();
    let h = c.clone().rata(FormatAlign::Center);
    let tb = c.clone().tebal();
    let mut r = 0u32;
    let mut breaks = vec![];
    let mut tahun: Vec<i32> = d.tahun_lama();
    tahun.push(y);
    let mut ada = false;
    for t in tahun.iter().rev() {
        let t = *t;
        for tp in &d.tpk {
            let (a1, a2) = (tp.kode.clone(), tp.kode.clone());
            let fb = |b: &Btg| b.thn == t && b.tpk == a1;
            let fl = |l: &Lot| l.thn == t && l.tpk == a2;
            let so = if t < y { d.stok(d.akhir_lalu, fb, fl) } else { Jml::default() };
            let lhp = if t == y { d.lhp(d.awal, d.akhir, fb, fl) } else { Jml::default() };
            let kel = d.keluar(d.awal, d.akhir, None, fb, fl);
            if so.kosong() && lhp.kosong() && kel.kosong() {
                continue;
            }
            if ada {
                breaks.push(r);
            }
            ada = true;
            let tebal = F::new(FONT, 10.0).tebal();
            tulis(ws, r, 0, V::T(&format!("STOCK KAYU BULAT PRODUKSI TAHUN {t}")), &tebal)?;
            tulis(ws, r + 1, 0, V::T(&tp.nama), &tebal)?;
            tulis(ws, r + 2, 0, V::T("(Batang Per Batang dan Non Batang Per Batang)"), &F::new(FONT, 9.0).miring())?;
            r += 4;
            gabung(ws, r, 0, r + 2, 0, V::T("No."), &h)?;
            gabung(ws, r, 1, r + 2, 1, V::T("Bulan"), &h)?;
            gabung(ws, r, 2, r, 7, V::T("Kelompok Jenis"), &h)?;
            gabung(ws, r, 8, r + 1, 9, V::T("Jumlah"), &h)?;
            for (k, nm) in ["Meranti", "Rimba Camp.", "Kayu Indah"].iter().enumerate() {
                gabung(ws, r + 1, 2 + k as u16 * 2, r + 1, 3 + k as u16 * 2, V::T(nm), &h)?;
            }
            for k in 0..4u16 {
                tulis(ws, r + 2, 2 + k * 2, V::T("Btg"), &h)?;
                tulis(ws, r + 2, 3 + k * 2, V::T("M³"), &h)?;
            }
            r += 3;
            let judul = |ws: &mut Worksheet, r: u32, a: &str, t: &str| -> Result<(), XlsxError> {
                tulis(ws, r, 0, V::T(a), &tb)?;
                gabung(ws, r, 1, r, 9, V::T(t), &tb)
            };
            let sub = |ws: &mut Worksheet, r: u32, t: &str| -> Result<(), XlsxError> {
                tulis(ws, r, 0, V::K, &c)?;
                gabung(ws, r, 1, r, 9, V::T(t), &c)
            };
            // A
            let baris_a;
            let nilai_a;
            if t < y {
                judul(ws, r, "A", &format!("Stock Kayu Bulat berdasarkan Stock Opname Tahun {}", y - 1))?;
                r += 1;
                baris_jml(ws, r, Some(1), &format!("Per 31 Des {}", y - 1), &so, &c)?;
                baris_a = r;
                nilai_a = jumlah_bulan(&[so]);
                r += 1;
            } else {
                judul(ws, r, "A", &format!("Penambahan Produksi Kayu Bulat Tahun {y}"))?;
                r += 1;
                let awal = r;
                let mut bln = vec![];
                for m in 1..=12u32 {
                    let (dm, km) = rentang_bulan(y, m);
                    let j = d.lhp(dm, km, fb, fl);
                    baris_jml(ws, r, Some(m as usize), BULAN[m as usize], &j, &c)?;
                    bln.push(j);
                    r += 1;
                }
                nilai_a = jumlah_bulan(&bln);
                let (a, z) = (awal, r - 1);
                baris_rumus(ws, r, "Jumlah", &nilai_a, &|x| format!("=SUM({}:{})", sel(a, x), sel(z, x)), &tb)?;
                baris_a = r;
                r += 1;
            }
            // B
            judul(ws, r, "B", &format!("Pengeluaran dan atau Penggunaan Kayu Bulat Tahun {y}"))?;
            r += 1;
            let mut baris_jumlah = vec![];
            let mut total_b = Jml::default();
            for (lbl, antara) in [("Berdasarkan SKSHHK ke TPK Antara", Some(true)), ("Berdasarkan SKSHHK ke PBPHH", Some(false)), (LBL_LAIN, None)] {
                sub(ws, r, lbl)?;
                r += 1;
                let awal = r;
                let mut bln = vec![];
                for m in 1..=12u32 {
                    let (dm, km) = rentang_bulan(y, m);
                    let j = match antara {
                        Some(a) => d.keluar(dm, km, Some(a), fb, fl),
                        None => d.lain(dm, km, fb),
                    };
                    baris_jml(ws, r, Some(m as usize), BULAN[m as usize], &j, &c)?;
                    bln.push(j);
                    r += 1;
                }
                let n = jumlah_bulan(&bln);
                total_b = total_b.tambah(&n);
                let (a, z) = (awal, r - 1);
                baris_rumus(ws, r, "Jumlah", &n, &|x| format!("=SUM({}:{})", sel(a, x), sel(z, x)), &c)?;
                baris_jumlah.push(r);
                r += 1;
            }
            let bj = baris_jumlah.clone();
            baris_rumus(ws, r, "Jumlah Pengurangan", &total_b, &|x| format!("={}", bj.iter().map(|b| sel(*b, x)).collect::<Vec<_>>().join("+")), &tb)?;
            let r_kurang = r;
            r += 1;
            let mut sisa = Jml::default();
            for k in 0..3 {
                sisa.pcs[k] = nilai_a.pcs[k] - total_b.pcs[k];
                sisa.vol[k] = nilai_a.vol[k] - total_b.vol[k];
            }
            baris_rumus(ws, r, &format!("Stock Per 31 Des {y}"), &sisa, &|x| format!("={}-{}", sel(baris_a, x), sel(r_kurang, x)), &tb)?;
            r += 2;
            r = ttd_tim(ws, r, isi, tba, 9)? + 1;
        }
    }
    if !ada {
        tulis(ws, 0, 0, V::T(&format!("STOCK KAYU BULAT TAHUN {y}: NIHIL")), &F::new(FONT, 10.0).tebal())?;
        r = 2;
    }
    if !breaks.is_empty() {
        ws.set_page_breaks(&breaks)?;
    }
    ws.set_print_area(0, 0, r, 9)?;
    ws.set_portrait();
    ws.set_paper_size(9);
    ws.set_margins(0.5, 0.5, 0.6, 0.6, 0.3, 0.3);
    ws.set_print_fit_to_pages(1, 0);
    Ok(())
}

fn rentang_bulan(y: i32, m: u32) -> (NaiveDate, NaiveDate) {
    let awal = NaiveDate::from_ymd_opt(y, m, 1).unwrap_or_default();
    let akhir = if m == 12 { NaiveDate::from_ymd_opt(y, 12, 31) } else { NaiveDate::from_ymd_opt(y, m + 1, 1).and_then(|x| x.pred_opt()) };
    (awal, akhir.unwrap_or(awal))
}

// ═══ lembar PSDH-DR ═════════════════════════════════════════

fn lembar_psdh(wb: &mut Workbook, d: &Data, ps: &Psdh) -> Result<(), XlsxError> {
    let y = d.y;
    let ws = wb.add_worksheet();
    ws.set_name("PSDH-DR")?;
    for (i, w) in [5.0, 13.0, 9.0, 12.0, 11.0, 11.0, 11.0, 15.0, 15.0, 15.0, 15.0, 13.0, 13.0, 18.0].iter().enumerate() {
        ws.set_column_width(i as u16, *w)?;
    }
    let tj = F::new(FONT, 10.0).tebal().rata(FormatAlign::Center);
    gabung(ws, 0, 0, 0, 13, V::T("PEMBAYARAN PROVISI SUMBER DAYA HUTAN (PSDH) DAN DANA REBOISASI (DR)"), &tj)?;
    gabung(ws, 1, 0, 1, 13, V::T(PERUSAHAAN), &tj)?;
    gabung(ws, 2, 0, 2, 13, V::T(&format!("TAHUN {y}")), &tj)?;
    pasang_logo(ws, 0, 0, LOGO.0, LOGO.1, 4, 2)?;
    let c = F::new(FONT, 9.0).garis();
    let h = c.clone().rata(FormatAlign::Center).bungkus();
    let r0 = 4u32;
    gabung(ws, r0, 0, r0 + 1, 0, V::T("No."), &h)?;
    gabung(ws, r0, 1, r0 + 1, 1, V::T("Periode"), &h)?;
    gabung(ws, r0, 2, r0, 4, V::T("LHP"), &h)?;
    gabung(ws, r0, 5, r0, 6, V::T("Tarif"), &h)?;
    gabung(ws, r0, 7, r0, 8, V::T("Kewajiban"), &h)?;
    gabung(ws, r0, 9, r0, 10, V::T("Pembayaran"), &h)?;
    gabung(ws, r0, 11, r0, 12, V::T("Selisih"), &h)?;
    gabung(ws, r0, 13, r0 + 1, 13, V::T("Ket"), &h)?;
    for (i, t) in ["Diameter", "Jenis", "Volume", "PSDH (Rp)", "DR (Rp)", "PSDH (Rp)", "DR (Rp)", "PSDH (Rp)", "DR (Rp)", "PSDH (Rp)", "DR (Rp)"].iter().enumerate() {
        tulis(ws, r0 + 1, 2 + i as u16, V::T(t), &h)?;
    }
    ws.set_repeat_rows(r0, r0 + 1)?;
    let n2 = c.clone().angka(N2);
    let n0 = c.clone().angka(N0);
    let mut r = r0 + 2;
    let mut jumlah_tw = vec![];
    let tw_nama = ["Triwulan I", "Triwulan II", "Triwulan III", "Triwulan IV"];
    for (tw, isi) in ps.sel.iter().enumerate() {
        let awal = r;
        gabung(ws, r, 0, r + 8, 0, V::N((tw + 1) as f64), &c.clone().rata(FormatAlign::Center))?;
        gabung(ws, r, 1, r + 8, 1, V::T(tw_nama[tw]), &c.clone().rata(FormatAlign::Top))?;
        let mut sum = SelPsdh::default();
        for si in 0..3 {
            gabung(ws, r, 2, r + 2, 2, V::T(SORT[si]), &c.clone().rata(FormatAlign::Center))?;
            for k in 0..3 {
                let x = &isi[si][k];
                tulis(ws, r, 3, V::T(KEL_PSDH[k]), &c)?;
                tulis(ws, r, 4, V::N(bulat2(x.vol)), &n2)?;
                match x.tarif {
                    Some((p, dr)) => {
                        tulis(ws, r, 5, V::N(p), &n0)?;
                        tulis(ws, r, 6, V::N(dr), &n0)?;
                    }
                    None => {
                        tulis(ws, r, 5, V::K, &n0)?;
                        tulis(ws, r, 6, V::K, &n0)?;
                    }
                }
                tulis(ws, r, 7, V::N(x.kw_psdh), &n0)?;
                tulis(ws, r, 8, V::N(x.kw_dr), &n0)?;
                tulis(ws, r, 9, V::N(x.by_psdh), &n0)?;
                tulis(ws, r, 10, V::N(x.by_dr), &n0)?;
                rumus(ws, r, 11, &format!("={}-{}", sel(r, 9), sel(r, 7)), x.by_psdh - x.kw_psdh, &n0)?;
                rumus(ws, r, 12, &format!("={}-{}", sel(r, 10), sel(r, 8)), x.by_dr - x.kw_dr, &n0)?;
                let ket = if x.tanpa_tarif { "Tarif LHP belum diisi" } else if x.beragam { "Tarif beragam per LHP" } else { "" };
                tulis(ws, r, 13, V::T(ket), &c)?;
                sum.vol += bulat2(x.vol);
                sum.kw_psdh += x.kw_psdh;
                sum.kw_dr += x.kw_dr;
                sum.by_psdh += x.by_psdh;
                sum.by_dr += x.by_dr;
                r += 1;
            }
        }
        let tb = c.clone().tebal();
        tulis(ws, r, 0, V::K, &tb)?;
        tulis(ws, r, 1, V::K, &tb)?;
        gabung(ws, r, 2, r, 3, V::T(&format!("Jumlah {}", tw_nama[tw])), &tb)?;
        for (kol, v, fm) in [(4u16, sum.vol, N2), (7, sum.kw_psdh, N0), (8, sum.kw_dr, N0), (9, sum.by_psdh, N0), (10, sum.by_dr, N0), (11, sum.by_psdh - sum.kw_psdh, N0), (12, sum.by_dr - sum.kw_dr, N0)] {
            rumus(ws, r, kol, &format!("=SUM({}:{})", sel(awal, kol), sel(r - 1, kol)), v, &tb.clone().angka(fm))?;
        }
        for kol in [5u16, 6, 13] {
            tulis(ws, r, kol, V::K, &tb)?;
        }
        jumlah_tw.push(r);
        r += 1;
    }
    let tot = ps.total();
    let tb = c.clone().tebal();
    gabung(ws, r, 0, r, 3, V::T(&format!("JUMLAH TAHUN {y}")), &tb.clone().rata(FormatAlign::Center))?;
    for (kol, v, fm) in [(4u16, tot.vol, N2), (7, tot.kw_psdh, N0), (8, tot.kw_dr, N0), (9, tot.by_psdh, N0), (10, tot.by_dr, N0), (11, tot.by_psdh - tot.kw_psdh, N0), (12, tot.by_dr - tot.kw_dr, N0)] {
        let fr = format!("={}", jumlah_tw.iter().map(|b| sel(*b, kol)).collect::<Vec<_>>().join("+"));
        rumus(ws, r, kol, &fr, v, &tb.clone().angka(fm))?;
    }
    for kol in [5u16, 6, 13] {
        tulis(ws, r, kol, V::K, &tb)?;
    }
    r += 2;
    let catatan = F::new(FONT, 8.0).miring();
    tulis(ws, r, 0, V::T("Volume = volume LHP batang per batang menurut tanggal LHP; kewajiban = volume × tarif per No. LHP (DR US$ dikonversi dengan kurs pada tarif). Pembayaran = kewajiban LHP yang sudah ber-NTPN."), &catatan)?;
    if !ps.lhp_tanpa_tarif.is_empty() {
        r += 1;
        tulis(ws, r, 0, V::T(&format!("LHP tanpa tarif (tidak dijumlah): {}", ps.lhp_tanpa_tarif.iter().cloned().collect::<Vec<_>>().join(", "))), &catatan)?;
    }
    ws.set_print_area(0, 0, r, 13)?;
    ws.set_landscape();
    ws.set_paper_size(9);
    ws.set_margins(0.4, 0.4, 0.6, 0.6, 0.3, 0.3);
    ws.set_print_fit_to_pages(1, 0);
    Ok(())
}

// ═══ lembar daftar pemeriksa persediaan (per TPK) ══════════

fn nama_lembar(nama: &str, dipakai: &mut BTreeSet<String>) -> String {
    let bersih: String = nama.chars().filter(|c| !"[]:*?/\\".contains(*c)).collect();
    let dasar: String = format!("List {bersih}").chars().take(31).collect();
    let mut n = dasar.clone();
    let mut i = 2;
    while dipakai.contains(&n.to_lowercase()) {
        let akhiran = format!(" ({i})");
        n = format!("{}{}", dasar.chars().take(31 - akhiran.len()).collect::<String>(), akhiran);
        i += 1;
    }
    dipakai.insert(n.to_lowercase());
    n
}

fn lembar_list(wb: &mut Workbook, d: &Data, tp: &Tpk, isi: &Isian, tba: NaiveDate, nama: &str) -> Result<(), XlsxError> {
    let y = d.y;
    let ws = wb.add_worksheet();
    ws.set_name(nama)?;
    let lebar = [5.0, 7.5, 27.0, 15.0, 14.0, 6.0, 6.0, 8.0, 42.0, 10.0, 16.0, 18.0, 10.0, 16.0, 18.0, 10.0];
    for (i, w) in lebar.iter().enumerate() {
        ws.set_column_width(i as u16, *w)?;
    }
    let akhir_kol = 15u16;
    let mut batang: Vec<&Btg> = d.btg.iter().filter(|b| b.tpk == tp.kode && b.lhp <= d.akhir && b.keluar.is_none_or(|k| k > d.akhir)).collect();
    batang.sort_by(|a, b| (a.thn, a.lhp, &a.no_lhp, &a.barcode).cmp(&(b.thn, b.lhp, &b.no_lhp, &b.barcode)));
    let lot: Vec<(&Lot, f64)> = d.lot.iter().filter(|l| l.tpk == tp.kode).map(|l| (l, l.sisa(d.akhir))).filter(|x| x.1 > 0.005).collect();
    let lunas = |no: &str| d.bayar.get(no).is_some_and(|b| !b.ntpn_psdh.is_empty() && !b.ntpn_dr.is_empty());
    let semua_lunas = batang.iter().all(|b| lunas(&b.no_lhp)) && lot.iter().all(|(l, _)| lunas(&l.no_lhp));

    let tj = F::new(FONT, 10.0).tebal().rata(FormatAlign::Center);
    gabung(ws, 0, 0, 0, akhir_kol, V::T(PERUSAHAAN), &tj)?;
    let judul = if semua_lunas { "DAFTAR PEMERIKSA PERSEDIAAN KAYU BULAT (LUNAS PSDH & DR)" } else { "DAFTAR PEMERIKSA PERSEDIAAN KAYU BULAT" };
    gabung(ws, 1, 0, 1, akhir_kol, V::T(judul), &tj)?;
    gabung(ws, 2, 0, 2, akhir_kol, V::T(&tp.nama), &tj)?;
    gabung(ws, 3, 0, 3, akhir_kol, V::T(&format!("Per Tanggal 31 Desember {y}")), &tj)?;
    pasang_logo(ws, 0, 0, LOGO.0, LOGO.1, 4, 2)?;
    let c = F::new(FONT, 8.0).garis();
    let h = c.clone().rata(FormatAlign::Center).bungkus();
    let r0 = 5u32;
    for (kol, t) in [(0u16, "No"), (1, "Tahun Produksi"), (2, "ID Barcode"), (3, "Jenis Kayu"), (4, "Kelompok Jenis Kayu"), (5, "Pjg (m)"), (6, "Dia (cm)"), (7, "Vol (m³)")] {
        gabung(ws, r0, kol, r0 + 1, kol, V::T(t), &h)?;
    }
    gabung(ws, r0, 8, r0, 9, V::T("LHP"), &h)?;
    gabung(ws, r0, 10, r0, 12, V::T("Bukti Setor PSDH"), &h)?;
    gabung(ws, r0, 13, r0, 15, V::T("Bukti Setor DR"), &h)?;
    for (kol, t) in [(8u16, "Nomor"), (9, "Tanggal"), (10, "Kode Billing"), (11, "NTPN"), (12, "Tanggal"), (13, "Kode Billing"), (14, "NTPN"), (15, "Tanggal")] {
        tulis(ws, r0 + 1, kol, V::T(t), &h)?;
    }
    ws.set_repeat_rows(r0, r0 + 1)?;
    let tb = c.clone().tebal();
    let cc = c.clone().rata(FormatAlign::Center);
    let tgl_pendek = |s: &str| tgl(s).map(|x| x.format("%d/%m/%Y").to_string()).unwrap_or_default();
    let mut r = r0 + 2;

    if batang.is_empty() && lot.is_empty() {
        gabung(ws, r, 0, r + 2, akhir_kol, V::T("NIHIL"), &F::new(FONT, 20.0).garis().rata(FormatAlign::Center))?;
        r += 3;
    } else {
        tulis(ws, r, 0, V::T("I"), &tb.clone().rata(FormatAlign::Center))?;
        gabung(ws, r, 1, r, akhir_kol, V::T("BATANG PER BATANG"), &tb)?;
        r += 1;
        let mut sub_baris = vec![];
        let mut no = 0usize;
        let mut i = 0;
        while i < batang.len() {
            let t = batang[i].thn;
            let awal = r;
            let mut n = 0.0;
            let mut v = 0.0;
            while i < batang.len() && batang[i].thn == t {
                let b = batang[i];
                no += 1;
                let by = d.bayar.get(&b.no_lhp).cloned().unwrap_or_default();
                tulis(ws, r, 0, V::N(no as f64), &cc)?;
                tulis(ws, r, 1, V::N(b.thn as f64), &cc)?;
                tulis(ws, r, 2, V::T(&b.barcode), &c)?;
                tulis(ws, r, 3, V::T(&b.jenis), &c)?;
                tulis(ws, r, 4, V::T(crate::industri_xlsx::nama_kelompok(&b.kel_raw)), &c)?;
                tulis(ws, r, 5, b.pjg.map(V::N).unwrap_or(V::K), &c.clone().angka("0.0").rata(FormatAlign::Center))?;
                tulis(ws, r, 6, b.dia.map(|x| V::N(x.round_ties_even())).unwrap_or(V::K), &c.clone().angka("0").rata(FormatAlign::Center))?;
                tulis(ws, r, 7, V::N(bulat2(b.vol)), &c.clone().angka("0.00"))?;
                tulis(ws, r, 8, V::T(&b.no_lhp), &cc)?;
                tulis(ws, r, 9, V::T(&b.lhp.format("%d/%m/%Y").to_string()), &cc)?;
                tulis(ws, r, 10, V::T(&by.kb_psdh), &cc)?;
                tulis(ws, r, 11, V::T(&by.ntpn_psdh), &cc)?;
                tulis(ws, r, 12, V::T(&tgl_pendek(&by.tgl_psdh)), &cc)?;
                tulis(ws, r, 13, V::T(&by.kb_dr), &cc)?;
                tulis(ws, r, 14, V::T(&by.ntpn_dr), &cc)?;
                tulis(ws, r, 15, V::T(&tgl_pendek(&by.tgl_dr)), &cc)?;
                n += 1.0;
                v += bulat2(b.vol);
                r += 1;
                i += 1;
            }
            gabung(ws, r, 0, r, 4, V::T(&format!("Jumlah Batang Perbatang Produksi RKT {t}")), &tb)?;
            // jumlah batang = banyaknya barcode di baris data tahun ini
            let fb = format!("=COUNTA({}:{})", sel(awal, 2), sel(r - 1, 2));
            gabung(ws, r, 5, r, 6, V::RN(&fb, n), &tb.clone().angka("#,##0\" Btg\""))?;
            rumus(ws, r, 7, &format!("=SUM({}:{})", sel(awal, 7), sel(r - 1, 7)), v, &tb.clone().angka("#,##0.00"))?;
            gabung(ws, r, 8, r, akhir_kol, V::K, &tb)?;
            sub_baris.push((r, n, v));
            r += 1;
        }
        let (jn, jv): (f64, f64) = (sub_baris.iter().map(|x| x.1).sum(), sub_baris.iter().map(|x| x.2).sum());
        gabung(ws, r, 0, r, 4, V::T("Jumlah Batang Perbatang"), &tb)?;
        let fb = if sub_baris.is_empty() { "=0".to_string() } else { format!("={}", sub_baris.iter().map(|x| sel(x.0, 5)).collect::<Vec<_>>().join("+")) };
        gabung(ws, r, 5, r, 6, V::RN(&fb, jn), &tb.clone().angka("#,##0\" Btg\""))?;
        let fr = if sub_baris.is_empty() { "=0".to_string() } else { format!("={}", sub_baris.iter().map(|x| sel(x.0, 7)).collect::<Vec<_>>().join("+")) };
        rumus(ws, r, 7, &fr, jv, &tb.clone().angka("#,##0.00"))?;
        gabung(ws, r, 8, r, akhir_kol, V::K, &tb)?;
        let r_jb = r;
        r += 1;

        tulis(ws, r, 0, V::T("II"), &tb.clone().rata(FormatAlign::Center))?;
        gabung(ws, r, 1, r, akhir_kol, V::T("NON BATANG PERBATANG"), &tb)?;
        r += 1;
        let awal = r;
        let mut vn = 0.0;
        for (i, (l, sisa)) in lot.iter().enumerate() {
            let by = d.bayar.get(&l.no_lhp).cloned().unwrap_or_default();
            tulis(ws, r, 0, V::N((i + 1) as f64), &cc)?;
            tulis(ws, r, 1, V::N(l.thn as f64), &cc)?;
            tulis(ws, r, 2, V::T("Stapel / tumpukan"), &c)?;
            tulis(ws, r, 3, V::T("Rimba Campuran"), &c)?;
            tulis(ws, r, 4, V::T("Rimba Campuran"), &c)?;
            tulis(ws, r, 5, V::K, &c)?;
            tulis(ws, r, 6, V::K, &c)?;
            tulis(ws, r, 7, V::N(bulat2(*sisa)), &c.clone().angka("0.00"))?;
            tulis(ws, r, 8, V::T(&l.no_lhp), &cc)?;
            tulis(ws, r, 9, V::T(&l.tgl.format("%d/%m/%Y").to_string()), &cc)?;
            tulis(ws, r, 10, V::T(&by.kb_psdh), &cc)?;
            tulis(ws, r, 11, V::T(&by.ntpn_psdh), &cc)?;
            tulis(ws, r, 12, V::T(&tgl_pendek(&by.tgl_psdh)), &cc)?;
            tulis(ws, r, 13, V::T(&by.kb_dr), &cc)?;
            tulis(ws, r, 14, V::T(&by.ntpn_dr), &cc)?;
            tulis(ws, r, 15, V::T(&tgl_pendek(&by.tgl_dr)), &cc)?;
            vn += bulat2(*sisa);
            r += 1;
        }
        gabung(ws, r, 0, r, 6, V::T("Jumlah Non Batang Perbatang"), &tb)?;
        let fr = if lot.is_empty() { "=0".to_string() } else { format!("=SUM({}:{})", sel(awal, 7), sel(r - 1, 7)) };
        rumus(ws, r, 7, &fr, vn, &tb.clone().angka("#,##0.00"))?;
        gabung(ws, r, 8, r, akhir_kol, V::K, &tb)?;
        let r_jn = r;
        r += 1;
        gabung(ws, r, 0, r, 4, V::T("Jumlah Keseluruhan"), &tb)?;
        gabung(ws, r, 5, r, 6, V::RN(&format!("={}", sel(r_jb, 5)), jn), &tb.clone().angka("#,##0\" Btg\""))?;
        rumus(ws, r, 7, &format!("={}+{}", sel(r_jb, 7), sel(r_jn, 7)), jv + vn, &tb.clone().angka("#,##0.00"))?;
        gabung(ws, r, 8, r, akhir_kol, V::K, &tb)?;
        r += 1;
    }
    r += 1;
    let akhir = ttd_tim(ws, r, isi, tba, akhir_kol)?;
    ws.set_print_area(0, 0, akhir, akhir_kol)?;
    ws.set_landscape();
    ws.set_paper_size(9);
    ws.set_margins(0.3, 0.3, 0.5, 0.5, 0.3, 0.3);
    ws.set_print_fit_to_pages(1, 0);
    ws.set_footer("&R&8Halaman &P");
    Ok(())
}

// ═══ unduh ══════════════════════════════════════════════════

fn buat_xlsx(d: &Data, isi: &Isian, kode_form: &str) -> Result<Vec<u8>, XlsxError> {
    let ps = hitung_psdh(d);
    let tba = tgl(&isi.tanggal_ba).unwrap_or_else(|| NaiveDate::from_ymd_opt(d.y + 1, 1, 5).unwrap_or(d.akhir));
    let mut wb = Workbook::new();
    lembar_ba(&mut wb, d, isi, &ps, kode_form)?;
    lembar_vi(&mut wb, d)?;
    lembar_vii(&mut wb, d)?;
    lembar_stock(&mut wb, d, isi, tba)?;
    lembar_psdh(&mut wb, d, &ps)?;
    let mut dipakai: BTreeSet<String> = ["ba", "vi.", "vii.", "stock", "psdh-dr"].iter().map(|x| x.to_string()).collect();
    for tp in &d.tpk {
        let nama = nama_lembar(&tp.nama, &mut dipakai);
        lembar_list(&mut wb, d, tp, isi, tba, &nama)?;
    }
    simpan(wb)
}

async fn unduh(_u: AuthUser, State(s): State<AppState>, Query(a): Q) -> Hasil {
    let y = tahun_arg(&a)?;
    let (isi, _) = muat_isian(&s, y).await;
    let d = muat(&s, y).await?;
    let kode_form = crate::dokumen_iso::no_register(&s.pool, KUNCI_ISO).await;
    let bytes = buat_xlsx(&d, &isi, &kode_form).map_err(galat_xlsx)?;
    let nama = format!("{}BA Stock Opname Tahun {y}.xlsx", crate::dokumen_iso::awalan_berkas(&kode_form));
    Ok(([(header::CONTENT_TYPE, MIME_XLSX.to_string()), (header::CONTENT_DISPOSITION, cd_lampiran(&nama))], bytes).into_response())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn kunci_lhp_menyamakan_penulisan() {
        assert_eq!(kunci_lhp("004/ITCIKU/LHP-KB/THPB.DPd-KUKAR-RKT2024/2024"), kunci_lhp("001/ITCIKU/LHP-SM/THPB.DPd-KUKAR-RKT2024/2024"));
        assert_eq!(kunci_lhp("001/ITCIKU/LHP-KB/2024"), Some("2024".into()));
        assert_eq!(kunci_lhp("tanpa garis"), None);
    }

    #[test]
    fn kolom_huruf() {
        assert_eq!(sel(0, 0), "A1");
        assert_eq!(sel(9, 25), "Z10");
        assert_eq!(sel(0, 26), "AA1");
    }

    #[test]
    fn format_angka_indonesia() {
        assert_eq!(vol_id(10787.65), "10.787,65");
        assert_eq!(vol_id(0.0), "0,00");
    }

    #[test]
    fn angka_longgar_menerima_teks() {
        let t: Target = serde_json::from_value(json!({"uraian": "x", "luas": "1.787,26", "pohon": "", "volume": 30335.18})).unwrap();
        assert_eq!(t.luas, Some(1787.26));
        assert_eq!(t.pohon, None);
        assert_eq!(t.volume, Some(30335.18));
    }

    #[test]
    fn lot_sisa_mengikuti_tanggal() {
        let d1 = NaiveDate::from_ymd_opt(2025, 3, 1).unwrap();
        let l = Lot { thn: 2024, blok: String::new(), tpk: String::new(), no_lhp: String::new(), tgl: d1, vol: 10.0, keluar: vec![(NaiveDate::from_ymd_opt(2025, 6, 1).unwrap(), 4.0, String::new())] };
        assert_eq!(l.sisa(NaiveDate::from_ymd_opt(2025, 5, 31).unwrap()), 10.0);
        assert_eq!(l.sisa(NaiveDate::from_ymd_opt(2025, 12, 31).unwrap()), 6.0);
    }
}
