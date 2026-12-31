-- Shared per-owner cognitive request windows; atomic UPSERT avoids isolate-local counters.
CREATE TABLE IF NOT EXISTS aci_cognitive_rate_limits (
  owner_id TEXT PRIMARY KEY NOT NULL REFERENCES aci_owners(id) ON DELETE CASCADE,
  window_started_at INTEGER NOT NULL,
  request_count INTEGER NOT NULL CHECK (request_count >= 1)
);

CREATE INDEX IF NOT EXISTS idx_aci_cognitive_rate_limits_window ON aci_cognitive_rate_limits(window_started_at);
