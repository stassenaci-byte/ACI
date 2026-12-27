/**
 * D1 repository for MCP server connection metadata, deterministic single-use
 * owner confirmation tokens, and secret-free MCP activity logging.
 */
import type { McpToolDescriptor } from "../integrations/mcp-client.js";

export type McpConfirmationStatus = "pending" | "consumed" | "cancelled" | "expired";
export type McpActivityStatus = "ok" | "blocked" | "error" | "preview";

export interface McpServerConnectionRecord {
  id: string;
  owner_id: string;
  server_key: string;
  endpoint_url: string;
  last_health_status: string;
  negotiated_protocol_version: string | null;
  server_name: string | null;
  server_version: string | null;
  discovered_tools: McpToolDescriptor[];
  last_synced_at: number | null;
  last_error: string | null;
  updated_at: number;
}

export interface McpActionConfirmationRecord {
  id: string;
  owner_id: string;
  server_key: string;
  tool_name: string;
  action_digest: string;
  preview_summary: string;
  approved_total_minor: number | null;
  currency: string | null;
  spends_money: boolean;
  irreversible: boolean;
  requires_second_confirmation: boolean;
  required_scope: string;
  payload: Record<string, unknown>;
  idempotency_key: string;
  status: McpConfirmationStatus;
  created_at: number;
  expires_at: number;
  confirmed_at: number | null;
  consumed_at: number | null;
}

export interface McpActivityLogRecord {
  id: string;
  owner_id: string;
  server_key: string;
  tool_name: string;
  category: string;
  idempotency_key: string | null;
  status: McpActivityStatus;
  safe_summary: string;
  error_code: string | null;
  duration_ms: number | null;
  created_at: number;
}

export const MCP_CONFIRMATION_TTL_MS = 10 * 60 * 1000; // 10 minutes

function parseJsonSafe<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export async function getMcpConnection(
  db: D1Database,
  ownerId: string,
  serverKey: string
): Promise<McpServerConnectionRecord | null> {
  const row = await db
    .prepare(
      `SELECT id, owner_id, server_key, endpoint_url, last_health_status,
              negotiated_protocol_version, server_name, server_version,
              discovered_tools_json, last_synced_at, last_error, updated_at
       FROM mcp_server_connections
       WHERE owner_id = ? AND server_key = ?`
    )
    .bind(ownerId, serverKey)
    .first<{
      id: string;
      owner_id: string;
      server_key: string;
      endpoint_url: string;
      last_health_status: string;
      negotiated_protocol_version: string | null;
      server_name: string | null;
      server_version: string | null;
      discovered_tools_json: string;
      last_synced_at: number | null;
      last_error: string | null;
      updated_at: number;
    }>();

  if (!row) return null;
  return {
    id: row.id,
    owner_id: row.owner_id,
    server_key: row.server_key,
    endpoint_url: row.endpoint_url,
    last_health_status: row.last_health_status,
    negotiated_protocol_version: row.negotiated_protocol_version,
    server_name: row.server_name,
    server_version: row.server_version,
    discovered_tools: parseJsonSafe<McpToolDescriptor[]>(row.discovered_tools_json, []),
    last_synced_at: row.last_synced_at,
    last_error: row.last_error,
    updated_at: row.updated_at,
  };
}

