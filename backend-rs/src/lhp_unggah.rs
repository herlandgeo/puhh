//! `POST /api/lhp/upload` — padanan `routes/lhp.py::upload_lhp`: tiga kolom (ID Batang, No. LHP,
//! Tanggal LHP); data lain diambil dari `t_lhc_pengukuran` (status BELUM_LHP).
//! `POST /api/lhp/input-id` — sama, tetapi daftar ID diketik dengan satu No. LHP + tanggal.
//! `POST /api/lhp/cari-bulk` + `DELETE /api/lhp/hapus-bulk` — hapus massal per ID batang.
//!
//! Penulisan = satu transaksi berisi dua kueri untuk seluruh daftar. Dulu 4 kueri per baris
//! tanpa transaksi: permintaan kehabisan waktu di peramban (DB jauh) sementara server terus
//! menulis, jadi layar "gagal" padahal sebagian data masuk.

use crate::auth::AppState;
use crate::db;
use crate::guard::{ApiError, AuthUser};
use crate::industri::{galat, jawab, tgl_iso, Hasil};
use crate::pengukuran::{daftar_item, parse_tgl, teks_bersih};
use crate::py::{galat_500, Badan};
use crate::unggah::{buka_aktif, Sel};
use axum::{
    extract::{DefaultBodyLimit, Multipart, State},
    http::StatusCode,
    routing::{delete, post},
    Router,
};
use chrono::Datelike;
use serde_json::{json, Value};
use sqlx::Row;
use std::collections::{HashMap, HashSet};

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/lhp/upload", post(unggah).layer(DefaultBodyLimit::max(50 * 1024 * 1024)))
        .route("/api/lhp/input-id", post(input_id))
        .route("/api/lhp/cari-bulk", post(cari_bulk))
        .route("/api/lhp/hapus-bulk", delete(hapus_bulk))
}

const MAKS: usize = 5000;

fn alias(k: &str) -> Option<&'static str> {
    Some(match k {
        "id batang" | "id_batang" | "id kayu" => "id_batang",
        "no. lhp" | "no lhp" | "nomor lhp" | "no_lhp" => "no_lhp",
        "tanggal lhp" | "tgl lhp" | "tanggal_lhp" | "tgl" => "tanggal_lhp",
        _ => return None,
    })
}

async fn ambil_berkas(mp: &mut Multipart) -> Result<Option<(String, Vec<u8>)>, ApiError> {
    let mut hasil = None;
    while let Some(f) = mp.next_field().await.map_err(|_| galat_500())? {
        if f.name() == Some("file") && hasil.is_none() {
            let nama = f.file_name().map(String::from).unwrap_or_default();
            let data = f.bytes().await.map_err(|_| galat_500())?;
            if !nama.is_empty() {
                hasil = Some((nama, data.to_vec()));
            }
        }
    }
    Ok(hasil)
}

/// Satu baris masukan: baris Excel (None untuk input ketik), ID batang (huruf besar), No. LHP, tanggal ISO.
pub(crate) struct Item {
    pub(crate) baris: Option<u32>,
    pub(crate) id: String,
    pub(crate) no_lhp: Option<String>,
    pub(crate) tgl: Option<String>,
}

fn galat_item(it: &Item, pesan: &str) -> Value {
    match it.baris {
        Some(b) => json!({ "baris": b, "id_batang": it.id, "error": pesan }),
        None => json!({ "id_batang": it.id, "error": pesan }),
    }
}

