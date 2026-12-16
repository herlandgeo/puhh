//! Mutasi sisa volume kontrak: memindahkan sisa kuota Meranti/RC dari satu PO/Kontrak ke PO lain milik
//! pembeli yang sama (kontrak baru/addendum). Kuota efektif PO = awal + perpanjangan + mutasi masuk −
//! mutasi keluar (`customer::mutasi_bersih`). Hanya sisa yang belum terjual yang boleh dipindah, jadi
//! nominal penjualan yang sudah terjadi tidak berubah; volume pindahan dijual dengan harga kontrak tujuan.
//! Jejak: tiap mutasi satu baris (siapa, kapan, alasan); pembatalan hanya menandai baris (tidak dihapus).
//!
//! Asal & tujuan per TAHAP: kontrak awal (`id_pp_* = NULL`) atau satu perpanjangan/addendum. Tujuan bisa
//! tahap yang sudah ada, perpanjangan baru, atau kontrak/PO baru; yang baru dibuat dalam transaksi yang sama.
//! Volume pindahan menambah kuota tahap tujuan dan dijual dengan harga tahap itu (`customer::mutasi_tahap`).
//!
//! Lintas kelompok (0075): `kelompok` = kelompok yang dikurangi di tahap asal, `kelompok_tujuan` = kelompok yang
//! ditambah di tahap tujuan (NULL = sama). Volume dipindah 1 : 1 (m³), mis. sisa RC kontrak awal → Meranti
//! kontrak yang sama; tahap asal & tujuan boleh sama bila kelompoknya berbeda.

use crate::auth::AppState;
use crate::customer::f0;
use crate::db;
use crate::guard::{ApiError, AuthUser};
use crate::py::{teks_strip, Badan};
use axum::{
    extract::{Path, State},
    http::StatusCode,
    routing::{get, post},
    Json, Router,
};
use serde_json::{json, Map, Value};

const IZIN: &str = "master_customer";

/// DDL (juga di Alembic 0071); dijalankan `skema_tambahan::pastikan` saat server mulai.
pub const SQL_SKEMA: &str = "CREATE TABLE IF NOT EXISTS t_mutasi_kontrak (
    id               SERIAL PRIMARY KEY,
    id_customer      INTEGER NOT NULL REFERENCES m_customer(id) ON DELETE CASCADE,
    id_po_asal       INTEGER NOT NULL REFERENCES m_customer_po(id) ON DELETE CASCADE,
    id_po_tujuan     INTEGER NOT NULL REFERENCES m_customer_po(id) ON DELETE CASCADE,
    kelompok         TEXT NOT NULL CHECK (kelompok IN ('Meranti','RC')),
    volume_m3        NUMERIC(14,4) NOT NULL CHECK (volume_m3 > 0),
    tanggal          DATE NOT NULL DEFAULT ((NOW() AT TIME ZONE 'Asia/Makassar')::date),
    keterangan       TEXT,
    dibuat_oleh      INTEGER,
    dibuat_nama      TEXT,
    dibuat_pada      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    dibatalkan_pada  TIMESTAMPTZ,
    dibatalkan_oleh  TEXT,
    alasan_batal     TEXT,
    CHECK (id_po_asal <> id_po_tujuan)
);
-- 0073: tahap asal/tujuan (perpanjangan); PO yang sama boleh asal & tujuan bila tahapnya berbeda
ALTER TABLE t_mutasi_kontrak ADD COLUMN IF NOT EXISTS id_pp_asal INTEGER REFERENCES m_customer_perpanjangan(id) ON DELETE SET NULL;
ALTER TABLE t_mutasi_kontrak ADD COLUMN IF NOT EXISTS id_pp_tujuan INTEGER REFERENCES m_customer_perpanjangan(id) ON DELETE SET NULL;
ALTER TABLE t_mutasi_kontrak DROP CONSTRAINT IF EXISTS t_mutasi_kontrak_check;
-- 0075: lintas kelompok (sisa RC -> Meranti); tahap sama boleh bila kelompoknya berbeda.
-- Nama batasan sengaja tetap t_mutasi_kontrak_tahap_beda: server <= 3.0.15 memasangnya lagi (versi ketat) saat
-- mulai bila nama itu tidak ada, dan memblokir mutasi lintas kelompok. Ganti isinya bila belum versi longgar.
ALTER TABLE t_mutasi_kontrak ADD COLUMN IF NOT EXISTS kelompok_tujuan TEXT CHECK (kelompok_tujuan IN ('Meranti','RC'));
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 't_mutasi_kontrak_tahap_beda'
                   AND pg_get_constraintdef(oid) LIKE '%kelompok_tujuan%') THEN
    ALTER TABLE t_mutasi_kontrak DROP CONSTRAINT IF EXISTS t_mutasi_kontrak_tahap_beda;
    ALTER TABLE t_mutasi_kontrak ADD CONSTRAINT t_mutasi_kontrak_tahap_beda
      CHECK (id_po_asal <> id_po_tujuan OR id_pp_asal IS DISTINCT FROM id_pp_tujuan
             OR COALESCE(kelompok_tujuan, kelompok) <> kelompok);
  END IF;
