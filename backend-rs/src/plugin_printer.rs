//! Layanan plugin `printer`: meneruskan ZPL ke Zebra Browser Print yang berjalan di komputer ini.
//!
//! Plugin terkurung (CSP `connect-src 'none'`) sehingga tak bisa memanggil Browser Print sendiri;
//! server sidecar desktop berjalan di laptop operator yang sama, jadi dialah yang memanggilnya.
//! Server web (HF) tidak punya printer pengguna → ditolak. Alamat tetap 127.0.0.1:9100, plugin
//! tidak bisa mengarahkannya ke host lain.
//!
//! Cadangan Windows: bila Browser Print gagal menulis (mis. "Unable to establish connection" padahal printer
//! sehat), `printer.kirim` mengirim data RAW lewat antrean cetak Windows ke printer berdriver Zebra/ZDesigner.
//! Jalur ini hanya bisa mengirim; `printer.baca` (status/getvar) tetap butuh Browser Print.
//!
//! Bluetooth: Browser Print tidak menampilkan printer Bluetooth, jadi port serial Bluetooth milik Zebra
//! (COMx yang dibuat Windows saat pairing, VID 0A5F) ikut didaftarkan sebagai `connection: "bluetooth"` dan
//! dilayani langsung lewat port itu (kirim & baca, tanpa Browser Print). Port dibiarkan terbuka dengan pembaca
//! latar supaya jawaban getvar/~HQES tidak hilang di antara `kirim` dan `baca`.
use crate::guard::ApiError;
use axum::http::StatusCode;
use serde_json::{json, Value};
use std::{sync::OnceLock, time::Duration};

const BROWSER_PRINT: &str = "http://127.0.0.1:9100";
const MAKS_ZPL: usize = 4 * 1024 * 1024;

fn klien() -> &'static reqwest::Client {
    static K: OnceLock<reqwest::Client> = OnceLock::new();
    K.get_or_init(|| reqwest::Client::builder().timeout(Duration::from_secs(20)).build().expect("klien http"))
}

fn galat(kode: StatusCode, pesan: &str) -> ApiError {
    ApiError::new(kode, pesan)
}

fn tak_terjangkau(e: reqwest::Error) -> ApiError {
    galat(
        StatusCode::SERVICE_UNAVAILABLE,
        &format!("Browser Print tidak menjawab di {BROWSER_PRINT} ({e}). Pastikan aplikasi Zebra Browser Print berjalan di laptop ini."),
    )
}

async fn minta(rq: reqwest::RequestBuilder) -> Result<String, ApiError> {
    let r = rq.send().await.map_err(tak_terjangkau)?;
    let kode = r.status();
    let teks = r.text().await.map_err(tak_terjangkau)?;
    if !kode.is_success() {
        return Err(galat(StatusCode::BAD_GATEWAY, &format!("Browser Print menjawab HTTP {}: {}", kode.as_u16(), teks.chars().take(200).collect::<String>())));
    }
    Ok(teks)
}

fn kirim(jalur: &str, badan: &Value) -> reqwest::RequestBuilder {
    // Browser Print membaca JSON dari badan text/plain (sama dengan SDK resminya)
    klien().post(format!("{BROWSER_PRINT}{jalur}")).header("Content-Type", "text/plain;charset=UTF-8").body(badan.to_string())
}

/// Printer harus objek perangkat dari `printer.daftar` (punya `uid`).
fn perangkat(arg: &Value) -> Result<Value, ApiError> {
    let d = arg.get("device").filter(|d| d.get("uid").and_then(Value::as_str).is_some_and(|u| !u.is_empty()));
    d.cloned().ok_or_else(|| galat(StatusCode::BAD_REQUEST, "Printer belum dipilih (device.uid wajib)"))
}

fn json_atau_null(t: &str) -> Value {
    serde_json::from_str(t.trim()).unwrap_or(Value::Null)
}

