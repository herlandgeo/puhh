//! `/api/pengukuran/*` JSON — padanan `routes/pengukuran.py` (tahap 1: daftar, opsi, hapus,
//! set-tpn, cari/hapus massal).
//!
//! Audit mengikuti `utils/audit_helper.audit_log`: data lama `default=str` (NUMERIC dan tanggal
//! sebagai teks Python `str()`), galat audit ditelan dan tidak menggagalkan hapus.

use crate::aktivitas::ip_klien;
use crate::galat::ramah_sqlx;
use crate::auth::AppState;
use crate::db::{self, Param};
use crate::guard::{ApiError, AuthUser};
use crate::py::{arg, arg_int, benar, galat_500, str_py, strip_atau_kosong, Badan};
use chrono::{Datelike, Duration, NaiveDate};
use axum::{
    extract::{ConnectInfo, Path, Query, State},
    http::{header, HeaderMap, StatusCode},
    response::{IntoResponse, Response},
    routing::{delete, get, post, put},
    Json, Router,
};
use serde_json::{json, Map, Value};
use std::{collections::HashMap, net::SocketAddr};

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/pengukuran", get(daftar))
        .route("/api/pengukuran/options", get(opsi))
        .route("/api/pengukuran/rekap", get(rekap))
        .route("/api/pengukuran/export", get(export))
        .route("/api/pengukuran/template", get(templat))
        .route("/api/pengukuran/buku-ukur", get(bu_daftar).post(bu_buat))
        .route("/api/pengukuran/buku-ukur/batch", post(bu_batch))
        .route("/api/pengukuran/buku-ukur/rekap", get(bu_rekap))
        .route("/api/pengukuran/buku-ukur/rekap-no", get(bu_rekap_no))
        .route("/api/pengukuran/buku-ukur/lookup", post(bu_lookup))
        .route("/api/pengukuran/buku-ukur/{id}", put(bu_ubah).delete(bu_hapus))
        .route("/api/pengukuran/set-tpn", put(set_tpn))
        .route("/api/pengukuran/cari-bulk", post(cari_bulk))
        .route("/api/pengukuran/hapus-bulk", delete(hapus_bulk))
        .route("/api/pengukuran/hapus-blok", delete(hapus_blok))
        .route("/api/pengukuran/{id}", put(ubah_satu).delete(hapus_satu))
}

type Hasil = Result<Response, ApiError>;
type Q = Query<HashMap<String, String>>;

fn berhasil(status: StatusCode, v: Value) -> Hasil {
    Ok((status, Json(v)).into_response())
}

fn salah(pesan: &str) -> Hasil {
    berhasil(StatusCode::BAD_REQUEST, json!({ "error": pesan }))
}

/// Iterasi `x or []` seperti Python: kosong/hilang → []; list → unsur; teks → karakternya.
pub(crate) fn daftar_item(v: Option<&Value>) -> Result<Vec<Value>, ApiError> {
    Ok(match v {
        None => vec![],
        Some(Value::Array(a)) => a.clone(),
        Some(Value::String(t)) => t.chars().map(|c| Value::String(c.to_string())).collect(),
        Some(v) if !benar(Some(v)) => vec![],
        Some(_) => return Err(galat_500()),
    })
}

/// `[str(x).strip() for x in lst if str(x).strip()]`.
pub(crate) fn teks_bersih(items: &[Value]) -> Vec<String> {
    items
        .iter()
        .map(|v| str_py(v).trim().to_string())
        .filter(|t| !t.is_empty())
        .collect()
}

/// Ambil kolom `k` dari setiap baris daftar sebagai larik.
fn kolom(rows: &Value, k: &str) -> Value {
    Value::Array(
        rows.as_array()
            .map(|a| a.iter().map(|r| r.get(k).cloned().unwrap_or(Value::Null)).collect())
            .unwrap_or_default(),
    )
}

// ── daftar & opsi ──────────────────────────────────────────

/// Filter bersama daftar dan rekap: blok, kelompok, diameter, kontraktor, TPn, tanggal.
fn saring_dasar(a: &HashMap<String, String>, p: &mut Param, w: &mut Vec<String>) {
    let blok = arg(a, "blok");
    let kelompok = arg(a, "kelompok");
    let kel_d = arg(a, "kel_diam");
    let kontraktor = arg(a, "kontraktor");
    let tgl_dari = arg(a, "tgl_dari").trim();
    let tgl_sampai = arg(a, "tgl_sampai").trim();
    if !blok.is_empty() {
        w.push(format!("kode_blok={}", p.ikat_str(blok)));
    }
    if !kelompok.is_empty() {
        w.push(format!("kelompok_jenis={}", p.ikat_str(kelompok)));
    }
    if !kel_d.is_empty() {
        // kelas diderive dari diameter asli (kolom tersimpan bisa basi), sama dengan daftar LHP
        w.push(format!("({})={}", crate::diameter::sql_kelas_expr("diameter_rata_cm"), p.ikat_str(kel_d)));
    }
    let sortimen = arg(a, "sortimen");
    if !sortimen.is_empty() {
        w.push(format!("({})={}", crate::diameter::sql_sortimen_expr("diameter_rata_cm"), p.ikat_str(sortimen)));
    }
    if !kontraktor.is_empty() {
        w.push(format!("COALESCE(TRIM(kontraktor),'')={}", p.ikat_str(kontraktor)));
    }
    let tpn = arg(a, "tpn");
    if tpn == "-" {
        // "-" = belum ada TPn
        w.push("COALESCE(TRIM(kode_tpn),'')=''".to_string());
    } else if !tpn.is_empty() {
        w.push(format!("kode_tpn={}", p.ikat_str(tpn)));
    }
    if !tgl_dari.is_empty() {
        w.push(format!("tanggal_pengukuran>={}::date", p.ikat_str(tgl_dari)));
    }
    if !tgl_sampai.is_empty() {
        w.push(format!("tanggal_pengukuran<={}::date", p.ikat_str(tgl_sampai)));
    }
}

/// Penyaring status LHP / Buku Ukur: dipakai daftar DAN rekap, supaya rekapitulasi ikut tersaring.
fn saring_status(a: &HashMap<String, String>, w: &mut Vec<String>) {
    if matches!(arg(a, "belum_lhp"), "1" | "true" | "True") {
        w.push("COALESCE(status_lhp,'BELUM_LHP') <> 'SUDAH_LHP'".to_string());
    }
    if matches!(arg(a, "belum_buku_ukur"), "1" | "true" | "True") {
        w.push("id_kayu NOT IN (SELECT id_batang FROM t_buku_ukur WHERE id_batang IS NOT NULL)".to_string());
    }
    if matches!(arg(a, "ada_buku_ukur"), "1" | "true") {
        // sama dengan pemeriksaan trigger trg_lhp_wajib_bu (tak peka huruf)
        w.push("EXISTS (SELECT 1 FROM t_buku_ukur b WHERE UPPER(b.id_batang) = UPPER(id_kayu))".to_string());
    }
}

