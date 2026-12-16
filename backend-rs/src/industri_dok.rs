//! `/api/industri/*` bagian dokumen — padanan `routes/industri.py` + `services/dkds_service.py`:
//! laporan harian penggunaan kayu bulat, daftar kayu diterima, penjualan olahan, DKDS, BAP olahan.

use crate::auth::AppState;
use crate::db::{self, Param};
use crate::guard::{ApiError, AuthUser};
use crate::industri::*;
use crate::py::{arg, arg_int, benar, bulat2, galat_500, int_py, str_py, strip_atau_kosong, Badan};
use axum::{
    extract::{Path, Query, State},
    http::StatusCode,
    routing::get,
    Router,
};
use chrono::Datelike;
use serde_json::{json, Map, Value};
use sqlx::PgConnection;
use std::collections::{BTreeMap, HashMap};

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/industri/penggunaan-kb", get(kb_baca).post(kb_simpan))
        .route("/api/industri/penggunaan-kb/tersimpan", get(kb_tersimpan))
        .route("/api/industri/penggunaan-kb/tersimpan/{did}", axum::routing::delete(kb_hapus))
        .route("/api/industri/kayu-diterima", get(terima_baca).post(terima_simpan))
        .route("/api/industri/bahan-baku/mutasi", get(bahan_mutasi))
        .route("/api/industri/penjualan-olahan/ringkasan", get(jual_ringkasan))
        .route("/api/industri/po-pembeli", get(po_pembeli))
        .route("/api/industri/penjualan-olahan", get(jual_daftar).post(jual_buat))
        .route("/api/industri/penjualan-olahan/po", axum::routing::put(jual_ubah_po))
        .route("/api/industri/penjualan-olahan/{sid}", get(jual_detail).delete(jual_hapus))
        .route("/api/industri/dkds", get(dkds_daftar).post(dkds_buat))
        .route("/api/industri/dkds/stok", get(dkds_stok))
        .route("/api/industri/dkds/{did}", get(dkds_detail).put(dkds_ubah).delete(dkds_hapus))
        .route("/api/industri/mutasi-olahan", get(mutasi_olahan))
        .route("/api/industri/bap-olahan", get(bap_daftar).post(bap_buat))
        .route("/api/industri/bap-olahan/penjualan-tersedia", get(bap_tersedia))
        .route("/api/industri/bap-olahan/{id_ba}", get(bap_detail).put(bap_sunting).delete(bap_hapus))
}

// ── penulisan ───────────────────────────────────────────────

async fn sql_jalan(c: &mut PgConnection, p: &Param, sql: &str) -> Result<u64, ApiError> {
    db::jalankan(c, p.kueri(sql)).await
}

async fn sql_satu(c: &mut PgConnection, p: &Param, sql: &str) -> Result<Baris, ApiError> {
    let row = p.kueri(sql).fetch_one(&mut *c).await.map_err(db::galat_db)?;
    Ok(db::baris_ke_json(&row))
}

fn username(u: &AuthUser) -> Option<String> {
    u.0.username.clone()
}

fn kosong_jadi_none(s: String) -> Option<String> {
    if s.is_empty() { None } else { Some(s) }
}

/// `(d.get(k) or "").strip() or None`.
fn opsi(d: &Map<String, Value>, k: &str) -> Result<Option<String>, ApiError> {
    Ok(kosong_jadi_none(strip_atau_kosong(d.get(k))?))
}

/// float → teks untuk parameter SQL (`repr` Python).
fn ft(x: f64) -> String {
    crate::py::repr_float(x)
}

fn ft_opsi(x: Option<f64>) -> Option<String> {
    x.map(ft)
}

// ═══ penggunaan kayu bulat (ITCI.FRM.IND.01.09.00) ═══════════

/// `_tanggal_arg`: kosong = hari ini; tak valid = None.
fn tanggal_arg(a: &HashMap<String, String>) -> Option<chrono::NaiveDate> {
    let raw = arg(a, "tanggal").trim();
    if raw.is_empty() {
        return Some(hari_ini());
    }
    let t: String = raw.chars().take(10).collect();
    tgl_iso(&t)
}

pub async fn baris_penggunaan_kb(
    s: &AppState,
    tanggal: chrono::NaiveDate,
    tpk: Option<&str>,
) -> Result<Vec<Baris>, ApiError> {
    let mut p = Param::default();
    let nama = p.ikat_str(INDUSTRI_NAMA);
    let tgl = p.ikat_str(&tgl_teks(tanggal));
    let w_tpk = tpk.map(|x| format!(" AND pr.kode_tpk = {}", p.ikat_str(x))).unwrap_or_default();
    baris(
        s,
        &p,
        &format!(
            "SELECT b.id_kayu AS nomor_kayu,
                    COALESCE(bk.id_barcode_potongan, l.id_barcode) AS id_barcode,
                    COALESCE(l.no_pohon, lb.no_pohon) AS no_pohon,
                    b.id_kayu, b.is_bucking,
                    COALESCE(l.jenis, lb.jenis, b.jenis) AS jenis,
                    COALESCE(b.kelompok_jenis, l.kelompok_jenis) AS kelompok_jenis,
                    b.volume_m3::float AS volume_m3,
                    b.no_skshhk, pr.jenis_produksi, pr.tanggal::text AS tanggal, pr.kode_tpk
             FROM t_produksi_bahan b
             JOIN t_produksi pr ON pr.id = b.produksi_id
             LEFT JOIN t_lhp_batang l ON l.id_kayu = b.id_kayu AND b.is_bucking = FALSE
             LEFT JOIN t_bucking bk ON bk.id_potongan = b.id_kayu AND b.is_bucking = TRUE
             LEFT JOIN t_lhp_batang lb ON lb.id_kayu = bk.id_batang_induk
             WHERE pr.industri_nama = {nama} AND pr.tanggal = {tgl}::date{w_tpk}
             ORDER BY pr.id, b.id"
        ),
    )
    .await
}

pub async fn ket_penggunaan_kb(
    s: &AppState,
    tanggal: chrono::NaiveDate,
    tpk: Option<&str>,
) -> Result<Value, ApiError> {
    let mut p = Param::default();
    let nama = p.ikat_str(INDUSTRI_NAMA);
    let tgl = p.ikat_str(&tgl_teks(tanggal));
    let kt = p.ikat_str(tpk.unwrap_or(""));
    let r = baris1(
        s,
        &p,
        &format!(
            "SELECT d.*, d.tanggal::text AS tanggal, p.nama AS ttd_nama, p.no_reg AS ttd_no_reg
             FROM t_penggunaan_kb_dok d LEFT JOIN m_petugas p ON p.id = d.ttd_id
             WHERE d.industri_nama = {nama} AND d.tanggal = {tgl}::date AND d.kode_tpk = {kt}"
        ),
    )
    .await?;
    Ok(r.map(Value::Object).unwrap_or(Value::Null))
}

async fn kb_baca(u: AuthUser, State(s): State<AppState>, Query(a): Q) -> Hasil {
    u.butuh_industri(&s.pool).await?;
    let Some(tanggal) = tanggal_arg(&a) else {
        return galat(StatusCode::BAD_REQUEST, "Tanggal tidak valid");
    };
    let tpk = tpk_arg(&a);
    let rows = baris_penggunaan_kb(&s, tanggal, tpk.as_deref()).await?;
    let total: f64 = rows.iter().map(|r| f(r, "volume_m3")).sum();
    let mut per_jenis: Vec<(String, i64, f64)> = Vec::new();
    for r in &rows {
        let k = t(r, "jenis_produksi").unwrap_or("-").to_string();
        let v = f(r, "volume_m3");
        match per_jenis.iter_mut().find(|x| x.0 == k) {
            Some(e) => {
                e.1 += 1;
                e.2 = bulat(e.2 + v, 4);
            }
            None => per_jenis.push((k, 1, bulat(0.0 + v, 4))),
        }
    }
    let dokumen = ket_penggunaan_kb(&s, tanggal, tpk.as_deref()).await?;
    jawab(
        StatusCode::OK,
        json!({
            "tanggal": tgl_teks(tanggal),
            "data": rows,
            "dokumen": dokumen,
            "ringkasan": {
                "batang": rows.len(), "volume_m3": bulat(total, 4),
                "per_jenis": per_jenis.iter().map(|(k, n, v)| json!({"jenis_produksi": k, "batang": n, "volume_m3": v})).collect::<Vec<_>>(),
            },
        }),
    )
}

async fn kb_simpan(u: AuthUser, State(s): State<AppState>, Badan(d): Badan) -> Hasil {
    u.butuh_industri(&s.pool).await?;
    let raw = strip_atau_kosong(d.get("tanggal"))?;
    let tanggal = if raw.is_empty() {
        hari_ini()
    } else {
        let t: String = raw.chars().take(10).collect();
        match tgl_iso(&t) {
            Some(x) => x,
            None => return galat(StatusCode::BAD_REQUEST, "Tanggal tidak valid"),
        }
    };
    let tpk = tpk_pilih(d.get("tpk"), None).unwrap_or_default();
    let catatan = opsi(&d, "catatan")?;
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    let mut p = Param::default();
    let (nama, tgl, kt) = (p.ikat_str(INDUSTRI_NAMA), p.ikat_str(&tgl_teks(tanggal)), p.ikat_str(&tpk));
    let ttd = p.ikat(int_lunak(d.get("ttd_id")).map(|x| x.to_string()));
    let cat = p.ikat(catatan);
    let uid = p.ikat(u.uid().parse::<i32>().ok().map(|x| x.to_string()));
    sql_jalan(
        &mut c,
        &p,
        &format!(
            "INSERT INTO t_penggunaan_kb_dok (industri_nama, tanggal, kode_tpk, ttd_id, catatan, created_by)
             VALUES ({nama}, {tgl}::date, {kt}, {ttd}::int, {cat}, {uid}::int)
             ON CONFLICT (industri_nama, tanggal, kode_tpk) DO UPDATE SET
                 ttd_id = EXCLUDED.ttd_id, catatan = EXCLUDED.catatan, updated_at = NOW()"
        ),
    )
    .await?;
    drop(c); // kembalikan dulu: kueri berikut memakai koneksi pool lain
    let dokumen = ket_penggunaan_kb(&s, tanggal, Some(&tpk)).await?;
    jawab(StatusCode::OK, json!({ "ok": true, "dokumen": dokumen }))
}

async fn kb_tersimpan(u: AuthUser, State(s): State<AppState>, Query(a): Q) -> Hasil {
    u.butuh_industri(&s.pool).await?;
    let tpk = tpk_arg(&a);
    let mut p = Param::default();
    let nama = p.ikat_str(INDUSTRI_NAMA);
    let w_tpk = tpk.as_ref().map(|x| format!(" AND d.kode_tpk = {}", p.ikat_str(x))).unwrap_or_default();
    let rows = baris(
        &s,
        &p,
        &format!(
            "SELECT d.id, d.tanggal::text AS tanggal, d.kode_tpk, d.catatan, d.updated_at,
                    p.nama AS ttd_nama, p.jabatan AS ttd_jabatan,
                    COALESCE(x.batang, 0) AS batang, COALESCE(x.volume, 0)::float AS volume_m3
               FROM t_penggunaan_kb_dok d
               LEFT JOIN m_petugas p ON p.id = d.ttd_id
               LEFT JOIN LATERAL (
                    SELECT COUNT(*) AS batang, SUM(b.volume_m3) AS volume
                      FROM t_produksi_bahan b JOIN t_produksi pr ON pr.id = b.produksi_id
                     WHERE pr.industri_nama = d.industri_nama AND pr.tanggal = d.tanggal
                       AND (d.kode_tpk = '' OR pr.kode_tpk = d.kode_tpk)
               ) x ON TRUE
              WHERE d.industri_nama = {nama}{w_tpk}
              ORDER BY d.tanggal DESC LIMIT 50"
        ),
    )
    .await?;
    jawab(StatusCode::OK, json!({ "data": rows }))
}

async fn kb_hapus(u: AuthUser, State(s): State<AppState>, Path(did): Path<i32>) -> Hasil {
    u.butuh_industri(&s.pool).await?;
    let mut p = Param::default();
    let (id, nama) = (p.ikat_str(&did.to_string()), p.ikat_str(INDUSTRI_NAMA));
    let ada = baris1(&s, &p, &format!("SELECT id FROM t_penggunaan_kb_dok WHERE id={id}::int AND industri_nama={nama}")).await?;
    if ada.is_none() {
        return galat(StatusCode::NOT_FOUND, "Data tidak ditemukan");
    }
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    let mut p = Param::default();
    let id = p.ikat_str(&did.to_string());
    sql_jalan(&mut c, &p, &format!("DELETE FROM t_penggunaan_kb_dok WHERE id={id}::int")).await?;
    jawab(StatusCode::OK, json!({ "ok": true }))
}

// ═══ daftar kayu diterima & diperiksa (ITCI.FRM.IND.01.07.00) ═

