-- 0012_openai_usage_and_image_cache.sql
-- Adds server-side AI usage/cost tracking, configurable spending safeguards
-- (paid OpenAI usage disabled by default), and legal TTL caching for public image searches.

CREATE TABLE IF NOT EXISTS ai_spending_settings (
  owner_id TEXT PRIMARY KEY,
  openai_paid_enabled INTEGER NOT NULL DEFAULT 0,
  daily_request_limit INTEGER NOT NULL DEFAULT 25,
  daily_token_limit INTEGER NOT NULL DEFAULT 50000,
  daily_cost_limit_usd REAL NOT NULL DEFAULT 0.50,
  monthly_cost_limit_usd REAL NOT NULL DEFAULT 5.00,
  vision_default_detail TEXT NOT NULL DEFAULT 'low',
  preferred_provider TEXT NOT NULL DEFAULT 'gemini',
  preferred_openai_model TEXT NOT NULL DEFAULT 'gpt-4o-mini',
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS ai_usage_log (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  operation TEXT NOT NULL,
  prompt_tokens INTEGER NOT NULL DEFAULT 0,
  completion_tokens INTEGER NOT NULL DEFAULT 0,
  total_tokens INTEGER NOT NULL DEFAULT 0,
  estimated_cost_usd REAL NOT NULL DEFAULT 0.0,
  image_detail TEXT,
  status TEXT NOT NULL,
  error_code TEXT,
  latency_ms INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_ai_usage_log_owner_time
  ON ai_usage_log (owner_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_ai_usage_log_owner_provider_time
  ON ai_usage_log (owner_id, provider, created_at DESC);

CREATE TABLE IF NOT EXISTS image_search_cache (
  cache_key TEXT PRIMARY KEY,
  query_normalized TEXT NOT NULL,
  license_filter TEXT NOT NULL,
  source_id TEXT NOT NULL,
  results_json TEXT NOT NULL,
  total_count INTEGER NOT NULL DEFAULT 0,
  fetched_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_image_search_cache_expires
  ON image_search_cache (expires_at);
