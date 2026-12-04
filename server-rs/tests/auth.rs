//! The sign-in routes against a real PostgreSQL (DATABASE_URL, from the environment or `server-rs/.env`): the HTTP
//! application is driven in-process, without a socket.

use std::{collections::HashMap, net::SocketAddr};

use axum::{
    Router,
    body::Body,
    extract::ConnectInfo,
    http::{HeaderMap, Request, StatusCode},
};
use chrono::{Duration, Utc};
use http_body_util::BodyExt;
use relayo_server::{AppState, app, config::Config, password::hash_argon2id, tokens::hash_token};
use serde_json::{Value, json};
use sqlx::{PgPool, postgres::PgPoolOptions};
use tower::ServiceExt;
use uuid::Uuid;

/// Made by the Node server's own `hashPassword`: accounts that exist today look like this.
const NODE_HASH: &str = "scrypt$16384$8$1$DO3yTPYPgBF59XrUlZcbqw==$3fRxtC4TumajU6EC38nvOJ5dKHWl+vVd5uJUyIqglk9nlSUBpMkRN9hDrTxXti+cnfnHT/w0OowErA2c8KCD9g==";
const PASSWORD: &str = "correct horse battery";

struct Env {
    app: Router,
    pool: PgPool,
}

async fn pool() -> PgPool {
    let _ = dotenvy::dotenv();
    let url = std::env::var("DATABASE_URL").expect("DATABASE_URL is needed to run these tests: see server-rs/README.md");
    PgPoolOptions::new().max_connections(5).connect(&url).await.expect("cannot connect to the test database")
}

async fn setup(extra: &[(&str, &str)]) -> Env {
    let pool = pool().await;
    let mut vars: HashMap<String, String> = HashMap::from([("DATABASE_URL".into(), "postgres://unused".into())]);
    vars.extend(extra.iter().map(|(k, v)| ((*k).to_owned(), (*v).to_owned())));
    let config = Config::from_lookup(|name| vars.get(name).cloned()).expect("test config");
    Env { app: app(AppState::new(pool.clone(), config)), pool }
}

struct TestUser {
    id: String,
    email: String,
}

async fn seed_user(pool: &PgPool, hash: &str, two_factor: Option<Value>, verified: bool) -> TestUser {
    let n = Uuid::new_v4();
    let user = TestUser { id: format!("usr_{n}"), email: format!("t-{n}@test.local") };
    sqlx::query("INSERT INTO users (id, email, name, password_hash, email_verified_at, two_factor, created_at) VALUES ($1, $2, 'Ana Prueba', $3, $4, $5, now())")
        .bind(&user.id)
        .bind(&user.email)
        .bind(hash)
        .bind(verified.then(Utc::now))
        .bind(two_factor)
        .execute(pool)
        .await
        .expect("seed user");
    user
}

async fn seed_project(pool: &PgPool, owner: &str, name: &str, options: Option<Value>, smtp: Option<&str>) -> String {
    let id = format!("prj_{}", Uuid::new_v4());
    sqlx::query("INSERT INTO projects (id, name, webhook_secret, owner_id, options, reports_smtp_url, created_at) VALUES ($1, $2, 'whsec_test', $3, $4, $5, now())")
        .bind(&id)
        .bind(name)
        .bind(owner)
        .bind(options)
        .bind(smtp)
        .execute(pool)
        .await
        .expect("seed project");
    id
}

async fn seed_member(pool: &PgPool, project: &str, user: &str, role: &str) {
    sqlx::query("INSERT INTO project_members (project_id, user_id, role, created_at) VALUES ($1, $2, $3, now())")
        .bind(project)
        .bind(user)
        .bind(role)
        .execute(pool)
        .await
        .expect("seed member");
}

/// Deleting the users takes their projects, memberships and sessions with them (foreign keys cascade).
async fn cleanup(pool: &PgPool, users: &[&TestUser]) {
    let ids: Vec<String> = users.iter().map(|u| u.id.clone()).collect();
    sqlx::query("DELETE FROM users WHERE id = ANY($1)").bind(ids).execute(pool).await.expect("cleanup");
}