async fn daftar(_u: AuthUser, State(s): State<AppState>, Query(a): Q) -> Hasil {
    let page = arg_int(&a, "page", 1)?.max(1);
    let belum_lhp = matches!(arg(&a, "belum_lhp"), "1" | "true" | "True");
    // pilihan "Buat LHP dari Pengukuran" memuat semua calon sekaligus (dulu ≤ 50 halaman × 200 berurutan)
    let per_page = arg_int(&a, "per_page", 50)?.clamp(10, if belum_lhp { 10_000 } else { 200 });
    let search = arg(&a, "q").trim();

    let mut p = Param::default();
    let mut w: Vec<String> = Vec::new();
    saring_dasar(&a, &mut p, &mut w);
    saring_status(&a, &mut w);
    if !search.is_empty() {
        let n = p.ikat(Some(format!("%{search}%")));
        w.push(format!("(jenis ILIKE {n} OR petak ILIKE {n} OR id_kayu ILIKE {n} OR kode_blok ILIKE {n})"));
    }
    let wstr = if w.is_empty() { String::new() } else { format!("WHERE {}", w.join(" AND ")) };

    let sql_n = format!("SELECT COUNT(*) AS n FROM t_lhc_pengukuran {wstr}");
    let mut p2 = Param(p.0.clone());
    let lim = p2.ikat(Some(per_page.to_string()));
    let off = p2.ikat(Some(((page - 1) * per_page).to_string()));
    let sql_rows = format!(
        "SELECT * FROM t_lhc_pengukuran {wstr}
         ORDER BY tanggal_pengukuran DESC NULLS LAST, id DESC
         LIMIT {lim}::bigint OFFSET {off}::bigint"
    );
    let (total_rows, rows) = tokio::try_join!(
        db::semua(&s.pool, p.kueri(&sql_n)),
        db::daftar(&s.pool, p2.kueri(&sql_rows))
    )?;
    let total = total_rows.first().and_then(|r| r.get("n")).and_then(Value::as_i64).unwrap_or(0);
    let total_pages = if total > 0 { (total + per_page - 1) / per_page } else { 1 };
    berhasil(
        StatusCode::OK,
        json!({ "data": rows, "total": total, "page": page, "per_page": per_page, "total_pages": total_pages }),
    )
}

async fn opsi(_u: AuthUser, State(s): State<AppState>) -> Hasil {
    let bloks = db::daftar(
        &s.pool,
        sqlx::query("SELECT DISTINCT kode_blok FROM t_lhc_pengukuran WHERE kode_blok IS NOT NULL ORDER BY kode_blok"),
    )
    .await?;
    let konts = db::daftar(
        &s.pool,
        sqlx::query(
            "SELECT DISTINCT COALESCE(NULLIF(TRIM(kontraktor),''), '(Tidak dicatat)') AS kontraktor
             FROM t_lhc_pengukuran ORDER BY 1",
        ),
    )
    .await?;
    let tahuns = db::daftar(
        &s.pool,
        sqlx::query(
            "SELECT DISTINCT EXTRACT(YEAR FROM tanggal_pengukuran)::int AS tahun
             FROM t_lhc_pengukuran WHERE tanggal_pengukuran IS NOT NULL
             ORDER BY tahun DESC",
        ),
    )
    .await?;
    let tpn = db::daftar(
        &s.pool,
        sqlx::query(
            "SELECT kode_tpn, nama_tpn, kode_blok, petak FROM m_tpn
             WHERE COALESCE(status,'Aktif')='Aktif' ORDER BY kode_tpn",
        ),
    )
    .await?;
    berhasil(
        StatusCode::OK,
        json!({
            "blok": kolom(&bloks, "kode_blok"),
            "kontraktor": kolom(&konts, "kontraktor"),
            "tahun": kolom(&tahuns, "tahun"),
            "tpn": tpn,
        }),
    )
}

// ── tulis ──────────────────────────────────────────────────

/// Hapus satu baris + jejak audit (`audit_log` helper: galat audit hanya dicatat).
async fn hapus_satu(
    u: AuthUser,
    State(s): State<AppState>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    Path(id): Path<i32>,
) -> Hasil {
    u.butuh_role("operator")?;
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    let lama = sqlx::query("SELECT * FROM t_lhc_pengukuran WHERE id=$1")
        .bind(id)
        .fetch_optional(&mut *c)
        .await
        .map_err(db::galat_db)?;
    let Some(lama) = lama else {
        return berhasil(StatusCode::NOT_FOUND, json!({ "error": "Data tidak ditemukan" }));
    };
    db::jalankan(&mut c, sqlx::query("DELETE FROM t_lhc_pengukuran WHERE id=$1").bind(id)).await?;
    let uid: Option<i32> = u.0.sub.parse().ok();
    if let Err(e) = sqlx::query(
        "INSERT INTO audit_log(tabel, record_id, aksi, data_lama, data_baru, user_id, ip_address)
         VALUES('t_lhc_pengukuran', $1, 'DELETE', $2::jsonb, NULL, $3, $4)",
    )
    .bind(id.to_string())
    .bind(Value::Object(db::baris_ke_json_str_py(&lama)).to_string())
    .bind(uid)
    .bind(ip_klien(&headers, Some(addr)))
    .execute(&mut *c)
    .await
    {
        eprintln!("Gagal menulis audit_log: {e}");
    }
    berhasil(StatusCode::OK, json!({ "ok": true }))
}

/// Kolom pengukuran yang boleh diedit → cast SQL (`id_kayu` ditangani terpisah: `ganti_id_kayu`).
const KOLOM_UBAH: [(&str, &str); 14] = [
    ("id_barcode", ""), ("tanggal_pengukuran", "::date"), ("kode_blok", ""), ("petak", ""), ("jenis", ""),
    ("kelompok_jenis", ""), ("no_pohon", ""), ("panjang_m", "::numeric"), ("diameter_pangkal_cm", "::numeric"),
    ("diameter_ujung_cm", "::numeric"), ("diameter_rata_cm", "::numeric"), ("pct_gr", "::numeric"),
    ("keterangan", ""), ("kontraktor", ""),
];

/// Edit data ukur satu pengukuran (superadmin). Volume (SNI Brereton, sama dengan unggah), vol growong
/// dan kelas diameter dihitung ulang, lalu batang LHP hasil pengukuran ini ikut diperbarui — LHP
/// tidak mengedit ukuran sendiri. Ditolak bila batang LHP-nya sudah terjual/dibucking/afkir.
async fn ubah_satu(u: AuthUser, State(s): State<AppState>, Path(id): Path<i32>, Badan(d): Badan) -> Hasil {
    if u.role() != "superadmin" {
        return Err(ApiError::new(StatusCode::FORBIDDEN, "Hanya superadmin yang bisa mengedit data ukur"));
    }
    let mut tx = db::transaksi(&s.pool, &u.uid()).await?;
    let Some(lhp_diubah) = ubah_ukur(&mut tx, id, &d, None).await? else {
        return berhasil(StatusCode::NOT_FOUND, json!({ "error": "Data tidak ditemukan" }));
    };
    tx.commit().await.map_err(db::galat_db)?;
    berhasil(StatusCode::OK, json!({ "ok": true, "lhp_diperbarui": lhp_diubah }))
}

