-- Persist one Composio Tool Router session per authenticated ACI owner.
-- Session identifiers are not credentials; the Composio API key remains server-side.
CREATE TABLE IF NOT EXISTS composio_sessions (
  owner_id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_composio_sessions_updated_at
  ON composio_sessions(updated_at);
