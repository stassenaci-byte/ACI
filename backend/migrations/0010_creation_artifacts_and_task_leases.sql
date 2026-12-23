-- Additive migration 0010: real creation artifact storage, task execution leases, and publication log.
-- Preserves all historical migrations (0001-0009) without altering existing tables.

CREATE TABLE IF NOT EXISTS creation_artifacts (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES aci_owners(id) ON DELETE CASCADE,
  creation_id TEXT NOT NULL REFERENCES creations(id) ON DELETE CASCADE,
  version_number INTEGER NOT NULL DEFAULT 1,
  artifact_format TEXT NOT NULL,
  filename TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  content_base64 TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  sha256_hex TEXT NOT NULL,
  generator_kind TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_creation_artifacts_creation
  ON creation_artifacts(owner_id, creation_id, version_number DESC);

CREATE TABLE IF NOT EXISTS aci_task_leases (
  task_id TEXT PRIMARY KEY REFERENCES aci_tasks(id) ON DELETE CASCADE,
  owner_id TEXT NOT NULL REFERENCES aci_owners(id) ON DELETE CASCADE,
  lease_owner TEXT NOT NULL,
  leased_until INTEGER NOT NULL,
  attempt INTEGER NOT NULL DEFAULT 1,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_aci_task_leases_expiry
  ON aci_task_leases(owner_id, leased_until);

CREATE TABLE IF NOT EXISTS creation_publications (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES aci_owners(id) ON DELETE CASCADE,
  creation_id TEXT NOT NULL REFERENCES creations(id) ON DELETE CASCADE,
  target_type TEXT NOT NULL,
  target_ref TEXT NOT NULL,
  drive_slot_index INTEGER,
  remote_file_id TEXT,
  remote_url TEXT,
  status TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_creation_publications_creation
  ON creation_publications(owner_id, creation_id, created_at DESC);