pub async fn panggil(metode: &str, arg: &Value) -> Result<Value, ApiError> {
    if !crate::sistem::desktop() {
        return Err(galat(
            StatusCode::NOT_FOUND,
            "Cetak langsung hanya tersedia di aplikasi desktop PUHH&IN yang terpasang di laptop yang tersambung ke printer.",
        ));
    }
    Ok(match metode {
        "printer.daftar" => {
            let bt: Vec<Value> = tokio::task::spawn_blocking(bt::daftar).await.unwrap_or_default().into_iter().map(|(port, mac)| perangkat_bt(&port, &mac)).collect();
            let (mut printer, bawaan) = match minta(klien().get(format!("{BROWSER_PRINT}/available"))).await {
                Ok(ada) => {
                    let bawaan = minta(klien().get(format!("{BROWSER_PRINT}/default?type=printer"))).await.unwrap_or_default();
                    (json_atau_null(&ada).get("printer").and_then(Value::as_array).cloned().unwrap_or_default(), json_atau_null(&bawaan))
                }
                // Browser Print mati tetapi ada printer Bluetooth: tetap bisa dipakai
                Err(e) if bt.is_empty() => return Err(e),
                Err(_) => (vec![], Value::Null),
            };
            printer.extend(bt);
            json!({ "printer": printer, "bawaan": bawaan })
        }
        "printer.kirim" => {
            let device = perangkat(arg)?;
            let data = arg.get("data").and_then(Value::as_str).filter(|d| !d.trim().is_empty());
            let data = data.ok_or_else(|| galat(StatusCode::BAD_REQUEST, "ZPL kosong"))?;
            if data.len() > MAKS_ZPL {
                return Err(galat(StatusCode::BAD_REQUEST, "ZPL maks. 4 MB sekali kirim; pecah cetak massal jadi beberapa bagian"));
            }
            if let Some(port) = port_bt(&device).await? {
                let bytes = data.as_bytes().to_vec();
                tokio::task::spawn_blocking(move || bt::kirim(&port, &bytes)).await.map_err(|_| gagal_bt("tugas terhenti"))?.map_err(|e| gagal_bt(&e))?;
                return Ok(json!({ "terkirim": true, "lewat": "bluetooth" }));
            }
            match minta(kirim("/write", &json!({ "device": device, "data": data }))).await {
                Ok(_) => json!({ "terkirim": true, "lewat": "browser_print" }),
                Err(e) => {
                    let alasan_bp = e.body["error"].as_str().unwrap_or("Browser Print gagal.").to_string();
                    let koneksi = device.get("connection").and_then(Value::as_str).unwrap_or("").to_string();
                    let bytes = data.as_bytes().to_vec();
                    let hasil = tokio::task::spawn_blocking(move || windows::kirim_raw(&koneksi, &bytes))
                        .await
                        .map_err(|_| galat(StatusCode::INTERNAL_SERVER_ERROR, &alasan_bp))?;
                    match hasil {
                        Ok(nama) => json!({ "terkirim": true, "lewat": "windows", "printer_windows": nama }),
                        Err(alasan) => {
                            return Err(galat(StatusCode::BAD_GATEWAY, &format!("{alasan_bp} Cadangan lewat driver Windows juga gagal: {alasan}")));
                        }
                    }
                }
            }
        }
        "printer.baca" => {
            let device = perangkat(arg)?;
            if let Some(port) = port_bt(&device).await? {
                let teks = tokio::task::spawn_blocking(move || bt::baca(&port)).await.map_err(|_| gagal_bt("tugas terhenti"))?.map_err(|e| gagal_bt(&e))?;
                return Ok(json!({ "teks": teks }));
            }
            json!({ "teks": minta(kirim("/read", &json!({ "device": device }))).await? })
        }
        _ => return Err(galat(StatusCode::NOT_FOUND, &format!("Metode '{metode}' tidak dikenal"))),
    })
}

fn perangkat_bt(port: &str, mac: &str) -> Value {
    json!({ "deviceType": "printer", "uid": format!("bt:{port}"), "name": format!("Bluetooth {port} ({mac})"),
            "connection": "bluetooth", "port": port, "manufacturer": "Zebra Technologies" })
}

