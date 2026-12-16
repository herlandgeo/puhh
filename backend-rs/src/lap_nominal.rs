//! `/api/laporan/nominal-penjualan` (+ `/download`) — padanan `services/nominal_penjualan_service.py`
//! dan `routes/laporan.py`. Nominal = volume terjual × harga PO, dengan harga berjenjang per blok.

use crate::auth::AppState;
use crate::customer::{alokasi_berurutan, susun_tahap, Ext};
use crate::dashboard::round_py;
use crate::db::{self, Param};
use crate::guard::{ApiError, AuthUser};
use crate::industri::{cd_lampiran, jawab, Baris, Hasil, Q};
use crate::industri_xlsx::{alamat, margin_bawaan, simpan, tulis, F, V, MIME_XLSX};
use crate::py::{arg, galat_500, int_py};
use axum::{
    extract::{Query, State},
    http::{header, StatusCode},
    response::IntoResponse,
    routing::get,
    Router,
};
use rust_xlsxwriter::{FormatAlign, Workbook, XlsxError};
use serde_json::{json, Value};
use std::collections::HashMap;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/laporan/nominal-penjualan", get(nominal))
        .route("/api/laporan/nominal-penjualan/download", get(nominal_unduh))
}

const KEL: [&str; 3] = ["Meranti", "RC", "KI"];

/// `_norm`: huruf kecil, buang selain a-z0-9, lalu buang awalan "no" (alternatif pertama `no|nomor`).
pub fn norm(s: Option<&str>) -> String {
    let t: String = s.unwrap_or("").to_lowercase().chars().filter(|c| c.is_ascii_lowercase() || c.is_ascii_digit()).collect();
    t.strip_prefix("no").map(String::from).unwrap_or(t)
}

#[derive(Clone)]
struct Item {
    rencana: f64,
    /// nilai kuota kontrak (Rp): tiap tahap kuota × harganya, sama dengan cara nominal dihitung
    rencana_nominal: f64,
    volume: f64,
    harga: f64,
    nominal: f64,
    beragam: bool,
}

struct Po {
    no_po: String,
    status: String,
    matched: bool,
    items: [Item; 3],
    tot_ren: f64,
    tot_ren_rp: f64,
    tot_vol: f64,
    tot_nom: f64,
    tgl_mulai: Value,
    tgl_berakhir: Value,
}

fn item_kosong() -> Item {
    Item { rencana: 0.0, rencana_nominal: 0.0, volume: 0.0, harga: 0.0, nominal: 0.0, beragam: false }
}

struct Cust {
    nama: String,
    id: Option<Value>,
    pos: Vec<Po>,
    urut: Vec<(String, usize)>, // (no_po, indeks pos) — urutan penyisipan kamus
    by_norm: HashMap<String, usize>,
    tot_ren: f64,
    tot_ren_rp: f64,
    tot_vol: f64,
    tot_nom: f64,
}

fn f(r: &Baris, k: &str) -> f64 {
    match r.get(k) {
        Some(Value::Number(n)) => n.as_f64().unwrap_or(0.0),
        Some(Value::String(s)) => s.parse().unwrap_or(0.0),
        _ => 0.0,
    }
}

fn teks(r: &Baris, k: &str) -> Option<String> {
    r.get(k).and_then(Value::as_str).map(String::from)
}

/// Periode dari kueri: (tahun, bulan) dengan `int(x) if x else None`.
pub fn periode(a: &HashMap<String, String>) -> Result<(Option<i64>, Option<i64>), ApiError> {
    let ambil = |k: &str| -> Result<Option<i64>, ApiError> {
        match a.get(k) {
            Some(v) if !v.is_empty() => int_py(Some(&Value::String(v.clone()))).map(Some).ok_or_else(galat_500),
            _ => Ok(None),
        }
    };
    Ok((ambil("tahun")?, ambil("bulan")?))
}

type KunciBlok = (String, String, Option<String>);

/// Nilai kuota kontrak satu PO × kelompok (Rp): bagian di luar rincian blok × harga PO, tiap perpanjangan
/// tanpa blok × harganya, tiap blok × harga bloknya, dan perpanjangan blok × harganya (kosong = harga
/// tahap awal) — tahap yang sama dengan `susun_tahap` saat nominal penjualan dihitung.
fn nilai_kuota(
    k: usize,
    harga_po: f64,
    kp: &(String, String),
    volume_awal: &HashMap<(String, String), [f64; 3]>,
    pp_po: &HashMap<(String, String), Vec<Ext>>,
    awal_blok: &HashMap<KunciBlok, ([f64; 3], [f64; 3])>,
    ext_blok: &HashMap<KunciBlok, Vec<Ext>>,
) -> f64 {
    let atau = |h: f64, cadangan: f64| if h != 0.0 { h } else { cadangan };
    let ext_rp = |e: &[Ext], h_awal: f64| e.iter().map(|e| e.vol[k] * atau(e.harga[k], h_awal)).sum::<f64>();
    let milik = |kb: &KunciBlok| kb.0 == kp.0 && kb.1 == kp.1;
    let mut rp = volume_awal.get(kp).map_or(0.0, |v| v[k]) * harga_po + pp_po.get(kp).map_or(0.0, |e| ext_rp(e, harga_po));
    for (kb, (v, h)) in awal_blok.iter().filter(|(kb, _)| milik(kb)) {
        let h_awal = atau(h[k], harga_po);
        rp += v[k] * h_awal + ext_blok.get(kb).map_or(0.0, |e| ext_rp(e, h_awal));
    }
    rp + ext_blok.iter().filter(|(kb, _)| milik(kb) && !awal_blok.contains_key(*kb)).map(|(_, e)| ext_rp(e, harga_po)).sum::<f64>()
}

