-- Private generated APK delivery. Chunks stay owner-scoped in D1 and are never exposed through GitHub artifacts.
CREATE TABLE IF NOT EXISTS creation_build_artifacts (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES aci_owners(id) ON DELETE CASCADE,
  creation_id TEXT NOT NULL REFERENCES creations(id) ON DELETE CASCADE,
  version_number INTEGER NOT NULL DEFAULT 1,
  filename TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  sha256_hex TEXT NOT NULL,
  package_id TEXT NOT NULL,
  chunk_count INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'verified',
  created_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_creation_build_artifacts_creation
  ON creation_build_artifacts(owner_id, creation_id, version_number);
CREATE TABLE IF NOT EXISTS creation_build_artifact_chunks (
  artifact_id TEXT NOT NULL REFERENCES creation_build_artifacts(id) ON DELETE CASCADE,
  chunk_index INTEGER NOT NULL,
  content_base64 TEXT NOT NULL,
  PRIMARY KEY (artifact_id, chunk_index)
);
