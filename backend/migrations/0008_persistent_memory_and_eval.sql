-- ACI Cloudflare D1 Migration 0008: Persistent Memory Layers, Idempotent Turns & Response Self-Evaluation
-- Strictly additive migration: never modifies existing rows or drops tables.

-- 1. Idempotency key for duplicate-message protection on network retries
ALTER TABLE chat_turns ADD COLUMN client_message_id TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_chat_turns_client_msg
ON chat_turns(owner_id, conversation_id, client_message_id)
WHERE client_message_id IS NOT NULL;

-- 2. Conversation library soft-archive support
ALTER TABLE chat_conversations ADD COLUMN archived_at INTEGER;

CREATE INDEX IF NOT EXISTS idx_chat_conversations_owner_active
ON chat_conversations(owner_id, archived_at, updated_at DESC);

-- 3. Separated typed persistent memory layers with provenance, confidence & verification status
CREATE TABLE IF NOT EXISTS memory_items (
    id TEXT PRIMARY KEY,
    owner_id TEXT NOT NULL REFERENCES aci_owners(id) ON DELETE CASCADE,
    memory_type TEXT NOT NULL CHECK (
        memory_type IN (
            'personal_memory',
            'project_knowledge',
            'learned_procedure',
            'verified_improvement'
        )
    ),
    title TEXT NOT NULL,
    content TEXT NOT NULL,
    source_type TEXT NOT NULL DEFAULT 'owner_input' CHECK (
        source_type IN (
            'owner_input',
            'conversation',
            'drive_file',
            'task_outcome',
            'improvement_engine'
        )
    ),
    source_ref TEXT,
    confidence INTEGER NOT NULL DEFAULT 70 CHECK (confidence BETWEEN 0 AND 100),
    verification_status TEXT NOT NULL DEFAULT 'unverified' CHECK (
        verification_status IN (
            'unverified',
            'corroborated',
            'verified',
            'disputed',
            'deprecated'
        )
    ),
    tags_json TEXT NOT NULL DEFAULT '[]',
    archived_at INTEGER,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_memory_items_owner_type
ON memory_items(owner_id, memory_type, archived_at, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_memory_items_owner_status
ON memory_items(owner_id, verification_status, archived_at);

-- 4. Automated deterministic response quality & weakness self-evaluations
CREATE TABLE IF NOT EXISTS chat_response_evaluations (
    id TEXT PRIMARY KEY,
    owner_id TEXT NOT NULL REFERENCES aci_owners(id) ON DELETE CASCADE,
    conversation_id TEXT NOT NULL REFERENCES chat_conversations(id) ON DELETE CASCADE,
    turn_id TEXT NOT NULL UNIQUE REFERENCES chat_turns(id) ON DELETE CASCADE,
    overall_score INTEGER NOT NULL CHECK (overall_score BETWEEN 0 AND 100),
    completeness_score INTEGER NOT NULL CHECK (completeness_score BETWEEN 0 AND 100),
    evidence_score INTEGER NOT NULL CHECK (evidence_score BETWEEN 0 AND 100),
    risk_score INTEGER NOT NULL CHECK (risk_score BETWEEN 0 AND 100),
    verdict TEXT NOT NULL CHECK (verdict IN ('strong', 'acceptable', 'needs_review', 'weak')),
    flags_json TEXT NOT NULL DEFAULT '[]',
    issues_json TEXT NOT NULL DEFAULT '[]',
    linked_proposal_id TEXT REFERENCES improvement_proposals(id) ON DELETE SET NULL,
    created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_chat_eval_owner_verdict
ON chat_response_evaluations(owner_id, verdict, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_chat_eval_conv
ON chat_response_evaluations(owner_id, conversation_id, created_at DESC);
