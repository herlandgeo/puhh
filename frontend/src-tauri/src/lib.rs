use std::net::TcpStream;
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::Manager;
use tauri_plugin_shell::{process::CommandChild, ShellExt};

static SIDECAR: Mutex<Option<CommandChild>> = Mutex::new(None);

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
    for nama in ["sipuhh-backend.exe", "sipuhh-backend-x86_64-pc-windows-msvc.exe"] {
        let _ = std::process::Command::new("taskkill")
            .args(["/F", "/T", "/IM", nama])
            .creation_flags(CREATE_NO_WINDOW)
            .status();
    }
}

#[cfg(all(desktop, not(target_os = "windows")))]
fn bersihkan_sidecar_lama() {}

/// Layar pertama sebelum Flask siap. Gaya sama dengan layar pemuatan di web
/// (cincin bergradien + batang mengalir); tanpa nama perusahaan. Tanpa berkas
/// luar: jendela masih about:blank saat ini ditulis.
const SPLASH_JS: &str = r##"
(function () {
  document.documentElement.style.background = '#0b1220';
  document.body.style.cssText = 'margin:0;height:100vh;overflow:hidden;display:flex;align-items:center;justify-content:center;' +
    'background:radial-gradient(ellipse at 50% 38%,#17233a 0%,#0b1220 72%);font-family:Segoe UI,system-ui,sans-serif;color:#e8eef9';
  document.body.innerHTML =
    '<style>' +
    '@keyframes p{to{transform:rotate(360deg)}}' +
    '@keyframes a{0%{transform:translateX(-100%)}100%{transform:translateX(350%)}}' +
    '@keyframes m{from{opacity:0;transform:translateY(8px) scale(.98)}to{opacity:1;transform:none}}' +
    '@keyframes n{0%,100%{opacity:.5}50%{opacity:1}}' +
    '.k{display:flex;flex-direction:column;align-items:center;gap:22px;animation:m .5s ease-out both}' +
    '.w{font-size:68px;font-weight:800;letter-spacing:.18em;margin-right:-.18em;line-height:1;' +
      'background:linear-gradient(135deg,#ffffff 20%,#5eead4 60%,#60a5fa 100%);-webkit-background-clip:text;background-clip:text;color:transparent}' +
    '.s{font-size:11px;letter-spacing:.32em;text-transform:uppercase;color:#7f8fb0;margin-top:-6px}' +
    '.c{width:38px;height:38px;border-radius:50%;margin-top:14px;' +
      'background:conic-gradient(from 0deg,transparent 0 18%,#14b8a6 62%,#3b82f6 100%);' +
      '-webkit-mask:radial-gradient(farthest-side,transparent calc(100% - 3px),#000 calc(100% - 2.5px));' +
      'animation:p .85s cubic-bezier(.55,.1,.45,.9) infinite}' +
    '.t{font-size:11px;letter-spacing:.16em;text-transform:uppercase;color:#6b7ba0;animation:n 1.6s ease-in-out infinite}' +
    '.b{position:fixed;left:0;right:0;top:0;height:2px;overflow:hidden}' +
    '.b::before{content:"";position:absolute;top:0;bottom:0;left:0;width:30%;' +
      'background:linear-gradient(90deg,transparent,#3b82f6,#14b8a6,transparent);animation:a 1.15s ease-in-out infinite}' +
    '</style>' +
    '<div class="b"></div>' +
    '<div class="k"><div class="w">PUHH</div><div class="s">Penatausahaan Hasil Hutan</div>' +
    '<div class="c"></div><div class="t">Menyiapkan aplikasi</div></div>';
})();
"##;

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
            let (_rx, child) = app
                .shell()
                .sidecar("sipuhh-backend")
                .expect("sipuhh-backend sidecar tidak ditemukan")
                .env("SIPUHH_PARENT_PID", std::process::id().to_string())
                .spawn()
                .expect("Gagal menjalankan sipuhh-backend");

            *SIDECAR.lock().unwrap() = Some(child);

            // Set window icon eksplisit dari bundle (paksa refresh taskbar icon)
            if let Some(window) = app.get_webview_window("main") {
                if let Some(icon) = app.default_window_icon() {
                    let _ = window.set_icon(icon.clone());
                }
            }

            // Tampilkan splash loading sebelum Flask siap
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.eval(SPLASH_JS);
                let _ = window.show();
            }

            let handle = app.handle().clone();
            std::thread::spawn(move || {
                if wait_for_port(5000, 60) {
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
        if let Some(child) = guard.take() {
            let _ = child.kill();
        }
    }
    #[cfg(all(desktop, target_os = "windows"))]
    bersihkan_sidecar_lama();
}

