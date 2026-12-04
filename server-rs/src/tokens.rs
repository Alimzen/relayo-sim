//! Session tokens: random, handed to the browser once, and stored only as a SHA-256 hash.

use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use sha2::{Digest, Sha256};

/// 32 bytes from the operating system's generator (getrandom), as base64url (what the Node server issues).
#[allow(clippy::expect_used, reason = "no randomness means no safe tokens: the process must stop")]
pub fn new_token() -> String {
    let mut bytes = [0u8; 32];
    // A machine without randomness cannot make safe tokens: stopping is the only safe answer.
    getrandom::fill(&mut bytes).expect("the operating system's random generator failed");
    URL_SAFE_NO_PAD.encode(bytes)
}

/// Lowercase hex SHA-256, the same as the Node server's `hashToken`.
pub fn hash_token(token: &str) -> String {
    Sha256::digest(token.as_bytes()).iter().fold(String::with_capacity(64), |mut hex, byte| {
        use std::fmt::Write;
        let _ = write!(hex, "{byte:02x}");
        hex
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hashes_like_the_node_server() {
        // createHash('sha256').update('abc').digest('hex')
        assert_eq!(hash_token("abc"), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    }

    #[test]
    fn tokens_are_long_unique_and_url_safe() {
        let (a, b) = (new_token(), new_token());
        assert_ne!(a, b);
        assert_eq!(a.len(), 43);
        assert!(a.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_'));
    }
}
