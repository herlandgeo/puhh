//! `/api/penjualan/*` (JSON, tulis, unggah, CSV) — padanan `routes/penjualan.py`.
//! Excel ada di `penjualan_xlsx.rs`. Email (SMTP) tetap Flask.
//!
//! `audit()` manual di Flask tidak pernah menulis (json.dumps gagal pada Decimal/date, galatnya
//! ditelan); jejak audit hanya dari trigger DB, jadi Rust tidak menulis audit manual.

use crate::auth::AppState;
use crate::db::{self, Param};
use crate::galat::ramah_sqlx;
use crate::guard::{ApiError, AuthUser};
use crate::industri::{baris, baris1, bulat, galat, jawab, tgl_iso, Baris, Hasil, Q};
use crate::py::{arg, arg_int, benar, float_py, galat_500, int_py, repr_float, sql, str_py, strip_atau_kosong, Badan};
use crate::unggah::{buka_aktif, Sel};
use axum::{
    extract::{DefaultBodyLimit, Multipart, Path, Query, State},
    http::{header, StatusCode},
    response::IntoResponse,
    routing::{get, post},
    Router,
};
use serde_json::{json, Map, Value};

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/penjualan", get(daftar).post(tambah))
        .route("/api/penjualan/stats", get(statistik))
        .route("/api/penjualan/stok-live", get(stok_live))
        .route("/api/penjualan/cek-stok/{id}", get(cek_stok))
        .route("/api/penjualan/cek-stok/lookup", post(cek_stok_banyak))
        .route("/api/penjualan/skshhk", get(daftar_skshhk))
        .route("/api/penjualan/skshhk/{no}", get(detail_skshhk).put(ubah_skshhk))
        .route("/api/penjualan/export", get(ekspor_csv))
        .route("/api/penjualan/rekap", get(rekap))
        .route("/api/penjualan/rekap_skshhk", get(rekap_skshhk))
        .route("/api/penjualan/upload", post(unggah).layer(DefaultBodyLimit::max(50 * 1024 * 1024)))
        // email-status / email-config / email-test / kirim-email: lihat email.rs
        .route("/api/penjualan/{id}", get(detail).put(ubah).delete(batal))
}

// ── pembantu ────────────────────────────────────────────────

pub(crate) const GABUNG_LHP: &str = "FROM t_penjualan p
        LEFT JOIN t_lhp_batang l  ON l.id_kayu=p.id_kayu AND p.is_bucking=FALSE
        LEFT JOIN t_bucking bk    ON bk.id_potongan=p.id_kayu AND p.is_bucking=TRUE
        LEFT JOIN t_lhp_batang lb ON lb.id_kayu=bk.id_batang_induk";

/// Filter tujuan: `tujuan_skshhk` ATAU tujuan/alamat/lokasi bongkar pada BAP yang memuat batangnya.
pub(crate) fn filter_tujuan(p: &mut Param, tujuan: &str) -> String {
    let like = p.ikat_str(&format!("%{tujuan}%"));
    format!(
        "(p.tujuan_skshhk ILIKE {like} OR EXISTS (
            SELECT 1 FROM t_ba_detail d2 JOIN t_berita_acara b2 ON b2.id = d2.id_ba
            WHERE d2.id_kayu = p.id_kayu
              AND (b2.tujuan_pembeli ILIKE {like} OR b2.lokasi_bongkar ILIKE {like} OR b2.alamat_pembeli ILIKE {like})))"
    )
}

fn angka_num(r: &Baris, k: &str) -> f64 {
    match r.get(k) {
        Some(Value::Number(n)) => n.as_f64().unwrap_or(0.0),
        Some(Value::String(s)) => s.parse().unwrap_or(0.0),
        _ => 0.0,
    }
}

// ── daftar ──────────────────────────────────────────────────

async fn daftar(_u: AuthUser, State(s): State<AppState>, Query(a): Q) -> Hasil {
    let page = arg_int(&a, "page", 1)?.max(1);
    let per_page = arg_int(&a, "per_page", 50)?.max(10).min(200);
    let search = arg(&a, "q").trim();
    let (pembeli, tujuan, skshhk) = (arg(&a, "pembeli"), arg(&a, "tujuan"), arg(&a, "skshhk"));
    let (tgl_dari, tgl_ke) = (arg(&a, "tgl_dari"), arg(&a, "tgl_ke"));
    let sort_ok = ["id", "id_kayu", "no_skshhk", "tanggal_skshhk", "pembeli", "volume_jual", "created_at"];
    let sort_by = a.get("sort").map(String::as_str).filter(|x| sort_ok.contains(x)).unwrap_or("tanggal_skshhk");
    let sort_dir = if a.get("dir").map(|d| d.to_lowercase()).unwrap_or_else(|| "desc".into()) == "desc" { "DESC" } else { "ASC" };

    let bangun = |p: &mut Param| -> String {
        let mut w = vec!["1=1".to_string()];
        if !search.is_empty() {
            let like = p.ikat_str(&format!("%{search}%"));
            w.push(format!("(p.id_kayu ILIKE {like} OR p.no_skshhk ILIKE {like} OR p.pembeli ILIKE {like})"));
        }
        if !pembeli.is_empty() {
            w.push(format!("p.pembeli ILIKE {}", p.ikat_str(&format!("%{pembeli}%"))));
        }
        if !tujuan.is_empty() {
            w.push(filter_tujuan(p, tujuan));
        }
        if !skshhk.is_empty() {
            w.push(format!("p.no_skshhk ILIKE {}", p.ikat_str(&format!("%{skshhk}%"))));
        }
        if !tgl_dari.is_empty() {
            w.push(format!("p.tanggal_skshhk>={}::date", p.ikat_str(tgl_dari)));
        }
        if !tgl_ke.is_empty() {
            w.push(format!("p.tanggal_skshhk<={}::date", p.ikat_str(tgl_ke)));
        }
        w.join(" AND ")
    };
    let mut p = Param::default();
    let w = bangun(&mut p);
    let total = baris1(&s, &p, &format!("SELECT COUNT(*) AS n FROM t_penjualan p WHERE {w}"))
        .await?
        .and_then(|r| r.get("n").and_then(Value::as_i64))
        .unwrap_or(0);
    let mut p = Param::default();
    let w = bangun(&mut p);
    let (lim, off) = (p.ikat_str(&per_page.to_string()), p.ikat_str(&((page - 1) * per_page).to_string()));
    let rows = baris(
        &s,
        &p,
        &format!(
            "SELECT p.id,p.id_kayu,p.no_skshhk,p.no_dkb,p.tanggal_skshhk,p.pembeli,p.tujuan_skshhk,p.volume_jual,p.keterangan,
                    p.po_perjanjian,p.created_at,p.is_bucking, bk.id_batang_induk AS id_kayu_bucking,
                    COALESCE(lb.jenis,l.jenis) AS jenis, COALESCE(lb.kelompok_jenis,l.kelompok_jenis) AS kelompok_jenis,
                    COALESCE(lb.kelompok_diameter,l.kelompok_diameter) AS kelompok_diameter,
                    COALESCE(lb.diameter_rata_cm,l.diameter_rata_cm) AS diameter_rata_cm,
                    COALESCE(lb.panjang_m,l.panjang_m) AS panjang_m, COALESCE(lb.kode_blok,l.kode_blok) AS kode_blok
             {GABUNG_LHP} WHERE {w} ORDER BY p.{sort_by} {sort_dir} LIMIT {lim}::bigint OFFSET {off}::bigint"
        ),
    )
    .await?;
    jawab(
        StatusCode::OK,
        json!({ "data": rows, "pagination": {
            "page": page, "per_page": per_page, "total": total,
            "total_pages": if total > 0 { (total + per_page - 1) / per_page } else { 1 } } }),
    )
}

async fn statistik(_u: AuthUser, State(s): State<AppState>) -> Hasil {
    let kosong = Param::default();
    let ringkas = baris1(
        &s,
        &kosong,
        "SELECT COUNT(*) AS total_transaksi, COUNT(DISTINCT no_skshhk) AS total_skshhk, COUNT(DISTINCT pembeli) AS total_pembeli,
                ROUND(SUM(volume_jual)::numeric, 2) AS total_volume, ROUND(AVG(volume_jual)::numeric, 2) AS rata_volume
         FROM t_penjualan",
    )
    .await?;
    let per_pembeli = baris(
        &s,
        &kosong,
        "SELECT p.pembeli, COUNT(*) AS batang, ROUND(SUM(p.volume_jual)::numeric, 2)::float AS volume,
                COUNT(*) FILTER(WHERE l.kelompok_jenis='Meranti') AS meranti_batang,
                ROUND(COALESCE(SUM(p.volume_jual) FILTER(WHERE l.kelompok_jenis='Meranti'),0)::numeric, 2)::float AS meranti_volume,
                COUNT(*) FILTER(WHERE l.kelompok_jenis='RC') AS rc_batang,
                ROUND(COALESCE(SUM(p.volume_jual) FILTER(WHERE l.kelompok_jenis='RC'),0)::numeric, 2)::float AS rc_volume
         FROM t_penjualan p LEFT JOIN t_lhp_batang l ON l.id_kayu=p.id_kayu GROUP BY p.pembeli ORDER BY volume DESC",
    )
    .await?;
    let per_bulan = baris(
        &s,
        &kosong,
        "SELECT TO_CHAR(tanggal_skshhk,'YYYY-MM') AS bulan, COUNT(*) AS batang, ROUND(SUM(volume_jual)::numeric, 2) AS volume,
                COUNT(DISTINCT no_skshhk) AS skshhk
         FROM t_penjualan WHERE tanggal_skshhk IS NOT NULL GROUP BY TO_CHAR(tanggal_skshhk,'YYYY-MM') ORDER BY bulan DESC LIMIT 18",
    )
    .await?;
    let per_jenis = baris(
        &s,
        &kosong,
        "SELECT l.jenis, l.kelompok_jenis, COUNT(*) AS batang, ROUND(SUM(p.volume_jual)::numeric, 2) AS volume
         FROM t_penjualan p JOIN t_lhp_batang l ON l.id_kayu=p.id_kayu GROUP BY l.jenis,l.kelompok_jenis ORDER BY volume DESC LIMIT 20",
    )
    .await?;
    let per_tujuan = baris(
        &s,
        &kosong,
        "SELECT tujuan_skshhk AS tujuan, COUNT(*) AS batang, ROUND(SUM(volume_jual)::numeric, 2)::float AS volume
         FROM t_penjualan WHERE COALESCE(TRIM(tujuan_skshhk),'') <> '' GROUP BY 1 ORDER BY 1",
    )
    .await?;
    jawab(
        StatusCode::OK,
        json!({ "summary": ringkas, "per_pembeli": per_pembeli, "per_bulan": per_bulan, "per_jenis": per_jenis, "per_tujuan": per_tujuan }),
    )
}

async fn stok_live(_u: AuthUser, State(s): State<AppState>) -> Hasil {
    let kosong = Param::default();
    let rows = baris(
        &s,
        &kosong,
        "SELECT kode_blok AS blok,kelompok_jenis,kelompok_diameter, COUNT(*) AS stok_batang, ROUND(SUM(volume_m3)::numeric, 2) AS stok_volume
         FROM t_lhp_batang WHERE status_baris='AKTIF' GROUP BY kode_blok,kelompok_jenis,kelompok_diameter ORDER BY kode_blok,kelompok_jenis",
    )
    .await?;
    let total = baris1(&s, &kosong, "SELECT COUNT(*) AS n, ROUND(SUM(volume_m3)::numeric, 2) AS v FROM t_lhp_batang WHERE status_baris='AKTIF'")
        .await?
        .unwrap_or_default();
    jawab(StatusCode::OK, json!({ "stok": rows, "total_batang": total.get("n"), "total_volume": total.get("v") }))
}

