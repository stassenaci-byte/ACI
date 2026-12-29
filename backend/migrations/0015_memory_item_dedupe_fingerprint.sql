-- Migration 0015: Additive duplicate-memory prevention fingerprint
-- Preserves all existing rows, owner isolation, archived history, verification status,
-- quarantine protections, and knowledge_versions revision history.

ALTER TABLE memory_items ADD COLUMN content_fingerprint TEXT;

CREATE INDEX IF NOT EXISTS idx_memory_items_owner_fingerprint
  ON memory_items(owner_id, content_fingerprint)
  WHERE content_fingerprint IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_memory_items_owner_active_fingerprint
  ON memory_items(owner_id, content_fingerprint)
  WHERE archived_at IS NULL AND content_fingerprint IS NOT NULL;