/// Inti edit data ukur (dipakai juga edit LHP yang berasal dari pengukuran): tulis kolom `KOLOM_UBAH`
/// yang dikirim, hitung ulang volume/vol GR/kelas, lalu salin ke batang LHP-nya.
/// `None` = pengukuran tidak ada; `Some(n)` = jumlah batang LHP yang ikut diperbarui.
/// `lhp_pilih` = batang LHP yang sedang diedit (dari layar LHP); `None` = cari pasangannya sendiri.
pub(crate) async fn ubah_ukur(
    tx: &mut sqlx::PgConnection,
    id: i32,
    d: &Map<String, Value>,
    lhp_pilih: Option<&str>,
) -> Result<Option<u64>, ApiError> {
    let mut p = Param::default();
    let mut sets = Vec::new();
    for (k, cast) in KOLOM_UBAH {
        let Some(v) = d.get(k) else { continue };
        let teks = match v {
            Value::Null => None,
            Value::String(t) => Some(t.trim().to_string()).filter(|t| !t.is_empty()),
            Value::Number(n) => Some(n.to_string()),
            _ => return Err(ApiError::new(StatusCode::BAD_REQUEST, &format!("Nilai {k} tidak sah"))),
        };
        let n = p.ikat(teks);
        sets.push(format!("{k}={n}{cast}"));
    }
    let id_baru = match d.get("id_kayu") {
        None => None,
        Some(Value::String(t)) if !t.trim().is_empty() => Some(t.trim().to_uppercase()),
        Some(_) => return Err(ApiError::new(StatusCode::BAD_REQUEST, "ID Batang tidak boleh kosong")),
    };
    if sets.is_empty() && id_baru.is_none() {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "Tidak ada field yang diubah"));
    }
    let lhp: Option<(Option<String>, Option<String>, Option<String>)> = sqlx::query_as(
        "SELECT l.status_baris::text, p.id_kayu, l.id_kayu FROM t_lhc_pengukuran p
         LEFT JOIN t_lhp_batang l ON CASE WHEN $2::text IS NULL THEN
                (l.sumber_pengukuran_id = p.id OR l.id_kayu = p.id_lhp_kayu OR l.id_barcode = p.id_barcode)
              ELSE l.id_kayu = $2 END
         WHERE p.id=$1
         ORDER BY (l.status_baris::text = 'VOID'), (l.id_kayu = p.id_lhp_kayu) DESC LIMIT 1",
    )
    .bind(id)
    .bind(lhp_pilih)
    .fetch_optional(&mut *tx)
    .await
    .map_err(db::galat_db)?;
    let Some((status, id_ukur, id_lhp)) = lhp else { return Ok(None) };
    if let Some(st) = status.as_ref().filter(|st| !matches!(st.as_str(), "AKTIF" | "VOID")) {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, &format!("Batang LHP-nya berstatus {st}, data ukur tidak bisa diubah")));
    }
    // tautan pengukuran → LHP bisa kosong (VOID lalu diinput ulang): pulihkan supaya ganti ID ikut
    if let (Some(l), Some("AKTIF")) = (&id_lhp, status.as_deref()) {
        sqlx::query(
            "UPDATE t_lhc_pengukuran SET id_lhp_kayu=$2, status_lhp='SUDAH_LHP'
             WHERE id=$1 AND id_lhp_kayu IS DISTINCT FROM $2",
        )
        .bind(id)
        .bind(l)
        .execute(&mut *tx)
        .await
        .map_err(db::galat_db)?;
    }
    let lhp_diubah = if sets.is_empty() { 0 } else { tulis_ukur(tx, id, id_lhp.as_deref(), p, sets).await? };
    if let Some(baru) = id_baru {
        let lama: Vec<String> = [id_ukur, id_lhp].into_iter().flatten().collect();
        ganti_id_kayu(tx, &lama, &baru).await?;
    }
    Ok(Some(lhp_diubah))
}

/// Ganti ID batang (salah ketik) di pengukuran, batang LHP-nya, dan tabel yang merujuknya. Satu
/// pernyataan: FK `t_scan_log` (NO ACTION) baru diperiksa setelah induk & anak sama-sama pindah.
/// Hanya dipanggil untuk batang AKTIF/VOID, jadi penjualan/bucking/produksi tak perlu diikutkan.
pub(crate) async fn ganti_id_kayu(tx: &mut sqlx::PgConnection, lama: &[String], baru: &str) -> Result<(), ApiError> {
    if lama.iter().all(|l| l == baru) {
        return Ok(());
    }
    let bentrok: Option<(String,)> = sqlx::query_as(
        "SELECT 'LHP (status '||status_baris::text||', barcode '||COALESCE(id_barcode,'-')||')'
           FROM t_lhp_batang WHERE UPPER(id_kayu)=$2 AND NOT id_kayu=ANY($1)
         UNION ALL SELECT 'Pengukuran (barcode '||COALESCE(id_barcode,'-')||')'
           FROM t_lhc_pengukuran WHERE UPPER(id_kayu)=$2 AND NOT id_kayu=ANY($1) LIMIT 1",
    )
    .bind(lama)
    .bind(baru)
    .fetch_optional(&mut *tx)
    .await
    .map_err(db::galat_db)?;
    if let Some((di,)) = bentrok {
        return Err(ApiError::new(StatusCode::CONFLICT, &format!("ID Batang {baru} sudah dipakai di {di}")));
    }
    sqlx::query(
        "WITH l AS (UPDATE t_lhp_batang SET id_kayu=$2, updated_at=NOW() WHERE id_kayu=ANY($1) RETURNING 1),
              s AS (UPDATE t_scan_log SET id_kayu=$2 WHERE id_kayu=ANY($1) RETURNING 1),
              p AS (UPDATE t_lhc_pengukuran SET
                      id_kayu = CASE WHEN id_kayu=ANY($1) THEN $2 ELSE id_kayu END,
                      id_lhp_kayu = CASE WHEN id_lhp_kayu=ANY($1) THEN $2 ELSE id_lhp_kayu END
                    WHERE id_kayu=ANY($1) OR id_lhp_kayu=ANY($1) RETURNING 1),
              b AS (UPDATE t_buku_ukur SET id_batang=$2 WHERE id_batang=ANY($1) RETURNING 1),
              k AS (UPDATE t_klaim_penarikan SET id_kayu=$2 WHERE id_kayu=ANY($1) RETURNING 1),
              sp AS (UPDATE t_lapor_sipashut SET id_kayu=$2 WHERE id_kayu=ANY($1) RETURNING 1)
         SELECT 1",
    )
    .bind(lama)
    .bind(baru)
    .execute(&mut *tx)
    .await
    .map_err(db::galat_db)?;
    Ok(())
}

/// Tulis kolom ukur, hitung ulang volume/vol GR/kelas, salin ke batang LHP. Kembali: jumlah batang LHP.
async fn tulis_ukur(tx: &mut sqlx::PgConnection, id: i32, id_lhp: Option<&str>, mut p: Param, sets: Vec<String>) -> Result<u64, ApiError> {
    let n_id = p.ikat(Some(id.to_string()));
    let sql_upd = format!("UPDATE t_lhc_pengukuran SET {} WHERE id={n_id}::int", sets.join(","));
    let galat = |e: sqlx::Error| db::galat_db(e);
    p.kueri(&sql_upd).execute(&mut *tx).await.map_err(galat)?;
    let kelas = crate::diameter::sql_kelas_expr("diameter_rata_cm");
    sqlx::query(&format!(
        "UPDATE t_lhc_pengukuran SET
            volume_m3 = ROUND(0.7854 * POWER(TRUNC(COALESCE(diameter_rata_cm,0), 2), 2) * COALESCE(panjang_m,0) / 10000, 2),
            vol_gr = ROUND(ROUND(0.7854 * POWER(TRUNC(COALESCE(diameter_rata_cm,0), 2), 2) * COALESCE(panjang_m,0) / 10000, 2)
                           * COALESCE(pct_gr,0) / 100, 2),
            kelompok_diameter = {kelas}
         WHERE id=$1"
    ))
    .bind(id)
    .execute(&mut *tx)
    .await
    .map_err(galat)?;
    let sortimen = crate::diameter::sql_sortimen_expr("p.diameter_rata_cm");
    let lhp_diubah = sqlx::query(&format!(
        "UPDATE t_lhp_batang l SET sortimen = COALESCE(NULLIF({sortimen}, ''), l.sortimen), id_barcode=p.id_barcode, kode_blok=p.kode_blok, petak=p.petak, jenis=p.jenis,
                kelompok_jenis=p.kelompok_jenis,
                no_pohon = CASE WHEN TRIM(p.no_pohon::text) ~ '^-?[0-9]+$' THEN TRIM(p.no_pohon::text)::int END,
                panjang_m=COALESCE(p.panjang_m,0), diameter_pangkal_cm=COALESCE(p.diameter_pangkal_cm,0),
                diameter_ujung_cm=COALESCE(p.diameter_ujung_cm,0), diameter_rata_cm=COALESCE(p.diameter_rata_cm,0),
                volume_m3=p.volume_m3, pct_gr=COALESCE(p.pct_gr,0), vol_gr=COALESCE(p.vol_gr,0),
                kontraktor=p.kontraktor, updated_at=NOW()
         FROM t_lhc_pengukuran p
         WHERE p.id=$1 AND l.id_kayu=$2 AND l.status_baris::text IN ('AKTIF','VOID')"
    ))
    .bind(id)
    .bind(id_lhp)
    .execute(&mut *tx)
    .await
    .map_err(galat)?
    .rows_affected();
    Ok(lhp_diubah)
}

