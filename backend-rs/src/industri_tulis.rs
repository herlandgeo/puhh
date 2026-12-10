//! `/api/industri/*` bagian produksi & bahan baku (tulis) — padanan `routes/industri.py`:
//! `bahan-baku/resolve`, `bahan-baku/pindah`, `produksi` (POST/PUT/DELETE).

use crate::auth::AppState;
use crate::db::{self, Param};
use crate::guard::{ApiError, AuthUser};
use crate::industri::*;
use crate::py::{benar, bulat2, galat_500, str_py, strip_atau_kosong, Badan};
use axum::{
    extract::{Path, State},
    http::StatusCode,
    routing::{delete, post, put},
    Router,
};
use serde_json::{json, Map, Value};
use sqlx::PgConnection;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/industri/bahan-baku/resolve", post(bahan_resolve))
        .route("/api/industri/bahan-baku/pindah", post(bahan_pindah))
        .route("/api/industri/produksi", post(produksi_buat))
        .route("/api/industri/produksi/{pid}", put(produksi_ubah))
        .route("/api/industri/produksi/{pid}", delete(produksi_hapus))
}

/// `(d.get(k) or "").strip() or None`.
fn opsi(d: &Map<String, Value>, k: &str) -> Result<Option<String>, ApiError> {
    let t = strip_atau_kosong(d.get(k))?;
    Ok(if t.is_empty() { None } else { Some(t) })
}

fn ft(x: f64) -> String {
    crate::py::repr_float(x)
}

/// `_resolve_batang_scope(id)`: satu batang di kayu masuk industri (id_kayu, barcode LHP, atau barcode potongan).
pub async fn resolve_batang(s: &AppState, id: &str) -> Result<Option<Baris>, ApiError> {
    let mut p = Param::default();
    let clause = industri_where("p.pembeli", &mut p);
    let i = p.ikat_str(id);
    baris1(
        s,
        &p,
        &format!(
            "SELECT p.id_kayu, p.is_bucking, ROUND(COALESCE(p.volume_jual,0)::numeric,4)::float AS volume,
                    p.no_skshhk, {} AS lokasi_tpk,
                    COALESCE(lb.kelompok_jenis, lbi.kelompok_jenis) AS kelompok_jenis,
                    COALESCE(lb.jenis, lbi.jenis) AS jenis
             FROM t_penjualan p
             LEFT JOIN t_lhp_batang lb  ON lb.id_kayu = p.id_kayu AND p.is_bucking = FALSE
             LEFT JOIN t_bucking    bk  ON bk.id_potongan = p.id_kayu AND p.is_bucking = TRUE
             LEFT JOIN t_lhp_batang lbi ON lbi.id_kayu = bk.id_batang_induk
             WHERE {clause} AND (p.id_kayu = {i} OR lb.id_barcode = {i} OR bk.id_barcode_potongan = {i}) LIMIT 1",
            lokasi_bahan("p", None)
        ),
    )
    .await
}

async fn sudah_dipakai(s: &AppState, row: &Baris) -> Result<bool, ApiError> {
    let mut p = Param::default();
    let (nama, k) = (p.ikat_str(INDUSTRI_NAMA), p.ikat_str(t(row, "id_kayu").unwrap_or("")));
    let b = p.ikat_str(if row.get("is_bucking").and_then(Value::as_bool).unwrap_or(false) { "true" } else { "false" });
    Ok(baris1(
        s,
        &p,
        &format!("SELECT 1 FROM t_produksi_bahan WHERE industri_nama={nama} AND id_kayu={k} AND is_bucking={b}::boolean LIMIT 1"),
    )
    .await?
    .is_some())
}

/// Elemen `ids`: tiap nilai → `str(raw or "").strip()`.
fn daftar_id(v: Option<&Value>) -> Result<Vec<String>, ApiError> {
    match v {
        Some(Value::Array(a)) if a.len() > crate::py::MAKS_ID => {
            Err(ApiError::new(StatusCode::BAD_REQUEST, &format!("Maksimal {} ID sekali kirim", crate::py::MAKS_ID)))
        }
        Some(Value::Array(a)) => Ok(a.iter().map(|x| if benar(Some(x)) { str_py(x).trim().to_string() } else { String::new() }).collect()),
        Some(Value::String(x)) => Ok(vec![x.trim().to_string()]),
        x if !benar(x) => Ok(vec![]),
        _ => Err(galat_500()),
    }
}

