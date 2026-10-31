use std::net::TcpStream;
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::Manager;
use tauri_plugin_shell::{process::CommandChild, ShellExt};

/// Dua sidecar: Flask (internal, port 5002) dan Rust (publik, port 5000).
static SIDECAR: Mutex<Vec<CommandChild>> = Mutex::new(Vec::new());

/// Port Flask internal. Rust (5000) meneruskan rute yang belum diporting ke sini.
const PORT_FLASK: u16 = 5002;
const PORT_PUBLIK: u16 = 5000;

fn wait_for_port(port: u16, timeout_secs: u64) -> bool {
    let addr = format!("127.0.0.1:{}", port);
    let deadline = Instant::now() + Duration::from_secs(timeout_secs);
    while Instant::now() < deadline {
        if TcpStream::connect(&addr).is_ok() {
            std::thread::sleep(Duration::from_millis(800));
            return true;
        }
        std::thread::sleep(Duration::from_millis(300));
    }
    false
}

/// Hentikan proses sidecar yatim dari sesi sebelumnya (Windows).
#[cfg(all(desktop, target_os = "windows"))]
fn bersihkan_sidecar_lama() {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    // Dua nama: "sipuhh-backend.exe" dipakai aplikasi terpasang (Tauri
    // membuang akhiran target saat menyalin), nama panjang dipakai saat
    // pengembangan. Keduanya dibersihkan supaya tidak ada sisa yang mengunci
    // port 5000 maupun berkas programnya.
    for nama in [
        "sipuhh-backend.exe",
        "sipuhh-backend-x86_64-pc-windows-msvc.exe",
        "sipuhh-backend-rs.exe",
        "sipuhh-backend-rs-x86_64-pc-windows-msvc.exe",
    ] {
        let _ = std::process::Command::new("taskkill")
            .args(["/F", "/T", "/IM", nama])
            .creation_flags(CREATE_NO_WINDOW)
            .status();
    }
}

#[cfg(all(desktop, not(target_os = "windows")))]
fn bersihkan_sidecar_lama() {}

/// Logo aplikasi untuk splash (PNG 192 px, base64). Disematkan agar tampil seketika:
/// jendela masih about:blank saat splash ditulis, jadi tak bisa memuat berkas luar.
const SPLASH_LOGO_B64: &str = include_str!("splash_logo.b64");

