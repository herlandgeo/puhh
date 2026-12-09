//! `/api/customer/*` — bagian TULIS, padanan `routes/customer.py`.
//! Aturan penerjemahan sama dengan `master_tulis.rs` (nilai teks + cast di SQL, semantik Python).

use crate::auth::AppState;
use crate::customer::{blok_perpanjangan, blok_po, f0, po_milik};
use crate::db::{self, Param};
use crate::guard::{ApiError, AuthUser};
use crate::py::{benar, int_py, repr_float, sql, str_py, teks_strip, Badan};
use axum::{
    extract::{Path, State},
    http::StatusCode,
    response::{IntoResponse, Response},
    routing::{post, put},
    Json, Router,
};
use serde_json::{json, Map, Value};
use std::collections::{HashMap, HashSet};

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/customer", post(tambah_customer))
        .route("/api/customer/{id}", put(edit_customer).delete(delete_customer))
        .route("/api/customer/{id}/po", post(tambah_po))
        .route("/api/customer/{id}/po/{po}", put(edit_po).delete(delete_po))
        .route("/api/customer/{id}/po/{po}/blok", put(simpan_po_blok))
        .route("/api/customer/{id}/po/{po}/perpanjangan", post(tambah_perpanjangan))
        .route("/api/customer/{id}/perpanjangan/{pp}", put(edit_perpanjangan).delete(delete_perpanjangan))
        .route("/api/customer/{id}/lokasi", post(tambah_lokasi))
        .route("/api/customer/{id}/lokasi/{lok}", put(edit_lokasi).delete(delete_lokasi))
}

type Hasil = Result<Response, ApiError>;
type D = Map<String, Value>;
const IZIN: &str = "master_customer";

fn ok_json(v: Value) -> Hasil {
    Ok(Json(v).into_response())
}
fn dibuat(v: Value) -> Hasil {
    Ok((StatusCode::CREATED, Json(v)).into_response())
}
fn galat<T>(status: StatusCode, msg: &str) -> Result<T, ApiError> {
    Err(ApiError::new(status, msg))
}
fn baris(r: Option<db::Baris>) -> Value {
    r.map(Value::Object).unwrap_or(Value::Null)
}
/// `d.get(k) or None`.
fn atau_none(d: &D, k: &str) -> Option<String> {
    if benar(d.get(k)) { sql(d.get(k)) } else { None }
}
/// `d[f] if d[f] != "" else None`.
fn kosong_none(v: &Value) -> Option<String> {
    if v.as_str() == Some("") { None } else { sql(Some(v)) }
}
/// `repr(v)` Python untuk pesan galat.
fn repr_py(v: &Value) -> String {
    match v {
        Value::String(s) if s.contains('\'') && !s.contains('"') => format!("\"{s}\""),
        Value::String(s) => format!("'{}'", s.replace('\\', "\\\\").replace('\'', "\\'")),
        other => str_py(other),
    }
}

// ── validasi rincian blok ──────────────────────────────────

const BLOK_KOLOM: [&str; 6] = ["volume_meranti_m3", "volume_rc_m3", "volume_ki_m3", "harga_meranti_rp", "harga_rc_rp", "harga_ki_rp"];

/// `_angka_blok`: kosong → None; angka ≥ 0 → round(n, 4); selain itu galat berpesan.
fn angka_blok(v: Option<&Value>, label: &str) -> Result<Option<f64>, String> {
    match v {
        None | Some(Value::Null) => return Ok(None),
        Some(Value::String(s)) if s.trim().is_empty() => return Ok(None),
        _ => {}
    }
    let v = v.unwrap();
    let n: f64 = str_py(v).replace(',', ".").trim().parse().map_err(|_| format!("{label} bukan angka ({})", repr_py(v)))?;
    if !n.is_finite() || n < 0.0 {
        return Err(format!("{label} harus angka >= 0"));
    }
    Ok(Some(crate::dashboard::round_py(n, 4)))
}

struct BlokBersih {
    kode_blok: String,
    keterangan: Option<String>,
    nilai: [Option<f64>; 6],
}