/// Periksa lalu tulis semua item dalam satu transaksi. Item bermasalah dilaporkan per baris dan
/// tidak ditulis; item lain tetap masuk. Galat basis data → tidak ada yang tersimpan.
pub(crate) async fn simpan(s: &AppState, u: &AuthUser, items: Vec<Item>) -> Hasil {
    let uid: i32 = u.0.sub.parse().map_err(|_| galat_500())?;
    let mut errors: Vec<Value> = Vec::new();
    let mut skipped = 0i64;

    // ID ganda di masukan: yang pertama dipakai
    let mut dilihat = HashSet::new();
    let mut unik: Vec<Item> = Vec::new();
    for it in items {
        if dilihat.insert(it.id.clone()) {
            unik.push(it);
        } else {
            errors.push(galat_item(&it, "ID Batang ganda di masukan (dilewati)"));
            skipped += 1;
        }
    }
    let ids: Vec<String> = unik.iter().map(|i| i.id.clone()).collect();

    let mut tx = db::transaksi(&s.pool, &u.uid()).await?;
    // klasifikasi seluruh daftar dalam satu kueri
    let cek = sqlx::query(
        "SELECT u.kid,
                EXISTS (SELECT 1 FROM t_lhp_batang l WHERE l.id_kayu = u.kid) AS dup,
                EXISTS (SELECT 1 FROM t_lhc_pengukuran p WHERE p.id_kayu = u.kid AND p.status_lhp = 'BELUM_LHP') AS siap,
                EXISTS (SELECT 1 FROM t_lhc_pengukuran p JOIN t_lhp_batang l ON l.id_barcode = p.id_barcode
                        WHERE p.id_kayu = u.kid AND p.status_lhp = 'BELUM_LHP') AS barcode_dup,
                EXISTS (SELECT 1 FROM t_buku_ukur b WHERE b.id_batang = u.kid OR UPPER(b.id_batang) = u.kid) AS bu
         FROM unnest($1::text[]) AS u(kid)",
    )
    .bind(&ids)
    .fetch_all(&mut *tx)
    .await
    .map_err(db::galat_db)?;
    let status: HashMap<String, (bool, bool, bool, bool)> = cek
        .iter()
        .map(|r| (r.get::<String, _>("kid"), (r.get("dup"), r.get("siap"), r.get("barcode_dup"), r.get("bu"))))
        .collect();

    let (mut k_id, mut k_lhp, mut k_tgl) = (Vec::new(), Vec::new(), Vec::new());
    for it in &unik {
        let (dup, siap, bc, bu) = status.get(&it.id).copied().unwrap_or((false, false, false, false));
        if dup {
            errors.push(galat_item(it, "ID Batang sudah ada di LHP (duplikat tidak diizinkan)"));
            skipped += 1;
        } else if !siap {
            errors.push(galat_item(it, "ID Batang tidak ditemukan di Data Pengukuran atau sudah jadi LHP"));
        } else if bc {
            errors.push(galat_item(it, "ID Barcode batang ini sudah ada di LHP"));
        } else if !bu {
            // dicek di sini supaya satu batang tanpa Buku Ukur tidak menggagalkan seluruh unggahan (trigger trg_lhp_wajib_bu)
            errors.push(galat_item(it, "Belum diinput di Buku Ukur"));
        } else {
            k_id.push(it.id.clone());
            k_lhp.push(it.no_lhp.clone());
            k_tgl.push(it.tgl.clone());
        }
    }

    let mut inserted = 0i64;
    if !k_id.is_empty() {
        let now = chrono::Local::now().naive_local().format("%Y-%m-%d %H:%M:%S%.6f").to_string();
        let tahun = db::hari_ini_wib().year().to_string();
        let sql_tulis = format!(
            "WITH x AS (SELECT * FROM unnest($1::text[], $2::text[], $3::text[]) AS u(kid, nlhp, tglhp)),
             src AS (
                 SELECT DISTINCT ON (p.id_kayu) x.kid, x.nlhp, x.tglhp, p.*
                 FROM x JOIN t_lhc_pengukuran p ON p.id_kayu = x.kid AND p.status_lhp = 'BELUM_LHP'
                 ORDER BY p.id_kayu, p.id
             ),
             ins AS (
                 INSERT INTO t_lhp_batang
                   (id_kayu, id_barcode, tahun_produksi, kode_blok, tpk_hutan, petak, jenis, kelompok_jenis, no_pohon,
                    panjang_m, diameter_pangkal_cm, diameter_ujung_cm, diameter_rata_cm, volume_m3, gr, pct_gr, vol_gr,
                    keterangan, sortimen, kontraktor, no_lhp, tanggal_lhp, status_baris, sumber_pengukuran_id, created_by)
                 SELECT kid, id_barcode, COALESCE(EXTRACT(YEAR FROM tglhp::date)::smallint, $4::smallint), kode_blok, 'TPK-HTN-KM88', petak, jenis, kelompok_jenis,
                        CASE WHEN TRIM(no_pohon::text) ~ '^-?[0-9]+$' THEN TRIM(no_pohon::text)::int END,
                        COALESCE(panjang_m, 0), COALESCE(diameter_pangkal_cm, 0), COALESCE(diameter_ujung_cm, 0),
                        COALESCE(diameter_rata_cm, 0),
                        COALESCE(NULLIF(volume_m3, 0),
                                 ROUND((PI() * POWER(COALESCE(diameter_rata_cm, 0) / 200.0, 2) * COALESCE(panjang_m, 0))::numeric, 2)),
                        0, 0, 0, keterangan, {sortimen}, kontraktor, NULLIF(nlhp, ''), tglhp::date, 'AKTIF', id, $5::int
                 FROM src
                 RETURNING id_kayu, sumber_pengukuran_id
             )
             UPDATE t_lhc_pengukuran p
             SET status_lhp = 'SUDAH_LHP', id_lhp_kayu = ins.id_kayu, tgl_lhp = $6::timestamp, created_by_lhp = $5::int
             FROM ins WHERE p.id = ins.sumber_pengukuran_id
             RETURNING p.id",
            sortimen = crate::diameter::sql_sortimen_expr("COALESCE(diameter_rata_cm, 0)"),
        );
        let tulis = sqlx::query(&sql_tulis)
        .bind(&k_id)
        .bind(&k_lhp)
        .bind(&k_tgl)
        .bind(&tahun)
        .bind(uid.to_string())
        .bind(&now)
        .fetch_all(&mut *tx)
        .await;
        match tulis {
            Ok(r) => inserted = r.len() as i64,
            Err(e) => {
                // seluruh transaksi batal: tidak ada yang setengah tersimpan
                let _ = tx.rollback().await;
                return galat(
                    StatusCode::BAD_REQUEST,
                    &format!("Tidak ada data yang disimpan: {}", crate::galat::ramah_sqlx(&e)),
                );
            }
        }
    }
    tx.commit().await.map_err(db::galat_db)?;

    let ok = inserted > 0;
    let lain = errors.len() as i64 - skipped;
    let mut pesan = format!("{inserted} data baru berhasil diinsert");
    if skipped > 0 {
        pesan.push_str(&format!(", {skipped} ID sudah ada (dilewati)"));
    }
    if lain > 0 {
        pesan.push_str(&format!(", {lain} error lainnya"));
    }
    jawab(
        if ok { StatusCode::CREATED } else { StatusCode::BAD_REQUEST },
        json!({
            "ok": ok, "inserted": inserted, "skipped": skipped, "errors": lain,
            "error_detail": errors.iter().take(200).collect::<Vec<_>>(), "pesan": pesan,
        }),
    )
}

