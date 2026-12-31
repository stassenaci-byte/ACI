-- ACI Cloudflare D1 Migration 0020: Google Drive Reliability, Resumable Sync & Scaling Foundation
-- Purely additive and non-destructive. Preserves all existing 5-slot tables and constraints intact.

-- 1. Durable per-account expiring refresh lock (prevents concurrent OAuth token refresh races)
CREATE TABLE IF NOT EXISTS drive_token_refresh_locks (
    slot_id TEXT PRIMARY KEY REFERENCES drive_account_slots(id) ON DELETE CASCADE,
    owner_id TEXT NOT NULL REFERENCES aci_owners(id) ON DELETE CASCADE,
    lock_token TEXT NOT NULL,
    locked_until INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_drive_refresh_locks_expires ON drive_token_refresh_locks(locked_until);

-- 2. Per-account OAuth token health & honest policy diagnostics (never stores raw tokens)
CREATE TABLE IF NOT EXISTS drive_token_health (
    slot_id TEXT PRIMARY KEY REFERENCES drive_account_slots(id) ON DELETE CASCADE,
    owner_id TEXT NOT NULL REFERENCES aci_owners(id) ON DELETE CASCADE,
    health_status TEXT NOT NULL DEFAULT 'unknown' CHECK (
        health_status IN ('healthy', 'expiring_soon', 'refreshing', 'temporary_error', 'revoked_or_expired', 'configuration_error', 'unlinked', 'unknown')
    ),
    last_refresh_attempt_at INTEGER,
    last_refresh_succeeded_at INTEGER,
    last_refresh_error_code TEXT,
    last_refresh_error TEXT,
    consecutive_failures INTEGER NOT NULL DEFAULT 0 CHECK (consecutive_failures >= 0),
    oauth_app_mode_hint TEXT NOT NULL DEFAULT 'unknown' CHECK (
        oauth_app_mode_hint IN ('testing', 'production', 'internal', 'unknown')
    ),
    oauth_consent_hint TEXT NOT NULL DEFAULT 'unknown' CHECK (
        oauth_consent_hint IN ('verified', 'unverified', 'internal', 'unknown')
    ),
    updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_drive_token_health_owner ON drive_token_health(owner_id, health_status);

-- 3. Durable resumable pagination checkpoints for full & incremental Drive synchronization
-- Allows multi-run syncs far beyond 10 pages without losing cursors or falsely reporting completion.
CREATE TABLE IF NOT EXISTS drive_sync_checkpoints (
    owner_id TEXT NOT NULL REFERENCES aci_owners(id) ON DELETE CASCADE,
    slot_index INTEGER NOT NULL CHECK (slot_index BETWEEN 1 AND 5),
    sync_phase TEXT NOT NULL DEFAULT 'idle' CHECK (
        sync_phase IN ('idle', 'full_resuming', 'incremental_resuming', 'completed', 'error')
    ),
    pending_list_page_token TEXT,
    pending_changes_page_token TEXT,
    pending_baseline_start_token TEXT,
    pages_processed_this_cycle INTEGER NOT NULL DEFAULT 0 CHECK (pages_processed_this_cycle >= 0),
    files_processed_this_cycle INTEGER NOT NULL DEFAULT 0 CHECK (files_processed_this_cycle >= 0),
    last_run_had_more_pages INTEGER NOT NULL DEFAULT 0 CHECK (last_run_had_more_pages IN (0, 1)),
    last_sync_summary_status TEXT NOT NULL DEFAULT 'idle' CHECK (
        last_sync_summary_status IN ('idle', 'partial', 'completed', 'error')
    ),
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (owner_id, slot_index)
);

-- 4. Lightweight searchable Drive content index (keeps original files inside Google Drive, NOT R2)
CREATE TABLE IF NOT EXISTS drive_file_content_index (
    owner_id TEXT NOT NULL REFERENCES aci_owners(id) ON DELETE CASCADE,
    slot_index INTEGER NOT NULL CHECK (slot_index BETWEEN 1 AND 5),
    drive_file_id TEXT NOT NULL,
    file_name TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    content_category TEXT NOT NULL DEFAULT 'binary_other',
    sha256_checksum TEXT,
    extracted_excerpt TEXT,
    searchable_text TEXT NOT NULL,
    word_count INTEGER NOT NULL DEFAULT 0 CHECK (word_count >= 0),
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (owner_id, slot_index, drive_file_id)
);

CREATE INDEX IF NOT EXISTS idx_drive_content_owner_cat ON drive_file_content_index(owner_id, content_category);
CREATE INDEX IF NOT EXISTS idx_drive_content_owner_sha ON drive_file_content_index(owner_id, sha256_checksum);

-- 5. Backward-compatible account-based registry foundation for scaling past 5 fixed slots (20+ accounts)
-- Legacy slots 1..5 map cleanly via legacy_slot_index while future independent accounts use stable UUID account_id.
CREATE TABLE IF NOT EXISTS drive_accounts_registry (
    account_id TEXT PRIMARY KEY,
    owner_id TEXT NOT NULL REFERENCES aci_owners(id) ON DELETE CASCADE,
    legacy_slot_index INTEGER,
    display_label TEXT,
    google_sub TEXT,
    linked_email TEXT,
    status TEXT NOT NULL DEFAULT 'unlinked' CHECK (
        status IN ('unlinked', 'oauth_pending', 'linked', 'token_expired', 'error')
    ),
    access_mode TEXT NOT NULL DEFAULT 'none' CHECK (access_mode IN ('none', 'readonly', 'readwrite')),
    health_status TEXT NOT NULL DEFAULT 'unknown',
    last_synced_at INTEGER,
    indexed_file_count INTEGER NOT NULL DEFAULT 0 CHECK (indexed_file_count >= 0),
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    UNIQUE (owner_id, legacy_slot_index)
);

CREATE INDEX IF NOT EXISTS idx_drive_registry_owner ON drive_accounts_registry(owner_id, status, updated_at DESC);
