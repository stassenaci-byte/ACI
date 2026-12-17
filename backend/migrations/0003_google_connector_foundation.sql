-- ACI Cloudflare D1 Migration 0003: Google Connector Foundation
-- Adds Google Drive account sync state, lightweight file index metadata, server-brokered
-- resumable upload sessions, Gemini conversation context, token accounting, and source provenance.

CREATE TABLE IF NOT EXISTS drive_sync_state (
    id TEXT PRIMARY KEY,
    owner_id TEXT NOT NULL REFERENCES aci_owners(id) ON DELETE CASCADE,
    slot_index INTEGER NOT NULL CHECK (slot_index BETWEEN 1 AND 5),
    start_page_token TEXT,
    sync_status TEXT NOT NULL DEFAULT 'idle' CHECK (sync_status IN ('idle', 'syncing', 'completed', 'error')),
    last_sync_mode TEXT CHECK (last_sync_mode IN ('full', 'incremental')),
    last_sync_started_at INTEGER,
    last_sync_completed_at INTEGER,
    indexed_file_count INTEGER NOT NULL DEFAULT 0 CHECK (indexed_file_count >= 0),
    last_error TEXT,
    updated_at INTEGER NOT NULL,
    UNIQUE (owner_id, slot_index)
);

CREATE TABLE IF NOT EXISTS drive_file_index (
    id TEXT PRIMARY KEY,
    owner_id TEXT NOT NULL REFERENCES aci_owners(id) ON DELETE CASCADE,
    slot_index INTEGER NOT NULL CHECK (slot_index BETWEEN 1 AND 5),
    drive_file_id TEXT NOT NULL,
    name TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    size_bytes INTEGER NOT NULL DEFAULT 0 CHECK (size_bytes >= 0),
    parent_ids_json TEXT NOT NULL DEFAULT '[]',
    modified_time TEXT,
    md5_checksum TEXT,
    sha256_checksum TEXT,
    web_view_link TEXT,
    is_folder INTEGER NOT NULL DEFAULT 0 CHECK (is_folder IN (0, 1)),
    trashed INTEGER NOT NULL DEFAULT 0 CHECK (trashed IN (0, 1)),
    deleted_at INTEGER,
    content_category TEXT NOT NULL DEFAULT 'binary_other',
    ingestion_status TEXT NOT NULL DEFAULT 'indexed_metadata' CHECK (
        ingestion_status IN ('indexed_metadata', 'extracted_text', 'multimodal_ready', 'manifest_inspected', 'metadata_only', 'failed')
    ),
    ingestion_note TEXT,
    last_indexed_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    UNIQUE (owner_id, slot_index, drive_file_id)
);

CREATE INDEX IF NOT EXISTS idx_drive_file_index_owner_slot ON drive_file_index(owner_id, slot_index, deleted_at, trashed);
CREATE INDEX IF NOT EXISTS idx_drive_file_index_name ON drive_file_index(owner_id, slot_index, name);

CREATE TABLE IF NOT EXISTS drive_upload_sessions (
    id TEXT PRIMARY KEY,
    owner_id TEXT NOT NULL REFERENCES aci_owners(id) ON DELETE CASCADE,
    slot_index INTEGER NOT NULL CHECK (slot_index BETWEEN 1 AND 5),
    file_name TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    total_size_bytes INTEGER NOT NULL CHECK (total_size_bytes >= 0),
    bytes_uploaded INTEGER NOT NULL DEFAULT 0 CHECK (bytes_uploaded >= 0),
    upload_uri_ciphertext TEXT NOT NULL,
    upload_uri_iv TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'completed', 'cancelled', 'failed')),
    drive_file_id TEXT,
    expires_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_drive_upload_sessions_owner ON drive_upload_sessions(owner_id, slot_index, status);

CREATE TABLE IF NOT EXISTS chat_conversations (
    id TEXT PRIMARY KEY,
    owner_id TEXT NOT NULL REFERENCES aci_owners(id) ON DELETE CASCADE,
    title TEXT,
    system_instruction TEXT,
    default_model TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_chat_conversations_owner ON chat_conversations(owner_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS chat_turns (
    id TEXT PRIMARY KEY,
    conversation_id TEXT NOT NULL REFERENCES chat_conversations(id) ON DELETE CASCADE,
    owner_id TEXT NOT NULL REFERENCES aci_owners(id) ON DELETE CASCADE,
    role TEXT NOT NULL CHECK (role IN ('user', 'model')),
    content TEXT NOT NULL,
    provider TEXT,
    model TEXT,
    finish_reason TEXT,
    prompt_tokens INTEGER,
    candidates_tokens INTEGER,
    total_tokens INTEGER,
    latency_ms INTEGER,
    created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_chat_turns_conv ON chat_turns(conversation_id, created_at ASC);

CREATE TABLE IF NOT EXISTS chat_turn_sources (
    id TEXT PRIMARY KEY,
    turn_id TEXT NOT NULL REFERENCES chat_turns(id) ON DELETE CASCADE,
    owner_id TEXT NOT NULL REFERENCES aci_owners(id) ON DELETE CASCADE,
    source_type TEXT NOT NULL CHECK (source_type IN ('google_drive', 'staged_attachment', 'knowledge_record')),
    drive_slot_index INTEGER CHECK (drive_slot_index BETWEEN 1 AND 5),
    drive_file_id TEXT,
    file_name TEXT NOT NULL,
    mime_type TEXT,
    grounding_mode TEXT NOT NULL,
    excerpt_preview TEXT,
    created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_chat_turn_sources_turn ON chat_turn_sources(turn_id);
