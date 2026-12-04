//! Password hashes. Existing accounts hold the Node server's scrypt format (`scrypt$N$r$p$salt$hash`, base64), which
//! must keep working; new hashes are argon2id.

use base64::{Engine, engine::general_purpose::STANDARD};
use subtle::ConstantTimeEq;
use tokio::sync::Semaphore;
use unicode_normalization::UnicodeNormalization;
use zeroize::Zeroizing;

use argon2::{Argon2, PasswordHash, PasswordHasher, PasswordVerifier};

const KEY_LENGTH: usize = 64;
/// Same ceiling the Node server gives scrypt (`maxmem`): a stored hash cannot ask for more.
const MAX_MEMORY: u64 = 64 * 1024 * 1024;
/// Longer passwords are refused without hashing them: nobody types one, and hashing costs the same for any length.
pub const MAX_LOGIN_PASSWORD_BYTES: usize = 1024;

/// A valid hash of nothing anyone knows, so a login for an unknown email costs the same as a real check.
pub const DUMMY_HASH: &str = concat!(
    "scrypt$16384$8$1$AAAAAAAAAAAAAAAAAAAAAA==$",
    "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=="
);

/// Hashing is CPU and memory heavy: it runs off the async threads, and only a few at a time, so a burst of logins
/// queues up instead of starving the server.
pub struct Hasher {
    gate: Semaphore,
}

impl Hasher {
    pub fn new(max_concurrent: usize) -> Self {
        Self { gate: Semaphore::new(max_concurrent.max(1)) }
    }

    pub async fn verify(&self, password: &str, stored: &str) -> bool {
        let Ok(_permit) = self.gate.acquire().await else { return false };
        let password = Zeroizing::new(password.to_owned());
        let stored = stored.to_owned();
        tokio::task::spawn_blocking(move || verify_blocking(&password, &stored)).await.unwrap_or(false)
    }

    pub async fn hash(&self, password: &str) -> Option<String> {
        let _permit = self.gate.acquire().await.ok()?;
        let password = Zeroizing::new(password.to_owned());
        tokio::task::spawn_blocking(move || hash_argon2id(&password)).await.ok().flatten()
    }
}

/// Whether the hash is in the old format, to be replaced when the person next signs in.
pub fn is_legacy(stored: &str) -> bool {
    stored.starts_with("scrypt$")
}

fn normalize(password: &str) -> Zeroizing<String> {
    Zeroizing::new(password.nfkc().collect())
}

pub fn hash_argon2id(password: &str) -> Option<String> {
    let password = normalize(password);
    // Argon2::default() is argon2id v19; the salt is generated from the operating system's randomness.
    Argon2::default().hash_password(password.as_bytes()).ok().map(|hash| hash.to_string())
}

pub fn verify_blocking(password: &str, stored: &str) -> bool {
    if stored.starts_with("scrypt$") {
        verify_scrypt(password, stored).unwrap_or(false)
    } else if stored.starts_with("$argon2") {
        let password = normalize(password);
        PasswordHash::new(stored).is_ok_and(|parsed| Argon2::default().verify_password(password.as_bytes(), &parsed).is_ok())
    } else {
        false
    }
}

fn verify_scrypt(password: &str, stored: &str) -> Option<bool> {
    let mut parts = stored.split('$');
    let (scheme, n, r, p, salt, hash) =
        (parts.next()?, parts.next()?, parts.next()?, parts.next()?, parts.next()?, parts.next()?);
    if scheme != "scrypt" || parts.next().is_some() {
        return None;
    }
    let (n, r, p): (u64, u32, u32) = (n.parse().ok()?, r.parse().ok()?, p.parse().ok()?);
    // Parameters travel with the hash, so they are bounded before they are used.
    if !n.is_power_of_two() || n < 2 || r == 0 || r > 32 || p == 0 || p > 16 || 128 * n * u64::from(r) > MAX_MEMORY {
        return None;
    }
    let expected = STANDARD.decode(hash).ok()?;
    let salt = STANDARD.decode(salt).ok()?;
    if expected.len() != KEY_LENGTH || salt.is_empty() || salt.len() > 64 {
        return None;
    }
    let params = scrypt::Params::new(n.trailing_zeros() as u8, r, p).ok()?;
    let password = normalize(password);
    let mut key = Zeroizing::new([0u8; KEY_LENGTH]);
    scrypt::scrypt(password.as_bytes(), &salt, &params, key.as_mut_slice()).ok()?;
    Some(bool::from(key.as_slice().ct_eq(&expected)))
}

