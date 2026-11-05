//! `GET /api/laporan/rekap-skshhk/{no}/download` — padanan `download_rekap_skshhk` di
//! `routes/laporan.py`: Rekap batang per SKSHHK (.docx) dari `docx_tulis::rekap_skshhk`.
//! Bila templat `templates/rekap/Rekap_SKSHHK.docx` diunggah, Flask mengisinya dengan docxtpl —
//! permintaan itu diteruskan ke Flask supaya templat kustom tetap dipakai.

use crate::auth::AppState;
use crate::guard::{ApiError, AuthUser};
use crate::industri::cd_lampiran;
use crate::py::str_py;
use axum::{
    extract::{ConnectInfo, Path, Request, State},
    http::{header, StatusCode},
    response::{IntoResponse, Response},
    routing::get,
    Router,
};
use serde_json::Value;
use std::net::SocketAddr;

pub fn router() -> Router<AppState> {
    Router::new().route("/api/laporan/rekap-skshhk/{no}/download", get(unduh))
}

async fn unduh(
    _u: AuthUser,
    State(s): State<AppState>,
    ConnectInfo(alamat): ConnectInfo<SocketAddr>,
    Path(no): Path<String>,
    req: Request,
) -> Result<Response, ApiError> {
    if crate::tmpl::dir_templat().join("rekap/Rekap_SKSHHK.docx").exists() {
        return Ok(crate::proxy::teruskan(State(s.proxy.clone()), ConnectInfo(alamat), req).await);
    }
    let rows = crate::email::batang_skshhk(&s, &no).await?;
    if rows.is_empty() {
        return Err(ApiError::new(StatusCode::NOT_FOUND, "SKSHHK tidak ditemukan"));
    }
    // str(None) di Flask untuk no_dkb kosong
    let teks = |k: &str| match rows[0].get(k) {
        Some(Value::String(t)) => t.clone(),
        Some(v) => str_py(v),
        None => "None".into(),
    };
    let isi = crate::docx_tulis::rekap_skshhk(&no, &teks("pembeli"), &teks("tanggal_skshhk"), &teks("no_dkb"), &rows)?;
    let nama = format!("Rekap_{}.docx", no.replace('/', "_"));
    Ok((
        [
            (header::CONTENT_TYPE, "application/vnd.openxmlformats-officedocument.wordprocessingml.document".to_string()),
            (header::CONTENT_DISPOSITION, cd_lampiran(&nama)),
        ],
        isi,
    )
        .into_response())
}
