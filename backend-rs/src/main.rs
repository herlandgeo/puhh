use axum::{routing::get, Json, Router};
use serde_json::json;
use sipuhh_rs::{
    auth::{self, AppState, Limiter},
    config::Config,
};
use sqlx::postgres::PgPoolOptions;
use std::{net::SocketAddr, sync::Arc};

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

    // Lazy: server naik tanpa menunggu DB; koneksi dibuat saat dipakai pertama kali.
    let pool = PgPoolOptions::new()
        .max_connections(5)
        .connect_lazy(&db_url)
        .unwrap_or_else(|e| {
            eprintln!("DATABASE_URL tidak valid: {e}");
            std::process::exit(1);
        });

    let state = AppState { pool, cfg: Arc::new(cfg), limiter: Arc::new(Limiter::new()) };

    let app = Router::new()
        .route("/api/health", get(|| async { Json(json!({ "status": "ok", "engine": "rust" })) }))
        .merge(auth::router())
        .with_state(state);

    // Port 5001 supaya tidak bentrok dengan Flask (5000) saat dijalankan berdampingan.
    let port: u16 = std::env::var("RS_PORT").ok().and_then(|p| p.parse().ok()).unwrap_or(5001);
    let addr = SocketAddr::from(([127, 0, 0, 1], port));
    let listener = tokio::net::TcpListener::bind(addr).await.expect("bind port");
    println!("sipuhh-backend-rs di http://{addr}");
    axum::serve(listener, app.into_make_service_with_connect_info::<SocketAddr>())
        .await
        .expect("server berhenti");
}