async fn bahan_resolve(u: AuthUser, State(s): State<AppState>, Badan(d): Badan) -> Hasil {
    u.butuh_industri(&s.pool).await?;
    let ids = daftar_id(d.get("ids"))?;
    // bila TPK produksi dikirim, bahan baku harus sedang berada di TPK itu
    let tpk = tpk_pilih(d.get("kode_tpk"), None);
    let mut groups: Vec<(String, Vec<Value>, f64, i64)> = Vec::new();
    let mut invalid: Vec<Value> = Vec::new();
    let mut seen: Vec<String> = Vec::new();
    for i in ids {
        if i.is_empty() {
            continue;
        }
        if seen.contains(&i) {
            invalid.push(json!({ "id": i, "reason": "duplikat di input" }));
            continue;
        }
        seen.push(i.clone());
        let Some(row) = resolve_batang(&s, &i).await? else {
            invalid.push(json!({ "id": i, "reason": "tidak ditemukan di kayu masuk Anda" }));
            continue;
        };
        if sudah_dipakai(&s, &row).await? {
            invalid.push(json!({ "id": i, "reason": "sudah dipakai produksi" }));
            continue;
        }
        if let Some(tp) = &tpk {
            if t(&row, "lokasi_tpk") != Some(tp.as_str()) {
                let nama = nama_tpk(&s, t(&row, "lokasi_tpk")).await?;
                invalid.push(json!({ "id": i, "reason": format!("berada di {nama}, bukan di TPK produksi ini") }));
                continue;
            }
        }
        let kel = t(&row, "kelompok_jenis").filter(|x| !x.is_empty()).unwrap_or("?").to_string();
        let vol = f(&row, "volume");
        let entri = json!({
            "id_kayu": row.get("id_kayu"), "is_bucking": row.get("is_bucking"), "volume": row.get("volume"),
            "no_skshhk": row.get("no_skshhk"), "jenis": row.get("jenis"),
        });
        match groups.iter_mut().find(|g| g.0 == kel) {
            Some(g) => {
                g.1.push(entri);
                g.2 = bulat(g.2 + vol, 4);
                g.3 += 1;
            }
            None => groups.push((kel, vec![entri], bulat(0.0 + vol, 4), 1)),
        }
    }
    let groups: Vec<Value> = groups
        .into_iter()
        .map(|(k, b, tv, n)| json!({ "kelompok_jenis": k, "batang": b, "total_volume": tv, "count": n }))
        .collect();
    jawab(StatusCode::OK, json!({ "groups": groups, "invalid": invalid }))
}