END $$;
ALTER TABLE t_mutasi_kontrak DROP CONSTRAINT IF EXISTS t_mutasi_kontrak_beda;
CREATE INDEX IF NOT EXISTS ix_mutasi_kontrak_asal ON t_mutasi_kontrak (id_po_asal);
CREATE INDEX IF NOT EXISTS ix_mutasi_kontrak_tujuan ON t_mutasi_kontrak (id_po_tujuan);
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'sipuhh_audit_baris')
     AND NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_audit_t_mutasi_kontrak') THEN
    CREATE TRIGGER trg_audit_t_mutasi_kontrak AFTER DELETE OR UPDATE ON t_mutasi_kontrak
      FOR EACH ROW EXECUTE FUNCTION sipuhh_audit_baris('id');
  END IF;
END $$";

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/customer/{id}/mutasi", get(daftar).post(catat))
        .route("/api/customer/{id}/mutasi/tahap", get(tahap))
        .route("/api/customer/{id}/mutasi/{mid}/batal", post(batal))
}

const SQL_DAFTAR: &str = "SELECT m.id, m.id_po_asal, a.no_po_kontrak AS no_po_asal, m.id_po_tujuan, t.no_po_kontrak AS no_po_tujuan,
        m.id_pp_asal, pa.judul AS judul_pp_asal, m.id_pp_tujuan, pt.judul AS judul_pp_tujuan,
        m.kelompok, COALESCE(m.kelompok_tujuan, m.kelompok) AS kelompok_tujuan, m.volume_m3::float8 AS volume_m3, m.tanggal::text AS tanggal, m.keterangan,
        m.dibuat_nama, m.dibuat_pada, m.dibatalkan_pada, m.dibatalkan_oleh, m.alasan_batal
   FROM t_mutasi_kontrak m
   JOIN m_customer_po a ON a.id = m.id_po_asal
   JOIN m_customer_po t ON t.id = m.id_po_tujuan
   LEFT JOIN m_customer_perpanjangan pa ON pa.id = m.id_pp_asal
   LEFT JOIN m_customer_perpanjangan pt ON pt.id = m.id_pp_tujuan
  WHERE m.id_customer = $1
  ORDER BY m.tanggal DESC, m.id DESC";

fn salah(msg: &str) -> ApiError {
    ApiError::new(StatusCode::BAD_REQUEST, msg)
}

async fn daftar(_u: AuthUser, State(s): State<AppState>, Path(id): Path<i32>) -> Result<Json<Value>, ApiError> {
    Ok(Json(json!(db::semua(&s.pool, sqlx::query(SQL_DAFTAR).bind(id)).await?)))
}