export async function upsertMcpConnection(
  db: D1Database,
  input: {
    ownerId: string;
    serverKey: string;
    endpointUrl: string;
    healthStatus: string;
    protocolVersion?: string | null;
    serverName?: string | null;
    serverVersion?: string | null;
    discoveredTools?: McpToolDescriptor[];
    syncedAt?: number | null;
    lastError?: string | null;
  }
): Promise<McpServerConnectionRecord> {
  const now = Date.now();
  const existing = await getMcpConnection(db, input.ownerId, input.serverKey);
  const id = existing?.id ?? `mcpconn_${crypto.randomUUID()}`;
  const tools = input.discoveredTools ?? existing?.discovered_tools ?? [];
  const syncedAt = input.syncedAt !== undefined ? input.syncedAt : existing?.last_synced_at ?? null;
  const protocolVersion =
    input.protocolVersion !== undefined
      ? input.protocolVersion
      : existing?.negotiated_protocol_version ?? null;
  const serverName = input.serverName !== undefined ? input.serverName : existing?.server_name ?? null;
  const serverVersion =
    input.serverVersion !== undefined ? input.serverVersion : existing?.server_version ?? null;

  await db
    .prepare(
      `INSERT INTO mcp_server_connections (
         id, owner_id, server_key, endpoint_url, last_health_status,
         negotiated_protocol_version, server_name, server_version,
         discovered_tools_json, last_synced_at, last_error, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(owner_id, server_key) DO UPDATE SET
         endpoint_url = excluded.endpoint_url,
         last_health_status = excluded.last_health_status,
         negotiated_protocol_version = excluded.negotiated_protocol_version,
         server_name = excluded.server_name,
         server_version = excluded.server_version,
         discovered_tools_json = excluded.discovered_tools_json,
         last_synced_at = excluded.last_synced_at,
         last_error = excluded.last_error,
         updated_at = excluded.updated_at`
    )
    .bind(
      id,
      input.ownerId,
      input.serverKey,
      input.endpointUrl,
      input.healthStatus,
      protocolVersion,
      serverName,
      serverVersion,
      JSON.stringify(tools),
      syncedAt,
      input.lastError ?? null,
      now
    )
    .run();

  return {
    id,
    owner_id: input.ownerId,
    server_key: input.serverKey,
    endpoint_url: input.endpointUrl,
    last_health_status: input.healthStatus,
    negotiated_protocol_version: protocolVersion,
    server_name: serverName,
    server_version: serverVersion,
    discovered_tools: tools,
    last_synced_at: syncedAt,
    last_error: input.lastError ?? null,
    updated_at: now,
  };
}

export async function createMcpActionConfirmation(
  db: D1Database,
  input: {
    ownerId: string;
    serverKey: string;
    toolName: string;
    actionDigest: string;
    previewSummary: string;
    approvedTotalMinor: number | null;
    currency: string | null;
    spendsMoney: boolean;
    irreversible: boolean;
    requiresSecondConfirmation: boolean;
    requiredScope: string;
    payload: Record<string, unknown>;
    idempotencyKey?: string;
    ttlMs?: number;
    now?: number;
  }
): Promise<McpActionConfirmationRecord> {
  const now = input.now ?? Date.now();
  const id = `mcpcnf_${crypto.randomUUID()}`;
  const idempotencyKey = input.idempotencyKey ?? `aci_${crypto.randomUUID()}`;
  const expiresAt = now + (input.ttlMs ?? MCP_CONFIRMATION_TTL_MS);

  await db
    .prepare(
      `INSERT INTO mcp_action_confirmations (
         id, owner_id, server_key, tool_name, action_digest, preview_summary,
         approved_total_minor, currency, spends_money, irreversible,
         requires_second_confirmation, required_scope, payload_json,
         idempotency_key, status, created_at, expires_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`
    )
    .bind(
      id,
      input.ownerId,
      input.serverKey,
      input.toolName,
      input.actionDigest,
      input.previewSummary.slice(0, 1000),
      input.approvedTotalMinor,
      input.currency,
      input.spendsMoney ? 1 : 0,
      input.irreversible ? 1 : 0,
      input.requiresSecondConfirmation ? 1 : 0,
      input.requiredScope,
      JSON.stringify(input.payload),
      idempotencyKey,
      now,
      expiresAt
    )
    .run();

  return {
    id,
    owner_id: input.ownerId,
    server_key: input.serverKey,
    tool_name: input.toolName,
    action_digest: input.actionDigest,
    preview_summary: input.previewSummary.slice(0, 1000),
    approved_total_minor: input.approvedTotalMinor,
    currency: input.currency,
    spends_money: input.spendsMoney,
    irreversible: input.irreversible,
    requires_second_confirmation: input.requiresSecondConfirmation,
    required_scope: input.requiredScope,
    payload: input.payload,
    idempotency_key: idempotencyKey,
    status: "pending",
    created_at: now,
    expires_at: expiresAt,
    confirmed_at: null,
    consumed_at: null,
  };
}

