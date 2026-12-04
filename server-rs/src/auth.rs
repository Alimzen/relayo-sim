//! Who is calling: the session cookie, the client header that stops cross-site forms, and the client's address.

use std::net::{IpAddr, SocketAddr};

use axum::{
    extract::{ConnectInfo, FromRequestParts},
    http::{HeaderMap, Method, header, request::Parts},
};

use crate::{db, error::ApiError, models::UserRow, state::AppState, tokens::hash_token};

pub const SESSION_COOKIE: &str = "relayo_session";
pub const SESSION_DAYS: i64 = 30;
/// The panel sends it with every state-changing request. Browsers only send a custom header to another origin after
/// a CORS preflight (which this server never approves), so a page on another site cannot forge those requests with
/// the cookie.
pub const CLIENT_HEADER: &str = "x-relayo-client";
/// No token is this long: anything longer is refused before it is hashed.
const MAX_TOKEN_LENGTH: usize = 256;

pub fn session_cookie(token: &str, secure: bool, max_age_seconds: i64) -> String {
    let mut cookie = format!("{SESSION_COOKIE}={token}; Path=/; HttpOnly; SameSite=Lax; Max-Age={max_age_seconds}");
    if secure {
        cookie.push_str("; Secure");
    }
    cookie
}

/// The value of a cookie, from any of the request's `Cookie` headers.
pub fn cookie<'a>(headers: &'a HeaderMap, name: &str) -> Option<&'a str> {
    for value in headers.get_all(header::COOKIE) {
        let Ok(text) = value.to_str() else { continue };
        for part in text.split(';') {
            if let Some((key, value)) = part.split_once('=')
                && key.trim() == name
            {
                return Some(value.trim());
            }
        }
    }
    None
}

/// 403 without the client header (a custom header is what cross-site forms cannot add).
pub fn require_client_header(headers: &HeaderMap) -> Result<(), ApiError> {
    if headers.contains_key(CLIENT_HEADER) {
        Ok(())
    } else {
        Err(ApiError::new(axum::http::StatusCode::FORBIDDEN, format!("Missing {CLIENT_HEADER} header")))
    }
}

/// The caller's address: the connection's, or, behind `hops` trusted proxies, the entry in `X-Forwarded-For` that the
/// first of them added. Entries further left are written by the client and are never believed.
pub fn client_ip(headers: &HeaderMap, peer: Option<IpAddr>, hops: usize) -> String {
    if hops > 0
        && let Some(forwarded) = headers.get("x-forwarded-for").and_then(|v| v.to_str().ok())
    {
        let entries: Vec<&str> = forwarded.split(',').map(str::trim).filter(|e| !e.is_empty()).collect();
        if entries.len() >= hops
            && let Ok(ip) = entries[entries.len() - hops].parse::<IpAddr>()
        {
            return ip.to_string();
        }
    }
    peer.map_or_else(|| "unknown".to_owned(), |ip| ip.to_string())
}

/// The caller's address, as `client_ip` works it out.
pub struct ClientIp(pub String);

impl FromRequestParts<AppState> for ClientIp {
    type Rejection = std::convert::Infallible;

    async fn from_request_parts(parts: &mut Parts, state: &AppState) -> Result<Self, Self::Rejection> {
        let peer = parts.extensions.get::<ConnectInfo<SocketAddr>>().map(|c| c.0.ip());
        Ok(Self(client_ip(&parts.headers, peer, state.config.trust_proxy_hops)))
    }
}

/// A signed-in person (panel session). Checks, in this order: the cookie names a live session (401), and a
/// state-changing request carries the client header (403).
pub struct SessionUser {
    pub user: UserRow,
    pub session_hash: String,
}

impl FromRequestParts<AppState> for SessionUser {
    type Rejection = ApiError;

    async fn from_request_parts(parts: &mut Parts, state: &AppState) -> Result<Self, ApiError> {
        let sign_in = || ApiError::unauthorized("Sign in first");
        let token = cookie(&parts.headers, SESSION_COOKIE)
            .filter(|t| !t.is_empty() && t.len() <= MAX_TOKEN_LENGTH)
            .ok_or_else(sign_in)?;
        let session_hash = hash_token(token);
        let user = db::user_for_session(&state.pool, &session_hash).await?.ok_or_else(sign_in)?;
        if parts.method != Method::GET && parts.method != Method::HEAD && !parts.headers.contains_key(CLIENT_HEADER) {
            return Err(ApiError::forbidden(format!("Missing {CLIENT_HEADER} header")));
        }
        Ok(Self { user, session_hash })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::http::HeaderValue;

    fn headers(pairs: &[(&'static str, &str)]) -> HeaderMap {
        let mut map = HeaderMap::new();
        for (name, value) in pairs {
            map.append(*name, HeaderValue::from_str(value).unwrap());
        }
        map
    }

    #[test]
    fn reads_a_cookie_among_others_and_across_headers() {
        let map = headers(&[("cookie", "a=1; relayo_session=tok-en_1 ; b=2"), ("cookie", "c=3")]);
        assert_eq!(cookie(&map, "relayo_session"), Some("tok-en_1"));
        assert_eq!(cookie(&map, "c"), Some("3"));
        assert_eq!(cookie(&map, "missing"), None);
        assert_eq!(cookie(&headers(&[("cookie", "xrelayo_session=evil")]), "relayo_session"), None);
    }

    #[test]
    fn the_cookie_is_http_only_lax_and_secure_when_asked() {
        let plain = session_cookie("t", false, 2_592_000);
        assert_eq!(plain, "relayo_session=t; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000");
        assert!(session_cookie("t", true, 0).ends_with("; Max-Age=0; Secure"));
    }

    #[test]
    fn without_a_trusted_proxy_the_forwarded_header_is_ignored() {
        let map = headers(&[("x-forwarded-for", "6.6.6.6")]);
        assert_eq!(client_ip(&map, Some("10.0.0.5".parse().unwrap()), 0), "10.0.0.5");
        assert_eq!(client_ip(&map, None, 0), "unknown");
    }

    #[test]
    fn behind_one_proxy_the_entry_the_proxy_added_wins_over_a_forged_one() {
        // The client sent «6.6.6.6»; the proxy appended the address it saw.
        let map = headers(&[("x-forwarded-for", "6.6.6.6, 203.0.113.9")]);
        assert_eq!(client_ip(&map, Some("10.0.0.5".parse().unwrap()), 1), "203.0.113.9");
        assert_eq!(client_ip(&map, Some("10.0.0.5".parse().unwrap()), 2), "6.6.6.6");
    }

    #[test]
    fn junk_or_too_short_forwarded_headers_fall_back_to_the_connection() {
        let peer = Some("10.0.0.5".parse().unwrap());
        assert_eq!(client_ip(&headers(&[("x-forwarded-for", "not-an-ip")]), peer, 1), "10.0.0.5");
        assert_eq!(client_ip(&headers(&[("x-forwarded-for", "1.2.3.4")]), peer, 2), "10.0.0.5");
    }
}