async fn unggah(u: AuthUser, State(s): State<AppState>, mut mp: Multipart) -> Hasil {
    u.butuh_role("operator")?;
    let Some((nama, bytes)) = ambil_berkas(&mut mp).await? else {
        return galat(StatusCode::BAD_REQUEST, "Berkas tidak ditemukan");
    };
    if !(nama.ends_with(".xlsx") || nama.ends_with(".xls")) {
        return galat(StatusCode::BAD_REQUEST, "Hanya berkas .xlsx yang didukung");
    }

    let lembar = match buka_aktif(&bytes) {
        Ok(l) => l,
        Err(e) => return galat(StatusCode::BAD_REQUEST, &format!("Gagal membaca berkas: {e}")),
    };
    let lebar = lembar.max_kolom();
    let tinggi = lembar.max_row.max(1);
    let baris_sel = |r: u32| -> Vec<Sel> { (1..=lebar).map(|c| lembar.sel(r, c)).collect() };
    if tinggi < 2 {
        return galat(StatusCode::BAD_REQUEST, "Berkas kosong atau tidak punya data");
    }

    // header di 10 baris pertama
    let mut peta: HashMap<&'static str, usize> = HashMap::new();
    let mut header_idx: Option<u32> = None;
    for ri in 0..tinggi.min(10) {
        let raw = baris_sel(ri + 1);
        let mut tmp: HashMap<&'static str, usize> = HashMap::new();
        for (ci, c) in raw.iter().enumerate() {
            let h = if c.benar() { c.py_str().trim().to_lowercase() } else { String::new() };
            if let Some(k) = alias(&h) {
                tmp.entry(k).or_insert(ci);
            }
        }
        if tmp.contains_key("id_batang") && tmp.contains_key("no_lhp") {
            peta = tmp;
            header_idx = Some(ri);
            break;
        }
    }
    let Some(header_idx) = header_idx else {
        return galat(
            StatusCode::BAD_REQUEST,
            "Header kolom tidak ditemukan (ID Batang, No. LHP, Tanggal LHP). Gunakan template yang disediakan.",
        );
    };
    let hilang: Vec<&str> = ["id_batang", "no_lhp", "tanggal_lhp"].into_iter().filter(|k| !peta.contains_key(k)).collect();
    if !hilang.is_empty() {
        return galat(StatusCode::BAD_REQUEST, &format!("Kolom tidak ditemukan: {}. Gunakan template yang disediakan.", hilang.join(", ")));
    }

    let mut items = Vec::new();
    for ri in (header_idx + 1)..tinggi {
        let row = baris_sel(ri + 1);
        let sel_id = &row[peta["id_batang"]];
        let id_batang = if sel_id.benar() { sel_id.py_str().trim().to_uppercase() } else { String::new() };
        if id_batang.is_empty() || id_batang == "NONE" {
            continue;
        }
        let sel_lhp = &row[peta["no_lhp"]];
        let no_lhp = if sel_lhp.benar() { sel_lhp.py_str().trim().to_string() } else { String::new() };
        let tgl_raw = &row[peta["tanggal_lhp"]];
        let tgl = if tgl_raw.benar() {
            match tgl_raw {
                Sel::Tgl(t) => Some(t.format("%Y-%m-%d").to_string()),
                x => {
                    let t: String = x.py_str().trim().chars().take(10).collect();
                    tgl_iso(&t)
                        .filter(|_| x.py_str().trim().len() == 10 || x.py_str().trim().len() == 8)
                        .map(|d| d.format("%Y-%m-%d").to_string())
                }
            }
        } else {
            None
        };
        items.push(Item { baris: Some(ri + 1), id: id_batang, no_lhp: (!no_lhp.is_empty()).then_some(no_lhp), tgl });
    }
    if items.is_empty() {
        return galat(StatusCode::BAD_REQUEST, "Tidak ada baris data berisi ID Batang");
    }
    if items.len() > MAKS {
        return galat(StatusCode::BAD_REQUEST, &format!("Maksimal {MAKS} baris per unggahan"));
    }
    simpan(&s, &u, items).await
}

