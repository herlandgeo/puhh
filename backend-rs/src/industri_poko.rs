//! No. Po.KO pada penjualan produk olahan Portal Industri (migrasi 0063; Rust juga membuat skemanya).
//!
//! * Pilihan No. Po.KO = nomor yang ada di hasil produksi (`t_produksi_hasil.no_po_ko`) untuk jenis
//!   produk + TPK penjualan. Tiap set ukuran WAJIB memilih minimal satu, boleh beberapa.
//! * Sisa per Po.KO × kelompok = Σ produksi − Σ terjual. Terjual = alokasi tersimpan
//!   (`t_penjualan_olahan_po`) + penjualan lama yang hanya punya teks `no_po_ko` di itemnya.
//!   DKDS tidak per Po.KO, jadi tidak ikut di sini (pemeriksaan stok total lama tetap berlaku).
//! * Volume set ukuran dialokasikan BERURUTAN ke Po.KO yang dipilih (pilihan pertama dihabiskan dulu);
//!   bila jumlah sisa Po.KO terpilih kurang dari volume → ditolak, tidak ada yang disimpan.
//!
//! Endpoint: `GET /api/industri/po-ko?jenis_produksi=&kode_tpk=` → daftar Po.KO + produksi/terjual/sisa.

use crate::auth::AppState;
use crate::db::{self, Param};
use crate::guard::{ApiError, AuthUser};
use crate::industri::{tpk_pilih, INDUSTRI_NAMA};
use axum::{
    extract::{Query, State},
    response::{IntoResponse, Response},
    routing::get,
    Json, Router,
};
use serde_json::{json, Value};
use sqlx::PgConnection;
use std::collections::{BTreeMap, HashMap};
use std::sync::atomic::{AtomicBool, Ordering};

pub fn router() -> Router<AppState> {
    Router::new().route("/api/industri/po-ko", get(daftar))
}

static SIAP: AtomicBool = AtomicBool::new(false);

pub const SQL_SKEMA: &[&str] = &[
    "ALTER TABLE t_penjualan_olahan ADD COLUMN IF NOT EXISTS no_dko TEXT",
    // satu set ukuran boleh memuat beberapa Po.KO ("A, B") → teks bebas panjang
    "DO $$ BEGIN
       IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 't_penjualan_olahan_item'
                  AND column_name = 'no_po_ko' AND data_type <> 'text') THEN
         ALTER TABLE t_penjualan_olahan_item ALTER COLUMN no_po_ko TYPE TEXT;
       END IF;
     END $$",
    "CREATE TABLE IF NOT EXISTS t_penjualan_olahan_po (
        id             SERIAL PRIMARY KEY,
        penjualan_id   INTEGER NOT NULL REFERENCES t_penjualan_olahan(id) ON DELETE CASCADE,
        item_id        INTEGER REFERENCES t_penjualan_olahan_item(id) ON DELETE CASCADE,
        industri_nama  VARCHAR(120) NOT NULL,
        no_po_ko       TEXT NOT NULL,
        kelompok_jenis VARCHAR(30),
        volume_m3      NUMERIC(14,4) NOT NULL CHECK (volume_m3 > 0),
        created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW())",
    "CREATE INDEX IF NOT EXISTS ix_penj_olahan_po_po ON t_penjualan_olahan_po(industri_nama, no_po_ko)",
    "CREATE INDEX IF NOT EXISTS ix_penj_olahan_po_item ON t_penjualan_olahan_po(item_id)",
];

pub async fn pastikan(c: &mut PgConnection) -> Result<(), ApiError> {
    if SIAP.load(Ordering::Relaxed) || crate::db::skema_dikelola_server() {
        return Ok(());
    }
    for q in SQL_SKEMA {
        sqlx::query(q).persistent(false).execute(&mut *c).await.map_err(db::galat_db)?;
    }
    SIAP.store(true, Ordering::Relaxed);
    Ok(())
}