fn gagal_bt(alasan: &str) -> ApiError {
    galat(
        StatusCode::BAD_GATEWAY,
        &format!("Printer Bluetooth tidak bisa dihubungi: {alasan}. Pastikan printer menyala, Bluetooth-nya aktif, dan berada dalam jangkauan (±10 m)."),
    )
}

/// Port COM perangkat Bluetooth; hanya port serial Bluetooth Zebra yang sedang terdaftar di Windows yang diterima.
async fn port_bt(device: &Value) -> Result<Option<String>, ApiError> {
    if device.get("connection").and_then(Value::as_str) != Some("bluetooth") {
        return Ok(None);
    }
    let port = device.get("port").and_then(Value::as_str).unwrap_or("").to_uppercase();
    let sah = tokio::task::spawn_blocking(bt::daftar).await.unwrap_or_default().iter().any(|(p, _)| *p == port);
    if !sah {
        return Err(galat(StatusCode::BAD_REQUEST, "Port Bluetooth printer tidak dikenal; tekan Cari printer lagi"));
    }
    Ok(Some(port))
}

/// Keluaran `reg query …\Enum\BTHENUM /s /v PortName` → (COMx, MAC) port serial Bluetooth milik Zebra
/// (ID perusahaan Bluetooth Zebra = 0x0A5F, tertulis `VID&00020A5F` di nama kunci).
fn urai_port_bt(keluaran: &str) -> Vec<(String, String)> {
    let mut kunci = "";
    let mut hasil = vec![];
    for b in keluaran.lines() {
        if b.starts_with("HKEY_") {
            kunci = b;
        } else if let Some(port) = b.trim().strip_prefix("PortName").and_then(|x| x.split_whitespace().last()) {
            let k = kunci.to_uppercase();
            let com = port.to_uppercase();
            let angka = com.strip_prefix("COM").is_some_and(|n| !n.is_empty() && n.len() <= 3 && n.bytes().all(|c| c.is_ascii_digit()));
            if k.contains("VID&00020A5F") && angka {
                // MAC = 12 heksadesimal sebelum "_" di segmen instance, mis. 7&85C2BEF&0&609532643D5A_C00000000
                let mac = k.rsplit('\\').nth(1).and_then(|seg| seg.split('&').last()).and_then(|x| x.split('_').next()).unwrap_or("");
                let mac = if mac.len() == 12 { mac.as_bytes().chunks(2).map(|c| String::from_utf8_lossy(c).into_owned()).collect::<Vec<_>>().join(":") } else { "?".into() };
                hasil.push((com, mac));
            }
        }
    }
    hasil
}

#[cfg(windows)]
mod bt {
    use std::collections::HashMap;
    use std::fs::File;
    use std::io::{Read, Write};
    use std::os::windows::{io::AsRawHandle, process::CommandExt};
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::{Arc, Mutex, OnceLock};

    #[repr(C)]
    struct CommTimeouts { baca_jeda: u32, baca_kali: u32, baca_tetap: u32, tulis_kali: u32, tulis_tetap: u32 }
    #[link(name = "kernel32")]
    extern "system" {
        fn SetCommTimeouts(h: *mut std::ffi::c_void, t: *const CommTimeouts) -> i32;
    }

    pub fn daftar() -> Vec<(String, String)> {
        const TANPA_JENDELA: u32 = 0x0800_0000;
        std::process::Command::new("reg")
            .args(["query", r"HKLM\SYSTEM\CurrentControlSet\Enum\BTHENUM", "/s", "/v", "PortName"])
            .creation_flags(TANPA_JENDELA)
            .output()
            .map(|o| super::urai_port_bt(&String::from_utf8_lossy(&o.stdout)))
            .unwrap_or_default()
    }

    struct Sambungan { tulis: Mutex<File>, masuk: Arc<Mutex<Vec<u8>>>, hidup: Arc<AtomicBool> }