async fn bahan_pindah(u: AuthUser, State(s): State<AppState>, Badan(d): Badan) -> Hasil {
    u.butuh_industri(&s.pool).await?;
    let Some(ke) = tpk_pilih(d.get("ke_tpk"), None) else {
        return galat(StatusCode::BAD_REQUEST, "TPK tujuan tidak dikenal");
    };
    let tanggal = {
        let x = strip_atau_kosong(d.get("tanggal"))?;
        if x.is_empty() { tgl_teks(hari_ini()) } else { x }
    };
    let b = tanggal.as_bytes();
    let bentuk_ok = b.len() == 10
        && b.iter().enumerate().all(|(i, c)| if i == 4 || i == 7 { *c == b'-' } else { c.is_ascii_digit() });
    if !bentuk_ok {
        return galat(StatusCode::BAD_REQUEST, "Tanggal harus YYYY-MM-DD");
    }
    let ket = opsi(&d, "keterangan")?;

    // ids: daftar, atau teks dipecah di spasi/koma/titik-koma
    let mut ids: Vec<String> = match d.get("ids") {
        Some(Value::String(x)) => x.split(|c: char| c.is_whitespace() || c == ',' || c == ';').filter(|x| !x.is_empty()).map(String::from).collect(),
        Some(Value::Array(a)) => a.iter().map(|x| if benar(Some(x)) { str_py(x) } else { String::new() }).collect(),
        x if !benar(x) => vec![],
        _ => return Err(galat_500()),
    };
    let skshhk: Vec<String> = match d.get("no_skshhk") {
        Some(Value::String(x)) if !x.is_empty() => vec![x.clone()],
        Some(Value::Array(a)) => a.iter().map(str_py).collect(),
        x if !benar(x) => vec![],
        _ => return Err(galat_500()),
    };
    for no in skshhk {
        let mut p = Param::default();
        let clause = industri_where("p.pembeli", &mut p);
        let n = p.ikat_str(&no);
        for r in baris(&s, &p, &format!("SELECT p.id_kayu FROM t_penjualan p WHERE {clause} AND p.no_skshhk={n}")).await? {
            ids.push(t(&r, "id_kayu").unwrap_or("").to_string());
        }
    }

    let mut pindah: Vec<Baris> = Vec::new();
    let mut lewat: Vec<Value> = Vec::new();
    let mut seen: Vec<String> = Vec::new();
    for raw in ids {
        let i = raw.trim().to_string();
        if i.is_empty() || seen.contains(&i) {
            continue;
        }
        seen.push(i.clone());
        let Some(row) = resolve_batang(&s, &i).await? else {
            lewat.push(json!({ "id": i, "alasan": "tidak ditemukan di kayu masuk" }));
            continue;
        };
        if pindah.iter().any(|p| p.get("id_kayu") == row.get("id_kayu") && p.get("is_bucking") == row.get("is_bucking")) {
            continue;
        }
        if sudah_dipakai(&s, &row).await? {
            lewat.push(json!({ "id": i, "alasan": "sudah dipakai produksi" }));
            continue;
        }
        if t(&row, "lokasi_tpk") == Some(ke.as_str()) {
            let nama = nama_tpk(&s, Some(&ke)).await?;
            lewat.push(json!({ "id": i, "alasan": format!("sudah berada di {nama}") }));
            continue;
        }
        pindah.push(row);
    }

    if !pindah.is_empty() {
        let mut tx = db::transaksi(&s.pool, &u.uid()).await?;
        for r in &pindah {
            let mut p = Param::default();
            let v = [
                p.ikat_str(INDUSTRI_NAMA),
                p.ikat_str(&tanggal),
                p.ikat(t(r, "id_kayu").map(String::from)),
                p.ikat_str(if r.get("is_bucking").and_then(Value::as_bool).unwrap_or(false) { "true" } else { "false" }),
                p.ikat(Some(t(r, "lokasi_tpk").filter(|x| !x.is_empty()).unwrap_or(TPK_INDUSTRI).to_string())),
                p.ikat_str(&ke),
                p.ikat_str(&ft(f(r, "volume"))),
                p.ikat(ket.clone()),
                p.ikat(u.0.username.clone()),
            ];
            db::jalankan(
                &mut tx,
                p.kueri(&format!(
                    "INSERT INTO t_mutasi_bahan_tpk
                        (industri_nama, tanggal, id_kayu, is_bucking, dari_tpk, ke_tpk, volume_m3, keterangan, created_by)
                     VALUES ({}, {}::date, {}, {}::boolean, {}, {}, {}::numeric, {}, {})",
                    v[0], v[1], v[2], v[3], v[4], v[5], v[6], v[7], v[8]
                )),
            )
            .await?;
        }
        tx.commit().await.map_err(db::galat_db)?;
    }
    let vol: f64 = pindah.iter().map(|r| f(r, "volume")).sum();
    jawab(
        StatusCode::OK,
        json!({
            "ok": true, "ke_tpk": ke, "ke_nama": nama_tpk(&s, Some(&ke)).await?, "dipindah": pindah.len(),
            "volume": bulat(vol, 4), "lewat": lewat,
        }),
    )
}

// ── produksi ────────────────────────────────────────────────