/// `utils.diameter.kelas_from_diameter`.
fn kelas_diameter(d: Option<f64>) -> &'static str {
    let Some(x) = d else { return "" };
    if x <= 19.0 { "10-19 cm" } else if x <= 29.0 { "20-29 cm" } else if x <= 39.0 { "30-39 cm" }
    else if x <= 49.0 { "40-49 cm" } else if x <= 59.0 { "50-59 cm" } else { "60 cm Up" }
}

fn sortimen_kelas(k: &str) -> &'static str {
    match k {
        "10-19 cm" => "KBK",
        "20-29 cm" => "KBS",
        "30-39 cm" | "40-49 cm" | "50-59 cm" | "60 cm Up" => "KB",
        _ => "",
    }
}

/// `enrich_row`: timpa kelas diameter + sortimen menurut diameter aktual.
pub fn perkaya(r: &mut Baris) {
    let k = kelas_diameter(r.get("diameter_rata_cm").and_then(Value::as_f64));
    r.insert("kelompok_diameter".into(), json!(k));
    r.insert("sortimen".into(), json!(sortimen_kelas(k)));
}

pub async fn baris_kayu_diterima(s: &AppState, no: &str) -> Result<Vec<Baris>, ApiError> {
    let mut p = Param::default();
    let n = p.ikat_str(no);
    let clause = industri_where("p.pembeli", &mut p);
    let mut rows = baris(
        s,
        &p,
        &format!(
            "SELECT p.id_kayu, p.is_bucking, p.no_skshhk, p.no_dkb,
                    p.tanggal_skshhk::text AS tanggal_skshhk, p.pembeli, p.volume_jual::float AS volume_m3,
                    COALESCE(bk.id_barcode_potongan, l.id_barcode, p.id_kayu) AS id_barcode,
                    COALESCE(lb.jenis, l.jenis) AS jenis,
                    COALESCE(lb.kelompok_jenis, l.kelompok_jenis) AS kelompok_jenis,
                    COALESCE(bk.panjang_m, l.panjang_m)::float AS panjang_m,
                    COALESCE(bk.diameter_rata_cm, l.diameter_rata_cm)::float AS diameter_rata_cm,
                    COALESCE(bk.keterangan, l.keterangan, lb.keterangan) AS ket_kayu,
                    {} AS lokasi
             FROM t_penjualan p
             LEFT JOIN t_lhp_batang l ON l.id_kayu = p.id_kayu AND p.is_bucking = FALSE
             LEFT JOIN t_bucking bk ON bk.id_potongan = p.id_kayu AND p.is_bucking = TRUE
             LEFT JOIN t_lhp_batang lb ON lb.id_kayu = bk.id_batang_induk
             WHERE p.no_skshhk = {n} AND {clause} ORDER BY p.id",
            lokasi_bahan("p", None)
        ),
    )
    .await?;
    rows.iter_mut().for_each(perkaya);
    Ok(rows)
}

pub async fn ket_daftar_terima(s: &AppState, no: &str) -> Result<Value, ApiError> {
    let mut p = Param::default();
    let (nama, n) = (p.ikat_str(INDUSTRI_NAMA), p.ikat_str(no));
    let r = baris1(
        s,
        &p,
        &format!(
            "SELECT d.*, d.tanggal::text AS tanggal,
                    ps.nama AS staff_nama_master, ps.jabatan AS staff_jabatan_master,
                    ps.no_reg AS staff_no_reg, pt.nama AS ttd_nama
               FROM t_daftar_kayu_terima d
               LEFT JOIN m_petugas ps ON ps.id = d.staff_id
               LEFT JOIN m_petugas pt ON pt.id = d.ttd_id
              WHERE d.industri_nama = {nama} AND d.no_skshhk = {n}"
        ),
    )
    .await?;
    Ok(r.map(Value::Object).unwrap_or(Value::Null))
}

async fn terima_baca(u: AuthUser, State(s): State<AppState>, Query(a): Q) -> Hasil {
    u.butuh_industri(&s.pool).await?;
    let no = arg(&a, "no_skshhk").trim();
    if no.is_empty() {
        return galat(StatusCode::BAD_REQUEST, "no_skshhk wajib diisi");
    }
    let rows = baris_kayu_diterima(&s, no).await?;
    let Some(info) = rows.first() else {
        return galat(StatusCode::NOT_FOUND, "SKSHHK tidak ditemukan");
    };
    let lokasi = nama_tpk(&s, t(info, "lokasi")).await?;
    let vol: f64 = rows.iter().map(|r| f(r, "volume_m3")).sum();
    jawab(
        StatusCode::OK,
        json!({
            "header": {
                "no_skshhk": info.get("no_skshhk"), "no_dkb": info.get("no_dkb"),
                "tanggal_skshhk": info.get("tanggal_skshhk"), "pengirim": info.get("pembeli"), "lokasi": lokasi,
            },
            "dokumen": ket_daftar_terima(&s, no).await?,
            "data": rows,
            "ringkasan": { "batang": rows.len(), "volume_m3": bulat(vol, 4) },
        }),
    )
}

async fn terima_simpan(u: AuthUser, State(s): State<AppState>, Badan(d): Badan) -> Hasil {
    u.butuh_industri(&s.pool).await?;
    let no = strip_atau_kosong(d.get("no_skshhk"))?;
    if no.is_empty() {
        return galat(StatusCode::BAD_REQUEST, "no_skshhk wajib diisi");
    }
    if baris_kayu_diterima(&s, &no).await?.is_empty() {
        return galat(StatusCode::NOT_FOUND, "SKSHHK tidak ditemukan");
    }
    let tanggal = match opsi(&d, "tanggal")? {
        Some(t) => {
            let t: String = t.chars().take(10).collect();
            match tgl_iso(&t) {
                Some(x) => Some(tgl_teks(x)),
                None => return galat(StatusCode::BAD_REQUEST, "Tanggal tidak valid"),
            }
        }
        None => None,
    };
    let (nomor, lokasi, pengirim) = (opsi(&d, "nomor")?, opsi(&d, "lokasi")?, opsi(&d, "pengirim")?);
    let (staff_nama, jabatan) = (opsi(&d, "staff_nama")?, opsi(&d, "jabatan_staff")?);
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    let mut p = Param::default();
    let v = [
        p.ikat_str(INDUSTRI_NAMA),
        p.ikat_str(&no),
        p.ikat(nomor),
        p.ikat(tanggal),
        p.ikat(lokasi),
        p.ikat(pengirim),
        p.ikat(int_lunak(d.get("staff_id")).map(|x| x.to_string())),
        p.ikat(staff_nama),
        p.ikat(jabatan),
        p.ikat(int_lunak(d.get("ttd_id")).map(|x| x.to_string())),
        p.ikat(u.uid().parse::<i32>().ok().map(|x| x.to_string())),
    ];
    sql_jalan(
        &mut c,
        &p,
        &format!(
            "INSERT INTO t_daftar_kayu_terima
                (industri_nama, no_skshhk, nomor, tanggal, lokasi, pengirim, staff_id, staff_nama, jabatan_staff, ttd_id, created_by)
             VALUES ({}, {}, {}, {}::date, {}, {}, {}::int, {}, {}, {}::int, {}::int)
             ON CONFLICT (industri_nama, no_skshhk) DO UPDATE SET
                nomor = EXCLUDED.nomor, tanggal = EXCLUDED.tanggal, lokasi = EXCLUDED.lokasi,
                pengirim = EXCLUDED.pengirim, staff_id = EXCLUDED.staff_id, staff_nama = EXCLUDED.staff_nama,
                jabatan_staff = EXCLUDED.jabatan_staff, ttd_id = EXCLUDED.ttd_id, updated_at = NOW()",
            v[0], v[1], v[2], v[3], v[4], v[5], v[6], v[7], v[8], v[9], v[10]
        ),
    )
    .await?;
    drop(c); // kembalikan dulu: kueri berikut memakai koneksi pool lain
    jawab(StatusCode::OK, json!({ "ok": true, "dokumen": ket_daftar_terima(&s, &no).await? }))
}

// ═══ riwayat perpindahan antar TPK ═══════════════════════════

async fn bahan_mutasi(u: AuthUser, State(s): State<AppState>) -> Hasil {
    u.butuh_industri(&s.pool).await?;
    let mut p = Param::default();
    let nama = p.ikat_str(INDUSTRI_NAMA);
    let rows = baris(
        &s,
        &p,
        &format!(
            "SELECT m.tanggal, m.dari_tpk, m.ke_tpk, m.keterangan, m.created_by,
                    DATE_TRUNC('minute', m.created_at) AS waktu, COUNT(*)::int AS batang,
                    ROUND(COALESCE(SUM(m.volume_m3),0)::numeric,4)::float AS volume,
                    td.nama_tpk AS dari_nama, tk.nama_tpk AS ke_nama
             FROM t_mutasi_bahan_tpk m
             LEFT JOIN m_tpk td ON td.kode_tpk = m.dari_tpk
             LEFT JOIN m_tpk tk ON tk.kode_tpk = m.ke_tpk
             WHERE m.industri_nama = {nama}
             GROUP BY m.tanggal, m.dari_tpk, m.ke_tpk, m.keterangan, m.created_by,
                      DATE_TRUNC('minute', m.created_at), td.nama_tpk, tk.nama_tpk
             ORDER BY waktu DESC LIMIT 100"
        ),
    )
    .await?;
    jawab(StatusCode::OK, json!(rows))
}

// ═══ penjualan produk olahan ═════════════════════════════════

async fn jual_ringkasan(u: AuthUser, State(s): State<AppState>, Query(a): Q) -> Hasil {
    u.butuh_industri(&s.pool).await?;
    jawab(StatusCode::OK, jual_ringkasan_isi(&s, tpk_arg(&a)).await?)
}

pub(crate) async fn jual_ringkasan_isi(s: &AppState, tpk: Option<String>) -> Result<Value, ApiError> {
    let mut p = Param::default();
    let nama = p.ikat_str(INDUSTRI_NAMA);
    let w = tpk.as_ref().map(|x| format!(" AND kode_tpk = {}", p.ikat_str(x))).unwrap_or_default();
    let rows = baris(
        &s,
        &p,
        &format!(
            "SELECT jenis_produksi AS jenis,
                    COUNT(DISTINCT COALESCE(NULLIF(TRIM(no_dokumen),''), 'ID:' || id)) AS n,
                    ROUND(COALESCE(SUM(volume_m3),0)::numeric,4)::float AS volume,
                    ROUND(COALESCE(SUM(berat_ton),0)::numeric,4)::float AS berat,
                    ROUND(COALESCE(SUM(nilai),0)::numeric,2)::float AS nilai
             FROM t_penjualan_olahan WHERE industri_nama={nama}{w} GROUP BY 1"
        ),
    )
    .await?;
    let mut out = Map::new();
    for j in JENIS_PRODUKSI {
        let r = rows.iter().find(|r| t(r, "jenis") == Some(j)).cloned().unwrap_or_else(|| {
            json!({ "jenis": j, "n": 0, "volume": 0, "berat": 0, "nilai": 0 }).as_object().cloned().unwrap()
        });
        out.insert(j.to_string(), Value::Object(r));
    }
    Ok(Value::Object(out))
}

/// GET `/api/industri/po-pembeli?kode_pembeli=` — PO/Kontrak pembeli (Master → Pembeli) untuk penjualan olahan.
async fn po_pembeli(u: AuthUser, State(s): State<AppState>, Query(a): Q) -> Hasil {
    u.butuh_industri(&s.pool).await?;
    let kode = arg(&a, "kode_pembeli").trim().to_string();
    let rows = db::daftar(
        &s.pool,
        sqlx::query(
            "SELECT po.id, po.no_po_kontrak, po.tgl_mulai, po.tgl_berakhir, po.status
               FROM m_customer_po po JOIN m_customer c ON c.id = po.id_customer
              WHERE c.kode_customer = $1
              ORDER BY (po.status = 'Aktif') DESC, po.tgl_berakhir DESC NULLS LAST, po.id DESC",
        )
        .bind(kode),
    )
    .await?;
    jawab(StatusCode::OK, rows)
}