/// Isian kontrak/perpanjangan baru yang dibuat bersama mutasi.
#[derive(Debug, PartialEq, Default)]
pub struct Baru {
    pub nomor: String,
    pub tgl_mulai: Option<String>,
    pub tgl_berakhir: Option<String>,
    pub harga_meranti: Option<f64>,
    pub harga_rc: Option<f64>,
    pub keterangan: String,
}

/// Tahap tujuan mutasi.
#[derive(Debug, PartialEq)]
pub enum Tujuan {
    /// tahap yang sudah ada: kontrak awal PO (`pp = None`) atau perpanjangannya
    Ada { po: i32, pp: Option<i32> },
    /// perpanjangan/addendum baru pada PO yang ada
    PpBaru { po: i32, baru: Baru },
    /// kontrak/PO baru pembeli ini
    PoBaru(Baru),
}

/// Isian mutasi yang sudah diperiksa bentuknya (belum terhadap sisa kontrak).
#[derive(Debug, PartialEq)]
pub struct Isian {
    pub asal: i32,
    pub pp_asal: Option<i32>,
    pub tujuan: Tujuan,
    pub kelompok: &'static str,
    /// kelompok yang ditambah di tahap tujuan (sama dengan `kelompok` bila tidak lintas kelompok)
    pub kelompok_tujuan: &'static str,
    pub volume: f64,
}

fn angka_opsi(v: Option<&Value>) -> Result<Option<f64>, String> {
    let Some(v) = v.filter(|v| !v.is_null() && v.as_str().map_or(true, |t| !t.trim().is_empty())) else { return Ok(None) };
    match v.as_f64().or_else(|| v.as_str()?.trim().replace(',', ".").parse().ok()) {
        Some(x) if x.is_finite() && x >= 0.0 => Ok(Some(x)),
        _ => Err("Harga harus angka ≥ 0".into()),
    }
}

fn periksa_baru(d: Option<&Value>, label: &str) -> Result<Baru, String> {
    let d = d.and_then(Value::as_object).ok_or_else(|| format!("Isian {label} baru wajib diisi"))?;
    let teks = |k: &str| d.get(k).and_then(Value::as_str).map(str::trim).unwrap_or("").to_string();
    let tgl = |k: &str| -> Result<Option<String>, String> {
        let t = teks(k);
        if t.is_empty() {
            return Ok(None);
        }
        chrono::NaiveDate::parse_from_str(&t, "%Y-%m-%d").map(|_| Some(t)).map_err(|_| "Tanggal tidak valid".to_string())
    };
    let nomor = teks("nomor");
    if nomor.is_empty() {
        return Err(format!("Nomor {label} baru wajib diisi"));
    }
    let (tgl_mulai, tgl_berakhir) = (tgl("tgl_mulai")?, tgl("tgl_berakhir")?);
    if let (Some(a), Some(b)) = (&tgl_mulai, &tgl_berakhir) {
        if b < a {
            return Err("Tanggal berakhir tidak boleh sebelum tanggal mulai".into());
        }
    }
    Ok(Baru {
        nomor,
        tgl_mulai,
        tgl_berakhir,
        harga_meranti: angka_opsi(d.get("harga_meranti_rp"))?,
        harga_rc: angka_opsi(d.get("harga_rc_rp"))?,
        keterangan: teks("keterangan"),
    })
}