pub async fn hitung(s: &AppState, tahun: Option<i64>, bulan: Option<i64>) -> Result<Value, ApiError> {
    let kosong = Param::default();
    let sql_po = format!("SELECT c.id AS id_customer, c.nama_customer AS cust, po.no_po_kontrak, COALESCE(po.status,'-') AS status,
                po.tgl_mulai::text AS tgl_mulai, po.tgl_berakhir::text AS tgl_berakhir,
                COALESCE(po.harga_meranti_rp,0)::float AS hm, COALESCE(po.harga_rc_rp,0)::float AS hr,
                COALESCE(po.harga_ki_rp,0)::float AS hk,
                -- tahap awal di luar rincian blok, ± mutasi sisa kontrak tahap awal
                -- shortcut: dibatasi ≥ 0, jadi mutasi keluar dari PO yang seluruh kuota awalnya dirinci ke blok
                -- tidak mengurangi rencana nominal; pindahkan ke tahap blok bila kasus itu muncul
                GREATEST(COALESCE(po.volume_meranti_m3,0) - COALESCE((SELECT SUM(pb.volume_meranti_m3)
                    FROM m_customer_po_blok pb WHERE pb.id_po = po.id),0) + {am}, 0)::float AS am,
                GREATEST(COALESCE(po.volume_rc_m3,0) - COALESCE((SELECT SUM(pb.volume_rc_m3)
                    FROM m_customer_po_blok pb WHERE pb.id_po = po.id),0) + {ar}, 0)::float AS ar,
                -- rencana = kuota PO yang sama dengan layar Pembeli (blok khusus perpanjangan ikut)
                (COALESCE(po.volume_meranti_m3,0) + COALESCE((SELECT SUM({tm})
                    FROM m_customer_perpanjangan pp WHERE pp.id_po = po.id),0) + {mm})::float AS rm,
                (COALESCE(po.volume_rc_m3,0) + COALESCE((SELECT SUM({tr})
                    FROM m_customer_perpanjangan pp WHERE pp.id_po = po.id),0) + {mr})::float AS rr
         FROM m_customer_po po JOIN m_customer c ON c.id = po.id_customer
         ORDER BY c.nama_customer, po.no_po_kontrak",
            tm = crate::customer::pp_tambah("meranti"),
            tr = crate::customer::pp_tambah("rc"),
            mm = crate::customer::mutasi_bersih("Meranti"),
            mr = crate::customer::mutasi_bersih("RC"),
            am = crate::customer::mutasi_tahap("Meranti", "po.id", "NULL::int"),
            ar = crate::customer::mutasi_tahap("RC", "po.id", "NULL::int"),
        );

    // periode: dua salinan kriteria + tanggal mulai (volume sebelum periode)
    let mut p = Param::default();
    let kriteria = |p: &mut Param| -> String {
        match (tahun, bulan.filter(|b| *b != 0)) {
            (None, _) => "TRUE".to_string(),
            (Some(t), Some(b)) => {
                let (x, y) = (p.ikat_str(&t.to_string()), p.ikat_str(&b.to_string()));
                format!("DATE_TRUNC('month',tgl)=make_date({x}::int,{y}::int,1)")
            }
            (Some(t), None) => format!("EXTRACT(YEAR FROM tgl)={}::int", p.ikat_str(&t.to_string())),
        }
    };
    let per1 = kriteria(&mut p);
    let mulai = match tahun {
        Some(t) => {
            let b = bulan.filter(|b| *b != 0).unwrap_or(1);
            if !(1..=12).contains(&b) {
                return Err(galat_500());
            }
            chrono::NaiveDate::from_ymd_opt(t as i32, b as u32, 1).ok_or_else(galat_500)?.format("%Y-%m-%d").to_string()
        }
        None => "0001-01-01".to_string(),
    };
    let m = p.ikat_str(&mulai);
    let per2 = kriteria(&mut p);
    let sql_jual = format!(
            "WITH jual AS (
                SELECT p.pembeli AS cust, p.po_perjanjian AS po_raw, l.kelompok_jenis AS kel, l.kode_blok AS blok,
                       p.volume_jual AS vol, p.tanggal_skshhk AS tgl
                FROM t_penjualan p JOIN t_lhp_batang l ON l.id_kayu = p.id_kayu WHERE p.is_bucking = FALSE
                UNION ALL
                SELECT p.pembeli, p.po_perjanjian, l.kelompok_jenis, l.kode_blok, p.volume_jual, p.tanggal_skshhk
                FROM t_penjualan p JOIN t_bucking b ON b.id_potongan = p.id_kayu
                JOIN t_lhp_batang l ON l.id_kayu = b.id_batang_induk WHERE p.is_bucking = TRUE
            )
            SELECT cust, po_raw, kel, blok,
                   COALESCE(ROUND(SUM(vol) FILTER (WHERE {per1})::numeric, 2), 0)::float AS vol,
                   COALESCE(ROUND(SUM(vol) FILTER (WHERE tgl < {m}::date)::numeric, 4), 0)::float AS sebelum
            FROM jual GROUP BY cust, po_raw, kel, blok
            HAVING COALESCE(SUM(vol) FILTER (WHERE {per2}), 0) > 0"
        );
    let sql_awal = "SELECT c.nama_customer AS cust, po.no_po_kontrak, b.kode_blok, b.volume_meranti_m3, b.volume_rc_m3, b.volume_ki_m3,
                b.harga_meranti_rp, b.harga_rc_rp, b.harga_ki_rp
         FROM m_customer_po_blok b JOIN m_customer_po po ON po.id = b.id_po JOIN m_customer c ON c.id = po.id_customer";
    let sql_ext = "SELECT c.nama_customer AS cust, po.no_po_kontrak, eb.kode_blok, eb.volume_meranti_m3, eb.volume_rc_m3, eb.volume_ki_m3,
                eb.harga_meranti_rp, eb.harga_rc_rp, eb.harga_ki_rp
         FROM m_customer_perpanjangan_blok eb JOIN m_customer_perpanjangan pp ON pp.id = eb.id_perpanjangan
         JOIN m_customer_po po ON po.id = pp.id_po JOIN m_customer c ON c.id = po.id_customer ORDER BY pp.id, eb.id";
    // Harga baru pada perpanjangan (tanpa blok): penjualan di luar rincian blok antre per PO —
    // volume awal PO dengan harga PO, lalu tiap perpanjangan dengan harganya.
    // Jatah yang sudah dirinci ke blok dikurangkan: volume itu antre di bloknya sendiri.
    let sql_pp = format!("SELECT c.nama_customer AS cust, po.no_po_kontrak,
                -- ± mutasi sisa kontrak ke/dari perpanjangan ini (tahap & harganya ikut)
                GREATEST(COALESCE(pp.volume_meranti_m3,0) - COALESCE((SELECT SUM(eb.volume_meranti_m3)
                    FROM m_customer_perpanjangan_blok eb WHERE eb.id_perpanjangan = pp.id),0) + {mm}, 0) AS volume_meranti_m3,
                GREATEST(COALESCE(pp.volume_rc_m3,0) - COALESCE((SELECT SUM(eb.volume_rc_m3)
                    FROM m_customer_perpanjangan_blok eb WHERE eb.id_perpanjangan = pp.id),0) + {mr}, 0) AS volume_rc_m3,
                -- to_jsonb: DB yang belum dimigrasi (tanpa kolom harga) tetap jalan, harganya kosong
                (to_jsonb(pp)->>'harga_meranti_rp')::numeric AS harga_meranti_rp,
                (to_jsonb(pp)->>'harga_rc_rp')::numeric AS harga_rc_rp
         FROM m_customer_perpanjangan pp JOIN m_customer_po po ON po.id = pp.id_po
         JOIN m_customer c ON c.id = po.id_customer ORDER BY pp.id",
            mm = crate::customer::mutasi_tahap("Meranti", "pp.id_po", "pp.id"),
            mr = crate::customer::mutasi_tahap("RC", "pp.id_po", "pp.id"),
        );
    // basis data jauh: kelima kueri dalam satu perjalanan
    let mut h = db::banyak(&s.pool, &[(&sql_po, &kosong), (&sql_jual, &p), (sql_awal, &kosong), (sql_ext, &kosong), (&sql_pp, &kosong)])
        .await?
        .into_iter();
    let mut ambil = || h.next().unwrap_or_default();
    let (po_rows, sale_rows, awal_rows, ext_rows, pp_rows) = (ambil(), ambil(), ambil(), ambil(), ambil());

    type Kunci = KunciBlok;
    let kunci_blok = |r: &Baris| -> Kunci {
        (
            teks(r, "cust").unwrap_or_default().trim().to_lowercase(),
            norm(r.get("no_po_kontrak").and_then(Value::as_str)),
            teks(r, "kode_blok"),
        )
    };
    let per_kel = |r: &Baris, awalan: &str, akhiran: &str| -> [f64; 3] {
        [
            f(r, &format!("{awalan}_meranti_{akhiran}")),
            f(r, &format!("{awalan}_rc_{akhiran}")),
            f(r, &format!("{awalan}_ki_{akhiran}")),
        ]
    };
    let mut awal_blok: HashMap<Kunci, ([f64; 3], [f64; 3])> = HashMap::new();
    for b in awal_rows {
        awal_blok.insert(kunci_blok(&b), (per_kel(&b, "volume", "m3"), per_kel(&b, "harga", "rp")));
    }
    let mut ext_blok: HashMap<Kunci, Vec<Ext>> = HashMap::new();
    for b in ext_rows {
        ext_blok.entry(kunci_blok(&b)).or_default().push(Ext {
            id: 0,
            judul: Value::Null,
            vol: per_kel(&b, "volume", "m3"),
            harga: per_kel(&b, "harga", "rp"),
        });
    }

    let mut pp_po: HashMap<(String, String), Vec<Ext>> = HashMap::new();
    for b in pp_rows {
        let (cust, po, _) = kunci_blok(&b);
        pp_po.entry((cust, po)).or_default().push(Ext {
            id: 0,
            judul: Value::Null,
            vol: per_kel(&b, "volume", "m3"),
            harga: per_kel(&b, "harga", "rp"),
        });
    }
    let berharga = |cust: &str, po: &str, kel: usize| {
        pp_po.get(&(cust.to_string(), po.to_string())).filter(|e| e.iter().any(|e| e.vol[kel] > 0.0 && e.harga[kel] > 0.0))
    };
    let mut volume_awal: HashMap<(String, String), [f64; 3]> = HashMap::new();
    for r in &po_rows {
        let kunci = (teks(r, "cust").unwrap_or_default().trim().to_lowercase(), norm(r.get("no_po_kontrak").and_then(Value::as_str)));
        volume_awal.insert(kunci, [f(r, "am"), f(r, "ar"), 0.0]);
    }

    let mut custs: Vec<Cust> = Vec::new();
    let mut idx: HashMap<String, usize> = HashMap::new();
    let mut ambil_cust = |custs: &mut Vec<Cust>, nama: Option<&str>, cid: Option<Value>| -> usize {
        let tampil = match nama {
            Some(n) if !n.is_empty() => n.to_string(),
            _ => "(Tanpa Pembeli)".to_string(),
        };
        let kunci = tampil.trim().to_lowercase();
        let i = *idx.entry(kunci).or_insert_with(|| {
            custs.push(Cust {
                nama: tampil.clone(), id: cid.clone(), pos: Vec::new(), urut: Vec::new(), by_norm: HashMap::new(),
                tot_ren: 0.0, tot_ren_rp: 0.0, tot_vol: 0.0, tot_nom: 0.0,
            });
            custs.len() - 1
        });
        if let Some(c) = cid {
            let sudah = custs[i].id.as_ref().map_or(false, |v| !v.is_null() && v.as_i64() != Some(0));
            if !sudah && c.as_i64() != Some(0) && !c.is_null() {
                custs[i].id = Some(c);
            }
        }
        i
    };

    for r in &po_rows {
        let ci = ambil_cust(&mut custs, r.get("cust").and_then(Value::as_str), r.get("id_customer").cloned());
        let harga = [f(r, "hm"), f(r, "hr"), f(r, "hk")];
        let rencana = [f(r, "rm"), f(r, "rr"), 0.0];
        let no_po = match r.get("no_po_kontrak").and_then(Value::as_str) {
            Some(x) if !x.is_empty() => x.to_string(),
            _ => "(Tanpa No)".to_string(),
        };
        let kp = (teks(r, "cust").unwrap_or_default().trim().to_lowercase(), norm(r.get("no_po_kontrak").and_then(Value::as_str)));
        let mut items = [item_kosong(), item_kosong(), item_kosong()];
        let (mut tot_ren, mut tot_ren_rp) = (0.0, 0.0);
        for k in 0..3 {
            items[k].harga = harga[k];
            items[k].rencana = rencana[k];
            // mutasi sisa kontrak sudah ikut volume tahapnya (awal / perpanjangan), jadi dinilai harga tahap itu
            items[k].rencana_nominal = nilai_kuota(k, harga[k], &kp, &volume_awal, &pp_po, &awal_blok, &ext_blok);
            tot_ren += rencana[k];
            tot_ren_rp += items[k].rencana_nominal;
        }
        let po = Po {
            no_po: no_po.clone(), status: teks(r, "status").unwrap_or_default(), matched: true, items, tot_ren, tot_ren_rp,
            tot_vol: 0.0, tot_nom: 0.0,
            tgl_mulai: r.get("tgl_mulai").cloned().unwrap_or(Value::Null),
            tgl_berakhir: r.get("tgl_berakhir").cloned().unwrap_or(Value::Null),
        };
        let c = &mut custs[ci];
        c.pos.push(po);
        let pi = c.pos.len() - 1;
        match c.urut.iter_mut().find(|(k, _)| *k == no_po) {
            Some(e) => e.1 = pi,
            None => c.urut.push((no_po, pi)),
        }
        c.by_norm.insert(norm(r.get("no_po_kontrak").and_then(Value::as_str)), pi);
    }

    // antrean penjualan per (customer, PO ternormalisasi, blok, kelompok)
    struct Antri {
        cust: Option<String>,
        vol: f64,
        sebelum: f64,
    }
    let mut antrean: Vec<((String, String, Option<String>, usize), Antri)> = Vec::new();
    let mut posisi: HashMap<(String, String, Option<String>, usize), usize> = HashMap::new();
    for sr in &sale_rows {
        let kel = match sr.get("kel").and_then(Value::as_str) {
            Some("Meranti") => 0,
            Some("RC") => 1,
            Some("KI") => 2,
            _ => 1,
        };
        let cust = teks(sr, "cust").unwrap_or_default().trim().to_lowercase();
        let po = norm(sr.get("po_raw").and_then(Value::as_str));
        let mut blok = teks(sr, "blok");
        let kb: Kunci = (cust.clone(), po.clone(), blok.clone());
        if !awal_blok.contains_key(&kb) && !ext_blok.contains_key(&kb) && berharga(&cust, &po, kel).is_some() {
            blok = None;
        }
        let kunci = (cust, po, blok, kel);
        let i = *posisi.entry(kunci.clone()).or_insert_with(|| {
            antrean.push((kunci.clone(), Antri { cust: teks(sr, "cust"), vol: 0.0, sebelum: 0.0 }));
            antrean.len() - 1
        });
        antrean[i].1.vol += f(sr, "vol");
        antrean[i].1.sebelum += f(sr, "sebelum");
    }

    for ((ckey, pnorm, blok, kel), a) in &antrean {
        let ci = ambil_cust(&mut custs, a.cust.as_deref(), None);
        let vol = a.vol;
        let c = &mut custs[ci];
        let pi = match c.by_norm.get(pnorm) {
            Some(i) => *i,
            None => match c.urut.iter().find(|(k, _)| k == "(PO tidak terdaftar)") {
                Some((_, i)) => *i,
                None => {
                    c.pos.push(Po {
                        no_po: "(PO tidak terdaftar)".into(), status: "-".into(), matched: false,
                        items: [item_kosong(), item_kosong(), item_kosong()], tot_ren: 0.0, tot_ren_rp: 0.0, tot_vol: 0.0,
                        tot_nom: 0.0, tgl_mulai: Value::Null, tgl_berakhir: Value::Null,
                    });
                    let i = c.pos.len() - 1;
                    c.urut.push(("(PO tidak terdaftar)".into(), i));
                    i
                }
            },
        };
        let po = &mut c.pos[pi];
        po.items[*kel].volume += vol;
        let kunci: Kunci = (ckey.clone(), pnorm.clone(), blok.clone());
        let (vol_awal, harga_blok) = awal_blok.get(&kunci).map(|(v, h)| (v[*kel], h[*kel])).unwrap_or((0.0, 0.0));
        let ext: &[Ext] = ext_blok.get(&kunci).map(Vec::as_slice).unwrap_or(&[]);
        let umum = !awal_blok.contains_key(&kunci) && !ext_blok.contains_key(&kunci);
        let tahap = match berharga(ckey, pnorm, *kel).filter(|_| umum) {
            Some(e) => {
                let awal = volume_awal.get(&(ckey.clone(), pnorm.clone())).map_or(0.0, |v| v[*kel]);
                susun_tahap(*kel, po.items[*kel].harga, awal, 0.0, e)
            }
            None => susun_tahap(*kel, po.items[*kel].harga, vol_awal, harga_blok, ext),
        };
        let nominal = round_py(alokasi_berurutan(a.sebelum, vol, &tahap).iter().map(|x| x.2).sum::<f64>(), 2);
        if vol > 0.0 && (nominal / vol - po.items[*kel].harga).abs() > 0.005 {
            po.items[*kel].beragam = true;
        }
        po.items[*kel].nominal += nominal;
        po.tot_vol += vol;
        po.tot_nom += nominal;
        c.tot_vol += vol;
        c.tot_nom += nominal;
    }

    // finalisasi
    let mut urutan: Vec<usize> = (0..custs.len()).collect();
    urutan.sort_by_key(|i| custs[*i].nama.to_lowercase());
    let (mut g_ren, mut g_ren_rp, mut g_vol, mut g_nom) = (0.0f64, 0.0f64, 0.0f64, 0.0f64);
    let mut out = Vec::new();
    for ci in urutan {
        let c = &mut custs[ci];
        let (mut c_ren, mut c_ren_rp) = (0.0f64, 0.0f64);
        let mut daftar: Vec<usize> = c.urut.iter().map(|(_, i)| *i).collect();
        let mut pos_json: Vec<(bool, String, Value)> = Vec::new();
        for pi in daftar.drain(..) {
            let po = &mut c.pos[pi];
            let mut items = Vec::new();
            for (k, it) in po.items.iter_mut().enumerate() {
                if !(it.volume > 0.0 || it.harga > 0.0 || it.rencana > 0.0) {
                    continue;
                }
                if it.beragam && it.volume > 0.0 {
                    it.harga = round_py(it.nominal / it.volume, 2);
                }
                it.rencana = round_py(it.rencana, 2);
                it.rencana_nominal = round_py(it.rencana_nominal, 2);
                it.volume = round_py(it.volume, 2);
                it.nominal = round_py(it.nominal, 2);
                items.push(json!({
                    "kelompok": KEL[k], "rencana": it.rencana, "rencana_nominal": it.rencana_nominal, "volume": it.volume, "harga": it.harga,
                    "nominal": it.nominal, "harga_beragam": it.beragam,
                }));
            }
            po.tot_ren = round_py(po.tot_ren, 2);
            po.tot_ren_rp = round_py(po.tot_ren_rp, 2);
            po.tot_vol = round_py(po.tot_vol, 2);
            po.tot_nom = round_py(po.tot_nom, 2);
            c_ren += po.tot_ren;
            c_ren_rp += po.tot_ren_rp;
            pos_json.push((
                po.matched,
                po.no_po.to_lowercase(),
                json!({
                    "no_po": po.no_po, "status": po.status, "matched": po.matched, "items": items,
                    "total_rencana": po.tot_ren, "total_rencana_nominal": po.tot_ren_rp,
                    "tgl_mulai": po.tgl_mulai, "tgl_berakhir": po.tgl_berakhir, "total_vol": po.tot_vol, "total_nominal": po.tot_nom,
                }),
            ));
        }
        pos_json.sort_by(|a, b| (!a.0, &a.1).cmp(&(!b.0, &b.1)));
        c.tot_ren = round_py(c_ren, 2);
        c.tot_ren_rp = round_py(c_ren_rp, 2);
        g_ren_rp += c.tot_ren_rp;
        c.tot_vol = round_py(c.tot_vol, 2);
        c.tot_nom = round_py(c.tot_nom, 2);
        g_ren += c.tot_ren;
        g_vol += c.tot_vol;
        g_nom += c.tot_nom;
        out.push(json!({
            "customer": c.nama, "id_customer": c.id.clone().unwrap_or(Value::Null),
            "pos": pos_json.into_iter().map(|x| x.2).collect::<Vec<_>>(),
            "total_rencana": c.tot_ren, "total_rencana_nominal": c.tot_ren_rp, "total_vol": c.tot_vol, "total_nominal": c.tot_nom,
        }));
    }
    Ok(json!({
        "customers": out, "grand_total_rencana": round_py(g_ren, 2),
        "grand_total_rencana_nominal": round_py(g_ren_rp, 2), "grand_total_vol": round_py(g_vol, 2),
        "grand_total_nominal": round_py(g_nom, 2),
    }))
}

