//! Configuration from the environment, with the same variable names as the Node server.

use std::fmt;

/// What the Rust server reads. Variables the Node server has and this slice does not use yet (SMTP, Redis, managed
/// sending, secrets key...) are ignored here, not rejected, so the same `.env` works for both.
#[derive(Clone)]
pub struct Config {
    pub http_port: u16,
    pub host: String,
    pub database_url: String,
    /// Verified users listed here are platform admins (lowercased).
    pub admin_emails: Vec<String>,
    pub signup: bool,
    /// `Secure` on the session cookie (HTTPS only). On in production.
    pub secure_cookies: bool,
    /// Proxies in front of the server whose `X-Forwarded-For` entry is trusted (`TRUST_PROXY`); 0 trusts none.
    pub trust_proxy_hops: usize,
    /// Replace scrypt hashes with argon2id at the next successful login. Off by default: the Node server cannot
    /// read argon2id, so turn it on only when it no longer shares the database.
    pub rehash_passwords: bool,
    pub terms_url: Option<String>,
    pub privacy_url: Option<String>,
    pub version: &'static str,
    pub commit: Option<String>,
}

// A manual Debug keeps the database URL (it carries the password) out of logs.
impl fmt::Debug for Config {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("Config")
            .field("http_port", &self.http_port)
            .field("host", &self.host)
            .field("database_url", &"<hidden>")
            .field("signup", &self.signup)
            .field("secure_cookies", &self.secure_cookies)
            .field("trust_proxy_hops", &self.trust_proxy_hops)
            .field("rehash_passwords", &self.rehash_passwords)
            .finish_non_exhaustive()
    }
}

impl Config {
    pub fn from_env() -> Result<Self, String> {
        Self::from_lookup(|name| std::env::var(name).ok())
    }

    pub fn from_lookup(get: impl Fn(&str) -> Option<String>) -> Result<Self, String> {
        let non_empty = |name: &str| get(name).map(|v| v.trim().to_owned()).filter(|v| !v.is_empty());
        let http_port = match non_empty("PORT") {
            None => 3000,
            Some(value) => value.parse::<u16>().map_err(|_| format!("PORT must be a number from 1 to 65535, not «{value}»"))?,
        };
        let database_url = non_empty("DATABASE_URL")
            .ok_or("DATABASE_URL is required: this server keeps its data in PostgreSQL only (no in-memory mode)")?;
        let production = get("NODE_ENV").as_deref() == Some("production");
        let cookie_secure = get("COOKIE_SECURE");
        Ok(Self {
            http_port,
            host: non_empty("HOST").unwrap_or_else(|| "0.0.0.0".into()),
            database_url,
            admin_emails: get("ADMIN_EMAILS")
                .unwrap_or_default()
                .split(',')
                .map(|e| e.trim().to_lowercase())
                .filter(|e| !e.is_empty())
                .collect(),
            signup: get("SIGNUP").as_deref() != Some("closed"),
            secure_cookies: cookie_secure.as_deref() == Some("true") || (cookie_secure.as_deref() != Some("false") && production),
            trust_proxy_hops: match non_empty("TRUST_PROXY").as_deref() {
                None | Some("false") | Some("0") => 0,
                Some(value) => value.parse::<usize>().unwrap_or(1).min(8),
            },
            rehash_passwords: get("REHASH_PASSWORDS").as_deref() == Some("true"),
            terms_url: non_empty("TERMS_URL"),
            privacy_url: non_empty("PRIVACY_URL"),
            version: env!("CARGO_PKG_VERSION"),
            commit: non_empty("GIT_SHA"),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;

    fn config(vars: &[(&str, &str)]) -> Result<Config, String> {
        let map: HashMap<String, String> = vars.iter().map(|(k, v)| ((*k).into(), (*v).into())).collect();
        Config::from_lookup(|name| map.get(name).cloned())
    }

    #[test]
    fn database_is_required() {
        assert!(config(&[]).unwrap_err().contains("DATABASE_URL"));
    }

    #[test]
    fn defaults_match_the_node_server() {
        let c = config(&[("DATABASE_URL", "postgres://x")]).unwrap();
        assert_eq!(
            (c.http_port, c.host.as_str(), c.signup, c.secure_cookies, c.trust_proxy_hops),
            (3000, "0.0.0.0", true, false, 0)
        );
        assert!(!c.rehash_passwords);
    }

    #[test]
    fn cookies_are_secure_in_production_unless_told_otherwise() {
        assert!(config(&[("DATABASE_URL", "x"), ("NODE_ENV", "production")]).unwrap().secure_cookies);
        assert!(
            !config(&[("DATABASE_URL", "x"), ("NODE_ENV", "production"), ("COOKIE_SECURE", "false")]).unwrap().secure_cookies
        );
        assert!(config(&[("DATABASE_URL", "x"), ("COOKIE_SECURE", "true")]).unwrap().secure_cookies);
    }

    #[test]
    fn rejects_a_bad_port_and_parses_lists() {
        assert!(config(&[("DATABASE_URL", "x"), ("PORT", "abc")]).unwrap_err().contains("PORT"));
        let c = config(&[
            ("DATABASE_URL", "x"),
            ("ADMIN_EMAILS", " A@x.com, ,b@x.com "),
            ("SIGNUP", "closed"),
            ("TRUST_PROXY", "true"),
        ])
        .unwrap();
        assert_eq!(c.admin_emails, ["a@x.com", "b@x.com"]);
        assert!(!c.signup);
        assert_eq!(c.trust_proxy_hops, 1);
    }

    #[test]
    fn debug_does_not_print_the_database_url() {
        let c = config(&[("DATABASE_URL", "postgres://u:supersecret@h/db")]).unwrap();
        assert!(!format!("{c:?}").contains("supersecret"));
    }
}