async fn set_tpn(u: AuthUser, State(s): State<AppState>, Badan(d): Badan) -> Hasil {
    u.butuh_role("operator")?;
    // int(x) untuk x yang `str(x).strip().isdigit()`; selain itu diabaikan
    let mut ids: Vec<i64> = Vec::new();
    for v in daftar_item(d.get("ids"))? {
        let t = str_py(&v).trim().to_string();
        if !t.is_empty() && t.chars().all(|c| c.is_ascii_digit()) {
            ids.push(t.parse::<i64>().map_err(|_| galat_500())?);
        }
    }
    let kode = strip_atau_kosong(d.get("kode_tpn"))?;
    let kode = if kode.is_empty() { None } else { Some(kode) };
    if ids.is_empty() {
        return salah("Tidak ada baris yang dipilih");
    }
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    if let Some(k) = &kode {
        let m = db::satu(&mut c, sqlx::query("SELECT kode_tpn FROM m_tpn WHERE kode_tpn=$1").bind(k)).await?;
        if m.is_none() {
            return salah(&format!("TPn '{k}' tidak ada di master"));
        }
    }

    let mut p = Param::default();
    let n_kode = p.ikat(kode.clone());
    let ph: Vec<String> = ids.iter().map(|i| format!("{}::int", p.ikat(Some(i.to_string())))).collect();
    let sql_upd = format!("UPDATE t_lhc_pengukuran SET kode_tpn={n_kode} WHERE id IN ({})", ph.join(","));
    let n = db::jalankan(&mut c, p.kueri(&sql_upd)).await?;
    berhasil(StatusCode::OK, json!({ "ok": true, "diubah": n, "kode_tpn": kode }))
}

/// Pembaca `id_list` yang dipakai cari-bulk dan hapus-bulk, dengan batas 1..=500.
fn id_list_dari(d: &Map<String, Value>) -> Result<Vec<String>, ApiError> {
    let ids = teks_bersih(&daftar_item(d.get("id_list"))?);
    Ok(ids)
}

async fn cari_bulk(_u: AuthUser, State(s): State<AppState>, Badan(d): Badan) -> Hasil {
    let ids = id_list_dari(&d)?;
    if ids.is_empty() {
        return salah("id_list wajib diisi");
    }
    if ids.len() > 500 {
        return salah("Maksimal 500 ID per request");
    }
    let lower: Vec<String> = ids.iter().map(|x| x.to_lowercase()).collect();
    let mut p = Param::default();
    let ph: Vec<String> = lower.iter().map(|x| p.ikat_str(x)).collect();
    let sql_q = format!(
        "SELECT id_kayu, tanggal_pengukuran, kode_blok, petak, jenis, kelompok_jenis, volume_m3,
                kelompok_diameter, status_lhp
         FROM t_lhc_pengukuran
         WHERE LOWER(TRIM(id_kayu)) IN ({})",
        ph.join(",")
    );
    let rows = db::daftar(&s.pool, p.kueri(&sql_q)).await?;
    let ditemukan: std::collections::HashSet<String> = rows
        .as_array()
        .map(|a| {
            a.iter()
                .filter_map(|r| r.get("id_kayu").and_then(Value::as_str).map(|x| x.to_lowercase()))
                .collect()
        })
        .unwrap_or_default();
    let not_found: Vec<&String> = ids.iter().filter(|x| !ditemukan.contains(&x.to_lowercase())).collect();
    berhasil(StatusCode::OK, json!({ "found": rows, "not_found": not_found }))
}

async fn hapus_bulk(u: AuthUser, State(s): State<AppState>, Badan(d): Badan) -> Hasil {
    u.butuh_role("operator")?;
    let ids = id_list_dari(&d)?;
    if ids.is_empty() {
        return salah("id_list wajib diisi");
    }
    if ids.len() > 500 {
        return salah("Maksimal 500 ID per request");
    }
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    let mut p = Param::default();
    let ph: Vec<String> = ids.iter().map(|x| p.ikat_str(&x.to_lowercase())).collect();
    let sql_del = format!("DELETE FROM t_lhc_pengukuran WHERE LOWER(TRIM(id_kayu)) IN ({})", ph.join(","));
    db::jalankan(&mut c, p.kueri(&sql_del)).await?;
    // terhapus = jumlah ID yang dikirim (bukan rowcount), seperti Flask
    berhasil(StatusCode::OK, json!({ "ok": true, "terhapus": ids.len() }))
}

async fn hapus_blok(u: AuthUser, State(s): State<AppState>, Badan(d): Badan) -> Hasil {
    u.butuh_role("admin")?;
    if !benar(d.get("kode_blok")) {
        return salah("kode_blok wajib");
    }
    let blok = str_py(d.get("kode_blok").unwrap());
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    let n = db::satu(
        &mut c,
        sqlx::query("SELECT COUNT(*) AS n FROM t_lhc_pengukuran WHERE kode_blok=$1").bind(&blok),
    )
    .await?
    .and_then(|r| r.get("n").and_then(Value::as_i64))
    .unwrap_or(0);
    db::jalankan(&mut c, sqlx::query("DELETE FROM t_lhc_pengukuran WHERE kode_blok=$1").bind(&blok)).await?;
    berhasil(StatusCode::OK, json!({ "ok": true, "pesan": format!("{n} data dihapus") }))
}

// ── rekap ──────────────────────────────────────────────────

