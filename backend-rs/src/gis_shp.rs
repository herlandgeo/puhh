//! `POST /api/gis/parse-shp` — padanan `parse_shp` di `routes/gis.py` (pyshp 2.3): baca berkas
//! `.shp` saja (tanpa .dbf → `properties` kosong), ubah tiap shape ke GeoJSON persis seperti
//! `Shape.__geo_interface__` (ring searah jarum jam = sisi luar, berlawanan = lubang,
//! `organize_polygon_rings`), simpan ke `t_gis_layers` (kolom `geojson` TEXT = `json.dumps` Python).

use crate::auth::AppState;
use crate::db::{self, Param};
use crate::guard::{ApiError, AuthUser};
use crate::pratinjau_docx::pf;
use axum::{
    extract::{DefaultBodyLimit, Multipart, State},
    http::StatusCode,
    response::{IntoResponse, Response},
    routing::post,
    Json, Router,
};
use serde_json::{json, Value};

pub fn router() -> Router<AppState> {
    Router::new().route("/api/gis/parse-shp", post(unggah).layer(DefaultBodyLimit::max(50 * 1024 * 1024)))
}

type Titik = (f64, f64);

struct Shape {
    jenis: i32,
    parts: Vec<i32>,
    points: Vec<Titik>,
}

// ── pembacaan .shp (Reader.__shpHeader / iterShapes / __shape) ──

struct Baca<'a> {
    b: &'a [u8],
    pos: usize,
}

impl Baca<'_> {
    fn ambil(&mut self, n: usize) -> Result<&[u8], String> {
        let akhir = (self.pos + n).min(self.b.len());
        let s = &self.b[self.pos.min(self.b.len())..akhir];
        self.pos += n.min(self.b.len().saturating_sub(self.pos));
        if s.len() != n {
            return Err(format!("unpack requires a buffer of {n} bytes"));
        }
        Ok(s)
    }
    fn i32_be(&mut self) -> Result<i32, String> {
        Ok(i32::from_be_bytes(self.ambil(4)?.try_into().unwrap()))
    }
    fn i32_le(&mut self) -> Result<i32, String> {
        Ok(i32::from_le_bytes(self.ambil(4)?.try_into().unwrap()))
    }
    fn f64_le(&mut self) -> Result<f64, String> {
        Ok(f64::from_le_bytes(self.ambil(8)?.try_into().unwrap()))
    }
}

fn baca_shp(raw: &[u8]) -> Result<Vec<Shape>, String> {
    let mut f = Baca { b: raw, pos: 24 };
    // header: panjang (abaikan), tipe, bbox, zbox, mbox
    let _ = f.i32_be()?;
    f.pos = 32;
    let _ = f.i32_le()?;
    for _ in 0..8 {
        f.f64_le()?;
    }
    f.pos = 100;
    let mut hasil = Vec::new();
    let mut putaran = 0usize;
    while f.pos < raw.len() {
        putaran += 1;
        if putaran > 10_000_000 {
            return Err("berkas SHP tidak wajar".into());
        }
        let _rec = f.i32_be()?;
        let panjang = f.i32_be()?;
        // rekaman wajib maju: panjang negatif memutar balik pembaca dan mengulang rekaman yang sama
        if panjang < 2 {
            return Err("panjang rekaman tidak sah".into());
        }
        let next = f.pos + 2 * panjang as usize;
        let jenis = f.i32_le()?;
        let mut shape = Shape { jenis, parts: vec![], points: vec![] };
        if [3, 5, 8, 13, 15, 18, 23, 25, 28, 31].contains(&jenis) {
            for _ in 0..4 {
                f.f64_le()?; // bbox
            }
        }
        let mut n_parts = 0i32;
        let mut n_points = 0i32;
        if [3, 5, 13, 15, 23, 25, 31].contains(&jenis) {
            n_parts = f.i32_le()?;
        }
        if [3, 5, 8, 13, 15, 18, 23, 25, 28, 31].contains(&jenis) {
            n_points = f.i32_le()?;
        }
        if n_parts != 0 {
            let n = n_parts.max(0) as usize;
            let b = f.ambil(n * 4)?.to_vec();
            shape.parts = b.chunks(4).map(|c| i32::from_le_bytes(c.try_into().unwrap())).collect();
        }
        if jenis == 31 {
            f.ambil(n_parts.max(0) as usize * 4)?;
        }
        if n_points != 0 {
            let n = n_points.max(0) as usize;
            let b = f.ambil(n * 16)?.to_vec();
            shape.points = b.chunks(16).map(|c| (f64::from_le_bytes(c[..8].try_into().unwrap()), f64::from_le_bytes(c[8..].try_into().unwrap()))).collect();
        }
        if [13, 15, 18, 31].contains(&jenis) {
            f.ambil(16)?;
            f.ambil(n_points.max(0) as usize * 8)?;
        }
        if [1, 11, 21].contains(&jenis) {
            let x = f.f64_le()?;
            let y = f.f64_le()?;
            shape.points = vec![(x, y)];
        }
        if jenis == 11 {
            f.f64_le()?;
        }
        // irisan tumpang tindih melipatgandakan titik; ring sangat banyak = pemeriksaan kuadratik
        let sah = shape.parts.windows(2).all(|w| w[0] <= w[1])
            && shape.parts.iter().all(|p| *p >= 0 && *p as usize <= shape.points.len())
            && shape.parts.len() <= 5_000;
        if !sah {
            return Err("susunan bagian geometri tidak sah".into());
        }
        f.pos = next;
        hasil.push(shape);
    }
    Ok(hasil)
}

