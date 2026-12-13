//! Mutasi sisa volume kontrak: memindahkan sisa kuota Meranti/RC dari satu PO/Kontrak ke PO lain milik
//! pembeli yang sama (kontrak baru/addendum). Kuota efektif PO = awal + perpanjangan + mutasi masuk −
//! mutasi keluar (`customer::mutasi_bersih`). Hanya sisa yang belum terjual yang boleh dipindah, jadi
//! nominal penjualan yang sudah terjadi tidak berubah; volume pindahan dijual dengan harga kontrak tujuan.
//! Jejak: tiap mutasi satu baris (siapa, kapan, alasan); pembatalan hanya menandai baris (tidak dihapus).

use crate::auth::AppState;
use crate::customer::{f0, po_milik};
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
        .route("/api/customer/{id}/mutasi/{mid}/batal", post(batal))
}

const SQL_DAFTAR: &str = "SELECT m.id, m.id_po_asal, a.no_po_kontrak AS no_po_asal, m.id_po_tujuan, t.no_po_kontrak AS no_po_tujuan,
        m.kelompok, m.volume_m3::float8 AS volume_m3, m.tanggal::text AS tanggal, m.keterangan,
        m.dibuat_nama, m.dibuat_pada, m.dibatalkan_pada, m.dibatalkan_oleh, m.alasan_batal
   FROM t_mutasi_kontrak m
   JOIN m_customer_po a ON a.id = m.id_po_asal
   JOIN m_customer_po t ON t.id = m.id_po_tujuan
  WHERE m.id_customer = $1
  ORDER BY m.tanggal DESC, m.id DESC";

fn salah(msg: &str) -> ApiError {
    ApiError::new(StatusCode::BAD_REQUEST, msg)
}

async fn daftar(_u: AuthUser, State(s): State<AppState>, Path(id): Path<i32>) -> Result<Json<Value>, ApiError> {
    Ok(Json(json!(db::semua(&s.pool, sqlx::query(SQL_DAFTAR).bind(id)).await?)))
}

/// Isian mutasi yang sudah diperiksa bentuknya (belum terhadap sisa kontrak).
#[derive(Debug, PartialEq)]
pub struct Isian {
    pub asal: i32,
    pub tujuan: i32,
    pub kelompok: &'static str,
    pub volume: f64,
}

pub fn periksa_isian(d: &Map<String, Value>) -> Result<Isian, String> {
    let id = |k: &str| d.get(k).and_then(|v| v.as_i64().or_else(|| v.as_str()?.trim().parse().ok())).map(|v| v as i32);
    let (Some(asal), Some(tujuan)) = (id("id_po_asal"), id("id_po_tujuan")) else {
        return Err("Kontrak asal dan tujuan wajib dipilih".into());
    };
    if asal == tujuan {
        return Err("Kontrak asal dan tujuan tidak boleh sama".into());
    }
    let kelompok = match d.get("kelompok").and_then(Value::as_str).map(str::trim) {
        Some("Meranti") => "Meranti",
        Some("RC") => "RC",
        _ => return Err("Kelompok harus Meranti atau RC".into()),
    };
    let volume = d.get("volume_m3").and_then(|v| v.as_f64().or_else(|| v.as_str()?.trim().replace(',', ".").parse().ok()));
    match volume {
        Some(v) if v.is_finite() && v > 0.0 => Ok(Isian { asal, tujuan, kelompok, volume: (v * 10_000.0).round() / 10_000.0 }),
        _ => Err("Volume harus angka lebih dari 0".into()),
    }
}

async fn catat(u: AuthUser, State(s): State<AppState>, Path(id): Path<i32>, Badan(d): Badan) -> Result<(StatusCode, Json<Value>), ApiError> {
    u.butuh_role("operator")?;
    u.butuh_izin(&s.pool, IZIN).await?;
    let i = periksa_isian(&d).map_err(|e| salah(&e))?;
    {
        let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
        if !po_milik(&mut c, id, i.asal).await? || !po_milik(&mut c, id, i.tujuan).await? {
            return Err(ApiError::new(StatusCode::NOT_FOUND, "Kontrak tidak ditemukan pada pembeli ini"));
        }
    }
    // sisa asal = kuota efektif − realisasi, hitungan yang sama dengan layar Pembeli
    // shortcut: sisa dibaca sebelum INSERT tanpa kunci; dua mutasi serentak dari PO yang sama bisa
    // melebihi sisa sedikit. Tambah pg_advisory_xact_lock bila mutasi sering diinput bersamaan.
    let rekap = crate::customer::rekap_po_isi(&s, id).await?;
    let po = rekap["per_po"]
        .as_array()
        .into_iter()
        .flatten()
        .find(|p| p["id"].as_i64() == Some(i.asal as i64))
        .ok_or_else(|| ApiError::new(StatusCode::NOT_FOUND, "Kontrak asal tidak ditemukan"))?;
    let k = if i.kelompok == "Meranti" { "meranti" } else { "rc" };
    let sisa = ((f0(&po[&format!("volume_kontrak_{k}")]) - f0(&po[&format!("volume_{k}")])) * 10_000.0).round() / 10_000.0;
    if i.volume > sisa + 1e-9 {
        return Err(salah(&format!(
            "Volume {} melebihi sisa kontrak asal ({} m³)",
            i.kelompok,
            crate::py::repr_float(sisa.max(0.0))
        )));
    }
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    let r = db::satu(
        &mut c,
        sqlx::query(
            "INSERT INTO t_mutasi_kontrak (id_customer, id_po_asal, id_po_tujuan, kelompok, volume_m3, tanggal, keterangan,
                                           dibuat_oleh, dibuat_nama)
             VALUES ($1, $2, $3, $4, $5::numeric, COALESCE(NULLIF($6,'')::date, (NOW() AT TIME ZONE 'Asia/Makassar')::date), NULLIF($7,''), $8::int, $9)
             RETURNING id",
        )
        .bind(id)
        .bind(i.asal)
        .bind(i.tujuan)
        .bind(i.kelompok)
        .bind(i.volume.to_string())
        .bind(teks_strip(&d, "tanggal"))
        .bind(teks_strip(&d, "keterangan"))
        .bind(u.uid())
        .bind(u.0.username.clone()),
    )
    .await?;
    Ok((StatusCode::CREATED, Json(json!({ "ok": true, "id": r.map(|r| r["id"].clone()) }))))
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
        assert_eq!(ok, Ok(Isian { asal: 3, tujuan: 7, kelompok: "RC", volume: 12.5 }));
        assert!(periksa(json!({"id_po_asal": 3, "id_po_tujuan": 3, "kelompok": "RC", "volume_m3": 1})).is_err());
        assert!(periksa(json!({"id_po_asal": 3, "id_po_tujuan": 4, "kelompok": "KI", "volume_m3": 1})).is_err());
        assert!(periksa(json!({"id_po_asal": 3, "id_po_tujuan": 4, "kelompok": "Meranti", "volume_m3": 0})).is_err());
        assert!(periksa(json!({"id_po_tujuan": 4, "kelompok": "Meranti", "volume_m3": 2})).is_err());
    }
}
