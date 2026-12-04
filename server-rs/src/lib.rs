//! Relayo Sim's backend in Rust. This crate is built in stages next to the Node server, with the same routes, the same
//! database and the same answers; see `server-rs/README.md` for what is ported.

#![forbid(unsafe_code)]

pub mod auth;
pub mod config;
pub mod db;
pub mod error;
pub mod limiter;
pub mod models;
pub mod password;
pub mod routes;
pub mod state;
pub mod tokens;

use axum::Router;

pub use state::AppState;

/// The whole HTTP application. Takes the state so tests can hand it their own database pool.
pub fn app(state: AppState) -> Router {
    routes::router(state)
}

/// The tables this server reads and writes, exactly as the Node server creates them.
pub const SCHEMA: &str = include_str!("../sql/schema.sql");
