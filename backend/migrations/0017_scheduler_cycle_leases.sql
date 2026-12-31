-- Prevent overlapping scheduled ACI cycles for the same owner.
CREATE TABLE IF NOT EXISTS aci_scheduler_leases (
  owner_id TEXT NOT NULL REFERENCES aci_owners(id) ON DELETE CASCADE,
  lease_key TEXT NOT NULL,
  lease_owner TEXT NOT NULL,
  leased_until INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (owner_id, lease_key)
);
CREATE INDEX IF NOT EXISTS idx_aci_scheduler_leases_expiry
  ON aci_scheduler_leases(leased_until);
