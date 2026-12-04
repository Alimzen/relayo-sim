use std::time::Duration;

use axum::{Json, extract::State, http::StatusCode};
use serde_json::{Map, Value, json};

use crate::state::AppState;

/// A dependency that does not answer in time counts as down: health checks must answer fast.
const PROBE_TIMEOUT: Duration = Duration::from_secs(3);

/// 200 when PostgreSQL answers, 503 otherwise: point uptime monitors here. The reason a check failed is logged, not
/// sent: it can name hosts and tables.
pub async fn health(State(state): State<AppState>) -> (StatusCode, Json<Value>) {
    let database = match tokio::time::timeout(PROBE_TIMEOUT, sqlx::query("SELECT 1").execute(&state.pool)).await {
        Ok(Ok(_)) => "ok",
        Ok(Err(error)) => {
            tracing::error!(%error, "health check: the database failed");
            "unavailable"
        }
        Err(_) => {
            tracing::error!("health check: the database did not answer in time");
            "unavailable"
        }
    };
    let ok = database == "ok";
    let mut body = Map::new();
    body.insert("ok".into(), json!(ok));
    body.insert("checks".into(), json!({ "database": database }));
    body.insert("version".into(), json!(state.config.version));
    if let Some(commit) = &state.config.commit {
        body.insert("commit".into(), json!(commit));
    }
    (if ok { StatusCode::OK } else { StatusCode::SERVICE_UNAVAILABLE }, Json(Value::Object(body)))
}

/// The process answers: for container health checks, which should not restart it over a database outage.
pub async fn live() -> Json<Value> {
    Json(json!({ "ok": true }))
}