async fn cek_stok(_u: AuthUser, State(s): State<AppState>, Path(id): Path<String>) -> Hasil {
    let id_kayu = id.to_uppercase();
    let mut p = Param::default();
    let i = p.ikat_str(&id_kayu);
    if let Some(batang) = baris1(
        &s,
        &p,
        &format!(
            "SELECT l.id_kayu,l.jenis,l.kelompok_jenis,l.volume_m3,l.diameter_rata_cm,l.panjang_m,l.kode_blok,l.status_baris::text AS status_baris,
                    p.no_skshhk,p.pembeli,p.tanggal_skshhk
             FROM t_lhp_batang l LEFT JOIN t_penjualan p ON p.id_kayu=l.id_kayu AND p.is_bucking=FALSE
             WHERE l.id_kayu={i} OR l.id_barcode={i}"
        ),
    )
    .await?
    {
        let status = batang.get("status_baris").and_then(Value::as_str).unwrap_or("").to_string();
        if status == "DIBUCKING" {
            let mut q = Param::default();
            let k = q.ikat_str(batang.get("id_kayu").and_then(Value::as_str).unwrap_or(""));
            let pots = baris(
                &s,
                &q,
                &format!("SELECT id_potongan, volume_m3 FROM t_bucking WHERE id_batang_induk={k} AND status='AKTIF' ORDER BY no_urut_potongan"),
            )
            .await?;
            let aktif: Vec<Value> =
                pots.iter().map(|x| json!({ "id": x.get("id_potongan"), "vol": angka_num(x, "volume_m3") })).collect();
            return jawab(
                StatusCode::OK,
                json!({ "tersedia": false, "status": "DIBUCKING", "pesan": format!("Di-bucking - {} potongan tersedia", pots.len()),
                        "potongan_aktif": aktif, "batang": batang }),
            );
        }
        let tersedia = status == "AKTIF";
        let pesan = if tersedia { "Tersedia".to_string() } else { format!("Tidak tersedia ({status})") };
        return jawab(StatusCode::OK, json!({ "tersedia": tersedia, "status": status, "pesan": pesan, "batang": batang }));
    }
    let mut p = Param::default();
    let i = p.ikat_str(&id_kayu);
    let Some(pot) = baris1(
        &s,
        &p,
        &format!(
            "SELECT bk.id_potongan AS id_kayu, bk.volume_m3, bk.status::text AS status_baris, bk.diameter_rata_cm, bk.panjang_m,
                    bk.id_batang_induk, lb.jenis, lb.kelompok_jenis, lb.kode_blok, p.no_skshhk, p.pembeli, p.tanggal_skshhk
             FROM t_bucking bk LEFT JOIN t_lhp_batang lb ON lb.id_kayu=bk.id_batang_induk
             LEFT JOIN t_penjualan p ON p.id_kayu=bk.id_potongan AND p.is_bucking=TRUE
             WHERE bk.id_potongan={i} OR bk.id_barcode_potongan={i}"
        ),
    )
    .await?
    else {
        return jawab(StatusCode::NOT_FOUND, json!({ "tersedia": false, "status": "TIDAK_ADA", "pesan": "ID tidak ditemukan" }));
    };
    let status = pot.get("status_baris").and_then(Value::as_str).unwrap_or("").to_string();
    let tersedia = status == "AKTIF";
    let pesan = if tersedia { "Tersedia (potongan bucking)".to_string() } else { format!("Tidak tersedia ({status})") };
    jawab(StatusCode::OK, json!({ "tersedia": tersedia, "status": status, "is_bucking": true, "pesan": pesan, "batang": pot }))
}

/// `POST /api/penjualan/cek-stok/lookup` {ids}: `cek_stok` untuk banyak ID dalam paling banyak 3 kueri
/// (batang, potongan, potongan aktif dari batang DIBUCKING). Bentuk tiap hasil = jawaban `cek_stok`.
async fn cek_stok_banyak(_u: AuthUser, State(s): State<AppState>, Badan(d): Badan) -> Hasil {
    let mut ids: Vec<String> = Vec::new();
    for v in d.get("ids").and_then(Value::as_array).into_iter().flatten() {
        let id = v.as_str().unwrap_or("").trim().to_uppercase();
        if !id.is_empty() && !ids.contains(&id) {
            ids.push(id);
        }
    }
    if ids.is_empty() {
        return jawab(StatusCode::BAD_REQUEST, json!({ "error": "ids wajib diisi" }));
    }
    if ids.len() > 2000 {
        return jawab(StatusCode::BAD_REQUEST, json!({ "error": "Maksimal 2000 ID sekali cek" }));
    }
    let daftar = serde_json::to_string(&ids).map_err(|_| galat_500())?;
    let mut p = Param::default();
    let a = p.ikat_str(&daftar);
    let lhp = baris(
        &s,
        &p,
        &format!(
            "SELECT l.id_kayu, l.id_barcode, l.jenis, l.kelompok_jenis, l.volume_m3, l.diameter_rata_cm, l.panjang_m, l.kode_blok,
                    l.status_baris::text AS status_baris, j.no_skshhk, j.pembeli, j.tanggal_skshhk
             FROM t_lhp_batang l
             LEFT JOIN LATERAL (SELECT no_skshhk, pembeli, tanggal_skshhk FROM t_penjualan p
                                WHERE p.id_kayu=l.id_kayu AND p.is_bucking=FALSE LIMIT 1) j ON TRUE
             WHERE l.id_kayu IN (SELECT jsonb_array_elements_text({a}::jsonb))
                OR l.id_barcode IN (SELECT jsonb_array_elements_text({a}::jsonb))"
        ),
    )
    .await?;
    let mut p = Param::default();
    let a = p.ikat_str(&daftar);
    let pot = baris(
        &s,
        &p,
        &format!(
            "SELECT bk.id_potongan AS id_kayu, bk.id_barcode_potongan AS id_barcode, bk.volume_m3, bk.status::text AS status_baris,
                    bk.diameter_rata_cm, bk.panjang_m, bk.id_batang_induk, lb.jenis, lb.kelompok_jenis, lb.kode_blok,
                    j.no_skshhk, j.pembeli, j.tanggal_skshhk
             FROM t_bucking bk LEFT JOIN t_lhp_batang lb ON lb.id_kayu=bk.id_batang_induk
             LEFT JOIN LATERAL (SELECT no_skshhk, pembeli, tanggal_skshhk FROM t_penjualan p
                                WHERE p.id_kayu=bk.id_potongan AND p.is_bucking=TRUE LIMIT 1) j ON TRUE
             WHERE bk.id_potongan IN (SELECT jsonb_array_elements_text({a}::jsonb))
                OR bk.id_barcode_potongan IN (SELECT jsonb_array_elements_text({a}::jsonb))"
        ),
    )
    .await?;
    let induk: Vec<String> = lhp
        .iter()
        .filter(|r| r.get("status_baris").and_then(Value::as_str) == Some("DIBUCKING"))
        .filter_map(|r| r.get("id_kayu").and_then(Value::as_str).map(String::from))
        .collect();
    let anak = if induk.is_empty() {
        Vec::new()
    } else {
        let mut p = Param::default();
        let a = p.ikat_str(&serde_json::to_string(&induk).map_err(|_| galat_500())?);
        baris(
            &s,
            &p,
            &format!(
                "SELECT id_batang_induk, id_potongan, volume_m3 FROM t_bucking
                 WHERE status='AKTIF' AND id_batang_induk IN (SELECT jsonb_array_elements_text({a}::jsonb))
                 ORDER BY id_batang_induk, no_urut_potongan"
            ),
        )
        .await?
    };
    jawab(StatusCode::OK, json!({ "hasil": susun_cek_stok(&ids, &lhp, &pot, &anak) }))
}

/// Murni: hasil per ID (urutan masukan) dari baris kueri `cek_stok_banyak`. ID persis lebih dulu, lalu barcode.
fn susun_cek_stok(ids: &[String], lhp: &[Baris], pot: &[Baris], anak: &[Baris]) -> Vec<Value> {
    let teks = |r: &Baris, k: &str| r.get(k).and_then(Value::as_str).unwrap_or("").to_string();
    let cari = |rows: &[Baris], id: &str| {
        rows.iter().find(|r| teks(r, "id_kayu") == id).or_else(|| rows.iter().find(|r| teks(r, "id_barcode") == id)).cloned()
    };
    ids.iter()
        .map(|id| {
            if let Some(mut b) = cari(lhp, id) {
                b.remove("id_barcode");
                let status = teks(&b, "status_baris");
                if status == "DIBUCKING" {
                    let k = teks(&b, "id_kayu");
                    let aktif: Vec<Value> = anak
                        .iter()
                        .filter(|x| teks(x, "id_batang_induk") == k)
                        .map(|x| json!({ "id": x.get("id_potongan"), "vol": angka_num(x, "volume_m3") }))
                        .collect();
                    return json!({ "id_kayu": id, "tersedia": false, "status": "DIBUCKING",
                                   "pesan": format!("Di-bucking - {} potongan tersedia", aktif.len()),
                                   "potongan_aktif": aktif, "batang": b });
                }
                let tersedia = status == "AKTIF";
                let pesan = if tersedia { "Tersedia".to_string() } else { format!("Tidak tersedia ({status})") };
                return json!({ "id_kayu": id, "tersedia": tersedia, "status": status, "pesan": pesan, "batang": b });
            }
            if let Some(mut b) = cari(pot, id) {
                b.remove("id_barcode");
                let status = teks(&b, "status_baris");
                let tersedia = status == "AKTIF";
                let pesan = if tersedia { "Tersedia (potongan bucking)".to_string() } else { format!("Tidak tersedia ({status})") };
                return json!({ "id_kayu": id, "tersedia": tersedia, "status": status, "is_bucking": true, "pesan": pesan, "batang": b });
            }
            json!({ "id_kayu": id, "tersedia": false, "status": "TIDAK_ADA", "pesan": "ID tidak ditemukan" })
        })
        .collect()
}

async fn daftar_skshhk(_u: AuthUser, State(s): State<AppState>) -> Hasil {
    let rows = baris(
        &s,
        &Param::default(),
        "SELECT no_skshhk,no_dkb,tanggal_skshhk,pembeli, COUNT(*) AS batang, ROUND(SUM(volume_jual)::numeric, 2) AS volume
         FROM t_penjualan WHERE no_skshhk IS NOT NULL GROUP BY no_skshhk,no_dkb,tanggal_skshhk,pembeli ORDER BY tanggal_skshhk DESC",
    )
    .await?;
    jawab(StatusCode::OK, json!(rows))
}

async fn detail_skshhk(_u: AuthUser, State(s): State<AppState>, Path(no): Path<String>) -> Hasil {
    let mut p = Param::default();
    let n = p.ikat_str(&no);
    let rows = baris(
        &s,
        &p,
        &format!(
            "SELECT p.id,p.id_kayu,p.volume_jual,p.keterangan,l.jenis,l.kelompok_jenis,l.kelompok_diameter,l.diameter_rata_cm,l.panjang_m,
                    COALESCE(l.kode_blok, lb.kode_blok) AS kode_blok,p.pembeli,p.tanggal_skshhk,p.no_dkb,p.po_perjanjian,p.id_customer
             FROM t_penjualan p LEFT JOIN t_lhp_batang l ON l.id_kayu=p.id_kayu AND p.is_bucking=FALSE
             LEFT JOIN t_bucking bk ON bk.id_potongan=p.id_kayu AND p.is_bucking=TRUE
             LEFT JOIN t_lhp_batang lb ON lb.id_kayu=bk.id_batang_induk
             WHERE p.no_skshhk={n} ORDER BY p.id"
        ),
    )
    .await?;
    let Some(pertama) = rows.first() else {
        return galat(StatusCode::NOT_FOUND, "SKSHHK tidak ditemukan");
    };
    let total: f64 = rows.iter().map(|r| angka_num(r, "volume_jual")).sum();
    jawab(
        StatusCode::OK,
        json!({
            "no_skshhk": no, "pembeli": pertama.get("pembeli"), "tanggal": pertama.get("tanggal_skshhk"), "no_dkb": pertama.get("no_dkb"),
            "po_perjanjian": pertama.get("po_perjanjian"), "id_customer": pertama.get("id_customer"),
            "total_batang": rows.len(), "total_volume": bulat(total, 2), "batang": rows,
        }),
    )
}