/// Satu set ukuran hasil: (kelompok, jenis_kayu, tebal, lebar, panjang, keping, volume, berat, no_po_ko, keterangan).
type Hasil_ = (Option<String>, Option<String>, Option<f64>, Option<f64>, Option<f64>, Option<i64>, f64, Option<f64>, Option<String>, Option<String>);

/// Membangun baris hasil dari kiriman; `bulatkan` = `round(vol, 4)` (PUT).
fn susun_hasil(masuk: &[Value], jenis: &str, bulatkan: bool) -> Result<(Vec<Hasil_>, f64), ApiError> {
    let (mut rows, mut total) = (Vec::new(), 0.0);
    for h in masuk {
        let Value::Object(h) = h else { return Err(galat_500()) };
        let kel = kelompok(h.get("kelompok_jenis"));
        let jkayu = opsi(h, "jenis_kayu")?;
        let (tebal, lebar) = (num(h.get("tebal_cm")), num(h.get("lebar_cm")));
        let (pjg, keping) = (num(h.get("panjang_m")), int_lunak(h.get("jumlah_keping")));
        let berat = num(h.get("berat_ton"));
        let mut vol = num(h.get("volume_olahan_m3"));
        if jenis == "gergajian" && vol.is_none() {
            if let (Some(t_), Some(l), Some(p_), Some(k)) = (tebal, lebar, pjg, keping) {
                vol = Some(bulat(t_ / 100.0 * l / 100.0 * p_ * k as f64, 4));
            }
        }
        let mut v = vol.filter(|x| *x != 0.0).unwrap_or(0.0);
        if bulatkan {
            v = bulat(v, 4);
        }
        if v <= 0.0 && berat.map(|b| b == 0.0).unwrap_or(true) {
            continue;
        }
        total += v;
        rows.push((kel, jkayu, tebal, lebar, pjg, keping, v, berat, opsi(h, "no_po_ko")?, opsi(h, "keterangan")?));
    }
    Ok((rows, total))
}

async fn sisip_hasil(c: &mut PgConnection, pid: i64, h: &Hasil_) -> Result<(), sqlx::Error> {
    let mut p = Param::default();
    let v = [
        p.ikat_str(&pid.to_string()),
        p.ikat_str(INDUSTRI_NAMA),
        p.ikat(h.0.clone()),
        p.ikat(h.1.clone()),
        p.ikat(h.2.map(ft)),
        p.ikat(h.3.map(ft)),
        p.ikat(h.4.map(ft)),
        p.ikat(h.5.map(|k| k.to_string())),
        p.ikat_str(&ft(h.6)),
        p.ikat(h.7.map(ft)),
        p.ikat(h.8.clone()),
        p.ikat(h.9.clone()),
    ];
    p.kueri(&format!(
        "INSERT INTO t_produksi_hasil
            (produksi_id, industri_nama, kelompok_jenis, jenis_kayu, tebal_cm, lebar_cm, panjang_m, jumlah_keping,
             volume_olahan_m3, berat_ton, no_po_ko, keterangan)
         VALUES ({}::int, {}, {}, {}, {}::numeric, {}::numeric, {}::numeric, {}::int, {}::numeric, {}::numeric, {}, {})",
        v[0], v[1], v[2], v[3], v[4], v[5], v[6], v[7], v[8], v[9], v[10], v[11]
    ))
    .execute(&mut *c)
    .await?;
    Ok(())
}

fn daftar_json(v: Option<&Value>) -> Result<Vec<Value>, ApiError> {
    match v {
        Some(Value::Array(a)) => Ok(a.clone()),
        x if !benar(x) => Ok(vec![]),
        _ => Err(galat_500()),
    }
}