/// Kunci = (No. Po.KO, kelompok jenis; `""` = tanpa kelompok). Nilai = (produksi, terjual).
pub type PetaPo = BTreeMap<(String, String), (f64, f64)>;

/// Produksi & terjual per Po.KO × kelompok untuk satu jenis produk + TPK (satu kueri).
pub async fn peta_po(c: &mut PgConnection, jenis: &str, tpk: &str) -> Result<PetaPo, ApiError> {
    let mut p = Param::default();
    let (nama, jn, tp) = (p.ikat_str(INDUSTRI_NAMA), p.ikat_str(jenis), p.ikat_str(tpk));
    let sql = format!(
        "SELECT po, kel, SUM(prod)::float8 AS prod, SUM(jual)::float8 AS jual FROM (
            SELECT TRIM(h.no_po_ko) AS po, COALESCE(h.kelompok_jenis,'') AS kel, h.volume_olahan_m3 AS prod, 0 AS jual
              FROM t_produksi_hasil h JOIN t_produksi p ON p.id = h.produksi_id
             WHERE h.industri_nama = {nama} AND p.industri_nama = {nama} AND p.jenis_produksi = {jn}
               AND p.kode_tpk = {tp} AND COALESCE(TRIM(h.no_po_ko),'') <> ''
            UNION ALL
            SELECT a.no_po_ko, COALESCE(a.kelompok_jenis,''), 0, a.volume_m3
              FROM t_penjualan_olahan_po a JOIN t_penjualan_olahan j ON j.id = a.penjualan_id
             WHERE j.industri_nama = {nama} AND j.jenis_produksi = {jn} AND j.kode_tpk = {tp}
            UNION ALL
            SELECT TRIM(i.no_po_ko), COALESCE(i.kelompok_jenis,''), 0, i.volume_m3
              FROM t_penjualan_olahan_item i JOIN t_penjualan_olahan j ON j.id = i.penjualan_id
             WHERE j.industri_nama = {nama} AND j.jenis_produksi = {jn} AND j.kode_tpk = {tp}
               AND COALESCE(TRIM(i.no_po_ko),'') <> ''
               AND NOT EXISTS (SELECT 1 FROM t_penjualan_olahan_po a WHERE a.item_id = i.id)
         ) x GROUP BY 1, 2"
    );
    let rows: Vec<(String, String, Option<f64>, Option<f64>)> = {
        let mut q = sqlx::query_as(&sql);
        for v in &p.0 {
            q = q.bind(v.clone());
        }
        q.persistent(false).fetch_all(&mut *c).await.map_err(db::galat_db)?
    };
    Ok(rows.into_iter().map(|(po, kel, pr, ju)| ((po, kel), (pr.unwrap_or(0.0), ju.unwrap_or(0.0)))).collect())
}

fn b4(x: f64) -> f64 {
    (x * 1e4).round() / 1e4
}

/// Sisa satu Po.KO untuk kelompok `kel` (kosong = semua kelompok), dikurangi yang sudah dialokasikan
/// di penjualan yang sedang disusun (`pakai`).
pub fn sisa(peta: &PetaPo, pakai: &HashMap<(String, String), f64>, po: &str, kel: &str) -> f64 {
    let cocok = |k: &(String, String)| k.0 == po && (kel.is_empty() || k.1 == kel);
    let dasar: f64 = peta.iter().filter(|(k, _)| cocok(k)).map(|(_, (pr, ju))| pr - ju).sum();
    let dipakai: f64 = pakai.iter().filter(|(k, _)| cocok(k) || (kel.is_empty() && k.0 == po)).map(|(_, v)| *v).sum();
    b4(dasar - dipakai)
}