/// Koreksi kepala penjualan yang salah input (superadmin): No. SKSHHK, No. DKB, tanggal, pembeli, No. PO
/// untuk semua baris SKSHHK atau hanya `ids` (id t_penjualan) yang dipilih. Satu UPDATE; trigger audit mencatat isi lama.
async fn ubah_skshhk(u: AuthUser, State(s): State<AppState>, Path(no): Path<String>, Badan(d): Badan) -> Hasil {
    u.butuh_role("superadmin")?;
    let ids: Vec<String> = match d.get("ids") {
        Some(Value::Array(a)) => a.iter().filter_map(|v| int_py(Some(v))).map(|i| i.to_string()).collect(),
        _ => Vec::new(),
    };
    for (f, lbl) in [("no_skshhk", "No. SKSHHK"), ("tanggal_skshhk", "Tanggal"), ("pembeli", "Pembeli")] {
        if d.contains_key(f) && !benar(d.get(f)) {
            return galat(StatusCode::BAD_REQUEST, &format!("{lbl} tidak boleh kosong"));
        }
    }
    let mut p = Param::default();
    let mut sets: Vec<String> = Vec::new();
    for f in ["no_skshhk", "no_dkb", "tanggal_skshhk", "pembeli", "po_perjanjian"] {
        if let Some(v) = d.get(f) {
            let cast = if f == "tanggal_skshhk" { "::date" } else { "" };
            sets.push(format!("{f}={}{cast}", p.ikat(sql(Some(v)).map(|t| t.trim().to_string()))));
        }
    }
    if d.contains_key("pembeli") || d.contains_key("id_customer") {
        let cust = resolve_customer(&s, &d).await?;
        sets.push(format!("id_customer={}::int", p.ikat(cust.0)));
        sets.push(format!("kode_pembeli={}", p.ikat(cust.1)));
        // tujuan ikut berganti hanya bila pembeli benar-benar berganti: koreksi No. DKB saja tak boleh
        // menghapus "TPK Antara" dari tujuan (BA Stok Opname membaca tujuan). SET membaca nilai lama.
        if let Some(v) = d.get("pembeli") {
            let b = p.ikat(sql(Some(v)).map(|t| t.trim().to_string()));
            sets.push(format!("tujuan_skshhk=CASE WHEN pembeli IS DISTINCT FROM {b} THEN {b} ELSE tujuan_skshhk END"));
        }
    }
    if sets.is_empty() {
        return galat(StatusCode::BAD_REQUEST, "Tidak ada field yang diubah");
    }
    let n = p.ikat_str(&no);
    let pilih = if ids.is_empty() { String::new() } else { format!(" AND id = ANY(string_to_array({}, ',')::int[])", p.ikat_str(&ids.join(","))) };
    let mut tx = db::transaksi(&s.pool, &u.uid()).await?;
    // Pindah ke pembeli non-industri dilarang bila batangnya sudah diolah industri.
    if d.contains_key("pembeli") && !ke_industri(d.get("pembeli")) {
        if let Some(m) = terpakai_industri(&mut tx, Some(&no), &ids).await? {
            return galat(StatusCode::CONFLICT, &m);
        }
    }
    let n_ubah = p
        .kueri(&format!("UPDATE t_penjualan SET {} WHERE no_skshhk={n}{pilih}", sets.join(", ")))
        .execute(&mut *tx)
        .await
        .map_err(db::galat_db)?
        .rows_affected();
    if n_ubah == 0 {
        return galat(StatusCode::NOT_FOUND, "Baris penjualan tidak ditemukan");
    }
    // Nomor SKSHHK berganti: catatan industri yang memakai nomor itu ikut pindah.
    if let Some(baru) = sql(d.get("no_skshhk")).map(|t| t.trim().to_string()).filter(|b| *b != no) {
        sqlx::query(
            "UPDATE t_produksi_bahan b SET no_skshhk = $2 FROM t_penjualan pj
              WHERE b.no_skshhk = $1 AND pj.no_skshhk = $2 AND pj.id_kayu = b.id_kayu
                AND b.is_bucking = COALESCE(pj.is_bucking, FALSE)",
        )
        .bind(&no)
        .bind(&baru)
        .execute(&mut *tx)
        .await
        .map_err(db::galat_db)?;
        // header Daftar Kayu Diterima hanya pindah bila seluruh SKSHHK berganti nomor (dan nomor baru belum punya)
        sqlx::query(
            "UPDATE t_daftar_kayu_terima d SET no_skshhk = $2
              WHERE d.no_skshhk = $1 AND NOT EXISTS (SELECT 1 FROM t_penjualan WHERE no_skshhk = $1)
                AND NOT EXISTS (SELECT 1 FROM t_daftar_kayu_terima x WHERE x.industri_nama = d.industri_nama AND x.no_skshhk = $2)",
        )
        .bind(&no)
        .bind(&baru)
        .execute(&mut *tx)
        .await
        .map_err(db::galat_db)?;
    }
    tx.commit().await.map_err(db::galat_db)?;
    jawab(StatusCode::OK, json!({ "ok": true, "diubah": n_ubah }))
}

/// Nama pembeli = IUI PT. ITCI Kartika Utama (kata kunci yang sama dengan Portal Industri).
fn ke_industri(v: Option<&Value>) -> bool {
    let t = v.and_then(Value::as_str).unwrap_or("").to_lowercase();
    crate::industri::KATA_KUNCI.iter().any(|k| t.contains(k))
}

/// Pesan galat bila ada batang penjualan terpilih (SKSHHK `no` [+ `ids`], atau `ids` saja) yang sudah
/// dikonsumsi produksi Portal Industri: membatalkan/memindah pembelinya membuat stok industri negatif.
async fn terpakai_industri(c: &mut sqlx::PgConnection, no: Option<&str>, ids: &[String]) -> Result<Option<String>, ApiError> {
    let mut p = Param::default();
    let mut w: Vec<String> = Vec::new();
    if let Some(n) = no {
        w.push(format!("pj.no_skshhk={}", p.ikat_str(n)));
    }
    if !ids.is_empty() {
        w.push(format!("pj.id = ANY(string_to_array({}, ',')::int[])", p.ikat_str(&ids.join(","))));
    }
    if w.is_empty() {
        return Ok(None);
    }
    let r = db::semua_di(
        c,
        p.kueri(&format!(
            "SELECT string_agg(DISTINCT pj.id_kayu, ', ') AS k FROM t_penjualan pj
             JOIN t_produksi_bahan pb ON pb.id_kayu = pj.id_kayu AND pb.is_bucking = COALESCE(pj.is_bucking, FALSE)
             WHERE {}",
            w.join(" AND ")
        )),
    )
    .await?;
    Ok(r.first().and_then(|b| b.get("k")).and_then(Value::as_str).map(|k| {
        format!("Batang {k} sudah dipakai produksi industri. Hapus produksi industrinya dulu.")
    }))
}

async fn detail(_u: AuthUser, State(s): State<AppState>, Path(id): Path<i32>) -> Hasil {
    let mut p = Param::default();
    let i = p.ikat_str(&id.to_string());
    match baris1(
        &s,
        &p,
        &format!(
            "SELECT p.*,l.jenis,l.kelompok_jenis,l.kelompok_diameter,l.diameter_rata_cm,l.panjang_m,l.volume_m3,l.kode_blok
             FROM t_penjualan p LEFT JOIN t_lhp_batang l ON l.id_kayu=p.id_kayu WHERE p.id={i}::int"
        ),
    )
    .await?
    {
        Some(r) => jawab(StatusCode::OK, Value::Object(r)),
        None => galat(StatusCode::NOT_FOUND, "Transaksi tidak ditemukan"),
    }
}

// ── rekap ───────────────────────────────────────────────────