/// `validasi_blok`: batas `None` = tanpa batas, `Some(0)` = batas sah.
fn validasi_blok(daftar: &Value, master: &[String], batas: [Option<f64>; 2], batas_nama: &str) -> Result<Vec<BlokBersih>, String> {
    let Value::Array(daftar) = daftar else {
        return Err("Rincian blok harus berupa daftar".into());
    };
    let peta: HashMap<String, &String> = master.iter().map(|k| (k.trim().to_lowercase(), k)).collect();
    let mut hasil = Vec::new();
    let mut terlihat = HashSet::new();
    for (i, b) in daftar.iter().enumerate() {
        let i = i + 1;
        let Value::Object(b) = b else {
            return Err(format!("Baris blok {i} tidak valid"));
        };
        let masukan = if benar(b.get("kode_blok")) { str_py(&b["kode_blok"]).trim().to_string() } else { String::new() };
        if masukan.is_empty() {
            return Err(format!("Baris blok {i}: pilih blok"));
        }
        let Some(kode) = peta.get(&masukan.to_lowercase()) else {
            return Err(format!("Blok '{masukan}' tidak ada di master Blok RKT"));
        };
        if !terlihat.insert(kode.to_lowercase()) {
            return Err(format!("Blok '{kode}' diisi dua kali"));
        }
        let mut nilai = [None; 6];
        for (j, f) in BLOK_KOLOM.iter().enumerate() {
            nilai[j] = angka_blok(b.get(*f), &format!("{kode}: {}", f.replace('_', " ")))?;
        }
        let ket = if benar(b.get("keterangan")) { Some(str_py(&b["keterangan"]).trim().to_string()).filter(|s| !s.is_empty()) } else { None };
        hasil.push(BlokBersih { kode_blok: (*kode).clone(), keterangan: ket, nilai });
    }
    for (ki, (kel, j)) in [("Meranti", 0usize), ("RC", 1usize)].iter().enumerate() {
        let total = crate::dashboard::round_py(hasil.iter().map(|x| x.nilai[*j].unwrap_or(0.0)).sum(), 4);
        if let Some(b) = batas[ki] {
            if total > b + 0.0001 {
                return Err(format!("Total volume {kel} per blok ({total:.2} m³) melebihi volume {batas_nama} ({b:.2} m³)"));
            }
        }
    }
    Ok(hasil)
}

async fn master_blok(c: &mut sqlx::PgConnection) -> Result<Vec<String>, ApiError> {
    Ok(db::semua_di(c, sqlx::query("SELECT kode_blok FROM m_blok_rkt"))
        .await?
        .into_iter()
        .filter_map(|r| r.get("kode_blok").and_then(Value::as_str).map(String::from))
        .collect())
}

/// `_tulis_blok` / `_tulis_blok_pp`: upsert (hanya baris yang berubah), hapus yang hilang, satu transaksi.
async fn tulis_blok(s: &AppState, uid: &str, tabel: &str, kolom_induk: &str, induk: i32, bersih: &[BlokBersih]) -> Result<(), ApiError> {
    let mut tx = db::transaksi(&s.pool, uid).await?;
    let cocok = |kol: &str| format!("{tabel}.{kol}");
    let lama = BLOK_KOLOM.iter().map(|k| cocok(k)).chain(std::iter::once(cocok("keterangan"))).collect::<Vec<_>>().join(", ");
    let baru = BLOK_KOLOM.iter().map(|k| format!("EXCLUDED.{k}")).chain(std::iter::once("EXCLUDED.keterangan".into())).collect::<Vec<_>>().join(", ");
    let q = format!(
        "INSERT INTO {tabel}
           ({kolom_induk}, kode_blok, volume_meranti_m3, volume_rc_m3, volume_ki_m3,
            harga_meranti_rp, harga_rc_rp, harga_ki_rp, keterangan)
         VALUES ($1,$2,$3::numeric,$4::numeric,$5::numeric,$6::numeric,$7::numeric,$8::numeric,$9)
         ON CONFLICT ({kolom_induk}, kode_blok) DO UPDATE SET
           volume_meranti_m3 = EXCLUDED.volume_meranti_m3, volume_rc_m3 = EXCLUDED.volume_rc_m3,
           volume_ki_m3 = EXCLUDED.volume_ki_m3, harga_meranti_rp = EXCLUDED.harga_meranti_rp,
           harga_rc_rp = EXCLUDED.harga_rc_rp, harga_ki_rp = EXCLUDED.harga_ki_rp,
           keterangan = EXCLUDED.keterangan, updated_at = NOW()
         WHERE ({lama}) IS DISTINCT FROM ({baru})"
    );
    for b in bersih {
        let mut qq = sqlx::query(&q).bind(induk).bind(&b.kode_blok);
        for n in b.nilai {
            qq = qq.bind(n.map(repr_float));
        }
        db::jalankan(&mut tx, qq.bind(&b.keterangan)).await?;
    }
    let kode: Vec<String> = bersih.iter().map(|b| b.kode_blok.clone()).collect();
    db::jalankan(
        &mut tx,
        sqlx::query(&format!("DELETE FROM {tabel} WHERE {kolom_induk}=$1 AND NOT (kode_blok = ANY($2))")).bind(induk).bind(kode),
    )
    .await?;
    tx.commit().await.map_err(db::galat_db)
}

fn galat_validasi(e: String) -> ApiError {
    ApiError::new(StatusCode::BAD_REQUEST, &e)
}

