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
                let _ = window.eval(concat!(
                    "document.documentElement.style.background='#1E3A5F';",
                    "document.body.style.cssText='margin:0;background:#1E3A5F;",
                        "display:flex;align-items:center;justify-content:center;",
                        "height:100vh;font-family:sans-serif;color:#fff;flex-direction:column;';",
                    "document.body.innerHTML='",
                        "<div style=\"text-align:center\">",
                            "<div style=\"font-size:64px;font-weight:900;letter-spacing:4px;color:#fff\">PUHH</div>",
                            "<div style=\"font-size:13px;color:#90caf9;margin-top:4px;letter-spacing:2px\">",
                                "PENATAUSAHAAN HASIL HUTAN",
                            "</div>",
                            "<div style=\"font-size:11px;color:#64b5f6;margin-top:2px\">",
                                "PT. ITCI KARTIKA UTAMA",
                            "</div>",
                            "<div style=\"margin-top:32px;width:40px;height:40px;border:3px solid #90caf9;",
                                "border-top-color:#fff;border-radius:50%;animation:spin 0.8s linear infinite;",
                                "display:inline-block\"></div>",
                            "<style>@keyframes spin{to{transform:rotate(360deg)}}</style>",
                        "</div>",
                    "';"
                ));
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

