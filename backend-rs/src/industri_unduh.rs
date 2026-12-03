//! Unduhan & unggahan berkas Portal Industri — padanan rute berkas di `routes/industri.py`:
//! DKB SKSHHK, templat & pembaca set ukuran hasil, DKDS, LMKO, laporan harian penggunaan kayu bulat,
//! daftar kayu diterima.

use crate::auth::AppState;
use crate::db::Param;
use crate::guard::{ApiError, AuthUser};
use crate::industri::*;
use crate::industri_dok::{
    baris_kayu_diterima, baris_penggunaan_kb, detail_dkds, hitung_mutasi_olahan, ket_daftar_terima,
    ket_penggunaan_kb, perkaya, tahun_bulan,
};
use crate::industri_xlsx::{
    dkb_xlsx, dkds_xlsx, judul_hasil, kayu_diterima_xlsx, mutasi_xlsx, penggunaan_kb_xlsx, templat_hasil_xlsx,
    BarisKb, BarisTerima, InfoTerima, MIME_XLSX,
};
use crate::py::{arg, float_py, galat_500, str_py};
use crate::unggah::{buka, Sel};
use axum::{
    extract::{DefaultBodyLimit, Multipart, Path, Query, State},
    http::{header, StatusCode},
    response::IntoResponse,
    routing::{get, post},
    Router,
};
use serde_json::{json, Value};
use std::collections::HashMap;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/industri/skshhk/{no}/download", get(dkb_unduh))
        .route("/api/industri/produksi/template-hasil", get(templat_hasil))
        .route("/api/industri/produksi/baca-hasil", post(baca_hasil).layer(DefaultBodyLimit::max(50 * 1024 * 1024)))
        .route("/api/industri/dkds/{did}/download", get(dkds_unduh))
        .route("/api/industri/mutasi-olahan/download", get(mutasi_unduh))
        .route("/api/industri/penggunaan-kb/download", get(kb_unduh))
        .route("/api/industri/kayu-diterima/download", get(terima_unduh))
}

fn xlsx(bytes: Vec<u8>, nama: &str) -> Hasil {
    Ok((
        [
            (header::CONTENT_TYPE, MIME_XLSX.to_string()),
            (header::CONTENT_DISPOSITION, crate::industri::cd_lampiran(nama)),
        ],
        bytes,
    )
        .into_response())
}

fn galat_xlsx(e: rust_xlsxwriter::XlsxError) -> ApiError {
    eprintln!("Galat Excel industri: {e}");
    galat_500()
}

// ── DKB satu SKSHHK ─────────────────────────────────────────

async fn dkb_unduh(u: AuthUser, State(s): State<AppState>, Path(no): Path<String>) -> Hasil {
    u.butuh_industri(&s.pool).await?;
    // pastikan SKSHHK ini milik industri (batas tak bisa ditembus)
    let mut p = Param::default();
    let clause = industri_where("pembeli", &mut p);
    let n = p.ikat_str(&no);
    if baris1(&s, &p, &format!("SELECT 1 FROM t_penjualan WHERE no_skshhk={n} AND {clause} LIMIT 1")).await?.is_none() {
        return galat(StatusCode::NOT_FOUND, "SKSHHK tidak ditemukan");
    }
    let mut p = Param::default();
    let n = p.ikat_str(&no);
    let mut rows = baris(
        &s,
        &p,
        &format!(
            "SELECT p.id_kayu, p.volume_jual, p.tanggal_skshhk::text AS tanggal_skshhk, p.no_dkb, p.pembeli,
                    l.jenis, l.kelompok_jenis, l.diameter_rata_cm, l.panjang_m, l.kode_blok
             FROM t_penjualan p LEFT JOIN t_lhp_batang l ON l.id_kayu=p.id_kayu AND p.is_bucking=FALSE
             WHERE p.no_skshhk={n} ORDER BY p.id"
        ),
    )
    .await?;
    // diameter diubah ke angka dulu supaya kelas/sortimen diturunkan dari nilai aktual
    for r in rows.iter_mut() {
        if let Some(Value::String(d)) = r.get("diameter_rata_cm").cloned() {
            if let Ok(x) = d.parse::<f64>() {
                r.insert("diameter_rata_cm".into(), json!(x));
            }
        }
        perkaya(r);
    }
    let bytes = dkb_xlsx(&no, &rows).map_err(galat_xlsx)?;
    xlsx(bytes, &format!("DKB_{}.xlsx", no.replace(['/', '\\'], "_")))
}