pub fn periksa_isian(d: &Map<String, Value>) -> Result<Isian, String> {
    let id = |k: &str| d.get(k).and_then(|v| v.as_i64().or_else(|| v.as_str()?.trim().parse().ok())).map(|v| v as i32);
    let Some(asal) = id("id_po_asal") else {
        return Err("Kontrak asal wajib dipilih".into());
    };
    let pp_asal = id("id_pp_asal");
    let kel = |k: &str| match d.get(k).and_then(Value::as_str).map(str::trim) {
        Some("Meranti") => Ok(Some("Meranti")),
        Some("RC") => Ok(Some("RC")),
        None | Some("") => Ok(None),
        _ => Err("Kelompok harus Meranti atau RC".to_string()),
    };
    let kelompok = kel("kelompok")?.ok_or("Kelompok harus Meranti atau RC")?;
    let kelompok_tujuan = kel("kelompok_tujuan")?.unwrap_or(kelompok);
    let tujuan = match d.get("tujuan_jenis").and_then(Value::as_str).map(str::trim).unwrap_or("ada") {
        "ada" | "" => {
            let Some(po) = id("id_po_tujuan") else { return Err("Kontrak tujuan wajib dipilih".into()) };
            let pp = id("id_pp_tujuan");
            if po == asal && pp == pp_asal && kelompok == kelompok_tujuan {
                return Err("Kontrak asal dan tujuan tidak boleh sama (kecuali pindah kelompok)".into());
            }
            Tujuan::Ada { po, pp }
        }
        "perpanjangan_baru" => {
            let Some(po) = id("id_po_tujuan") else { return Err("Pilih PO yang diperpanjang".into()) };
            Tujuan::PpBaru { po, baru: periksa_baru(d.get("baru"), "perpanjangan")? }
        }
        "kontrak_baru" => Tujuan::PoBaru(periksa_baru(d.get("baru"), "kontrak")?),
        _ => return Err("Jenis tujuan tidak dikenal".into()),
    };
    let volume = d.get("volume_m3").and_then(|v| v.as_f64().or_else(|| v.as_str()?.trim().replace(',', ".").parse().ok()));
    match volume {
        Some(v) if v.is_finite() && v > 0.0 => Ok(Isian { asal, pp_asal, tujuan, kelompok, kelompok_tujuan, volume: (v * 10_000.0).round() / 10_000.0 }),
        _ => Err("Volume harus angka lebih dari 0".into()),
    }
}

/// Realisasi PO dibagi ke tahapnya berurutan (kontrak awal, lalu perpanjangan menurut urutan) — sama dengan
/// alokasi nominal berjenjang; kelebihan di atas seluruh kuota masuk tahap terakhir. Hasil: (terjual, sisa).
pub fn bagi_tahap(kap: &[f64], terjual: f64) -> Vec<(f64, f64)> {
    let mut sisa_jual = terjual.max(0.0);
    let n = kap.len();
    let r = |x: f64| (x * 10_000.0).round() / 10_000.0;
    kap.iter()
        .enumerate()
        .map(|(i, &k)| {
            let ambil = if i + 1 == n { sisa_jual } else { sisa_jual.min(k.max(0.0)) };
            sisa_jual -= ambil;
            (r(ambil), r(k - ambil))
        })
        .collect()
}

