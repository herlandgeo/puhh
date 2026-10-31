use axum::{middleware, routing::get, Json, Router};
use serde_json::json;
use sipuhh_rs::{
    aktivitas::catat_aktivitas,
    admin, audit, bucking, customer, customer_tulis, dashboard,
    auth::{self, AppState, Limiter},
    config::Config,
    guard::guard_industri,
    lhc,
    lhp, penarikan, pengukuran, unggah_pengukuran, sistem, mobile, laporan_harian, industri, industri_dok, industri_tulis, industri_unduh, ekspor_xlsx, lhc_unggah, lhp_xlsx, lhp_rekap_xlsx, lhp_unggah, bucking_unggah, stapel_unggah, master_unggah, penjualan, penjualan_xlsx, dashboard_xlsx, laporan, lap_nominal, lap_realisasi, lap_pemanenan, lap_sipashut, lap_sasaran, lap_lmkb, lap_lmkb_xlsx, lap_rekap_mutasi, lap_lmkb_surat, lap_rekap_penjualan, lap_rekap_bulanan, bap, gis,
    master, master_tulis,
    proxy::{self, Proxy},
    stapel,
    user,
};
use sqlx::postgres::PgPoolOptions;
use std::{net::SocketAddr, sync::Arc, time::Duration};

#[tokio::main]
async fn main() {
    dotenvy::dotenv().ok();
    let cfg = Config::from_env().unwrap_or_else(|e| {
        eprintln!("{e}");
        std::process::exit(1);
    });
    let db_url = std::env::var("DATABASE_URL").unwrap_or_else(|_| {
        eprintln!("DATABASE_URL wajib di-set");
        std::process::exit(1);
    });

    // Lazy: server naik tanpa menunggu DB. min 3 koneksi dijaga hangat (setara pool Flask):
    // membangun koneksi baru ke Supabase bisa ±6 detik.
    let pool = PgPoolOptions::new()
        .max_connections(10)
        .min_connections(3)
        .idle_timeout(Duration::from_secs(600))
        .connect_lazy(&db_url)
        .unwrap_or_else(|e| {
            eprintln!("DATABASE_URL tidak valid: {e}");
            std::process::exit(1);
        });

    // Semua yang belum diporting diteruskan ke Flask.
    let flask_url = std::env::var("FLASK_URL").unwrap_or_else(|_| "http://127.0.0.1:5000".into());
    let px = Arc::new(Proxy::baru(flask_url.clone()));

    let cfg = Arc::new(cfg);
    let state = AppState { pool, cfg: cfg.clone(), limiter: Arc::new(Limiter::new()), proxy: px };

    let mut api = Router::new()
        .route("/api/rs/health", get(|| async { Json(json!({ "status": "ok", "engine": "rust" })) }))
        .merge(master::router())
        .merge(master_tulis::router())
        .merge(audit::router())
        .merge(dashboard::router())
        .merge(customer::router())
        .merge(customer_tulis::router())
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
        .merge(gis::router())
        .merge(master_unggah::router());
    // Auth Rust (login, quick-login, refresh, logout, me) sudah lulus tests/paritas_auth.py.
    // RS_AUTH=0 mengembalikannya ke Flask bila perlu.
    if std::env::var("RS_AUTH").map_or(true, |v| v != "0") {
        api = api.merge(auth::router());
    }

    let app = api
        // jalur tak dikenal DAN jalur dikenal dengan metode yang belum diporting -> Flask
        .fallback(proxy::teruskan)
        .method_not_allowed_fallback(proxy::teruskan)
        // jejak audit_log untuk tulis yang dilayani Rust (jawaban proxy dilewati)
        .layer(middleware::from_fn_with_state(state.clone(), catat_aktivitas))
        .with_state(state)
        .layer(middleware::from_fn_with_state(cfg, guard_industri));

    // Port 5001 supaya tidak bentrok dengan Flask (5000) saat dijalankan berdampingan.
    let port: u16 = std::env::var("RS_PORT").ok().and_then(|p| p.parse().ok()).unwrap_or(5001);
    // RS_HOST=0.0.0.0 di container (port yang dipublikasikan tidak sampai ke loopback container).
    let host: std::net::IpAddr = std::env::var("RS_HOST").ok().and_then(|h| h.parse().ok()).unwrap_or([127, 0, 0, 1].into());
    let addr = SocketAddr::from((host, port));
    let listener = tokio::net::TcpListener::bind(addr).await.expect("bind port");
    println!("sipuhh-backend-rs di http://{addr} (cadangan: {flask_url})");
    axum::serve(listener, app.into_make_service_with_connect_info::<SocketAddr>())
        .await
        .expect("server berhenti");
}
