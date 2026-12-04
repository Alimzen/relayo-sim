CREATE TABLE IF NOT EXISTS users (
  id text PRIMARY KEY,
  email text NOT NULL UNIQUE,
  name text NOT NULL,
  password_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS sessions (
  id_hash text PRIMARY KEY,
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_user ON sessions (user_id);
CREATE TABLE IF NOT EXISTS projects (
  id text PRIMARY KEY,
  name text NOT NULL,
  api_key_hash text UNIQUE,
  webhook_url text,
  webhook_secret text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE projects ADD COLUMN IF NOT EXISTS reports_smtp_url text;
ALTER TABLE projects ADD COLUMN IF NOT EXISTS managed_access text;
ALTER TABLE projects ADD COLUMN IF NOT EXISTS limits jsonb;
ALTER TABLE projects ADD COLUMN IF NOT EXISTS options jsonb;
ALTER TABLE projects ADD COLUMN IF NOT EXISTS inbound_token text;
CREATE UNIQUE INDEX IF NOT EXISTS projects_inbound_token ON projects (inbound_token) WHERE inbound_token IS NOT NULL;
-- Accounts created before email verification existed count as verified (the default fills them once).
ALTER TABLE users ADD COLUMN IF NOT EXISTS email_verified_at timestamptz DEFAULT now();
ALTER TABLE users ALTER COLUMN email_verified_at DROP DEFAULT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS two_factor jsonb;
ALTER TABLE projects ADD COLUMN IF NOT EXISTS owner_id text REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE projects ALTER COLUMN api_key_hash DROP NOT NULL;
CREATE INDEX IF NOT EXISTS projects_owner ON projects (owner_id);
CREATE TABLE IF NOT EXISTS api_keys (
  id text PRIMARY KEY,
  project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name text NOT NULL,
  prefix text NOT NULL,
  key_hash text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL,
  last_used_at timestamptz,
  revoked_at timestamptz
);
CREATE INDEX IF NOT EXISTS api_keys_project ON api_keys (project_id);
ALTER TABLE api_keys ADD COLUMN IF NOT EXISTS mode text NOT NULL DEFAULT 'test';
ALTER TABLE api_keys ADD COLUMN IF NOT EXISTS permission text NOT NULL DEFAULT 'full';
ALTER TABLE api_keys ADD COLUMN IF NOT EXISTS allowed_domains jsonb;
-- Keys created before api_keys existed lived on the project row.
INSERT INTO api_keys (id, project_id, name, prefix, key_hash, created_at)
  SELECT 'key_' || md5(p.api_key_hash), p.id, 'Default', 'sim_live_', p.api_key_hash, p.created_at
  FROM projects p
  WHERE p.api_key_hash IS NOT NULL AND NOT EXISTS (SELECT 1 FROM api_keys k WHERE k.key_hash = p.api_key_hash);
CREATE TABLE IF NOT EXISTS messages (
  id text PRIMARY KEY,
  project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  via text NOT NULL,
  relayo_message_id text,
  from_address text NOT NULL,
  recipients jsonb NOT NULL,
  subject text NOT NULL,
  metadata jsonb,
  tags jsonb,
  created_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS messages_project_created ON messages (project_id, created_at DESC);
ALTER TABLE messages ADD COLUMN IF NOT EXISTS envelope_from text;
ALTER TABLE messages ADD COLUMN IF NOT EXISTS headers jsonb;
ALTER TABLE messages ADD COLUMN IF NOT EXISTS size integer;
ALTER TABLE messages ADD COLUMN IF NOT EXISTS channel text NOT NULL DEFAULT 'email';
ALTER TABLE messages ADD COLUMN IF NOT EXISTS body text;
ALTER TABLE messages ADD COLUMN IF NOT EXISTS mode text NOT NULL DEFAULT 'test';
ALTER TABLE messages ADD COLUMN IF NOT EXISTS delivery jsonb;
ALTER TABLE messages ADD COLUMN IF NOT EXISTS template text;
CREATE INDEX IF NOT EXISTS messages_project_mode_created ON messages (project_id, mode, created_at DESC);
CREATE TABLE IF NOT EXISTS connections (
  id text PRIMARY KEY,
  project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name text NOT NULL,
  channel text NOT NULL,
  provider text NOT NULL,
  settings jsonb NOT NULL,
  secrets text NOT NULL,
  priority integer NOT NULL,
  inbound_token text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS connections_project ON connections (project_id, channel, priority);
CREATE TABLE IF NOT EXISTS sending_domains (
  id text PRIMARY KEY,
  project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  domain text NOT NULL,
  selector text NOT NULL,
  dkim_public_key text NOT NULL,
  dkim_private_key text NOT NULL,
  checks jsonb NOT NULL,
  verified_at timestamptz,
  last_checked_at timestamptz,
  created_at timestamptz NOT NULL,
  UNIQUE (project_id, domain)
);
CREATE TABLE IF NOT EXISTS suppressions (
  project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  address text NOT NULL,
  reason text NOT NULL,
  created_at timestamptz NOT NULL,
  PRIMARY KEY (project_id, address)
);
CREATE TABLE IF NOT EXISTS message_contents (
  message_id text PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
  raw bytea NOT NULL
);
CREATE TABLE IF NOT EXISTS events (
  id text PRIMARY KEY,
  message_id text NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  project_id text NOT NULL,
  type text NOT NULL,
  recipient text NOT NULL,
  occurred_at timestamptz NOT NULL,
  body jsonb NOT NULL
);
CREATE INDEX IF NOT EXISTS events_message ON events (message_id, occurred_at);
CREATE INDEX IF NOT EXISTS events_project_time ON events (project_id, occurred_at);
CREATE TABLE IF NOT EXISTS password_resets (
  token_hash text PRIMARY KEY,
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL
);
ALTER TABLE password_resets ADD COLUMN IF NOT EXISTS purpose text NOT NULL DEFAULT 'reset';
CREATE TABLE IF NOT EXISTS usage (
  project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  month text NOT NULL,
  messages integer NOT NULL,
  PRIMARY KEY (project_id, month)
);
CREATE INDEX IF NOT EXISTS sessions_expires ON sessions (expires_at);
CREATE TABLE IF NOT EXISTS project_members (
  project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role text NOT NULL,
  created_at timestamptz NOT NULL,
  PRIMARY KEY (project_id, user_id)
);
CREATE INDEX IF NOT EXISTS project_members_user ON project_members (user_id);
CREATE TABLE IF NOT EXISTS project_invites (
  id text PRIMARY KEY,
  project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  email text NOT NULL,
  role text NOT NULL,
  token_hash text NOT NULL UNIQUE,
  invited_by text NOT NULL,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS project_invites_project ON project_invites (project_id);
CREATE TABLE IF NOT EXISTS scheduled_sends (
  id text PRIMARY KEY,
  project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  mode text NOT NULL,
  channel text NOT NULL,
  request jsonb NOT NULL,
  send_at timestamptz NOT NULL,
  status text NOT NULL,
  summary text NOT NULL,
  recipients jsonb NOT NULL,
  message_id text,
  error text,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS scheduled_sends_due ON scheduled_sends (send_at) WHERE status IN ('pending', 'sending');
CREATE INDEX IF NOT EXISTS scheduled_sends_project ON scheduled_sends (project_id, mode, send_at);
CREATE TABLE IF NOT EXISTS templates (
  id text PRIMARY KEY,
  project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  alias text NOT NULL,
  name text NOT NULL,
  channel text NOT NULL,
  subject text,
  html text,
  text text,
  body text,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  UNIQUE (project_id, alias)
);
ALTER TABLE templates ADD COLUMN IF NOT EXISTS design jsonb;
CREATE TABLE IF NOT EXISTS idempotency_keys (
  project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  key text NOT NULL,
  fingerprint text NOT NULL,
  response jsonb,
  expires_at timestamptz NOT NULL,
  PRIMARY KEY (project_id, key)
);
CREATE TABLE IF NOT EXISTS webhook_attempts (
  id text PRIMARY KEY,
  project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  event_id text NOT NULL,
  event_type text NOT NULL,
  recipient text NOT NULL,
  url text NOT NULL,
  attempt integer NOT NULL,
  max_attempts integer NOT NULL,
  trigger text NOT NULL,
  ok boolean NOT NULL,
  status_code integer,
  error text,
  response_body text,
  duration_ms integer NOT NULL,
  will_retry boolean NOT NULL,
  created_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS webhook_attempts_project_created ON webhook_attempts (project_id, created_at DESC);
ALTER TABLE webhook_attempts ADD COLUMN IF NOT EXISTS endpoint_id text;
CREATE TABLE IF NOT EXISTS webhook_endpoints (
  id text PRIMARY KEY,
  project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  url text NOT NULL,
  secret text NOT NULL,
  description text,
  events jsonb,
  mode text,
  enabled boolean NOT NULL,
  created_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS webhook_endpoints_project ON webhook_endpoints (project_id, created_at);
CREATE TABLE IF NOT EXISTS inbound_emails (
  id text PRIMARY KEY,
  project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  body jsonb NOT NULL,
  created_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS inbound_emails_project_created ON inbound_emails (project_id, created_at DESC);
CREATE TABLE IF NOT EXISTS audit_log (
  id text PRIMARY KEY,
  project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  actor jsonb NOT NULL,
  action text NOT NULL,
  params jsonb,
  details jsonb,
  ip text,
  mode text NOT NULL,
  created_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS audit_log_project_created ON audit_log (project_id, created_at DESC);
CREATE TABLE IF NOT EXISTS api_requests (
  id text PRIMARY KEY,
  project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  key_id text NOT NULL,
  key_name text NOT NULL,
  mode text NOT NULL,
  method text NOT NULL,
  path text NOT NULL,
  status integer NOT NULL,
  duration_ms integer NOT NULL,
  ip text,
  error text,
  created_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS api_requests_project_created ON api_requests (project_id, created_at DESC);
CREATE TABLE IF NOT EXISTS status_samples (
  at timestamptz PRIMARY KEY,
  checks jsonb NOT NULL
);
CREATE TABLE IF NOT EXISTS incidents (
  id text PRIMARY KEY,
  body jsonb NOT NULL,
  status text NOT NULL,
  created_at timestamptz NOT NULL,
  resolved_at timestamptz
);
CREATE TABLE IF NOT EXISTS smtp_attempts (
  key text PRIMARY KEY,
  count integer NOT NULL,
  expires_at timestamptz NOT NULL
);