// ── templat & pembaca set ukuran hasil ──────────────────────

/// `_jenis_hasil`: tak dikenal → gergajian.
fn jenis_hasil(raw: &str) -> String {
    let j = if raw.is_empty() { "gergajian".to_string() } else { raw.trim().to_lowercase() };
    if JENIS_PRODUKSI.contains(&j.as_str()) { j } else { "gergajian".into() }
}

async fn templat_hasil(u: AuthUser, State(s): State<AppState>, Query(a): Q) -> Hasil {
    u.butuh_industri(&s.pool).await?;
    let jenis = jenis_hasil(arg(&a, "jenis"));
    let bytes = templat_hasil_xlsx(&jenis).map_err(galat_xlsx)?;
    xlsx(bytes, &format!("PUHH_Template_Set_Ukuran_{jenis}.xlsx"))
}

/// `_angka(v)`: `float(str(v).strip().replace(",", "."))`; kosong/galat → None.
fn angka(sel: &Sel) -> Option<f64> {
    match sel {
        Sel::Kosong => None,
        Sel::Teks(s) if s.is_empty() => None,
        x => float_py(Some(&Value::String(x.py_str().trim().replace(',', ".")))),
    }
}

/// Sel → nilai JSON untuk fungsi bersama (kelompok, dst.).
fn sel_ke_nilai(sel: &Sel) -> Option<Value> {
    match sel {
        Sel::Kosong => None,
        Sel::Tgl(_) => Some(Value::String(sel.py_str())),
        x => x.nilai(),
    }
}

fn kosong_sel(sel: &Sel) -> bool {
    matches!(sel, Sel::Kosong) || matches!(sel, Sel::Teks(s) if s.is_empty())
}

