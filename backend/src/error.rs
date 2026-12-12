//! Chyby ve tvaru Medusy: `{"type": "...", "message": "..."}` a stejné stavové kódy.

use axum::{
    http::StatusCode,
    response::{IntoResponse, Response},
    Json,
};
use serde_json::json;

#[derive(Debug, thiserror::Error)]
pub enum ApiError {
    #[error("{0}")]
    NotFound(String),
    #[error("{0}")]
    NotAllowed(String),
    #[error("{0}")]
    Invalid(String),
    #[error("{0}")]
    Unauthorized(String),
    /// 422 jako Medusa `DUPLICATE_ERROR` (např. účet s tímto e-mailem už existuje).
    #[error("{0}")]
    Duplicate(String),
    /// Hotová odpověď s vlastním tělem — middleware Medusy (`{"message": "Unauthorized"}`)
    /// a vlastní routy projektu, které chyby tvarem Medusy nevrací.
    #[error("{0} {1}")]
    Json(StatusCode, serde_json::Value),
    #[error(transparent)]
    Db(#[from] sqlx::Error),
    #[error(transparent)]
    Other(#[from] anyhow::Error),
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        let (status, ty, message) = match &self {
            ApiError::NotFound(m) => (StatusCode::NOT_FOUND, "not_found", m.clone()),
            ApiError::NotAllowed(m) => (StatusCode::BAD_REQUEST, "not_allowed", m.clone()),
            ApiError::Invalid(m) => (StatusCode::BAD_REQUEST, "invalid_data", m.clone()),
            ApiError::Unauthorized(m) => (StatusCode::UNAUTHORIZED, "unauthorized", m.clone()),
            ApiError::Duplicate(m) => {
                let body = json!({ "code": "invalid_request_error", "type": "duplicate_error", "message": m });
                return (StatusCode::UNPROCESSABLE_ENTITY, Json(body)).into_response();
            }
            ApiError::Json(status, body) => return (*status, Json(body.clone())).into_response(),
            ApiError::Db(e) => {
                tracing::error!(error = %e, "databáze");
                // 12. 12. 2026: s celou chybou — obchod ji ukáže místo 404 a je čitelná i v logu.
                let body = db_error_body(e);
                let status = if body["type"] == "database_unavailable" { StatusCode::SERVICE_UNAVAILABLE } else { StatusCode::INTERNAL_SERVER_ERROR };
                return (status, Json(body)).into_response();
            }
            ApiError::Other(e) => {
                tracing::error!(error = %e, "chyba");
                (StatusCode::INTERNAL_SERVER_ERROR, "unknown_error", UNKNOWN.into())
            }
        };
        if status == StatusCode::INTERNAL_SERVER_ERROR {
            return (status, Json(json!({ "code": ty, "type": ty, "message": message }))).into_response();
        }
        // 12. 12. 2026: i odmítnutý požadavek je v logu čitelný (dřív v něm nebylo nic).
        tracing::warn!(status = status.as_u16(), kind = ty, "{message}");
        (status, Json(json!({ "type": ty, "message": message }))).into_response()
    }
}

const UNKNOWN: &str = "An unknown error occurred.";

/// Tělo odpovědi pro chybu databáze: výpadek spojení (`database_unavailable`, 503) odliší
/// od chyby dotazu (`database_error`, 500); v obou je celá chyba z sqlx.
pub fn db_error_body(e: &sqlx::Error) -> serde_json::Value {
    let unavailable = matches!(e, sqlx::Error::PoolTimedOut | sqlx::Error::PoolClosed | sqlx::Error::Io(_) | sqlx::Error::Tls(_) | sqlx::Error::WorkerCrashed);
    if unavailable {
        json!({ "code": "database_unavailable", "type": "database_unavailable", "message": format!("Nepodařilo se připojit k databázi obchodu: {e}") })
    } else {
        json!({ "code": "database_error", "type": "database_error", "message": format!("Chyba databáze obchodu: {e}") })
    }
}

#[cfg(test)]
mod db_error_tests {
    use super::*;

    #[test]
    fn pool_timeout_is_unavailable_with_full_error() {
        let body = db_error_body(&sqlx::Error::PoolTimedOut);
        assert_eq!(body["type"], "database_unavailable");
        assert!(body["message"].as_str().unwrap().starts_with("Nepodařilo se připojit k databázi obchodu: "));
        assert!(body["message"].as_str().unwrap().len() > "Nepodařilo se připojit k databázi obchodu: ".len());
    }

    #[test]
    fn query_error_is_database_error() {
        let body = db_error_body(&sqlx::Error::RowNotFound);
        assert_eq!(body["type"], "database_error");
        assert!(body["message"].as_str().unwrap().contains("Chyba databáze obchodu"));
    }
}

impl ApiError {
    /// `{"message": "…"}` s daným stavem — tvar vlastních rout projektu.
    pub fn message(status: StatusCode, message: impl Into<String>) -> Self {
        ApiError::Json(status, json!({ "message": message.into() }))
    }
}

pub type ApiResult<T> = Result<T, ApiError>;
