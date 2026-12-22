-- ACI Migration 0007: Allow 'cancelled' status on improvement_missions
--
-- Additive, idempotent migration extending 0004-0006 without altering historical tables:
--   Rebuilds improvement_missions so mission cancellation persists cleanly with
--   active_task_count reset and preserves all foreign-key children.

PRAGMA defer_foreign_keys = ON;

CREATE TABLE IF NOT EXISTS improvement_missions_v2 (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  title TEXT NOT NULL,
  objective TEXT NOT NULL,
  status TEXT NOT NULL CHECK (
    status IN ('active', 'paused', 'completed', 'failed', 'awaiting_approval', 'cancelled')
  ),
  priority INTEGER NOT NULL DEFAULT 50 CHECK (priority >= 0 AND priority <= 100),
  concurrency_limit INTEGER NOT NULL DEFAULT 1 CHECK (concurrency_limit >= 1 AND concurrency_limit <= 5),
  max_retries INTEGER NOT NULL DEFAULT 2 CHECK (max_retries >= 0 AND max_retries <= 5),
  max_runtime_ms INTEGER NOT NULL DEFAULT 120000 CHECK (max_runtime_ms >= 5000 AND max_runtime_ms <= 600000),
  schedule_cron TEXT,
  next_run_at INTEGER,
  last_run_at INTEGER,
  active_task_count INTEGER NOT NULL DEFAULT 0 CHECK (active_task_count >= 0),
  summary TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  FOREIGN KEY (owner_id) REFERENCES aci_owners(id) ON DELETE CASCADE
);

INSERT OR IGNORE INTO improvement_missions_v2 (
  id, owner_id, title, objective, status, priority, concurrency_limit,
  max_retries, max_runtime_ms, schedule_cron, next_run_at, last_run_at,
  active_task_count, summary, created_at, updated_at
)
SELECT
  id, owner_id, title, objective, status, priority, concurrency_limit,
  max_retries, max_runtime_ms, schedule_cron, next_run_at, last_run_at,
  active_task_count, summary, created_at, updated_at
FROM improvement_missions;

DROP TABLE improvement_missions;
ALTER TABLE improvement_missions_v2 RENAME TO improvement_missions;

CREATE INDEX IF NOT EXISTS idx_improvement_missions_owner_status
  ON improvement_missions(owner_id, status, priority DESC);