async fn produksi_buat(u: AuthUser, State(s): State<AppState>, Badan(d): Badan) -> Hasil {
    u.butuh_industri(&s.pool).await?;
    let jenis = strip_atau_kosong(d.get("jenis_produksi"))?.to_lowercase();
    if !JENIS_PRODUKSI.contains(&jenis.as_str()) {
        return galat(StatusCode::BAD_REQUEST, "jenis_produksi harus gergajian/chipper/serpih");
    }
    let tanggal = strip_atau_kosong(d.get("tanggal"))?;
    if tanggal.is_empty() {
        return galat(StatusCode::BAD_REQUEST, "Tanggal wajib diisi");
    }
    let bahan_in = daftar_json(d.get("bahan_baku"))?;
    let hasil_in = daftar_json(d.get("hasil"))?;
    if bahan_in.is_empty() {
        return galat(StatusCode::BAD_REQUEST, "Bahan baku (ID batang) wajib diisi minimal 1");
    }
    if hasil_in.is_empty() {
        return galat(StatusCode::BAD_REQUEST, "Set ukuran hasil wajib diisi minimal 1");
    }
    // nilai otoritatif dari DB: volume/kelompok kiriman klien tidak dipercaya
    let mut bahan_rows: Vec<Baris> = Vec::new();
    let mut seen: Vec<String> = Vec::new();
    for b in &bahan_in {
        let mentah = match b {
            Value::Object(o) => o.get("id_kayu"),
            x => Some(x),
        };
        let i = if benar(mentah) { str_py(mentah.unwrap()).trim().to_string() } else { String::new() };
        if i.is_empty() || seen.contains(&i) {
            continue;
        }
        seen.push(i.clone());
        match resolve_batang(&s, &i).await? {
            Some(r) => bahan_rows.push(r),
            None => return galat(StatusCode::BAD_REQUEST, &format!("Batang '{i}' tidak ada di kayu masuk Anda")),
        }
    }
    if bahan_rows.is_empty() {
        return galat(StatusCode::BAD_REQUEST, "Tidak ada batang bahan baku valid");
    }
    let (hasil_rows, total_olahan) = susun_hasil(&hasil_in, &jenis, false)?;
    if hasil_rows.is_empty() {
        return galat(StatusCode::BAD_REQUEST, "Set ukuran hasil tidak valid (volume/berat kosong)");
    }
    let keterangan = opsi(&d, "keterangan")?;
    let tpk = tpk_pilih(d.get("kode_tpk"), Some(&jenis)).unwrap_or_default();

    let mut tx = db::transaksi(&s.pool, &u.uid()).await?;
    let hasil: Result<i64, sqlx::Error> = async {
        let mut p = Param::default();
        let v = [
            p.ikat_str(INDUSTRI_NAMA),
            p.ikat_str(&jenis),
            p.ikat_str(&tanggal),
            p.ikat(keterangan.clone()),
            p.ikat(u.0.username.clone()),
            p.ikat_str(&tpk),
        ];
        let row = p
            .kueri(&format!(
                "INSERT INTO t_produksi (industri_nama, jenis_produksi, tanggal, keterangan, created_by, kode_tpk)
                 VALUES ({}, {}, {}::date, {}, {}, {}) RETURNING id",
                v[0], v[1], v[2], v[3], v[4], v[5]
            ))
            .fetch_one(&mut *tx)
            .await?;
        let pid = db::baris_ke_json(&row).get("id").and_then(Value::as_i64).unwrap_or(0);
        for r in &bahan_rows {
            let mut p = Param::default();
            let w = [
                p.ikat_str(&pid.to_string()),
                p.ikat_str(INDUSTRI_NAMA),
                p.ikat(t(r, "id_kayu").map(String::from)),
                p.ikat_str(if r.get("is_bucking").and_then(Value::as_bool).unwrap_or(false) { "true" } else { "false" }),
                p.ikat(t(r, "kelompok_jenis").map(String::from)),
                p.ikat(t(r, "jenis").map(String::from)),
                p.ikat_str(&ft(f(r, "volume"))),
                p.ikat(t(r, "no_skshhk").map(String::from)),
            ];
            p.kueri(&format!(
                "INSERT INTO t_produksi_bahan
                    (produksi_id, industri_nama, id_kayu, is_bucking, kelompok_jenis, jenis, volume_m3, no_skshhk)
                 VALUES ({}::int, {}, {}, {}::boolean, {}, {}, {}::numeric, {})",
                w[0], w[1], w[2], w[3], w[4], w[5], w[6], w[7]
            ))
            .execute(&mut *tx)
            .await?;
        }
        for h in &hasil_rows {
            sisip_hasil(&mut tx, pid, h).await?;
        }
        Ok(pid)
    }
    .await;
    let pid = match hasil {
        Ok(pid) => pid,
        Err(e) => {
            if e.as_database_error().and_then(|x| x.code().map(|c| c.to_string())).as_deref() == Some("23505") {
                return galat(StatusCode::CONFLICT, "Salah satu batang sudah dipakai produksi lain");
            }
            return Err(db::galat_db(e));
        }
    };
    tx.commit().await.map_err(db::galat_db)?;

    let total_bahan = bulat(bahan_rows.iter().map(|r| f(r, "volume")).sum(), 4);
    let rendemen = if total_bahan > 0.0 { json!(bulat2(total_olahan / total_bahan * 100.0)) } else { Value::Null };
    jawab(
        StatusCode::CREATED,
        json!({ "ok": true, "id": pid, "bahan_baku_m3": total_bahan, "volume_olahan_m3": bulat(total_olahan, 4), "rendemen": rendemen }),
    )
}

