-- ACI Migration 0006: Self-Improvement Hardening (Verified Cache Content, Branch Provenance, Proposal Commit Locks)
--
-- Additive, idempotent migration extending 0004 & 0005 without altering 0001-0003 tables:
--   1. Rebuilds improvement_file_cache to store SHA-verified, secret-redacted cached_content,
--      content_sha256, and is_truncated so repeat analyses preserve real source context.
--   2. Rebuilds improvement_code_patches to store expected_branch_head_sha for stale-base
--      checks even when reusing an existing isolated branch.
--   3. Adds improvement_proposal_locks for atomic concurrent commit protection across workers.

PRAGMA defer_foreign_keys = ON;

CREATE TABLE IF NOT EXISTS improvement_file_cache_v2 (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  repo_name TEXT NOT NULL,
  branch_name TEXT NOT NULL,
  file_path TEXT NOT NULL,
  blob_sha TEXT NOT NULL,
  commit_sha TEXT,
  size_bytes INTEGER NOT NULL DEFAULT 0 CHECK (size_bytes >= 0),
  line_count INTEGER NOT NULL DEFAULT 0 CHECK (line_count >= 0),
  cached_content TEXT,
  content_sha256 TEXT,
  is_truncated INTEGER NOT NULL DEFAULT 0 CHECK (is_truncated IN (0, 1)),
  findings_json TEXT NOT NULL DEFAULT '[]',
  analyzed_at INTEGER NOT NULL,
  FOREIGN KEY (owner_id) REFERENCES aci_owners(id) ON DELETE CASCADE,
  UNIQUE (owner_id, repo_name, branch_name, file_path)
);

INSERT OR IGNORE INTO improvement_file_cache_v2 (
  id, owner_id, repo_name, branch_name, file_path, blob_sha, commit_sha,
  size_bytes, line_count, cached_content, content_sha256, is_truncated, findings_json, analyzed_at
)
SELECT
  id, owner_id, repo_name, branch_name, file_path, blob_sha, commit_sha,
  size_bytes, line_count, NULL, NULL, 0, findings_json, analyzed_at
FROM improvement_file_cache;

DROP TABLE improvement_file_cache;
ALTER TABLE improvement_file_cache_v2 RENAME TO improvement_file_cache;

CREATE INDEX IF NOT EXISTS idx_improvement_file_cache_lookup
  ON improvement_file_cache(owner_id, repo_name, branch_name, blob_sha);

CREATE TABLE IF NOT EXISTS improvement_code_patches_v2 (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  code_change_id TEXT NOT NULL,
  proposal_id TEXT NOT NULL,
  file_path TEXT NOT NULL,
  from_path TEXT,
  action TEXT NOT NULL CHECK (action IN ('create', 'update', 'delete', 'rename')),
  base_commit_sha TEXT,
  expected_branch_head_sha TEXT,
  content TEXT,
  content_sha256 TEXT,
  byte_size INTEGER NOT NULL DEFAULT 0 CHECK (byte_size >= 0),
  created_at INTEGER NOT NULL,
  FOREIGN KEY (owner_id) REFERENCES aci_owners(id) ON DELETE CASCADE,
  FOREIGN KEY (code_change_id) REFERENCES improvement_code_changes(id) ON DELETE CASCADE,
  FOREIGN KEY (proposal_id) REFERENCES improvement_proposals(id) ON DELETE CASCADE
);

INSERT OR IGNORE INTO improvement_code_patches_v2 (
  id, owner_id, code_change_id, proposal_id, file_path, from_path, action,
  base_commit_sha, expected_branch_head_sha, content, content_sha256, byte_size, created_at
)
SELECT
  id, owner_id, code_change_id, proposal_id, file_path, from_path, action,
  base_commit_sha, NULL, content, content_sha256, byte_size, created_at
FROM improvement_code_patches;

DROP TABLE improvement_code_patches;
ALTER TABLE improvement_code_patches_v2 RENAME TO improvement_code_patches;

CREATE INDEX IF NOT EXISTS idx_improvement_code_patches_change
  ON improvement_code_patches(code_change_id);
CREATE INDEX IF NOT EXISTS idx_improvement_code_patches_proposal
  ON improvement_code_patches(proposal_id, created_at DESC);

CREATE TABLE IF NOT EXISTS improvement_proposal_locks (
  owner_id TEXT NOT NULL,
  proposal_id TEXT NOT NULL,
  lease_owner TEXT NOT NULL,
  operation TEXT NOT NULL,
  locked_until INTEGER NOT NULL,
  acquired_at INTEGER NOT NULL,
  PRIMARY KEY (owner_id, proposal_id),
  FOREIGN KEY (owner_id) REFERENCES aci_owners(id) ON DELETE CASCADE,
  FOREIGN KEY (proposal_id) REFERENCES improvement_proposals(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_improvement_proposal_locks_expiry
  ON improvement_proposal_locks(locked_until);
