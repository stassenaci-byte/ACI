-- Add a stable fingerprint for memory duplicate prevention.
-- Existing rows remain valid with NULL fingerprints and are checked by application fallback.
ALTER TABLE memory_items ADD COLUMN memory_fingerprint TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_memory_items_owner_fingerprint_active
ON memory_items(owner_id, memory_fingerprint)
WHERE memory_fingerprint IS NOT NULL AND archived_at IS NULL;