fn request(method: &str, uri: &str, headers: &[(&str, &str)], body: Body) -> Request<Body> {
    let mut builder = Request::builder().method(method).uri(uri);
    for (name, value) in headers {
        builder = builder.header(*name, *value);
    }
    let mut request = builder.body(body).expect("request");
    request.extensions_mut().insert(ConnectInfo(SocketAddr::from(([203, 0, 113, 7], 4000))));
    request
}

fn login_request(email: &str, password: &str) -> Request<Body> {
    request(
        "POST",
        "/v1/auth/login",
        &[("content-type", "application/json"), ("x-relayo-client", "panel")],
        Body::from(json!({ "email": email, "password": password }).to_string()),
    )
}

async fn call(app: &Router, request: Request<Body>) -> (StatusCode, HeaderMap, Value) {
    let response = app.clone().oneshot(request).await.expect("response");
    let (parts, body) = response.into_parts();
    let bytes = body.collect().await.expect("body").to_bytes();
    (parts.status, parts.headers, serde_json::from_slice(&bytes).unwrap_or(Value::Null))
}

fn token_of(headers: &HeaderMap) -> String {
    let cookie = headers.get("set-cookie").expect("Set-Cookie").to_str().expect("ascii");
    cookie.strip_prefix("relayo_session=").expect("session cookie").split(';').next().expect("value").to_owned()
}

fn with_session(uri: &str, method: &str, token: &str) -> Request<Body> {
    request(method, uri, &[("cookie", &format!("relayo_session={token}"))], Body::empty())
}

#[tokio::test]
async fn health_answers_and_every_response_carries_the_security_headers() {
    let env = setup(&[]).await;
    let (status, headers, body) = call(&env.app, request("GET", "/health", &[], Body::empty())).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["ok"], true);
    assert_eq!(body["checks"]["database"], "ok");
    assert_eq!(body["version"], "0.1.2");
    for (name, value) in [
        ("x-content-type-options", "nosniff"),
        ("referrer-policy", "no-referrer"),
        ("x-frame-options", "SAMEORIGIN"),
        ("content-security-policy", "default-src 'none'; frame-ancestors 'none'"),
        ("cross-origin-opener-policy", "same-origin"),
        ("cross-origin-resource-policy", "same-origin"),
    ] {
        assert_eq!(headers.get(name).and_then(|v| v.to_str().ok()), Some(value), "{name}");
    }
    assert!(headers.get("strict-transport-security").is_some());
    let (status, _, body) = call(&env.app, request("GET", "/health/live", &[], Body::empty())).await;
    assert_eq!((status, &body["ok"]), (StatusCode::OK, &json!(true)));
    // Errors carry the headers too.
    let (status, headers, _) = call(&env.app, request("GET", "/nope", &[], Body::empty())).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert!(headers.get("x-content-type-options").is_some());
}

#[tokio::test]
async fn health_says_503_without_the_database_and_does_not_leak_why() {
    let dead = PgPoolOptions::new()
        .acquire_timeout(std::time::Duration::from_secs(1))
        .connect_lazy("postgres://robot:hunter2@127.0.0.1:1/secretdb")
        .expect("lazy pool");
    let config = Config::from_lookup(|name| (name == "DATABASE_URL").then(|| "postgres://unused".to_owned())).expect("config");
    let app = app(AppState::new(dead, config));
    let (status, _, body) = call(&app, request("GET", "/health", &[], Body::empty())).await;
    assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE);
    assert_eq!((&body["ok"], &body["checks"]["database"]), (&json!(false), &json!("unavailable")));
    let text = body.to_string();
    assert!(!text.contains("hunter2") && !text.contains("127.0.0.1") && !text.contains("secretdb"), "{text}");
    // The process itself is fine: the liveness check still answers.
    assert_eq!(call(&app, request("GET", "/health/live", &[], Body::empty())).await.0, StatusCode::OK);
}

