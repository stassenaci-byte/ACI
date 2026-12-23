-- ACI Cloudflare D1 Migration 0009: Persistent Tasks, Integration Registry & Namibia-Aware Income Tracker
-- Strictly additive migration: never modifies existing tables/rows or drops anything.

-- 1. Persistent autonomous tasks with approval checkpoints, scheduling & retries
CREATE TABLE IF NOT EXISTS aci_tasks (
    id TEXT PRIMARY KEY,
    owner_id TEXT NOT NULL REFERENCES aci_owners(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    task_type TEXT NOT NULL DEFAULT 'general' CHECK (
        task_type IN ('general', 'research', 'creation', 'drive_ingestion', 'improvement', 'integration', 'income_research')
    ),
    priority INTEGER NOT NULL DEFAULT 50 CHECK (priority BETWEEN 0 AND 100),
    status TEXT NOT NULL DEFAULT 'pending' CHECK (
        status IN ('pending', 'awaiting_approval', 'running', 'paused', 'completed', 'failed', 'cancelled')
    ),
    requires_approval INTEGER NOT NULL DEFAULT 0 CHECK (requires_approval IN (0, 1)),
    approval_reason TEXT,
    approved_at INTEGER,
    approved_by TEXT,
    schedule_cron TEXT,
    next_run_at INTEGER,
    last_run_at INTEGER,
    retry_count INTEGER NOT NULL DEFAULT 0 CHECK (retry_count >= 0),
    max_retries INTEGER NOT NULL DEFAULT 3 CHECK (max_retries BETWEEN 0 AND 10),
    last_error TEXT,
    result_summary TEXT,
    verification_evidence TEXT,
    linked_creation_id TEXT REFERENCES creations(id) ON DELETE SET NULL,
    metadata_json TEXT NOT NULL DEFAULT '{}',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    completed_at INTEGER
);

CREATE INDEX IF NOT EXISTS idx_aci_tasks_owner_status
ON aci_tasks(owner_id, status, priority DESC, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_aci_tasks_owner_schedule
ON aci_tasks(owner_id, next_run_at)
WHERE next_run_at IS NOT NULL AND status IN ('pending', 'paused');

-- 2. Immutable audit/execution history for persistent tasks
CREATE TABLE IF NOT EXISTS aci_task_events (
    id TEXT PRIMARY KEY,
    owner_id TEXT NOT NULL REFERENCES aci_owners(id) ON DELETE CASCADE,
    task_id TEXT NOT NULL REFERENCES aci_tasks(id) ON DELETE CASCADE,
    event_type TEXT NOT NULL CHECK (
        event_type IN ('created', 'updated', 'approved', 'rejected', 'started', 'completed', 'failed', 'retried', 'paused', 'resumed', 'cancelled')
    ),
    actor TEXT NOT NULL DEFAULT 'owner',
    from_status TEXT,
    to_status TEXT,
    detail TEXT,
    created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_aci_task_events_task
ON aci_task_events(owner_id, task_id, created_at DESC);

-- 3. Provider-independent external integration catalog metadata (NO plaintext secrets)
CREATE TABLE IF NOT EXISTS integration_connections (
    id TEXT PRIMARY KEY,
    owner_id TEXT NOT NULL REFERENCES aci_owners(id) ON DELETE CASCADE,
    provider_key TEXT NOT NULL,
    display_name TEXT NOT NULL,
    category TEXT NOT NULL CHECK (
        category IN ('ai_provider', 'storage', 'code_repo', 'research', 'freelance', 'automation', 'messaging')
    ),
    status TEXT NOT NULL DEFAULT 'available' CHECK (
        status IN ('available', 'configured', 'awaiting_approval', 'disabled', 'blocked')
    ),
    auth_mode TEXT NOT NULL DEFAULT 'none' CHECK (
        auth_mode IN ('oauth', 'api_key_secret', 'webhook', 'none')
    ),
    zero_cost_tier INTEGER NOT NULL DEFAULT 1 CHECK (zero_cost_tier IN (0, 1)),
    owner_approved INTEGER NOT NULL DEFAULT 0 CHECK (owner_approved IN (0, 1)),
    config_summary_json TEXT NOT NULL DEFAULT '{}',
    notes TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    UNIQUE(owner_id, provider_key)
);

CREATE INDEX IF NOT EXISTS idx_integration_connections_owner
ON integration_connections(owner_id, category, status);

-- 4. Owner-scoped Namibia-aware, zero-budget freelance/income opportunity tracker
CREATE TABLE IF NOT EXISTS income_opportunities (
    id TEXT PRIMARY KEY,
    owner_id TEXT NOT NULL REFERENCES aci_owners(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    platform TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT 'freelance',
    source_url TEXT,
    upfront_cost_usd REAL NOT NULL DEFAULT 0 CHECK (upfront_cost_usd >= 0),
    estimated_payout_usd REAL CHECK (estimated_payout_usd IS NULL OR estimated_payout_usd >= 0),
    currency TEXT NOT NULL DEFAULT 'USD',
    namibia_eligibility TEXT NOT NULL DEFAULT 'unverified' CHECK (
        namibia_eligibility IN ('verified', 'unverified', 'ineligible')
    ),
    payment_methods_json TEXT NOT NULL DEFAULT '[]',
    fees_notes TEXT,
    scam_risk_level TEXT NOT NULL DEFAULT 'medium' CHECK (
        scam_risk_level IN ('low', 'medium', 'high', 'critical')
    ),
    scam_risk_flags_json TEXT NOT NULL DEFAULT '[]',
    status TEXT NOT NULL DEFAULT 'researching' CHECK (
        status IN ('researching', 'shortlisted', 'approved', 'applied', 'active', 'completed', 'rejected', 'archived')
    ),
    owner_approved INTEGER NOT NULL DEFAULT 0 CHECK (owner_approved IN (0, 1)),
    proposal_draft TEXT,
    earned_amount REAL NOT NULL DEFAULT 0 CHECK (earned_amount >= 0),
    expense_amount REAL NOT NULL DEFAULT 0 CHECK (expense_amount >= 0),
    notes TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_income_opportunities_owner_status
ON income_opportunities(owner_id, status, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_income_opportunities_owner_eligibility
ON income_opportunities(owner_id, namibia_eligibility, scam_risk_level);
