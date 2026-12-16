-- ACI Cloudflare D1 Security Hardening Migration
-- 1. Enforce exactly one owner account in aci_owners at the database level
--    (preserves existing owner rows and historical 0001_initial_schema.sql).
-- 2. Add persistent auth_rate_limits table for login and bootstrap brute-force protection.

CREATE UNIQUE INDEX IF NOT EXISTS idx_aci_owners_singleton_role ON aci_owners(role);

CREATE TABLE IF NOT EXISTS auth_rate_limits (
    rate_key TEXT PRIMARY KEY,
    failed_count INTEGER NOT NULL DEFAULT 0 CHECK (failed_count >= 0),
    window_started_at INTEGER NOT NULL,
    locked_until INTEGER,
    updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_auth_rate_limits_updated ON auth_rate_limits(updated_at);