async fn baca_hasil(u: AuthUser, State(s): State<AppState>, Query(a): Q, mut mp: Multipart) -> Hasil {
    u.butuh_industri(&s.pool).await?;
    let (mut berkas, mut jenis_form): (Option<Vec<u8>>, Option<String>) = (None, None);
    while let Some(fld) = mp.next_field().await.map_err(|_| galat_500())? {
        match fld.name() {
            Some("file") if berkas.is_none() => {
                let ada = fld.file_name().is_some_and(|n| !n.is_empty());
                let data = fld.bytes().await.map_err(|_| galat_500())?;
                if ada {
                    berkas = Some(data.to_vec());
                }
            }
            Some("jenis") => jenis_form = Some(fld.text().await.map_err(|_| galat_500())?),
            _ => {}
        }
    }
    let dari_url = arg(&a, "jenis");
    let jenis = jenis_hasil(if !dari_url.is_empty() { dari_url } else { jenis_form.as_deref().unwrap_or("") });
    let kolom = judul_hasil(&jenis);

    let Some(bytes) = berkas else {
        return galat(StatusCode::BAD_REQUEST, "Berkas belum dipilih");
    };
    let Ok(lembar) = buka(&bytes, "Set Ukuran") else {
        return galat(StatusCode::BAD_REQUEST, "Berkas tidak bisa dibaca. Pastikan berformat .xlsx");
    };

    // judul dicocokkan longgar: judul templat atau nama kuncinya
    let mut judul: HashMap<&str, u32> = HashMap::new();
    for i in 1..=lembar.max_kolom() {
        let teks = lembar.sel(1, i).teks_strip().to_lowercase();
        for (kunci, label) in &kolom {
            if teks == label.to_lowercase() || teks == *kunci {
                judul.insert(kunci, i);
            }
        }
    }
    if judul.is_empty() {
        return galat(StatusCode::BAD_REQUEST, "Judul kolom tidak dikenali. Pakai template yang disediakan.");
    }
    let ambil = |baris: u32, k: &str| -> Sel { judul.get(k).map_or(Sel::Kosong, |c| lembar.sel(baris, *c)) };

    let (mut rows, mut lewat): (Vec<Value>, Vec<Value>) = (Vec::new(), Vec::new());
    let mut kosong = 0i64;
    for no in 2..=lembar.max_row {
        let ket = ambil(no, "keterangan").teks_strip();
        if ket == "Contoh, hapus baris ini" {
            lewat.push(json!({ "baris": no, "alasan": "baris contoh dari template" }));
            continue;
        }
        if kolom.iter().all(|(k, _)| kosong_sel(&ambil(no, k))) {
            kosong += 1;
            continue;
        }
        if jenis == "gergajian" {
            let (tebal, lebar) = (angka(&ambil(no, "tebal_cm")), angka(&ambil(no, "lebar_cm")));
            let (panjang, keping) = (angka(&ambil(no, "panjang_m")), angka(&ambil(no, "jumlah_keping")));
            let mut salah: Vec<String> = Vec::new();
            for (nama, kunci, nilai) in [
                ("Tebal", "tebal_cm", tebal),
                ("Lebar", "lebar_cm", lebar),
                ("Panjang", "panjang_m", panjang),
                ("Keping", "jumlah_keping", keping),
            ] {
                let mentah = ambil(no, kunci);
                if kosong_sel(&mentah) {
                    salah.push(format!("{nama} kosong"));
                } else if nilai.is_none() {
                    salah.push(format!("{nama} bukan angka ('{}')", mentah.py_str()));
                } else if nilai.unwrap() <= 0.0 {
                    salah.push(format!("{nama} harus lebih dari 0"));
                }
            }
            if !salah.is_empty() {
                lewat.push(json!({ "baris": no, "alasan": salah.join("; ") }));
                continue;
            }
            let kel = kelompok(sel_ke_nilai(&ambil(no, "kelompok_jenis")).as_ref()).unwrap_or_else(|| "Meranti".into());
            rows.push(json!({
                "no_po_ko": ambil(no, "no_po_ko").teks_strip(),
                "kelompok_jenis": kel,
                "jenis_kayu": ambil(no, "jenis_kayu").teks_strip(),
                "tebal_cm": tebal, "lebar_cm": lebar, "panjang_m": panjang,
                "jumlah_keping": keping.map(|k| k.trunc() as i64),
                "volume_olahan_m3": "",
                "keterangan": ket,
            }));
        } else {
            let mentah = ambil(no, "volume_olahan_m3");
            let vol = angka(&mentah);
            if kosong_sel(&mentah) {
                lewat.push(json!({ "baris": no, "alasan": "Volume kosong" }));
                continue;
            }
            let Some(vol) = vol else {
                lewat.push(json!({ "baris": no, "alasan": format!("Volume bukan angka ('{}')", mentah.py_str()) }));
                continue;
            };
            if vol <= 0.0 {
                lewat.push(json!({ "baris": no, "alasan": "Volume harus lebih dari 0" }));
                continue;
            }
            let berat = angka(&ambil(no, "berat_ton")).filter(|b| *b != 0.0);
            rows.push(json!({
                "no_po_ko": ambil(no, "no_po_ko").teks_strip(),
                "volume_olahan_m3": vol,
                "berat_ton": berat.map(|b| json!(b)).unwrap_or_else(|| json!("")),
                "keterangan": ket,
            }));
        }
    }

    let dilewati = lewat.len() as i64 + kosong;
    let mut galat_teks: Vec<String> = lewat
        .iter()
        .map(|x| format!("Baris {}: {}", x["baris"], x["alasan"].as_str().unwrap_or("")))
        .collect();
    if kosong > 0 {
        galat_teks.push(format!("{kosong} baris kosong dilewati"));
    }
    if rows.is_empty() {
        return jawab(
            StatusCode::BAD_REQUEST,
            json!({
                "error": "Tidak ada baris yang bisa dibaca. Lihat rincian baris yang bermasalah.",
                "dilewati": dilewati, "kosong": kosong, "lewat": lewat, "galat": galat_teks,
            }),
        );
    }
    jawab(
        StatusCode::OK,
        json!({
            "ok": true, "jenis": jenis, "rows": rows, "dibaca": rows.len(), "dilewati": dilewati, "kosong": kosong,
            "lewat": lewat, "galat": galat_teks,
        }),
    )
}

// ── DKDS & LMKO ─────────────────────────────────────────────

async fn dkds_unduh(u: AuthUser, State(s): State<AppState>, Path(did): Path<i32>) -> Hasil {
    u.butuh_industri(&s.pool).await?;
    let Some((head, items)) = detail_dkds(&s, did).await? else {
        return galat(StatusCode::NOT_FOUND, "DKDS tidak ditemukan");
    };
    let bytes = dkds_xlsx(&head, &items).map_err(galat_xlsx)?;
    let aman: String = t(&head, "no_dkds")
        .unwrap_or("")
        .chars()
        .map(|c| if c.is_alphanumeric() { c } else { '_' })
        .take(40)
        .collect();
    xlsx(bytes, &format!("PUHH_DKDS_{}.xlsx", if aman.is_empty() { did.to_string() } else { aman }))
}