/// Alokasikan `volume` berurutan ke `pilihan`. Ok = [(po, volume)]; Err = pesan untuk pengguna.
pub fn alokasi(
    peta: &PetaPo,
    pakai: &mut HashMap<(String, String), f64>,
    pilihan: &[String],
    kel: &str,
    volume: f64,
    label: &str,
) -> Result<Vec<(String, f64)>, String> {
    if pilihan.is_empty() {
        return Err(format!("{label}: No. Po.KO wajib dipilih"));
    }
    if let Some(po) = pilihan.iter().find(|po| !peta.keys().any(|k| &k.0 == *po)) {
        return Err(format!("{label}: No. Po.KO {po} tidak ada di produksi (jenis produk & TPK ini)"));
    }
    // stok Po.KO dicatat per kelompok jenis → kelompok wajib dipilih & harus diproduksi Po.KO itu
    let punya_kelompok = |po: &str| peta.keys().any(|k| k.0 == po && !k.1.is_empty());
    if kel.is_empty() {
        if let Some(po) = pilihan.iter().find(|po| punya_kelompok(po)) {
            return Err(format!("{label}: pilih Kelompok Jenis — stok No. Po.KO {po} dicatat per kelompok jenis"));
        }
    } else if let Some(po) = pilihan.iter().find(|po| !peta.keys().any(|k| &k.0 == *po && k.1 == kel)) {
        let ada: Vec<&str> = peta.keys().filter(|k| &k.0 == po && !k.1.is_empty()).map(|k| k.1.as_str()).collect();
        return Err(format!(
            "{label}: No. Po.KO {po} tidak memproduksi kelompok {kel}{}",
            if ada.is_empty() { String::new() } else { format!(" (hanya {})", ada.join(", ")) }
        ));
    }
    let tersedia: Vec<(String, f64)> = pilihan.iter().map(|po| (po.clone(), sisa(peta, pakai, po, kel).max(0.0))).collect();
    let total: f64 = b4(tersedia.iter().map(|x| x.1).sum());
    if volume > total + 1e-6 {
        let rinci = tersedia.iter().map(|(po, v)| format!("{po}: {}", fmt4(*v))).collect::<Vec<_>>().join(", ");
        return Err(format!(
            "{label}: sisa stok No. Po.KO kelompok {} tidak cukup — tersedia {} m³ ({rinci}), diminta {} m³.",
            if kel.is_empty() { "-" } else { kel },
            fmt4(total), fmt4(volume)
        ));
    }
    let mut kurang = volume;
    let mut hasil = Vec::new();
    for (po, ada) in tersedia {
        if kurang <= 1e-9 {
            break;
        }
        let ambil = b4(ada.min(kurang));
        if ambil <= 0.0 {
            continue;
        }
        *pakai.entry((po.clone(), kel.to_string())).or_insert(0.0) += ambil;
        hasil.push((po, ambil));
        kurang = b4(kurang - ambil);
    }
    Ok(hasil)
}

fn fmt4(x: f64) -> String {
    crate::industri::fmt_ribu(x, 4)
}

/// Pilihan Po.KO dari isian item: `no_po_ko_list` (array) atau teks `no_po_ko` dipisah koma.
pub fn pilihan_item(r: &serde_json::Map<String, Value>) -> Vec<String> {
    let mut v: Vec<String> = match r.get("no_po_ko_list") {
        Some(Value::Array(a)) => a.iter().filter_map(Value::as_str).map(|x| x.trim().to_string()).collect(),
        _ => r.get("no_po_ko").and_then(Value::as_str).unwrap_or("").split(',').map(|x| x.trim().to_string()).collect(),
    };
    v.retain(|x| !x.is_empty());
    let mut sudah = std::collections::HashSet::new();
    v.retain(|x| sudah.insert(x.clone()));
    v
}