async fn produksi_ubah(u: AuthUser, State(s): State<AppState>, Path(pid): Path<i32>, Badan(d): Badan) -> Hasil {
    u.butuh_industri(&s.pool).await?;
    if u.0.role.as_deref().unwrap_or("") != "superadmin" {
        return galat(StatusCode::FORBIDDEN, "Hanya superadmin yang boleh mengubah riwayat produksi");
    }
    let mut p = Param::default();
    let (i, nama) = (p.ikat_str(&pid.to_string()), p.ikat_str(INDUSTRI_NAMA));
    let Some(head) = baris1(&s, &p, &format!("SELECT jenis_produksi FROM t_produksi WHERE id={i}::int AND industri_nama={nama}")).await? else {
        return galat(StatusCode::NOT_FOUND, "Data tidak ditemukan");
    };
    let jenis = t(&head, "jenis_produksi").unwrap_or("").to_string();
    let hasil_in = daftar_json(d.get("hasil"))?;
    if hasil_in.is_empty() {
        return galat(StatusCode::BAD_REQUEST, "Set ukuran hasil wajib diisi minimal 1");
    }
    let (hasil_rows, total) = susun_hasil(&hasil_in, &jenis, true)?;
    if hasil_rows.is_empty() {
        return galat(StatusCode::BAD_REQUEST, "Set ukuran hasil tidak valid (volume/berat kosong)");
    }
    // hanya YYYY-MM-DD; format lain diabaikan → tanggal tak berubah
    let tanggal = opsi(&d, "tanggal")?.filter(|x| {
        let b = x.as_bytes();
        b.len() == 10 && b.iter().enumerate().all(|(i, c)| if i == 4 || i == 7 { *c == b'-' } else { c.is_ascii_digit() })
    });
    let keterangan = opsi(&d, "keterangan")?;

    let mut tx = db::transaksi(&s.pool, &u.uid()).await?;
    crate::industri::kunci_stok_olahan(&mut tx).await?;
    let lama = hasil_produksi(&mut tx, pid).await?;
    if let Some(tg) = &tanggal {
        let mut p = Param::default();
        let v = [p.ikat_str(tg), p.ikat(keterangan), p.ikat_str(&pid.to_string()), p.ikat_str(INDUSTRI_NAMA)];
        db::jalankan(
            &mut tx,
            p.kueri(&format!("UPDATE t_produksi SET tanggal={}::date, keterangan={} WHERE id={}::int AND industri_nama={}", v[0], v[1], v[2], v[3])),
        )
        .await?;
    }
    let mut p = Param::default();
    let i = p.ikat_str(&pid.to_string());
    db::jalankan(&mut tx, p.kueri(&format!("DELETE FROM t_produksi_hasil WHERE produksi_id={i}::int"))).await?;
    for h in &hasil_rows {
        sisip_hasil(&mut tx, pid as i64, h).await.map_err(db::galat_db)?;
    }
    // hasil lama (kelompok/Po.KO yang bisa hilang) + hasil baru: tak boleh di bawah yang sudah dijual/DKDS
    let mut sentuh = lama;
    sentuh.extend(hasil_produksi(&mut tx, pid).await?);
    if stok_minus(&mut tx, &sentuh).await? {
        return galat(StatusCode::CONFLICT, "Hasil baru lebih kecil dari yang sudah terjual atau dikirim (DKDS). Kurangi penjualan/DKDS-nya dulu.");
    }
    tx.commit().await.map_err(db::galat_db)?;
    jawab(StatusCode::OK, json!({ "ok": true, "id": pid, "volume_olahan_m3": bulat(total, 4) }))
}