async fn mutasi_unduh(u: AuthUser, State(s): State<AppState>, Query(a): Q) -> Hasil {
    u.butuh_industri(&s.pool).await?;
    let (tahun, bulan) = tahun_bulan(&a);
    let data = hitung_mutasi_olahan(&s, tahun, bulan.clamp(1, 12), tpk_arg(&a).as_deref()).await?;
    let bytes = mutasi_xlsx(&data).map_err(galat_xlsx)?;
    xlsx(bytes, &format!("PUHH_LMKO_{tahun}_{bulan:02}.xlsx"))
}

// ── formulir cetak ──────────────────────────────────────────

/// `_petugas_ttd(pid)`: baris m_petugas untuk blok tanda tangan; id kosong → None.
async fn petugas_ttd(s: &AppState, pid: Option<&str>) -> Result<Option<Baris>, ApiError> {
    let Some(pid) = pid.filter(|x| !x.is_empty()) else { return Ok(None) };
    let mut p = Param::default();
    let i = p.ikat_str(pid);
    baris1(s, &p, &format!("SELECT id, nama, jabatan, no_reg FROM m_petugas WHERE id={i}::int")).await
}

fn id_teks(v: Option<&Value>) -> Option<String> {
    match v {
        Some(Value::Null) | None => None,
        Some(x) => Some(str_py(x)),
    }
}

async fn kb_unduh(u: AuthUser, State(s): State<AppState>, Query(a): Q) -> Hasil {
    u.butuh_industri(&s.pool).await?;
    let raw = arg(&a, "tanggal").trim();
    let tanggal = if raw.is_empty() {
        hari_ini()
    } else {
        let tx: String = raw.chars().take(10).collect();
        match tgl_iso(&tx) {
            Some(x) => x,
            None => return galat(StatusCode::BAD_REQUEST, "Tanggal tidak valid"),
        }
    };
    let tpk = tpk_arg(&a);
    let data = baris_penggunaan_kb(&s, tanggal, tpk.as_deref()).await?;
    let baris_kb: Vec<BarisKb> = data
        .iter()
        .map(|r| {
            let vol = format!("{:.2}", f(r, "volume_m3")).replace('.', ",");
            let jp = t(r, "jenis_produksi").filter(|x| !x.is_empty()).unwrap_or("-");
            let mut huruf = jp.chars();
            let kapital = huruf.next().map(|c| c.to_uppercase().collect::<String>() + &huruf.as_str().to_lowercase()).unwrap_or_default();
            BarisKb {
                nomor_kayu: t(r, "nomor_kayu").filter(|x| !x.is_empty()).or_else(|| t(r, "no_pohon")).unwrap_or("").to_string(),
                jenis: t(r, "jenis").filter(|x| !x.is_empty()).or_else(|| t(r, "kelompok_jenis").filter(|x| !x.is_empty())).unwrap_or("-").to_string(),
                keterangan: format!("{vol} m3 - {kapital}"),
            }
        })
        .collect();
    // penanda tangan: parameter di URL → yang tersimpan untuk tanggal itu
    let simpan = ket_penggunaan_kb(&s, tanggal, tpk.as_deref()).await?;
    let ttd_url = arg(&a, "ttd_id");
    let ttd = if !ttd_url.is_empty() { Some(ttd_url.to_string()) } else { id_teks(simpan.get("ttd_id")).filter(|x| !x.is_empty()) };
    let ganis = petugas_ttd(&s, ttd.as_deref()).await?;
    let judul = match &tpk {
        Some(x) => nama_tpk(&s, Some(x)).await?,
        None => String::new(),
    };
    let iso = crate::dokumen_iso::ambil(&s.pool, "industri_penggunaan_kb").await;
    let bytes = penggunaan_kb_xlsx(&tgl_teks(tanggal), &baris_kb, ganis.as_ref(), &judul, &iso).map_err(galat_xlsx)?;
    xlsx(bytes, &format!("Penggunaan_Kayu_Bulat_{}.xlsx", tgl_teks(tanggal)))
}

/// `_ket_kayu`: keterangan kondisi batang; nilai sampah dibuang.
fn ket_kayu(teks: Option<&str>) -> String {
    let x = teks.unwrap_or("").trim();
    if matches!(x.to_uppercase().as_str(), "" | "#N/A" | "-" | "NULL") { String::new() } else { x.to_string() }
}