async fn jual_daftar(u: AuthUser, State(s): State<AppState>, Query(a): Q) -> Hasil {
    u.butuh_industri(&s.pool).await?;
    crate::skema_tambahan::pastikan(&s.pool).await;
    let jenis = arg(&a, "jenis");
    let page = arg_int(&a, "page", 1)?.max(1);
    let per_page = arg_int(&a, "per_page", 50)?.max(10).min(200);
    let tpk = tpk_arg(&a);
    let (tgl_dari, tgl_ke) = rentang_arg(&a);
    let bangun = |p: &mut Param| -> String {
        let mut w = format!("p.industri_nama = {}", p.ikat_str(INDUSTRI_NAMA));
        if JENIS_PRODUKSI.contains(&jenis) {
            w += &format!(" AND p.jenis_produksi = {}", p.ikat_str(jenis));
        }
        if let Some(x) = &tpk {
            w += &format!(" AND p.kode_tpk = {}", p.ikat_str(x));
        }
        if let Some(d) = tgl_dari {
            w += &format!(" AND p.tanggal >= {}::date", p.ikat_str(&tgl_teks(d)));
        }
        if let Some(d) = tgl_ke {
            w += &format!(" AND p.tanggal <= {}::date", p.ikat_str(&tgl_teks(d)));
        }
        w
    };
    let kunci = "COALESCE(NULLIF(TRIM(p.no_dokumen),''), 'ID:' || p.id)";
    let mut p = Param::default();
    let w = bangun(&mut p);
    let total = baris1(&s, &p, &format!("SELECT COUNT(DISTINCT {kunci}) AS n FROM t_penjualan_olahan p WHERE {w}"))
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
            "SELECT {kunci} AS kunci, MIN(p.id) AS id, ARRAY_AGG(p.id ORDER BY p.id) AS ids,
                    MAX(p.tanggal) AS tanggal, MIN(p.jenis_produksi) AS jenis_produksi,
                    CASE WHEN COUNT(DISTINCT p.kelompok_jenis) = 1 THEN MIN(p.kelompok_jenis) END AS kelompok_jenis,
                    MIN(p.kode_pembeli) AS kode_pembeli, MIN(p.pembeli) AS pembeli, MAX(p.no_dokumen) AS no_dokumen,
                    STRING_AGG(DISTINCT NULLIF(TRIM(p.no_po_customer),''), ', ') AS no_po_customer,
                    STRING_AGG(DISTINCT NULLIF(TRIM(p.no_dko),''), ', ') AS no_dko,
                    ROUND(SUM(p.volume_m3)::numeric,4)::float AS volume_m3,
                    ROUND(SUM(p.berat_ton)::numeric,4)::float AS berat_ton,
                    MAX(p.harga_satuan)::float AS harga_satuan,
                    ROUND(SUM(p.nilai)::numeric,2)::float AS nilai,
                    MIN(p.tujuan_bongkar) AS tujuan_bongkar, MIN(p.alamat_bongkar) AS alamat_bongkar,
                    MIN(p.alat_angkut) AS alat_angkut, MIN(p.jenis_kendaraan) AS jenis_kendaraan,
                    MIN(p.identitas_alat_angkut) AS identitas_alat_angkut, MIN(p.nama_driver) AS nama_driver,
                    STRING_AGG(DISTINCT NULLIF(TRIM(p.keterangan),''), ' | ') AS keterangan,
                    MIN(p.created_by) AS created_by, MIN(p.kode_tpk) AS kode_tpk, MAX(p.created_at) AS created_at,
                    COUNT(*)::int AS jml_dokumen,
                    (COUNT(*) + COALESCE(SUM((SELECT COUNT(*) FROM t_penjualan_olahan_item i WHERE i.penjualan_id = p.id)),0)
                     - COUNT(*) FILTER (WHERE EXISTS (SELECT 1 FROM t_penjualan_olahan_item i WHERE i.penjualan_id = p.id)))::int AS jml_item
             FROM t_penjualan_olahan p WHERE {w} GROUP BY 1
             ORDER BY MAX(p.tanggal) DESC, MIN(p.id) DESC LIMIT {lim}::bigint OFFSET {off}::bigint"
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

/// `_stok_produk_detail(jenis, tpk)`: (per_kelompok, total) satu jenis = produksi − penjualan − DKDS.
async fn stok_produk_detail(
    c: &mut PgConnection,
    jenis: &str,
    tpk: Option<&str>,
) -> Result<(BTreeMap<String, f64>, f64), ApiError> {
    Ok(crate::industri::stok_bersih(c, tpk, Some(jenis)).await?.remove(jenis).unwrap_or_default())
}

struct ItemJual {
    kelompok_jenis: Option<String>,
    jenis_kayu: Option<String>,
    tebal: Option<f64>,
    lebar: Option<f64>,
    panjang: Option<f64>,
    keping: Option<i64>,
    volume: f64,
    berat: Option<f64>,
    no_po_ko: Option<String>,
    /// No. Po.KO terpilih (urutan = urutan alokasi)
    po: Vec<String>,
    keterangan: Option<String>,
}

/// `str(v or "").strip() or None` (str() menerima tipe apa pun).
fn teks_lunak(v: Option<&Value>) -> Option<String> {
    if !benar(v) {
        return None;
    }
    kosong_jadi_none(str_py(v.unwrap()).trim().to_string())
}

/// `_item_jual`: (daftar, pesan_galat).
fn item_jual(raw: Option<&Value>, jenis: &str) -> (Vec<ItemJual>, Option<String>) {
    let Some(Value::Array(arr)) = raw else { return (vec![], None) };
    if arr.is_empty() {
        return (vec![], None);
    }
    let mut keluar = Vec::new();
    for (i, r) in arr.iter().enumerate() {
        let no = i + 1;
        let Value::Object(r) = r else { continue };
        let kel = kelompok(r.get("kelompok_jenis"));
        let (tebal, lebar, pjg) = (num(r.get("tebal_cm")), num(r.get("lebar_cm")), num(r.get("panjang_m")));
        let keping = num(r.get("jumlah_keping"));
        let mut vol = num(r.get("volume_m3"));
        let nol = |x: Option<f64>| x.map(|v| v == 0.0).unwrap_or(true);
        if jenis == "gergajian" && nol(vol) {
            if [tebal, lebar, pjg, keping].iter().any(|x| nol(*x)) {
                return (
                    vec![],
                    Some(format!("Set ukuran ke-{no}: isi tebal, lebar, panjang, dan keping, atau isi volumenya langsung")),
                );
            }
            vol = Some((tebal.unwrap() / 100.0) * (lebar.unwrap() / 100.0) * pjg.unwrap() * keping.unwrap());
        }
        let v = match vol {
            Some(v) if v != 0.0 && v > 0.0 => v,
            _ => return (vec![], Some(format!("Set ukuran ke-{no}: volume harus lebih dari 0"))),
        };
        keluar.push(ItemJual {
            kelompok_jenis: kel,
            jenis_kayu: teks_lunak(r.get("jenis_kayu")),
            tebal,
            lebar,
            panjang: pjg,
            keping: if nol(keping) { None } else { keping.map(|k| k.trunc() as i64) },
            volume: bulat(v, 4),
            berat: num(r.get("berat_ton")),
            no_po_ko: {
                let po = crate::industri_poko::pilihan_item(r);
                if po.is_empty() { None } else { Some(po.join(", ")) }
            },
            po: crate::industri_poko::pilihan_item(r),
            keterangan: teks_lunak(r.get("keterangan")),
        });
    }
    (keluar, None)
}

async fn jual_buat(u: AuthUser, State(s): State<AppState>, Badan(d): Badan) -> Hasil {
    u.butuh_industri(&s.pool).await?;
    crate::skema_tambahan::pastikan(&s.pool).await;
    let jenis = strip_atau_kosong(d.get("jenis_produksi"))?.to_lowercase();
    if !JENIS_PRODUKSI.contains(&jenis.as_str()) {
        return galat(StatusCode::BAD_REQUEST, "jenis_produksi harus gergajian/chipper/serpih");
    }
    let tanggal = strip_atau_kosong(d.get("tanggal"))?;
    if tanggal.is_empty() {
        return galat(StatusCode::BAD_REQUEST, "Tanggal wajib diisi");
    }
    let Some(kode) = opsi(&d, "kode_pembeli")? else {
        return galat(StatusCode::BAD_REQUEST, "Pembeli wajib dipilih");
    };
    let mut p = Param::default();
    let k = p.ikat_str(&kode);
    let Some(pb) = baris1(&s, &p, &format!("SELECT nama_pembeli FROM m_pembeli WHERE kode_pembeli={k}")).await? else {
        return galat(StatusCode::BAD_REQUEST, "Pembeli tidak ditemukan");
    };
    let harga = num(d.get("harga_satuan"));
    // PO/Kontrak pembeli (opsional): harus milik pembeli yang dipilih
    let id_po_masuk = match d.get("id_po_customer") {
        None | Some(Value::Null) => None,
        Some(Value::String(t)) if t.trim().is_empty() => None,
        Some(Value::Number(n)) => Some(n.as_i64().and_then(|x| i32::try_from(x).ok())),
        Some(Value::String(t)) => Some(t.trim().parse::<i32>().ok()),
        Some(_) => Some(None),
    };
    let po_customer: Option<(i32, String)> = match id_po_masuk {
        None => None,
        Some(x) => {
            let Some(id_po) = x else {
                return galat(StatusCode::BAD_REQUEST, "No. PO/Kontrak tidak sah");
            };
            let r: Option<(String,)> = sqlx::query_as(
                "SELECT po.no_po_kontrak FROM m_customer_po po JOIN m_customer c ON c.id = po.id_customer
                  WHERE po.id = $1 AND c.kode_customer = $2",
            )
            .bind(id_po)
            .bind(&kode)
            .fetch_optional(&s.pool)
            .await
            .map_err(db::galat_db)?;
            match r {
                Some((no,)) => Some((id_po, no)),
                None => return galat(StatusCode::BAD_REQUEST, "No. PO/Kontrak bukan milik pembeli yang dipilih"),
            }
        }
    };

    let (items, pesan) = item_jual(d.get("items"), &jenis);
    if let Some(m) = pesan {
        return galat(StatusCode::BAD_REQUEST, &m);
    }
    let (kel, vol, berat): (Option<String>, f64, Option<f64>) = if !items.is_empty() {
        let vol = bulat(items.iter().map(|i| i.volume).sum(), 4);
        let b: f64 = items.iter().map(|i| i.berat.unwrap_or(0.0)).sum();
        let mut kset: Vec<Option<String>> = Vec::new();
        for i in &items {
            if !kset.contains(&i.kelompok_jenis) {
                kset.push(i.kelompok_jenis.clone());
            }
        }
        (if kset.len() == 1 { kset.pop().unwrap() } else { None }, vol, if b != 0.0 { Some(b) } else { None })
    } else {
        (kelompok(d.get("kelompok_jenis")), num(d.get("volume_m3")).filter(|v| *v != 0.0).unwrap_or(0.0), num(d.get("berat_ton")))
    };
    if vol <= 0.0 {
        return galat(StatusCode::BAD_REQUEST, "Volume jual harus > 0");
    }

    let tpk_jual = tpk_pilih(d.get("kode_tpk"), Some(&jenis)).unwrap_or_default();
    // cek stok di dalam transaksi penulis, di bawah kunci stok bersama (lihat kunci_stok_olahan)
    let mut c = db::transaksi(&s.pool, &u.uid()).await?;
    kunci_stok_olahan(&mut c).await?;
    let (per_kelompok, total) = stok_produk_detail(&mut c, &jenis, Some(&tpk_jual)).await?;
    if !items.is_empty() {
        // set berkelompok dan tanpa kelompok memakai stok yang sama
        if vol > total + 1e-6 {
            return galat(
                StatusCode::BAD_REQUEST,
                &format!("Stok {jenis} tidak cukup — tersedia {} m³, diminta {} m³.", fmt_ribu(total, 4), fmt_ribu(vol, 4)),
            );
        }
        let mut per_kel: Vec<(Option<String>, f64)> = Vec::new();
        for i in &items {
            match per_kel.iter_mut().find(|x| x.0 == i.kelompok_jenis) {
                Some(e) => e.1 = bulat(e.1 + i.volume, 4),
                None => per_kel.push((i.kelompok_jenis.clone(), bulat(0.0 + i.volume, 4))),
            }
        }
        for (k, v) in &per_kel {
            let tersedia = match k {
                Some(k) => per_kelompok.get(k).copied().unwrap_or(0.0),
                None => total,
            };
            if *v > tersedia + 1e-6 {
                let nama = k.clone().unwrap_or_else(|| jenis.clone());
                return galat(
                    StatusCode::BAD_REQUEST,
                    &format!("Stok {nama} tidak cukup — tersedia {} m³, diminta {} m³.", fmt_ribu(tersedia, 4), fmt_ribu(*v, 4)),
                );
            }
        }
    } else if let Some(k) = &kel {
        let tersedia = per_kelompok.get(k).copied().unwrap_or(0.0);
        if vol > tersedia + 1e-6 {
            let lain: Vec<String> = per_kelompok
                .iter()
                .filter(|(kk, v)| *kk != k && **v > 0.0)
                .map(|(kk, v)| format!("{kk}: {} m³", fmt_ribu(*v, 4)))
                .collect();
            let lain = if lain.is_empty() { "tidak ada".to_string() } else { lain.join(", ") };
            return galat(
                StatusCode::BAD_REQUEST,
                &format!(
                    "Stok {k} tidak cukup — tersedia {} m³, diminta {} m³. Stok kelompok lain: {lain}. Total stok {jenis}: {} m³.",
                    fmt_ribu(tersedia, 4), fmt_ribu(vol, 4), fmt_ribu(total, 4)
                ),
            );
        }
    } else if vol > total + 1e-6 {
        return galat(
            StatusCode::BAD_REQUEST,
            &format!("Stok {jenis} tidak cukup — tersedia {} m³, diminta {} m³.", fmt_ribu(total, 4), fmt_ribu(vol, 4)),
        );
    }

    if items.is_empty() {
        return galat(StatusCode::BAD_REQUEST, "Isi minimal 1 set ukuran beserta No. Po.KO-nya");
    }

    let nilai = harga.filter(|h| *h != 0.0).map(|h| bulat2(vol * h));
    // Transaksi yang sama + kunci per industri: sisa No. Po.KO diperiksa dan dialokasikan tanpa bisa
    // didahului penjualan lain yang sedang disimpan bersamaan.
    crate::industri_poko::pastikan(&mut c).await?;
    sqlx::query("SELECT pg_advisory_xact_lock(hashtext('sipuhh_penjualan_olahan_po'))")
        .persistent(false)
        .execute(&mut *c)
        .await
        .map_err(db::galat_db)?;
    let peta = crate::industri_poko::peta_po(&mut c, &jenis, &tpk_jual).await?;
    let mut pakai = HashMap::new();
    let mut alok: Vec<Vec<(String, f64)>> = Vec::new();
    for (n, i) in items.iter().enumerate() {
        let label = format!("Set ukuran ke-{}", n + 1);
        match crate::industri_poko::alokasi(&peta, &mut pakai, &i.po, i.kelompok_jenis.as_deref().unwrap_or(""), i.volume, &label) {
            Ok(a) => alok.push(a),
            Err(m) => return galat(StatusCode::BAD_REQUEST, &m),
        }
    }
    let mut p = Param::default();
    let v = [
        p.ikat_str(INDUSTRI_NAMA),
        p.ikat_str(&tanggal),
        p.ikat_str(&jenis),
        p.ikat(kel),
        p.ikat_str(&kode),
        p.ikat(t(&pb, "nama_pembeli").map(String::from)),
        p.ikat(opsi(&d, "no_dokumen")?),
        p.ikat(opsi(&d, "no_dkds")?),
        p.ikat_str(&ft(vol)),
        p.ikat(ft_opsi(berat)),
        p.ikat(ft_opsi(harga)),
        p.ikat(ft_opsi(nilai)),
        p.ikat(opsi(&d, "tujuan_bongkar")?),
        p.ikat(opsi(&d, "alamat_bongkar")?),
        p.ikat(opsi(&d, "alat_angkut")?),
        p.ikat(opsi(&d, "jenis_kendaraan")?),
        p.ikat(opsi(&d, "keterangan")?),
        p.ikat(username(&u)),
        p.ikat_str(&tpk_jual),
        p.ikat(opsi(&d, "no_dko")?),
    ];
    let row = sql_satu(
        &mut c,
        &p,
        &format!(
            "INSERT INTO t_penjualan_olahan
                (industri_nama, tanggal, jenis_produksi, kelompok_jenis, kode_pembeli, pembeli, no_dokumen, no_dkds,
                 volume_m3, berat_ton, harga_satuan, nilai, tujuan_bongkar, alamat_bongkar, alat_angkut,
                 jenis_kendaraan, keterangan, created_by, kode_tpk, no_dko)
             VALUES ({}, {}::date, {}, {}, {}, {}, {}, {}, {}::numeric, {}::numeric, {}::numeric, {}::numeric,
                     {}, {}, {}, {}, {}, {}, {}, {}) RETURNING id",
            v[0], v[1], v[2], v[3], v[4], v[5], v[6], v[7], v[8], v[9], v[10], v[11], v[12], v[13], v[14], v[15],
            v[16], v[17], v[18], v[19]
        ),
    )
    .await?;
    let id = row.get("id").cloned().unwrap_or(Value::Null);
    // identitas alat angkut & pengemudi (kolom migrasi 0064)
    sqlx::query(
        "UPDATE t_penjualan_olahan SET identitas_alat_angkut=$2, nama_driver=$3, id_po_customer=$4, no_po_customer=$5 WHERE id=$1",
    )
        .bind(id.as_i64().unwrap_or(0) as i32)
        .bind(opsi(&d, "identitas_alat_angkut")?)
        .bind(opsi(&d, "nama_driver")?)
        .bind(po_customer.as_ref().map(|x| x.0))
        .bind(po_customer.as_ref().map(|x| x.1.clone()))
        .persistent(false)
        .execute(&mut *c)
        .await
        .map_err(db::galat_db)?;
    for (i, alokasi_item) in items.iter().zip(&alok) {
        let mut p = Param::default();
        let w = [
            p.ikat_str(&id.to_string()),
            p.ikat_str(INDUSTRI_NAMA),
            p.ikat(i.kelompok_jenis.clone()),
            p.ikat(i.jenis_kayu.clone()),
            p.ikat(ft_opsi(i.tebal)),
            p.ikat(ft_opsi(i.lebar)),
            p.ikat(ft_opsi(i.panjang)),
            p.ikat(i.keping.map(|k| k.to_string())),
            p.ikat_str(&ft(i.volume)),
            p.ikat(ft_opsi(i.berat)),
            p.ikat(i.no_po_ko.clone()),
            p.ikat(i.keterangan.clone()),
        ];
        let r_item = sql_satu(
            &mut c,
            &p,
            &format!(
                "INSERT INTO t_penjualan_olahan_item
                    (penjualan_id, industri_nama, kelompok_jenis, jenis_kayu, tebal_cm, lebar_cm, panjang_m,
                     jumlah_keping, volume_m3, berat_ton, no_po_ko, keterangan)
                 VALUES ({}::int, {}, {}, {}, {}::numeric, {}::numeric, {}::numeric, {}::int, {}::numeric,
                         {}::numeric, {}, {}) RETURNING id",
                w[0], w[1], w[2], w[3], w[4], w[5], w[6], w[7], w[8], w[9], w[10], w[11]
            ),
        )
        .await?;
        let item_id = r_item.get("id").cloned().unwrap_or(Value::Null).to_string();
        for (po, v) in alokasi_item {
            let mut p = Param::default();
            let a = [
                p.ikat_str(&id.to_string()),
                p.ikat_str(&item_id),
                p.ikat_str(INDUSTRI_NAMA),
                p.ikat_str(po),
                p.ikat(i.kelompok_jenis.clone()),
                p.ikat_str(&ft(*v)),
            ];
            sql_jalan(
                &mut c,
                &p,
                &format!(
                    "INSERT INTO t_penjualan_olahan_po (penjualan_id, item_id, industri_nama, no_po_ko, kelompok_jenis, volume_m3)
                     VALUES ({}::int, {}::int, {}, {}, {}, {}::numeric)",
                    a[0], a[1], a[2], a[3], a[4], a[5]
                ),
            )
            .await?;
        }
    }
    c.commit().await.map_err(db::galat_db)?;
    jawab(StatusCode::CREATED, json!({ "ok": true, "id": id, "nilai": nilai, "volume_m3": vol, "item": items.len() }))
}

async fn jual_detail(u: AuthUser, State(s): State<AppState>, Path(sid): Path<i32>) -> Hasil {
    u.butuh_industri(&s.pool).await?;
    crate::skema_tambahan::pastikan(&s.pool).await;
    let mut p = Param::default();
    let (id, nama) = (p.ikat_str(&sid.to_string()), p.ikat_str(INDUSTRI_NAMA));
    let Some(mut head) = baris1(
        &s,
        &p,
        &format!(
            "SELECT id, tanggal, jenis_produksi, kelompok_jenis, kode_pembeli, pembeli, no_dokumen, no_dkds, no_dko,
                    volume_m3::float AS volume_m3, berat_ton::float AS berat_ton, harga_satuan::float AS harga_satuan,
                    nilai::float AS nilai, tujuan_bongkar, alamat_bongkar, alat_angkut, jenis_kendaraan, keterangan,
                    identitas_alat_angkut, nama_driver, created_by, created_at, kode_tpk, id_po_customer, no_po_customer
             FROM t_penjualan_olahan WHERE id={id}::int AND industri_nama={nama}"
        ),
    )
    .await?
    else {
        return galat(StatusCode::NOT_FOUND, "Penjualan tidak ditemukan");
    };
    let no_dok = t(&head, "no_dokumen").unwrap_or("").trim().to_string();
    let saudara: Vec<Baris> = if !no_dok.is_empty() {
        let mut p = Param::default();
        let (nama, nd) = (p.ikat_str(INDUSTRI_NAMA), p.ikat_str(&no_dok));
        let r = baris(
            &s,
            &p,
            &format!(
                "SELECT id, tanggal, kelompok_jenis, volume_m3::float AS volume_m3, berat_ton::float AS berat_ton,
                        harga_satuan::float AS harga_satuan, nilai::float AS nilai, keterangan
                 FROM t_penjualan_olahan WHERE industri_nama={nama} AND TRIM(no_dokumen)={nd} ORDER BY id"
            ),
        )
        .await?;
        if r.is_empty() { vec![head.clone()] } else { r }
    } else {
        vec![head.clone()]
    };
    let ids: Vec<i64> = saudara.iter().map(|r| r.get("id").and_then(Value::as_i64).unwrap_or(0)).collect();
    let mut p = Param::default();
    let ph: Vec<String> = ids.iter().map(|i| format!("{}::int", p.ikat_str(&i.to_string()))).collect();
    let mut items = baris(
        &s,
        &p,
        &format!(
            "SELECT id, penjualan_id, kelompok_jenis, jenis_kayu, tebal_cm::float AS tebal_cm, lebar_cm::float AS lebar_cm,
                    panjang_m::float AS panjang_m, jumlah_keping, volume_m3::float AS volume_m3,
                    berat_ton::float AS berat_ton, no_po_ko, keterangan
             FROM t_penjualan_olahan_item WHERE penjualan_id IN ({}) ORDER BY penjualan_id, id",
            ph.join(",")
        ),
    )
    .await?;
    let berincian: Vec<i64> = items.iter().map(|i| i.get("penjualan_id").and_then(Value::as_i64).unwrap_or(-1)).collect();
    for r in &saudara {
        let rid = r.get("id").and_then(Value::as_i64).unwrap_or(0);
        if !berincian.contains(&rid) && f(r, "volume_m3") > 0.0 {
            items.push(
                json!({
                    "id": null, "penjualan_id": rid, "kelompok_jenis": r.get("kelompok_jenis"),
                    "jenis_kayu": null, "tebal_cm": null, "lebar_cm": null, "panjang_m": null, "jumlah_keping": null,
                    "volume_m3": r.get("volume_m3"), "berat_ton": r.get("berat_ton"),
                    "no_po_ko": null, "keterangan": r.get("keterangan"), "tanpa_rincian": true,
                })
                .as_object()
                .cloned()
                .unwrap(),
            );
        }
    }
    // ringkasan per kelompok jenis (urut kemunculan lalu diurut menurut nama)
    let mut per: Vec<(String, f64, f64, i64)> = Vec::new();
    for i in &items {
        let k = t(i, "kelompok_jenis").filter(|x| !x.is_empty()).unwrap_or("(tanpa kelompok)").to_string();
        match per.iter_mut().find(|x| x.0 == k) {
            Some(e) => {
                e.1 = bulat(e.1 + f(i, "volume_m3"), 4);
                e.2 = bulat(e.2 + f(i, "berat_ton"), 4);
                e.3 += 1;
            }
            None => per.push((k, bulat(0.0 + f(i, "volume_m3"), 4), bulat(0.0 + f(i, "berat_ton"), 4), 1)),
        }
    }
    per.sort_by(|a, b| a.0.cmp(&b.0));
    if saudara.len() > 1 {
        head.insert("volume_m3".into(), json!(bulat(saudara.iter().map(|r| f(r, "volume_m3")).sum(), 4)));
        let b = bulat(saudara.iter().map(|r| f(r, "berat_ton")).sum(), 4);
        head.insert("berat_ton".into(), if b != 0.0 { json!(b) } else { Value::Null });
        let n = bulat2(saudara.iter().map(|r| f(r, "nilai")).sum());
        head.insert("nilai".into(), if n != 0.0 { json!(n) } else { Value::Null });
        let mut kset: Vec<Option<&str>> = Vec::new();
        for r in &saudara {
            let k = t(r, "kelompok_jenis");
            if !kset.contains(&k) {
                kset.push(k);
            }
        }
        head.insert("kelompok_jenis".into(), if kset.len() == 1 { json!(kset[0]) } else { Value::Null });
    }
    jawab(
        StatusCode::OK,
        json!({
            "header": head, "items": items,
            "per_kelompok": per.iter().map(|(k, v, b, n)| json!({"kelompok_jenis": k, "volume_m3": v, "berat_ton": b, "jml": n})).collect::<Vec<_>>(),
            "ids": ids, "jml_dokumen": saudara.len(),
        }),
    )
}

/// Superadmin mengisi/mengganti PO penjualan yang sudah tersimpan (semua baris satu dokumen sekaligus).
/// `id_po_customer` null = lepas PO. Volume & stok tidak disentuh.
async fn jual_ubah_po(u: AuthUser, State(s): State<AppState>, Badan(d): Badan) -> Hasil {
    u.butuh_role("superadmin")?;
    crate::skema_tambahan::pastikan(&s.pool).await;
    let mut ids: Vec<i32> = d
        .get("ids")
        .and_then(Value::as_array)
        .map(|a| a.iter().filter_map(|x| x.as_i64().and_then(|n| i32::try_from(n).ok())).collect())
        .unwrap_or_default();
    ids.sort_unstable();
    ids.dedup();
    if ids.is_empty() {
        return galat(StatusCode::BAD_REQUEST, "Penjualan belum dipilih");
    }
    let id_po = match d.get("id_po_customer") {
        None | Some(Value::Null) => None,
        Some(v) => match v.as_i64().and_then(|n| i32::try_from(n).ok()) {
            Some(n) => Some(n),
            None => return galat(StatusCode::BAD_REQUEST, "No. PO/Kontrak tidak sah"),
        },
    };
    let mut tx = db::transaksi(&s.pool, &u.uid()).await?;
    let sql = if id_po.is_some() {
        "UPDATE t_penjualan_olahan j SET id_po_customer = po.id, no_po_customer = po.no_po_kontrak
           FROM m_customer_po po JOIN m_customer c ON c.id = po.id_customer
          WHERE po.id = $3 AND c.kode_customer = j.kode_pembeli AND j.id = ANY($1) AND j.industri_nama = $2"
    } else {
        "UPDATE t_penjualan_olahan SET id_po_customer = NULL, no_po_customer = NULL
          WHERE id = ANY($1) AND industri_nama = $2 AND $3::int IS NULL"
    };
    let n = sqlx::query(sql)
        .bind(&ids)
        .bind(INDUSTRI_NAMA)
        .bind(id_po)
        .persistent(false)
        .execute(&mut *tx)
        .await
        .map_err(db::galat_db)?
        .rows_affected();
    // sebagian baris tak cocok = batalkan semua (transaksi dibuang)
    if n != ids.len() as u64 {
        return galat(StatusCode::BAD_REQUEST, "PO bukan milik pembeli penjualan ini, atau penjualan tidak ditemukan");
    }
    tx.commit().await.map_err(db::galat_db)?;
    jawab(StatusCode::OK, json!({ "ok": true, "diubah": n }))
}

async fn jual_hapus(u: AuthUser, State(s): State<AppState>, Path(sid): Path<i32>) -> Hasil {
    u.butuh_industri(&s.pool).await?;
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    let mut p = Param::default();
    let (id, nama) = (p.ikat_str(&sid.to_string()), p.ikat_str(INDUSTRI_NAMA));
    let n = sql_jalan(&mut c, &p, &format!("DELETE FROM t_penjualan_olahan WHERE id={id}::int AND industri_nama={nama}")).await?;
    if n == 0 {
        return galat(StatusCode::NOT_FOUND, "Data tidak ditemukan");
    }
    jawab(StatusCode::OK, json!({ "ok": true }))
}

// ═══ DKDS kayu olahan ════════════════════════════════════════

pub const JENIS_URUT: [&str; 3] = ["gergajian", "serpih", "chipper"];

pub fn jenis_label(j: &str) -> String {
    match j {
        "gergajian" => "Kayu Gergajian".into(),
        "serpih" => "Kayu Serpih".into(),
        "chipper" => "Kayu Chipper".into(),
        x => x.to_string(),
    }
}

async fn dkds_daftar(u: AuthUser, State(s): State<AppState>, Query(a): Q) -> Hasil {
    u.butuh_industri(&s.pool).await?;
    crate::skema_tambahan::pastikan(&s.pool).await;
    let tpk = tpk_arg(&a);
    let mut p = Param::default();
    let mut w = vec![format!("d.industri_nama={}", p.ikat_str(INDUSTRI_NAMA))];
    if let Some(x) = &tpk {
        w.push(format!("d.kode_tpk={}", p.ikat_str(x)));
    }
    let angka = |k: &str| -> Result<Option<i64>, ApiError> {
        match arg(&a, k) {
            "" => Ok(None),
            x => Ok(Some(int_py(Some(&Value::String(x.to_string()))).ok_or_else(galat_500)?)),
        }
    };
    if let Some(th) = angka("tahun")? {
        w.push(format!("EXTRACT(YEAR FROM d.tanggal)={}::int", p.ikat_str(&th.to_string())));
    }
    if let Some(b) = angka("bulan")? {
        w.push(format!("EXTRACT(MONTH FROM d.tanggal)={}::int", p.ikat_str(&b.to_string())));
    }
    let rows = baris(
        &s,
        &p,
        &format!(
            "SELECT d.id, d.no_dkds, d.tanggal, d.penerima, d.tujuan, d.alat_angkut, d.jenis_kendaraan, d.no_skshhk,
                    d.jenis_dokumen, d.identitas_alat_angkut, d.nama_driver,
                    d.keterangan, d.kode_tpk, COUNT(i.id)::int AS n_item,
                    COALESCE(STRING_AGG(DISTINCT i.jenis_produksi, ', '), '') AS jenis,
                    ROUND(COALESCE(SUM(i.volume_m3),0)::numeric,4)::float AS volume_m3,
                    ROUND(COALESCE(SUM(i.berat_ton),0)::numeric,4)::float AS berat_ton,
                    COALESCE(SUM(i.jumlah_keping),0)::bigint AS keping
             FROM t_dkds d LEFT JOIN t_dkds_item i ON i.dkds_id = d.id
             WHERE {} GROUP BY d.id ORDER BY d.tanggal DESC, d.id DESC",
            w.join(" AND ")
        ),
    )
    .await?;
    jawab(StatusCode::OK, json!(rows))
}

/// `stok_olahan(tpk=)`: {jenis: (per_kelompok, total)} siap kirim = produksi − penjualan − DKDS.
/// Kelompok yang hanya muncul di pengeluaran ikut tampil (negatif) supaya selisihnya terlihat.
pub async fn stok_olahan(c: &mut PgConnection, tpk: Option<&str>) -> Result<StokJenis, ApiError> {
    let pm = crate::industri::produksi_olahan(&mut *c, tpk, None).await?;
    let (jm, km) = crate::industri::keluar_olahan(&mut *c, tpk, None).await?;
    let semua: std::collections::BTreeSet<_> = pm.keys().chain(jm.keys()).chain(km.keys()).cloned().collect();
    let mut out = StokJenis::new();
    for key in semua {
        let (j, k) = (key.0.clone(), key.1.clone());
        let e = out.entry(j).or_insert_with(|| (BTreeMap::new(), 0.0));
        let ambil = |m: &crate::industri::PerJenisKel| m.get(&key).copied().unwrap_or(0.0);
        let sisa = bulat(ambil(&pm) - ambil(&jm) - ambil(&km), 4);
        if k != "-" {
            e.0.insert(k, sisa);
        }
        e.1 = bulat(e.1 + sisa, 4);
    }
    Ok(out)
}

async fn dkds_stok(u: AuthUser, State(s): State<AppState>, Query(a): Q) -> Hasil {
    u.butuh_industri(&s.pool).await?;
    let st = stok_olahan(&mut *koneksi(&s).await?, tpk_arg(&a).as_deref()).await?;
    jawab(StatusCode::OK, stok_ke_json(&st))
}

pub async fn detail_dkds(s: &AppState, id: i32) -> Result<Option<(Baris, Vec<Baris>)>, ApiError> {
    let mut p = Param::default();
    let (i, nama) = (p.ikat_str(&id.to_string()), p.ikat_str(INDUSTRI_NAMA));
    let Some(head) = baris1(s, &p, &format!("SELECT * FROM t_dkds WHERE id={i}::int AND industri_nama={nama}")).await? else {
        return Ok(None);
    };
    let mut p = Param::default();
    let i = p.ikat_str(&id.to_string());
    let items = baris(
        s,
        &p,
        &format!(
            "SELECT id, jenis_produksi, kelompok_jenis, jenis_kayu, tebal_cm, lebar_cm, panjang_m, jumlah_keping,
                    volume_m3, berat_ton, keterangan
             FROM t_dkds_item WHERE dkds_id={i}::int ORDER BY jenis_produksi, id"
        ),
    )
    .await?;
    Ok(Some((head, items)))
}

async fn dkds_detail(u: AuthUser, State(s): State<AppState>, Path(did): Path<i32>) -> Hasil {
    u.butuh_industri(&s.pool).await?;
    crate::skema_tambahan::pastikan(&s.pool).await;
    match detail_dkds(&s, did).await? {
        Some((h, i)) => jawab(StatusCode::OK, json!({ "header": h, "items": i })),
        None => galat(StatusCode::NOT_FOUND, "DKDS tidak ditemukan"),
    }
}

/// Baris item DKDS: (jenis, kelompok, jenis_kayu, tebal, lebar, panjang, keping, volume, berat, keterangan).
type ItemDkds = (String, Option<String>, Option<String>, Option<f64>, Option<f64>, Option<f64>, Option<i64>, f64, Option<f64>, Option<String>);

/// `hitung_volume_gergajian`.
fn volume_gergajian(t_: Option<f64>, l: Option<f64>, p: Option<f64>, k: Option<i64>) -> f64 {
    let (t_, l, p, k) = (t_.unwrap_or(0.0), l.unwrap_or(0.0), p.unwrap_or(0.0), k.unwrap_or(0) as f64);
    if t_ <= 0.0 || l <= 0.0 || p <= 0.0 || k <= 0.0 {
        return 0.0;
    }
    bulat(t_ / 100.0 * l / 100.0 * p * k, 4)
}

/// `_dkds_items`: (daftar, total).
fn dkds_items(payload: Option<&Value>) -> Result<(Vec<ItemDkds>, f64), ApiError> {
    let arr: Vec<Value> = match payload {
        Some(Value::Array(a)) => a.clone(),
        v if !benar(v) => vec![],
        _ => return Err(galat_500()),
    };
    let (mut out, mut total) = (Vec::new(), 0.0);
    for it in arr {
        let Value::Object(it) = it else { return Err(galat_500()) };
        let jenis = strip_atau_kosong(it.get("jenis_produksi"))?.to_lowercase();
        if !JENIS_PRODUKSI.contains(&jenis.as_str()) {
            continue;
        }
        let (tebal, lebar) = (num(it.get("tebal_cm")), num(it.get("lebar_cm")));
        let (pjg, keping) = (num(it.get("panjang_m")), int_lunak(it.get("jumlah_keping")));
        let mut vol = num(it.get("volume_m3"));
        if jenis == "gergajian" && vol.map(|v| v == 0.0).unwrap_or(true) {
            vol = Some(volume_gergajian(tebal, lebar, pjg, keping));
        }
        let vol = bulat(vol.unwrap_or(0.0), 4);
        let berat = num(it.get("berat_ton"));
        // volume negatif menambah stok: lolos karena berat terisi
        if vol < 0.0 || berat.is_some_and(|b| b < 0.0) || keping.is_some_and(|k| !(0..=1_000_000).contains(&k)) {
            return Err(ApiError::new(StatusCode::BAD_REQUEST, "Volume, berat, dan jumlah keping DKDS tidak boleh negatif (keping maks. 1.000.000)"));
        }
        if vol <= 0.0 && berat.map(|b| b == 0.0).unwrap_or(true) {
            continue;
        }
        total += vol;
        out.push((jenis, opsi(&it, "kelompok_jenis")?, opsi(&it, "jenis_kayu")?, tebal, lebar, pjg, keping, vol, berat, opsi(&it, "keterangan")?));
    }
    Ok((out, bulat(total, 4)))
}

/// `_cek_stok_dkds`: pesan galat bila volume melebihi stok di TPK asal.
async fn cek_stok_dkds(
    c: &mut PgConnection,
    items: &[ItemDkds],
    exclude: Option<i32>,
    tpk: Option<&str>,
) -> Result<Option<String>, ApiError> {
    let mut butuh: Vec<((String, String), f64)> = Vec::new();
    for it in items {
        let key = (it.0.clone(), it.1.clone().filter(|x| !x.is_empty()).unwrap_or_else(|| "-".into()));
        match butuh.iter_mut().find(|x| x.0 == key) {
            Some(e) => e.1 = bulat(e.1 + it.7, 4),
            None => butuh.push((key, bulat(0.0 + it.7, 4))),
        }
    }
    let mut stok = stok_olahan(&mut *c, tpk).await?;
    if let Some(did) = exclude {
        let mut p = Param::default();
        let (i, nama) = (p.ikat_str(&did.to_string()), p.ikat_str(INDUSTRI_NAMA));
        let rows = baris_di(
            &mut *c,
            &p,
            &format!(
                "SELECT jenis_produksi AS jenis, COALESCE(kelompok_jenis,'-') AS kel, COALESCE(SUM(volume_m3),0)::float AS v
                 FROM t_dkds_item WHERE dkds_id={i}::int AND industri_nama={nama} GROUP BY 1,2"
            ),
        )
        .await?;
        for r in rows {
            let (j, k) = (t(&r, "jenis").unwrap_or("").to_string(), t(&r, "kel").unwrap_or("").to_string());
            let e = stok.entry(j).or_insert_with(|| (BTreeMap::new(), 0.0));
            if k != "-" {
                let v = e.0.get(&k).copied().unwrap_or(0.0);
                e.0.insert(k, bulat(v + f(&r, "v"), 4));
            }
            e.1 = bulat(e.1 + f(&r, "v"), 4);
        }
    }
    // rincian tanpa kelompok dan berkelompok memakai stok yang sama: jumlahnya per jenis ikut dibatasi
    let mut per_jenis: BTreeMap<String, f64> = BTreeMap::new();
    for ((jenis, _), vol) in &butuh {
        let e = per_jenis.entry(jenis.clone()).or_insert(0.0);
        *e = bulat(*e + vol, 4);
    }
    butuh.extend(per_jenis.into_iter().map(|(j, v)| ((j, "-".to_string()), v)));
    for ((jenis, kel), vol) in butuh {
        let (per, total) = stok.get(&jenis).cloned().unwrap_or_default();
        let tersedia = if kel != "-" { per.get(&kel).copied().unwrap_or(0.0) } else { total };
        if vol > tersedia + 1e-6 {
            let ket = if kel != "-" { format!(" kelompok {kel}") } else { String::new() };
            return Ok(Some(format!(
                "Stok {}{ket} tidak cukup - tersedia {} m3, diminta {} m3.",
                jenis_label(&jenis), fmt_ribu(tersedia, 4), fmt_ribu(vol, 4)
            )));
        }
    }
    Ok(None)
}

/// Rincian DKDS yang sudah tersimpan (cukup kolom untuk cek stok).
async fn item_tersimpan(c: &mut PgConnection, did: i32) -> Result<Vec<ItemDkds>, ApiError> {
    let mut p = Param::default();
    let i = p.ikat_str(&did.to_string());
    let rows = baris_di(
        &mut *c,
        &p,
        &format!("SELECT jenis_produksi, kelompok_jenis, COALESCE(volume_m3,0)::float AS v FROM t_dkds_item WHERE dkds_id={i}::int"),
    )
    .await?;
    Ok(rows
        .iter()
        .map(|r| {
            (t(r, "jenis_produksi").unwrap_or("").to_string(), t(r, "kelompok_jenis").map(String::from), None, None, None, None, None, f(r, "v"), None, None)
        })
        .collect())
}

async fn sisip_item_dkds(c: &mut PgConnection, did: i64, it: &ItemDkds) -> Result<(), ApiError> {
    let mut p = Param::default();
    let v = [
        p.ikat_str(&did.to_string()),
        p.ikat_str(INDUSTRI_NAMA),
        p.ikat_str(&it.0),
        p.ikat(it.1.clone()),
        p.ikat(it.2.clone()),
        p.ikat(ft_opsi(it.3)),
        p.ikat(ft_opsi(it.4)),
        p.ikat(ft_opsi(it.5)),
        p.ikat(it.6.map(|k| k.to_string())),
        p.ikat_str(&ft(it.7)),
        p.ikat(ft_opsi(it.8)),
        p.ikat(it.9.clone()),
    ];
    sql_jalan(
        c,
        &p,
        &format!(
            "INSERT INTO t_dkds_item (dkds_id, industri_nama, jenis_produksi, kelompok_jenis, jenis_kayu, tebal_cm, lebar_cm,
                                      panjang_m, jumlah_keping, volume_m3, berat_ton, keterangan)
             VALUES ({}::int, {}, {}, {}, {}, {}::numeric, {}::numeric, {}::numeric, {}::int, {}::numeric, {}::numeric, {})",
            v[0], v[1], v[2], v[3], v[4], v[5], v[6], v[7], v[8], v[9], v[10], v[11]
        ),
    )
    .await?;
    Ok(())
}

