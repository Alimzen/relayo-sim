//! Failed attempts in a time window, per account and per IP, to slow down password guessing.

use std::{
    collections::HashMap,
    sync::Mutex,
    time::{Duration, Instant},
};

use axum::http::StatusCode;

use crate::error::ApiError;

/// Most keys kept at once: a flood of made-up emails cannot grow the map without end.
const MAX_KEYS: usize = 50_000;

pub struct AttemptLimiter {
    per_account: usize,
    per_ip: usize,
    window: Duration,
    failures: Mutex<HashMap<String, Vec<Instant>>>,
}

impl AttemptLimiter {
    /// Logins: 10 failures per account and 50 per IP (offices and VPNs put many people behind one address) in 15
    /// minutes, as in the Node server.
    pub fn logins() -> Self {
        Self::new(10, 50, Duration::from_secs(15 * 60))
    }

    pub fn new(per_account: usize, per_ip: usize, window: Duration) -> Self {
        Self { per_account, per_ip, window, failures: Mutex::new(HashMap::new()) }
    }

    fn limit(&self, key: &str) -> usize {
        if key.starts_with("ip:") { self.per_ip } else { self.per_account }
    }

    /// Fails with 429 when any of the keys used up its attempts.
    pub fn check(&self, keys: &[String]) -> Result<(), ApiError> {
        let now = Instant::now();
        let mut failures = self.failures.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        for key in keys {
            let Some(recent) = failures.get_mut(key) else { continue };
            recent.retain(|t| now.duration_since(*t) < self.window);
            if recent.len() >= self.limit(key) {
                return Err(ApiError::new(StatusCode::TOO_MANY_REQUESTS, "Demasiados intentos. Espera unos minutos."));
            }
            if recent.is_empty() {
                failures.remove(key);
            }
        }
        Ok(())
    }

    pub fn fail(&self, keys: &[String]) {
        let now = Instant::now();
        let mut failures = self.failures.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        if failures.len() >= MAX_KEYS {
            failures.retain(|_, times| {
                times.retain(|t| now.duration_since(*t) < self.window);
                !times.is_empty()
            });
        }
        for key in keys {
            // Still full of live keys after the cleanup: new keys are not tracked, existing ones keep counting.
            if failures.len() >= MAX_KEYS && !failures.contains_key(key) {
                continue;
            }
            failures.entry(key.clone()).or_default().push(now);
        }
    }

    pub fn reset(&self, keys: &[String]) {
        let mut failures = self.failures.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        for key in keys {
            failures.remove(key);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn keys(email: &str, ip: &str) -> Vec<String> {
        vec![format!("email:{email}"), format!("ip:{ip}")]
    }

    #[test]
    fn blocks_an_account_after_ten_failures_but_not_another() {
        let limiter = AttemptLimiter::logins();
        for _ in 0..10 {
            assert!(limiter.check(&keys("a@x.com", "1.1.1.1")).is_ok());
            limiter.fail(&keys("a@x.com", "1.1.1.1"));
        }
        assert_eq!(limiter.check(&keys("a@x.com", "9.9.9.9")).unwrap_err().status(), StatusCode::TOO_MANY_REQUESTS);
        assert!(limiter.check(&keys("b@x.com", "9.9.9.9")).is_ok());
    }

    #[test]
    fn blocks_an_ip_after_fifty_failures_across_accounts() {
        let limiter = AttemptLimiter::logins();
        for i in 0..50 {
            limiter.fail(&keys(&format!("u{i}@x.com"), "2.2.2.2"));
        }
        assert!(limiter.check(&keys("new@x.com", "2.2.2.2")).is_err());
        assert!(limiter.check(&keys("new@x.com", "3.3.3.3")).is_ok());
    }

    #[test]
    fn a_success_resets_the_account_and_the_window_expires() {
        let limiter = AttemptLimiter::new(2, 50, Duration::from_millis(40));
        limiter.fail(&keys("a@x.com", "1.1.1.1"));
        limiter.fail(&keys("a@x.com", "1.1.1.1"));
        assert!(limiter.check(&keys("a@x.com", "1.1.1.1")).is_err());
        std::thread::sleep(Duration::from_millis(60));
        assert!(limiter.check(&keys("a@x.com", "1.1.1.1")).is_ok());
        limiter.fail(&keys("a@x.com", "1.1.1.1"));
        limiter.fail(&keys("a@x.com", "1.1.1.1"));
        limiter.reset(&["email:a@x.com".to_string()]);
        assert!(limiter.check(&keys("a@x.com", "1.1.1.1")).is_ok());
    }

    #[test]
    fn the_map_stays_bounded_under_a_flood_of_distinct_keys() {
        let limiter = AttemptLimiter::logins();
        for i in 0..(MAX_KEYS + 5_000) {
            limiter.fail(&[format!("email:flood{i}@x.com")]);
        }
        let size = limiter.failures.lock().unwrap().len();
        assert!(size <= MAX_KEYS, "{size}");
    }
}