/// Set ukuran hasil satu produksi: (jenis, TPK, kelompok, No. Po.KO, volume).
type HasilProd = (String, Option<String>, Option<String>, Option<String>, f64);

async fn hasil_produksi(c: &mut sqlx::PgConnection, pid: i32) -> Result<Vec<HasilProd>, ApiError> {
    let mut p = Param::default();
    let (i, nama) = (p.ikat_str(&pid.to_string()), p.ikat_str(INDUSTRI_NAMA));
    let q = format!(
        "SELECT p.jenis_produksi::text, p.kode_tpk::text, h.kelompok_jenis::text, NULLIF(TRIM(h.no_po_ko),''), COALESCE(h.volume_olahan_m3,0)::float8
           FROM t_produksi p JOIN t_produksi_hasil h ON h.produksi_id = p.id WHERE p.id={i}::int AND p.industri_nama={nama}"
    );
    let mut k = sqlx::query_as(&q);
    for v in &p.0 {
        k = k.bind(v.clone());
    }
    k.persistent(false).fetch_all(&mut *c).await.map_err(db::galat_db)
}

/// Setelah hasil produksi dikurangi/dihapus (dalam transaksi yang sudah `kunci_stok_olahan`):
/// apakah stok produk (total, per kelompok, atau per Po.KO yang disentuh `hasil`) jadi minus?
async fn stok_minus(c: &mut sqlx::PgConnection, hasil: &[HasilProd]) -> Result<bool, ApiError> {
    let Some((jenis, tpk, ..)) = hasil.first() else { return Ok(false) };
    let stok = crate::industri_dok::stok_olahan(c, tpk.as_deref()).await?;
    let (per, total) = stok.get(jenis).cloned().unwrap_or_default();
    crate::industri_poko::pastikan(c).await?;
    let po = crate::industri_poko::peta_po(c, jenis, tpk.as_deref().unwrap_or("")).await?;
    Ok(total < -1e-6
        || hasil.iter().any(|(_, _, kel, no_po, _)| {
            kel.as_ref().and_then(|k| per.get(k)).is_some_and(|x| *x < -1e-6)
                || no_po.as_ref().is_some_and(|x| {
                    crate::industri_poko::sisa(&po, &Default::default(), x, kel.as_deref().unwrap_or("")) < -1e-6
                })
        }))
}

async fn produksi_hapus(u: AuthUser, State(s): State<AppState>, Path(pid): Path<i32>) -> Hasil {
    u.butuh_industri(&s.pool).await?;
    // hasil yang sudah dijual/dikirim tak boleh dihapus: stok jadi minus dan batangnya bisa dipakai lagi
    let mut c = db::transaksi(&s.pool, &u.uid()).await?;
    crate::industri::kunci_stok_olahan(&mut c).await?;
    let hasil = hasil_produksi(&mut c, pid).await?;
    let mut p = Param::default();
    let (i, nama) = (p.ikat_str(&pid.to_string()), p.ikat_str(INDUSTRI_NAMA));
    let n = db::jalankan(&mut c, p.kueri(&format!("DELETE FROM t_produksi WHERE id={i}::int AND industri_nama={nama}"))).await?;
    if n == 0 {
        return galat(StatusCode::NOT_FOUND, "Data tidak ditemukan");
    }
    if stok_minus(&mut c, &hasil).await? {
        return galat(StatusCode::CONFLICT, "Hasil produksi ini sudah terjual atau dikirim (DKDS). Hapus penjualan/DKDS-nya dulu.");
    }
    c.commit().await.map_err(db::galat_db)?;
    jawab(StatusCode::OK, json!({ "ok": true }))
}
