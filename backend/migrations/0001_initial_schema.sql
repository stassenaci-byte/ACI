-- ACI Cloudflare D1 Initial Schema
-- Covers owner accounts/sessions, 5 Google Drive slots, OAuth state, encrypted token metadata,
-- durable background jobs & executions, file metadata, knowledge & provenance, and creations & versions.

PRAGMA foreign_keys = ON;

-- 1. ACI Owner Accounts & Sessions
CREATE TABLE IF NOT EXISTS aci_owners (
    id TEXT PRIMARY KEY,
    email TEXT NOT NULL UNIQUE,
    display_name TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    password_salt TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'owner' CHECK (role IN ('owner')),
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS aci_sessions (
    id TEXT PRIMARY KEY,
    owner_id TEXT NOT NULL REFERENCES aci_owners(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL UNIQUE,
    device_label TEXT,
    expires_at INTEGER NOT NULL,
    revoked_at INTEGER,
    created_at INTEGER NOT NULL,
    last_seen_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_aci_sessions_owner ON aci_sessions(owner_id);
CREATE INDEX IF NOT EXISTS idx_aci_sessions_expires ON aci_sessions(expires_at);

-- 2. Five Google Drive Account Slots (Belonging to One ACI Owner)
CREATE TABLE IF NOT EXISTS drive_account_slots (
    id TEXT PRIMARY KEY,
    owner_id TEXT NOT NULL REFERENCES aci_owners(id) ON DELETE CASCADE,
    slot_index INTEGER NOT NULL CHECK (slot_index BETWEEN 1 AND 5),
    slot_code TEXT NOT NULL,
    display_label TEXT,
    google_sub TEXT,
    linked_email TEXT,
    status TEXT NOT NULL DEFAULT 'unlinked' CHECK (status IN ('unlinked', 'oauth_pending', 'linked', 'token_expired', 'error')),
    status_note TEXT NOT NULL DEFAULT 'Unlinked',
    last_synced_at INTEGER,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    UNIQUE (owner_id, slot_index)
);

CREATE INDEX IF NOT EXISTS idx_drive_slots_owner ON drive_account_slots(owner_id);

-- 3. OAuth Connection State (Single-Use PKCE + CSRF State)
CREATE TABLE IF NOT EXISTS oauth_states (
    id TEXT PRIMARY KEY,
    owner_id TEXT NOT NULL REFERENCES aci_owners(id) ON DELETE CASCADE,
    slot_index INTEGER NOT NULL CHECK (slot_index BETWEEN 1 AND 5),
    state_hash TEXT NOT NULL UNIQUE,
    pkce_verifier_ciphertext TEXT NOT NULL,
    pkce_verifier_iv TEXT NOT NULL,
    redirect_uri TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    consumed_at INTEGER,
    created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_oauth_states_expires ON oauth_states(expires_at);

-- 4. Secure Token Metadata (AES-256-GCM Encrypted Refresh & Access Tokens; Never Exposed to Clients)
CREATE TABLE IF NOT EXISTS drive_token_metadata (
    id TEXT PRIMARY KEY,
    owner_id TEXT NOT NULL REFERENCES aci_owners(id) ON DELETE CASCADE,
    slot_id TEXT NOT NULL UNIQUE REFERENCES drive_account_slots(id) ON DELETE CASCADE,
    encrypted_refresh_token TEXT NOT NULL,
    refresh_token_iv TEXT NOT NULL,
    encrypted_access_token TEXT,
    access_token_iv TEXT,
    encryption_alg TEXT NOT NULL DEFAULT 'AES-256-GCM',
    key_version INTEGER NOT NULL DEFAULT 1,
    scopes TEXT NOT NULL,
    token_expires_at INTEGER,
    last_refreshed_at INTEGER,
    revoked_at INTEGER,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_drive_token_owner ON drive_token_metadata(owner_id);

-- 5. Durable Background Jobs & Execution History
CREATE TABLE IF NOT EXISTS background_jobs (
    id TEXT PRIMARY KEY,
    owner_id TEXT NOT NULL REFERENCES aci_owners(id) ON DELETE CASCADE,
    job_type TEXT NOT NULL,
    idempotency_key TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'retry_scheduled', 'completed', 'failed_exhausted', 'cancelled')),
    payload_json TEXT NOT NULL DEFAULT '{}',
    checkpoint_json TEXT,
    result_summary TEXT,
    attempt_count INTEGER NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
    max_attempts INTEGER NOT NULL DEFAULT 3 CHECK (max_attempts BETWEEN 1 AND 20),
    next_retry_at INTEGER,
    locked_until INTEGER,
    last_error TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    completed_at INTEGER,
    UNIQUE (owner_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_jobs_owner_status ON background_jobs(owner_id, status, next_retry_at);

CREATE TABLE IF NOT EXISTS job_executions (
    id TEXT PRIMARY KEY,
    job_id TEXT NOT NULL REFERENCES background_jobs(id) ON DELETE CASCADE,
    attempt_number INTEGER NOT NULL CHECK (attempt_number >= 1),
    status TEXT NOT NULL CHECK (status IN ('running', 'succeeded', 'failed')),
    started_at INTEGER NOT NULL,
    finished_at INTEGER,
    checkpoint_json TEXT,
    error_message TEXT
);

CREATE INDEX IF NOT EXISTS idx_job_executions_job ON job_executions(job_id, attempt_number);

-- 6. File Metadata & Processing Status (Original & Derived R2 Objects)
CREATE TABLE IF NOT EXISTS files (
    id TEXT PRIMARY KEY,
    owner_id TEXT NOT NULL REFERENCES aci_owners(id) ON DELETE CASCADE,
    source_type TEXT NOT NULL CHECK (source_type IN ('android_upload', 'google_drive', 'derived')),
    drive_slot_index INTEGER CHECK (drive_slot_index BETWEEN 1 AND 5),
    drive_file_id TEXT,
    r2_bucket TEXT NOT NULL CHECK (r2_bucket IN ('ORIGINAL_FILES', 'DERIVED_FILES', 'CREATIONS_BUCKET')),
    r2_key TEXT NOT NULL,
    original_filename TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    size_bytes INTEGER NOT NULL DEFAULT 0 CHECK (size_bytes >= 0),
    sha256_hex TEXT,
    processing_status TEXT NOT NULL DEFAULT 'pending' CHECK (processing_status IN ('pending', 'ingested', 'indexing', 'indexed', 'failed')),
    processing_error TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_files_owner_status ON files(owner_id, processing_status);
CREATE INDEX IF NOT EXISTS idx_files_r2 ON files(r2_bucket, r2_key);

-- 7. Knowledge Records & Source Provenance
CREATE TABLE IF NOT EXISTS knowledge_records (
    id TEXT PRIMARY KEY,
    owner_id TEXT NOT NULL REFERENCES aci_owners(id) ON DELETE CASCADE,
    layer TEXT NOT NULL CHECK (layer IN ('working', 'episodic', 'semantic', 'procedural')),
    title TEXT NOT NULL,
    content_summary TEXT NOT NULL,
    r2_bucket TEXT CHECK (r2_bucket IN ('DERIVED_FILES', 'CREATIONS_BUCKET')),
    r2_key TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_knowledge_owner_layer ON knowledge_records(owner_id, layer);

CREATE TABLE IF NOT EXISTS knowledge_provenance (
    id TEXT PRIMARY KEY,
    knowledge_id TEXT NOT NULL REFERENCES knowledge_records(id) ON DELETE CASCADE,
    source_type TEXT NOT NULL CHECK (source_type IN ('file', 'drive_file', 'conversation_turn', 'creation')),
    source_file_id TEXT REFERENCES files(id) ON DELETE SET NULL,
    drive_slot_index INTEGER CHECK (drive_slot_index BETWEEN 1 AND 5),
    drive_file_id TEXT,
    source_uri TEXT,
    excerpt_note TEXT,
    created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_provenance_knowledge ON knowledge_provenance(knowledge_id);

-- 8. Creations & Version History
CREATE TABLE IF NOT EXISTS creations (
    id TEXT PRIMARY KEY,
    owner_id TEXT NOT NULL REFERENCES aci_owners(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    category TEXT NOT NULL CHECK (category IN ('document', 'code', 'system', 'media')),
    summary TEXT NOT NULL,
    current_version INTEGER NOT NULL DEFAULT 1 CHECK (current_version >= 1),
    r2_bucket TEXT CHECK (r2_bucket IN ('CREATIONS_BUCKET')),
    r2_key TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_creations_owner_updated ON creations(owner_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS creation_versions (
    id TEXT PRIMARY KEY,
    creation_id TEXT NOT NULL REFERENCES creations(id) ON DELETE CASCADE,
    version_number INTEGER NOT NULL CHECK (version_number >= 1),
    r2_bucket TEXT NOT NULL CHECK (r2_bucket IN ('CREATIONS_BUCKET')),
    r2_key TEXT NOT NULL,
    checksum_sha256 TEXT,
    change_note TEXT,
    created_at INTEGER NOT NULL,
    UNIQUE (creation_id, version_number)
);

CREATE INDEX IF NOT EXISTS idx_creation_versions_creation ON creation_versions(creation_id, version_number DESC);