    fn peta() -> &'static Mutex<HashMap<String, Arc<Sambungan>>> {
        static P: OnceLock<Mutex<HashMap<String, Arc<Sambungan>>>> = OnceLock::new();
        P.get_or_init(Default::default)
    }

    /// Port dibuka sekali lalu dibiarkan; pembaca latar menampung jawaban printer sampai `baca` mengambilnya.
    fn sambung(port: &str) -> Result<Arc<Sambungan>, String> {
        let mut p = peta().lock().map_err(|_| "kunci rusak")?;
        if let Some(s) = p.get(port).filter(|s| s.hidup.load(Ordering::Relaxed)) {
            return Ok(s.clone());
        }
        // sambungan mati: lepas pegangan tulisnya dulu. Port COM hanya boleh dibuka sekali dan benang
        // pembaca lama baru melepas salinannya setelah batas baca (500 ms), jadi buka diulang sebentar.
        p.remove(port);
        let buka = || std::fs::OpenOptions::new().read(true).write(true).open(format!(r"\\.\{port}"));
        let mut f = buka();
        for _ in 0..4 {
            if f.is_ok() {
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(250));
            f = buka();
        }
        let f = f.map_err(|e| format!("{port} gagal dibuka ({e})"))?;
        // baca: kembali segera bila ada data, paling lama 500 ms bila kosong; tulis: paling lama 15 dtk
        let t = CommTimeouts { baca_jeda: u32::MAX, baca_kali: u32::MAX, baca_tetap: 500, tulis_kali: 0, tulis_tetap: 15_000 };
        if unsafe { SetCommTimeouts(f.as_raw_handle(), &t) } == 0 {
            return Err(format!("{port}: batas waktu tidak bisa diatur"));
        }
        let mut pembaca = f.try_clone().map_err(|e| e.to_string())?;
        let s = Arc::new(Sambungan { tulis: Mutex::new(f), masuk: Default::default(), hidup: Arc::new(AtomicBool::new(true)) });
        let (masuk, hidup) = (s.masuk.clone(), s.hidup.clone());
        std::thread::spawn(move || {
            let mut b = [0u8; 4096];
            while hidup.load(Ordering::Relaxed) {
                match pembaca.read(&mut b) {
                    Ok(n) => {
                        if let Ok(mut m) = masuk.lock() {
                            m.extend_from_slice(&b[..n]);
                            let lebih = m.len().saturating_sub(1 << 20);
                            m.drain(..lebih);
                        }
                    }
                    Err(_) => hidup.store(false, Ordering::Relaxed),
                }
            }
        });
        p.insert(port.to_string(), s.clone());
        Ok(s)
    }

    pub fn kirim(port: &str, data: &[u8]) -> Result<(), String> {
        // sambungan Bluetooth bisa putus diam-diam (printer dimatikan): sekali gagal, buka ulang dan coba lagi
        for coba in 0..2 {
            let s = sambung(port)?;
            if let Ok(mut m) = s.masuk.lock() {
                m.clear();
            }
            let hasil = {
                let mut f = s.tulis.lock().map_err(|_| "kunci rusak".to_string())?;
                f.write_all(data).and_then(|_| f.flush())
            };
            match hasil {
                Ok(()) => return Ok(()),
                Err(e) => {
                    s.hidup.store(false, Ordering::Relaxed);
                    if coba == 1 {
                        return Err(format!("menulis ke {port} gagal ({e})"));
                    }
                }
            }
        }
        unreachable!()
    }

    pub fn baca(port: &str) -> Result<String, String> {
        let s = sambung(port)?;
        std::thread::sleep(std::time::Duration::from_millis(300));
        let b = std::mem::take(&mut *s.masuk.lock().map_err(|_| "kunci rusak")?);
        Ok(String::from_utf8_lossy(&b).into_owned())
    }
}

#[cfg(not(windows))]
mod bt {
    pub fn daftar() -> Vec<(String, String)> {
        vec![]
    }
    pub fn kirim(_: &str, _: &[u8]) -> Result<(), String> {
        Err("Bluetooth hanya di Windows".into())
    }
    pub fn baca(_: &str) -> Result<String, String> {
        Err("Bluetooth hanya di Windows".into())
    }
}