async fn rekap(_u: AuthUser, State(s): State<AppState>, Query(a): Q) -> Hasil {
    let (tgl_dari, tgl_ke, pembeli, tujuan, bulan) =
        (arg(&a, "tgl_dari"), arg(&a, "tgl_ke"), arg(&a, "pembeli"), arg(&a, "tujuan"), arg(&a, "bulan"));
    let mut p = Param::default();
    let mut w = vec!["1=1".to_string()];
    if !tgl_dari.is_empty() {
        w.push(format!("p.tanggal_skshhk>={}::date", p.ikat_str(tgl_dari)));
    }
    if !tgl_ke.is_empty() {
        w.push(format!("p.tanggal_skshhk<={}::date", p.ikat_str(tgl_ke)));
    }
    if !pembeli.is_empty() {
        w.push(format!("p.pembeli ILIKE {}", p.ikat_str(&format!("%{pembeli}%"))));
    }
    if !tujuan.is_empty() {
        w.push(filter_tujuan(&mut p, tujuan));
    }
    if !bulan.is_empty() {
        w.push(format!("TO_CHAR(p.tanggal_skshhk,'YYYY-MM')={}", p.ikat_str(bulan)));
    }
    let w = w.join(" AND ");
    let kj = "COALESCE(lb.kelompok_jenis,l.kelompok_jenis)";
    let dm = "COALESCE(lb.diameter_rata_cm, l.diameter_rata_cm)";
    let ringkas = baris1(
        &s,
        &p,
        &format!(
            "SELECT COUNT(*) AS total_transaksi, COUNT(DISTINCT p.no_skshhk) AS total_skshhk, COUNT(DISTINCT p.pembeli) AS total_pembeli,
                    ROUND(COALESCE(SUM(p.volume_jual),0)::numeric, 2) AS total_volume,
                    ROUND(COALESCE(SUM(p.volume_jual) FILTER(WHERE {kj}='Meranti'),0)::numeric, 2) AS meranti_volume,
                    ROUND(COALESCE(SUM(p.volume_jual) FILTER(WHERE {kj}='RC'),0)::numeric, 2) AS rc_volume
             {GABUNG_LHP} WHERE {w}"
        ),
    )
    .await?
    .unwrap_or_default();
    let per_kelompok_diameter = baris(
        &s,
        &p,
        &format!(
            "SELECT {kj} AS kelompok_jenis,
                    CASE WHEN {dm} < 20 THEN '10-19 cm' WHEN {dm} < 30 THEN '20-29 cm' WHEN {dm} < 40 THEN '30-39 cm'
                         WHEN {dm} < 50 THEN '40-49 cm' WHEN {dm} < 60 THEN '50-59 cm' ELSE '60 cm Up' END AS kel_diam,
                    CASE WHEN {dm} < 20 THEN 1 WHEN {dm} < 30 THEN 2 WHEN {dm} < 40 THEN 3 WHEN {dm} < 50 THEN 4
                         WHEN {dm} < 60 THEN 5 ELSE 6 END AS urut_diam,
                    COUNT(*) AS batang, ROUND(COALESCE(SUM(p.volume_jual),0)::numeric, 2) AS volume
             {GABUNG_LHP} WHERE {w} GROUP BY {kj}, kel_diam, urut_diam ORDER BY {kj}, urut_diam"
        ),
    )
    .await?;
    let rincian = |gcol: &str, extra: &str| {
        format!(
            "{extra} COUNT(DISTINCT p.no_skshhk) AS jml_skshhk, COUNT(*) AS batang,
             ROUND(COALESCE(SUM(p.volume_jual),0)::numeric, 2)::float AS volume,
             COUNT(*) FILTER(WHERE {kj}='Meranti') AS meranti_batang,
             ROUND(COALESCE(SUM(p.volume_jual) FILTER(WHERE {kj}='Meranti'),0)::numeric, 2)::float AS meranti_volume,
             COUNT(*) FILTER(WHERE {kj}='RC') AS rc_batang,
             ROUND(COALESCE(SUM(p.volume_jual) FILTER(WHERE {kj}='RC'),0)::numeric, 2)::float AS rc_volume
             {GABUNG_LHP} WHERE {w} GROUP BY {gcol} ORDER BY volume DESC"
        )
    };
    let per_pembeli = baris(&s, &p, &format!("SELECT p.pembeli, {}", rincian("p.pembeli", ""))).await?;
    let per_blok = baris(
        &s,
        &p,
        &format!("SELECT COALESCE(lb.kode_blok, l.kode_blok) AS kode_blok, {}", rincian("COALESCE(lb.kode_blok, l.kode_blok)", "")),
    )
    .await?;
    let per_po = baris(
        &s,
        &p,
        &format!("SELECT COALESCE(NULLIF(p.po_perjanjian,''),'-') AS po_perjanjian, p.pembeli, {}", rincian("p.po_perjanjian, p.pembeli", "")),
    )
    .await?;
    let per_bulan = baris(
        &s,
        &p,
        &format!(
            "SELECT TO_CHAR(p.tanggal_skshhk,'YYYY-MM') AS bulan, COUNT(DISTINCT p.no_skshhk) AS jml_skshhk, COUNT(*) AS batang,
                    ROUND(COALESCE(SUM(p.volume_jual),0)::numeric, 2) AS volume,
                    ROUND(COALESCE(SUM(p.volume_jual) FILTER(WHERE {kj}='Meranti'),0)::numeric, 2) AS meranti_volume,
                    ROUND(COALESCE(SUM(p.volume_jual) FILTER(WHERE {kj}='RC'),0)::numeric, 2) AS rc_volume
             {GABUNG_LHP} WHERE {w} AND p.tanggal_skshhk IS NOT NULL GROUP BY TO_CHAR(p.tanggal_skshhk,'YYYY-MM') ORDER BY bulan DESC"
        ),
    )
    .await?;
    let per_skshhk = baris(
        &s,
        &p,
        &format!(
            "SELECT p.no_skshhk, p.no_dkb, TO_CHAR(p.tanggal_skshhk,'YYYY-MM-DD') AS tanggal_skshhk, p.pembeli, p.po_perjanjian,
                    COUNT(*) AS batang, ROUND(COALESCE(SUM(p.volume_jual),0)::numeric, 2) AS volume,
                    ROUND(COALESCE(SUM(p.volume_jual) FILTER(WHERE {kj}='Meranti'),0)::numeric, 2) AS meranti_volume,
                    ROUND(COALESCE(SUM(p.volume_jual) FILTER(WHERE {kj}='RC'),0)::numeric, 2) AS rc_volume
             {GABUNG_LHP} WHERE {w}
             GROUP BY p.no_skshhk, p.no_dkb, p.tanggal_skshhk, p.pembeli, p.po_perjanjian
             ORDER BY p.tanggal_skshhk DESC, p.no_skshhk"
        ),
    )
    .await?;
    jawab(
        StatusCode::OK,
        json!({
            "summary": ringkas, "per_kelompok_diameter": per_kelompok_diameter, "per_pembeli": per_pembeli, "per_po": per_po,
            "per_blok": per_blok, "per_bulan": per_bulan, "per_skshhk": per_skshhk,
        }),
    )
}

/// `_REKAP_SKSHHK_SQL` dengan `{w}` terisi.
pub(crate) fn sql_rekap_skshhk(w: &str) -> String {
    format!(
        "SELECT TO_CHAR(p.tanggal_skshhk,'YYYY-MM-DD') AS tanggal, p.pembeli AS customer, p.no_skshhk,
                COALESCE(lb.kelompok_jenis, lbb.kelompok_jenis) AS kelompok_jenis,
                COUNT(*) FILTER(WHERE COALESCE(lb.diameter_rata_cm, lbb.diameter_rata_cm) > 19
                                  AND COALESCE(lb.diameter_rata_cm, lbb.diameter_rata_cm) <= 29) AS batang_kbs,
                ROUND(COALESCE(SUM(p.volume_jual) FILTER(
                    WHERE COALESCE(lb.diameter_rata_cm, lbb.diameter_rata_cm) > 19
                      AND COALESCE(lb.diameter_rata_cm, lbb.diameter_rata_cm) <= 29),0)::numeric, 2) AS volume_kbs,
                COUNT(*) FILTER(WHERE COALESCE(lb.diameter_rata_cm, lbb.diameter_rata_cm) > 29) AS batang_kbb,
                ROUND(COALESCE(SUM(p.volume_jual) FILTER(
                    WHERE COALESCE(lb.diameter_rata_cm, lbb.diameter_rata_cm) > 29),0)::numeric, 2) AS volume_kbb,
                COUNT(*) AS total_batang, ROUND(COALESCE(SUM(p.volume_jual),0)::numeric, 2) AS total_volume
         FROM t_penjualan p
         LEFT JOIN t_lhp_batang lb  ON lb.id_kayu=p.id_kayu AND p.is_bucking=FALSE
         LEFT JOIN t_bucking bk     ON bk.id_potongan=p.id_kayu AND p.is_bucking=TRUE
         LEFT JOIN t_lhp_batang lbb ON lbb.id_kayu=bk.id_batang_induk
         WHERE {w}
         GROUP BY p.tanggal_skshhk, p.pembeli, p.no_skshhk, COALESCE(lb.kelompok_jenis, lbb.kelompok_jenis)
         ORDER BY p.tanggal_skshhk, p.no_skshhk, COALESCE(lb.kelompok_jenis, lbb.kelompok_jenis)"
    )
}

/// `_build_rekap_skshhk_where`.
pub(crate) fn where_rekap_skshhk(a: &std::collections::HashMap<String, String>, p: &mut Param) -> String {
    let (bulan, customer, kj) = (arg(a, "bulan").trim(), arg(a, "customer").trim(), arg(a, "kelompok_jenis").trim());
    let mut w = vec!["1=1".to_string()];
    if !bulan.is_empty() {
        w.push(format!("TO_CHAR(p.tanggal_skshhk,'YYYY-MM')={}", p.ikat_str(bulan)));
    }
    if !customer.is_empty() {
        w.push(format!("p.pembeli ILIKE {}", p.ikat_str(&format!("%{customer}%"))));
    }
    if !kj.is_empty() {
        w.push(format!("COALESCE(lb.kelompok_jenis,lbb.kelompok_jenis)={}", p.ikat_str(kj)));
    }
    w.join(" AND ")
}

async fn rekap_skshhk(_u: AuthUser, State(s): State<AppState>, Query(a): Q) -> Hasil {
    let mut p = Param::default();
    let w = where_rekap_skshhk(&a, &mut p);
    let rows = baris(&s, &p, &sql_rekap_skshhk(&w)).await?;
    let (mut bks, mut vks, mut bkb, mut vkb, mut tb, mut tv) = (0i64, 0.0, 0i64, 0.0, 0i64, 0.0);
    for r in &rows {
        bks += r.get("batang_kbs").and_then(Value::as_i64).unwrap_or(0);
        vks += angka_num(r, "volume_kbs");
        bkb += r.get("batang_kbb").and_then(Value::as_i64).unwrap_or(0);
        vkb += angka_num(r, "volume_kbb");
        tb += r.get("total_batang").and_then(Value::as_i64).unwrap_or(0);
        tv += angka_num(r, "total_volume");
    }
    jawab(
        StatusCode::OK,
        json!({ "rows": rows, "totals": {
            "batang_kbs": bks, "volume_kbs": bulat(vks, 2), "batang_kbb": bkb, "volume_kbb": bulat(vkb, 2),
            "total_batang": tb, "total_volume": bulat(tv, 2) } }),
    )
}

// ── CSV ─────────────────────────────────────────────────────

/// Satu bidang `csv.writer` Python (QUOTE_MINIMAL).
pub(crate) fn csv_bidang(v: &str) -> String {
    // teks berawalan = + - @ dijalankan Excel sebagai rumus
    let aman;
    let v = if v.starts_with(['=', '+', '-', '@', '\t', '\r']) && v.parse::<f64>().is_err() {
        aman = format!("'{v}");
        aman.as_str()
    } else {
        v
    };
    if v.contains(',') || v.contains('"') || v.contains('\n') || v.contains('\r') || v.starts_with(' ') && false {
        format!("\"{}\"", v.replace('"', "\"\""))
    } else {
        v.to_string()
    }
}

pub(crate) fn csv_baris(bidang: &[String]) -> String {
    let mut s = bidang.iter().map(|b| csv_bidang(b)).collect::<Vec<_>>().join(",");
    s.push_str("\r\n");
    s
}

fn teks_csv(v: Option<&Value>) -> String {
    match v {
        None | Some(Value::Null) => String::new(),
        Some(Value::String(t)) => t.clone(),
        Some(x) => str_py(x),
    }
}

const KOLOM_CSV: [&str; 18] = ["id", "id_kayu", "no_skshhk", "no_dkb", "tanggal_skshhk", "pembeli", "tujuan_skshhk", "volume_jual", "keterangan", "po_perjanjian", "created_at", "is_bucking", "jenis", "kelompok_jenis", "kelompok_diameter", "diameter_rata_cm", "panjang_m", "kode_blok"];

async fn ekspor_csv(_u: AuthUser, State(s): State<AppState>, Query(a): Q) -> axum::response::Response {
    match ekspor_csv_inti(&s, &a).await {
        Ok(r) => r,
        Err(e) => e.into_response(),
    }
}

async fn ekspor_csv_inti(s: &AppState, a: &std::collections::HashMap<String, String>) -> Result<axum::response::Response, ApiError> {
    let (tgl_dari, tgl_ke, pembeli, tujuan) = (arg(a, "tgl_dari"), arg(a, "tgl_ke"), arg(a, "pembeli"), arg(a, "tujuan"));
    let mut p = Param::default();
    let mut w = vec!["1=1".to_string()];
    if !tgl_dari.is_empty() {
        w.push(format!("p.tanggal_skshhk>={}::date", p.ikat_str(tgl_dari)));
    }
    if !tgl_ke.is_empty() {
        w.push(format!("p.tanggal_skshhk<={}::date", p.ikat_str(tgl_ke)));
    }
    if !pembeli.is_empty() {
        w.push(format!("p.pembeli ILIKE {}", p.ikat_str(&format!("%{pembeli}%"))));
    }
    if !tujuan.is_empty() {
        w.push(filter_tujuan(&mut p, tujuan));
    }
    let sql = format!(
        "SELECT p.id,p.id_kayu,p.no_skshhk,p.no_dkb,p.tanggal_skshhk,p.pembeli,p.tujuan_skshhk,p.volume_jual,p.keterangan,p.po_perjanjian,
                p.created_at,p.is_bucking,l.jenis,l.kelompok_jenis,l.kelompok_diameter,l.diameter_rata_cm,l.panjang_m,l.kode_blok
         FROM t_penjualan p LEFT JOIN t_lhp_batang l ON l.id_kayu=p.id_kayu WHERE {} ORDER BY p.tanggal_skshhk DESC,p.no_skshhk,p.id",
        w.join(" AND ")
    );
    let semua = p.kueri(&sql).fetch_all(&s.pool).await.map_err(db::galat_db)?;
    let mut isi = String::new();
    if !semua.is_empty() {
        let kolom: Vec<String> = KOLOM_CSV.iter().map(|k| k.to_string()).collect();
        isi.push_str(&csv_baris(&kolom));
        for r in &semua {
            let r = db::baris_ke_json_str_py(r);
            let nilai: Vec<String> = kolom
                .iter()
                .map(|k| match r.get(k) {
                    Some(Value::Bool(true)) => "True".to_string(),
                    Some(Value::Bool(false)) => "False".to_string(),
                    v => teks_csv(v),
                })
                .collect();
            isi.push_str(&csv_baris(&nilai));
        }
    }
    let nama = format!("Penjualan_{}.csv", crate::industri::hari_ini().format("%Y-%m-%d"));
    Ok((
        [
            (header::CONTENT_TYPE, "text/csv; charset=utf-8".to_string()),
            (header::CONTENT_DISPOSITION, format!("attachment; filename={nama}")),
        ],
        isi,
    )
        .into_response())
}