/// Semua tahap kontrak pembeli: kuota efektif (± mutasi), terjual, sisa per kelompok, harga & masa berlaku.
pub async fn tahap_pembeli(s: &AppState, id: i32) -> Result<Vec<Value>, ApiError> {
    use crate::customer::{mutasi_tahap, pp_tambah};
    let sql = format!(
        "SELECT id_po, no_po_kontrak, id_pp, judul, tgl_mulai::text AS tgl_mulai, tgl_berakhir::text AS tgl_berakhir, status,
                kap_meranti::float8 AS kap_meranti, kap_rc::float8 AS kap_rc,
                harga_meranti::float8 AS harga_meranti, harga_rc::float8 AS harga_rc
           FROM (SELECT po.id AS id_po, po.no_po_kontrak, NULL::int AS id_pp, NULL::text AS judul, 0 AS urut,
                        po.tgl_mulai, po.tgl_berakhir, po.status,
                        COALESCE(po.volume_meranti_m3,0) + {am} AS kap_meranti, COALESCE(po.volume_rc_m3,0) + {ar} AS kap_rc,
                        po.harga_meranti_rp AS harga_meranti, po.harga_rc_rp AS harga_rc
                   FROM m_customer_po po WHERE po.id_customer = $1
                 UNION ALL
                 SELECT pp.id_po, po.no_po_kontrak, pp.id, pp.judul, pp.id, pp.tgl_mulai, pp.tgl_berakhir, po.status,
                        {tm} + {pm}, {tr} + {pr},
                        COALESCE(NULLIF(pp.harga_meranti_rp,0), po.harga_meranti_rp), COALESCE(NULLIF(pp.harga_rc_rp,0), po.harga_rc_rp)
                   FROM m_customer_perpanjangan pp JOIN m_customer_po po ON po.id = pp.id_po WHERE po.id_customer = $1) t
          ORDER BY id_po, urut",
        am = mutasi_tahap("Meranti", "po.id", "NULL::int"),
        ar = mutasi_tahap("RC", "po.id", "NULL::int"),
        pm = mutasi_tahap("Meranti", "pp.id_po", "pp.id"),
        pr = mutasi_tahap("RC", "pp.id_po", "pp.id"),
        tm = pp_tambah("meranti"),
        tr = pp_tambah("rc"),
    );
    let baris = db::semua(&s.pool, sqlx::query(&sql).bind(id)).await?;
    let rekap = crate::customer::rekap_po_isi(s, id).await?;
    let terjual = |po: i64, k: &str| {
        rekap["per_po"].as_array().into_iter().flatten().find(|p| p["id"].as_i64() == Some(po)).map_or(0.0, |p| f0(&p[&format!("volume_{k}")]))
    };
    let mut hasil = Vec::with_capacity(baris.len());
    let mut i = 0;
    while i < baris.len() {
        let po = baris[i]["id_po"].as_i64().unwrap_or(0);
        let j = baris[i..].iter().position(|b| b["id_po"].as_i64() != Some(po)).map_or(baris.len(), |n| i + n);
        let grup = &baris[i..j];
        let bagi = |k: &str| bagi_tahap(&grup.iter().map(|b| f0(&b[&format!("kap_{k}")])).collect::<Vec<_>>(), terjual(po, k));
        let (bm, br) = (bagi("meranti"), bagi("rc"));
        for (n, b) in grup.iter().enumerate() {
            let mut o = b.clone();
            o.insert("terjual_meranti".into(), json!(bm[n].0));
            o.insert("sisa_meranti".into(), json!(bm[n].1));
            o.insert("terjual_rc".into(), json!(br[n].0));
            o.insert("sisa_rc".into(), json!(br[n].1));
            hasil.push(Value::Object(o));
        }
        i = j;
    }
    Ok(hasil)
}

async fn tahap(_u: AuthUser, State(s): State<AppState>, Path(id): Path<i32>) -> Result<Json<Value>, ApiError> {
    Ok(Json(json!(tahap_pembeli(&s, id).await?)))
}

