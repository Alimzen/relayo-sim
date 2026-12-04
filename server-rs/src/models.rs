//! Rows and the shapes the API shows. Names and casing are the Node server's.

use chrono::{DateTime, SecondsFormat, Utc};
use serde::{Serialize, Serializer};
use serde_json::Value;
use sqlx::FromRow;

/// Dates as JavaScript writes them (`2026-12-02T21:55:42.893Z`): milliseconds, UTC, `Z`.
pub fn serialize_date<S: Serializer>(date: &DateTime<Utc>, serializer: S) -> Result<S::Ok, S::Error> {
    serializer.serialize_str(&date.to_rfc3339_opts(SecondsFormat::Millis, true))
}

#[derive(Debug, Clone, FromRow)]
pub struct UserRow {
    pub id: String,
    pub email: String,
    pub name: String,
    pub password_hash: String,
    pub email_verified_at: Option<DateTime<Utc>>,
    pub two_factor: Option<Value>,
    pub created_at: DateTime<Utc>,
}

impl UserRow {
    /// Whether sign-in needs a second step. Any trace of a configured second factor counts: when in doubt it is on.
    pub fn two_factor_enabled(&self) -> bool {
        self.two_factor.as_ref().is_some_and(|state| state.get("enabledAt").is_some_and(|at| !at.is_null()))
    }

    /// A verified user listed in `ADMIN_EMAILS`.
    pub fn is_admin(&self, admin_emails: &[String]) -> bool {
        self.email_verified_at.is_some() && admin_emails.contains(&self.email.to_lowercase())
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PublicUser {
    pub id: String,
    pub email: String,
    pub name: String,
    pub email_verified: bool,
    pub two_factor: bool,
    pub admin: bool,
    #[serde(serialize_with = "serialize_date")]
    pub created_at: DateTime<Utc>,
}

impl PublicUser {
    pub fn new(user: &UserRow, admin_emails: &[String]) -> Self {
        Self {
            id: user.id.clone(),
            email: user.email.clone(),
            name: user.name.clone(),
            email_verified: user.email_verified_at.is_some(),
            two_factor: user.two_factor_enabled(),
            admin: user.is_admin(admin_emails),
            created_at: user.created_at,
        }
    }
}

#[derive(Debug, Clone, FromRow)]
pub struct ProjectRow {
    pub id: String,
    pub name: String,
    pub owner_id: Option<String>,
    pub webhook_url: Option<String>,
    pub reports_smtp_url: Option<String>,
    pub managed_access: Option<String>,
    pub options: Option<Value>,
    pub created_at: DateTime<Utc>,
    pub member_role: Option<String>,
}

/// A project as the API shows it: no secrets, SMTP password masked.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PublicProject {
    pub role: String,
    pub id: String,
    pub name: String,
    pub webhook_url: Option<String>,
    pub reports_smtp_url: Option<String>,
    pub managed_access: Option<String>,
    pub unsubscribe_links: bool,
    pub track_opens: bool,
    pub track_clicks: bool,
    #[serde(serialize_with = "serialize_date")]
    pub created_at: DateTime<Utc>,
}

impl PublicProject {
    pub fn new(project: ProjectRow, user_id: &str) -> Self {
        let flag = |name: &str| project.options.as_ref().and_then(|o| o.get(name)).and_then(Value::as_bool).unwrap_or(false);
        // The owner is whoever owns the project row; everyone else has the role of their membership.
        let role = if project.owner_id.as_deref() == Some(user_id) {
            "owner".to_owned()
        } else {
            project.member_role.clone().unwrap_or_else(|| "member".to_owned())
        };
        Self {
            role,
            unsubscribe_links: flag("unsubscribeLinks"),
            track_opens: flag("trackOpens"),
            track_clicks: flag("trackClicks"),
            reports_smtp_url: project.reports_smtp_url.as_deref().map(mask_smtp_url),
            id: project.id,
            name: project.name,
            webhook_url: project.webhook_url,
            managed_access: project.managed_access,
            created_at: project.created_at,
        }
    }
}

/// Shows an SMTP URL without its password.
pub fn mask_smtp_url(url: &str) -> String {
    match url::Url::parse(url) {
        Ok(mut parsed) => {
            if parsed.password().is_some_and(|p| !p.is_empty()) {
                let _ = parsed.set_password(Some("****"));
            }
            parsed.to_string()
        }
        Err(_) => "smtp://****".to_owned(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn masks_the_smtp_password_and_nothing_else() {
        assert_eq!(mask_smtp_url("smtp://robot:s3cret@mail.example.com:587"), "smtp://robot:****@mail.example.com:587");
        assert_eq!(mask_smtp_url("smtps://mail.example.com"), "smtps://mail.example.com");
        assert_eq!(mask_smtp_url("not a url"), "smtp://****");
        assert!(!mask_smtp_url("smtp://u:p%40ss@h").contains("p%40ss"));
    }

    #[test]
    fn dates_are_written_like_javascript() {
        #[derive(Serialize)]
        struct D(#[serde(serialize_with = "serialize_date")] DateTime<Utc>);
        let date = DateTime::parse_from_rfc3339("2026-12-02T21:55:42.893456Z").unwrap().with_timezone(&Utc);
        assert_eq!(serde_json::to_string(&D(date)).unwrap(), "\"2026-12-02T21:55:42.893Z\"");
    }

    #[test]
    fn two_factor_counts_only_when_enabled_and_admin_needs_a_verified_email() {
        let mut user = UserRow {
            id: "u".into(),
            email: "Admin@X.com".into(),
            name: "n".into(),
            password_hash: String::new(),
            email_verified_at: None,
            two_factor: Some(serde_json::json!({ "pending": "x" })),
            created_at: Utc::now(),
        };
        assert!(!user.two_factor_enabled());
        user.two_factor = Some(serde_json::json!({ "secret": "x", "enabledAt": "2026-01-01T00:00:00.000Z" }));
        assert!(user.two_factor_enabled());
        let admins = vec!["admin@x.com".to_owned()];
        assert!(!user.is_admin(&admins), "an unverified email is never admin");
        user.email_verified_at = Some(Utc::now());
        assert!(user.is_admin(&admins));
    }
}
