-- ACI Migration 0004: Autonomous Self-Improvement Engine
-- Idempotent, owner-scoped, zero-cost D1 schema covering:
--   repository intelligence, capability inventory, missions, proposals (deduplicated),
--   tasks with leases/conflict detection, isolated code changes, test runs,
--   bounded repair attempts, owner approvals, honest metrics, learning memory,
--   and tamper-evident hash-chained audit events.
--
-- SAFETY: This migration creates ONLY new tables/indexes and never modifies or drops
-- existing 0001-0003 tables or data. Do NOT apply to production without owner approval.

CREATE TABLE IF NOT EXISTS improvement_repo_snapshots (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  repo_name TEXT NOT NULL,
  branch_name TEXT NOT NULL,
  commit_sha TEXT,
  file_count INTEGER NOT NULL DEFAULT 0 CHECK (file_count >= 0),
  inventory_json TEXT NOT NULL,
  capabilities_json TEXT NOT NULL,
  health_summary_json TEXT NOT NULL,
  source_mode TEXT NOT NULL CHECK (source_mode IN ('github', 'snapshot', 'local_manifest')),
  analyzed_at INTEGER NOT NULL,
  FOREIGN KEY (owner_id) REFERENCES aci_owners(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS improvement_capabilities (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  capability_key TEXT NOT NULL,
  domain TEXT NOT NULL,
  name TEXT NOT NULL,
  status TEXT NOT NULL CHECK (
    status IN ('planned', 'implemented', 'tested', 'verified_operational', 'blocked')
  ),
  evidence_json TEXT NOT NULL DEFAULT '{}',
  notes TEXT,
  last_verified_at INTEGER,
  updated_at INTEGER NOT NULL,
  FOREIGN KEY (owner_id) REFERENCES aci_owners(id) ON DELETE CASCADE,
  UNIQUE (owner_id, capability_key)
);

CREATE TABLE IF NOT EXISTS improvement_missions (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  title TEXT NOT NULL,
  objective TEXT NOT NULL,
  status TEXT NOT NULL CHECK (
    status IN ('active', 'paused', 'completed', 'failed', 'awaiting_approval')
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

CREATE TABLE IF NOT EXISTS improvement_proposals (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  mission_id TEXT,
  fingerprint TEXT NOT NULL,
  title TEXT NOT NULL,
  category TEXT NOT NULL CHECK (
    category IN (
      'bug',
      'security',
      'performance',
      'reliability',
      'ux',
      'architecture',
      'integration',
      'dependency',
      'missing_capability',
      'simplification',
      'testing',
      'documentation'
    )
  ),
  severity TEXT NOT NULL CHECK (severity IN ('low', 'medium', 'high', 'critical')),
  problem_description TEXT NOT NULL,
  evidence_json TEXT NOT NULL DEFAULT '[]',
  proposed_solution TEXT NOT NULL,
  expected_benefits TEXT NOT NULL,
  risk_level TEXT NOT NULL CHECK (risk_level IN ('low', 'medium', 'high', 'critical')),
  risk_assessment TEXT NOT NULL,
  dependencies_json TEXT NOT NULL DEFAULT '[]',
  effort_estimate TEXT NOT NULL,
  acceptance_criteria TEXT NOT NULL,
  verification_method TEXT NOT NULL,
  priority_score INTEGER NOT NULL DEFAULT 50 CHECK (priority_score >= 0 AND priority_score <= 100),
  impact_score INTEGER NOT NULL DEFAULT 50 CHECK (impact_score >= 0 AND impact_score <= 100),
  target_files_json TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL CHECK (
    status IN (
      'discovered',
      'planned',
      'awaiting_approval',
      'approved',
      'in_progress',
      'testing',
      'repairing',
      'pr_opened',
      'verified',
      'rejected',
      'failed',
      'blocked'
    )
  ),
  requires_owner_approval INTEGER NOT NULL DEFAULT 1 CHECK (requires_owner_approval IN (0, 1)),
  plan_json TEXT,
  source_ref TEXT,
  occurrence_count INTEGER NOT NULL DEFAULT 1 CHECK (occurrence_count >= 1),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  FOREIGN KEY (owner_id) REFERENCES aci_owners(id) ON DELETE CASCADE,
  FOREIGN KEY (mission_id) REFERENCES improvement_missions(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS improvement_tasks (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  mission_id TEXT NOT NULL,
  proposal_id TEXT NOT NULL,
  task_type TEXT NOT NULL CHECK (
    task_type IN ('analyze', 'plan', 'generate_code', 'submit_pr', 'verify', 'repair')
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

CREATE TABLE IF NOT EXISTS improvement_code_changes (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  proposal_id TEXT NOT NULL,
  task_id TEXT,
  branch_name TEXT NOT NULL,
  base_branch TEXT NOT NULL,
  commit_sha TEXT,
  pr_number INTEGER,
  pr_url TEXT,
  diff_summary TEXT NOT NULL,
  files_json TEXT NOT NULL,
  safety_check_status TEXT NOT NULL CHECK (safety_check_status IN ('passed', 'flagged', 'blocked')),
  safety_findings_json TEXT NOT NULL DEFAULT '[]',
  generated_by_provider TEXT NOT NULL,
  generated_by_model TEXT,
  created_at INTEGER NOT NULL,
  FOREIGN KEY (owner_id) REFERENCES aci_owners(id) ON DELETE CASCADE,
  FOREIGN KEY (proposal_id) REFERENCES improvement_proposals(id) ON DELETE CASCADE,
  FOREIGN KEY (task_id) REFERENCES improvement_tasks(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS improvement_test_runs (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  proposal_id TEXT NOT NULL,
  task_id TEXT,
  code_change_id TEXT,
  suite_name TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('passed', 'failed', 'blocked', 'error')),
  passed_count INTEGER NOT NULL DEFAULT 0 CHECK (passed_count >= 0),
  failed_count INTEGER NOT NULL DEFAULT 0 CHECK (failed_count >= 0),
  skipped_count INTEGER NOT NULL DEFAULT 0 CHECK (skipped_count >= 0),
  duration_ms INTEGER NOT NULL DEFAULT 0 CHECK (duration_ms >= 0),
  root_cause_summary TEXT,
  failure_output_excerpt TEXT,
  triggered_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  FOREIGN KEY (owner_id) REFERENCES aci_owners(id) ON DELETE CASCADE,
  FOREIGN KEY (proposal_id) REFERENCES improvement_proposals(id) ON DELETE CASCADE,
  FOREIGN KEY (task_id) REFERENCES improvement_tasks(id) ON DELETE SET NULL,
  FOREIGN KEY (code_change_id) REFERENCES improvement_code_changes(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS improvement_repair_attempts (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  proposal_id TEXT NOT NULL,
  task_id TEXT,
  test_run_id TEXT,
  attempt_number INTEGER NOT NULL CHECK (attempt_number >= 1),
  diagnosis TEXT NOT NULL,
  proposed_fix TEXT NOT NULL,
  code_change_id TEXT,
  outcome TEXT NOT NULL CHECK (outcome IN ('succeeded', 'failed', 'stopped_limit', 'blocked_policy')),
  created_at INTEGER NOT NULL,
  FOREIGN KEY (owner_id) REFERENCES aci_owners(id) ON DELETE CASCADE,
  FOREIGN KEY (proposal_id) REFERENCES improvement_proposals(id) ON DELETE CASCADE,
  FOREIGN KEY (task_id) REFERENCES improvement_tasks(id) ON DELETE SET NULL,
  FOREIGN KEY (test_run_id) REFERENCES improvement_test_runs(id) ON DELETE SET NULL,
  FOREIGN KEY (code_change_id) REFERENCES improvement_code_changes(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS improvement_approvals (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  proposal_id TEXT NOT NULL,
  action_type TEXT NOT NULL,
  decision TEXT NOT NULL CHECK (decision IN ('approved', 'rejected', 'request_changes', 'paused', 'resumed')),
  owner_note TEXT,
  decided_by_owner_id TEXT NOT NULL,
  evidence_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  FOREIGN KEY (owner_id) REFERENCES aci_owners(id) ON DELETE CASCADE,
  FOREIGN KEY (proposal_id) REFERENCES improvement_proposals(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS improvement_metrics_snapshots (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  computed_at INTEGER NOT NULL,
  capabilities_planned INTEGER NOT NULL DEFAULT 0,
  capabilities_implemented INTEGER NOT NULL DEFAULT 0,
  capabilities_tested INTEGER NOT NULL DEFAULT 0,
  capabilities_verified INTEGER NOT NULL DEFAULT 0,
  capabilities_blocked INTEGER NOT NULL DEFAULT 0,
  defects_detected INTEGER NOT NULL DEFAULT 0,
  defects_fixed INTEGER NOT NULL DEFAULT 0,
  test_success_rate REAL NOT NULL DEFAULT 0,
  improvement_success_rate REAL NOT NULL DEFAULT 0,
  regression_rate REAL NOT NULL DEFAULT 0,
  avg_detect_to_repair_ms INTEGER NOT NULL DEFAULT 0,
  api_reliability_rate REAL NOT NULL DEFAULT 0,
  backlog_count INTEGER NOT NULL DEFAULT 0,
  autonomous_completion_rate REAL NOT NULL DEFAULT 0,
  implementation_coverage_pct REAL NOT NULL DEFAULT 0,
  verified_operational_pct REAL NOT NULL DEFAULT 0,
  resource_usage_json TEXT NOT NULL DEFAULT '{}',
  notes TEXT,
  FOREIGN KEY (owner_id) REFERENCES aci_owners(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS improvement_learning_records (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  proposal_id TEXT,
  record_type TEXT NOT NULL CHECK (
    record_type IN ('success', 'failure', 'rejection', 'lesson', 'benchmark', 'root_cause')
  ),
  title TEXT NOT NULL,
  summary TEXT NOT NULL,
  tags_json TEXT NOT NULL DEFAULT '[]',
  evidence_json TEXT NOT NULL DEFAULT '{}',
  source_ref TEXT,
  version_ref TEXT,
  confidence REAL NOT NULL DEFAULT 0.5 CHECK (confidence >= 0 AND confidence <= 1),
  created_at INTEGER NOT NULL,
  FOREIGN KEY (owner_id) REFERENCES aci_owners(id) ON DELETE CASCADE,
  FOREIGN KEY (proposal_id) REFERENCES improvement_proposals(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS improvement_audit_events (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  actor TEXT NOT NULL CHECK (actor IN ('owner', 'engine', 'github', 'scheduler')),
  entity_type TEXT NOT NULL,
  entity_id TEXT,
  severity TEXT NOT NULL CHECK (severity IN ('info', 'warning', 'error', 'critical')),
  summary TEXT NOT NULL,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  prev_event_hash TEXT NOT NULL,
  event_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  FOREIGN KEY (owner_id) REFERENCES aci_owners(id) ON DELETE CASCADE
);

-- Indexes & deduplication constraints
CREATE UNIQUE INDEX IF NOT EXISTS idx_improvement_proposals_owner_fingerprint
  ON improvement_proposals(owner_id, fingerprint);
CREATE INDEX IF NOT EXISTS idx_improvement_repo_snapshots_owner
  ON improvement_repo_snapshots(owner_id, analyzed_at DESC);
CREATE INDEX IF NOT EXISTS idx_improvement_capabilities_owner_status
  ON improvement_capabilities(owner_id, status);
CREATE INDEX IF NOT EXISTS idx_improvement_missions_owner_status
  ON improvement_missions(owner_id, status, priority DESC);
CREATE INDEX IF NOT EXISTS idx_improvement_proposals_owner_status
  ON improvement_proposals(owner_id, status, priority_score DESC);
CREATE INDEX IF NOT EXISTS idx_improvement_tasks_mission_status
  ON improvement_tasks(owner_id, mission_id, status, priority DESC);
CREATE INDEX IF NOT EXISTS idx_improvement_tasks_proposal
  ON improvement_tasks(proposal_id);
CREATE INDEX IF NOT EXISTS idx_improvement_code_changes_proposal
  ON improvement_code_changes(proposal_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_improvement_test_runs_proposal
  ON improvement_test_runs(proposal_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_improvement_repair_attempts_proposal
  ON improvement_repair_attempts(proposal_id, attempt_number DESC);
CREATE INDEX IF NOT EXISTS idx_improvement_approvals_proposal
  ON improvement_approvals(proposal_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_improvement_metrics_owner_time
  ON improvement_metrics_snapshots(owner_id, computed_at DESC);
CREATE INDEX IF NOT EXISTS idx_improvement_learning_owner_type
  ON improvement_learning_records(owner_id, record_type, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_improvement_audit_owner_time
  ON improvement_audit_events(owner_id, created_at ASC);
