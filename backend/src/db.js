import pg from "pg";

const { Pool } = pg;

function connectionString() {
  return process.env.DATABASE_URL || process.env.POSTGRES_URL || "";
}

function sslConfig(urlValue) {
  const forced = String(process.env.DATABASE_SSL || "").toLowerCase();
  if (forced === "false" || forced === "0") return false;
  if (forced === "true" || forced === "1") return { rejectUnauthorized: false };

  try {
    const host = new URL(urlValue).hostname;
    if (host === "localhost" || host === "127.0.0.1" || host.endsWith(".internal")) return false;
  } catch {
    return false;
  }
  return { rejectUnauthorized: false };
}

const url = connectionString();

export const pool = new Pool({
  connectionString: url || undefined,
  ssl: url ? sslConfig(url) : undefined,
  max: Number(process.env.DB_POOL_MAX || 10),
  idleTimeoutMillis: Number(process.env.DB_IDLE_TIMEOUT_MS || 30000),
  connectionTimeoutMillis: Number(process.env.DB_CONNECT_TIMEOUT_MS || 15000)
});

pool.on("error", (error) => {
  console.error("Unexpected PostgreSQL pool error:", error);
});

export const schemaSql = `
CREATE TABLE IF NOT EXISTS users (
  id uuid PRIMARY KEY,
  email text NOT NULL UNIQUE,
  name text NOT NULL,
  picture text,
  google_tokens_encrypted text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS emails (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  gmail_message_id text NOT NULL,
  thread_id text,
  subject text NOT NULL,
  sender text NOT NULL,
  received_at timestamptz NOT NULL,
  snippet text NOT NULL DEFAULT '',
  body_preview text NOT NULL DEFAULT '',
  content_hash text NOT NULL,
  analysis_status text NOT NULL DEFAULT 'pending',
  analysis_result jsonb,
  analyzed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(user_id, gmail_message_id)
);

CREATE TABLE IF NOT EXISTS tasks (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  email_id uuid REFERENCES emails(id) ON DELETE SET NULL,
  source_type text NOT NULL DEFAULT 'gmail',
  title text NOT NULL,
  summary text NOT NULL DEFAULT '',
  category text NOT NULL DEFAULT 'other',
  deadline timestamptz,
  priority text NOT NULL DEFAULT 'medium',
  action_required boolean NOT NULL DEFAULT true,
  next_action text NOT NULL DEFAULT 'Review the source email.',
  confidence text NOT NULL DEFAULT 'medium',
  source_evidence text NOT NULL DEFAULT '',
  source_subject text NOT NULL DEFAULT '',
  source_sender text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'pending',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS tasks_user_email_unique
  ON tasks(user_id, email_id)
  WHERE email_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS tasks_user_status_deadline_idx
  ON tasks(user_id, status, deadline);
CREATE INDEX IF NOT EXISTS emails_user_received_idx
  ON emails(user_id, received_at DESC);

CREATE TABLE IF NOT EXISTS chats (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  message text NOT NULL,
  answer text NOT NULL,
  intent text,
  response_data jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS chats_user_created_idx ON chats(user_id, created_at);

CREATE TABLE IF NOT EXISTS app_sessions (
  token_hash text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS app_sessions_expiry_idx ON app_sessions(expires_at);

CREATE TABLE IF NOT EXISTS oauth_states (
  state_hash text PRIMARY KEY,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS oauth_states_expiry_idx ON oauth_states(expires_at);
`;

export async function initializeDatabase() {
  if (!url) {
    throw new Error(
      "DATABASE_URL is missing. Create a PostgreSQL database and add its connection string to backend/.env or the hosting environment variables."
    );
  }
  await pool.query(schemaSql);
  await pool.query("UPDATE tasks SET status = 'completed' WHERE status = 'done'");
  await pool.query("DELETE FROM app_sessions WHERE expires_at <= now()");
  await pool.query("DELETE FROM oauth_states WHERE expires_at <= now()");
}

export async function databaseHealth() {
  const result = await pool.query("SELECT now() AS now");
  return result.rows[0];
}

export async function closeDatabase() {
  await pool.end();
}