async fn terima_unduh(u: AuthUser, State(s): State<AppState>, Query(a): Q) -> Hasil {
    u.butuh_industri(&s.pool).await?;
    let no = arg(&a, "no_skshhk").trim();
    if no.is_empty() {
        return galat(StatusCode::BAD_REQUEST, "no_skshhk wajib diisi");
    }
    let rows = baris_kayu_diterima(&s, no).await?;
    let Some(pertama) = rows.first() else {
        return galat(StatusCode::NOT_FOUND, "SKSHHK tidak ditemukan");
    };
    let simpan = ket_daftar_terima(&s, no).await?;
    let simpan = simpan.as_object().cloned().unwrap_or_default();
    let simpan_t = |k: &str| t(&simpan, k).filter(|x| !x.is_empty()).map(String::from);

    // urutan: alamat unduhan → yang tersimpan → bawaan dari data kayunya
    let ambil = |nama: &[&str], bawaan: Option<String>| -> Option<String> {
        nama.iter().map(|n| arg(&a, n).trim()).find(|v| !v.is_empty()).map(String::from).or(bawaan)
    };
    let lokasi_bawaan = match simpan_t("lokasi") {
        Some(x) => x,
        None => nama_tpk(&s, t(pertama, "lokasi")).await?,
    };
    let tanggal_sk = t(pertama, "tanggal_skshhk").map(String::from);
    let info = InfoTerima {
        no_skshhk: t(pertama, "no_skshhk").unwrap_or("").to_string(),
        tanggal_skshhk: tanggal_sk.clone(),
        lokasi: ambil(&["lokasi"], Some(lokasi_bawaan)).unwrap_or_default(),
        nomor_ba: ambil(&["nomor_ba", "nomor"], Some(simpan_t("nomor").unwrap_or_default())).unwrap_or_default(),
        tanggal_ba: ambil(&["tanggal_ba", "tanggal"], simpan_t("tanggal").or(tanggal_sk)),
        pengirim: ambil(&["pengirim"], Some(simpan_t("pengirim").unwrap_or_else(|| INDUSTRI_NAMA.to_string()))).unwrap_or_default(),
    };
    let baris_t: Vec<BarisTerima> = rows
        .iter()
        .map(|r| BarisTerima {
            jenis: t(r, "jenis").filter(|x| !x.is_empty()).unwrap_or("-").to_string(),
            kelompok: t(r, "kelompok_jenis").filter(|x| !x.is_empty()).unwrap_or("-").to_string(),
            id_barcode: t(r, "id_barcode").unwrap_or("").to_string(),
            panjang_m: r.get("panjang_m").and_then(Value::as_f64),
            diameter: r.get("diameter_rata_cm").and_then(Value::as_f64),
            volume_m3: r.get("volume_m3").and_then(Value::as_f64),
            keterangan: ket_kayu(t(r, "ket_kayu")),
        })
        .collect();

    let staff_id = {
        let x = arg(&a, "staff_id");
        if !x.is_empty() { Some(x.to_string()) } else { id_teks(simpan.get("staff_id")) }
    };
    let pet_staff = petugas_ttd(&s, staff_id.as_deref()).await?;
    let staff_nama = ambil(&["staff"], simpan_t("staff_nama").or_else(|| pet_staff.as_ref().and_then(|p| t(p, "nama")).filter(|x| !x.is_empty()).map(String::from)));
    let staff_jabatan = ambil(
        &["jabatan_staff"],
        simpan_t("jabatan_staff").or_else(|| pet_staff.as_ref().and_then(|p| t(p, "jabatan")).filter(|x| !x.is_empty()).map(String::from)),
    );
    let ttd = {
        let x = arg(&a, "ttd_id");
        if !x.is_empty() { Some(x.to_string()) } else { id_teks(simpan.get("ttd_id")) }
    };
    let ganis = petugas_ttd(&s, ttd.as_deref()).await?;
    let reg = pet_staff.as_ref().and_then(|p| t(p, "no_reg")).map(String::from);
    let iso = crate::dokumen_iso::ambil(&s.pool, "industri_kayu_diterima").await;
    let bytes = kayu_diterima_xlsx(&info, &baris_t, ganis.as_ref(), staff_nama.as_deref(), staff_jabatan.as_deref(), reg.as_deref(), &iso)
        .map_err(galat_xlsx)?;
    xlsx(bytes, &format!("Daftar_Kayu_Diterima_{}.xlsx", no.replace(['/', '\\'], "_")))
}