// ── GeoJSON (Shape.__geo_interface__) ───────────────────────

/// Nilai JSON berurutan, ditulis seperti `json.dumps` Python (urutan kunci asli).
enum J {
    Obj(Vec<(&'static str, J)>),
    Arr(Vec<J>),
    Num(f64),
    Str(&'static str),
}

impl J {
    fn nilai(&self) -> Value {
        match self {
            J::Obj(o) => Value::Object(o.iter().map(|(k, v)| (k.to_string(), v.nilai())).collect()),
            J::Arr(a) => Value::Array(a.iter().map(J::nilai).collect()),
            J::Num(x) => serde_json::Number::from_f64(*x).map(Value::Number).unwrap_or(Value::Null),
            J::Str(s) => Value::String(s.to_string()),
        }
    }
    fn dumps(&self) -> String {
        match self {
            J::Obj(o) => format!("{{{}}}", o.iter().map(|(k, v)| format!("\"{k}\": {}", v.dumps())).collect::<Vec<_>>().join(", ")),
            J::Arr(a) => format!("[{}]", a.iter().map(J::dumps).collect::<Vec<_>>().join(", ")),
            J::Num(x) if x.is_nan() => "NaN".into(),
            J::Num(x) if x.is_infinite() => (if *x > 0.0 { "Infinity" } else { "-Infinity" }).into(),
            J::Num(x) => pf(*x),
            J::Str(s) => format!("\"{s}\""),
        }
    }
}

fn titik(p: Titik) -> J {
    J::Arr(vec![J::Num(p.0), J::Num(p.1)])
}

fn deret(ps: &[Titik]) -> J {
    J::Arr(ps.iter().map(|p| titik(*p)).collect())
}

/// Irisan ala Python `seq[a:b]` (indeks negatif dari belakang, dipotong ke batas).
fn iris(ps: &[Titik], a: i64, b: Option<i64>) -> &[Titik] {
    let n = ps.len() as i64;
    let norm = |i: i64| if i < 0 { (n + i).max(0) } else { i.min(n) };
    let (a, b) = (norm(a), norm(b.unwrap_or(n)));
    if a >= b { &[] } else { &ps[a as usize..b as usize] }
}

fn luas_bertanda(ring: &[Titik]) -> Result<f64, String> {
    if ring.len() < 2 {
        return Err("list index out of range".into());
    }
    let mut xs: Vec<f64> = ring.iter().map(|p| p.0).collect();
    let mut ys: Vec<f64> = ring.iter().map(|p| p.1).collect();
    xs.push(xs[1]);
    ys.push(ys[1]);
    let mut a = 0.0;
    for i in 1..ring.len() {
        a += xs[i] * (ys[i + 1] - ys[i - 1]);
    }
    Ok(a)
}

fn searah_jarum(ring: &[Titik]) -> Result<bool, String> {
    Ok(luas_bertanda(ring)? < 0.0)
}

fn bbox(ring: &[Titik]) -> Result<(f64, f64, f64, f64), String> {
    if ring.is_empty() {
        return Err("not enough values to unpack".into());
    }
    let mn = |f: fn(&Titik) -> f64| ring.iter().map(f).fold(f64::INFINITY, f64::min);
    let mx = |f: fn(&Titik) -> f64| ring.iter().map(f).fold(f64::NEG_INFINITY, f64::max);
    Ok((mn(|p| p.0), mn(|p| p.1), mx(|p| p.0), mx(|p| p.1)))
}

fn bbox_memuat(a: (f64, f64, f64, f64), b: (f64, f64, f64, f64)) -> bool {
    a.0 < b.0 && a.2 > b.2 && a.1 < b.1 && a.3 > b.3
}

fn ring_memuat_titik(ring: &[Titik], p: Titik) -> bool {
    let (tx, ty) = p;
    let Some(mut v0) = ring.first().copied() else { return false };
    let mut y0 = v0.1 >= ty;
    let mut dalam = false;
    for v1 in &ring[1..] {
        let y1 = v1.1 >= ty;
        if y0 != y1 {
            let x0 = v0.0 >= tx;
            if x0 == (v1.0 >= tx) {
                if x0 {
                    dalam = !dalam;
                }
            } else if v1.0 - (v1.1 - ty) * (v0.0 - v1.0) / (v0.1 - v1.1) >= tx {
                dalam = !dalam;
            }
        }
        y0 = y1;
        v0 = *v1;
    }
    dalam
}

fn sampel_ring(ring: &[Titik], ccw: bool) -> Result<Titik, String> {
    if ring.len() < 2 {
        return Err("list index out of range".into());
    }
    let mut trip: Vec<Titik> = Vec::new();
    for p in ring.iter().chain(std::iter::once(&ring[1])) {
        if !trip.contains(p) {
            trip.push(*p);
        }
        if trip.len() == 3 {
            let lurus = (trip[0].1 - trip[1].1) * (trip[0].0 - trip[2].0) == (trip[0].1 - trip[2].1) * (trip[0].0 - trip[1].0);
            if !lurus {
                let tutup = [trip[0], trip[1], trip[2], trip[0]];
                let trip_ccw = !searah_jarum(&tutup)?;
                if ccw == trip_ccw {
                    let xm = (0.0 + trip[0].0 + trip[1].0 + trip[2].0) / 3.0;
                    let ym = (0.0 + trip[0].1 + trip[1].1 + trip[2].1) / 3.0;
                    if ring_memuat_titik(ring, (xm, ym)) {
                        return Ok((xm, ym));
                    }
                }
            }
            trip.remove(0);
        }
    }
    Err("Unexpected error: Unable to find a ring sample point.".into())
}

/// `organize_polygon_rings(rings)`.
fn susun_poligon(rings: Vec<Vec<Titik>>) -> Result<Vec<Vec<Vec<Titik>>>, String> {
    let mut luar = Vec::new();
    let mut lubang = Vec::new();
    for r in rings {
        if searah_jarum(&r)? {
            luar.push(r);
        } else {
            lubang.push(r);
        }
    }
    if luar.len() == 1 {
        let mut poly = vec![luar.remove(0)];
        poly.extend(lubang);
        return Ok(vec![poly]);
    }
    if luar.is_empty() {
        return Ok(lubang.into_iter().map(|r| vec![r]).collect());
    }
    if lubang.is_empty() {
        return Ok(luar.into_iter().map(|r| vec![r]).collect());
    }
    let bb_luar: Vec<_> = luar.iter().map(|r| bbox(r)).collect::<Result<_, _>>()?;
    let mut calon: Vec<Option<Vec<usize>>> = Vec::new();
    for h in &lubang {
        let bh = bbox(h)?;
        calon.push(Some((0..luar.len()).filter(|&i| bbox_memuat(bb_luar[i], bh)).collect()));
    }
    for (hi, c) in calon.iter_mut().enumerate() {
        let c = c.as_mut().unwrap();
        if c.len() > 1 {
            let ccw = !searah_jarum(&lubang[hi])?;
            let s = sampel_ring(&lubang[hi], ccw)?;
            *c = c.iter().copied().filter(|&ei| ring_memuat_titik(&luar[ei], s)).collect();
        }
    }
    for c in calon.iter_mut() {
        let c = c.as_mut().unwrap();
        if c.len() > 1 {
            let mut urut: Vec<(f64, usize)> = Vec::new();
            for &ei in c.iter() {
                urut.push((luas_bertanda(&luar[ei])?.abs(), ei));
            }
            // sorted(..., key=abs area): stabil, ambil yang terkecil
            let mut terpilih = urut[0];
            for x in &urut[1..] {
                if x.0 < terpilih.0 {
                    terpilih = *x;
                }
            }
            *c = vec![terpilih.1];
        }
    }
    let mut yatim = Vec::new();
    for (hi, c) in calon.iter_mut().enumerate() {
        if c.as_ref().unwrap().is_empty() {
            yatim.push(hi);
            *c = None;
        }
    }
    let mut polys = Vec::new();
    for (ei, ext) in luar.iter().enumerate() {
        let mut poly = vec![ext.clone()];
        for (hi, c) in calon.iter().enumerate() {
            if let Some(c) = c {
                if c[0] == ei {
                    poly.push(lubang[hi].clone());
                }
            }
        }
        polys.push(poly);
    }
    for hi in yatim {
        polys.push(vec![lubang[hi].clone()]);
    }
    Ok(polys)
}

fn geometri(s: &Shape) -> Result<J, String> {
    let g = |t: &'static str, c: J| J::Obj(vec![("type", J::Str(t)), ("coordinates", c)]);
    match s.jenis {
        1 | 11 | 21 => Ok(match s.points.first() {
            None => g("Point", J::Arr(vec![])),
            Some(p) => g("Point", titik(*p)),
        }),
        8 | 18 | 28 => Ok(g("MultiPoint", deret(&s.points))),
        3 | 13 | 23 => {
            if s.parts.is_empty() {
                Ok(g("LineString", J::Arr(vec![])))
            } else if s.parts.len() == 1 {
                Ok(g("LineString", deret(&s.points)))
            } else {
                let mut co = Vec::new();
                for w in s.parts.windows(2) {
                    co.push(deret(iris(&s.points, w[0] as i64, Some(w[1] as i64))));
                }
                co.push(deret(iris(&s.points, *s.parts.last().unwrap() as i64, None)));
                Ok(g("MultiLineString", J::Arr(co)))
            }
        }
        5 | 15 | 25 => {
            if s.parts.is_empty() {
                return Ok(g("Polygon", J::Arr(vec![])));
            }
            let mut rings = Vec::new();
            for i in 0..s.parts.len() {
                let akhir = s.parts.get(i + 1).map(|x| *x as i64);
                rings.push(iris(&s.points, s.parts[i] as i64, Some(akhir.unwrap_or(s.points.len() as i64))).to_vec());
            }
            let polys = susun_poligon(rings)?;
            let ke_j = |poly: &Vec<Vec<Titik>>| J::Arr(poly.iter().map(|r| deret(r)).collect());
            if polys.len() == 1 {
                Ok(g("Polygon", ke_j(&polys[0])))
            } else {
                Ok(g("MultiPolygon", J::Arr(polys.iter().map(ke_j).collect())))
            }
        }
        x => Err(format!("Shape type \"{x}\" cannot be represented as GeoJSON.")),
    }
}

fn galat(st: StatusCode, pesan: &str) -> Response {
    (st, Json(json!({ "error": pesan }))).into_response()
}

async fn unggah(u: AuthUser, State(s): State<AppState>, mut mp: Multipart) -> Result<Response, ApiError> {
    u.butuh_role("operator")?;
    let mut berkas: Option<(String, Vec<u8>)> = None;
    let mut nama_form: Option<String> = None;
    while let Ok(Some(f)) = mp.next_field().await {
        match f.name() {
            // request.files hanya memuat bagian yang benar-benar berkas (punya filename)
            Some("file") if berkas.is_none() && f.file_name().is_some() => {
                let fn_ = f.file_name().unwrap_or("").to_string();
                let isi = f.bytes().await.map(|b| b.to_vec()).unwrap_or_default();
                berkas = Some((fn_, isi));
            }
            Some("name") if nama_form.is_none() => nama_form = f.text().await.ok(),
            _ => {}
        }
    }
    let Some((nama_berkas, raw)) = berkas else {
        return Ok(galat(StatusCode::BAD_REQUEST, "Berkas tidak ditemukan"));
    };
    let dasar = nama_form.filter(|x| !x.is_empty()).or(Some(nama_berkas).filter(|x| !x.is_empty())).unwrap_or_else(|| "layer".into());
    let nama = dasar.replace(".shp", "").trim().to_string();
    let nama = if nama.is_empty() { "Layer SHP".to_string() } else { nama };

    if crate::gis::nama_petak(&nama) {
        return Ok(galat(StatusCode::BAD_REQUEST, "Nama layer ini dipakai batas petak. Pakai nama lain."));
    }
    let shapes = match baca_shp(&raw) {
        Ok(x) => x,
        Err(e) => return Ok(galat(StatusCode::BAD_REQUEST, &format!("Gagal membaca SHP: {e}"))),
    };
    let mut fitur = Vec::new();
    for sh in &shapes {
        let Ok(geom) = geometri(sh) else { continue };
        fitur.push(J::Obj(vec![("type", J::Str("Feature")), ("geometry", geom), ("properties", J::Obj(vec![]))]));
    }
    let n = fitur.len();
    let gj = J::Obj(vec![("type", J::Str("FeatureCollection")), ("features", J::Arr(fitur))]);
    let gaya = r##"{"color": "#8b5cf6", "fillColor": "#8b5cf6", "weight": 2, "fillOpacity": 0.12, "pointRadius": 5}"##;
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    let mut p = Param::default();
    let (pn, pg, ps, pu) = (p.ikat_str(&nama), p.ikat_str(&gj.dumps()), p.ikat_str(gaya), p.ikat_str(&u.0.sub));
    let id = match db::satu(
        &mut c,
        p.kueri(&format!("INSERT INTO t_gis_layers (name, geojson, style, created_by) VALUES ({pn},{pg},{ps}::jsonb,{pu}::int) RETURNING id")),
    )
    .await
    {
        Ok(Some(r)) => r.get("id").cloned().unwrap_or(Value::Null),
        Ok(None) => Value::Null,
        Err(_) => return Ok(galat(StatusCode::BAD_REQUEST, "Gagal membaca SHP: gagal menyimpan layer")),
    };
    Ok(Json(json!({ "ok": true, "geojson": gj.nilai(), "count": n, "id": id })).into_response())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn poligon_dengan_lubang() {
        // luar searah jarum jam, lubang berlawanan
        let luar = vec![(0.0, 0.0), (0.0, 10.0), (10.0, 10.0), (10.0, 0.0), (0.0, 0.0)];
        let lub = vec![(2.0, 2.0), (4.0, 2.0), (4.0, 4.0), (2.0, 4.0), (2.0, 2.0)];
        let p = susun_poligon(vec![luar.clone(), lub.clone()]).unwrap();
        assert_eq!(p.len(), 1);
        assert_eq!(p[0].len(), 2);
        let luar2: Vec<Titik> = luar.iter().map(|(x, y)| (x + 20.0, *y)).collect();
        let p = susun_poligon(vec![luar, lub, luar2]).unwrap();
        assert_eq!((p.len(), p[0].len(), p[1].len()), (2, 2, 1));
        assert_eq!(J::Obj(vec![("a", J::Num(1.0)), ("b", J::Arr(vec![J::Num(1e-5)]))]).dumps(), "{\"a\": 1.0, \"b\": [1e-05]}");
    }
}