async fn rekap(_u: AuthUser, State(s): State<AppState>, Query(a): Q) -> Hasil {
    let mut p = Param::default();
    let mut w: Vec<String> = Vec::new();
    saring_dasar(&a, &mut p, &mut w);
    saring_status(&a, &mut w);
    let wstr = if w.is_empty() { String::new() } else { format!("WHERE {}", w.join(" AND ")) };
    let w_bulan = if w.is_empty() {
        "WHERE tanggal_pengukuran IS NOT NULL".to_string()
    } else {
        format!("{wstr} AND tanggal_pengukuran IS NOT NULL")
    };

    let sql_summary = format!(
        "SELECT COUNT(*) AS total_batang, COALESCE(SUM(volume_m3),0) AS total_volume,
                COALESCE(AVG(diameter_rata_cm),0) AS avg_diameter,
                COALESCE(AVG(panjang_m),0) AS avg_panjang,
                COUNT(DISTINCT kode_blok) AS jumlah_blok, COUNT(DISTINCT jenis) AS jumlah_jenis,
                COUNT(*) FILTER (WHERE kelompok_jenis='Meranti') AS meranti_batang,
                COALESCE(SUM(volume_m3) FILTER (WHERE kelompok_jenis='Meranti'),0) AS meranti_volume,
                COUNT(*) FILTER (WHERE kelompok_jenis='RC') AS rc_batang,
                COALESCE(SUM(volume_m3) FILTER (WHERE kelompok_jenis='RC'),0) AS rc_volume
         FROM t_lhc_pengukuran {wstr}"
    );
    let sql_kelompok = format!(
        "SELECT kelompok_jenis, COUNT(*) AS batang, COALESCE(SUM(volume_m3),0) AS volume,
                COALESCE(AVG(diameter_rata_cm),0) AS avg_diameter
         FROM t_lhc_pengukuran {wstr}
         GROUP BY kelompok_jenis ORDER BY kelompok_jenis"
    );
    let sql_kel_diam = format!(
        "SELECT kelompok_diameter, COUNT(*) AS batang, COALESCE(SUM(volume_m3),0) AS volume
         FROM t_lhc_pengukuran {wstr}
         GROUP BY kelompok_diameter
         ORDER BY CASE kelompok_diameter
             WHEN '10-19 cm' THEN 1 WHEN '20-29 cm' THEN 2 WHEN '30-39 cm' THEN 3
             WHEN '40-49 cm' THEN 4 WHEN '50-59 cm' THEN 5 WHEN '60 cm Up' THEN 6 ELSE 7 END"
    );
    let sql_blok = format!(
        "SELECT kode_blok, COUNT(*) AS batang, COALESCE(SUM(volume_m3),0) AS volume,
                COUNT(DISTINCT jenis) AS jenis
         FROM t_lhc_pengukuran {wstr} GROUP BY kode_blok ORDER BY batang DESC LIMIT 20"
    );
    let sql_jenis = format!(
        "SELECT jenis, kelompok_jenis, COUNT(*) AS batang, COALESCE(SUM(volume_m3),0) AS volume
         FROM t_lhc_pengukuran {wstr}
         GROUP BY jenis, kelompok_jenis ORDER BY batang DESC LIMIT 15"
    );
    let sql_bulan = format!(
        "SELECT TO_CHAR(tanggal_pengukuran, 'YYYY-MM') AS bulan,
                TO_CHAR(tanggal_pengukuran, 'Mon YYYY') AS bulan_label,
                COUNT(*) AS batang, COALESCE(SUM(volume_m3),0) AS volume
         FROM t_lhc_pengukuran {w_bulan}
         GROUP BY TO_CHAR(tanggal_pengukuran,'YYYY-MM'), TO_CHAR(tanggal_pengukuran,'Mon YYYY')
         ORDER BY bulan DESC"
    );
    let sql_kontraktor = format!(
        "SELECT COALESCE(NULLIF(TRIM(kontraktor),''), '(Tidak dicatat)') AS kontraktor,
                COUNT(*) AS batang, COALESCE(SUM(volume_m3),0) AS volume
         FROM t_lhc_pengukuran {wstr}
         GROUP BY COALESCE(NULLIF(TRIM(kontraktor),''), '(Tidak dicatat)')
         ORDER BY batang DESC"
    );

    // rekap per petak: setiap blok dirinci ke petaknya (petak kosong = '(tanpa petak)')
    let sql_petak = format!(
        "SELECT kode_blok, COALESCE(NULLIF(TRIM(petak),''), '(tanpa petak)') AS petak,
                COUNT(*) AS batang, COALESCE(SUM(volume_m3),0) AS volume,
                COUNT(*) FILTER (WHERE kelompok_jenis='Meranti') AS meranti_batang,
                COUNT(*) FILTER (WHERE kelompok_jenis='RC') AS rc_batang,
                COUNT(DISTINCT jenis) AS jenis
         FROM t_lhc_pengukuran {wstr}
         GROUP BY kode_blok, COALESCE(NULLIF(TRIM(petak),''), '(tanpa petak)')
         ORDER BY kode_blok, petak"
    );

    // satu perjalanan, satu koneksi (dulu try_join paralel menyita seluruh pool)
    let mut h = db::banyak(&s.pool, &[(&sql_summary, &p), (&sql_kelompok, &p), (&sql_kel_diam, &p), (&sql_blok, &p), (&sql_jenis, &p), (&sql_bulan, &p), (&sql_kontraktor, &p), (&sql_petak, &p)]).await?.into_iter();
    let summary = h.next().unwrap_or_default();
    let per_kelompok = db::jadi_daftar(h.next().unwrap_or_default());
    let kel_diam = db::jadi_daftar(h.next().unwrap_or_default());
    let per_blok = db::jadi_daftar(h.next().unwrap_or_default());
    let per_jenis = db::jadi_daftar(h.next().unwrap_or_default());
    let per_bulan = db::jadi_daftar(h.next().unwrap_or_default());
    let per_kontraktor = db::jadi_daftar(h.next().unwrap_or_default());
    let per_petak = db::jadi_daftar(h.next().unwrap_or_default());
    berhasil(
        StatusCode::OK,
        json!({
            "summary": summary.first().cloned().map(Value::Object).unwrap_or(Value::Null),
            "per_kelompok": per_kelompok,
            "kel_diam": kel_diam,
            "per_blok": per_blok,
            "per_jenis": per_jenis,
            "per_bulan": per_bulan,
            "per_kontraktor": per_kontraktor,
            "per_petak": per_petak,
        }),
    )
}

// ── buku ukur (t_buku_ukur) ────────────────────────────────

/// `parse_tgl`: None/kosong → None; angka = serial Excel (bool ikut sebagai 0/1, seperti Python);
/// teks dicoba beberapa format berurutan. Hasil `YYYY-MM-DD` atau None.
pub(crate) fn parse_tgl(v: &Value) -> Option<String> {
    const EPOCH: (i32, u32, u32) = (1899, 12, 30);
    let serial = |hari: f64| -> Option<String> {
        if !hari.is_finite() || hari.abs() > 4_000_000.0 {
            return None;
        }
        let d = NaiveDate::from_ymd_opt(EPOCH.0, EPOCH.1, EPOCH.2)?.checked_add_signed(Duration::days(hari.trunc() as i64))?;
        (1..=9999).contains(&d.year()).then(|| d.format("%Y-%m-%d").to_string())
    };
    match v {
        Value::Null => None,
        Value::String(t) if t.is_empty() => None,
        Value::Bool(b) => serial(if *b { 1.0 } else { 0.0 }),
        Value::Number(n) => serial(n.as_f64()?),
        _ => {
            let t = str_py(v).trim().to_string();
            if t.is_empty() || ["none", "nat", "-", "nan"].contains(&t.to_lowercase().as_str()) {
                return None;
            }
            const FORMAT: [&str; 8] = ["%Y-%m-%d", "%d/%m/%Y", "%d-%m-%Y", "%Y/%m/%d", "%d.%m.%Y", "%m/%d/%Y", "%d %b %Y", "%d %B %Y"];
            FORMAT
                .iter()
                .find_map(|f| NaiveDate::parse_from_str(&t, f).ok())
                .map(|d| d.format("%Y-%m-%d").to_string())
        }
    }
}

/// Kolom teks opsional: `(v or "").strip() or None`.
fn teks_opsi_bu(v: Option<&Value>) -> Result<Option<String>, ApiError> {
    let s = strip_atau_kosong(v)?;
    Ok(if s.is_empty() { None } else { Some(s) })
}

/// `re.sub(r'\.\d+$', '', s)`: buang akhiran potongan `.NN`.
fn buang_akhiran_potongan(s: &str) -> String {
    if let Some(i) = s.rfind('.') {
        let sisa = &s[i + 1..];
        if !sisa.is_empty() && sisa.chars().all(|c| c.is_ascii_digit()) {
            return s[..i].to_string();
        }
    }
    s.to_string()
}

/// Status buku ukur dari LHP pengukuran: `sudah_lhp` bila status_lhp = SUDAH_LHP.
async fn status_bu(c: &mut sqlx::PgConnection, id_batang: &str) -> Result<&'static str, ApiError> {
    let r = db::satu(c, sqlx::query("SELECT status_lhp FROM t_lhc_pengukuran WHERE id_kayu=$1").bind(id_batang)).await?;
    let sudah = r.as_ref().and_then(|m| m.get("status_lhp")).and_then(Value::as_str) == Some("SUDAH_LHP");
    Ok(if sudah { "sudah_lhp" } else { "belum_lhp" })
}

