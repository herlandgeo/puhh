use axum::{middleware, routing::get, Json, Router};
use serde_json::json;
use sipuhh_rs::{
    aktivitas::catat_aktivitas,
    admin, audit, bucking, customer, customer_tulis, dashboard, mutasi_kontrak,
    auth::{self, AppState, Limiter},
    config::Config,
    guard::guard_industri,
    lhc,
    lhp, penarikan, pengukuran, unggah_pengukuran, sistem, mobile, laporan_harian, industri, industri_dok, industri_tulis, industri_unduh, ekspor_xlsx, lhc_unggah, lhp_xlsx, lhp_rekap_xlsx, lhp_unggah, bucking_unggah, stapel_unggah, master_unggah, penjualan, penjualan_xlsx, dashboard_xlsx, laporan, lap_nominal, lap_realisasi, lap_psdh, lap_ba_so, lap_pemanenan, lap_sipashut, lap_sasaran, lap_lmkb, lap_lmkb_xlsx, lap_rekap_mutasi, lap_lmkb_surat, lap_rekap_penjualan, lap_rekap_bulanan, bap, bap_lampiran, gis, dash_laporan,
    master, master_tulis,
    qr, stapel, template, email, admin_backup, admin_berkas, admin_query, asisten, plugin_app, plugin_host, lap_rekap_skshhk, lap_lmkb_industri, industri_bap_docx, pratinjau, gis_shp, template_marker, template_dok, template_bantu, statis, lokasi, cors,
    user, lap_ba_skshhk,
};
use sqlx::postgres::PgPoolOptions;
use std::{net::SocketAddr, sync::Arc, time::Duration};

#[cfg(windows)]
mod induk {
    use std::ffi::c_void;

    extern "system" {
        fn OpenProcess(akses: u32, warisi: i32, pid: u32) -> *mut c_void;
        fn WaitForSingleObject(handle: *mut c_void, ms: u32) -> u32;
    }

    /// Sidecar ikut berhenti bila proses induk (jendela Tauri) mati: tanpa ini
    /// proses yatim mengunci port 5000 dan berkas programnya. Padanan
    /// `_ikut_mati_dengan_induk()` di run_server.py.
    pub fn awasi() {
        let Some(pid) = std::env::var("SIPUHH_PARENT_PID").ok().and_then(|p| p.trim().parse::<u32>().ok()) else {
            return;
        };
        std::thread::spawn(move || {
            const SYNCHRONIZE: u32 = 0x0010_0000;
            const INFINITE: u32 = 0xFFFF_FFFF;
            // SAFETY: handle dari OpenProcess dipakai hanya untuk menunggu, lalu proses keluar.
            unsafe {
                let h = OpenProcess(SYNCHRONIZE, 0, pid);
                if h.is_null() {
                    return;
                }
                WaitForSingleObject(h, INFINITE);
            }
            std::process::exit(0);
        });
    }
}

#[cfg(not(windows))]
mod induk {
    pub fn awasi() {}
}

