use std::{net::SocketAddr, time::Duration};

use relayo_server::{AppState, SCHEMA, app, config::Config};
use sqlx::postgres::PgPoolOptions;
use tracing_subscriber::EnvFilter;

#[tokio::main]
async fn main() {
    // A `.env` next to the server is read when there is one; the real environment always wins.
    let _ = dotenvy::dotenv();
    tracing_subscriber::fmt()
        .with_env_filter(EnvFilter::try_from_default_env().unwrap_or_else(|_| EnvFilter::new("info")))
        .init();

    let config = match Config::from_env() {
        Ok(config) => config,
        Err(message) => fail(&message),
    };
    let pool = match PgPoolOptions::new()
        .max_connections(10)
        .acquire_timeout(Duration::from_secs(5))
        .connect(&config.database_url)
        .await
    {
        Ok(pool) => pool,
        Err(error) => fail(&format!("cannot connect to PostgreSQL: {error}")),
    };
    // The Node server creates the tables when it starts. This server can do it too, for a database it starts alone.
    if std::env::var("INIT_SCHEMA").as_deref() == Ok("true") {
        if let Err(error) = sqlx::raw_sql(SCHEMA).execute(&pool).await {
            fail(&format!("cannot create the tables: {error}"));
        }
        tracing::info!("tables ready");
    }

    let address = format!("{}:{}", config.host, config.http_port);
    let listener = match tokio::net::TcpListener::bind(&address).await {
        Ok(listener) => listener,
        Err(error) => fail(&format!("cannot listen on {address}: {error}. Is the port in use? Pick another with PORT=...")),
    };
    tracing::info!(%address, version = config.version, "relayo-server listening");

    let app = app(AppState::new(pool, config));
    let served =
        axum::serve(listener, app.into_make_service_with_connect_info::<SocketAddr>()).with_graceful_shutdown(shutdown()).await;
    if let Err(error) = served {
        fail(&format!("server error: {error}"));
    }
    tracing::info!("stopped");
}

/// A start-up problem is said once, plainly, and the process exits: no stack trace for a typo in a variable.
fn fail(message: &str) -> ! {
    eprintln!("relayo-server: {message}");
    std::process::exit(1);
}

async fn shutdown() {
    let ctrl_c = async {
        let _ = tokio::signal::ctrl_c().await;
    };
    #[cfg(unix)]
    let terminate = async {
        if let Ok(mut signal) = tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate()) {
            signal.recv().await;
        }
    };
    #[cfg(not(unix))]
    let terminate = std::future::pending::<()>();
    tokio::select! { () = ctrl_c => {}, () = terminate => {} }
}
