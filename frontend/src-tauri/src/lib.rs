use std::net::TcpStream;
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::Manager;
use tauri_plugin_shell::{process::CommandChild, ShellExt};

/// Sidecar backend Rust (API + frontend, port 5000).
static SIDECAR: Mutex<Vec<CommandChild>> = Mutex::new(Vec::new());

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

/// Layar pertama sebelum backend siap: latar putih bersih, logo aplikasi, dan batang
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

/// Layar bila `sipuhh.env` belum dipasang di komputer ini.
fn tanpa_env_js(lokasi: &str) -> String {
    let teks = serde_json::to_string(lokasi).unwrap_or_default();
    format!(
        r##"(function () {{
  document.body.style.cssText = 'margin:0;font-family:sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;background:#fff;color:#334';
  var k = document.createElement('div');
  k.style.cssText = 'max-width:560px;padding:32px;line-height:1.6';
  k.innerHTML = '<h2 style="margin:0 0 8px">Berkas pengaturan belum dipasang</h2><p>Minta berkas <b>sipuhh.env</b> ke administrator, letakkan di lokasi berikut, lalu buka ulang aplikasi:</p><code style="user-select:all"></code>';
  k.querySelector('code').textContent = {teks};
  document.body.replaceChildren(k);
}})();"##
    )
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_shell::init())
        .setup(|app| {
            // ── Android/iOS: TANPA sidecar (binary Windows tak jalan di HP).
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

            // Satu sidecar Rust melayani API + frontend di port 5000 (Flask tidak lagi
            // dikemas). Folder instalasi (Program Files) hanya-baca: templat bawaan,
            // logo, font, dan frontend dibaca dari sumber daya; unggahan, templat yang
            // disunting, dan riwayat versinya ditulis ke folder data pengguna.
            // PID jendela ini dikirim ke sidecar: kalau jendelanya mati paksa
            // (End Task, crash), sidecar ikut berhenti sendiri dan tidak lagi
            // mengunci berkas programnya saat pemasangan ulang.
            let sumber = app.path().resource_dir().expect("folder sumber daya aplikasi");
            let data = app.path().app_data_dir().expect("folder data aplikasi");

            // Kunci basis data tidak ikut installer: berkasnya dipasang terpisah (lihat installer.nsh).
            let env_mesin = std::path::PathBuf::from(std::env::var_os("ProgramData").unwrap_or_default())
                .join("PUHHIN")
                .join("sipuhh.env");
            if !env_mesin.is_file() && !sumber.join("sipuhh.env").is_file() {
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.eval(&tanpa_env_js(&env_mesin.to_string_lossy()));
                    let _ = window.show();
                }
                return Ok(());
            }
            let (_rx_rs, rs) = app
                .shell()
                .sidecar("sipuhh-backend-rs")
                .expect("sipuhh-backend-rs sidecar tidak ditemukan")
                .env("SIPUHH_PARENT_PID", std::process::id().to_string())
                .env("RS_PORT", PORT_PUBLIK.to_string())
                .env("FLASK_URL", "")
                .env("SIPUHH_BACKEND_DIR", sumber.join("backend"))
                .env("SIPUHH_DIST", sumber.join("frontend_dist"))
                .env("SIPUHH_DATA_DIR", data.join("backend"))
                .current_dir(&sumber)
                .spawn()
                .expect("Gagal menjalankan sipuhh-backend-rs");

            *SIDECAR.lock().unwrap() = vec![rs];

            // Set window icon eksplisit dari bundle (paksa refresh taskbar icon)
            if let Some(window) = app.get_webview_window("main") {
                if let Some(icon) = app.default_window_icon() {
                    let _ = window.set_icon(icon.clone());
                }
            }

            // Tampilkan splash loading sebelum backend siap
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.eval(&splash_js());
                let _ = window.show();
            }

            let handle = app.handle().clone();
            std::thread::spawn(move || {
                if wait_for_port(PORT_PUBLIK, 60) {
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
                    // Backend gagal mulai (port konflik / konfigurasi)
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