export async function getMcpActionConfirmation(
  db: D1Database,
  ownerId: string,
  confirmationId: string
): Promise<McpActionConfirmationRecord | null> {
  const row = await db
    .prepare(
      `SELECT id, owner_id, server_key, tool_name, action_digest, preview_summary,
              approved_total_minor, currency, spends_money, irreversible,
              requires_second_confirmation, required_scope, payload_json,
              idempotency_key, status, created_at, expires_at, confirmed_at, consumed_at
       FROM mcp_action_confirmations
       WHERE id = ? AND owner_id = ?`
    )
    .bind(confirmationId, ownerId)
    .first<{
      id: string;
      owner_id: string;
      server_key: string;
      tool_name: string;
      action_digest: string;
      preview_summary: string;
      approved_total_minor: number | null;
      currency: string | null;
      spends_money: number;
      irreversible: number;
      requires_second_confirmation: number;
      required_scope: string;
      payload_json: string;
      idempotency_key: string;
      status: McpConfirmationStatus;
      created_at: number;
      expires_at: number;
      confirmed_at: number | null;
      consumed_at: number | null;
    }>();

  if (!row) return null;
  return {
    id: row.id,
    owner_id: row.owner_id,
    server_key: row.server_key,
    tool_name: row.tool_name,
    action_digest: row.action_digest,
    preview_summary: row.preview_summary,
    approved_total_minor: row.approved_total_minor,
    currency: row.currency,
    spends_money: row.spends_money === 1,
    irreversible: row.irreversible === 1,
    requires_second_confirmation: row.requires_second_confirmation === 1,
    required_scope: row.required_scope,
    payload: parseJsonSafe<Record<string, unknown>>(row.payload_json, {}),
    idempotency_key: row.idempotency_key,
    status: row.status,
    created_at: row.created_at,
    expires_at: row.expires_at,
    confirmed_at: row.confirmed_at,
    consumed_at: row.consumed_at,
  };
}

/**
 * Atomically marks a pending, unexpired confirmation as consumed (single-use CAS).
 */
export async function consumeMcpActionConfirmation(
  db: D1Database,
  ownerId: string,
  confirmationId: string,
  now = Date.now()
): Promise<boolean> {
  const result = await db
    .prepare(
      `UPDATE mcp_action_confirmations
       SET status = 'consumed', confirmed_at = ?, consumed_at = ?
       WHERE id = ? AND owner_id = ? AND status = 'pending' AND expires_at > ?`
    )
    .bind(now, now, confirmationId, ownerId, now)
    .run();
  return (result.meta?.changes ?? 0) > 0;
}

export async function cancelMcpActionConfirmation(
  db: D1Database,
  ownerId: string,
  confirmationId: string
): Promise<boolean> {
  const result = await db
    .prepare(
      `UPDATE mcp_action_confirmations
       SET status = 'cancelled'
       WHERE id = ? AND owner_id = ? AND status = 'pending'`
    )
    .bind(confirmationId, ownerId)
    .run();
  return (result.meta?.changes ?? 0) > 0;
}

export async function recordMcpActivity(
  db: D1Database,
  input: {
    ownerId: string;
    serverKey: string;
    toolName: string;
    category: string;
    idempotencyKey?: string | null;
    status: McpActivityStatus;
    safeSummary: string;
    errorCode?: string | null;
    durationMs?: number | null;
  }
): Promise<void> {
  const id = `mcpact_${crypto.randomUUID()}`;
  const now = Date.now();
  await db
    .prepare(
      `INSERT INTO mcp_activity_log (
         id, owner_id, server_key, tool_name, category, idempotency_key,
         status, safe_summary, error_code, duration_ms, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      id,
      input.ownerId,
      input.serverKey,
      input.toolName.slice(0, 80),
      input.category.slice(0, 40),
      input.idempotencyKey ?? null,
      input.status,
      input.safeSummary.slice(0, 400),
      input.errorCode ? input.errorCode.slice(0, 80) : null,
      input.durationMs ?? null,
      now
    )
    .run();
}

export async function listMcpActivity(
  db: D1Database,
  ownerId: string,
  serverKey: string,
  limit = 40
): Promise<McpActivityLogRecord[]> {
  const safeLimit = Math.min(100, Math.max(1, Math.trunc(limit)));
  const rows = await db
    .prepare(
      `SELECT id, owner_id, server_key, tool_name, category, idempotency_key,
              status, safe_summary, error_code, duration_ms, created_at
       FROM mcp_activity_log
       WHERE owner_id = ? AND server_key = ?
       ORDER BY created_at DESC
       LIMIT ?`
    )
    .bind(ownerId, serverKey, safeLimit)
    .all<McpActivityLogRecord>();
  return rows.results ?? [];
}
