-- Additive migration 0019: Composio Connector Catalogue, Sync Runs, Connected Accounts & Execution Audit.
-- Strictly preserves all existing tables and Google Drive slot records.
-- Catalogue synchronization NEVER inserts into composio_connected_accounts.

CREATE TABLE IF NOT EXISTS composio_toolkits (
  slug TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  logo_url TEXT,
  categories_json TEXT NOT NULL DEFAULT '[]',
  auth_schemes_json TEXT NOT NULL DEFAULT '[]',
  version TEXT,
  is_deprecated INTEGER NOT NULL DEFAULT 0,
  no_auth INTEGER NOT NULL DEFAULT 0,
  tools_count INTEGER NOT NULL DEFAULT 0,
  raw_metadata_json TEXT NOT NULL DEFAULT '{}',
  content_hash TEXT NOT NULL,
  synced_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_composio_toolkits_name
  ON composio_toolkits(name COLLATE NOCASE);
CREATE INDEX IF NOT EXISTS idx_composio_toolkits_deprecated
  ON composio_toolkits(is_deprecated, tools_count DESC);

CREATE TABLE IF NOT EXISTS composio_tools (
  slug TEXT PRIMARY KEY,
  toolkit_slug TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  input_schema_json TEXT NOT NULL DEFAULT '{}',
  output_schema_json TEXT,
  required_params_json TEXT NOT NULL DEFAULT '[]',
  optional_params_json TEXT NOT NULL DEFAULT '[]',
  auth_required INTEGER NOT NULL DEFAULT 1,
  is_deprecated INTEGER NOT NULL DEFAULT 0,
  version TEXT,
  tags_json TEXT NOT NULL DEFAULT '[]',
  risk_level TEXT NOT NULL DEFAULT 'write'
    CHECK (risk_level IN ('read_only', 'write', 'destructive', 'financial_or_external_send')),
  raw_metadata_json TEXT NOT NULL DEFAULT '{}',
  content_hash TEXT NOT NULL,
  synced_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (toolkit_slug) REFERENCES composio_toolkits(slug) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_composio_tools_toolkit
  ON composio_tools(toolkit_slug, is_deprecated, slug);
CREATE INDEX IF NOT EXISTS idx_composio_tools_name
  ON composio_tools(name COLLATE NOCASE);
CREATE INDEX IF NOT EXISTS idx_composio_tools_risk
  ON composio_tools(risk_level, toolkit_slug);

CREATE TABLE IF NOT EXISTS composio_sync_runs (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  scope TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('running', 'complete', 'partial', 'failed')),
  next_cursor TEXT,
  toolkits_discovered INTEGER NOT NULL DEFAULT 0,
  toolkits_stored INTEGER NOT NULL DEFAULT 0,
  toolkits_updated INTEGER NOT NULL DEFAULT 0,
  actions_discovered INTEGER NOT NULL DEFAULT 0,
  actions_stored INTEGER NOT NULL DEFAULT 0,
  actions_updated INTEGER NOT NULL DEFAULT 0,
  actions_skipped INTEGER NOT NULL DEFAULT 0,
  pages_processed INTEGER NOT NULL DEFAULT 0,
  error_count INTEGER NOT NULL DEFAULT 0,
  errors_json TEXT NOT NULL DEFAULT '[]',
  started_at TEXT NOT NULL,
  finished_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_composio_sync_runs_owner
  ON composio_sync_runs(owner_id, started_at DESC);

CREATE TABLE IF NOT EXISTS composio_connected_accounts (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  toolkit_slug TEXT NOT NULL,
  composio_account_id TEXT,
  auth_config_id TEXT,
  display_label TEXT NOT NULL DEFAULT '',
  auth_scheme TEXT,
  status TEXT NOT NULL CHECK (
    status IN (
      'not_connected',
      'pending_auth',
      'connected',
      'insufficient_permission',
      'expired',
      'revoked',
      'disabled'
    )
  ),
  scopes_json TEXT NOT NULL DEFAULT '[]',
  metadata_json TEXT NOT NULL DEFAULT '{}',
  last_verified_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(owner_id, composio_account_id)
);

CREATE INDEX IF NOT EXISTS idx_composio_accounts_owner_toolkit
  ON composio_connected_accounts(owner_id, toolkit_slug, status);

CREATE TABLE IF NOT EXISTS composio_execution_audit (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  tool_slug TEXT NOT NULL,
  toolkit_slug TEXT NOT NULL,
  connected_account_id TEXT,
  risk_level TEXT NOT NULL,
  approval_required INTEGER NOT NULL DEFAULT 0,
  approval_granted INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL CHECK (
    status IN (
      'ok',
      'blocked_approval',
      'blocked_auth',
      'blocked_ownership',
      'validation_error',
      'error'
    )
  ),
  request_summary_json TEXT NOT NULL DEFAULT '{}',
  response_summary_json TEXT,
  error_code TEXT,
  error_message TEXT,
  duration_ms INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_composio_audit_owner_time
  ON composio_execution_audit(owner_id, created_at DESC);