async fn bu_daftar(_u: AuthUser, State(s): State<AppState>, Query(a): Q) -> Hasil {
    let page = arg_int(&a, "page", 1)?.max(1);
    let per_page = arg_int(&a, "per_page", 50)?.clamp(10, 2000);
    let q = arg(&a, "q").trim();
    let status = arg(&a, "status");
    let tgl_dari = arg(&a, "tgl_dari").trim();
    let tgl_sampai = arg(&a, "tgl_sampai").trim();

    let mut p = Param::default();
    let mut w: Vec<String> = Vec::new();
    if !q.is_empty() {
        let n = p.ikat(Some(format!("%{q}%")));
        w.push(format!("(b.id_batang ILIKE {n} OR b.no_buku_ukur ILIKE {n})"));
    }
    if status == "sudah_lhp" {
        w.push("(COALESCE(p.status_lhp, '') = 'SUDAH_LHP' OR EXISTS (SELECT 1 FROM t_lhp_batang l WHERE l.id_kayu = UPPER(b.id_batang) AND l.status_baris <> 'VOID'))".to_string());
    } else if !status.is_empty() {
        w.push("NOT (COALESCE(p.status_lhp, '') = 'SUDAH_LHP' OR EXISTS (SELECT 1 FROM t_lhp_batang l WHERE l.id_kayu = UPPER(b.id_batang) AND l.status_baris <> 'VOID'))".to_string());
    }
    if !tgl_dari.is_empty() {
        w.push(format!("b.tanggal>={}::date", p.ikat_str(tgl_dari)));
    }
    if !tgl_sampai.is_empty() {
        w.push(format!("b.tanggal<={}::date", p.ikat_str(tgl_sampai)));
    }
    let wstr = if w.is_empty() { String::new() } else { format!("WHERE {}", w.join(" AND ")) };
    // DISTINCT ON: satu baris per ID batang (entri terbaru), duplikat input diabaikan
    let base = "FROM t_buku_ukur b LEFT JOIN t_lhc_pengukuran p ON LOWER(p.id_kayu) = LOWER(b.id_batang)";

    let sql_n = format!("SELECT COUNT(DISTINCT LOWER(b.id_batang)) AS n {base} {wstr}");
    let mut p2 = Param(p.0.clone());
    let lim = p2.ikat(Some(per_page.to_string()));
    let off = p2.ikat(Some(((page - 1) * per_page).to_string()));
    let sql_rows = format!(
        "SELECT * FROM (
            SELECT DISTINCT ON (LOWER(b.id_batang))
                   b.id, b.id_batang, b.no_buku_ukur, b.tanggal, b.keterangan, b.created_at,
                   CASE WHEN (COALESCE(p.status_lhp, '') = 'SUDAH_LHP' OR EXISTS (SELECT 1 FROM t_lhp_batang l WHERE l.id_kayu = UPPER(b.id_batang) AND l.status_baris <> 'VOID'))
                        THEN 'sudah_lhp' ELSE 'belum_lhp' END AS status
            {base} {wstr}
            ORDER BY LOWER(b.id_batang), b.id DESC
         ) x
         ORDER BY x.created_at DESC LIMIT {lim}::bigint OFFSET {off}::bigint"
    );
    let (total_rows, rows) = tokio::try_join!(
        db::semua(&s.pool, p.kueri(&sql_n)),
        db::daftar(&s.pool, p2.kueri(&sql_rows))
    )?;
    let total = total_rows.first().and_then(|r| r.get("n")).and_then(Value::as_i64).unwrap_or(0);
    let total_pages = if total > 0 { (total + per_page - 1) / per_page } else { 1 };
    berhasil(
        StatusCode::OK,
        json!({ "data": rows, "total": total, "page": page, "per_page": per_page, "total_pages": total_pages }),
    )
}

async fn bu_rekap(_u: AuthUser, State(s): State<AppState>) -> Hasil {
    let (r, d, lhp) = tokio::try_join!(
        db::semua(
            &s.pool,
            sqlx::query(
                "WITH bu AS (SELECT DISTINCT LOWER(id_batang) AS idb FROM t_buku_ukur)
                 SELECT COUNT(*) AS total,
                        COUNT(*) FILTER (WHERE (COALESCE(p.status_lhp, '') = 'SUDAH_LHP' OR EXISTS (SELECT 1 FROM t_lhp_batang l WHERE l.id_kayu = UPPER(bu.idb) AND l.status_baris <> 'VOID'))) AS sudah_lhp,
                        COUNT(*) FILTER (WHERE NOT (COALESCE(p.status_lhp, '') = 'SUDAH_LHP' OR EXISTS (SELECT 1 FROM t_lhp_batang l WHERE l.id_kayu = UPPER(bu.idb) AND l.status_baris <> 'VOID'))) AS belum_lhp
                 FROM bu LEFT JOIN t_lhc_pengukuran p ON LOWER(p.id_kayu) = bu.idb",
            ),
        ),
        db::semua(
            &s.pool,
            sqlx::query("SELECT COUNT(*) AS baris, COUNT(DISTINCT LOWER(id_batang)) AS unik FROM t_buku_ukur"),
        ),
        db::semua(
            &s.pool,
            sqlx::query("SELECT COUNT(*) AS n FROM t_lhp_batang WHERE status_baris <> 'VOID'"),
        ),
    )?;
    let r = r.first().cloned().unwrap_or_default();
    let d = d.first().cloned().unwrap_or_default();
    let angka = |m: &Map<String, Value>, k: &str| m.get(k).and_then(Value::as_i64).unwrap_or(0);
    let baris = angka(&d, "baris");
    let unik = angka(&d, "unik");
    let total_lhp = lhp.first().map(|m| angka(m, "n")).unwrap_or(0);
    berhasil(
        StatusCode::OK,
        json!({
            "total": angka(&r, "total"),
            "sudah_lhp": angka(&r, "sudah_lhp"),
            "belum_lhp": angka(&r, "belum_lhp"),
            "baris_tersimpan": baris,
            "batang_unik": unik,
            "duplikat": baris - unik,
            "total_lhp": total_lhp,
        }),
    )
}

async fn bu_lookup(_u: AuthUser, State(s): State<AppState>, Badan(d): Badan) -> Hasil {
    let ids = teks_bersih(&daftar_item(d.get("ids"))?);
    if ids.len() > 2000 {
        return salah("Maksimal 2000 ID per pencarian");
    }
    let base: Vec<String> = ids.iter().map(|x| buang_akhiran_potongan(x)).collect();
    // satu kueri untuk seluruh daftar (dulu satu kueri per ID → lambat & kehabisan waktu)
    let rows = db::semua(
        &s.pool,
        sqlx::query(
            "SELECT u.n, p.id_kayu, p.id_barcode, p.jenis, p.kelompok_jenis, p.kode_blok, p.petak,
                    p.volume_m3, p.diameter_rata_cm, p.panjang_m, p.status_lhp, p.tanggal_pengukuran, p.kontraktor
             FROM unnest($1::text[], $2::text[]) WITH ORDINALITY AS u(raw, base, n)
             LEFT JOIN LATERAL (
                 SELECT id_kayu, id_barcode, jenis, kelompok_jenis, kode_blok, petak,
                        ROUND(volume_m3::numeric, 2) AS volume_m3,
                        ROUND(diameter_rata_cm::numeric,2) AS diameter_rata_cm,
                        panjang_m, status_lhp, tanggal_pengukuran, kontraktor
                 FROM t_lhc_pengukuran
                 WHERE id_kayu = u.raw OR id_kayu = u.base OR id_barcode = u.raw OR id_barcode = u.base
                 LIMIT 1
             ) p ON true
             ORDER BY u.n",
        )
        .bind(&ids)
        .bind(&base),
    )
    .await?;
    let hasil: Vec<Value> = ids
        .iter()
        .zip(rows)
        .map(|(raw, mut r)| {
            r.remove("n");
            let ada = r.get("id_kayu").is_some_and(|v| !v.is_null());
            json!({ "id_cari": raw, "ditemukan": ada, "data": if ada { Value::Object(r) } else { Value::Null } })
        })
        .collect();
    berhasil(StatusCode::OK, Value::Array(hasil))
}

