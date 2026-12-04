use std::sync::Arc;

use sqlx::PgPool;

use crate::{config::Config, limiter::AttemptLimiter, password::Hasher};

#[derive(Clone)]
pub struct AppState {
    pub pool: PgPool,
    pub config: Arc<Config>,
    pub login_limiter: Arc<AttemptLimiter>,
    pub hasher: Arc<Hasher>,
}

impl AppState {
    pub fn new(pool: PgPool, config: Config) -> Self {
        // One hash per core at a time: a burst of logins waits its turn instead of starving the rest.
        let cores = std::thread::available_parallelism().map_or(2, usize::from);
        Self {
            pool,
            config: Arc::new(config),
            login_limiter: Arc::new(AttemptLimiter::logins()),
            hasher: Arc::new(Hasher::new(cores)),
        }
    }
}
