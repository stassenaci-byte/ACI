-- 0014_microworker_mcp.sql
-- Additive, idempotent schema for extensible MCP server discovery cache,
-- deterministic owner action confirmation tokens, and safe secret-free activity log.

CREATE TABLE IF NOT EXISTS mcp_server_connections (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  server_key TEXT NOT NULL,
  endpoint_url TEXT NOT NULL,
  last_health_status TEXT NOT NULL DEFAULT 'unconfigured',
  negotiated_protocol_version TEXT,
  server_name TEXT,
  server_version TEXT,
  discovered_tools_json TEXT NOT NULL DEFAULT '[]',
  last_synced_at INTEGER,
  last_error TEXT,
  updated_at INTEGER NOT NULL,
  UNIQUE(owner_id, server_key)
);

CREATE TABLE IF NOT EXISTS mcp_action_confirmations (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  server_key TEXT NOT NULL,
  tool_name TEXT NOT NULL,
  action_digest TEXT NOT NULL,
  preview_summary TEXT NOT NULL,
  approved_total_minor INTEGER,
  currency TEXT,
  spends_money INTEGER NOT NULL DEFAULT 0,
  irreversible INTEGER NOT NULL DEFAULT 0,
  requires_second_confirmation INTEGER NOT NULL DEFAULT 0,
  required_scope TEXT NOT NULL DEFAULT 'Tasks',
  payload_json TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  confirmed_at INTEGER,
  consumed_at INTEGER
);

CREATE INDEX IF NOT EXISTS idx_mcp_confirmations_owner_status
  ON mcp_action_confirmations (owner_id, status, expires_at DESC);

CREATE TABLE IF NOT EXISTS mcp_activity_log (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  server_key TEXT NOT NULL,
  tool_name TEXT NOT NULL,
  category TEXT NOT NULL,
  idempotency_key TEXT,
  status TEXT NOT NULL,
  safe_summary TEXT NOT NULL,
  error_code TEXT,
  duration_ms INTEGER,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_mcp_activity_owner_created
  ON mcp_activity_log (owner_id, created_at DESC);
