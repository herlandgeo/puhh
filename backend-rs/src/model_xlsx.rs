//! Model lembar kerja sederhana (sel bergaya + gabungan + lebar kolom) yang bisa dirender ke .xlsx
//! (rust_xlsxwriter) sekaligus dibaca sebagai tabel nilai untuk pratinjau JSON. Dipakai laporan
//! yang hasilnya juga dipratinjau (`Rekap Bulanan`).

use crate::industri_xlsx::{gabung, margin_bawaan, tulis, F, V};
use rust_xlsxwriter::{FormatAlign, Image, Workbook, XlsxError};
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashMap};

#[derive(Clone, Debug)]
pub enum Isi {
    Kosong,
    T(String),
    N(f64),
    R(String), // rumus lengkap diawali '='
}

#[derive(Clone, Debug)]
pub struct Sel {
    pub isi: Isi,
    pub bold: bool,
    pub size: f64,
    pub h: &'static str,
    pub fill: Option<u32>,
    pub fmt: Option<&'static str>,
    pub border: bool,
    pub wrap: bool,
    pub color: u32,
    pub under: bool,
}

#[derive(Clone, Debug)]
pub struct O {
    pub bold: bool,
    pub size: f64,
    pub h: &'static str,
    pub fill: Option<u32>,
    pub fmt: Option<&'static str>,
    pub border: bool,
    pub wrap: bool,
    pub color: u32,
    pub under: bool,
}

impl O {
    pub fn d() -> O {
        O { bold: false, size: 10.0, h: "left", fill: None, fmt: None, border: true, wrap: false, color: 0x000000, under: false }
    }
    pub fn b(mut self) -> O {
        self.bold = true;
        self
    }
    pub fn s(mut self, x: f64) -> O {
        self.size = x;
        self
    }
    pub fn h(mut self, x: &'static str) -> O {
        self.h = x;
        self
    }
    pub fn fill(mut self, x: u32) -> O {
        self.fill = Some(x);
        self
    }
    pub fn fmt(mut self, x: &'static str) -> O {
        self.fmt = Some(x);
        self
    }
    pub fn nb(mut self) -> O {
        self.border = false;
        self
    }
    pub fn w(mut self) -> O {
        self.wrap = true;
        self
    }
    pub fn col(mut self, x: u32) -> O {
        self.color = x;
        self
    }
    pub fn u(mut self) -> O {
        self.under = true;
        self
    }
}

#[derive(Default)]
pub struct Lembar {
    pub nama: String,
    pub sel: BTreeMap<(u32, u32), Sel>,
    pub gabung: Vec<(u32, u32, u32, u32)>, // r1,c1,r2,c2 (1-based)
    pub lebar: BTreeMap<u16, f64>,          // kolom 1-based
    pub tinggi: BTreeMap<u32, f64>,
    pub gambar: Vec<(u32, u32, std::path::PathBuf)>, // baris, kolom (1-based)
}

impl Lembar {
    pub fn baru(nama: &str) -> Lembar {
        Lembar { nama: nama.chars().take(31).collect(), ..Default::default() }
    }

    pub fn c(&mut self, r: u32, col: u32, isi: Isi, o: O) {
        self.sel.insert(
            (r, col),
            Sel { isi, bold: o.bold, size: o.size, h: o.h, fill: o.fill, fmt: o.fmt, border: o.border, wrap: o.wrap, color: o.color, under: o.under },
        );
    }

    pub fn t(&mut self, r: u32, col: u32, s: &str, o: O) {
        self.c(r, col, Isi::T(s.to_string()), o)
    }

    pub fn n(&mut self, r: u32, col: u32, v: f64, o: O) {
        self.c(r, col, Isi::N(v), o)
    }

    pub fn r(&mut self, r: u32, col: u32, f: &str, o: O) {
        self.c(r, col, Isi::R(f.to_string()), o)
    }

    pub fn k(&mut self, r: u32, col: u32, o: O) {
        self.c(r, col, Isi::Kosong, o)
    }

    pub fn mg(&mut self, r1: u32, c1: u32, r2: u32, c2: u32) {
        self.gabung.push((r1, c1, r2, c2));
    }

    pub fn lebar(&mut self, kol: &[(u16, f64)]) {
        for (c, w) in kol {
            self.lebar.insert(*c, *w);
        }
    }

    /// `_title`: judul tengah tebal berwarna navy.
    pub fn judul(&mut self, r: u32, c1: u32, c2: u32, teks: &str) {
        self.mg(r, c1, r, c2);
        self.t(r, c1, teks, O::d().b().s(12.0).h("center").col(0x000000).nb());
        self.tinggi.insert(r, 20.0);
    }