// ── tulis ───────────────────────────────────────────────────

/// `resolve_stok`: (record, is_bucking) atau pesan galat.
async fn resolve_stok(s: &AppState, id_kayu: &str) -> Result<Result<(Baris, bool), String>, ApiError> {
    let mut p = Param::default();
    let i = p.ikat_str(id_kayu);
    if let Some(lhp) = baris1(
        s,
        &p,
        &format!("SELECT id_kayu,volume_m3,status_baris::text AS status_baris FROM t_lhp_batang WHERE id_kayu={i} OR id_barcode={i}"),
    )
    .await?
    {
        let status = lhp.get("status_baris").and_then(Value::as_str).unwrap_or("");
        if status != "AKTIF" {
            return Ok(Err(format!("Status batang '{status}'")));
        }
        let mut q = Param::default();
        let k = q.ikat_str(lhp.get("id_kayu").and_then(Value::as_str).unwrap_or(""));
        if baris1(s, &q, &format!("SELECT 1 FROM t_penjualan WHERE id_kayu={k} AND is_bucking=FALSE")).await?.is_some() {
            return Ok(Err("Sudah terjual".into()));
        }
        return Ok(Ok((lhp, false)));
    }
    let mut p = Param::default();
    let i = p.ikat_str(id_kayu);
    if let Some(pot) = baris1(
        s,
        &p,
        &format!(
            "SELECT bk.id_potongan AS id_kayu, bk.volume_m3, bk.status::text AS status_baris FROM t_bucking bk
             WHERE bk.id_potongan={i} OR bk.id_barcode_potongan={i}"
        ),
    )
    .await?
    {
        let status = pot.get("status_baris").and_then(Value::as_str).unwrap_or("");
        if status != "AKTIF" {
            return Ok(Err(format!("Potongan status '{status}'")));
        }
        let mut q = Param::default();
        let k = q.ikat_str(pot.get("id_kayu").and_then(Value::as_str).unwrap_or(""));
        if baris1(s, &q, &format!("SELECT 1 FROM t_penjualan WHERE id_kayu={k} AND is_bucking=TRUE")).await?.is_some() {
            return Ok(Err("Potongan sudah terjual".into()));
        }
        return Ok(Ok((pot, true)));
    }
    Ok(Err("ID tidak ditemukan di LHP maupun Bucking".into()))
}

/// `validasi_jual`.
fn validasi_jual(d: &Map<String, Value>, sebagian: bool) -> Vec<String> {
    let mut errs = Vec::new();
    if !sebagian {
        for (f, lbl) in [("id_kayu", "ID Kayu"), ("no_skshhk", "No. SKSHHK"), ("tanggal_skshhk", "Tanggal"), ("pembeli", "Pembeli")] {
            if !benar(d.get(f)) {
                errs.push(format!("{lbl} wajib diisi"));
            }
        }
    }
    if let Some(v) = d.get("volume_jual").filter(|v| !v.is_null()) {
        match float_py(Some(v)) {
            Some(x) => {
                if !(0.0 < x && x < 1e9) {
                    errs.push("Volume jual harus > 0".into());
                }
            }
            None => errs.push("Volume jual harus angka".into()),
        }
    }
    errs
}

/// `resolve_customer(d)`: (id_customer, kode_customer).
async fn resolve_customer(s: &AppState, d: &Map<String, Value>) -> Result<(Option<String>, Option<String>), ApiError> {
    let cid: Option<i64> = match d.get("id_customer") {
        None | Some(Value::Null) => None,
        Some(Value::String(t)) if t.is_empty() => None,
        v => int_py(v),
    };
    if let Some(cid) = cid.filter(|c| *c != 0) {
        let mut p = Param::default();
        let i = p.ikat_str(&cid.to_string());
        if let Some(r) = baris1(s, &p, &format!("SELECT id, kode_customer FROM m_customer WHERE id={i}::int")).await? {
            return Ok((r.get("id").map(|v| v.to_string()), r.get("kode_customer").and_then(Value::as_str).map(String::from)));
        }
    }
    let nama = strip_atau_kosong(d.get("pembeli"))?;
    if !nama.is_empty() {
        let mut p = Param::default();
        let n = p.ikat_str(&nama);
        let rows = baris(s, &p, &format!("SELECT id, kode_customer FROM m_customer WHERE LOWER(TRIM(nama_customer))=LOWER(TRIM({n})) LIMIT 2")).await?;
        if rows.len() == 1 {
            return Ok((rows[0].get("id").map(|v| v.to_string()), rows[0].get("kode_customer").and_then(Value::as_str).map(String::from)));
        }
    }
    Ok((None, None))
}

/// Penjualan baru tak boleh memakai PO/Kontrak pembeli yang sudah Selesai/Nonaktif. Nomor yang tidak
/// terdaftar di `m_customer_po` (teks lama) dibiarkan; nomor yang juga punya PO Aktif bernomor sama lolos.
async fn po_tidak_aktif(s: &AppState, cust: &(Option<String>, Option<String>), nomor: &[String]) -> Result<Option<String>, ApiError> {
    let Some(cid) = cust.0.as_deref().and_then(|c| c.parse::<i32>().ok()) else { return Ok(None) };
    let nomor: Vec<String> = nomor.iter().map(|n| n.trim().to_lowercase()).filter(|n| !n.is_empty()).collect();
    if nomor.is_empty() {
        return Ok(None);
    }
    let r = db::semua(
        &s.pool,
        sqlx::query(
            "SELECT p.no_po_kontrak, p.status FROM m_customer_po p
              WHERE p.id_customer = $1 AND LOWER(TRIM(p.no_po_kontrak)) = ANY($2) AND p.status <> 'Aktif'
                AND NOT EXISTS (SELECT 1 FROM m_customer_po a WHERE a.id_customer = p.id_customer AND a.status = 'Aktif'
                                AND LOWER(TRIM(a.no_po_kontrak)) = LOWER(TRIM(p.no_po_kontrak)))
              LIMIT 1",
        )
        .bind(cid)
        .bind(nomor),
    )
    .await?;
    Ok(r.first().map(|b| {
        format!("PO/Kontrak {} berstatus {} - pilih kontrak yang masih Aktif.", str_py(&b["no_po_kontrak"]), str_py(&b["status"]))
    }))
}

/// `float(a or b)`: kosong/0 → b; galat konversi → None.
fn float_atau(a: Option<&Value>, b: f64) -> Result<f64, ()> {
    if benar(a) { float_py(a).ok_or(()) } else { Ok(b) }
}

async fn sisip_penjualan(
    tx: &mut sqlx::PgConnection,
    d: &Map<String, Value>,
    id_db: &str,
    vol: f64,
    keterangan: Option<String>,
    is_bck: bool,
    uid: i32,
    cust: &(Option<String>, Option<String>),
    kembali: bool,
) -> Result<Option<Baris>, sqlx::Error> {
    let mut p = Param::default();
    let tujuan = match d.get("tujuan_skshhk") {
        Some(v) => sql(Some(v)),
        None => sql(d.get("pembeli")),
    };
    let v = [
        p.ikat_str(id_db),
        p.ikat(sql(d.get("no_skshhk"))),
        p.ikat(sql(d.get("no_dkb"))),
        p.ikat(sql(d.get("tanggal_skshhk"))),
        p.ikat(sql(d.get("pembeli"))),
        p.ikat(tujuan),
        p.ikat_str(&repr_float(vol)),
        p.ikat(keterangan),
        p.ikat(sql(d.get("po_perjanjian"))),
        p.ikat_str(if is_bck { "true" } else { "false" }),
        p.ikat_str(&uid.to_string()),
        p.ikat(sql(d.get("alat_angkut"))),
        p.ikat(sql(d.get("jenis_kendaraan"))),
        p.ikat(cust.0.clone()),
        p.ikat(cust.1.clone()),
    ];
    let q = format!(
        "INSERT INTO t_penjualan(id_kayu,no_skshhk,no_dkb,tanggal_skshhk,pembeli,tujuan_skshhk,volume_jual,keterangan,po_perjanjian,is_bucking,
                                 created_by,alat_angkut,jenis_kendaraan,id_customer,kode_pembeli)
         VALUES({}, {}, {}, {}::date, {}, {}, {}::numeric, {}, {}, {}::boolean, {}::int, {}, {}, {}::int, {}){}",
        v[0], v[1], v[2], v[3], v[4], v[5], v[6], v[7], v[8], v[9], v[10], v[11], v[12], v[13], v[14],
        if kembali { " RETURNING id,id_kayu,no_skshhk,pembeli,volume_jual,tanggal_skshhk" } else { "" }
    );
    let hasil = if kembali {
        let row = p.kueri(&q).fetch_one(&mut *tx).await?;
        Some(db::baris_ke_json(&row))
    } else {
        p.kueri(&q).execute(&mut *tx).await?;
        None
    };
    let mut pu = Param::default();
    let k = pu.ikat_str(id_db);
    let sql_u = if is_bck {
        format!("UPDATE t_bucking SET status='TERJUAL',updated_at=NOW() WHERE id_potongan={k} AND status='AKTIF'")
    } else {
        format!("UPDATE t_lhp_batang SET status_baris='TERJUAL',updated_at=NOW() WHERE id_kayu={k} AND status_baris='AKTIF'")
    };
    // cek stok terjadi sebelum transaksi: batang bisa dibucking/diafkir di sela-selanya
    if pu.kueri(&sql_u).execute(&mut *tx).await?.rows_affected() != 1 {
        let jenis = if is_bck { "Potongan" } else { "Batang" };
        return Err(sqlx::Error::Protocol(format!("{jenis} {id_db} sudah tidak AKTIF (dijual, dibucking, atau diafkir bersamaan). Muat ulang lalu periksa.")));
    }
    Ok(hasil)
}