/// Pilih printer Windows untuk cadangan: driver Zebra/ZDesigner; bila beberapa, utamakan port yang cocok
/// dengan jenis sambungan Browser Print (USB… untuk usb). Masukan: (nama, port, driver).
fn pilih_windows(daftar: &[(String, String, String)], koneksi: &str) -> Option<String> {
    let zebra: Vec<_> = daftar.iter().filter(|(_, _, d)| {
        let d = d.to_lowercase();
        d.contains("zdesigner") || d.contains("zebra")
    }).collect();
    let usb = koneksi.eq_ignore_ascii_case("usb");
    zebra.iter().find(|(_, p, _)| p.to_uppercase().starts_with("USB") == usb).or(zebra.first()).map(|(n, _, _)| n.clone())
}

#[cfg(windows)]
mod windows {
    use std::ffi::c_void;
    use std::ptr::{null, null_mut};

    #[repr(C)]
    struct PrinterInfo2 {
        server: *const u16, nama: *const u16, share: *const u16, port: *const u16, driver: *const u16,
        komentar: *const u16, lokasi: *const u16, devmode: *const c_void, sep: *const u16, proses: *const u16,
        tipe: *const u16, param: *const u16, sd: *const c_void,
        atribut: u32, prioritas: u32, prioritas_bawaan: u32, mulai: u32, sampai: u32, status: u32, jobs: u32, ppm: u32,
    }
    #[repr(C)]
    struct DocInfo1 { nama: *const u16, keluaran: *const u16, tipe: *const u16 }

    #[link(name = "winspool")]
    extern "system" {
        fn EnumPrintersW(flags: u32, nama: *const u16, level: u32, buf: *mut u8, cb: u32, perlu: *mut u32, jumlah: *mut u32) -> i32;
        fn OpenPrinterW(nama: *const u16, h: *mut *mut c_void, def: *const c_void) -> i32;
        fn ClosePrinter(h: *mut c_void) -> i32;
        fn StartDocPrinterW(h: *mut c_void, level: u32, di: *const DocInfo1) -> u32;
        fn EndDocPrinter(h: *mut c_void) -> i32;
        fn StartPagePrinter(h: *mut c_void) -> i32;
        fn EndPagePrinter(h: *mut c_void) -> i32;
        fn WritePrinter(h: *mut c_void, buf: *const c_void, cb: u32, tertulis: *mut u32) -> i32;
    }

    fn wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }
    unsafe fn teks(p: *const u16) -> String {
        if p.is_null() {
            return String::new();
        }
        let mut n = 0;
        while *p.add(n) != 0 {
            n += 1;
        }
        String::from_utf16_lossy(std::slice::from_raw_parts(p, n))
    }

    fn daftar() -> Vec<(String, String, String)> {
        const LOKAL_DAN_SAMBUNGAN: u32 = 2 | 4;
        let (mut perlu, mut jumlah) = (0u32, 0u32);
        unsafe {
            EnumPrintersW(LOKAL_DAN_SAMBUNGAN, null(), 2, null_mut(), 0, &mut perlu, &mut jumlah);
            if perlu == 0 {
                return vec![];
            }
            // buffer u64 supaya perataan struct (pointer 8 bita) terjamin
            let mut buf = vec![0u64; (perlu as usize).div_ceil(8)];
            if EnumPrintersW(LOKAL_DAN_SAMBUNGAN, null(), 2, buf.as_mut_ptr().cast(), perlu, &mut perlu, &mut jumlah) == 0 {
                return vec![];
            }
            std::slice::from_raw_parts(buf.as_ptr().cast::<PrinterInfo2>(), jumlah as usize)
                .iter()
                .map(|p| (teks(p.nama), teks(p.port), teks(p.driver)))
                .collect()
        }
    }

    /// Kirim data RAW ke printer Zebra di antrean Windows; hasil = nama printer Windows yang dipakai.
    pub fn kirim_raw(koneksi: &str, data: &[u8]) -> Result<String, String> {
        let nama = super::pilih_windows(&daftar(), koneksi).ok_or("tidak ada printer berdriver Zebra/ZDesigner di Windows")?;
        let (wn, dok, raw) = (wide(&nama), wide("PUHH&IN plugin printer"), wide("RAW"));
        unsafe {
            let mut h = null_mut();
            if OpenPrinterW(wn.as_ptr(), &mut h, null()) == 0 {
                return Err(format!("printer Windows \"{nama}\" tidak bisa dibuka"));
            }
            let di = DocInfo1 { nama: dok.as_ptr(), keluaran: null(), tipe: raw.as_ptr() };
            let mut tertulis = 0u32;
            let ok = StartDocPrinterW(h, 1, &di) != 0 && {
                StartPagePrinter(h);
                let w = WritePrinter(h, data.as_ptr().cast(), data.len() as u32, &mut tertulis) != 0;
                EndPagePrinter(h);
                EndDocPrinter(h);
                w
            };
            ClosePrinter(h);
            if ok && tertulis as usize == data.len() { Ok(nama) } else { Err(format!("gagal menulis ke antrean \"{nama}\"")) }
        }
    }
}