#[tokio::test]
async fn auth_config_tells_the_sign_in_page_what_it_needs() {
    let open = setup(&[]).await;
    let (_, _, body) = call(&open.app, request("GET", "/v1/auth/config", &[], Body::empty())).await;
    assert_eq!(body, json!({ "signup": true, "minPassword": 10, "termsUrl": null, "privacyUrl": null }));
    let closed = setup(&[("SIGNUP", "closed"), ("TERMS_URL", "https://x.test/terms")]).await;
    let (_, _, body) = call(&closed.app, request("GET", "/v1/auth/config", &[], Body::empty())).await;
    assert_eq!((&body["signup"], &body["termsUrl"]), (&json!(false), &json!("https://x.test/terms")));
}

#[tokio::test]
async fn a_node_made_hash_signs_in_and_the_session_is_stored_hashed() {
    let env = setup(&[]).await;
    let user = seed_user(&env.pool, NODE_HASH, None, true).await;
    let owned = seed_project(
        &env.pool,
        &user.id,
        "Mi proyecto",
        Some(json!({ "trackOpens": true })),
        Some("smtp://robot:s3cret@mail.test:587"),
    )
    .await;
    let other = TestUser { id: format!("usr_{}", Uuid::new_v4()), email: format!("o-{}@test.local", Uuid::new_v4()) };
    sqlx::query("INSERT INTO users (id, email, name, password_hash, created_at) VALUES ($1, $2, 'Otra', 'x', now())")
        .bind(&other.id)
        .bind(&other.email)
        .execute(&env.pool)
        .await
        .unwrap();
    let theirs = seed_project(&env.pool, &other.id, "De otra persona", None, None).await;
    seed_member(&env.pool, &theirs, &user.id, "admin").await;
    let _stranger = seed_project(&env.pool, &other.id, "No es mío", None, None).await;

    let (status, headers, body) = call(&env.app, login_request(&format!("  {}  ", user.email.to_uppercase()), PASSWORD)).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let cookie = headers.get("set-cookie").unwrap().to_str().unwrap().to_owned();
    for part in ["HttpOnly", "SameSite=Lax", "Path=/", "Max-Age=2592000"] {
        assert!(cookie.contains(part), "{cookie}");
    }
    assert!(!cookie.contains("Secure"), "plain HTTP in development: {cookie}");
    assert_eq!(headers.get("cache-control").unwrap(), "no-store");

    assert_eq!(body["user"]["email"], json!(user.email));
    assert_eq!(body["user"]["name"], "Ana Prueba");
    assert_eq!(
        (&body["user"]["emailVerified"], &body["user"]["twoFactor"], &body["user"]["admin"]),
        (&json!(true), &json!(false), &json!(false))
    );
    assert!(body["user"].get("passwordHash").is_none() && body["user"].get("password_hash").is_none());
    let created = body["user"]["createdAt"].as_str().unwrap();
    assert!(created.ends_with('Z') && created.len() == 24, "{created}");
    let projects = body["projects"].as_array().unwrap();
    assert_eq!(projects.len(), 2, "only the projects the person owns or belongs to: {projects:?}");
    let by_id = |id: &str| projects.iter().find(|p| p["id"] == id).unwrap_or_else(|| panic!("{id} missing"));
    assert_eq!(by_id(&owned)["role"], "owner");
    assert_eq!(by_id(&owned)["trackOpens"], true);
    assert_eq!(by_id(&owned)["reportsSmtpUrl"], "smtp://robot:****@mail.test:587");
    assert_eq!(by_id(&theirs)["role"], "admin");
    assert!(!body.to_string().contains("s3cret") && !body.to_string().contains("whsec_test"));

    // The browser holds the token; the database holds only its SHA-256.
    let token = token_of(&headers);
    let rows: Vec<(String, f64)> =
        sqlx::query_as("SELECT id_hash, extract(epoch FROM (expires_at - now()))::float8 FROM sessions WHERE user_id = $1")
            .bind(&user.id)
            .fetch_all(&env.pool)
            .await
            .unwrap();
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0].0, hash_token(&token));
    assert_ne!(rows[0].0, token);
    let days = rows[0].1 / 86_400.0;
    assert!((29.9..=30.1).contains(&days), "{days}");
    cleanup(&env.pool, &[&user, &other]).await;
}