/// `resolve_stok` untuk banyak ID dengan DUA kueri (bukan 2–4 per ID): basis data jauh, satu
/// perjalanan 0,5–2,5 dtk. Pesan & urutan pencarian (LHP dulu, lalu potongan) sama dengan `resolve_stok`.
async fn resolve_stok_banyak(s: &AppState, ids: &[String]) -> Result<Vec<Result<(Baris, bool), String>>, ApiError> {
    let daftar = serde_json::to_string(ids).map_err(|_| galat_500())?;
    let mut p = Param::default();
    let a = p.ikat_str(&daftar);
    let lhp = baris(
        s,
        &p,
        &format!(
            "SELECT l.id_kayu, l.id_barcode, l.volume_m3, l.status_baris::text AS status_baris,
                    EXISTS(SELECT 1 FROM t_penjualan j WHERE j.id_kayu=l.id_kayu AND j.is_bucking=FALSE) AS terjual
             FROM t_lhp_batang l
             WHERE l.id_kayu IN (SELECT jsonb_array_elements_text({a}::jsonb))
                OR l.id_barcode IN (SELECT jsonb_array_elements_text({a}::jsonb))"
        ),
    )
    .await?;
    let mut p = Param::default();
    let a = p.ikat_str(&daftar);
    let pot = baris(
        s,
        &p,
        &format!(
            "SELECT bk.id_potongan AS id_kayu, bk.id_barcode_potongan AS id_barcode, bk.volume_m3, bk.status::text AS status_baris,
                    EXISTS(SELECT 1 FROM t_penjualan j WHERE j.id_kayu=bk.id_potongan AND j.is_bucking=TRUE) AS terjual
             FROM t_bucking bk
             WHERE bk.id_potongan IN (SELECT jsonb_array_elements_text({a}::jsonb))
                OR bk.id_barcode_potongan IN (SELECT jsonb_array_elements_text({a}::jsonb))"
        ),
    )
    .await?;
    let teks = |r: &Baris, k: &str| r.get(k).and_then(Value::as_str).unwrap_or("").to_string();
    // ID persis lebih dulu, baru barcode
    let cari = |rows: &[Baris], id: &str| {
        rows.iter().find(|r| teks(r, "id_kayu") == id).or_else(|| rows.iter().find(|r| teks(r, "id_barcode") == id)).cloned()
    };
    let bersih = |mut r: Baris| {
        r.remove("id_barcode");
        r.remove("terjual");
        r
    };
    Ok(ids
        .iter()
        .map(|id| {
            if let Some(r) = cari(&lhp, id) {
                let status = teks(&r, "status_baris");
                if status != "AKTIF" {
                    return Err(format!("Status batang '{status}'"));
                }
                if r.get("terjual").and_then(Value::as_bool).unwrap_or(false) {
                    return Err("Sudah terjual".into());
                }
                return Ok((bersih(r), false));
            }
            if let Some(r) = cari(&pot, id) {
                let status = teks(&r, "status_baris");
                if status != "AKTIF" {
                    return Err(format!("Potongan status '{status}'"));
                }
                if r.get("terjual").and_then(Value::as_bool).unwrap_or(false) {
                    return Err("Potongan sudah terjual".into());
                }
                return Ok((bersih(r), true));
            }
            Err("ID tidak ditemukan di LHP maupun Bucking".into())
        })
        .collect())
}

/// Satu baris siap jual: (indeks, id masukan, id_db, volume, keterangan, is_bucking).
/// (indeks, id ketikan, id_db, volume, keterangan, potongan?, No. PO khusus batang ini)
type Siap = (usize, String, String, f64, Option<String>, bool, Option<String>);

/// Semua baris siap jual dalam SATU pernyataan (INSERT + tandai TERJUAL) di satu transaksi.
/// Galat (mis. indeks unik karena batang dijual orang lain bersamaan) = tidak ada yang tersimpan;
/// pemanggil lalu mengulang per batang supaya hasilnya sama dengan jalur lama.
async fn sisip_banyak(
    s: &AppState,
    u: &AuthUser,
    d: &Map<String, Value>,
    siap: &[Siap],
    uid: i32,
    cust: &(Option<String>, Option<String>),
) -> Result<(), ApiError> {
    let isi: Vec<Value> = siap
        .iter()
        .map(|(_, _, id, vol, ket, bck, po)| json!({ "id_kayu": id, "vol": repr_float(*vol), "ket": ket, "bck": bck, "po": po }))
        .collect();
    let mut p = Param::default();
    let tujuan = match d.get("tujuan_skshhk") {
        Some(v) => sql(Some(v)),
        None => sql(d.get("pembeli")),
    };
    let rec = p.ikat_str(&Value::Array(isi).to_string());
    let v = [
        p.ikat(sql(d.get("no_skshhk"))),
        p.ikat(sql(d.get("no_dkb"))),
        p.ikat(sql(d.get("tanggal_skshhk"))),
        p.ikat(sql(d.get("pembeli"))),
        p.ikat(tujuan),
        p.ikat(sql(d.get("po_perjanjian"))),
        p.ikat_str(&uid.to_string()),
        p.ikat(sql(d.get("alat_angkut"))),
        p.ikat(sql(d.get("jenis_kendaraan"))),
        p.ikat(cust.0.clone()),
        p.ikat(cust.1.clone()),
    ];
    // CTE yang mengubah data selalu dijalankan sekali walau tak dirujuk SELECT akhir
    let q = format!(
        "WITH u AS (SELECT * FROM jsonb_to_recordset({rec}::jsonb) AS x(id_kayu text, vol text, ket text, bck boolean, po text)),
         ins AS (
           INSERT INTO t_penjualan(id_kayu,no_skshhk,no_dkb,tanggal_skshhk,pembeli,tujuan_skshhk,volume_jual,keterangan,po_perjanjian,
                                   is_bucking,created_by,alat_angkut,jenis_kendaraan,id_customer,kode_pembeli)
           SELECT u.id_kayu, {}, {}, {}::date, {}, {}, u.vol::numeric, u.ket, COALESCE(NULLIF(TRIM(u.po),''), {}), u.bck, {}::int, {}, {}, {}::int, {} FROM u
           RETURNING id_kayu, is_bucking),
         b AS (UPDATE t_lhp_batang SET status_baris='TERJUAL',updated_at=NOW()
               WHERE id_kayu IN (SELECT id_kayu FROM ins WHERE NOT is_bucking) AND status_baris='AKTIF' RETURNING 1),
         k AS (UPDATE t_bucking SET status='TERJUAL',updated_at=NOW()
               WHERE id_potongan IN (SELECT id_kayu FROM ins WHERE is_bucking) AND status='AKTIF' RETURNING 1)
         SELECT (SELECT COUNT(*) FROM ins) = (SELECT COUNT(*) FROM b) + (SELECT COUNT(*) FROM k) AS cocok",
        v[0], v[1], v[2], v[3], v[4], v[5], v[6], v[7], v[8], v[9], v[10]
    );
    let mut tx = db::transaksi(&s.pool, &u.uid()).await?;
    let cocok: bool = sqlx::Row::try_get(&p.kueri(&q).fetch_one(&mut *tx).await.map_err(db::galat_db)?, "cocok")
        .map_err(db::galat_db)?;
    if !cocok {
        // ada batang yang berubah status di sela cek & simpan: batalkan, jalur per batang melaporkannya
        return Err(galat_500());
    }
    tx.commit().await.map_err(db::galat_db)
}

fn angka_volume(rec: &Baris) -> f64 {
    angka_num(rec, "volume_m3")
}

/// Volume jual tak boleh melebihi volume batang/potongan asal. Dipakai `tambah` dan `ubah`
/// supaya aturan yang sama berlaku di keduanya. `None` = aman.
fn volume_melebihi(asal: &Baris, minta: f64) -> Option<String> {
    if !asal.get("volume_m3").is_some_and(|x| !x.is_null()) {
        return None;
    }
    let maks = angka_num(asal, "volume_m3");
    (minta > maks + 0.0001).then(|| format!("Volume jual {minta:.4} m³ melebihi volume batang ({maks:.4} m³)."))
}

async fn tambah(u: AuthUser, State(s): State<AppState>, Badan(d): Badan) -> Hasil {
    u.butuh_role("operator")?;
    let uid: i32 = u.0.sub.parse().map_err(|_| galat_500())?;

    if d.contains_key("batang") {
        let batang = match d.get("batang") {
            Some(Value::Array(a)) if !a.is_empty() => a.clone(),
            _ => return galat(StatusCode::BAD_REQUEST, "Field 'batang' harus list non-kosong"),
        };
        for (f, lbl) in [("no_skshhk", "No. SKSHHK"), ("pembeli", "Pembeli"), ("tanggal_skshhk", "Tanggal")] {
            if !benar(d.get(f)) {
                return galat(StatusCode::BAD_REQUEST, &format!("{lbl} wajib diisi"));
            }
        }
        let cust = resolve_customer(&s, &d).await?;
        let mut nomor_po: Vec<String> = batang.iter().filter_map(|b| b.get("po_perjanjian").and_then(|v| sql(Some(v)))).collect();
        nomor_po.extend(sql(d.get("po_perjanjian")));
        if let Some(m) = po_tidak_aktif(&s, &cust, &nomor_po).await? {
            return galat(StatusCode::BAD_REQUEST, &m);
        }
        let (mut inserted, mut errors): (Vec<(usize, String)>, Vec<(usize, Value)>) = (Vec::new(), Vec::new());
        let mut masuk: Vec<(usize, String, &Map<String, Value>)> = Vec::new();
        for (i, item) in batang.iter().enumerate() {
            let Value::Object(item) = item else { return Err(galat_500()) };
            let id_kayu = strip_atau_kosong(item.get("id_kayu"))?.to_uppercase();
            if id_kayu.is_empty() {
                errors.push((i, json!({ "index": i, "error": "id_kayu kosong" })));
                continue;
            }
            masuk.push((i, id_kayu, item));
        }
        let ids: Vec<String> = masuk.iter().map(|(_, id, _)| id.clone()).collect();
        let hasil_stok = resolve_stok_banyak(&s, &ids).await?;
        let mut siap: Vec<Siap> = Vec::new();
        for ((i, id_kayu, item), stok) in masuk.into_iter().zip(hasil_stok) {
            let (rec, is_bck) = match stok {
                Ok(x) => x,
                Err(m) => {
                    errors.push((i, json!({ "index": i, "id_kayu": id_kayu, "error": m })));
                    continue;
                }
            };
            let id_db = rec.get("id_kayu").and_then(Value::as_str).unwrap_or("").to_string();
            let vol = match float_atau(item.get("volume_jual"), angka_volume(&rec)) {
                Ok(v) if !benar(item.get("volume_jual")) || (0.0 < v && v < 1e9) => v,
                x => {
                    let m = if x.is_ok() { "Volume jual harus > 0" } else { "Volume jual harus angka" };
                    errors.push((i, json!({ "index": i, "id_kayu": id_kayu, "error": m })));
                    continue;
                }
            };
            if let Some(m) = volume_melebihi(&rec, vol) {
                errors.push((i, json!({ "index": i, "id_kayu": id_kayu, "error": m })));
                continue;
            }
            let ket = match item.get("keterangan") {
                Some(v) => sql(Some(v)),
                None => Some("Penjualan".to_string()),
            };
            let po = item.get("po_perjanjian").and_then(|v| sql(Some(v))).filter(|t| !t.trim().is_empty());
            siap.push((i, id_kayu, id_db, vol, ket, is_bck, po));
        }
        if !siap.is_empty() {
            if sisip_banyak(&s, &u, &d, &siap, uid, &cust).await.is_ok() {
                inserted.extend(siap.iter().map(|(i, _, id_db, ..)| (*i, id_db.clone())));
            } else {
                // jalur lama per batang: yang bentrok (dijual bersamaan / ID kembar) dilaporkan satu-satu
                for (i, id_kayu, id_db, vol, ket, is_bck, po) in siap {
                    let mut d_item = d.clone();
                    if let Some(po) = po {
                        d_item.insert("po_perjanjian".into(), json!(po));
                    }
                    let mut tx = db::transaksi(&s.pool, &u.uid()).await?;
                    match sisip_penjualan(&mut tx, &d_item, &id_db, vol, ket, is_bck, uid, &cust, false).await {
                        Ok(_) => {
                            tx.commit().await.map_err(db::galat_db)?;
                            inserted.push((i, id_db));
                        }
                        Err(e) => errors.push((i, json!({ "index": i, "id_kayu": id_kayu, "error": ramah_sqlx(&e) }))),
                    }
                }
            }
        }
        inserted.sort_by_key(|x| x.0);
        errors.sort_by_key(|x| x.0);
        let inserted: Vec<String> = inserted.into_iter().map(|x| x.1).collect();
        let errors: Vec<Value> = errors.into_iter().map(|x| x.1).collect();
        let ok = errors.is_empty();
        let n = inserted.len();
        return jawab(
            if n > 0 { StatusCode::CREATED } else { StatusCode::BAD_REQUEST },
            json!({
                "ok": ok, "inserted": n, "errors": errors.len(), "inserted_ids": inserted,
                "error_detail": errors.iter().take(10).collect::<Vec<_>>(), "no_skshhk": d.get("no_skshhk"),
            }),
        );
    }

    let errs = validasi_jual(&d, false);
    if !errs.is_empty() {
        return jawab(StatusCode::BAD_REQUEST, json!({ "error": "Validasi gagal", "detail": errs }));
    }
    let id_kayu = match d.get("id_kayu") {
        Some(Value::String(t)) => t.trim().to_uppercase(),
        _ => return Err(galat_500()),
    };
    let (rec, is_bck) = match resolve_stok(&s, &id_kayu).await? {
        Ok(x) => x,
        Err(m) => return galat(StatusCode::BAD_REQUEST, &m),
    };
    let id_db = rec.get("id_kayu").and_then(Value::as_str).unwrap_or("").to_string();
    let vol = float_atau(d.get("volume_jual"), angka_volume(&rec)).map_err(|_| galat_500())?;
    if let Some(m) = volume_melebihi(&rec, vol) {
        return galat(StatusCode::BAD_REQUEST, &m);
    }
    let cust = resolve_customer(&s, &d).await?;
    if let Some(m) = po_tidak_aktif(&s, &cust, &sql(d.get("po_perjanjian")).into_iter().collect::<Vec<_>>()).await? {
        return galat(StatusCode::BAD_REQUEST, &m);
    }
    let ket = match d.get("keterangan") {
        Some(v) => sql(Some(v)),
        None => Some("Penjualan".to_string()),
    };
    let mut tx = db::transaksi(&s.pool, &u.uid()).await?;
    let hasil = match sisip_penjualan(&mut tx, &d, &id_db, vol, ket, is_bck, uid, &cust, true).await {
        Ok(h) => h,
        // status batang berubah di sela cek & simpan (dibucking/diafkir/dijual orang lain): 400 berpesan
        Err(e @ sqlx::Error::Protocol(_)) => return galat(StatusCode::BAD_REQUEST, &ramah_sqlx(&e)),
        Err(e) => return Err(db::galat_db(e)),
    };
    tx.commit().await.map_err(db::galat_db)?;
    jawab(StatusCode::CREATED, json!({ "ok": true, "transaksi": hasil }))
}

