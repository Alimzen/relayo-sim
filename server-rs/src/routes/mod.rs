pub mod auth;
pub mod health;

use std::time::Duration;

use axum::{
    Router,
    extract::DefaultBodyLimit,
    http::{HeaderName, HeaderValue, StatusCode, header},
    routing::{get, post},
};
use tower_http::{set_header::SetResponseHeaderLayer, timeout::TimeoutLayer, trace::TraceLayer};

use crate::state::AppState;

/// Sign-in bodies are tiny: anything bigger is refused before it is read.
const AUTH_BODY_LIMIT: usize = 64 * 1024;
const REQUEST_TIMEOUT: Duration = Duration::from_secs(30);

pub fn router(state: AppState) -> Router {
    let auth = Router::new()
        .route("/config", get(auth::config))
        .route("/login", post(auth::login))
        .route("/logout", post(auth::logout))
        .route("/me", get(auth::me))
        .layer(DefaultBodyLimit::max(AUTH_BODY_LIMIT))
        // Whatever carries a session or a person's data is never kept by a browser or a proxy.
        .layer(header_layer(header::CACHE_CONTROL, "no-store"));

    let routes = Router::new()
        .route("/health", get(health::health))
        .route("/health/live", get(health::live))
        .nest("/v1/auth", auth)
        .with_state(state);

    with_security_headers(routes)
        .layer(TimeoutLayer::with_status_code(StatusCode::REQUEST_TIMEOUT, REQUEST_TIMEOUT))
        // One line per request: method, path and status. The query string is left out, since it can hold tokens.
        .layer(
            TraceLayer::new_for_http()
                .make_span_with(|request: &axum::http::Request<_>| tracing::info_span!("request", method = %request.method(), path = %request.uri().path()))
                .on_request(())
                .on_response(|response: &axum::http::Response<_>, latency: Duration, _span: &tracing::Span| {
                    tracing::info!(status = response.status().as_u16(), latency_ms = latency.as_millis() as u64, "answered");
                }),
        )
}

fn header_layer(name: HeaderName, value: &'static str) -> SetResponseHeaderLayer<HeaderValue> {
    SetResponseHeaderLayer::overriding(name, HeaderValue::from_static(value))
}

/// The headers Helmet sets in the Node server, plus a CSP that allows nothing: these routes answer JSON, never a
/// page. (When this server serves the panel, its own routes get a CSP of their own.)
fn with_security_headers(router: Router) -> Router {
    router
        .layer(header_layer(header::X_CONTENT_TYPE_OPTIONS, "nosniff"))
        .layer(header_layer(header::REFERRER_POLICY, "no-referrer"))
        .layer(header_layer(header::X_FRAME_OPTIONS, "SAMEORIGIN"))
        .layer(header_layer(header::STRICT_TRANSPORT_SECURITY, "max-age=31536000; includeSubDomains"))
        .layer(header_layer(header::CONTENT_SECURITY_POLICY, "default-src 'none'; frame-ancestors 'none'"))
        .layer(header_layer(HeaderName::from_static("cross-origin-opener-policy"), "same-origin"))
        .layer(header_layer(HeaderName::from_static("cross-origin-resource-policy"), "same-origin"))
}