#[tokio::main]
async fn main() {
    dotenvy::dotenv().ok();
    // Desktop: kunci basis data tidak ikut installer. Urutan: hasil aktivasi di folder data pengguna
    // Windows, lalu berkas per mesin di %ProgramData% (dipasang manual, cara lama).
    if sipuhh_rs::sistem::desktop() {
        let _ = dotenvy::from_path(sipuhh_rs::aktivasi::berkas());
        if let Some(d) = std::env::var_os("ProgramData") {
            let _ = dotenvy::from_path(std::path::Path::new(&d).join("PUHHIN").join("sipuhh.env"));
        }
    }
    // Instalasi lama: `.env` di samping berkas ini.
    if let Some(dir) = std::env::current_exe().ok().and_then(|p| p.parent().map(|d| d.to_path_buf())) {
        let _ = dotenvy::from_path(dir.join("sipuhh.env"));
    }
    // Kunci JWT desktop dibuat sendiri: yang memegang satu komputer tak bisa memalsukan sesi di server lain.
    if sipuhh_rs::sistem::desktop() {
        std::env::set_var("JWT_SECRET_KEY", sipuhh_rs::config::kunci_jwt_lokal(lokasi::dir_data()));
    }
    induk::awasi();
    let cfg = Config::from_env().unwrap_or_else(|e| {
        eprintln!("{e}");
        std::process::exit(1);
    });
    // Port 5001 supaya tidak bentrok dengan Flask (5000) saat dijalankan berdampingan.
    let port: u16 = std::env::var("RS_PORT").ok().and_then(|p| p.parse().ok()).unwrap_or(5001);
    // RS_HOST=0.0.0.0 di container (port yang dipublikasikan tidak sampai ke loopback container).
    let host: std::net::IpAddr = std::env::var("RS_HOST").ok().and_then(|h| h.parse().ok()).unwrap_or([127, 0, 0, 1].into());
    let addr = SocketAddr::from((host, port));

    let mut db_url = std::env::var("DATABASE_URL").ok().filter(|u| !u.trim().is_empty());
    // Desktop tanpa kunci / sandinya ditolak → formulir aktivasi di port aplikasi sampai berhasil.
    if sipuhh_rs::sistem::desktop() {
        if let Some(alasan) = sipuhh_rs::aktivasi::perlu(db_url.as_deref()).await {
            db_url = Some(sipuhh_rs::aktivasi::jalankan(addr, alasan).await);
        }
    }
    let db_url = db_url.unwrap_or_else(|| {
        eprintln!("DATABASE_URL wajib di-set");
        std::process::exit(1);
    });

    let db_opts = db_url
        .parse::<sqlx::postgres::PgConnectOptions>()
        .unwrap_or_else(|e| {
            eprintln!("DATABASE_URL tidak valid: {e}");
            std::process::exit(1);
        });
    // Cache statement bawaan sqlx (100) dipakai: tanpa cache tiap kueri = Parse, Execute, Close = 3
    // perjalanan ke Supabase; dengan cache kueri yang berulang di koneksi yang sama = 1. Aman di
    // session pooler (5432). Rencana basi setelah DDL ("cached plan must not change result type")
    // ditangani `db::koneksi_basi` (before_acquire).
    sipuhh_rs::db::atur_akun_db(db_opts.get_username());

    // Jatah session pooler Supabase (Pool Size, bawaan 15) dibagi SEMUA instance (tiap desktop +
    // HF Space). Transaction pooler (6543) tidak bisa: sqlx gagal acak "prepared statement does not
    // exist" (diuji 2026-11-23). Jadi tiap instance memegang sedikit koneksi dan melepas semuanya
    // setelah 15 dtk menganggur. DB_MAX_KONEKSI menimpa bawaan 3.
    let maks_koneksi: u32 = std::env::var("DB_MAX_KONEKSI")
        .ok()
        .and_then(|v| v.trim().parse().ok())
        .filter(|n| (1..=50).contains(n))
        .unwrap_or(3);
    let pool = PgPoolOptions::new()
        // batas waktu query umum: satu laporan yang macet tidak menahan koneksi selamanya.
        // Query Editor & Asisten AI memasang batas sendiri yang lebih rapat (transaksi READ ONLY).
        .after_connect(|conn, _meta| {
            Box::pin(async move {
                sqlx::query("SET statement_timeout = '120s'").execute(&mut *conn).await?;
                Ok(())
            })
        })
        .max_connections(maks_koneksi)
        .min_connections(0)
        .idle_timeout(Duration::from_secs(15))
        // koneksi lama (mis. sebelum laptop tidur / Wi-Fi berganti) dibuang lebih cepat. Tidak diuji
        // (ping) sebelum dipakai: ping = satu perjalanan tambahan di SETIAP kueri; koneksi yang
        // ternyata putus ditangani `db::ulang_bila_putus` (GET diulang dengan koneksi baru).
        .max_lifetime(Duration::from_secs(600))
        .test_before_acquire(false)
        .before_acquire(|_conn, meta| Box::pin(async move { Ok(!sipuhh_rs::db::koneksi_basi(meta.age)) }))
        .acquire_timeout(Duration::from_secs(15))
        .connect_lazy_with(db_opts);

    lokasi::siapkan_data();
    println!(
        "folder sumber daya: {} · folder data: {} · frontend: {}",
        lokasi::dir_backend().display(),
        lokasi::dir_data().display(),
        lokasi::dir_dist().display()
    );

    let cfg = Arc::new(cfg);
    let state = AppState { pool, cfg: cfg.clone(), limiter: Arc::new(Limiter::new()) };
    {
        // nama kontraktor baku (trigger + perbaikan data lama, migrasi 0061) — sekali, di latar belakang
        let pool = state.pool.clone();
        tokio::spawn(async move { sipuhh_rs::kontraktor_baku::pastikan(&pool).await });
        // alur persetujuan, DKDS/Afkir kayu bulat, kolom angkutan (migrasi 0064)
        let pool = state.pool.clone();
        tokio::spawn(async move { sipuhh_rs::skema_tambahan::pastikan(&pool).await });
        // pengajuan yang tertinggal 'diproses' saat server berhenti mendadak
        let pool = state.pool.clone();
        tokio::spawn(async move {
            sipuhh_rs::persetujuan::pulihkan_macet(&pool).await;
            sipuhh_rs::plugin_host::pulihkan_macet(&pool).await;
        });
    }

    let mut api = Router::new()
        .route("/api/rs/health", get(|| async { Json(json!({ "status": "ok", "engine": "rust" })) }))
        .merge(master::router())
        .merge(master_tulis::router())
        .merge(audit::router())
        .merge(dashboard::router())
        .merge(customer::router())
        .merge(customer_tulis::router())
        .merge(mutasi_kontrak::router())
        .merge(user::router())
        .merge(admin::router())
        .merge(lhc::router())
        .merge(stapel::router())
        .merge(bucking::router())
        .merge(lhp::router())
        .merge(penarikan::router())
        .merge(pengukuran::router())
        .merge(unggah_pengukuran::router())
        .merge(sistem::router())
        .merge(mobile::router())
        .merge(laporan_harian::router())
        .merge(industri::router())
        .merge(industri_dok::router())
        .merge(industri_tulis::router())
        .merge(industri_unduh::router())
        .merge(ekspor_xlsx::router())
        .merge(lhc_unggah::router())
        .merge(lhp_xlsx::router())
        .merge(lhp_rekap_xlsx::router())
        .merge(lhp_unggah::router())
        .merge(bucking_unggah::router())
        .merge(stapel_unggah::router())
        .merge(penjualan::router())
        .merge(penjualan_xlsx::router())
        .merge(dashboard_xlsx::router())
        .merge(laporan::router())
        .merge(lap_nominal::router())
        .merge(lap_realisasi::router())
        .merge(lap_psdh::router())
        .merge(sipuhh_rs::lap_psdh_stapel::router())
        .merge(lap_ba_so::router())
        .merge(lap_ba_skshhk::router())
        .merge(lap_pemanenan::router())
        .merge(lap_sipashut::router())
        .merge(lap_sasaran::router())
        .merge(lap_lmkb::router())
        .merge(lap_lmkb_xlsx::router())
        .merge(lap_rekap_mutasi::router())
        .merge(lap_lmkb_surat::router())
        .merge(lap_rekap_penjualan::router())
        .merge(lap_rekap_bulanan::router())
        .merge(bap::router())
        .merge(bap_lampiran::router())
        .merge(dash_laporan::router())
        .merge(gis::router())
        .merge(master_unggah::router())
        .merge(qr::router())
        .merge(template::router())
        .merge(email::router())
        .merge(admin_berkas::router())
        .merge(admin_query::router())
        .merge(asisten::router())
        .merge(plugin_app::router())
        .merge(plugin_host::router())
        .merge(sipuhh_rs::notifikasi::router())
        .merge(sipuhh_rs::lacak::router())
        .merge(sipuhh_rs::lap_rencana::router())
        .merge(sipuhh_rs::lap_monev::router())
        .merge(sipuhh_rs::persetujuan::router())
        .merge(sipuhh_rs::afkir_kb::router())
        .merge(sipuhh_rs::dokumen_iso::router())
        .merge(sipuhh_rs::industri_poko::router())
        .merge(admin_backup::router())
        .merge(lap_lmkb_industri::router())
        .merge(industri_bap_docx::router())
        .merge(pratinjau::router())
        .merge(gis_shp::router())
        .merge(template_marker::router())
        .merge(template_dok::router())
        .merge(template_bantu::router())
        .merge(lap_rekap_skshhk::router())
        .merge(sipuhh_rs::akses::router());
    let api = api.merge(auth::router());

    // frontend React dari dist; /api tak dikenal → 404 JSON
    let api = api.fallback(statis::layani);
    let app = api
        // laporan/pratinjau/unggahan berat tidak boleh berjalan terlalu banyak sekaligus
        .layer(middleware::from_fn(sipuhh_rs::beban::batasi))
        // jejak audit_log untuk setiap tulis yang berhasil
        .layer(middleware::from_fn_with_state(state.clone(), catat_aktivitas))
        // GET yang gagal karena koneksi DB putus sesaat diulang otomatis
        .layer(middleware::from_fn(sipuhh_rs::db::ulang_bila_putus))
        // tulis ke modul beralur persetujuan ditahan sampai disetujui (persetujuan.rs)
        .layer(middleware::from_fn_with_state(state.clone(), sipuhh_rs::persetujuan::tahan))
        // pengguna terbatas (akses.rs): modul di luar daftar yang dicentang superadmin ditolak
        .layer(middleware::from_fn_with_state(state.clone(), sipuhh_rs::akses::guard_akses))
        .with_state(state)
        .layer(middleware::from_fn_with_state(cfg, guard_industri))
        // paling luar: preflight CORS dijawab sebelum penjaga auth
        .layer(middleware::from_fn(cors::lapisan));

    // router lengkap untuk memutar ulang permintaan yang disetujui
    sipuhh_rs::persetujuan::pasang_router(app.clone());
    // gzip bila peramban memintanya (web HF & app HP: bundel 3,7 MB → ~1,1 MB, JSON daftar ±8×);
    // berkas yang sudah termampat (xlsx/docx/zip/pdf/gambar) dilewati
    use tower_http::compression::{predicate::NotForContentType, CompressionLayer, DefaultPredicate, Predicate};
    let mampat = DefaultPredicate::new()
        .and(NotForContentType::const_new("application/vnd.openxmlformats"))
        .and(NotForContentType::const_new("application/zip"))
        .and(NotForContentType::const_new("application/pdf"))
        .and(NotForContentType::const_new("application/octet-stream"));
    let app = app.layer(CompressionLayer::new().compress_when(mampat));
    let listener = tokio::net::TcpListener::bind(addr).await.expect("bind port");
    println!("sipuhh-backend-rs di http://{addr}");
    axum::serve(listener, app.into_make_service_with_connect_info::<SocketAddr>())
        .await
        .expect("server berhenti");
}
