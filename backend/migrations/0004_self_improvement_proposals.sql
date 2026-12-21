PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS aci_improvement_proposals (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES aci_owners(id) ON DELETE CASCADE,
  capability_id TEXT NOT NULL,
  capability_name TEXT NOT NULL,
  priority TEXT NOT NULL CHECK (priority IN ('critical', 'high', 'medium', 'low')),
  score INTEGER NOT NULL CHECK (score BETWEEN 0 AND 100),
  proposal_json TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed', 'approved', 'rejected', 'completed')),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  decided_at INTEGER,
  UNIQUE (owner_id, capability_id)
);
CREATE INDEX IF NOT EXISTS idx_improvement_proposals_owner_status
  ON aci_improvement_proposals(owner_id, status, score DESC, created_at ASC);

CREATE TABLE IF NOT EXISTS aci_improvement_audit (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES aci_owners(id) ON DELETE CASCADE,
  proposal_id TEXT NOT NULL REFERENCES aci_improvement_proposals(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL CHECK (event_type IN ('created', 'approved', 'rejected')),
  event_json TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_improvement_audit_proposal
  ON aci_improvement_audit(owner_id, proposal_id, created_at ASC);