async fn catat(u: AuthUser, State(s): State<AppState>, Path(id): Path<i32>, Badan(d): Badan) -> Result<(StatusCode, Json<Value>), ApiError> {
    u.butuh_role("operator")?;
    u.butuh_izin(&s.pool, IZIN).await?;
    let i = periksa_isian(&d).map_err(|e| salah(&e))?;
    // sisa tahap asal = kuota tahap − realisasi yang jatuh di tahap itu (alokasi berurutan seperti nominal)
    // shortcut: sisa dibaca sebelum transaksi tanpa kunci; dua mutasi serentak dari tahap yang sama bisa
    // melebihi sisa sedikit. Tambah pg_advisory_xact_lock bila mutasi sering diinput bersamaan.
    let semua = tahap_pembeli(&s, id).await?;
    let cari = |po: i32, pp: Option<i32>| {
        semua.iter().find(|t| t["id_po"].as_i64() == Some(po as i64) && t["id_pp"].as_i64() == pp.map(i64::from))
    };
    let asal = cari(i.asal, i.pp_asal).ok_or_else(|| ApiError::new(StatusCode::NOT_FOUND, "Kontrak/tahap asal tidak ditemukan pada pembeli ini"))?;
    match &i.tujuan {
        Tujuan::Ada { po, pp } if cari(*po, *pp).is_none() => {
            return Err(ApiError::new(StatusCode::NOT_FOUND, "Kontrak/tahap tujuan tidak ditemukan pada pembeli ini"));
        }
        Tujuan::PpBaru { po, .. } if cari(*po, None).is_none() => {
            return Err(ApiError::new(StatusCode::NOT_FOUND, "PO yang diperpanjang tidak ditemukan pada pembeli ini"));
        }
        Tujuan::PoBaru(b) if semua.iter().any(|t| t["no_po_kontrak"].as_str().map(|n| n.trim().to_lowercase()) == Some(b.nomor.to_lowercase())) => {
            return Err(salah(&format!("No. PO/Kontrak {} sudah ada pada pembeli ini", b.nomor)));
        }
        _ => {}
    }
    let k = if i.kelompok == "Meranti" { "meranti" } else { "rc" };
    let sisa = f0(&asal[&format!("sisa_{k}")]).max(0.0);
    if i.volume > sisa + 1e-9 {
        return Err(salah(&format!("Volume {} melebihi sisa tahap asal ({} m³)", i.kelompok, crate::py::repr_float(sisa))));
    }
    let harga = |b: &Baru| (b.harga_meranti.map(|x| x.to_string()), b.harga_rc.map(|x| x.to_string()));
    let mut tx = db::transaksi(&s.pool, &u.uid()).await?;
    let (po_tujuan, pp_tujuan) = match &i.tujuan {
        Tujuan::Ada { po, pp } => (*po, *pp),
        Tujuan::PpBaru { po, baru } => {
            let (hm, hr) = harga(baru);
            let r = db::satu(
                &mut tx,
                sqlx::query(
                    "INSERT INTO m_customer_perpanjangan (id_customer, id_po, judul, tgl_mulai, tgl_berakhir, keterangan,
                                                          harga_meranti_rp, harga_rc_rp)
                     VALUES ($1, $2, $3, $4::date, $5::date, NULLIF($6,''), $7::numeric, $8::numeric) RETURNING id",
                )
                .bind(id)
                .bind(po)
                .bind(&baru.nomor)
                .bind(&baru.tgl_mulai)
                .bind(&baru.tgl_berakhir)
                .bind(&baru.keterangan)
                .bind(hm)
                .bind(hr),
            )
            .await?;
            (*po, Some(r.and_then(|r| r["id"].as_i64()).map(|x| x as i32).ok_or_else(galat_simpan)?))
        }
        Tujuan::PoBaru(baru) => {
            let (hm, hr) = harga(baru);
            let r = db::satu(
                &mut tx,
                sqlx::query(
                    "INSERT INTO m_customer_po (id_customer, no_po_kontrak, tgl_mulai, tgl_berakhir, status, keterangan,
                                                harga_meranti_rp, harga_rc_rp)
                     VALUES ($1, $2, $3::date, $4::date, 'Aktif', NULLIF($5,''), $6::numeric, $7::numeric) RETURNING id",
                )
                .bind(id)
                .bind(&baru.nomor)
                .bind(&baru.tgl_mulai)
                .bind(&baru.tgl_berakhir)
                .bind(&baru.keterangan)
                .bind(hm)
                .bind(hr),
            )
            .await?;
            (r.and_then(|r| r["id"].as_i64()).map(|x| x as i32).ok_or_else(galat_simpan)?, None)
        }
    };
    let r = db::satu(
        &mut tx,
        sqlx::query(
            "INSERT INTO t_mutasi_kontrak (id_customer, id_po_asal, id_pp_asal, id_po_tujuan, id_pp_tujuan, kelompok, volume_m3,
                                           tanggal, keterangan, dibuat_oleh, dibuat_nama, kelompok_tujuan)
             VALUES ($1, $2, $3, $4, $5, $6, $7::numeric, COALESCE(NULLIF($8,'')::date, (NOW() AT TIME ZONE 'Asia/Makassar')::date),
                     NULLIF($9,''), $10::int, $11, $12)
             RETURNING id",
        )
        .bind(id)
        .bind(i.asal)
        .bind(i.pp_asal)
        .bind(po_tujuan)
        .bind(pp_tujuan)
        .bind(i.kelompok)
        .bind(i.volume.to_string())
        .bind(teks_strip(&d, "tanggal"))
        .bind(teks_strip(&d, "keterangan"))
        .bind(u.uid())
        .bind(u.0.username.clone())
        .bind(i.kelompok_tujuan),
    )
    .await?;
    tx.commit().await.map_err(db::galat_db)?;
    Ok((
        StatusCode::CREATED,
        Json(json!({ "ok": true, "id": r.map(|r| r["id"].clone()), "id_po_tujuan": po_tujuan, "id_pp_tujuan": pp_tujuan })),
    ))
}