    fn di_gabung_bukan_asal(&self, r: u32, c: u32) -> bool {
        self.gabung.iter().any(|(r1, c1, r2, c2)| r >= *r1 && r <= *r2 && c >= *c1 && c <= *c2 && !(r == *r1 && c == *c1))
    }

    fn g_f(s: &Sel) -> F {
        let mut g = F::new("DIN Light", s.size).warna(s.color);
        if s.bold {
            g = g.tebal();
        }
        if s.under {
            g = g.bawah();
        }
        if let Some(f) = s.fill {
            g = g.latar(f);
        }
        if let Some(f) = s.fmt {
            g = g.angka(f);
        }
        if s.border {
            g = g.garis();
        }
        g = g.rata(match s.h {
            "center" => FormatAlign::Center,
            "right" => FormatAlign::Right,
            _ => FormatAlign::Left,
        });
        if s.wrap {
            g = g.bungkus();
        }
        g
    }

    pub fn ke_xlsx(&self, wb: &mut Workbook) -> Result<(), XlsxError> {
        let ws = wb.add_worksheet();
        ws.set_name(&self.nama)?;
        ws.set_screen_gridlines(false);
        margin_bawaan(ws);
        for (c, w) in &self.lebar {
            ws.set_column_width(*c - 1, *w)?;
        }
        for (r, h) in &self.tinggi {
            ws.set_row_height(*r - 1, *h)?;
        }
        // sel asal gabungan: gabung dulu
        let mut sudah: HashMap<(u32, u32), bool> = HashMap::new();
        for (r1, c1, r2, c2) in &self.gabung {
            if r1 == r2 && c1 == c2 {
                continue; // gabungan satu sel = sel biasa
            }
            let (isi, g) = match self.sel.get(&(*r1, *c1)) {
                Some(s) => (s.isi.clone(), Self::g_f(s)),
                None => (Isi::Kosong, F::new("Calibri", 11.0)),
            };
            let v = match &isi {
                Isi::Kosong => V::K,
                Isi::T(t) => V::T(t),
                Isi::N(n) => V::N(*n),
                Isi::R(f) => V::R(f),
            };
            gabung(ws, *r1 - 1, (*c1 - 1) as u16, *r2 - 1, (*c2 - 1) as u16, v, &g)?;
            sudah.insert((*r1, *c1), true);
        }
        for ((r, c), s) in &self.sel {
            if sudah.contains_key(&(*r, *c)) || self.di_gabung_bukan_asal(*r, *c) {
                continue;
            }
            let g = Self::g_f(s);
            let v = match &s.isi {
                Isi::Kosong => V::K,
                Isi::T(t) => V::T(t),
                Isi::N(n) => V::N(*n),
                Isi::R(f) => V::R(f),
            };
            tulis(ws, *r - 1, (*c - 1) as u16, v, &g)?;
        }
        for (r, c, path) in &self.gambar {
            if let Ok(dasar) = Image::new(path) {
                let (dw, dh) = (dasar.width_dpi(), dasar.height_dpi());
                let img = dasar.set_width((150.0 * dw / 96.0).round() as u32).set_height((70.0 * dh / 96.0).round() as u32);
                let _ = ws.insert_image(*r - 1, (*c - 1) as u16, &img);
            }
        }
        Ok(())
    }

    // ── pratinjau: nilai sel, rumus SUM / + - dihitung ───────

    fn kunci(r: u32, c: u32) -> String {
        format!("{}{}", kolom_huruf(c), r)
    }

    fn mentah(&self, r: u32, c: u32) -> Option<&Isi> {
        let s = self.sel.get(&(r, c))?;
        match s.isi {
            Isi::Kosong => None,
            _ => Some(&s.isi),
        }
    }

    pub fn nilai_pratinjau(&self) -> Vec<Vec<Value>> {
        let maks_r = self.sel.keys().map(|k| k.0).max().unwrap_or(0);
        let maks_c = self.sel.keys().map(|k| k.1).max().unwrap_or(0);
        let mut memo: HashMap<String, Option<f64>> = HashMap::new();
        let mut rows: Vec<Vec<Value>> = Vec::new();
        for r in 1..=maks_r {
            let mut cells: Vec<Value> = Vec::new();
            for c in 1..=maks_c {
                // sel non-asal gabungan tidak punya nilai
                let v = match self.mentah(r, c) {
                    None => Value::String(String::new()),
                    Some(Isi::T(t)) => Value::String(t.clone()),
                    Some(Isi::N(n)) => json_angka(*n),
                    Some(Isi::R(f)) => match self.hitung(&Self::kunci(r, c), f, &mut memo, &mut Vec::new()) {
                        Some(x) => json_angka(x),
                        None => Value::String(String::new()),
                    },
                    Some(Isi::Kosong) => Value::String(String::new()),
                };
                cells.push(v);
            }
            while cells.last().map_or(false, |x| x == &Value::String(String::new())) {
                cells.pop();
            }
            rows.push(cells);
        }
        while rows.last().map_or(false, |r| r.is_empty()) {
            rows.pop();
        }
        rows
    }