/// Layar pertama sebelum Flask siap: latar putih bersih, logo aplikasi, dan batang
/// tipis yang mengalir di bawahnya. Tanpa teks. Gaya sama dengan `.boot` di index.html.
fn splash_js() -> String {
    format!(
        r##"(function () {{
  document.documentElement.style.background = '#ffffff';
  document.body.style.cssText = 'margin:0;height:100vh;overflow:hidden;display:flex;align-items:center;justify-content:center;background:#ffffff';
  document.body.innerHTML =
    '<style>' +
    '@keyframes a{{0%{{transform:translateX(-110%)}}100%{{transform:translateX(360%)}}}}' +
    '@keyframes m{{from{{opacity:0;transform:scale(.96)}}to{{opacity:1;transform:none}}}}' +
    '.k{{display:flex;flex-direction:column;align-items:center;gap:30px;animation:m .45s ease-out both}}' +
    '.k img{{width:96px;height:96px;object-fit:contain}}' +
    '.b{{width:96px;height:3px;border-radius:3px;background:#e6eaf0;overflow:hidden;position:relative}}' +
    '.b::before{{content:"";position:absolute;top:0;bottom:0;left:0;width:34%;border-radius:3px;' +
      'background:linear-gradient(90deg,#0a7566,#2563eb);animation:a 1.1s ease-in-out infinite}}' +
    '</style>' +
    '<div class="k"><img alt="" src="data:image/png;base64,{logo}"><div class="b"></div></div>';
}})();"##,
        logo = SPLASH_LOGO_B64.trim()
    )
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_shell::init())
        .setup(|app| {
            // ── Android/iOS: TANPA sidecar Flask (binary Windows tak jalan di HP).
            // App langsung memuat frontend bundel (index.html) yang menembak backend
            // publik (VITE_API_URL=https://herlan96-puhh.hf.space) via Bearer token.
            #[cfg(mobile)]
            {
                let _ = app;
                return Ok(());
            }

            #[cfg(desktop)]
            {
            // Sisa sidecar dari sesi sebelumnya (aplikasi ditutup paksa / crash)
            // masih memegang port 5000 dan berkas programnya, sehingga pemasangan
            // ulang minta End Task manual. Dibersihkan dulu di sini.
            bersihkan_sidecar_lama();

            // PID jendela ini dikirim ke sidecar: kalau jendelanya mati paksa
            // (End Task, crash), sidecar ikut berhenti sendiri dan tidak lagi
            // mengunci berkas programnya saat pemasangan ulang.
            // Flask di port internal. Harus naik dulu: sidecar Rust meneruskan ke sini.
            let (_rx_flask, flask) = app
                .shell()
                .sidecar("sipuhh-backend")
                .expect("sipuhh-backend sidecar tidak ditemukan")
                .env("SIPUHH_PARENT_PID", std::process::id().to_string())
                .env("SIPUHH_FLASK_PORT", PORT_FLASK.to_string())
                // Pratinjau Flask mengambil berkas dari Rust (sama dengan unduhannya).
                .env("SIPUHH_RS_URL", format!("http://127.0.0.1:{PORT_PUBLIK}"))
                .spawn()
                .expect("Gagal menjalankan sipuhh-backend");

            // Rust di port publik: API yang sudah diporting dilayani di sini, sisanya diteruskan.
            let (_rx_rs, rs) = app
                .shell()
                .sidecar("sipuhh-backend-rs")
                .expect("sipuhh-backend-rs sidecar tidak ditemukan")
                .env("SIPUHH_PARENT_PID", std::process::id().to_string())
                .env("RS_PORT", PORT_PUBLIK.to_string())
                .env("FLASK_URL", format!("http://127.0.0.1:{PORT_FLASK}"))
                .spawn()
                .expect("Gagal menjalankan sipuhh-backend-rs");

            *SIDECAR.lock().unwrap() = vec![flask, rs];

            // Set window icon eksplisit dari bundle (paksa refresh taskbar icon)
            if let Some(window) = app.get_webview_window("main") {
                if let Some(icon) = app.default_window_icon() {
                    let _ = window.set_icon(icon.clone());
                }
            }

            // Tampilkan splash loading sebelum Flask siap
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.eval(&splash_js());
                let _ = window.show();
            }

            let handle = app.handle().clone();
            std::thread::spawn(move || {
                if wait_for_port(PORT_FLASK, 60) && wait_for_port(PORT_PUBLIK, 60) {
                    if let Some(window) = handle.get_webview_window("main") {
                        // Timestamp di URL bypass service worker precache lama
                        let ts = std::time::SystemTime::now()
                            .duration_since(std::time::UNIX_EPOCH)
                            .unwrap_or_default()
                            .as_secs();
                        let _ = window.eval(&format!(
                            "window.location.href='http://127.0.0.1:5000?_t={ts}'"
                        ));
                        let _ = window.set_focus();
                    }
                } else {
                    // Flask gagal connect ke Supabase atau port konflik
                    if let Some(window) = handle.get_webview_window("main") {
                        let _ = window.eval(concat!(
                            "document.documentElement.style.background='#fff';",
                            "document.body.style.cssText='margin:0;font-family:sans-serif;",
                                "display:flex;align-items:center;justify-content:center;height:100vh;';",
                            "document.body.innerHTML='",
                                "<div style=\"text-align:center;padding:40px\">",
                                    "<div style=\"font-size:48px\">&#9888;</div>",
                                    "<h2 style=\"color:#c0392b;margin:8px 0\">Backend Gagal Start</h2>",
                                    "<p style=\"color:#555\">Pastikan koneksi internet aktif.</p>",
                                    "<p style=\"color:#555\">Tutup semua jendela PUHH lalu buka ulang.</p>",
                                "</div>",
                            "';"
                        ));
                    }
                }
            });
            } // #[cfg(desktop)]

            Ok(())
        })
        .on_window_event(|_window, event| {
            if matches!(event, tauri::WindowEvent::Destroyed) {
                matikan_sidecar();
            }
        })
        .build(tauri::generate_context!())
        .expect("error saat menyiapkan aplikasi SIPUHH")
        .run(|_app, event| {
            // Jendela ditutup lewat taskbar/Alt+F4 tidak selalu memicu Destroyed;
            // di sini sidecar dipastikan ikut berhenti supaya tidak jadi proses
            // yatim yang mengunci port 5000 dan berkas programnya.
            if matches!(event, tauri::RunEvent::ExitRequested { .. } | tauri::RunEvent::Exit) {
                matikan_sidecar();
            }
        });
}

fn matikan_sidecar() {
    if let Ok(mut guard) = SIDECAR.lock() {
        for child in guard.drain(..) {
            let _ = child.kill();
        }
    }
    #[cfg(all(desktop, target_os = "windows"))]
    bersihkan_sidecar_lama();
}

