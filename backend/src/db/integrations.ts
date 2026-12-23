export type IntegrationCategory =
  | "ai_provider"
  | "storage"
  | "code_repo"
  | "research"
  | "freelance"
  | "automation"
  | "messaging";

export type IntegrationStatus =
  | "available"
  | "configured"
  | "awaiting_approval"
  | "disabled"
  | "blocked";

export type IntegrationAuthMode = "oauth" | "api_key_secret" | "webhook" | "none";

export interface IntegrationConnectionRecord {
  id: string;
  owner_id: string;
  provider_key: string;
  display_name: string;
  category: IntegrationCategory;
  status: IntegrationStatus;
  auth_mode: IntegrationAuthMode;
  zero_cost_tier: boolean;
  owner_approved: boolean;
  config_summary_json: string;
  notes: string | null;
  created_at: number;
  updated_at: number;
}

interface RawIntegrationRow {
  id: string;
  owner_id: string;
  provider_key: string;
  display_name: string;
  category: IntegrationCategory;
  status: IntegrationStatus;
  auth_mode: IntegrationAuthMode;
  zero_cost_tier: number;
  owner_approved: number;
  config_summary_json: string;
  notes: string | null;
  created_at: number;
  updated_at: number;
}

export async function listIntegrationConnections(
  db: D1Database,
  ownerId: string
): Promise<IntegrationConnectionRecord[]> {
  const res = await db
    .prepare(
      `SELECT * FROM integration_connections
       WHERE owner_id = ?
       ORDER BY category ASC, display_name ASC`
    )
    .bind(ownerId)
    .all<RawIntegrationRow>();

  return res.results.map((r) => ({
    ...r,
    zero_cost_tier: r.zero_cost_tier === 1,
    owner_approved: r.owner_approved === 1,
  }));
}

export async function upsertIntegrationApproval(
  db: D1Database,
  params: {
    ownerId: string;
    providerKey: string;
    displayName: string;
    category: IntegrationCategory;
    authMode: IntegrationAuthMode;
    zeroCostTier: boolean;
    ownerApproved: boolean;
    status: IntegrationStatus;
    notes?: string | null;
    now?: number;
  }
): Promise<IntegrationConnectionRecord> {
  const now = params.now ?? Date.now();
  const existing = await db
    .prepare(
      `SELECT id FROM integration_connections
       WHERE owner_id = ? AND provider_key = ?
       LIMIT 1`
    )
    .bind(params.ownerId, params.providerKey)
    .first<{ id: string }>();

  const id = existing?.id ?? crypto.randomUUID();
  if (existing) {
    await db
      .prepare(
        `UPDATE integration_connections
         SET owner_approved = ?,
             status = ?,
             notes = ?,
             updated_at = ?
         WHERE id = ? AND owner_id = ?`
      )
      .bind(
        params.ownerApproved ? 1 : 0,
        params.status,
        params.notes ?? null,
        now,
        id,
        params.ownerId
      )
      .run();
  } else {
    await db
      .prepare(
        `INSERT INTO integration_connections (
           id, owner_id, provider_key, display_name, category, status, auth_mode,
           zero_cost_tier, owner_approved, config_summary_json, notes, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, '{}', ?, ?, ?)`
      )
      .bind(
        id,
        params.ownerId,
        params.providerKey,
        params.displayName,
        params.category,
        params.status,
        params.authMode,
        params.zeroCostTier ? 1 : 0,
        params.ownerApproved ? 1 : 0,
        params.notes ?? null,
        now,
        now
      )
      .run();
  }

  const row = await db
    .prepare("SELECT * FROM integration_connections WHERE id = ? AND owner_id = ? LIMIT 1")
    .bind(id, params.ownerId)
    .first<RawIntegrationRow>();
  if (!row) throw new Error("Failed to read integration connection.");
  return {
    ...row,
    zero_cost_tier: row.zero_cost_tier === 1,
    owner_approved: row.owner_approved === 1,
  };
}
