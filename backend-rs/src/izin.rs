//! Padanan `utils/permission.py` (`permission_required`) + identitas pengguna untuk audit.

use crate::db::galat_db;
use crate::guard::{ApiError, AuthUser};
use axum::http::StatusCode;
use serde_json::json;
use sqlx::PgPool;

/// `ROLE_COL`: role → kolom di `m_role_permission`.
fn kolom_role(role: &str) -> Option<&'static str> {
    match role {
        "viewer" => Some("viewer = TRUE"),
        "monitor" => Some("(viewer = TRUE OR feature_key IN ('lihat_audit','lihat_users'))"),
        "operator" => Some("operator = TRUE"),
        "admin" => Some("admin_role = TRUE"),
        "superadmin" => Some("superadmin = TRUE"),
        _ => None,
    }
}

impl AuthUser {
    pub fn role(&self) -> &str {
        self.0.role.as_deref().unwrap_or("viewer")
    }

    /// Isi `sipuhh.user_id`: identitas JWT bila berupa angka, selain itu kosong.
    pub fn uid(&self) -> String {
        let s = &self.0.sub;
        if !s.is_empty() && s.chars().all(|c| c.is_ascii_digit()) { s.clone() } else { String::new() }
    }

    /// `@permission_required(feature_key)`: superadmin selalu lolos.
    pub async fn butuh_izin(&self, pool: &PgPool, fitur: &str) -> Result<(), ApiError> {
        let role = self.role();
        let boleh = role == "superadmin"
            || match kolom_role(role) {
                None => false,
                Some(syarat) => sqlx::query(&format!(
                    "SELECT 1 AS ok FROM m_role_permission WHERE feature_key=$1 AND {syarat}"
                ))
                .bind(fitur)
                .fetch_optional(pool)
                .await
                .map_err(galat_db)?
                .is_some(),
            };
        if boleh {
            return Ok(());
        }
        Err(ApiError {
            status: StatusCode::FORBIDDEN,
            body: json!({
                "error": "Akses ditolak. Hak akses fitur ini belum diberikan.",
                "butuh_izin": fitur,
                "role_anda": role,
            }),
        })
    }
}