/// `{ids:[…], no_lhp, tanggal_lhp}` — seperti Buku Ukur: daftar ID dengan satu No. LHP + tanggal.
async fn input_id(u: AuthUser, State(s): State<AppState>, Badan(d): Badan) -> Hasil {
    u.butuh_role("operator")?;
    let ids = teks_bersih(&daftar_item(d.get("ids"))?);
    let no_lhp = d.get("no_lhp").and_then(Value::as_str).unwrap_or("").trim().to_string();
    let tgl = d.get("tanggal_lhp").and_then(parse_tgl);
    if ids.is_empty() {
        return galat(StatusCode::BAD_REQUEST, "Minimal 1 ID Batang diperlukan");
    }
    if no_lhp.is_empty() {
        return galat(StatusCode::BAD_REQUEST, "No. LHP wajib diisi");
    }
    let Some(tgl) = tgl else {
        return galat(StatusCode::BAD_REQUEST, "Tanggal LHP wajib diisi (YYYY-MM-DD)");
    };
    if ids.len() > MAKS {
        return galat(StatusCode::BAD_REQUEST, &format!("Maksimal {MAKS} ID per proses"));
    }
    let items = ids
        .into_iter()
        .map(|id| Item { baris: None, id: id.to_uppercase(), no_lhp: Some(no_lhp.clone()), tgl: Some(tgl.clone()) })
        .collect();
    simpan(&s, &u, items).await
}

fn ambil_id_list(d: &serde_json::Map<String, Value>) -> Result<Vec<String>, ApiError> {
    let ids: Vec<String> = teks_bersih(&daftar_item(d.get("id_list"))?).into_iter().map(|x| x.to_uppercase()).collect();
    if ids.is_empty() {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "id_list wajib diisi"));
    }
    if ids.len() > MAKS {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "Maksimal 5000 ID per proses"));
    }
    Ok(ids)
}