// ── PO ─────────────────────────────────────────────────────

async fn simpan_po_blok(u: AuthUser, State(s): State<AppState>, Path((id, po)): Path<(i32, i32)>, Badan(d): Badan) -> Hasil {
    u.butuh_role("operator")?;
    u.butuh_izin(&s.pool, IZIN).await?;
    let mut c = s.pool.acquire().await.map_err(db::galat_db)?;
    if !po_milik(&mut c, id, po).await? {
        return galat(StatusCode::NOT_FOUND, "PO tidak ditemukan");
    }
    let master = master_blok(&mut c).await?;
    // Rincian blok PO = kontrak awal per blok; batas = volume efektif PO − yang sudah dialokasikan perpanjangan.
    let ef = db::satu(
        &mut c,
        sqlx::query(
            "SELECT (COALESCE(po.volume_meranti_m3,0) + COALESCE((SELECT SUM(pp.volume_meranti_m3)
                         FROM m_customer_perpanjangan pp WHERE pp.id_po = po.id),0))::float AS meranti,
                    (COALESCE(po.volume_rc_m3,0) + COALESCE((SELECT SUM(pp.volume_rc_m3)
                         FROM m_customer_perpanjangan pp WHERE pp.id_po = po.id),0))::float AS rc
             FROM m_customer_po po WHERE po.id=$1",
        )
        .bind(po),
    )
    .await?
    .unwrap_or_default();
    let tb = db::satu(
        &mut c,
        sqlx::query(
            "SELECT COALESCE(SUM(eb.volume_meranti_m3),0)::float AS meranti, COALESCE(SUM(eb.volume_rc_m3),0)::float AS rc
             FROM m_customer_perpanjangan_blok eb
             JOIN m_customer_perpanjangan pp ON pp.id = eb.id_perpanjangan
             WHERE pp.id_po = $1",
        )
        .bind(po),
    )
    .await?
    .unwrap_or_default();
    let (tm, tr) = (f0(tb.get("meranti").unwrap_or(&Value::Null)), f0(tb.get("rc").unwrap_or(&Value::Null)));
    let batas_k = |k: &str, t: f64| {
        let e = f0(ef.get(k).unwrap_or(&Value::Null));
        if e != 0.0 { Some((e - t).max(0.0)) } else { None }
    };
    let nama = if tm == 0.0 && tr == 0.0 { "PO" } else { "PO setelah dikurangi rincian blok perpanjangan" };
    let blok = d.get("blok").cloned().unwrap_or(json!([]));
    let bersih = validasi_blok(&blok, &master, [batas_k("meranti", tm), batas_k("rc", tr)], nama).map_err(galat_validasi)?;
    drop(c);
    tulis_blok(&s, &u.uid(), "m_customer_po_blok", "id_po", po, &bersih).await?;
    let mut c = s.pool.acquire().await.map_err(db::galat_db)?;
    ok_json(json!({ "ok": true, "blok": blok_po(&mut c, po).await? }))
}

async fn tambah_po(u: AuthUser, State(s): State<AppState>, Path(id): Path<i32>, Badan(d): Badan) -> Hasil {
    u.butuh_role("operator")?;
    u.butuh_izin(&s.pool, IZIN).await?;
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    if db::satu(&mut c, sqlx::query("SELECT 1 FROM m_customer WHERE id=$1").bind(id)).await?.is_none() {
        return galat(StatusCode::NOT_FOUND, "Customer tidak ditemukan");
    }
    if !benar(d.get("no_po_kontrak")) {
        return galat(StatusCode::BAD_REQUEST, "No. PO/Kontrak wajib diisi");
    }
    let mut bersih = None;
    if benar(d.get("blok")) {
        let master = master_blok(&mut c).await?;
        let vm = angka_blok(d.get("volume_meranti_m3"), "Volume Meranti PO").map_err(galat_validasi)?.filter(|v| *v != 0.0);
        let vr = angka_blok(d.get("volume_rc_m3"), "Volume RC PO").map_err(galat_validasi)?.filter(|v| *v != 0.0);
        bersih = Some(validasi_blok(&d["blok"], &master, [vm, vr], "PO").map_err(galat_validasi)?);
    }
    let atau_nol = |k: &str| if benar(d.get(k)) { sql(d.get(k)) } else { Some("0".into()) };
    let status = if d.contains_key("status") { sql(d.get("status")) } else { Some("Aktif".into()) };
    let r = db::satu(
        &mut c,
        sqlx::query(
            "INSERT INTO m_customer_po
               (id_customer, no_po_kontrak, volume_meranti_m3, volume_rc_m3,
                volume_stapel_meranti_m3, volume_stapel_rc_m3,
                harga_meranti_rp, harga_rc_rp, harga_ki_rp,
                tgl_mulai, tgl_berakhir, status, keterangan)
             VALUES ($1,$2,$3::numeric,$4::numeric,$5::numeric,$6::numeric,$7::numeric,$8::numeric,$9::numeric,
                     $10::date,$11::date,$12,$13) RETURNING *",
        )
        .bind(id)
        .bind(sql(d.get("no_po_kontrak")))
        .bind(atau_none(&d, "volume_meranti_m3"))
        .bind(atau_none(&d, "volume_rc_m3"))
        .bind(atau_none(&d, "volume_stapel_meranti_m3"))
        .bind(atau_none(&d, "volume_stapel_rc_m3"))
        .bind(atau_nol("harga_meranti_rp"))
        .bind(atau_nol("harga_rc_rp"))
        .bind(atau_nol("harga_ki_rp"))
        .bind(atau_none(&d, "tgl_mulai"))
        .bind(atau_none(&d, "tgl_berakhir"))
        .bind(status)
        .bind(sql(d.get("keterangan"))),
    )
    .await?;
    drop(c);
    if let (Some(b), Some(row)) = (bersih.as_ref().filter(|b| !b.is_empty()), r.as_ref()) {
        let po_id = row["id"].as_i64().unwrap_or(0) as i32;
        tulis_blok(&s, &u.uid(), "m_customer_po_blok", "id_po", po_id, b).await?;
    }
    dibuat(json!({ "ok": true, "data": baris(r) }))
}