#[cfg(test)]
mod tests {
    use super::*;

    // Made by the Node server's own `hashPassword` (src/accounts/password.ts).
    const NODE_HASH: &str = "scrypt$16384$8$1$DO3yTPYPgBF59XrUlZcbqw==$3fRxtC4TumajU6EC38nvOJ5dKHWl+vVd5uJUyIqglk9nlSUBpMkRN9hDrTxXti+cnfnHT/w0OowErA2c8KCD9g==";
    // The password is «Contraseña ñandú ①»: NFKC turns ① into 1, so «…1» must open it too.
    const NODE_HASH_UNICODE: &str = "scrypt$16384$8$1$q6sE3pyw+xl3ulqseqMZvw==$Sd0cp5MeY8lGYSYMVbSenWz1l6/qS4stJit1fF5X86WzlpthM/FjfOiNOTKq8x3UpfL8thjyU2sSlg58QQT/5A==";

    #[test]
    fn opens_hashes_made_by_the_node_server() {
        assert!(verify_blocking("correct horse battery", NODE_HASH));
        assert!(!verify_blocking("correct horse batterz", NODE_HASH));
        assert!(!verify_blocking("", NODE_HASH));
    }

    #[test]
    fn applies_the_same_unicode_normalization_as_node() {
        assert!(verify_blocking("Contraseña ñandú ①", NODE_HASH_UNICODE));
        assert!(verify_blocking("Contraseña ñandú 1", NODE_HASH_UNICODE));
    }

    #[test]
    fn argon2id_round_trips_and_salts() {
        let a = hash_argon2id("una contraseña larga").unwrap();
        let b = hash_argon2id("una contraseña larga").unwrap();
        assert!(a.starts_with("$argon2id$v=19$"));
        assert_ne!(a, b, "each hash has its own salt");
        assert!(verify_blocking("una contraseña larga", &a));
        assert!(!verify_blocking("otra", &a));
        assert!(!is_legacy(&a) && is_legacy(NODE_HASH));
    }

    #[test]
    fn the_dummy_hash_is_well_formed_and_never_matches() {
        assert_eq!(verify_scrypt("", DUMMY_HASH), Some(false));
        assert_eq!(verify_scrypt("cualquier cosa", DUMMY_HASH), Some(false));
    }

    #[test]
    fn refuses_malformed_and_oversized_hashes_without_working() {
        for stored in [
            "",
            "plain",
            "scrypt$16384$8$1$AAAA",
            "scrypt$16384$8$1$AAAA$AAAA",
            "scrypt$16385$8$1$DO3yTPYPgBF59XrUlZcbqw==$3fRxtC4TumajU6EC38nvOJ5dKHWl+vVd5uJUyIqglk9nlSUBpMkRN9hDrTxXti+cnfnHT/w0OowErA2c8KCD9g==",
            "scrypt$1073741824$8$1$DO3yTPYPgBF59XrUlZcbqw==$3fRxtC4TumajU6EC38nvOJ5dKHWl+vVd5uJUyIqglk9nlSUBpMkRN9hDrTxXti+cnfnHT/w0OowErA2c8KCD9g==",
            "scrypt$16384$8$1$DO3yTPYPgBF59XrUlZcbqw==$3fRx$extra",
            "$argon2id$garbage",
            "md5$abc",
        ] {
            assert!(!verify_blocking("x", stored), "{stored}");
        }
        // An absurd memory request is rejected before any key is derived, so this returns at once.
        let started = std::time::Instant::now();
        assert_eq!(
            verify_scrypt(
                "x",
                "scrypt$4294967296$32$16$DO3yTPYPgBF59XrUlZcbqw==$3fRxtC4TumajU6EC38nvOJ5dKHWl+vVd5uJUyIqglk9nlSUBpMkRN9hDrTxXti+cnfnHT/w0OowErA2c8KCD9g=="
            ),
            None
        );
        assert!(started.elapsed() < std::time::Duration::from_millis(50));
    }
}