/// Rekap per No. Buku Ukur: satu baris per nomor (ID batang ganda dihitung sekali).
async fn bu_rekap_no(_u: AuthUser, State(s): State<AppState>) -> Hasil {
    let rows = db::daftar(
        &s.pool,
        sqlx::query(
            "WITH bu AS (
                 SELECT DISTINCT ON (LOWER(id_batang)) id_batang, no_buku_ukur, tanggal
                 FROM t_buku_ukur ORDER BY LOWER(id_batang), id DESC
             )
             SELECT bu.no_buku_ukur, MIN(bu.tanggal) AS tanggal_awal, MAX(bu.tanggal) AS tanggal_akhir,
                    COUNT(*) AS batang,
                    COUNT(p.id_kayu) AS ada_pengukuran,
                    COUNT(*) FILTER (WHERE (COALESCE(p.status_lhp, '') = 'SUDAH_LHP' OR EXISTS (SELECT 1 FROM t_lhp_batang l WHERE l.id_kayu = UPPER(bu.id_batang) AND l.status_baris <> 'VOID'))) AS sudah_lhp,
                    COUNT(*) FILTER (WHERE NOT (COALESCE(p.status_lhp, '') = 'SUDAH_LHP' OR EXISTS (SELECT 1 FROM t_lhp_batang l WHERE l.id_kayu = UPPER(bu.id_batang) AND l.status_baris <> 'VOID'))) AS belum_lhp,
                    COALESCE(SUM(p.volume_m3), 0) AS volume,
                    COALESCE(SUM(p.volume_m3) FILTER (WHERE p.kelompok_jenis = 'Meranti'), 0) AS volume_meranti,
                    COALESCE(SUM(p.volume_m3) FILTER (WHERE p.kelompok_jenis = 'RC'), 0) AS volume_rc
             FROM bu
             -- join hash sekali (dulu LATERAL LOWER() per baris = seq scan × 10 rb → > 60 dtk di Supabase)
             LEFT JOIN (
                 SELECT DISTINCT ON (LOWER(id_kayu)) LOWER(id_kayu) AS k, id_kayu, status_lhp, volume_m3, kelompok_jenis
                 FROM t_lhc_pengukuran ORDER BY LOWER(id_kayu), id
             ) p ON p.k = LOWER(bu.id_batang)
             GROUP BY bu.no_buku_ukur
             ORDER BY MAX(bu.tanggal) DESC NULLS LAST, bu.no_buku_ukur",
        ),
    )
    .await?;
    berhasil(StatusCode::OK, rows)
}

async fn bu_buat(u: AuthUser, State(s): State<AppState>, Badan(d): Badan) -> Hasil {
    u.butuh_role("operator")?;
    let id_batang = strip_atau_kosong(d.get("id_batang"))?;
    let no = strip_atau_kosong(d.get("no_buku_ukur"))?;
    let tgl_raw = d.get("tanggal").filter(|v| benar(Some(*v))).cloned();
    let keterangan = teks_opsi_bu(d.get("keterangan"))?;
    if id_batang.is_empty() || no.is_empty() {
        return salah("ID Batang dan No Buku Ukur wajib diisi");
    }
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    let ada = db::satu(&mut c, sqlx::query("SELECT 1 FROM t_buku_ukur WHERE LOWER(id_batang)=LOWER($1)").bind(&id_batang)).await?;
    if ada.is_some() {
        return berhasil(StatusCode::CONFLICT, json!({ "error": format!("ID Batang {id_batang} sudah ada di Buku Ukur") }));
    }
    let tanggal = match &tgl_raw {
        Some(v) => match parse_tgl(v) {
            Some(t) => Some(t),
            None => return salah("Format tanggal salah, gunakan YYYY-MM-DD"),
        },
        None => None,
    };
    let status = status_bu(&mut c, &id_batang).await?;
    let insert = sqlx::query(
        "INSERT INTO t_buku_ukur (id_batang, no_buku_ukur, tanggal, status, keterangan)
         VALUES ($1, $2, $3::date, $4, $5) RETURNING *",
    )
    .bind(&id_batang)
    .bind(&no)
    .bind(&tanggal)
    .bind(status)
    .bind(&keterangan)
    .fetch_one(&mut *c)
    .await;
    match insert {
        Ok(row) => berhasil(StatusCode::CREATED, json!({ "ok": true, "data": db::baris_ke_json(&row) })),
        Err(e) => berhasil(StatusCode::BAD_REQUEST, json!({ "error": ramah_sqlx(&e) })),
    }
}

async fn bu_batch(u: AuthUser, State(s): State<AppState>, Badan(d): Badan) -> Hasil {
    u.butuh_role("operator")?;
    let ids = teks_bersih(&daftar_item(d.get("ids"))?);
    let no = strip_atau_kosong(d.get("no_buku_ukur"))?;
    let tgl_raw = d.get("tanggal").filter(|v| benar(Some(*v))).cloned();
    let keterangan = teks_opsi_bu(d.get("keterangan"))?;
    if ids.is_empty() {
        return salah("Minimal 1 ID Batang diperlukan");
    }
    if no.is_empty() {
        return salah("No. Buku Ukur wajib diisi");
    }
    if ids.len() > 2000 {
        return salah("Maksimal 2000 ID per batch");
    }
    let tanggal = match &tgl_raw {
        Some(v) => match parse_tgl(v) {
            Some(t) => Some(t),
            None => return salah("Format tanggal salah, gunakan YYYY-MM-DD"),
        },
        None => None,
    };

    // Satu pernyataan untuk seluruh daftar (dulu 3 kueri per ID: permintaan kehabisan waktu di
    // peramban sementara server terus menyimpan → "gagal" padahal data masuk). 1 batang cukup
    // 1 entri buku ukur; ID yang sudah ada / ganda di daftar dilewati (bukan galat).
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    let hasil = sqlx::query(
        "WITH x AS (SELECT DISTINCT ON (LOWER(i)) i FROM unnest($1::text[]) i ORDER BY LOWER(i))
         INSERT INTO t_buku_ukur (id_batang, no_buku_ukur, tanggal, status, keterangan)
         SELECT x.i, $2, $3::date,
                CASE WHEN EXISTS (SELECT 1 FROM t_lhc_pengukuran p WHERE p.id_kayu = x.i AND p.status_lhp = 'SUDAH_LHP')
                     THEN 'sudah_lhp' ELSE 'belum_lhp' END,
                $4
         FROM x
         WHERE NOT EXISTS (SELECT 1 FROM t_buku_ukur b WHERE LOWER(b.id_batang) = LOWER(x.i))
         ON CONFLICT DO NOTHING
         RETURNING id",
    )
    .bind(&ids)
    .bind(&no)
    .bind(&tanggal)
    .bind(&keterangan)
    .fetch_all(&mut *c)
    .await;
    let inserted = match hasil {
        Ok(r) => r.len(),
        Err(e) => return berhasil(StatusCode::BAD_REQUEST, json!({ "error": ramah_sqlx(&e) })),
    };
    let skipped = ids.len() - inserted;
    let status = if inserted > 0 { StatusCode::CREATED } else { StatusCode::OK };
    berhasil(
        status,
        json!({ "ok": true, "inserted": inserted, "skipped": skipped, "errors": 0, "error_detail": [] }),
    )
}