async fn dkds_buat(u: AuthUser, State(s): State<AppState>, Badan(d): Badan) -> Hasil {
    u.butuh_industri(&s.pool).await?;
    crate::skema_tambahan::pastikan(&s.pool).await;
    let no = strip_atau_kosong(d.get("no_dkds"))?;
    let tanggal = strip_atau_kosong(d.get("tanggal"))?;
    if no.is_empty() {
        return galat(StatusCode::BAD_REQUEST, "No. DKDS wajib diisi");
    }
    if tanggal.is_empty() {
        return galat(StatusCode::BAD_REQUEST, "Tanggal wajib diisi");
    }
    let mut p = Param::default();
    let (nama, n) = (p.ikat_str(INDUSTRI_NAMA), p.ikat_str(&no));
    if baris1(&s, &p, &format!("SELECT 1 FROM t_dkds WHERE industri_nama={nama} AND no_dkds={n}")).await?.is_some() {
        return galat(StatusCode::CONFLICT, &format!("No. DKDS {no} sudah ada"));
    }
    let (items, total) = dkds_items(d.get("items"))?;
    if items.is_empty() {
        return galat(StatusCode::BAD_REQUEST, "Minimal 1 rincian produk (volume/berat) wajib diisi");
    }
    let tpk = tpk_pilih(d.get("kode_tpk"), Some(&items[0].0)).unwrap_or_default();
    // cek stok di dalam transaksi, di bawah kunci stok bersama (DKDS ganda / serentak dengan penjualan)
    let mut tx = db::transaksi(&s.pool, &u.uid()).await?;
    kunci_stok_olahan(&mut tx).await?;
    if let Some(m) = cek_stok_dkds(&mut tx, &items, None, Some(&tpk)).await? {
        return galat(StatusCode::BAD_REQUEST, &m);
    }
    let mut p = Param::default();
    let v = [
        p.ikat_str(INDUSTRI_NAMA),
        p.ikat_str(&no),
        p.ikat_str(&tanggal),
        p.ikat(opsi(&d, "penerima")?),
        p.ikat(opsi(&d, "tujuan")?),
        p.ikat(opsi(&d, "alamat_tujuan")?),
        p.ikat(opsi(&d, "alat_angkut")?),
        p.ikat(opsi(&d, "jenis_kendaraan")?),
        p.ikat(opsi(&d, "no_skshhk")?),
        p.ikat(opsi(&d, "keterangan")?),
        p.ikat(username(&u)),
        p.ikat_str(&tpk),
    ];
    let row = sql_satu(
        &mut tx,
        &p,
        &format!(
            "INSERT INTO t_dkds (industri_nama, no_dkds, tanggal, penerima, tujuan, alamat_tujuan, alat_angkut,
                                jenis_kendaraan, no_skshhk, keterangan, created_by, kode_tpk)
             VALUES ({}, {}, {}::date, {}, {}, {}, {}, {}, {}, {}, {}, {}) RETURNING id",
            v[0], v[1], v[2], v[3], v[4], v[5], v[6], v[7], v[8], v[9], v[10], v[11]
        ),
    )
    .await?;
    let did = row.get("id").and_then(Value::as_i64).unwrap_or(0);
    // DKDS atau AFKIR (kayu olahan afkir), identitas alat angkut & pengemudi (migrasi 0064)
    sqlx::query("UPDATE t_dkds SET jenis_dokumen=$2, identitas_alat_angkut=$3, nama_driver=$4 WHERE id=$1")
        .bind(did as i32)
        .bind(jenis_dokumen_dkds(&d))
        .bind(opsi(&d, "identitas_alat_angkut")?)
        .bind(opsi(&d, "nama_driver")?)
        .persistent(false)
        .execute(&mut *tx)
        .await
        .map_err(db::galat_db)?;
    for it in &items {
        sisip_item_dkds(&mut tx, did, it).await?;
    }
    tx.commit().await.map_err(db::galat_db)?;
    jawab(StatusCode::CREATED, json!({ "ok": true, "id": did, "volume_m3": total }))
}