    fn angka_sel(&self, kunci: &str, memo: &mut HashMap<String, Option<f64>>, lihat: &mut Vec<String>) -> f64 {
        // hanya sel tersimpan; token bukan alamat → 0
        let (c, r) = match pecah_alamat(kunci) {
            Some(x) => x,
            None => return 0.0,
        };
        match self.mentah(r, c) {
            Some(Isi::N(n)) => *n,
            Some(Isi::T(t)) => t.trim().parse().unwrap_or(0.0),
            Some(Isi::R(f)) => self.hitung(kunci, f, memo, lihat).unwrap_or(0.0),
            _ => 0.0,
        }
    }

    fn hitung(&self, kunci: &str, f: &str, memo: &mut HashMap<String, Option<f64>>, lihat: &mut Vec<String>) -> Option<f64> {
        if let Some(x) = memo.get(kunci) {
            return *x;
        }
        if lihat.iter().any(|x| x == kunci) {
            return Some(0.0);
        }
        lihat.push(kunci.to_string());
        let isi = f.trim_start_matches('=');
        let hasil = if isi.len() > 5 && isi[..4].eq_ignore_ascii_case("SUM(") && isi.ends_with(')') {
            let mut total = 0.0;
            for arg in isi[4..isi.len() - 1].split(',') {
                for k in sel_dalam(arg) {
                    total += self.angka_sel(&k, memo, lihat);
                }
            }
            Some((total * 1e4).round() / 1e4)
        } else if isi.to_uppercase().starts_with("SUMIF(") {
            None
        } else if isi.chars().all(|c| c.is_ascii_alphanumeric() || c == '.' || c.is_whitespace() || c == '+' || c == '-') {
            let mut total = 0.0;
            let mut tanda = 1.0;
            let mut tok = String::new();
            let mut proses = |tok: &mut String, tanda: f64, total: &mut f64, me: &Lembar, memo: &mut HashMap<String, Option<f64>>, lihat: &mut Vec<String>| {
                if tok.is_empty() {
                    return;
                }
                if pecah_alamat(tok).is_some() {
                    *total += tanda * me.angka_sel(tok, memo, lihat);
                } else {
                    *total += tanda * tok.parse::<f64>().unwrap_or(0.0);
                }
                tok.clear();
            };
            for ch in isi.chars() {
                match ch {
                    '+' | '-' => {
                        proses(&mut tok, tanda, &mut total, self, memo, lihat);
                        tanda = if ch == '+' { 1.0 } else { -1.0 };
                    }
                    c if c.is_whitespace() => {}
                    c => tok.push(c),
                }
            }
            proses(&mut tok, tanda, &mut total, self, memo, lihat);
            Some((total * 1e4).round() / 1e4)
        } else {
            None
        };
        lihat.pop();
        memo.insert(kunci.to_string(), hasil);
        hasil
    }
}

fn json_angka(x: f64) -> Value {
    if x.fract() == 0.0 && x.abs() < 1e15 { json!(x as i64) } else { json!(x) }
}

pub fn kolom_huruf(c: u32) -> String {
    let mut n = c;
    let mut s = String::new();
    while n > 0 {
        s.insert(0, (b'A' + ((n - 1) % 26) as u8) as char);
        n = (n - 1) / 26;
    }
    s
}

fn kolom_indeks(h: &str) -> u32 {
    h.chars().fold(0, |a, c| a * 26 + (c.to_ascii_uppercase() as u32 - 'A' as u32 + 1))
}

fn pecah_alamat(a: &str) -> Option<(u32, u32)> {
    let huruf: String = a.chars().take_while(|c| c.is_ascii_alphabetic()).collect();
    let angka: String = a.chars().skip(huruf.len()).collect();
    if huruf.is_empty() || angka.is_empty() || !angka.chars().all(|c| c.is_ascii_digit()) {
        return None;
    }
    Some((kolom_indeks(&huruf), angka.parse().ok()?))
}

fn sel_dalam(token: &str) -> Vec<String> {
    let t = token.trim().replace('$', "");
    if let Some((a, b)) = t.split_once(':') {
        if let (Some((c1, r1)), Some((c2, r2))) = (pecah_alamat(a), pecah_alamat(b)) {
            let mut v = Vec::new();
            for r in r1..=r2 {
                for c in c1..=c2 {
                    v.push(format!("{}{}", kolom_huruf(c), r));
                }
            }
            return v;
        }
    }
    vec![t]
}