const KOLOM_PO: [(&str, &str); 12] = [
    ("no_po_kontrak", ""), ("volume_meranti_m3", "::numeric"), ("volume_rc_m3", "::numeric"),
    ("volume_stapel_meranti_m3", "::numeric"), ("volume_stapel_rc_m3", "::numeric"),
    ("harga_meranti_rp", "::numeric"), ("harga_rc_rp", "::numeric"), ("harga_ki_rp", "::numeric"),
    ("tgl_mulai", "::date"), ("tgl_berakhir", "::date"), ("status", ""), ("keterangan", ""),
];

/// UPDATE dinamis: kolom yang ada di `d` saja, nilai "" → NULL.
fn set_dari(d: &D, kolom: &[(&str, &str)], p: &mut Param) -> Vec<String> {
    let mut sets = Vec::new();
    for (f, cast) in kolom {
        if let Some(v) = d.get(*f) {
            let n = p.ikat(kosong_none(v));
            sets.push(format!("{f}={n}{cast}"));
        }
    }
    sets
}

async fn edit_po(u: AuthUser, State(s): State<AppState>, Path((id, po)): Path<(i32, i32)>, Badan(d): Badan) -> Hasil {
    // operator/admin ber-izin boleh mengubah (plugin Pemasaran memutar ulang pengajuan atas nama pengaju); hapus tetap superadmin
    u.butuh_role("operator")?;
    u.butuh_izin(&s.pool, IZIN).await?;
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    if !po_milik(&mut c, id, po).await? {
        return galat(StatusCode::NOT_FOUND, "Tidak ditemukan");
    }
    let mut p = Param::default();
    let mut sets = set_dari(&d, &KOLOM_PO, &mut p);
    if sets.is_empty() {
        return galat(StatusCode::BAD_REQUEST, "Tidak ada perubahan");
    }
    sets.push("updated_at=NOW()".into());
    let w = p.ikat(Some(po.to_string()));
    db::jalankan(&mut c, p.kueri(&format!("UPDATE m_customer_po SET {} WHERE id={w}::int", sets.join(",")))).await?;
    let r = db::satu(&mut c, sqlx::query("SELECT * FROM m_customer_po WHERE id=$1").bind(po)).await?;
    ok_json(json!({ "ok": true, "data": baris(r) }))
}

async fn delete_po(u: AuthUser, State(s): State<AppState>, Path((id, po)): Path<(i32, i32)>) -> Hasil {
    u.butuh_role("superadmin")?;
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    if !po_milik(&mut c, id, po).await? {
        return galat(StatusCode::NOT_FOUND, "Tidak ditemukan");
    }
    db::jalankan(&mut c, sqlx::query("DELETE FROM m_customer_po WHERE id=$1").bind(po)).await?;
    ok_json(json!({ "ok": true }))
}

// ── PERPANJANGAN ───────────────────────────────────────────

/// `_validasi_blok_pp`: total blok ≤ tambahan volume perpanjangan itu sendiri.
async fn validasi_blok_pp(c: &mut sqlx::PgConnection, blok: &Value, vm: Option<&Value>, vr: Option<&Value>) -> Result<Vec<BlokBersih>, ApiError> {
    let master = master_blok(c).await?;
    let bm = angka_blok(vm, "Tambahan Meranti").map_err(galat_validasi)?.filter(|v| *v != 0.0);
    let br = angka_blok(vr, "Tambahan RC").map_err(galat_validasi)?.filter(|v| *v != 0.0);
    validasi_blok(blok, &master, [bm, br], "perpanjangan").map_err(galat_validasi)
}