/// Batang yang dicari + alasan bila tidak boleh dihapus (terjual/dibucking/afkir, dirujuk scan/PSDH).
const SQL_CEK_HAPUS: &str = "
    SELECT l.id_kayu, l.no_lhp, l.tanggal_lhp, l.kode_blok, l.jenis, l.volume_m3, l.status_baris::text AS status_baris,
           CASE
             WHEN l.status_baris::text NOT IN ('AKTIF', 'VOID') THEN 'Status ' || l.status_baris::text
             WHEN EXISTS (SELECT 1 FROM t_bucking k WHERE k.id_batang_induk = l.id_kayu) THEN 'Sudah ada data bucking'
             WHEN EXISTS (SELECT 1 FROM t_dr_psdh d WHERE d.id_barcode_ref = l.id_barcode) THEN 'Sudah ada data PSDH/DR'
             WHEN EXISTS (SELECT 1 FROM t_scan_log s WHERE s.id_kayu = l.id_kayu) THEN 'Sudah ada riwayat scan QR'
           END AS alasan_tolak
    FROM t_lhp_batang l
    WHERE UPPER(TRIM(l.id_kayu)) = ANY($1::text[])";

async fn cari_bulk(_u: AuthUser, State(s): State<AppState>, Badan(d): Badan) -> Hasil {
    let ids = ambil_id_list(&d)?;
    let rows = db::semua(&s.pool, sqlx::query(SQL_CEK_HAPUS).bind(&ids)).await?;
    let ada: HashSet<String> = rows
        .iter()
        .filter_map(|r| r.get("id_kayu").and_then(Value::as_str).map(|x| x.trim().to_uppercase()))
        .collect();
    let not_found: Vec<&String> = ids.iter().filter(|x| !ada.contains(*x)).collect();
    jawab(StatusCode::OK, json!({ "found": rows, "not_found": not_found }))
}

/// Hapus permanen batang LHP (bukan VOID) supaya ID bisa diinput ulang; pengukuran asalnya
/// dikembalikan ke BELUM_LHP. Batang yang tidak boleh dihapus dilaporkan, tidak disentuh.
async fn hapus_bulk(u: AuthUser, State(s): State<AppState>, Badan(d): Badan) -> Hasil {
    u.butuh_edit()?;
    let ids = ambil_id_list(&d)?;
    let mut tx = db::transaksi(&s.pool, &u.uid()).await?;
    let cek = sqlx::query(&format!("{SQL_CEK_HAPUS} FOR UPDATE OF l"))
        .bind(&ids)
        .fetch_all(&mut *tx)
        .await
        .map_err(db::galat_db)?;
    let (mut boleh, mut ditolak) = (Vec::<String>::new(), Vec::new());
    let mut ketemu = HashSet::new();
    for r in &cek {
        let id: String = r.get("id_kayu");
        ketemu.insert(id.trim().to_uppercase());
        match r.get::<Option<String>, _>("alasan_tolak") {
            None => boleh.push(id),
            Some(a) => ditolak.push(json!({ "id_batang": id, "error": a })),
        }
    }
    if !boleh.is_empty() {
        sqlx::query(
            "WITH del AS (DELETE FROM t_lhp_batang WHERE id_kayu = ANY($1::text[]) RETURNING id_kayu, sumber_pengukuran_id)
             UPDATE t_lhc_pengukuran p SET status_lhp = 'BELUM_LHP', id_lhp_kayu = NULL, tgl_lhp = NULL
             FROM del
             WHERE p.id = del.sumber_pengukuran_id
               AND (p.id_lhp_kayu IS NULL OR p.id_lhp_kayu = del.id_kayu)",
        )
        .bind(&boleh)
        .execute(&mut *tx)
        .await
        .map_err(db::galat_db)?;
    }
    tx.commit().await.map_err(db::galat_db)?;
    let tidak_ada = ids.iter().filter(|x| !ketemu.contains(*x)).count();
    jawab(
        StatusCode::OK,
        json!({ "ok": true, "terhapus": boleh.len(), "ditolak": ditolak, "tidak_ditemukan": tidak_ada }),
    )
}