#[cfg(not(windows))]
mod windows {
    pub fn kirim_raw(_: &str, _: &[u8]) -> Result<String, String> {
        Err("cadangan driver hanya ada di Windows".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn printer_cadangan_windows_dipilih() {
        let t = |n: &str, p: &str, d: &str| (n.to_string(), p.to_string(), d.to_string());
        let d = vec![t("EPSON L3110", "USB001", "EPSON L3110 Series"), t("Zebra LAN", "IP_192.168.1.9", "ZDesigner ZT411-300dpi ZPL"),
            t("ZDesigner ZT411-300dpi ZPL", "USB008", "ZDesigner ZT411-300dpi ZPL")];
        assert_eq!(pilih_windows(&d, "usb").as_deref(), Some("ZDesigner ZT411-300dpi ZPL"));
        assert_eq!(pilih_windows(&d, "network").as_deref(), Some("Zebra LAN"));
        assert_eq!(pilih_windows(&d[..1], "usb"), None);
    }

    #[test]
    fn port_bluetooth_zebra_diurai() {
        let k = "HKEY_LOCAL_MACHINE\\SYSTEM\\CurrentControlSet\\Enum\\BTHENUM\\{00001101-0000-1000-8000-00805f9b34fb}_LOCALMFG&0000\\7&85c2bef&0&000000000000_00000000\\Device Parameters\n    PortName    REG_SZ    COM3\n\n\
HKEY_LOCAL_MACHINE\\SYSTEM\\CurrentControlSet\\Enum\\BTHENUM\\{00001101-0000-1000-8000-00805f9b34fb}_VID&00020a5f_PID&0174\\7&85c2bef&0&609532643D5A_C00000000\\Device Parameters\n    PortName    REG_SZ    COM4\n";
        assert_eq!(urai_port_bt(k), vec![("COM4".to_string(), "60:95:32:64:3D:5A".to_string())]);
        assert!(urai_port_bt("HKEY_X\\VID&00020A5F\\a\\b\n    PortName    REG_SZ    LPT1\n").is_empty());
    }

    /// Uji nyata Bluetooth: `cargo test --lib printer_bt_nyata -- --ignored --nocapture` (getvar, tidak mencetak).
    #[test]
    #[ignore]
    fn printer_bt_nyata() {
        let ports = bt::daftar();
        println!("port: {ports:?}");
        let (port, _) = ports.first().expect("tidak ada port Bluetooth Zebra");
        bt::kirim(port, b"! U1 getvar \"device.product_name\"\r\n").unwrap();
        std::thread::sleep(std::time::Duration::from_millis(600));
        println!("jawab: {:?}", bt::baca(port));
    }

    /// Uji nyata ke printer Zebra di antrean Windows: `cargo test --lib printer_cadangan_nyata -- --ignored`.
    /// Mengirim `~HS` (minta status, tidak mencetak apa pun).
    #[test]
    #[ignore]
    fn printer_cadangan_nyata() {
        println!("{:?}", windows::kirim_raw("usb", b"~HS"));
    }

    #[test]
    fn printer_perangkat_wajib_uid() {
        assert!(perangkat(&json!({})).is_err());
        assert!(perangkat(&json!({ "device": { "uid": "" } })).is_err());
        assert_eq!(perangkat(&json!({ "device": { "uid": "USB1", "name": "ZT411" } })).unwrap()["name"], "ZT411");
    }
}