async fn tambah_perpanjangan(u: AuthUser, State(s): State<AppState>, Path((id, po)): Path<(i32, i32)>, Badan(d): Badan) -> Hasil {
    u.butuh_role("operator")?;
    u.butuh_izin(&s.pool, IZIN).await?;
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    if !po_milik(&mut c, id, po).await? {
        return galat(StatusCode::NOT_FOUND, "PO/Kontrak tidak ditemukan");
    }
    let judul = teks_strip(&d, "judul");
    if judul.is_empty() {
        return galat(StatusCode::BAD_REQUEST, "Judul wajib diisi");
    }
    // blok divalidasi SEBELUM perpanjangan dibuat: tak ada perpanjangan setengah jadi
    let mut bersih = None;
    if benar(d.get("blok")) {
        bersih = Some(validasi_blok_pp(&mut c, &d["blok"], d.get("volume_meranti_m3"), d.get("volume_rc_m3")).await?);
    }
    let tgl_berakhir = atau_none(&d, "tgl_berakhir");
    let r = db::satu(
        &mut c,
        sqlx::query(
            "INSERT INTO m_customer_perpanjangan
               (id_customer, id_po, judul, tgl_mulai, tgl_berakhir, keterangan, volume_meranti_m3, volume_rc_m3,
                harga_meranti_rp, harga_rc_rp)
             VALUES ($1,$2,$3,$4::date,$5::date,$6,$7::numeric,$8::numeric,$9::numeric,$10::numeric) RETURNING *",
        )
        .bind(id)
        .bind(po)
        .bind(&judul)
        .bind(atau_none(&d, "tgl_mulai"))
        .bind(&tgl_berakhir)
        .bind(sql(d.get("keterangan")))
        .bind(atau_none(&d, "volume_meranti_m3"))
        .bind(atau_none(&d, "volume_rc_m3"))
        .bind(atau_none(&d, "harga_meranti_rp"))
        .bind(atau_none(&d, "harga_rc_rp")),
    )
    .await?;
    drop(c);
    if let (Some(b), Some(row)) = (bersih.as_ref().filter(|b| !b.is_empty()), r.as_ref()) {
        let pp = row["id"].as_i64().unwrap_or(0) as i32;
        tulis_blok(&s, &u.uid(), "m_customer_perpanjangan_blok", "id_perpanjangan", pp, b).await?;
    }
    // Perpanjangan = memperpanjang masa berlaku PO → update tgl_berakhir PO.
    if tgl_berakhir.is_some() {
        let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
        db::jalankan(
            &mut c,
            sqlx::query("UPDATE m_customer_po SET tgl_berakhir=$1::date, updated_at=NOW() WHERE id=$2").bind(&tgl_berakhir).bind(po),
        )
        .await?;
    }
    dibuat(json!({ "ok": true, "data": baris(r) }))
}

const KOLOM_PP: [(&str, &str); 8] = [
    ("judul", ""), ("tgl_mulai", "::date"), ("tgl_berakhir", "::date"), ("keterangan", ""),
    ("volume_meranti_m3", "::numeric"), ("volume_rc_m3", "::numeric"),
    ("harga_meranti_rp", "::numeric"), ("harga_rc_rp", "::numeric"),
];