async fn ubah(u: AuthUser, State(s): State<AppState>, Path(id): Path<i32>, Badan(d): Badan) -> Hasil {
    u.butuh_edit()?;
    let mut p = Param::default();
    let i = p.ikat_str(&id.to_string());
    let Some(existing) = baris1(&s, &p, &format!("SELECT * FROM t_penjualan WHERE id={i}::int")).await? else {
        return galat(StatusCode::NOT_FOUND, "Tidak ditemukan");
    };
    let errs = validasi_jual(&d, true);
    if !errs.is_empty() {
        return jawab(StatusCode::BAD_REQUEST, json!({ "error": "Validasi gagal", "detail": errs }));
    }
    if let Some(v) = d.get("volume_jual").filter(|v| !v.is_null()) {
        let kayu = existing.get("id_kayu").and_then(Value::as_str).unwrap_or("");
        let mut q = Param::default();
        let k = q.ikat_str(kayu);
        let asal = if existing.get("is_bucking").and_then(Value::as_bool).unwrap_or(false) {
            baris1(&s, &q, &format!("SELECT volume_m3 FROM t_bucking WHERE id_potongan={k}")).await?
        } else {
            baris1(&s, &q, &format!("SELECT volume_m3 FROM t_lhp_batang WHERE id_kayu={k}")).await?
        };
        if let Some(m) = asal.and_then(|a| volume_melebihi(&a, float_py(Some(v)).unwrap_or(0.0))) {
            return galat(StatusCode::BAD_REQUEST, &m);
        }
    }
    let mut p = Param::default();
    let mut sets: Vec<String> = Vec::new();
    for f in ["no_skshhk", "no_dkb", "tanggal_skshhk", "pembeli", "tujuan_skshhk", "volume_jual", "keterangan", "po_perjanjian"] {
        if let Some(v) = d.get(f) {
            let cast = match f {
                "tanggal_skshhk" => "::date",
                "volume_jual" => "::numeric",
                _ => "",
            };
            sets.push(format!("{f}={}{cast}", p.ikat(sql(Some(v)))));
        }
    }
    if d.contains_key("pembeli") || d.contains_key("id_customer") {
        let mut tmp = Map::new();
        tmp.insert("id_customer".into(), d.get("id_customer").cloned().unwrap_or(Value::Null));
        let pembeli = if benar(d.get("pembeli")) { d.get("pembeli").cloned() } else { existing.get("pembeli").cloned() };
        tmp.insert("pembeli".into(), pembeli.unwrap_or(Value::Null));
        let (cid, kode) = resolve_customer(&s, &tmp).await?;
        sets.push(format!("id_customer={}::int", p.ikat(cid)));
        sets.push(format!("kode_pembeli={}", p.ikat(kode)));
    }
    if sets.is_empty() {
        return galat(StatusCode::BAD_REQUEST, "Tidak ada field yang diubah");
    }
    let w = p.ikat_str(&id.to_string());
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    if d.contains_key("pembeli") && benar(d.get("pembeli")) && !ke_industri(d.get("pembeli")) {
        if let Some(m) = terpakai_industri(&mut c, None, &[id.to_string()]).await? {
            return galat(StatusCode::CONFLICT, &m);
        }
    }
    db::jalankan(&mut c, p.kueri(&format!("UPDATE t_penjualan SET {} WHERE id={w}::int", sets.join(", ")))).await?;
    let mut q = Param::default();
    let i = q.ikat_str(&id.to_string());
    let updated = baris1(&s, &q, &format!("SELECT * FROM t_penjualan WHERE id={i}::int")).await?;
    jawab(StatusCode::OK, json!({ "ok": true, "transaksi": updated }))
}

async fn batal(u: AuthUser, State(s): State<AppState>, Path(id): Path<i32>, _: Badan) -> Hasil {
    u.butuh_edit()?;
    let mut p = Param::default();
    let i = p.ikat_str(&id.to_string());
    let Some(existing) = baris1(&s, &p, &format!("SELECT * FROM t_penjualan WHERE id={i}::int")).await? else {
        return galat(StatusCode::NOT_FOUND, "Tidak ditemukan");
    };
    let kayu = existing.get("id_kayu").and_then(Value::as_str).unwrap_or("").to_string();
    let mut tx = db::transaksi(&s.pool, &u.uid()).await?;
    if let Some(m) = terpakai_industri(&mut tx, None, &[id.to_string()]).await? {
        return galat(StatusCode::CONFLICT, &m);
    }
    let mut p = Param::default();
    let i = p.ikat_str(&id.to_string());
    db::jalankan(&mut tx, p.kueri(&format!("DELETE FROM t_penjualan WHERE id={i}::int"))).await?;
    if existing.get("is_bucking").and_then(Value::as_bool).unwrap_or(false) {
        let mut q = Param::default();
        let k = q.ikat_str(&kayu);
        db::jalankan(&mut tx, q.kueri(&format!("UPDATE t_bucking SET status='AKTIF',updated_at=NOW() WHERE id_potongan={k}"))).await?;
    } else {
        let mut q = Param::default();
        let (k, j) = (q.ikat_str(&kayu), q.ikat_str(&id.to_string()));
        let ada = db::semua_di(&mut tx, q.kueri(&format!("SELECT 1 FROM t_penjualan WHERE id_kayu={k} AND is_bucking=FALSE AND id!={j}::int"))).await?;
        if ada.is_empty() {
            let mut q = Param::default();
            let k = q.ikat_str(&kayu);
            db::jalankan(&mut tx, q.kueri(&format!("UPDATE t_lhp_batang SET status_baris='AKTIF',updated_at=NOW() WHERE id_kayu={k}"))).await?;
        }
    }
    tx.commit().await.map_err(db::galat_db)?;
    jawab(StatusCode::OK, json!({ "ok": true, "pesan": format!("Transaksi dibatalkan, batang {kayu} kembali ke stok") }))
}

// ── unggah Excel ────────────────────────────────────────────

fn alias_header(h: &str) -> Option<&'static str> {
    Some(match h {
        "id batang" | "id_batang" | "id kayu" | "id_kayu" => "id_kayu",
        "no. skshhk" | "no skshhk" | "no_skshhk" | "skshhk" => "no_skshhk",
        "no. dkb" | "no dkb" | "no_dkb" | "dkb" => "no_dkb",
        "tanggal (yyyy-mm-dd)" | "tanggal (dd/mm/yyyy)" | "tanggal" | "tgl" | "tanggal_skshhk" | "tanggal skshhk" | "tgl skshhk"
        | "tgl. skshhk" | "tanggal jual" | "tgl jual" | "tgl. jual" | "date" | "tanggal transaksi" | "tgl transaksi" => "tanggal",
        "pembeli" => "pembeli",
        "tujuan skshhk" | "tujuan_skshhk" | "tujuan" => "tujuan",
        "no. po/perjanjian" | "no po" | "po_perjanjian" | "no_po" | "po" => "po",
        _ => return None,
    })
}

/// Parse tanggal sel unggah penjualan (DD/MM/YYYY, YYYY-MM-DD, atau tanggal Excel).
fn parse_tgl_unggah(raw: &Sel) -> Option<String> {
    if !raw.benar() {
        return None;
    }
    if let Sel::Tgl(t) = raw {
        return Some(t.format("%Y-%m-%d").to_string());
    }
    let s = raw.py_str().trim().to_string();
    if s.contains('/') {
        let bagian: Vec<&str> = s.split('/').collect();
        if bagian.len() == 3 && bagian[2].chars().count() == 4 {
            let (h, b, t): (u32, u32, i32) = (bagian[0].parse().ok()?, bagian[1].parse().ok()?, bagian[2].parse().ok()?);
            return chrono::NaiveDate::from_ymd_opt(t, b, h).map(|d| d.format("%Y-%m-%d").to_string());
        }
    }
    let potong: String = s.chars().take(10).collect();
    tgl_iso(&potong).map(|d| d.format("%Y-%m-%d").to_string())
}