async fn dkds_ubah(u: AuthUser, State(s): State<AppState>, Path(did): Path<i32>, Badan(d): Badan) -> Hasil {
    u.butuh_industri(&s.pool).await?;
    crate::skema_tambahan::pastikan(&s.pool).await;
    let dipilih = tpk_pilih(d.get("kode_tpk"), None);
    let (items, total) = dkds_items(d.get("items"))?;
    let mut tx = db::transaksi(&s.pool, &u.uid()).await?;
    kunci_stok_olahan(&mut tx).await?;
    let mut p = Param::default();
    let (i, nama) = (p.ikat_str(&did.to_string()), p.ikat_str(INDUSTRI_NAMA));
    let Some(head) = baris_di(&mut tx, &p, &format!("SELECT id, kode_tpk FROM t_dkds WHERE id={i}::int AND industri_nama={nama}"))
        .await?
        .into_iter()
        .next()
    else {
        return galat(StatusCode::NOT_FOUND, "DKDS tidak ditemukan");
    };
    let tpk_lama = t(&head, "kode_tpk").map(String::from);
    let tpk = dipilih.clone().or_else(|| tpk_lama.clone());
    let pindah = tpk != tpk_lama;
    // pindah TPK tanpa mengirim rincian: rincian tersimpan diperiksa terhadap stok TPK tujuan
    let diperiksa = if items.is_empty() && pindah { item_tersimpan(&mut tx, did).await? } else { items.clone() };
    if !diperiksa.is_empty() {
        // volume DKDS ini hanya dikembalikan ke stok TPK asalnya
        let kecuali = (!pindah).then_some(did);
        if let Some(m) = cek_stok_dkds(&mut tx, &diperiksa, kecuali, tpk.as_deref()).await? {
            return galat(StatusCode::BAD_REQUEST, &m);
        }
    }
    let mut p = Param::default();
    let mut sets: Vec<String> = Vec::new();
    if d.contains_key("jenis_dokumen") {
        sets.push(format!("jenis_dokumen={}", p.ikat_str(&jenis_dokumen_dkds(&d))));
    }
    for fld in ["no_dkds", "tanggal", "penerima", "tujuan", "alamat_tujuan", "alat_angkut", "jenis_kendaraan", "no_skshhk", "keterangan",
                "identitas_alat_angkut", "nama_driver"] {
        if d.contains_key(fld) {
            let v = opsi(&d, fld)?;
            if fld == "tanggal" && v.is_none() {
                continue;
            }
            let ph = p.ikat(v);
            sets.push(if fld == "tanggal" { format!("{fld}={ph}::date") } else { format!("{fld}={ph}") });
        }
    }
    if let Some(x) = &dipilih {
        sets.push(format!("kode_tpk={}", p.ikat_str(x)));
    }
    if !sets.is_empty() {
        let (i, nama) = (p.ikat_str(&did.to_string()), p.ikat_str(INDUSTRI_NAMA));
        sql_jalan(&mut tx, &p, &format!("UPDATE t_dkds SET {} WHERE id={i}::int AND industri_nama={nama}", sets.join(", "))).await?;
    }
    if !items.is_empty() {
        let mut p = Param::default();
        let i = p.ikat_str(&did.to_string());
        sql_jalan(&mut tx, &p, &format!("DELETE FROM t_dkds_item WHERE dkds_id={i}::int")).await?;
        for it in &items {
            sisip_item_dkds(&mut tx, did as i64, it).await?;
        }
    }
    tx.commit().await.map_err(db::galat_db)?;
    jawab(StatusCode::OK, json!({ "ok": true, "id": did, "volume_m3": total }))
}