async fn edit_perpanjangan(u: AuthUser, State(s): State<AppState>, Path((id, pp)): Path<(i32, i32)>, Badan(d): Badan) -> Hasil {
    u.butuh_role("operator")?;
    u.butuh_izin(&s.pool, IZIN).await?;
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    let Some(saat_ini) = db::satu(
        &mut c,
        sqlx::query("SELECT volume_meranti_m3, volume_rc_m3 FROM m_customer_perpanjangan WHERE id=$1 AND id_customer=$2").bind(pp).bind(id),
    )
    .await?
    else {
        return galat(StatusCode::NOT_FOUND, "Tidak ditemukan");
    };
    let mut p = Param::default();
    let sets = set_dari(&d, &KOLOM_PP, &mut p);

    // Blok dikirim = diganti seluruhnya; tidak dikirim tapi volume berubah = periksa blok tersimpan.
    let ada_blok = d.contains_key("blok");
    let mut bersih: Option<Vec<BlokBersih>> = None;
    if ada_blok || d.contains_key("volume_meranti_m3") || d.contains_key("volume_rc_m3") {
        let blok_masuk = if ada_blok {
            d["blok"].clone()
        } else {
            Value::Array(blok_perpanjangan(&mut c, &[pp]).await?.remove(&(pp as i64)).unwrap_or_default())
        };
        if benar(Some(&blok_masuk)) {
            let vm = if d.contains_key("volume_meranti_m3") { d.get("volume_meranti_m3") } else { saat_ini.get("volume_meranti_m3") };
            let vr = if d.contains_key("volume_rc_m3") { d.get("volume_rc_m3") } else { saat_ini.get("volume_rc_m3") };
            bersih = Some(validasi_blok_pp(&mut c, &blok_masuk, vm, vr).await?);
        } else if ada_blok {
            bersih = Some(Vec::new());
        }
    }
    if sets.is_empty() && !ada_blok {
        return galat(StatusCode::BAD_REQUEST, "Tidak ada perubahan");
    }
    if !sets.is_empty() {
        let w = p.ikat(Some(pp.to_string()));
        db::jalankan(&mut c, p.kueri(&format!("UPDATE m_customer_perpanjangan SET {} WHERE id={w}::int", sets.join(",")))).await?;
    }
    if ada_blok {
        drop(c); // tulis_blok membuka transaksinya sendiri dari pool yang sama
        tulis_blok(&s, &u.uid(), "m_customer_perpanjangan_blok", "id_perpanjangan", pp, &bersih.unwrap_or_default()).await?;
        c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    }
    let r = db::satu(&mut c, sqlx::query("SELECT * FROM m_customer_perpanjangan WHERE id=$1").bind(pp)).await?;
    ok_json(json!({ "ok": true, "data": baris(r) }))
}

async fn delete_perpanjangan(u: AuthUser, State(s): State<AppState>, Path((id, pp)): Path<(i32, i32)>) -> Hasil {
    u.butuh_role("operator")?;
    u.butuh_izin(&s.pool, IZIN).await?;
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    if db::satu(&mut c, sqlx::query("SELECT 1 FROM m_customer_perpanjangan WHERE id=$1 AND id_customer=$2").bind(pp).bind(id))
        .await?
        .is_none()
    {
        return galat(StatusCode::NOT_FOUND, "Tidak ditemukan");
    }
    db::jalankan(&mut c, sqlx::query("DELETE FROM m_customer_perpanjangan WHERE id=$1").bind(pp)).await?;
    ok_json(json!({ "ok": true }))
}

// ── CUSTOMER ───────────────────────────────────────────────

const KOLOM_CUSTOMER: [(&str, &str); 21] = [
    ("nama_customer", ""), ("no_iui", ""), ("no_siup", ""), ("no_npwp", ""),
    ("no_kontrak", ""), ("tgl_kontrak", "::date"), ("tgl_kontrak_berakhir", "::date"), ("nilai_kontrak", "::numeric"),
    ("no_po", ""), ("tgl_po", "::date"), ("alamat", ""), ("kota", ""), ("provinsi", ""),
    ("no_hp", ""), ("no_fax", ""), ("email", ""), ("nama_pic", ""), ("jabatan_pic", ""), ("hp_pic", ""),
    ("status", ""), ("keterangan", ""),
];

/// Status di luar enum merusak view `m_pembeli` (dropdown pembeli semua layar).
fn status_sah(d: &D) -> Result<(), ApiError> {
    match d.get("status").filter(|v| !v.is_null()) {
        None => Ok(()),
        Some(Value::String(t)) if t == "Aktif" || t == "Nonaktif" => Ok(()),
        _ => Err(galat_validasi("Status harus Aktif atau Nonaktif".into())),
    }
}

async fn tambah_customer(u: AuthUser, State(s): State<AppState>, Badan(d): Badan) -> Hasil {
    u.butuh_role("operator")?;
    u.butuh_izin(&s.pool, IZIN).await?;
    for (f, l) in [("kode_customer", "Kode Customer"), ("nama_customer", "Nama Customer")] {
        if !benar(d.get(f)) {
            return galat(StatusCode::BAD_REQUEST, &format!("{l} wajib diisi"));
        }
    }
    status_sah(&d)?;
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    if db::satu(&mut c, sqlx::query("SELECT 1 FROM m_customer WHERE kode_customer=$1").bind(sql(d.get("kode_customer")))).await?.is_some() {
        return galat(StatusCode::CONFLICT, "Kode customer sudah ada");
    }
    // kolom tanggal & nilai: `or None`; lainnya apa adanya; status bawaan "Aktif"
    let mut p = Param::default();
    let mut kolom = vec!["kode_customer".to_string()];
    let mut nilai = vec![p.ikat(sql(d.get("kode_customer")))];
    for (f, cast) in KOLOM_CUSTOMER {
        let v = match f {
            "tgl_kontrak" | "tgl_kontrak_berakhir" | "nilai_kontrak" | "tgl_po" => atau_none(&d, f),
            "status" if !d.contains_key("status") => Some("Aktif".into()),
            _ => sql(d.get(f)),
        };
        kolom.push(f.into());
        nilai.push(format!("{}{cast}", p.ikat(v)));
    }
    let q = format!("INSERT INTO m_customer ({}) VALUES ({}) RETURNING *", kolom.join(", "), nilai.join(","));
    let r = db::satu(&mut c, p.kueri(&q)).await?;
    dibuat(json!({ "ok": true, "data": baris(r) }))
}