fn galat_simpan() -> ApiError {
    ApiError::new(StatusCode::INTERNAL_SERVER_ERROR, "Kontrak baru gagal dibuat")
}

async fn batal(u: AuthUser, State(s): State<AppState>, Path((id, mid)): Path<(i32, i32)>, Badan(d): Badan) -> Result<Json<Value>, ApiError> {
    u.butuh_role("operator")?;
    u.butuh_izin(&s.pool, IZIN).await?;
    let alasan = teks_strip(&d, "alasan");
    if alasan.is_empty() {
        return Err(salah("Alasan pembatalan wajib diisi"));
    }
    // shortcut: membatalkan mutasi masuk tidak memeriksa apakah volumenya sudah terjual di kontrak
    // tujuan; realisasi tujuan bisa jadi > 100 %. Periksa sisa tujuan bila itu perlu dicegah.
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    let r = db::satu(
        &mut c,
        sqlx::query(
            "UPDATE t_mutasi_kontrak SET dibatalkan_pada = NOW(), dibatalkan_oleh = $3, alasan_batal = $4
              WHERE id = $2 AND id_customer = $1 AND dibatalkan_pada IS NULL RETURNING id",
        )
        .bind(id)
        .bind(mid)
        .bind(u.0.username.clone())
        .bind(&alasan),
    )
    .await?;
    match r {
        Some(_) => Ok(Json(json!({ "ok": true }))),
        None => Err(ApiError::new(StatusCode::NOT_FOUND, "Mutasi tidak ditemukan atau sudah dibatalkan")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn periksa(v: Value) -> Result<Isian, String> {
        periksa_isian(v.as_object().unwrap())
    }

    #[test]
    fn isian_mutasi_diperiksa() {
        let ok = periksa(json!({"id_po_asal": 3, "id_po_tujuan": "7", "kelompok": "RC", "volume_m3": "12,5"}));
        assert_eq!(ok, Ok(Isian { asal: 3, pp_asal: None, tujuan: Tujuan::Ada { po: 7, pp: None }, kelompok: "RC", kelompok_tujuan: "RC", volume: 12.5 }));
        // lintas kelompok: tahap sama boleh bila kelompok berbeda (sisa RC -> Meranti kontrak yang sama)
        let x = periksa(json!({"id_po_asal": 3, "id_po_tujuan": 3, "kelompok": "RC", "kelompok_tujuan": "Meranti", "volume_m3": 2})).unwrap();
        assert_eq!((x.kelompok, x.kelompok_tujuan), ("RC", "Meranti"));
        assert!(periksa(json!({"id_po_asal": 3, "id_po_tujuan": 3, "kelompok": "RC", "kelompok_tujuan": "RC", "volume_m3": 2})).is_err());
        assert!(periksa(json!({"id_po_asal": 3, "id_po_tujuan": 4, "kelompok": "RC", "kelompok_tujuan": "KI", "volume_m3": 2})).is_err());
        assert!(periksa(json!({"id_po_asal": 3, "id_po_tujuan": 3, "kelompok": "RC", "volume_m3": 1})).is_err());
        // PO sama, tahap berbeda (kontrak awal -> perpanjangan) boleh
        assert!(periksa(json!({"id_po_asal": 3, "id_po_tujuan": 3, "id_pp_tujuan": 9, "kelompok": "RC", "volume_m3": 1})).is_ok());
        assert!(periksa(json!({"id_po_asal": 3, "id_pp_asal": 9, "id_po_tujuan": 3, "id_pp_tujuan": 9, "kelompok": "RC", "volume_m3": 1})).is_err());
        assert!(periksa(json!({"id_po_asal": 3, "id_po_tujuan": 4, "kelompok": "KI", "volume_m3": 1})).is_err());
        assert!(periksa(json!({"id_po_asal": 3, "id_po_tujuan": 4, "kelompok": "Meranti", "volume_m3": 0})).is_err());
        assert!(periksa(json!({"id_po_tujuan": 4, "kelompok": "Meranti", "volume_m3": 2})).is_err());
    }

    #[test]
    fn tujuan_baru_diperiksa() {
        let pp = periksa(json!({"id_po_asal": 3, "tujuan_jenis": "perpanjangan_baru", "id_po_tujuan": 3, "kelompok": "Meranti",
            "volume_m3": 5, "baru": {"nomor": "Addendum 1", "tgl_mulai": "2026-01-01", "tgl_berakhir": "2026-06-30", "harga_meranti_rp": 1500000}}))
        .unwrap();
        let Tujuan::PpBaru { po: 3, baru } = pp.tujuan else { panic!("bukan perpanjangan baru") };
        assert_eq!((baru.nomor.as_str(), baru.harga_meranti, baru.harga_rc), ("Addendum 1", Some(1_500_000.0), None));
        let po = periksa(json!({"id_po_asal": 3, "tujuan_jenis": "kontrak_baru", "kelompok": "RC", "volume_m3": 5, "baru": {"nomor": "PO-2"}}));
        assert!(matches!(po.unwrap().tujuan, Tujuan::PoBaru(_)));
        // nomor wajib, tanggal sah & berurutan
        assert!(periksa(json!({"id_po_asal": 3, "tujuan_jenis": "kontrak_baru", "kelompok": "RC", "volume_m3": 5, "baru": {}})).is_err());
        assert!(periksa(json!({"id_po_asal": 3, "tujuan_jenis": "kontrak_baru", "kelompok": "RC", "volume_m3": 5,
            "baru": {"nomor": "X", "tgl_mulai": "2026-05-01", "tgl_berakhir": "2026-04-01"}})).is_err());
        assert!(periksa(json!({"id_po_asal": 3, "tujuan_jenis": "kontrak_baru", "kelompok": "RC", "volume_m3": 5,
            "baru": {"nomor": "X", "tgl_mulai": "31/12/2026"}})).is_err());
        assert!(periksa(json!({"id_po_asal": 3, "tujuan_jenis": "perpanjangan_baru", "kelompok": "RC", "volume_m3": 5, "baru": {"nomor": "X"}})).is_err());
    }

    #[test]
    fn realisasi_dibagi_berurutan() {
        // awal 10, pp 5, pp 5; terjual 12 -> awal habis, pp1 sisa 3, pp2 utuh
        assert_eq!(bagi_tahap(&[10.0, 5.0, 5.0], 12.0), vec![(10.0, 0.0), (2.0, 3.0), (0.0, 5.0)]);
        // kelebihan masuk tahap terakhir (sisa negatif)
        assert_eq!(bagi_tahap(&[10.0, 5.0], 17.0), vec![(10.0, 0.0), (7.0, -2.0)]);
        // tahap awal dikosongkan mutasi (kuota 0) dilewati
        assert_eq!(bagi_tahap(&[0.0, 8.0], 3.0), vec![(0.0, 0.0), (3.0, 5.0)]);
    }
}