/// `jenis_dokumen` DKDS (bawaan) atau AFKIR.
fn jenis_dokumen_dkds(d: &Map<String, Value>) -> String {
    match d.get("jenis_dokumen").and_then(Value::as_str).map(|x| x.trim().to_uppercase()) {
        Some(x) if x == "AFKIR" => "AFKIR".into(),
        _ => "DKDS".into(),
    }
}

async fn dkds_hapus(u: AuthUser, State(s): State<AppState>, Path(did): Path<i32>) -> Hasil {
    u.butuh_industri(&s.pool).await?;
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    let mut p = Param::default();
    let (i, nama) = (p.ikat_str(&did.to_string()), p.ikat_str(INDUSTRI_NAMA));
    let n = sql_jalan(&mut c, &p, &format!("DELETE FROM t_dkds WHERE id={i}::int AND industri_nama={nama}")).await?;
    if n == 0 {
        return galat(StatusCode::NOT_FOUND, "DKDS tidak ditemukan");
    }
    jawab(StatusCode::OK, json!({ "ok": true }))
}

// ═══ mutasi kayu olahan (LMKO) ═══════════════════════════════

/// `hitung_mutasi_olahan(tahun, bulan, tpk)`.
pub async fn hitung_mutasi_olahan(s: &AppState, tahun: i64, bulan: i64, tpk: Option<&str>) -> Result<Value, ApiError> {
    let hari_akhir = |y: i64, m: i64| -> i64 {
        let (ny, nm) = if m == 12 { (y + 1, 1) } else { (y, m + 1) };
        chrono::NaiveDate::from_ymd_opt(ny as i32, nm as u32, 1)
            .and_then(|d| d.pred_opt())
            .map(|d| d.day() as i64)
            .unwrap_or(31)
    };
    let first = format!("{tahun}-{bulan:02}-01");
    let last = format!("{tahun}-{bulan:02}-{:02}", hari_akhir(tahun, bulan));
    let q_prod = |kondisi: &str, p: &mut Param| -> String {
        let tp = tpk.map(|x| format!(" AND p.kode_tpk={}", p.ikat_str(x))).unwrap_or_default();
        format!(
            "SELECT p.jenis_produksi AS jenis, COALESCE(h.kelompok_jenis,'-') AS kel,
                    COALESCE(SUM(h.volume_olahan_m3),0)::float AS vol, COALESCE(SUM(h.berat_ton),0)::float AS berat
             FROM t_produksi_hasil h JOIN t_produksi p ON p.id=h.produksi_id
             WHERE h.industri_nama={} AND {kondisi}{tp} GROUP BY 1,2",
            p.ikat_str(INDUSTRI_NAMA)
        )
    };
    let q_dkds = |kondisi: &str, p: &mut Param| -> String {
        let td = tpk.map(|x| format!(" AND d.kode_tpk={}", p.ikat_str(x))).unwrap_or_default();
        format!(
            "SELECT i.jenis_produksi AS jenis, COALESCE(i.kelompok_jenis,'-') AS kel,
                    COALESCE(SUM(i.volume_m3),0)::float AS vol, COALESCE(SUM(i.berat_ton),0)::float AS berat,
                    COUNT(DISTINCT d.id)::int AS n_dkds
             FROM t_dkds_item i JOIN t_dkds d ON d.id = i.dkds_id
             WHERE i.industri_nama={} AND {kondisi}{td} GROUP BY 1,2",
            p.ikat_str(INDUSTRI_NAMA)
        )
    };
    let jalan = |kind: u8, kondisi: String, a: String, b: Option<String>| async move {
        let mut p = Param::default();
        let ka = kondisi.replace("{a}", &p.ikat_str(&a));
        let ka = match &b { Some(x) => ka.replace("{b}", &p.ikat_str(x)), None => ka };
        let sql = if kind == 0 { q_prod(&ka, &mut p) } else { q_dkds(&ka, &mut p) };
        baris(s, &p, &sql).await
    };
    let prod_awal = jalan(0, "p.tanggal < {a}::date".into(), first.clone(), None).await?;
    let prod_bln = jalan(0, "NOT p.saldo_awal AND p.tanggal BETWEEN {a}::date AND {b}::date".into(), first.clone(), Some(last.clone())).await?;
    let dkds_awal = jalan(1, "d.tanggal < {a}::date".into(), first.clone(), None).await?;
    let dkds_bln = jalan(1, "d.tanggal BETWEEN {a}::date AND {b}::date".into(), first.clone(), Some(last.clone())).await?;

    let m = |rows: &[Baris]| -> BTreeMap<(String, String), Baris> {
        rows.iter().map(|r| ((t(r, "jenis").unwrap_or("").to_string(), t(r, "kel").unwrap_or("").to_string()), r.clone())).collect()
    };
    let (pa, ka, pb, kb) = (m(&prod_awal), m(&dkds_awal), m(&prod_bln), m(&dkds_bln));
    let mut keys: Vec<(String, String)> = pa.keys().chain(ka.keys()).chain(pb.keys()).chain(kb.keys()).cloned().collect();
    keys.sort_by_key(|k| (JENIS_URUT.iter().position(|x| *x == k.0).unwrap_or(9), k.1.clone()));
    keys.dedup();
    let vol = |mp: &BTreeMap<(String, String), Baris>, k: &(String, String), kol: &str| mp.get(k).map(|r| f(r, kol)).unwrap_or(0.0);
    let (mut ta, mut tm, mut tk, mut tz) = (0.0, 0.0, 0.0, 0.0);
    let mut rows = Vec::new();
    for k in &keys {
        let awal = bulat(vol(&pa, k, "vol") - vol(&ka, k, "vol"), 4);
        let masuk = bulat(vol(&pb, k, "vol"), 4);
        let keluar = bulat(vol(&kb, k, "vol"), 4);
        rows.push(json!({
            "jenis": k.0, "jenis_label": jenis_label(&k.0), "kelompok": k.1, "saldo_awal": awal, "masuk": masuk,
            "keluar": keluar, "saldo_akhir": bulat(awal + masuk - keluar, 4),
            "berat_masuk": bulat(vol(&pb, k, "berat"), 4), "berat_keluar": bulat(vol(&kb, k, "berat"), 4),
            "n_dkds": kb.get(k).and_then(|r| r.get("n_dkds").and_then(Value::as_i64)).unwrap_or(0),
        }));
        ta += awal;
        tm += masuk;
        tk += keluar;
        tz += awal + masuk - keluar;
    }
    Ok(json!({
        "tahun": tahun, "bulan": bulan, "tpk": tpk, "rows": rows,
        "total": { "awal": bulat(ta, 4), "masuk": bulat(tm, 4), "keluar": bulat(tk, 4), "akhir": bulat(tz, 4) },
    }))
}