async fn edit_customer(u: AuthUser, State(s): State<AppState>, Path(id): Path<i32>, Badan(d): Badan) -> Hasil {
    // operator/admin ber-izin boleh mengubah (plugin Pemasaran memutar ulang pengajuan atas nama pengaju); hapus tetap superadmin
    u.butuh_role("operator")?;
    u.butuh_izin(&s.pool, IZIN).await?;
    status_sah(&d)?;
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    if db::satu(&mut c, sqlx::query("SELECT 1 FROM m_customer WHERE id=$1").bind(id)).await?.is_none() {
        return galat(StatusCode::NOT_FOUND, "Tidak ditemukan");
    }
    let mut p = Param::default();
    let mut sets = set_dari(&d, &KOLOM_CUSTOMER, &mut p);
    if sets.is_empty() {
        return galat(StatusCode::BAD_REQUEST, "Tidak ada perubahan");
    }
    sets.push("updated_at=NOW()".into());
    let w = p.ikat(Some(id.to_string()));
    db::jalankan(&mut c, p.kueri(&format!("UPDATE m_customer SET {} WHERE id={w}::int", sets.join(",")))).await?;
    let r = db::satu(&mut c, sqlx::query("SELECT * FROM m_customer WHERE id=$1").bind(id)).await?;
    ok_json(json!({ "ok": true, "data": baris(r) }))
}

async fn delete_customer(u: AuthUser, State(s): State<AppState>, Path(id): Path<i32>) -> Hasil {
    u.butuh_role("superadmin")?;
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    let Some(cust) = db::satu(&mut c, sqlx::query("SELECT nama_customer FROM m_customer WHERE id=$1").bind(id)).await? else {
        return galat(StatusCode::NOT_FOUND, "Tidak ditemukan");
    };
    // Tautan id_customer/kode, bukan hanya nama: transaksi yang menunjuk customer ini mencegah penghapusan.
    let ada_tx = db::satu(
        &mut c,
        sqlx::query(
            "SELECT 1 FROM t_penjualan WHERE id_customer=$1 OR LOWER(TRIM(pembeli))=LOWER(TRIM($2))
             UNION ALL SELECT 1 FROM t_penjualan_olahan
              WHERE kode_pembeli=(SELECT kode_customer FROM m_customer WHERE id=$1)
             UNION ALL SELECT 1 FROM t_penjualan_stapel WHERE id_customer=$1
             LIMIT 1",
        )
        .bind(id)
        .bind(sql(Some(&cust["nama_customer"]))),
    )
    .await?;
    if ada_tx.is_some() {
        db::jalankan(&mut c, sqlx::query("UPDATE m_customer SET status='Nonaktif',updated_at=NOW() WHERE id=$1").bind(id)).await?;
        return ok_json(json!({ "ok": true, "pesan": "Dinonaktifkan (ada transaksi penjualan)" }));
    }
    db::jalankan(&mut c, sqlx::query("DELETE FROM m_customer WHERE id=$1").bind(id)).await?;
    ok_json(json!({ "ok": true }))
}

// ── LOKASI ─────────────────────────────────────────────────

async fn tambah_lokasi(u: AuthUser, State(s): State<AppState>, Path(id): Path<i32>, Badan(d): Badan) -> Hasil {
    u.butuh_role("operator")?;
    u.butuh_izin(&s.pool, IZIN).await?;
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    if db::satu(&mut c, sqlx::query("SELECT 1 FROM m_customer WHERE id=$1").bind(id)).await?.is_none() {
        return galat(StatusCode::NOT_FOUND, "Customer tidak ditemukan");
    }
    if !matches!(d.get("jenis").and_then(Value::as_str), Some("alamat") | Some("lokasi_bongkar") | Some("tujuan")) {
        return galat(StatusCode::BAD_REQUEST, "Jenis harus: alamat / lokasi_bongkar / tujuan");
    }
    if !benar(d.get("label")) || !benar(d.get("nilai")) {
        return galat(StatusCode::BAD_REQUEST, "Label dan Nilai wajib diisi");
    }
    // int(d.get("urutan") or 0)
    let urutan = if benar(d.get("urutan")) { int_py(d.get("urutan")) } else { Some(0) };
    let Some(urutan) = urutan else {
        return galat(StatusCode::INTERNAL_SERVER_ERROR, "Urutan harus angka");
    };
    let r = db::satu(
        &mut c,
        sqlx::query("INSERT INTO m_customer_lokasi (id_customer, jenis, label, nilai, urutan, aktif) VALUES ($1,$2,$3,$4,$5,TRUE) RETURNING *")
            .bind(id)
            .bind(sql(d.get("jenis")))
            .bind(sql(d.get("label")))
            .bind(sql(d.get("nilai")))
            .bind(urutan as i32),
    )
    .await?;
    dibuat(json!({ "ok": true, "data": baris(r) }))
}