async fn bu_ubah(u: AuthUser, State(s): State<AppState>, Path(rid): Path<i32>, Badan(d): Badan) -> Hasil {
    u.butuh_role("operator")?;
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    let ada = db::satu(&mut c, sqlx::query("SELECT id FROM t_buku_ukur WHERE id=$1").bind(rid)).await?;
    if ada.is_none() {
        return berhasil(StatusCode::NOT_FOUND, json!({ "error": "Data tidak ditemukan" }));
    }
    let id_batang = strip_atau_kosong(d.get("id_batang"))?;
    let no = strip_atau_kosong(d.get("no_buku_ukur"))?;
    let tgl_raw = d.get("tanggal").filter(|v| benar(Some(*v))).cloned();
    let keterangan = teks_opsi_bu(d.get("keterangan"))?;
    if id_batang.is_empty() || no.is_empty() {
        return salah("ID Batang dan No Buku Ukur wajib diisi");
    }
    // pada ubah, tanggal yang tak terbaca menjadi NULL (tanpa galat), seperti Flask
    let tanggal = tgl_raw.as_ref().and_then(parse_tgl);
    let status = status_bu(&mut c, &id_batang).await?;
    db::jalankan(
        &mut c,
        sqlx::query(
            "UPDATE t_buku_ukur SET id_batang=$1, no_buku_ukur=$2, tanggal=$3::date, status=$4, keterangan=$5 WHERE id=$6",
        )
        .bind(&id_batang)
        .bind(&no)
        .bind(&tanggal)
        .bind(status)
        .bind(&keterangan)
        .bind(rid),
    )
    .await?;
    berhasil(StatusCode::OK, json!({ "ok": true }))
}

async fn bu_hapus(u: AuthUser, State(s): State<AppState>, Path(rid): Path<i32>) -> Hasil {
    u.butuh_role("operator")?;
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    let ada = db::satu(&mut c, sqlx::query("SELECT id FROM t_buku_ukur WHERE id=$1").bind(rid)).await?;
    if ada.is_none() {
        return berhasil(StatusCode::NOT_FOUND, json!({ "error": "Data tidak ditemukan" }));
    }
    db::jalankan(&mut c, sqlx::query("DELETE FROM t_buku_ukur WHERE id=$1").bind(rid)).await?;
    berhasil(StatusCode::OK, json!({ "ok": true }))
}

// ── unduhan Excel ──────────────────────────────────────────

/// `export`: daftar kayu bulat pengukuran (satu sheet), mengikuti filter layar.
async fn export(_u: AuthUser, State(s): State<AppState>, Query(a): Q) -> Result<Response, ApiError> {
    let mut p = Param::default();
    let mut w: Vec<String> = Vec::new();
    saring_dasar(&a, &mut p, &mut w);
    let search = arg(&a, "q").trim();
    if !search.is_empty() {
        let n = p.ikat(Some(format!("%{search}%")));
        w.push(format!("(jenis ILIKE {n} OR petak ILIKE {n} OR id_kayu ILIKE {n} OR kode_blok ILIKE {n})"));
    }
    let wstr = if w.is_empty() { String::new() } else { format!("WHERE {}", w.join(" AND ")) };
    let sql_q = format!(
        "SELECT id_kayu, id_barcode, COALESCE(tanggal_pengukuran::text,'') AS tanggal_pengukuran, kode_blok, petak,
                no_pohon, jenis, kelompok_jenis,
                panjang_m::float8 AS panjang_m, diameter_pangkal_cm::float8 AS diameter_pangkal_cm,
                diameter_ujung_cm::float8 AS diameter_ujung_cm, diameter_rata_cm::float8 AS diameter_rata_cm,
                volume_m3::float8 AS volume_m3, kelompok_diameter, gr::float8 AS gr, pct_gr::float8 AS pct_gr,
                vol_gr::float8 AS vol_gr, kontraktor, kode_tpn, keterangan
         FROM t_lhc_pengukuran {wstr}
         ORDER BY kode_blok, petak, tanggal_pengukuran, id_kayu"
    );
    let rows = db::daftar(&s.pool, p.kueri(&sql_q)).await?;
    let arr: Vec<Map<String, Value>> = rows
        .as_array()
        .map(|a| a.iter().filter_map(|v| v.as_object().cloned()).collect())
        .unwrap_or_default();

    // keterangan filter di kepala lembar (kelompok diameter dan cari tidak ikut dicetak, seperti Flask)
    let tgl_dari = arg(&a, "tgl_dari").trim();
    let tgl_sampai = arg(&a, "tgl_sampai").trim();
    let tpn = arg(&a, "tpn");
    let mut bagian: Vec<String> = Vec::new();
    if !tgl_dari.is_empty() {
        bagian.push(format!("Dari: {tgl_dari}"));
    }
    if !tgl_sampai.is_empty() {
        bagian.push(format!("Sampai: {tgl_sampai}"));
    }
    if !arg(&a, "blok").is_empty() {
        bagian.push(format!("Blok: {}", arg(&a, "blok")));
    }
    if !arg(&a, "kelompok").is_empty() {
        bagian.push(format!("Kelompok: {}", arg(&a, "kelompok")));
    }
    if !arg(&a, "kontraktor").is_empty() {
        bagian.push(format!("Kontraktor: {}", arg(&a, "kontraktor")));
    }
    if !tpn.is_empty() {
        bagian.push(format!("TPn: {}", if tpn == "-" { "belum diisi" } else { tpn }));
    }
    let info = if bagian.is_empty() { "Semua data".to_string() } else { bagian.join("  |  ") };

    let sekarang = crate::db::hari_ini_wita();
    let bytes = crate::laporan_xlsx::pengukuran_xlsx(&arr, &info, &sekarang.format("%d-%m-%Y").to_string()).map_err(|e| {
        eprintln!("Galat Excel pengukuran: {e}");
        galat_500()
    })?;
    let nama = format!("PUHH_Daftar_Kayu_Pengukuran_{}.xlsx", sekarang.format("%Y%m%d"));
    Ok((
        [
            (header::CONTENT_TYPE, crate::laporan_xlsx::MIME_XLSX.to_string()),
            (header::CONTENT_DISPOSITION, crate::industri::cd_lampiran(&nama)),
        ],
        bytes,
    )
        .into_response())
}

/// `template`: templat unggah Data Pengukuran (statis).
async fn templat(_u: AuthUser) -> Result<Response, ApiError> {
    let bytes = crate::templat_xlsx::templat_pengukuran().map_err(|e| {
        eprintln!("Galat templat pengukuran: {e}");
        galat_500()
    })?;
    Ok((
        [
            (header::CONTENT_TYPE, crate::laporan_xlsx::MIME_XLSX.to_string()),
            (header::CONTENT_DISPOSITION, "attachment; filename=PUHH_Template_Pengukuran.xlsx".to_string()),
        ],
        bytes,
    )
        .into_response())
}

/// `parse_tgl` untuk nilai sel Excel/CSV: objek tanggal langsung, angka = serial Excel, teks = format.
pub fn parse_tgl_sel(v: &crate::unggah::Sel) -> Option<String> {
    use crate::unggah::Sel;
    match v {
        Sel::Tgl(d) => Some(d.format("%Y-%m-%d").to_string()),
        Sel::Kosong => None,
        Sel::Teks(x) => parse_tgl(&Value::String(x.clone())),
        Sel::Int(i) => parse_tgl(&Value::from(*i)),
        Sel::Float(f) => serde_json::Number::from_f64(*f).and_then(|n| parse_tgl(&Value::Number(n))),
        Sel::Bool(b) => parse_tgl(&Value::Bool(*b)),
    }
}
