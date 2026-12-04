//! Queries. Every value is a bound parameter; the SQL text is always a constant.

use chrono::{DateTime, Utc};
use sqlx::PgPool;

use crate::models::{ProjectRow, UserRow};

const USER_COLUMNS: &str = "u.id, u.email, u.name, u.password_hash, u.email_verified_at, u.two_factor, u.created_at";

pub async fn find_user_by_email(pool: &PgPool, email: &str) -> Result<Option<UserRow>, sqlx::Error> {
    sqlx::query_as::<_, UserRow>(&format!("SELECT {USER_COLUMNS} FROM users u WHERE u.email = $1"))
        .bind(email.to_lowercase())
        .fetch_optional(pool)
        .await
}

/// The user of a live session, in one query: the token's hash is looked up, and a session past its end is not found.
pub async fn user_for_session(pool: &PgPool, session_hash: &str) -> Result<Option<UserRow>, sqlx::Error> {
    sqlx::query_as::<_, UserRow>(&format!(
        "SELECT {USER_COLUMNS} FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id_hash = $1 AND s.expires_at > now()"
    ))
    .bind(session_hash)
    .fetch_optional(pool)
    .await
}

pub async fn create_session(
    pool: &PgPool,
    session_hash: &str,
    user_id: &str,
    created_at: DateTime<Utc>,
    expires_at: DateTime<Utc>,
) -> Result<(), sqlx::Error> {
    sqlx::query("INSERT INTO sessions (id_hash, user_id, created_at, expires_at) VALUES ($1, $2, $3, $4)")
        .bind(session_hash)
        .bind(user_id)
        .bind(created_at)
        .bind(expires_at)
        .execute(pool)
        .await?;
    Ok(())
}

pub async fn delete_session(pool: &PgPool, session_hash: &str) -> Result<(), sqlx::Error> {
    sqlx::query("DELETE FROM sessions WHERE id_hash = $1").bind(session_hash).execute(pool).await?;
    Ok(())
}

/// The projects a user owns or was invited to, oldest first, each with the user's role.
pub async fn projects_for(pool: &PgPool, user_id: &str) -> Result<Vec<ProjectRow>, sqlx::Error> {
    sqlx::query_as::<_, ProjectRow>(
        "SELECT p.id, p.name, p.owner_id, p.webhook_url, p.reports_smtp_url, p.managed_access, p.options, p.created_at, \
                m.role AS member_role \
         FROM projects p LEFT JOIN project_members m ON m.project_id = p.id AND m.user_id = $1 \
         WHERE p.owner_id = $1 OR m.user_id IS NOT NULL \
         ORDER BY p.created_at",
    )
    .bind(user_id)
    .fetch_all(pool)
    .await
}

/// Replaces a password hash, only if it is still the one that was checked: a password changed in between wins.
pub async fn replace_password_hash(pool: &PgPool, user_id: &str, old: &str, new: &str) -> Result<bool, sqlx::Error> {
    let done = sqlx::query("UPDATE users SET password_hash = $3 WHERE id = $1 AND password_hash = $2")
        .bind(user_id)
        .bind(old)
        .bind(new)
        .execute(pool)
        .await?;
    Ok(done.rows_affected() == 1)
}