async fn lokasi_milik(c: &mut sqlx::PgConnection, id: i32, lok: i32) -> Result<bool, ApiError> {
    Ok(db::satu(c, sqlx::query("SELECT 1 FROM m_customer_lokasi WHERE id=$1 AND id_customer=$2").bind(lok).bind(id)).await?.is_some())
}

async fn edit_lokasi(u: AuthUser, State(s): State<AppState>, Path((id, lok)): Path<(i32, i32)>, Badan(d): Badan) -> Hasil {
    u.butuh_role("superadmin")?;
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    if !lokasi_milik(&mut c, id, lok).await? {
        return galat(StatusCode::NOT_FOUND, "Tidak ditemukan");
    }
    let mut p = Param::default();
    let sets = set_dari(&d, &[("jenis", ""), ("label", ""), ("nilai", ""), ("urutan", "::int"), ("aktif", "::boolean")], &mut p);
    if sets.is_empty() {
        return galat(StatusCode::BAD_REQUEST, "Tidak ada perubahan");
    }
    let w = p.ikat(Some(lok.to_string()));
    db::jalankan(&mut c, p.kueri(&format!("UPDATE m_customer_lokasi SET {} WHERE id={w}::int", sets.join(",")))).await?;
    let r = db::satu(&mut c, sqlx::query("SELECT * FROM m_customer_lokasi WHERE id=$1").bind(lok)).await?;
    ok_json(json!({ "ok": true, "data": baris(r) }))
}

async fn delete_lokasi(u: AuthUser, State(s): State<AppState>, Path((id, lok)): Path<(i32, i32)>) -> Hasil {
    u.butuh_role("superadmin")?;
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    if !lokasi_milik(&mut c, id, lok).await? {
        return galat(StatusCode::NOT_FOUND, "Tidak ditemukan");
    }
    db::jalankan(&mut c, sqlx::query("DELETE FROM m_customer_lokasi WHERE id=$1").bind(lok)).await?;
    ok_json(json!({ "ok": true }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validasi_blok_seperti_python() {
        let m = vec!["THPB-A 2026".to_string(), "THPB-B 2026".to_string()];
        let ok = validasi_blok(&json!([{"kode_blok": " thpb-a 2026 ", "volume_meranti_m3": "1,23456", "keterangan": " x "}]), &m, [None, None], "PO").unwrap();
        assert_eq!(ok[0].kode_blok, "THPB-A 2026");
        assert_eq!(ok[0].nilai[0], Some(1.2346));
        assert_eq!(ok[0].keterangan.as_deref(), Some("x"));
        let e = |v: Value, b: [Option<f64>; 2]| validasi_blok(&v, &m, b, "PO").err().unwrap();
        assert_eq!(e(json!({}), [None, None]), "Rincian blok harus berupa daftar");
        assert_eq!(e(json!([1]), [None, None]), "Baris blok 1 tidak valid");
        assert_eq!(e(json!([{}]), [None, None]), "Baris blok 1: pilih blok");
        assert_eq!(e(json!([{"kode_blok": "X"}]), [None, None]), "Blok 'X' tidak ada di master Blok RKT");
        assert_eq!(e(json!([{"kode_blok": "THPB-A 2026"}, {"kode_blok": "thpb-a 2026"}]), [None, None]), "Blok 'THPB-A 2026' diisi dua kali");
        assert_eq!(e(json!([{"kode_blok": "THPB-A 2026", "harga_rc_rp": "abc"}]), [None, None]), "THPB-A 2026: harga rc rp bukan angka ('abc')");
        assert_eq!(e(json!([{"kode_blok": "THPB-A 2026", "volume_rc_m3": -1}]), [None, None]), "THPB-A 2026: volume rc m3 harus angka >= 0");
        assert_eq!(
            e(json!([{"kode_blok": "THPB-A 2026", "volume_meranti_m3": 6}, {"kode_blok": "THPB-B 2026", "volume_meranti_m3": 5}]), [Some(10.0), None]),
            "Total volume Meranti per blok (11.00 m³) melebihi volume PO (10.00 m³)"
        );
        assert!(validasi_blok(&json!([{"kode_blok": "THPB-A 2026", "volume_rc_m3": 1}]), &m, [None, Some(0.0)], "PO").is_err());
    }
}
