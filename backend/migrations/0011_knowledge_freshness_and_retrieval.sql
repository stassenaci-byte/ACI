-- ACI Cloudflare D1 Migration 0011: Knowledge freshness, immutable versions, and retrieval audit logs.
-- Strictly additive: preserves all existing memory rows and adds nullable freshness metadata.

ALTER TABLE memory_items ADD COLUMN source_url TEXT;
ALTER TABLE memory_items ADD COLUMN freshness_status TEXT NOT NULL DEFAULT 'unverified'
  CHECK (freshness_status IN (
    'current_verified',
    'valid_older',
    'potentially_outdated',
    'unverified',
    'superseded',
    'contradicted'
  ));
ALTER TABLE memory_items ADD COLUMN published_at INTEGER;
ALTER TABLE memory_items ADD COLUMN retrieved_at INTEGER;
ALTER TABLE memory_items ADD COLUMN last_verified_at INTEGER;
ALTER TABLE memory_items ADD COLUMN expires_at INTEGER;
ALTER TABLE memory_items ADD COLUMN superseded_by_id TEXT REFERENCES memory_items(id) ON DELETE SET NULL;
ALTER TABLE memory_items ADD COLUMN revision_number INTEGER NOT NULL DEFAULT 1 CHECK (revision_number >= 1);
ALTER TABLE memory_items ADD COLUMN last_refresh_error TEXT;

CREATE INDEX IF NOT EXISTS idx_memory_items_owner_source_url
  ON memory_items(owner_id, source_url);
CREATE INDEX IF NOT EXISTS idx_memory_items_owner_freshness
  ON memory_items(owner_id, freshness_status, expires_at);
CREATE INDEX IF NOT EXISTS idx_memory_items_superseded_by
  ON memory_items(superseded_by_id);

CREATE TABLE IF NOT EXISTS knowledge_versions (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES aci_owners(id) ON DELETE CASCADE,
  memory_item_id TEXT NOT NULL REFERENCES memory_items(id) ON DELETE CASCADE,
  revision_number INTEGER NOT NULL CHECK (revision_number >= 1),
  title TEXT NOT NULL,
  content TEXT NOT NULL,
  source_type TEXT NOT NULL,
  source_ref TEXT,
  source_url TEXT,
  confidence INTEGER NOT NULL CHECK (confidence BETWEEN 0 AND 100),
  verification_status TEXT NOT NULL CHECK (
    verification_status IN ('unverified','corroborated','verified','disputed','deprecated')
  ),
  freshness_status TEXT NOT NULL CHECK (
    freshness_status IN (
      'current_verified','valid_older','potentially_outdated',
      'unverified','superseded','contradicted'
    )
  ),
  published_at INTEGER,
  retrieved_at INTEGER,
  last_verified_at INTEGER,
  expires_at INTEGER,
  change_reason TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  UNIQUE(owner_id, memory_item_id, revision_number)
);

CREATE INDEX IF NOT EXISTS idx_knowledge_versions_owner_item_revision
  ON knowledge_versions(owner_id, memory_item_id, revision_number DESC);
CREATE INDEX IF NOT EXISTS idx_knowledge_versions_owner_created
  ON knowledge_versions(owner_id, created_at DESC);

CREATE TABLE IF NOT EXISTS knowledge_retrieval_logs (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES aci_owners(id) ON DELETE CASCADE,
  query TEXT NOT NULL,
  source_id TEXT NOT NULL,
  source_url TEXT,
  status TEXT NOT NULL CHECK (
    status IN ('succeeded','empty','failed','blocked_injection')
  ),
  result_count INTEGER NOT NULL DEFAULT 0 CHECK (result_count >= 0),
  http_status INTEGER,
  error_message TEXT,
  latency_ms INTEGER NOT NULL DEFAULT 0 CHECK (latency_ms >= 0),
  retrieved_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_knowledge_retrieval_logs_owner_time
  ON knowledge_retrieval_logs(owner_id, retrieved_at DESC);
CREATE INDEX IF NOT EXISTS idx_knowledge_retrieval_logs_owner_status
  ON knowledge_retrieval_logs(owner_id, status, retrieved_at DESC);