async fn nominal(_u: AuthUser, State(s): State<AppState>, Query(a): Q) -> Hasil {
    let (tahun, bulan) = periode(&a)?;
    jawab(StatusCode::OK, hitung(&s, tahun, bulan).await?)
}

// ── Excel ───────────────────────────────────────────────────

fn e(x: XlsxError) -> ApiError {
    eprintln!("Galat Excel nominal: {x}");
    galat_500()
}

const BULAN: [&str; 13] =
    ["", "Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"];

fn num(v: &Value, k: &str) -> f64 {
    v.get(k).and_then(Value::as_f64).unwrap_or(0.0)
}

async fn nominal_unduh(_u: AuthUser, State(s): State<AppState>, Query(a): Q) -> Result<axum::response::Response, ApiError> {
    let (tahun, bulan) = periode(&a)?;
    let _ = arg(&a, "tahun");
    let data = hitung(&s, tahun, bulan).await?;

    let mut wb = Workbook::new();
    let ws = wb.add_worksheet();
    ws.set_name("Nominal Penjualan").map_err(e)?;
    margin_bawaan(ws);
    let periode_teks = match (tahun, bulan.filter(|b| *b != 0)) {
        (None, _) => "Semua Periode".to_string(),
        (Some(t), Some(b)) => format!("{} {t}", BULAN.get(b as usize).copied().unwrap_or("")),
        (Some(t), None) => format!("Tahun {t}"),
    };
    tulis(ws, 0, 0, V::T("REKAP NOMINAL PENJUALAN PER CUSTOMER & PO/KONTRAK"), &F::lap("DIN Light", 12.0).tebal()).map_err(e)?;
    tulis(ws, 1, 0, V::T(&format!("Periode: {periode_teks}")), &F::lap("DIN Light", 10.0)).map_err(e)?;

    let abu = 0xB0B8C4;
    let kotak = |g: F| g.garis().garis_warna(abu);
    let hdr = kotak(F::lap("DIN Light", 10.0).tebal().warna(0xFFFFFF).latar(0x1E3A5F).rata(FormatAlign::Center).bungkus());
    for (i, h) in ["Customer / PO", "Kelompok", "Vol Rencana (m3)", "Vol Realisasi (m3)", "Harga (Rp/m3)", "Nominal (Rp)"].iter().enumerate() {
        tulis(ws, 3, i as u16, V::T(h), &hdr).map_err(e)?;
    }
    let (vol_f, money) = ("#,##0.00", "#,##0");
    let mut r = 4u32;
    let customers = data["customers"].as_array().cloned().unwrap_or_default();
    // Rumus jumlah: daftar baris (0-based) → "=SUM(C5,C9)"; rentang berurutan → "=SUM(C5:C9)".
    let jumlah = |c: u16, baris: &[u32]| -> Option<String> {
        if baris.is_empty() {
            return None;
        }
        let urut = baris.windows(2).all(|w| w[1] == w[0] + 1);
        Some(if urut && baris.len() > 1 {
            format!("=SUM({}:{})", alamat(baris[0], c), alamat(*baris.last().unwrap(), c))
        } else {
            format!("=SUM({})", baris.iter().map(|b| alamat(*b, c)).collect::<Vec<_>>().join(","))
        })
    };
    // Angka atau rumus dengan hasil tersimpan = angka hitungan server.
    let isi = |ws: &mut rust_xlsxwriter::Worksheet, r: u32, c: u16, n: f64, baris: &[u32], g: &F| -> Result<(), XlsxError> {
        match jumlah(c, baris) {
            Some(f) => tulis(ws, r, c, V::RN(&f, n), g),
            None => tulis(ws, r, c, V::N(n), g),
        }
    };
    let mut baris_cust: Vec<u32> = Vec::new();
    for cust in &customers {
        let r_cust = r;
        baris_cust.push(r_cust);
        r += 1;
        let mut baris_po: Vec<u32> = Vec::new();
        for po in cust["pos"].as_array().cloned().unwrap_or_default() {
            let st = po["status"].as_str().unwrap_or("-");
            let lbl = format!("   {}{}", po["no_po"].as_str().unwrap_or(""), if !st.is_empty() && st != "-" { format!("  [{st}]") } else { String::new() });
            let items = po["items"].as_array().cloned().unwrap_or_default();
            let baris_it: Vec<u32> = (0..items.len() as u32).map(|i| r + 1 + i).collect();
            let g_po = |g: F| kotak(g.latar(0xF5F7FA));
            tulis(ws, r, 0, V::T(&lbl), &g_po(F::lap("DIN Light", 9.0).miring())).map_err(e)?;
            tulis(ws, r, 1, V::K, &g_po(F::lap("DIN Light", 9.0))).map_err(e)?;
            isi(ws, r, 2, num(&po, "total_rencana"), &baris_it, &g_po(F::lap("DIN Light", 9.0).angka(vol_f))).map_err(e)?;
            isi(ws, r, 3, num(&po, "total_vol"), &baris_it, &g_po(F::lap("DIN Light", 9.0).angka(vol_f))).map_err(e)?;
            tulis(ws, r, 4, V::K, &g_po(F::lap("DIN Light", 9.0))).map_err(e)?;
            isi(ws, r, 5, num(&po, "total_nominal"), &baris_it, &g_po(F::lap("DIN Light", 9.0).angka(money))).map_err(e)?;
            baris_po.push(r);
            r += 1;
            for it in items {
                let kel = it["kelompok"].as_str().unwrap_or("");
                let d = |g: F| kotak(g);
                tulis(ws, r, 0, V::T(&format!("      - {kel}")), &d(F::lap("DIN Light", 9.0))).map_err(e)?;
                tulis(ws, r, 1, V::T(kel), &d(F::lap("DIN Light", 9.0))).map_err(e)?;
                tulis(ws, r, 2, V::N(num(&it, "rencana")), &d(F::lap("DIN Light", 9.0).angka(vol_f))).map_err(e)?;
                tulis(ws, r, 3, V::N(num(&it, "volume")), &d(F::lap("DIN Light", 9.0).angka(vol_f))).map_err(e)?;
                tulis(ws, r, 4, V::N(num(&it, "harga")), &d(F::lap("DIN Light", 9.0).angka(money))).map_err(e)?;
                tulis(ws, r, 5, V::N(num(&it, "nominal")), &d(F::lap("DIN Light", 9.0).angka(money))).map_err(e)?;
                r += 1;
            }
        }
        let g_isi = |g: F| kotak(g.latar(0xE8F0FE));
        tulis(ws, r_cust, 0, V::T(cust["customer"].as_str().unwrap_or("")), &g_isi(F::lap("DIN Light", 10.0).tebal())).map_err(e)?;
        tulis(ws, r_cust, 1, V::K, &g_isi(F::lap("DIN Light", 9.0))).map_err(e)?;
        isi(ws, r_cust, 2, num(cust, "total_rencana"), &baris_po, &g_isi(F::lap("DIN Light", 10.0).tebal().angka(vol_f))).map_err(e)?;
        isi(ws, r_cust, 3, num(cust, "total_vol"), &baris_po, &g_isi(F::lap("DIN Light", 10.0).tebal().angka(vol_f))).map_err(e)?;
        tulis(ws, r_cust, 4, V::K, &g_isi(F::lap("DIN Light", 9.0))).map_err(e)?;
        isi(ws, r_cust, 5, num(cust, "total_nominal"), &baris_po, &g_isi(F::lap("DIN Light", 10.0).tebal().angka(money))).map_err(e)?;
    }
    let g_gt = |g: F| kotak(g.latar(0xE0F2F1));
    tulis(ws, r, 0, V::T("GRAND TOTAL"), &g_gt(F::lap("DIN Light", 11.0).tebal())).map_err(e)?;
    tulis(ws, r, 1, V::K, &g_gt(F::lap("DIN Light", 9.0))).map_err(e)?;
    isi(ws, r, 2, num(&data, "grand_total_rencana"), &baris_cust, &g_gt(F::lap("DIN Light", 9.0).tebal().angka(vol_f))).map_err(e)?;
    isi(ws, r, 3, num(&data, "grand_total_vol"), &baris_cust, &g_gt(F::lap("DIN Light", 9.0).tebal().angka(vol_f))).map_err(e)?;
    tulis(ws, r, 4, V::K, &g_gt(F::lap("DIN Light", 9.0))).map_err(e)?;
    isi(ws, r, 5, num(&data, "grand_total_nominal"), &baris_cust, &g_gt(F::lap("DIN Light", 9.0).tebal().angka(money))).map_err(e)?;
    for (i, w) in [40.0, 12.0, 16.0, 16.0, 15.0, 20.0].iter().enumerate() {
        ws.set_column_width(i as u16, *w).map_err(e)?;
    }
    ws.set_freeze_panes(4, 0).map_err(e)?;

    let per = match tahun {
        Some(t) => format!("{t}{}", bulan.filter(|b| *b != 0).map(|b| format!("_{b:02}")).unwrap_or_default()),
        None => "Semua".to_string(),
    };
    Ok((
        [(header::CONTENT_TYPE, MIME_XLSX.to_string()), (header::CONTENT_DISPOSITION, cd_lampiran(&format!("PUHH_Nominal_Penjualan_{per}.xlsx")))],
        simpan(wb).map_err(e)?,
    )
        .into_response())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ext(vm: f64, hm: f64) -> Ext {
        Ext { id: 0, judul: Value::Null, vol: [vm, 0.0, 0.0], harga: [hm, 0.0, 0.0] }
    }

    #[test]
    fn nilai_kuota_ikut_tahap_harga() {
        let kp = ("a".to_string(), "po1".to_string());
        // PO 100 m³ @1000: 60 di luar blok, blok B 40 @1500 (+10 perpanjangan tanpa harga = 1500),
        // perpanjangan PO 20 @2000, blok C hanya di perpanjangan 5 tanpa harga (= harga PO)
        let volume_awal = HashMap::from([(kp.clone(), [60.0, 0.0, 0.0])]);
        let pp_po = HashMap::from([(kp.clone(), vec![ext(20.0, 2000.0)])]);
        let kb = |b: &str| (kp.0.clone(), kp.1.clone(), Some(b.to_string()));
        let awal_blok = HashMap::from([(kb("B"), ([40.0, 0.0, 0.0], [1500.0, 0.0, 0.0]))]);
        let ext_blok = HashMap::from([(kb("B"), vec![ext(10.0, 0.0)]), (kb("C"), vec![ext(5.0, 0.0)])]);
        let rp = nilai_kuota(0, 1000.0, &kp, &volume_awal, &pp_po, &awal_blok, &ext_blok);
        assert_eq!(rp, 60.0 * 1000.0 + 20.0 * 2000.0 + 40.0 * 1500.0 + 10.0 * 1500.0 + 5.0 * 1000.0);
        // PO lain tidak ikut
        let lain = ("a".to_string(), "po2".to_string());
        assert_eq!(nilai_kuota(0, 1000.0, &lain, &volume_awal, &pp_po, &awal_blok, &ext_blok), 0.0);
    }
}
