-- Migration 0013: Multi-Platform Opportunity Discovery, Monitoring, Ranking, Alerts & Vision Cache
-- Strictly additive and repeatable (IF NOT EXISTS). Stores NO platform passwords or secrets.

CREATE TABLE IF NOT EXISTS platform_adapters_config (
  owner_id TEXT NOT NULL,
  platform_key TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  namibia_status_override TEXT,
  owner_notes TEXT,
  last_checked_at INTEGER,
  last_success_at INTEGER,
  last_error TEXT,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (owner_id, platform_key),
  FOREIGN KEY (owner_id) REFERENCES aci_owners(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS opportunity_monitor_settings (
  owner_id TEXT PRIMARY KEY,
  enabled INTEGER NOT NULL DEFAULT 1,
  interval_minutes INTEGER NOT NULL DEFAULT 60,
  min_reward_usd REAL NOT NULL DEFAULT 0,
  min_hourly_usd REAL NOT NULL DEFAULT 0.5,
  notify_namibia_only INTEGER NOT NULL DEFAULT 0,
  notify_min_reward_usd REAL NOT NULL DEFAULT 1.0,
  notify_high_paying INTEGER NOT NULL DEFAULT 1,
  notify_expiring_saved INTEGER NOT NULL DEFAULT 1,
  last_run_at INTEGER,
  next_run_at INTEGER,
  last_success_at INTEGER,
  last_error TEXT,
  consecutive_failures INTEGER NOT NULL DEFAULT 0,
  last_sources_checked INTEGER NOT NULL DEFAULT 0,
  last_discovered_count INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL,
  FOREIGN KEY (owner_id) REFERENCES aci_owners(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS opportunity_monitor_runs (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  trigger_source TEXT NOT NULL, -- 'manual' | 'cron'
  status TEXT NOT NULL,         -- 'ok' | 'partial' | 'error'
  sources_checked INTEGER NOT NULL DEFAULT 0,
  fetched_count INTEGER NOT NULL DEFAULT 0,
  new_count INTEGER NOT NULL DEFAULT 0,
  updated_count INTEGER NOT NULL DEFAULT 0,
  expired_count INTEGER NOT NULL DEFAULT 0,
  alerts_created INTEGER NOT NULL DEFAULT 0,
  error_summary TEXT,
  started_at INTEGER NOT NULL,
  finished_at INTEGER NOT NULL,
  FOREIGN KEY (owner_id) REFERENCES aci_owners(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_opp_monitor_runs_owner_time
  ON opportunity_monitor_runs(owner_id, started_at DESC);

CREATE TABLE IF NOT EXISTS discovered_opportunities (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  platform_key TEXT NOT NULL,
  external_id TEXT,
  fingerprint TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT 'general',
  difficulty TEXT NOT NULL DEFAULT 'medium', -- 'easy' | 'medium' | 'hard'
  reward_usd REAL,
  reward_raw_text TEXT,
  est_minutes_min INTEGER,
  est_minutes_max INTEGER,
  est_hourly_usd REAL,
  is_reward_estimated INTEGER NOT NULL DEFAULT 0,
  is_time_estimated INTEGER NOT NULL DEFAULT 1,
  region_scope TEXT NOT NULL DEFAULT 'unknown', -- 'worldwide' | 'international' | 'country_specific' | 'unknown'
  countries_json TEXT NOT NULL DEFAULT '[]',
  namibia_eligibility TEXT NOT NULL DEFAULT 'unverified', -- 'eligible' | 'likely_international' | 'unverified' | 'ineligible'
  positions_available INTEGER,
  availability_status TEXT NOT NULL DEFAULT 'available', -- 'available' | 'reopened' | 'filling' | 'expiring' | 'expired' | 'unavailable'
  source_url TEXT,
  proof_type TEXT NOT NULL DEFAULT 'manual',
  evidence_requirements_json TEXT NOT NULL DEFAULT '[]',
  rejection_risk TEXT NOT NULL DEFAULT 'medium', -- 'low' | 'medium' | 'high'
  risk_flags_json TEXT NOT NULL DEFAULT '[]',
  rank_score REAL NOT NULL DEFAULT 0,
  rank_reasons_json TEXT NOT NULL DEFAULT '[]',
  is_duplicate INTEGER NOT NULL DEFAULT 0,
  workflow_state TEXT NOT NULL DEFAULT 'discovered', -- 'discovered' | 'saved' | 'in_progress' | 'submitted' | 'approved' | 'rejected' | 'expired' | 'dismissed'
  time_spent_minutes INTEGER NOT NULL DEFAULT 0,
  confirmed_earning_usd REAL NOT NULL DEFAULT 0,
  pending_reward_usd REAL NOT NULL DEFAULT 0,
  owner_notes TEXT,
  first_seen_at INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL,
  expires_at INTEGER,
  updated_at INTEGER NOT NULL,
  FOREIGN KEY (owner_id) REFERENCES aci_owners(id) ON DELETE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_discovered_opp_owner_fingerprint
  ON discovered_opportunities(owner_id, fingerprint);

CREATE INDEX IF NOT EXISTS idx_discovered_opp_owner_rank
  ON discovered_opportunities(owner_id, rank_score DESC, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_discovered_opp_owner_state
  ON discovered_opportunities(owner_id, workflow_state, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_discovered_opp_owner_platform
  ON discovered_opportunities(owner_id, platform_key, availability_status);

CREATE TABLE IF NOT EXISTS opportunity_history_events (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  opportunity_id TEXT NOT NULL,
  event_type TEXT NOT NULL, -- 'discovered' | 'reopened' | 'filling' | 'expiring' | 'expired' | 'reward_changed' | 'state_changed' | 'earning_recorded' | 'evidence_added'
  summary TEXT NOT NULL,
  details_json TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL,
  FOREIGN KEY (owner_id) REFERENCES aci_owners(id) ON DELETE CASCADE,
  FOREIGN KEY (opportunity_id) REFERENCES discovered_opportunities(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_opp_history_opp_time
  ON opportunity_history_events(opportunity_id, created_at DESC);

CREATE TABLE IF NOT EXISTS opportunity_evidence (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  opportunity_id TEXT NOT NULL,
  evidence_kind TEXT NOT NULL, -- 'screenshot' | 'url' | 'text' | 'image_reference' | 'note'
  label TEXT NOT NULL,
  reference_value TEXT,
  source_attribution TEXT,
  owner_verified INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  FOREIGN KEY (owner_id) REFERENCES aci_owners(id) ON DELETE CASCADE,
  FOREIGN KEY (opportunity_id) REFERENCES discovered_opportunities(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_opp_evidence_opp
  ON opportunity_evidence(opportunity_id, created_at DESC);

CREATE TABLE IF NOT EXISTS opportunity_notifications (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  opportunity_id TEXT,
  dedupe_key TEXT NOT NULL,
  alert_type TEXT NOT NULL, -- 'new_high_paying' | 'new_namibia' | 'reopened' | 'expiring_saved' | 'availability_changed' | 'monitor_error'
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  severity TEXT NOT NULL DEFAULT 'info', -- 'info' | 'important' | 'warning'
  is_read INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  FOREIGN KEY (owner_id) REFERENCES aci_owners(id) ON DELETE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_opp_notifications_owner_dedupe
  ON opportunity_notifications(owner_id, dedupe_key);

CREATE INDEX IF NOT EXISTS idx_opp_notifications_owner_unread
  ON opportunity_notifications(owner_id, is_read, created_at DESC);

CREATE TABLE IF NOT EXISTS vision_analysis_cache (
  cache_key TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  image_detail TEXT NOT NULL,
  result_json TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  FOREIGN KEY (owner_id) REFERENCES aci_owners(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_vision_analysis_cache_expiry
  ON vision_analysis_cache(expires_at);