/// `tahun`/`bulan` dari query: gagal salah satu → keduanya hari ini.
pub fn tahun_bulan(a: &HashMap<String, String>) -> (i64, i64) {
    let hari = hari_ini();
    let baca = |k: &str, b: i64| -> Option<i64> {
        match arg(a, k) {
            "" => Some(b),
            x => int_py(Some(&Value::String(x.to_string()))),
        }
    };
    match (baca("tahun", hari.year() as i64), baca("bulan", hari.month() as i64)) {
        (Some(t), Some(b)) => (t, b),
        _ => (hari.year() as i64, hari.month() as i64),
    }
}

async fn mutasi_olahan(u: AuthUser, State(s): State<AppState>, Query(a): Q) -> Hasil {
    u.butuh_industri(&s.pool).await?;
    let (tahun, bulan) = tahun_bulan(&a);
    let v = hitung_mutasi_olahan(&s, tahun, bulan.clamp(1, 12), tpk_arg(&a).as_deref()).await?;
    jawab(StatusCode::OK, v)
}

// ═══ BAP penjualan kayu olahan ═══════════════════════════════

pub const JENIS_BA_OLAHAN: &str = "BASTK_OLAHAN";

/// `nomor_bap_olahan(urut, tanggal, jenis, awalan)`: 08/BAPKG/PBPHH-ITCIKU/0110/2026.
pub fn nomor_bap_olahan(urut: &str, tgl: chrono::NaiveDate, jenis: Option<&str>, awalan: &str) -> String {
    let singkat = match jenis.unwrap_or("").to_lowercase().as_str() {
        "gergajian" => "KG",
        "serpih" => "KS",
        "chipper" => "KC",
        _ => "KO",
    };
    format!("{}/{awalan}{singkat}/PBPHH-ITCIKU/{}/{}", urut.trim(), tgl.format("%d%m"), tgl.year())
}

/// `_penjualan_olahan(pid)`: (penjualan, item) atau None.
async fn penjualan_olahan_lengkap(s: &AppState, pid: i64) -> Result<Option<(Baris, Vec<Baris>)>, ApiError> {
    let mut p = Param::default();
    let (i, nama) = (p.ikat_str(&pid.to_string()), p.ikat_str(INDUSTRI_NAMA));
    let Some(pj) = baris1(s, &p, &format!("SELECT * FROM t_penjualan_olahan WHERE id={i}::int AND industri_nama={nama}")).await? else {
        return Ok(None);
    };
    let item = baris(
        s,
        &p,
        &format!(
            "SELECT kelompok_jenis, jenis_kayu, tebal_cm, lebar_cm, panjang_m, jumlah_keping, volume_m3, berat_ton,
                    no_po_ko, keterangan
             FROM t_penjualan_olahan_item WHERE penjualan_id={i}::int AND industri_nama={nama} ORDER BY id"
        ),
    )
    .await?;
    Ok(Some((pj, item)))
}

/// `_bap_olahan(id_ba)`: (ba, penjualan, item) atau None.
pub(crate) async fn bap_olahan(s: &AppState, id_ba: &str) -> Result<Option<(Baris, Baris, Vec<Baris>)>, ApiError> {
    let mut p = Param::default();
    let (n, j) = (p.ikat_str(id_ba), p.ikat_str(JENIS_BA_OLAHAN));
    let Some(ba) = baris1(
        s,
        &p,
        &format!(
            "SELECT b.*, b.tanggal_ba::text AS tanggal_iso, d.id_kayu FROM t_berita_acara b JOIN t_ba_detail d ON d.id_ba = b.id
             WHERE b.no_ba={n} AND b.jenis_ba={j} AND d.id_kayu LIKE 'OLAHAN-%'"
        ),
    )
    .await?
    else {
        return Ok(None);
    };
    let pid: i64 = t(&ba, "id_kayu").and_then(|k| k.split_once('-')).and_then(|(_, x)| x.parse().ok()).ok_or_else(galat_500)?;
    Ok(penjualan_olahan_lengkap(s, pid).await?.map(|(p, i)| (ba, p, i)))
}

async fn bap_daftar(u: AuthUser, State(s): State<AppState>, Query(a): Q) -> Hasil {
    u.butuh_industri(&s.pool).await?;
    let tpk = tpk_arg(&a);
    let mut p = Param::default();
    let (j, nama) = (p.ikat_str(JENIS_BA_OLAHAN), p.ikat_str(INDUSTRI_NAMA));
    let w = tpk.as_ref().map(|x| format!(" AND o.kode_tpk = {}", p.ikat_str(x))).unwrap_or_default();
    let rows = baris(
        &s,
        &p,
        &format!(
            "SELECT b.no_ba AS id_ba, b.nomor_ba, b.tanggal_ba, b.perihal, b.status, b.pihak_pertama, b.jabatan_pertama,
                    b.pihak_kedua, b.petugas_industri, b.ganis_pkgr, b.no_reg_ganis_pkgr,
                    b.tujuan_pembeli AS tujuan_bongkar, b.alamat_pembeli AS alamat_bongkar, b.no_kontrak,
                    b.total_batang AS jumlah_keping, b.total_volume AS volume_m3, b.created_at, b.created_by,
                    o.id AS penjualan_id, o.no_dokumen, o.pembeli, o.jenis_produksi, o.tanggal AS tanggal_jual,
                    o.tujuan_bongkar, o.kode_tpk
             FROM t_berita_acara b
             JOIN t_ba_detail d ON d.id_ba = b.id AND d.id_kayu LIKE 'OLAHAN-%'
             JOIN t_penjualan_olahan o ON o.id = CAST(SUBSTRING(d.id_kayu FROM 8) AS INTEGER)
             WHERE b.jenis_ba = {j} AND o.industri_nama = {nama}{w}
             ORDER BY b.tanggal_ba DESC, b.created_at DESC"
        ),
    )
    .await?;
    jawab(StatusCode::OK, json!(rows))
}

async fn bap_tersedia(u: AuthUser, State(s): State<AppState>, Query(a): Q) -> Hasil {
    u.butuh_industri(&s.pool).await?;
    let tpk = tpk_arg(&a);
    let mut p = Param::default();
    let (j, nama) = (p.ikat_str(JENIS_BA_OLAHAN), p.ikat_str(INDUSTRI_NAMA));
    let w = tpk.as_ref().map(|x| format!(" AND o.kode_tpk = {}", p.ikat_str(x))).unwrap_or_default();
    let rows = baris(
        &s,
        &p,
        &format!(
            "SELECT o.id, o.tanggal, o.no_dokumen, o.pembeli, o.jenis_produksi, o.kelompok_jenis, o.tujuan_bongkar,
                    o.kode_tpk, ROUND(COALESCE(o.volume_m3,0)::numeric,4)::float AS volume_m3,
                    (SELECT COALESCE(SUM(i.jumlah_keping),0)::bigint FROM t_penjualan_olahan_item i WHERE i.penjualan_id = o.id) AS keping,
                    EXISTS (SELECT 1 FROM t_ba_detail d JOIN t_berita_acara b ON b.id = d.id_ba
                            WHERE d.id_kayu = 'OLAHAN-' || o.id AND b.jenis_ba = {j}) AS ada_bap
             FROM t_penjualan_olahan o WHERE o.industri_nama = {nama}{w}
             ORDER BY o.tanggal DESC, o.id DESC LIMIT 300"
        ),
    )
    .await?;
    jawab(StatusCode::OK, json!(rows))
}

async fn bap_detail(u: AuthUser, State(s): State<AppState>, Path(id_ba): Path<String>) -> Hasil {
    u.butuh_industri(&s.pool).await?;
    let Some((mut ba, pj, item)) = bap_olahan(&s, &id_ba).await? else {
        return galat(StatusCode::NOT_FOUND, "BAP tidak ditemukan");
    };
    ba.remove("id_kayu");
    ba.remove("tanggal_iso");
    jawab(StatusCode::OK, json!({ "ba": ba, "penjualan": pj, "item": item }))
}