async fn unggah(u: AuthUser, State(s): State<AppState>, mut mp: Multipart) -> Hasil {
    u.butuh_role("operator")?;
    let uid: i32 = u.0.sub.parse().map_err(|_| galat_500())?;
    let mut berkas: Option<(String, Vec<u8>)> = None;
    while let Some(f) = mp.next_field().await.map_err(|_| galat_500())? {
        if f.name() == Some("file") && berkas.is_none() {
            let nama = f.file_name().map(String::from).unwrap_or_default();
            let data = f.bytes().await.map_err(|_| galat_500())?;
            if !nama.is_empty() {
                berkas = Some((nama, data.to_vec()));
            }
        }
    }
    let Some((nama, bytes)) = berkas else {
        return galat(StatusCode::BAD_REQUEST, "Berkas tidak ditemukan");
    };
    if !(nama.ends_with(".xlsx") || nama.ends_with(".xls")) {
        return galat(StatusCode::BAD_REQUEST, "Hanya berkas .xlsx yang didukung");
    }
    let lembar = match buka_aktif(&bytes) {
        Ok(l) => l,
        Err(_) => return galat(StatusCode::BAD_REQUEST, &format!("Gagal membaca berkas. {}", crate::galat::GENERIK)),
    };
    let lebar = lembar.max_kolom();
    let tinggi = lembar.max_row.max(1);
    let baris_sel = |r: u32| -> Vec<Sel> { (1..=lebar).map(|c| lembar.sel(r, c)).collect() };

    let mut col_map: Vec<(&'static str, usize)> = Vec::new();
    let mut header_idx: Option<u32> = None;
    for ri in 0..tinggi.min(10) {
        let raw = baris_sel(ri + 1);
        let mut tmp: Vec<(&'static str, usize)> = Vec::new();
        for (ci, c) in raw.iter().enumerate() {
            let h = if c.benar() { c.py_str().trim().to_lowercase() } else { String::new() };
            if let Some(k) = alias_header(&h) {
                if !tmp.iter().any(|(x, _)| *x == k) {
                    tmp.push((k, ci));
                }
            }
        }
        let ada = |k: &str| tmp.iter().any(|(x, _)| *x == k);
        if ada("id_kayu") && ada("no_skshhk") && ada("pembeli") {
            col_map = tmp;
            header_idx = Some(ri);
            break;
        }
    }
    let Some(header_idx) = header_idx else {
        return galat(StatusCode::BAD_REQUEST, "Header tidak ditemukan. Kolom wajib: ID Batang, No.SKSHHK, Tanggal, Pembeli");
    };
    let kol = |k: &str| col_map.iter().find(|(x, _)| *x == k).map(|(_, i)| *i);

    let (mut inserted, mut skipped) = (0i64, 0i64);
    let mut errors: Vec<Value> = Vec::new();
    let mut skipped_detail: Vec<Value> = Vec::new();

    // contoh nilai tanggal dari 5 baris data pertama
    let (mut tgl_sample, mut tgl_type): (Value, Value) = (Value::Null, Value::Null);
    for ri in (header_idx + 1)..tinggi.min(header_idx + 6) {
        let row = baris_sel(ri + 1);
        if let Some(c) = kol("tanggal").and_then(|i| row.get(i)).filter(|c| c.benar()) {
            tgl_sample = json!(c.py_str());
            tgl_type = json!(match c {
                Sel::Tgl(_) => "datetime",
                Sel::Teks(_) => "str",
                Sel::Int(_) => "int",
                Sel::Float(_) => "float",
                Sel::Bool(_) => "bool",
                Sel::Kosong => "NoneType",
            });
            break;
        }
    }

    for ri in (header_idx + 1)..tinggi {
        let row = baris_sel(ri + 1);
        let row_idx = ri + 1;
        let teks_kol = |k: &str| -> String {
            match kol(k).and_then(|i| row.get(i)) {
                Some(c) if c.benar() => c.py_str().trim().to_string(),
                _ => String::new(),
            }
        };
        let id_kayu = teks_kol("id_kayu").to_uppercase();
        let no_skshhk = teks_kol("no_skshhk");
        let pembeli = teks_kol("pembeli");
        if id_kayu.is_empty() || id_kayu == "NONE" {
            continue;
        }
        let tgl = kol("tanggal").and_then(|i| row.get(i)).and_then(parse_tgl_unggah);
        let no_dkb = Some(teks_kol("no_dkb")).filter(|x| !x.is_empty());
        let tujuan = { let t = teks_kol("tujuan"); if kol("tujuan").is_some() && !t.is_empty() { t } else { pembeli.clone() } };
        let po = Some(teks_kol("po")).filter(|x| !x.is_empty());
        if no_skshhk.is_empty() || pembeli.is_empty() {
            errors.push(json!({ "baris": row_idx, "id_kayu": id_kayu, "error": "No.SKSHHK dan Pembeli wajib diisi" }));
            continue;
        }
        let (rec, is_bck) = match resolve_stok(&s, &id_kayu).await? {
            Ok(x) => x,
            Err(m) => {
                skipped += 1;
                skipped_detail.push(json!({ "id_kayu": id_kayu, "alasan": m }));
                continue;
            }
        };
        let vol = angka_volume(&rec);
        let mut tx = db::transaksi(&s.pool, &u.uid()).await?;
        let hasil = async {
            let mut p = Param::default();
            let v = [
                p.ikat_str(&id_kayu),
                p.ikat_str(&no_skshhk),
                p.ikat(no_dkb.clone()),
                p.ikat(tgl.clone()),
                p.ikat_str(&pembeli),
                p.ikat_str(&if tujuan.is_empty() { pembeli.clone() } else { tujuan.clone() }),
                p.ikat_str(&repr_float(vol)),
                p.ikat(po.clone()),
                p.ikat_str(if is_bck { "true" } else { "false" }),
                p.ikat_str(&uid.to_string()),
            ];
            p.kueri(&format!(
                "INSERT INTO t_penjualan(id_kayu,no_skshhk,no_dkb,tanggal_skshhk,pembeli,tujuan_skshhk,volume_jual,keterangan,po_perjanjian,is_bucking,created_by)
                 VALUES({}, {}, {}, {}::date, {}, {}, {}::numeric, 'Penjualan', {}, {}::boolean, {}::int)",
                v[0], v[1], v[2], v[3], v[4], v[5], v[6], v[7], v[8], v[9]
            ))
            .execute(&mut *tx)
            .await?;
            let mut q = Param::default();
            let k = q.ikat_str(&id_kayu);
            let sql_u = if is_bck {
                format!("UPDATE t_bucking SET status='TERJUAL',updated_at=NOW() WHERE id_potongan={k} AND status='AKTIF'")
            } else {
                format!("UPDATE t_lhp_batang SET status_baris='TERJUAL',updated_at=NOW() WHERE id_kayu={k} AND status_baris='AKTIF'")
            };
            if q.kueri(&sql_u).execute(&mut *tx).await?.rows_affected() != 1 {
                let jenis = if is_bck { "Potongan" } else { "Batang" };
                return Err(sqlx::Error::Protocol(format!("{jenis} {id_kayu} sudah tidak AKTIF (dijual, dibucking, atau diafkir bersamaan). Muat ulang lalu periksa.")));
            }
            Ok::<(), sqlx::Error>(())
        }
        .await;
        match hasil {
            Ok(()) => {
                tx.commit().await.map_err(db::galat_db)?;
                inserted += 1;
            }
            Err(e) => errors.push(json!({ "baris": row_idx, "id_kayu": id_kayu, "error": ramah_sqlx(&e) })),
        }
    }
    let ok = inserted > 0;
    let mut pesan = format!("{inserted} batang berhasil dijual");
    if skipped > 0 {
        pesan.push_str(&format!(", {skipped} dilewati"));
    }
    if !errors.is_empty() {
        pesan.push_str(&format!(", {} error", errors.len()));
    }
    jawab(
        if ok { StatusCode::CREATED } else { StatusCode::BAD_REQUEST },
        json!({
            "ok": ok, "inserted": inserted, "skipped": skipped, "errors": errors.len(),
            "skipped_detail": skipped_detail.iter().take(30).collect::<Vec<_>>(),
            "error_detail": errors.iter().take(20).collect::<Vec<_>>(),
            "debug_cols": col_map.iter().map(|(k, _)| *k).collect::<Vec<_>>(),
            "debug_tgl_sample": tgl_sample, "debug_tgl_type": tgl_type, "pesan": pesan,
        }),
    )
}

#[cfg(test)]
mod uji_industri {
    #[test]
    fn ke_industri_mengenali_pembeli_industri() {
        use serde_json::json;
        assert!(super::ke_industri(Some(&json!("IUI PT. ITCI KARTIKA UTAMA"))));
        assert!(super::ke_industri(Some(&json!("PT. ITCI Kartika Utama (IUI)"))));
        assert!(!super::ke_industri(Some(&json!("CV Lain"))));
        assert!(!super::ke_industri(None));
    }
}

#[cfg(test)]
mod uji_validasi {
    use super::{validasi_jual, volume_melebihi};
    use serde_json::{json, Map, Value};

    fn lengkap() -> Map<String, Value> {
        json!({ "id_kayu": "A1", "no_skshhk": "S-1", "tanggal_skshhk": "2026-11-16", "pembeli": "PT X", "volume_jual": 1.5 })
            .as_object()
            .unwrap()
            .clone()
    }

    #[test]
    fn data_lengkap_lolos() {
        assert!(validasi_jual(&lengkap(), false).is_empty());
    }

    #[test]
    fn field_wajib_kosong_ditolak() {
        let mut d = lengkap();
        d.remove("pembeli");
        d.insert("no_skshhk".into(), json!(""));
        assert_eq!(validasi_jual(&d, false).len(), 2);
    }

    #[test]
    fn ubah_sebagian_tidak_wajibkan_field_wajib() {
        let d = Map::new();
        assert!(validasi_jual(&d, true).is_empty());
    }

    #[test]
    fn volume_harus_positif_dan_angka() {
        let mut d = lengkap();
        d.insert("volume_jual".into(), json!(0));
        assert_eq!(validasi_jual(&d, false), vec!["Volume jual harus > 0".to_string()]);
        d.insert("volume_jual".into(), json!("abc"));
        assert_eq!(validasi_jual(&d, false), vec!["Volume jual harus angka".to_string()]);
    }

    #[test]
    fn volume_jual_tak_melebihi_batang() {
        let asal = json!({ "volume_m3": 2.0 }).as_object().unwrap().clone();
        assert!(volume_melebihi(&asal, 2.0).is_none());
        assert!(volume_melebihi(&asal, 2.00005).is_none());
        assert!(volume_melebihi(&asal, 50.0).is_some());
        let tanpa = json!({ "volume_m3": null }).as_object().unwrap().clone();
        assert!(volume_melebihi(&tanpa, 50.0).is_none());
    }
}

#[cfg(test)]
mod uji_cek_stok {
    use super::{susun_cek_stok, Baris};
    use serde_json::{json, Value};

    fn b(v: Value) -> Baris {
        v.as_object().unwrap().clone().into_iter().collect()
    }

    #[test]
    fn hasil_per_id_sesuai_urutan_dan_status() {
        let lhp = vec![
            b(json!({ "id_kayu": "A1", "id_barcode": "BC1", "status_baris": "AKTIF", "volume_m3": "1.5" })),
            b(json!({ "id_kayu": "A2", "id_barcode": "BC2", "status_baris": "TERJUAL" })),
            b(json!({ "id_kayu": "A3", "id_barcode": "BC3", "status_baris": "DIBUCKING" })),
        ];
        let pot = vec![b(json!({ "id_kayu": "A3.1", "id_barcode": "BC3.1", "status_baris": "AKTIF" }))];
        let anak = vec![
            b(json!({ "id_batang_induk": "A3", "id_potongan": "A3.1", "volume_m3": "0.7" })),
            b(json!({ "id_batang_induk": "A3", "id_potongan": "A3.2", "volume_m3": 0.5 })),
        ];
        let ids: Vec<String> = ["BC1", "A2", "A3", "A3.1", "X9"].iter().map(|s| s.to_string()).collect();
        let h = susun_cek_stok(&ids, &lhp, &pot, &anak);
        assert_eq!(h.len(), 5);
        assert_eq!(h[0]["tersedia"], true);
        assert_eq!(h[0]["id_kayu"], "BC1");
        assert_eq!(h[0]["batang"]["id_kayu"], "A1");
        assert!(h[0]["batang"].get("id_barcode").is_none());
        assert_eq!(h[1]["tersedia"], false);
        assert_eq!(h[1]["status"], "TERJUAL");
        assert_eq!(h[2]["status"], "DIBUCKING");
        assert_eq!(h[2]["potongan_aktif"].as_array().unwrap().len(), 2);
        assert_eq!(h[2]["potongan_aktif"][0]["vol"], 0.7);
        assert_eq!(h[3]["is_bucking"], true);
        assert_eq!(h[3]["tersedia"], true);
        assert_eq!(h[4]["status"], "TIDAK_ADA");
    }
}
