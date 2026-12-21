-- ACI Migration 0005: Self-Improvement Repair Operations, Patch Storage & Incremental Source Cache
--
-- Additive, idempotent migration extending 0004 without altering 0001-0003 tables:
--   1. improvement_file_cache: incremental SHA-keyed analysis cache
--   2. improvement_code_patches: full validated patch artifacts (with SHA-256 + base commit SHA)
--   3. Expands improvement_tasks.task_type CHECK constraint to include 'learn'
--      using PRAGMA defer_foreign_keys = ON (safe for Cloudflare D1 & SQLite).

CREATE TABLE IF NOT EXISTS improvement_file_cache (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  repo_name TEXT NOT NULL,
  branch_name TEXT NOT NULL,
  file_path TEXT NOT NULL,
  blob_sha TEXT NOT NULL,
  commit_sha TEXT,
  size_bytes INTEGER NOT NULL DEFAULT 0 CHECK (size_bytes >= 0),
  line_count INTEGER NOT NULL DEFAULT 0 CHECK (line_count >= 0),
  findings_json TEXT NOT NULL DEFAULT '[]',
  analyzed_at INTEGER NOT NULL,
  FOREIGN KEY (owner_id) REFERENCES aci_owners(id) ON DELETE CASCADE,
  UNIQUE (owner_id, repo_name, branch_name, file_path)
);

CREATE TABLE IF NOT EXISTS improvement_code_patches (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  code_change_id TEXT NOT NULL,
  proposal_id TEXT NOT NULL,
  file_path TEXT NOT NULL,
  from_path TEXT,
  action TEXT NOT NULL CHECK (action IN ('create', 'update', 'delete', 'rename')),
  base_commit_sha TEXT,
  content TEXT,
  content_sha256 TEXT,
  byte_size INTEGER NOT NULL DEFAULT 0 CHECK (byte_size >= 0),
  created_at INTEGER NOT NULL,
  FOREIGN KEY (owner_id) REFERENCES aci_owners(id) ON DELETE CASCADE,
  FOREIGN KEY (code_change_id) REFERENCES improvement_code_changes(id) ON DELETE CASCADE,
  FOREIGN KEY (proposal_id) REFERENCES improvement_proposals(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_improvement_file_cache_lookup
  ON improvement_file_cache(owner_id, repo_name, branch_name, blob_sha);
CREATE INDEX IF NOT EXISTS idx_improvement_code_patches_change
  ON improvement_code_patches(code_change_id);
CREATE INDEX IF NOT EXISTS idx_improvement_code_patches_proposal
  ON improvement_code_patches(proposal_id, created_at DESC);

-- Rebuild improvement_tasks so task_type permits 'learn' in addition to existing 6 stages.
PRAGMA defer_foreign_keys = ON;

CREATE TABLE IF NOT EXISTS improvement_tasks_new (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  mission_id TEXT NOT NULL,
  proposal_id TEXT NOT NULL,
  task_type TEXT NOT NULL CHECK (
    task_type IN ('analyze', 'plan', 'generate_code', 'submit_pr', 'verify', 'repair', 'learn')
  ),
  status TEXT NOT NULL CHECK (
    status IN (
      'queued',
      'running',
      'paused',
      'awaiting_approval',
      'retry_scheduled',
      'completed',
      'failed_exhausted',
      'cancelled'
    )
  ),
  priority INTEGER NOT NULL DEFAULT 50 CHECK (priority >= 0 AND priority <= 100),
  depends_on_json TEXT NOT NULL DEFAULT '[]',
  target_files_json TEXT NOT NULL DEFAULT '[]',
  branch_name TEXT,
  pr_number INTEGER,
  pr_url TEXT,
  attempt_count INTEGER NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  max_attempts INTEGER NOT NULL DEFAULT 3 CHECK (max_attempts >= 1 AND max_attempts <= 6),
  lease_owner TEXT,
  locked_until INTEGER,
  checkpoint_json TEXT,
  next_retry_at INTEGER,
  last_error TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  completed_at INTEGER,
  FOREIGN KEY (owner_id) REFERENCES aci_owners(id) ON DELETE CASCADE,
  FOREIGN KEY (mission_id) REFERENCES improvement_missions(id) ON DELETE CASCADE,
  FOREIGN KEY (proposal_id) REFERENCES improvement_proposals(id) ON DELETE CASCADE
);

INSERT OR IGNORE INTO improvement_tasks_new (
  id, owner_id, mission_id, proposal_id, task_type, status, priority,
  depends_on_json, target_files_json, branch_name, pr_number, pr_url,
  attempt_count, max_attempts, lease_owner, locked_until, checkpoint_json,
  next_retry_at, last_error, created_at, updated_at, completed_at
)
SELECT
  id, owner_id, mission_id, proposal_id, task_type, status, priority,
  depends_on_json, target_files_json, branch_name, pr_number, pr_url,
  attempt_count, max_attempts, lease_owner, locked_until, checkpoint_json,
  next_retry_at, last_error, created_at, updated_at, completed_at
FROM improvement_tasks;

DROP TABLE improvement_tasks;
ALTER TABLE improvement_tasks_new RENAME TO improvement_tasks;

CREATE INDEX IF NOT EXISTS idx_improvement_tasks_mission_status
  ON improvement_tasks(owner_id, mission_id, status, priority DESC);
CREATE INDEX IF NOT EXISTS idx_improvement_tasks_proposal
  ON improvement_tasks(proposal_id);
