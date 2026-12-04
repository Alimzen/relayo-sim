//! Errors as the Node server answers them: `{ statusCode, message }`, plus `error` (the status name) for the
//! errors Nest's built-in exceptions produce (`Forbidden`, `Unauthorized`...).

use axum::{
    Json,
    http::StatusCode,
    response::{IntoResponse, Response},
};
use serde_json::{Map, Value};

#[derive(Debug)]
pub struct ApiError {
    status: StatusCode,
    message: String,
    name: Option<&'static str>,
}

impl ApiError {
    /// A user-facing message with its status, without an `error` name (account errors in the Node server).
    pub fn new(status: StatusCode, message: impl Into<String>) -> Self {
        Self { status, message: message.into(), name: None }
    }

    pub fn forbidden(message: impl Into<String>) -> Self {
        Self { status: StatusCode::FORBIDDEN, message: message.into(), name: Some("Forbidden") }
    }

    pub fn unauthorized(message: impl Into<String>) -> Self {
        Self { status: StatusCode::UNAUTHORIZED, message: message.into(), name: Some("Unauthorized") }
    }

    /// Nothing of the cause is shown to the client: it is logged where it happens.
    pub fn internal() -> Self {
        Self::new(StatusCode::INTERNAL_SERVER_ERROR, "Internal server error")
    }

    pub fn status(&self) -> StatusCode {
        self.status
    }
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        let mut body = Map::new();
        body.insert("statusCode".into(), Value::from(self.status.as_u16()));
        body.insert("message".into(), Value::from(self.message));
        if let Some(name) = self.name {
            body.insert("error".into(), Value::from(name));
        }
        (self.status, Json(Value::Object(body))).into_response()
    }
}

impl From<sqlx::Error> for ApiError {
    fn from(error: sqlx::Error) -> Self {
        // The text of a database error can name tables and columns: it stays in the log.
        tracing::error!(%error, "database error");
        Self::internal()
    }
}