#[tokio::test]
async fn the_cookie_is_secure_when_configured() {
    let env = setup(&[("COOKIE_SECURE", "true")]).await;
    let user = seed_user(&env.pool, NODE_HASH, None, true).await;
    let (status, headers, _) = call(&env.app, login_request(&user.email, PASSWORD)).await;
    assert_eq!(status, StatusCode::OK);
    assert!(headers.get("set-cookie").unwrap().to_str().unwrap().ends_with("; Secure"));
    cleanup(&env.pool, &[&user]).await;
}

#[tokio::test]
async fn a_wrong_password_and_an_unknown_email_get_the_same_answer() {
    let env = setup(&[]).await;
    let user = seed_user(&env.pool, NODE_HASH, None, true).await;
    let wrong = call(&env.app, login_request(&user.email, "not the password")).await;
    let unknown = call(&env.app, login_request("nobody-at-all@test.local", PASSWORD)).await;
    let empty = call(&env.app, login_request("", "")).await;
    for (status, headers, body) in [&wrong, &unknown, &empty] {
        assert_eq!(*status, StatusCode::UNAUTHORIZED);
        assert_eq!(body, &json!({ "statusCode": 401, "message": "Email o contraseña incorrectos." }));
        assert!(headers.get("set-cookie").is_none());
    }
    assert_eq!(wrong.2, unknown.2);
    cleanup(&env.pool, &[&user]).await;
}

#[tokio::test]
async fn login_needs_the_client_header_that_stops_cross_site_forms() {
    let env = setup(&[]).await;
    let user = seed_user(&env.pool, NODE_HASH, None, true).await;
    let forged = request(
        "POST",
        "/v1/auth/login",
        &[("content-type", "application/json")],
        Body::from(json!({ "email": user.email, "password": PASSWORD }).to_string()),
    );
    let (status, headers, body) = call(&env.app, forged).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    assert_eq!(body, json!({ "statusCode": 403, "message": "Missing x-relayo-client header" }));
    assert!(headers.get("set-cookie").is_none());
    let sessions: (i64,) =
        sqlx::query_as("SELECT count(*) FROM sessions WHERE user_id = $1").bind(&user.id).fetch_one(&env.pool).await.unwrap();
    assert_eq!(sessions.0, 0);
    cleanup(&env.pool, &[&user]).await;
}