async fn daftar(u: AuthUser, State(s): State<AppState>, Query(a): Query<HashMap<String, String>>) -> Result<Response, ApiError> {
    u.butuh_industri(&s.pool).await?;
    let jenis = a.get("jenis_produksi").map(|x| x.trim().to_lowercase()).unwrap_or_else(|| "gergajian".into());
    let tpk = tpk_pilih(a.get("kode_tpk").map(|x| Value::String(x.clone())).as_ref(), Some(&jenis)).unwrap_or_default();
    let mut c = s.pool.acquire().await.map_err(db::galat_db)?;
    pastikan(&mut c).await?;
    let peta = peta_po(&mut c, &jenis, &tpk).await?;
    let mut per_po: BTreeMap<String, Vec<Value>> = BTreeMap::new();
    for ((po, kel), (pr, ju)) in &peta {
        per_po.entry(po.clone()).or_default().push(json!({
            "kelompok_jenis": kel, "produksi": b4(*pr), "terjual": b4(*ju), "sisa": b4(pr - ju),
        }));
    }
    let data: Vec<Value> = per_po
        .into_iter()
        .map(|(po, kel)| {
            let jumlah = |k: &str| b4(kel.iter().map(|x| x[k].as_f64().unwrap_or(0.0)).sum());
            json!({ "no_po_ko": po, "produksi": jumlah("produksi"), "terjual": jumlah("terjual"), "sisa": jumlah("sisa"), "per_kelompok": kel })
        })
        .collect();
    Ok(Json(json!({ "jenis_produksi": jenis, "kode_tpk": tpk, "data": data })).into_response())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn peta() -> PetaPo {
        let mut p = PetaPo::new();
        p.insert(("A".into(), "Meranti".into()), (10.0, 4.0)); // sisa 6
        p.insert(("A".into(), "RC".into()), (5.0, 0.0)); // sisa 5
        p.insert(("B".into(), "Meranti".into()), (3.0, 1.0)); // sisa 2
        p
    }

    #[test]
    fn alokasi_berurutan_dan_tolak_kurang() {
        let p = peta();
        let mut pakai = HashMap::new();
        let a = alokasi(&p, &mut pakai, &["A".into(), "B".into()], "Meranti", 7.0, "Set 1").unwrap();
        assert_eq!(a, vec![("A".to_string(), 6.0), ("B".to_string(), 1.0)]);
        // sisa B Meranti tinggal 1 → set berikutnya 2 m³ ditolak
        assert!(alokasi(&p, &mut pakai, &["B".into()], "Meranti", 2.0, "Set 2").unwrap_err().contains("tidak cukup"));
        // kelompok lain di Po.KO yang sama tidak terpengaruh
        assert_eq!(alokasi(&p, &mut pakai, &["A".into()], "RC", 5.0, "Set 3").unwrap(), vec![("A".to_string(), 5.0)]);
        // wajib dipilih & harus ada di produksi
        assert!(alokasi(&p, &mut pakai, &[], "RC", 1.0, "Set 4").unwrap_err().contains("wajib"));
        assert!(alokasi(&p, &mut pakai, &["Z".into()], "RC", 1.0, "Set 5").unwrap_err().contains("tidak ada"));
        // B tidak memproduksi RC; kelompok kosong ditolak bila Po.KO dicatat per kelompok
        assert!(alokasi(&p, &mut pakai, &["B".into()], "RC", 0.1, "Set 6").unwrap_err().contains("tidak memproduksi kelompok RC (hanya Meranti)"));
        assert!(alokasi(&p, &mut pakai, &["A".into()], "", 0.1, "Set 7").unwrap_err().contains("pilih Kelompok Jenis"));
    }

    #[test]
    fn sisa_tanpa_kelompok_menjumlah_semua() {
        let p = peta();
        let pakai = HashMap::new();
        assert_eq!(sisa(&p, &pakai, "A", ""), 11.0);
        assert_eq!(sisa(&p, &pakai, "A", "RC"), 5.0);
    }

    #[test]
    fn pilihan_dari_array_atau_teks() {
        let m: serde_json::Map<String, Value> = serde_json::from_str(r#"{"no_po_ko_list":["A"," B","A",""]}"#).unwrap();
        assert_eq!(pilihan_item(&m), vec!["A", "B"]);
        let m: serde_json::Map<String, Value> = serde_json::from_str(r#"{"no_po_ko":"A, B"}"#).unwrap();
        assert_eq!(pilihan_item(&m), vec!["A", "B"]);
    }
}