async fn bap_buat(u: AuthUser, State(s): State<AppState>, Badan(d): Badan) -> Hasil {
    u.butuh_industri(&s.pool).await?;
    for (fld, lbl) in [
        ("penjualan_id", "Penjualan olahan"), ("nomor_urut", "Nomor urut"), ("tanggal_ba", "Tanggal"),
        ("pihak_pertama", "Diserahkan oleh"), ("pihak_kedua", "Diterima oleh"),
    ] {
        if !benar(d.get(fld)) {
            return galat(StatusCode::BAD_REQUEST, &format!("{lbl} wajib diisi"));
        }
    }
    let Some(pid) = int_py(d.get("penjualan_id")) else {
        return galat(StatusCode::BAD_REQUEST, "Penjualan olahan tidak valid");
    };
    let Some((pj, item)) = penjualan_olahan_lengkap(&s, pid).await? else {
        return galat(StatusCode::NOT_FOUND, "Penjualan olahan tidak ditemukan");
    };
    let tgl_teks_in: String = str_py(d.get("tanggal_ba").unwrap()).chars().take(10).collect();
    let Some(tgl) = tgl_iso(&tgl_teks_in) else {
        return galat(StatusCode::BAD_REQUEST, "Tanggal tidak valid");
    };
    let urut = str_py(d.get("nomor_urut").unwrap()).trim().to_string();
    let no_ba = format!("{urut}-BAO-{}", tgl.format("%d%m%Y"));
    let nomor_ba = if benar(d.get("nomor_ba")) {
        str_py(d.get("nomor_ba").unwrap())
    } else {
        nomor_bap_olahan(&urut, tgl, t(&pj, "jenis_produksi"), "BAST")
    };

    let mut p = Param::default();
    let n = p.ikat_str(&no_ba);
    if baris1(&s, &p, &format!("SELECT 1 FROM t_berita_acara WHERE no_ba={n}")).await?.is_some() {
        return galat(StatusCode::BAD_REQUEST, &format!("Nomor urut {urut} sudah dipakai pada tanggal itu"));
    }
    let mut p = Param::default();
    let (k, j) = (p.ikat_str(&format!("OLAHAN-{pid}")), p.ikat_str(JENIS_BA_OLAHAN));
    if baris1(
        &s,
        &p,
        &format!("SELECT 1 FROM t_ba_detail d JOIN t_berita_acara b ON b.id=d.id_ba WHERE d.id_kayu={k} AND b.jenis_ba={j}"),
    )
    .await?
    .is_some()
    {
        return galat(StatusCode::BAD_REQUEST, "Penjualan ini sudah punya BAP");
    }

    bap_buat_benar(&s, &u, &d, pid, &pj, &item, tgl, &urut, &no_ba, &nomor_ba).await
}

/// Penulisan BAP sesuai urutan parameter `INSERT` Flask (petugas_p2lhp ← no_reg_ganisph, keterangan ← petugas_industri, dst).
#[allow(clippy::too_many_arguments)]
async fn bap_buat_benar(
    s: &AppState,
    u: &AuthUser,
    d: &Map<String, Value>,
    pid: i64,
    pj: &Baris,
    item: &[Baris],
    tgl: chrono::NaiveDate,
    urut: &str,
    no_ba: &str,
    nomor_ba: &str,
) -> Hasil {
    let _ = urut;
    let keping: i64 = item.iter().map(|x| num(x.get("jumlah_keping")).map(|v| v as i64).unwrap_or(0)).sum();
    let volume = bulat(t(pj, "volume_m3").and_then(|x| x.parse::<f64>().ok()).unwrap_or(0.0), 4);
    let perihal = format!(
        "Serah Terima Kayu Olahan - {} - {}",
        t(pj, "no_dokumen").filter(|x| !x.is_empty()).unwrap_or("-"),
        t(pj, "pembeli").filter(|x| !x.is_empty()).unwrap_or("-")
    );
    let pilih = |k: &str, bawaan: Option<&str>| -> Option<String> {
        if benar(d.get(k)) { Some(str_py(d.get(k).unwrap())) } else { bawaan.map(String::from) }
    };
    let alamat = pilih("alamat_bongkar", t(pj, "alamat_bongkar"));
    let tujuan = pilih("tujuan_bongkar", t(pj, "tujuan_bongkar"));
    let mut tx = db::transaksi(&s.pool, &u.uid()).await?;
    let mut p = Param::default();
    let v = [
        p.ikat_str(no_ba),
        p.ikat_str(nomor_ba),
        p.ikat_str(&tgl_teks(tgl)),
        p.ikat_str(JENIS_BA_OLAHAN),
        p.ikat_str(&perihal),
        p.ikat(Some(str_py(d.get("pihak_pertama").unwrap()))),
        p.ikat(Some(str_py(d.get("pihak_kedua").unwrap()))),
        p.ikat_str(&keping.to_string()),
        p.ikat_str(&ft(volume)),
        p.ikat(t(pj, "kode_tpk").map(String::from)),
        p.ikat(opsi(d, "petugas_industri")?),
        p.ikat(opsi(d, "no_reg_ganisph")?),
        p.ikat(u.uid().parse::<i32>().ok().map(|x| x.to_string())),
        p.ikat(alamat),
        p.ikat(tujuan),
        p.ikat(t(pj, "pembeli").map(String::from)),
        p.ikat(opsi(d, "jabatan_pertama")?),
        p.ikat(opsi(d, "petugas_industri")?),
        p.ikat(opsi(d, "ganis_pkgr")?),
        p.ikat(opsi(d, "no_reg_ganis_pkgr")?),
        p.ikat(opsi(d, "no_kontrak")?),
    ];
    // Flask: VALUES(no_ba, nomor_ba, tanggal, jenis, perihal, pihak_pertama, pihak_kedua, keping, volume, kode_tpk,
    //   petugas_p2lhp, keterangan, 'Draft', created_by, alamat_pembeli, lokasi_bongkar, tujuan_pembeli, jabatan_pertama,
    //   petugas_industri, ganis_pkgr, no_reg_ganis_pkgr, no_kontrak) dengan nilai berurutan seperti tuple Python.
    let sisip = sql_satu(
        &mut tx,
        &p,
        &format!(
            "INSERT INTO t_berita_acara
                (no_ba, nomor_ba, tanggal_ba, jenis_ba, perihal, pihak_pertama, pihak_kedua, total_batang, total_volume,
                 kode_tpk, petugas_p2lhp, keterangan, status, created_by, alamat_pembeli, lokasi_bongkar, tujuan_pembeli,
                 jabatan_pertama, petugas_industri, ganis_pkgr, no_reg_ganis_pkgr, no_kontrak)
             VALUES ({}, {}, {}::date, {}, {}, {}, {}, {}::int, {}::numeric, {}, {}, {}, 'Draft', {}::int, {}, {}, {}, {},
                     {}, {}, {}, {}) RETURNING id",
            v[0], v[1], v[2], v[3], v[4], v[5], v[6], v[7], v[8], v[9], v[10], v[11], v[12], v[13], v[14], v[15], v[16],
            v[17], v[18], v[19], v[20]
        ),
    )
    .await?;
    let ba_id = sisip.get("id").and_then(Value::as_i64).unwrap_or(0);
    let mut p = Param::default();
    let (i, k, vol, ket) = (
        p.ikat_str(&ba_id.to_string()),
        p.ikat_str(&format!("OLAHAN-{pid}")),
        p.ikat_str(&ft(volume)),
        p.ikat(if benar(d.get("keterangan")) { Some(str_py(d.get("keterangan").unwrap())) } else { None }),
    );
    sql_jalan(
        &mut tx,
        &p,
        &format!("INSERT INTO t_ba_detail(id_ba,id_kayu,volume_m3,keterangan) VALUES ({i}::int,{k},{vol}::numeric,{ket})"),
    )
    .await?;
    tx.commit().await.map_err(db::galat_db)?;
    jawab(StatusCode::CREATED, json!({ "ok": true, "id_ba": no_ba, "nomor_ba": nomor_ba, "jumlah_keping": keping, "volume_m3": volume }))
}

async fn bap_sunting(u: AuthUser, State(s): State<AppState>, Path(id_ba): Path<String>, Badan(d): Badan) -> Hasil {
    u.butuh_industri(&s.pool).await?;
    let Some((ba, pj, _)) = bap_olahan(&s, &id_ba).await? else {
        return galat(StatusCode::NOT_FOUND, "BAP tidak ditemukan");
    };
    if t(&ba, "status") != Some("Draft") {
        return galat(StatusCode::BAD_REQUEST, "Hanya BAP berstatus Draft yang bisa disunting");
    }
    // teks(f, lama): bila kunci ada → str(nilai).strip() or None, selain itu nilai lama
    let teks = |fld: &str, lama: Option<&str>| -> Option<String> {
        match d.get(fld) {
            Some(v) => kosong_jadi_none(str_py(v).trim().to_string()),
            None => lama.map(String::from),
        }
    };
    let tgl_str: String = if benar(d.get("tanggal_ba")) {
        str_py(d.get("tanggal_ba").unwrap()).chars().take(10).collect()
    } else {
        t(&ba, "tanggal_iso").unwrap_or("").chars().take(10).collect()
    };
    let Some(tgl) = tgl_iso(&tgl_str) else {
        return galat(StatusCode::BAD_REQUEST, "Tanggal tidak valid");
    };
    let no_ba_lama = t(&ba, "no_ba").unwrap_or("").to_string();
    let urut_lama = no_ba_lama.split("-BAO-").next().unwrap_or("").to_string();
    let urut = if benar(d.get("nomor_urut")) { str_py(d.get("nomor_urut").unwrap()).trim().to_string() } else { urut_lama };
    let no_ba_baru = format!("{urut}-BAO-{}", tgl.format("%d%m%Y"));
    let ba_id = ba.get("id").and_then(Value::as_i64).unwrap_or(0);
    if no_ba_baru != no_ba_lama {
        let mut p = Param::default();
        let (n, i) = (p.ikat_str(&no_ba_baru), p.ikat_str(&ba_id.to_string()));
        if baris1(&s, &p, &format!("SELECT 1 FROM t_berita_acara WHERE no_ba={n} AND id<>{i}::int")).await?.is_some() {
            return galat(StatusCode::BAD_REQUEST, &format!("Nomor urut {urut} sudah dipakai pada tanggal itu"));
        }
    }
    let nomor_ba = if no_ba_baru == no_ba_lama {
        t(&ba, "nomor_ba").map(String::from)
    } else {
        Some(nomor_bap_olahan(&urut, tgl, t(&pj, "jenis_produksi"), "BAST"))
    };
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    let mut p = Param::default();
    let v = [
        p.ikat_str(&no_ba_baru),
        p.ikat(nomor_ba.clone()),
        p.ikat_str(&tgl_teks(tgl)),
        p.ikat(teks("pihak_pertama", t(&ba, "pihak_pertama"))),
        p.ikat(teks("jabatan_pertama", t(&ba, "jabatan_pertama"))),
        p.ikat(teks("pihak_kedua", t(&ba, "pihak_kedua"))),
        p.ikat(teks("petugas_industri", t(&ba, "petugas_industri"))),
        p.ikat(teks("petugas_industri", t(&ba, "petugas_p2lhp"))),
        p.ikat(teks("ganis_pkgr", t(&ba, "ganis_pkgr"))),
        p.ikat(teks("no_reg_ganis_pkgr", t(&ba, "no_reg_ganis_pkgr"))),
        p.ikat(teks("tujuan_bongkar", t(&ba, "tujuan_pembeli"))),
        p.ikat(teks("alamat_bongkar", t(&ba, "alamat_pembeli"))),
        p.ikat(teks("no_kontrak", t(&ba, "no_kontrak"))),
        p.ikat_str(&ba_id.to_string()),
    ];
    sql_jalan(
        &mut c,
        &p,
        &format!(
            "UPDATE t_berita_acara SET no_ba={}, nomor_ba={}, tanggal_ba={}::date, pihak_pertama={}, jabatan_pertama={},
                    pihak_kedua={}, petugas_industri={}, petugas_p2lhp={}, ganis_pkgr={}, no_reg_ganis_pkgr={},
                    tujuan_pembeli={}, alamat_pembeli={}, no_kontrak={}
             WHERE id={}::int",
            v[0], v[1], v[2], v[3], v[4], v[5], v[6], v[7], v[8], v[9], v[10], v[11], v[12], v[13]
        ),
    )
    .await?;
    jawab(StatusCode::OK, json!({ "ok": true, "id_ba": no_ba_baru, "nomor_ba": nomor_ba }))
}

async fn bap_hapus(u: AuthUser, State(s): State<AppState>, Path(id_ba): Path<String>) -> Hasil {
    u.butuh_industri(&s.pool).await?;
    let Some((ba, _, _)) = bap_olahan(&s, &id_ba).await? else {
        return galat(StatusCode::NOT_FOUND, "BAP tidak ditemukan");
    };
    if t(&ba, "status") != Some("Draft") {
        return galat(StatusCode::BAD_REQUEST, "Hanya BAP berstatus Draft yang bisa dihapus");
    }
    let id = ba.get("id").and_then(Value::as_i64).unwrap_or(0).to_string();
    let mut tx = db::transaksi(&s.pool, &u.uid()).await?;
    let mut p = Param::default();
    let i = p.ikat_str(&id);
    sql_jalan(&mut tx, &p, &format!("DELETE FROM t_ba_detail WHERE id_ba={i}::int")).await?;
    sql_jalan(&mut tx, &p, &format!("DELETE FROM t_berita_acara WHERE id={i}::int")).await?;
    tx.commit().await.map_err(db::galat_db)?;
    jawab(StatusCode::OK, json!({ "ok": true }))
}