#[tokio::test]
async fn odd_bodies_are_answered_not_crashed_on() {
    let env = setup(&[]).await;
    let json_headers = [("content-type", "application/json"), ("x-relayo-client", "panel")];
    let post = |headers: &[(&str, &str)], body: Body| request("POST", "/v1/auth/login", headers, body);

    // Not JSON, no body, wrong types: the fields are simply missing.
    for req in [
        post(&[("content-type", "text/plain"), ("x-relayo-client", "p")], Body::from("email=a&password=b")),
        post(&json_headers, Body::empty()),
        post(&json_headers, Body::from(r#"{"email":123,"password":["x"]}"#)),
        post(&json_headers, Body::from("[1,2,3]")),
        post(&json_headers, Body::from("null")),
    ] {
        assert_eq!(call(&env.app, req).await.0, StatusCode::UNAUTHORIZED);
    }
    // Broken JSON is a 400, with nothing of the parser's text.
    let (status, _, body) = call(&env.app, post(&json_headers, Body::from("{not json"))).await;
    assert_eq!((status, &body["message"]), (StatusCode::BAD_REQUEST, &json!("Invalid JSON body")));
    // Bigger than a sign-in can be: refused before it is read.
    let huge = json!({ "email": "a@b.co", "password": "x".repeat(100_000) }).to_string();
    assert_eq!(call(&env.app, post(&json_headers, Body::from(huge))).await.0, StatusCode::PAYLOAD_TOO_LARGE);
    // A very long password is refused without hashing it.
    let long = json!({ "email": "a@b.co", "password": "x".repeat(5_000) }).to_string();
    assert_eq!(call(&env.app, post(&json_headers, Body::from(long))).await.0, StatusCode::UNAUTHORIZED);
    // Unsupported verbs.
    assert_eq!(call(&env.app, request("TRACE", "/v1/auth/me", &[], Body::empty())).await.0, StatusCode::METHOD_NOT_ALLOWED);
    assert_eq!(call(&env.app, request("PUT", "/v1/auth/login", &[], Body::empty())).await.0, StatusCode::METHOD_NOT_ALLOWED);
}

#[tokio::test]
async fn sql_injection_payloads_are_just_wrong_emails() {
    let env = setup(&[]).await;
    let user = seed_user(&env.pool, NODE_HASH, None, true).await;
    for email in [
        "' OR '1'='1",
        "' OR 1=1 --",
        "a@b.co'; DROP TABLE users; --",
        "\" OR \"\"=\"",
        "%' OR email LIKE '%",
        "x@y.z\u{0}' OR '1'='1",
    ] {
        let (status, _, body) = call(&env.app, login_request(email, PASSWORD)).await;
        assert_eq!(status, StatusCode::UNAUTHORIZED, "{email:?} {body}");
    }
    let still_there: (i64,) =
        sqlx::query_as("SELECT count(*) FROM users WHERE id = $1").bind(&user.id).fetch_one(&env.pool).await.unwrap();
    assert_eq!(still_there.0, 1);
    cleanup(&env.pool, &[&user]).await;
}

#[tokio::test]
async fn me_needs_a_live_session() {
    let env = setup(&[]).await;
    let user = seed_user(&env.pool, NODE_HASH, None, true).await;
    let sign_in_first = json!({ "statusCode": 401, "message": "Sign in first", "error": "Unauthorized" });

    let (status, _, body) = call(&env.app, request("GET", "/v1/auth/me", &[], Body::empty())).await;
    assert_eq!((status, &body), (StatusCode::UNAUTHORIZED, &sign_in_first));

    for cookie in ["relayo_session=", "relayo_session=garbage", "other=1", &format!("relayo_session={}", "a".repeat(5_000))] {
        let (status, _, body) = call(&env.app, request("GET", "/v1/auth/me", &[("cookie", cookie)], Body::empty())).await;
        assert_eq!((status, &body), (StatusCode::UNAUTHORIZED, &sign_in_first), "{}", &cookie[..cookie.len().min(40)]);
    }

    // A session past its end is not a session.
    let expired = "expired-token-for-test";
    sqlx::query("INSERT INTO sessions (id_hash, user_id, created_at, expires_at) VALUES ($1, $2, $3, $4)")
        .bind(hash_token(expired))
        .bind(&user.id)
        .bind(Utc::now() - Duration::days(31))
        .bind(Utc::now() - Duration::days(1))
        .execute(&env.pool)
        .await
        .unwrap();
    assert_eq!(call(&env.app, with_session("/v1/auth/me", "GET", expired)).await.0, StatusCode::UNAUTHORIZED);

    // The stored hash is not a token: presenting it does not open the session.
    let (_, headers, _) = call(&env.app, login_request(&user.email, PASSWORD)).await;
    let token = token_of(&headers);
    let (status, _, body) = call(&env.app, with_session("/v1/auth/me", "GET", &token)).await;
    assert_eq!((status, body["user"]["id"].as_str()), (StatusCode::OK, Some(user.id.as_str())));
    assert_eq!(call(&env.app, with_session("/v1/auth/me", "GET", &hash_token(&token))).await.0, StatusCode::UNAUTHORIZED);
    cleanup(&env.pool, &[&user]).await;
}

#[tokio::test]
async fn logout_ends_the_session_for_good() {
    let env = setup(&[]).await;
    let user = seed_user(&env.pool, NODE_HASH, None, true).await;
    let (_, headers, _) = call(&env.app, login_request(&user.email, PASSWORD)).await;
    let token = token_of(&headers);

    let without_header = with_session("/v1/auth/logout", "POST", &token);
    let (status, _, body) = call(&env.app, without_header).await;
    assert_eq!((status, &body["message"]), (StatusCode::FORBIDDEN, &json!("Missing x-relayo-client header")));
    assert_eq!(call(&env.app, with_session("/v1/auth/me", "GET", &token)).await.0, StatusCode::OK, "still signed in");

    let logout = request(
        "POST",
        "/v1/auth/logout",
        &[("cookie", &format!("relayo_session={token}")), ("x-relayo-client", "panel")],
        Body::empty(),
    );
    let (status, headers, _) = call(&env.app, logout).await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let cleared = headers.get("set-cookie").unwrap().to_str().unwrap();
    assert!(cleared.starts_with("relayo_session=;") && cleared.contains("Max-Age=0"), "{cleared}");
    assert_eq!(call(&env.app, with_session("/v1/auth/me", "GET", &token)).await.0, StatusCode::UNAUTHORIZED);
    let rows: (i64,) = sqlx::query_as("SELECT count(*) FROM sessions WHERE id_hash = $1")
        .bind(hash_token(&token))
        .fetch_one(&env.pool)
        .await
        .unwrap();
    assert_eq!(rows.0, 0);

    // Signing out when already out is fine.
    let again = request("POST", "/v1/auth/logout", &[("x-relayo-client", "panel")], Body::empty());
    assert_eq!(call(&env.app, again).await.0, StatusCode::NO_CONTENT);
    cleanup(&env.pool, &[&user]).await;
}

#[tokio::test]
async fn ten_failures_block_an_account_even_for_the_right_password() {
    let env = setup(&[]).await;
    let user = seed_user(&env.pool, NODE_HASH, None, true).await;
    let spare = seed_user(&env.pool, NODE_HASH, None, true).await;
    for attempt in 1..=10 {
        let (status, _, _) = call(&env.app, login_request(&user.email, &format!("wrong {attempt}"))).await;
        assert_eq!(status, StatusCode::UNAUTHORIZED, "attempt {attempt}");
    }
    let (status, headers, body) = call(&env.app, login_request(&user.email, PASSWORD)).await;
    assert_eq!(status, StatusCode::TOO_MANY_REQUESTS);
    assert_eq!(body["message"], "Demasiados intentos. Espera unos minutos.");
    assert!(headers.get("set-cookie").is_none());
    // Another account from the same address is still fine.
    assert_eq!(call(&env.app, login_request(&spare.email, PASSWORD)).await.0, StatusCode::OK);
    cleanup(&env.pool, &[&user, &spare]).await;
}

#[tokio::test]
async fn a_success_clears_the_accounts_failures() {
    let env = setup(&[]).await;
    let user = seed_user(&env.pool, NODE_HASH, None, true).await;
    for _ in 0..9 {
        call(&env.app, login_request(&user.email, "wrong")).await;
    }
    assert_eq!(call(&env.app, login_request(&user.email, PASSWORD)).await.0, StatusCode::OK);
    for attempt in 1..=9 {
        let (status, _, _) = call(&env.app, login_request(&user.email, "wrong")).await;
        assert_eq!(status, StatusCode::UNAUTHORIZED, "attempt {attempt} after the reset");
    }
    cleanup(&env.pool, &[&user]).await;
}

#[tokio::test]
async fn a_forged_forwarded_header_does_not_dodge_the_ip_limit() {
    // No trusted proxy configured: X-Forwarded-For is the client's word and is ignored.
    let env = setup(&[]).await;
    let mut statuses = Vec::new();
    for i in 0..52 {
        let forged = format!("198.51.100.{}", i % 250);
        let mut req = login_request(&format!("ghost{i}@test.local"), "wrong");
        req.headers_mut().insert("x-forwarded-for", forged.parse().unwrap());
        statuses.push(call(&env.app, req).await.0);
    }
    assert_eq!(statuses[49], StatusCode::UNAUTHORIZED);
    assert_eq!(statuses[50], StatusCode::TOO_MANY_REQUESTS, "{statuses:?}");
}

#[tokio::test]
async fn an_account_with_two_factor_gets_no_session_here() {
    let env = setup(&[]).await;
    let user =
        seed_user(&env.pool, NODE_HASH, Some(json!({ "secret": "sealed", "enabledAt": "2026-01-01T00:00:00.000Z" })), true).await;
    let (status, headers, body) = call(&env.app, login_request(&user.email, PASSWORD)).await;
    assert_eq!(status, StatusCode::NOT_IMPLEMENTED);
    assert!(body["message"].as_str().unwrap().contains("dos pasos"));
    assert!(headers.get("set-cookie").is_none());
    let sessions: (i64,) =
        sqlx::query_as("SELECT count(*) FROM sessions WHERE user_id = $1").bind(&user.id).fetch_one(&env.pool).await.unwrap();
    assert_eq!(sessions.0, 0, "the second factor must never be skipped");
    cleanup(&env.pool, &[&user]).await;
}

#[tokio::test]
async fn argon2id_hashes_sign_in_and_the_admin_flag_needs_a_verified_email() {
    let env = setup(&[]).await;
    let hash = hash_argon2id(PASSWORD).unwrap();
    let verified = seed_user(&env.pool, &hash, None, true).await;
    let unverified = seed_user(&env.pool, &hash, None, false).await;
    let admins = format!("{},{}", verified.email.to_uppercase(), unverified.email);
    let env = {
        let mut vars = HashMap::new();
        vars.insert("DATABASE_URL".to_owned(), "postgres://unused".to_owned());
        vars.insert("ADMIN_EMAILS".to_owned(), admins);
        let config = Config::from_lookup(|name| vars.get(name).cloned()).unwrap();
        Env { app: app(AppState::new(env.pool.clone(), config)), pool: env.pool }
    };
    let (status, _, body) = call(&env.app, login_request(&verified.email, PASSWORD)).await;
    assert_eq!((status, &body["user"]["admin"]), (StatusCode::OK, &json!(true)));
    let (status, _, body) = call(&env.app, login_request(&unverified.email, PASSWORD)).await;
    assert_eq!((status, &body["user"]["admin"], &body["user"]["emailVerified"]), (StatusCode::OK, &json!(false), &json!(false)));
    cleanup(&env.pool, &[&verified, &unverified]).await;
}

#[tokio::test]
async fn old_hashes_stay_as_they_are_unless_rehashing_is_turned_on() {
    let off = setup(&[]).await;
    let user = seed_user(&off.pool, NODE_HASH, None, true).await;
    assert_eq!(call(&off.app, login_request(&user.email, PASSWORD)).await.0, StatusCode::OK);
    let stored: (String,) =
        sqlx::query_as("SELECT password_hash FROM users WHERE id = $1").bind(&user.id).fetch_one(&off.pool).await.unwrap();
    assert_eq!(stored.0, NODE_HASH, "the Node server must still be able to read it");

    let on = setup(&[("REHASH_PASSWORDS", "true")]).await;
    assert_eq!(call(&on.app, login_request(&user.email, "wrong")).await.0, StatusCode::UNAUTHORIZED);
    let stored: (String,) =
        sqlx::query_as("SELECT password_hash FROM users WHERE id = $1").bind(&user.id).fetch_one(&on.pool).await.unwrap();
    assert_eq!(stored.0, NODE_HASH, "a failed sign-in never changes the hash");
    assert_eq!(call(&on.app, login_request(&user.email, PASSWORD)).await.0, StatusCode::OK);
    let stored: (String,) =
        sqlx::query_as("SELECT password_hash FROM users WHERE id = $1").bind(&user.id).fetch_one(&on.pool).await.unwrap();
    assert!(stored.0.starts_with("$argon2id$v=19$"), "{}", stored.0);
    assert_eq!(call(&on.app, login_request(&user.email, PASSWORD)).await.0, StatusCode::OK, "and it keeps working");
    assert_eq!(call(&on.app, login_request(&user.email, "wrong")).await.0, StatusCode::UNAUTHORIZED);
    cleanup(&on.pool, &[&user]).await;
}

#[tokio::test]
async fn the_schema_file_is_the_one_the_node_server_creates() {
    // Both servers share the database: the SQL this crate carries must be exactly what the Node store runs at start.
    let Ok(node) = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/../src/store/postgres-store.ts")) else {
        return; // built outside the repository
    };
    let start = node.find("const SCHEMA = `").expect("SCHEMA in postgres-store.ts") + "const SCHEMA = `".len();
    let end = start + node[start..].find("`;").expect("end of SCHEMA");
    assert_eq!(node[start..end].trim_start_matches('\n'), relayo_server::SCHEMA);
}
