import {
  type ComposioToolItem,
  type ComposioToolkitItem,
  redactComposioSecret,
} from "../integrations/composio-client.js";

export type ComposioRiskLevel =
  | "read_only"
  | "write"
  | "destructive"
  | "financial_or_external_send";

export type ComposioSyncStatus = "running" | "complete" | "partial" | "failed";

export type ComposioAccountStatus =
  | "not_connected"
  | "pending_auth"
  | "connected"
  | "insufficient_permission"
  | "expired"
  | "revoked"
  | "disabled";

export type ComposioAuditStatus =
  | "ok"
  | "blocked_approval"
  | "blocked_auth"
  | "blocked_ownership"
  | "validation_error"
  | "error";

export type UpsertOutcome = "inserted" | "updated" | "skipped";

export interface ComposioToolkitRecord {
  slug: string;
  name: string;
  description: string;
  logo_url: string | null;
  categories: string[];
  auth_schemes: string[];
  version: string | null;
  is_deprecated: boolean;
  no_auth: boolean;
  tools_count: number;
  synced_at: string;
  updated_at: string;
}

export interface ComposioToolRecord {
  slug: string;
  toolkit_slug: string;
  name: string;
  description: string;
  input_schema: Record<string, unknown>;
  output_schema: Record<string, unknown> | null;
  required_params: string[];
  optional_params: string[];
  auth_required: boolean;
  is_deprecated: boolean;
  version: string | null;
  tags: string[];
  risk_level: ComposioRiskLevel;
  synced_at: string;
  updated_at: string;
}

export interface ComposioSyncRunRecord {
  id: string;
  owner_id: string;
  scope: string;
  status: ComposioSyncStatus;
  next_cursor: string | null;
  toolkits_discovered: number;
  toolkits_stored: number;
  toolkits_updated: number;
  actions_discovered: number;
  actions_stored: number;
  actions_updated: number;
  actions_skipped: number;
  pages_processed: number;
  error_count: number;
  errors: string[];
  started_at: string;
  finished_at: string | null;
}

export interface ComposioConnectedAccountRecord {
  id: string;
  owner_id: string;
  toolkit_slug: string;
  composio_account_id: string | null;
  auth_config_id: string | null;
  display_label: string;
  auth_scheme: string | null;
  status: ComposioAccountStatus;
  scopes: string[];
  metadata: Record<string, unknown>;
  last_verified_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface ComposioExecutionAuditRecord {
  id: string;
  owner_id: string;
  tool_slug: string;
  toolkit_slug: string;
  connected_account_id: string | null;
  risk_level: ComposioRiskLevel;
  approval_required: boolean;
  approval_granted: boolean;
  status: ComposioAuditStatus;
  request_summary: Record<string, unknown>;
  response_summary: Record<string, unknown> | null;
  error_code: string | null;
  error_message: string | null;
  duration_ms: number;
  created_at: string;
}

const SENSITIVE_KEY_PATTERN = /(token|secret|password|api[_-]?key|authorization|cookie|credential)/i;

function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export async function sha256Hex(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export function extractSchemaParams(inputSchema: Record<string, unknown>): {
  requiredParams: string[];
  optionalParams: string[];
} {
  const requiredRaw = Array.isArray(inputSchema.required) ? inputSchema.required : [];
  const requiredSet = new Set(
    requiredRaw.filter((entry): entry is string => typeof entry === "string" && entry.trim().length > 0)
  );
  const propertiesRaw = inputSchema.properties;
  const allProps =
    typeof propertiesRaw === "object" && propertiesRaw !== null && !Array.isArray(propertiesRaw)
      ? Object.keys(propertiesRaw as Record<string, unknown>)
      : [];
  const requiredParams = Array.from(requiredSet).sort();
  const optionalParams = allProps.filter((name) => !requiredSet.has(name)).sort();
  return { requiredParams, optionalParams };
}

export function classifyComposioToolRisk(
  slug: string,
  name: string,
  description: string,
  tags: string[]
): ComposioRiskLevel {
  const normalizedSlug = slug.replace(/[_-]+/g, " ").toLowerCase();
  const combined = `${normalizedSlug} ${name} ${description} ${tags.join(" ")}`
    .replace(/[_-]+/g, " ")
    .toLowerCase();

  if (
    /\b(delete|remove|destroy|purge|drop|archive|revoke|terminate|wipe|erase|trash|cancel subscription)\b/.test(
      combined
    )
  ) {
    return "destructive";
  }

  if (
    /\b(send|email|mail|post message|reply|forward|tweet|publish|broadcast|invite|notify|sms|call|payment|charge|transfer|refund|invoice|payout|order|purchase|wire|checkout|billing|subscribe)\b/.test(
      combined
    ) &&
    !/\b(get|list|fetch|read|search|find|retrieve|lookup|draft|preview|check|count|export)\b/.test(
      normalizedSlug
    )
  ) {
    return "financial_or_external_send";
  }

  if (
    /\b(create|update|insert|append|upsert|write|put|patch|modify|edit|set|add|upload|move|rename|copy|assign|approve|reject|merge|close|reopen|comment|react|star|unstar|follow|unfollow|bookmark|schedule|book|sync|execute|run|trigger|start|stop|restart|deploy|build)\b/.test(
      combined
    ) &&
    !/\b(get|list|fetch|read|search|find|retrieve|lookup|whoami|profile|status|describe|inspect|schema|check|count|view|preview)\b/.test(
      normalizedSlug
    )
  ) {
    return "write";
  }

  if (
    /\b(get|list|fetch|read|search|find|retrieve|lookup|query|whoami|info|status|describe|inspect|check|count|view|download|export|preview)\b/.test(
      normalizedSlug
    ) ||
    tags.some((t) => /^(read|readonly|read_only|get|list|search)$/i.test(t.trim()))
  ) {
    return "read_only";
  }

  return "write";
}

export function normalizeComposioAccountStatus(rawStatus: string | null | undefined): ComposioAccountStatus {
  const upper = (rawStatus ?? "").trim().toUpperCase();
  switch (upper) {
    case "ACTIVE":
    case "CONNECTED":
    case "AUTHORIZED":
      return "connected";
    case "INITIATED":
    case "INITIALIZING":
    case "PENDING":
    case "PENDING_AUTH":
      return "pending_auth";
    case "EXPIRED":
      return "expired";
    case "REVOKED":
    case "INACTIVE":
    case "DISCONNECTED":
      return "revoked";
    case "DISABLED":
      return "disabled";
    case "FAILED":
    case "INSUFFICIENT_PERMISSION":
    case "PERMISSION_DENIED":
      return "insufficient_permission";
    default:
      return "not_connected";
  }
}

export function sanitizeForAudit(value: unknown, apiKey?: string, depth = 0): unknown {
  if (depth > 4) return "[TRUNCATED]";
  if (value === null || value === undefined) return value;
  if (typeof value === "string") {
    const redacted = redactComposioSecret(value, apiKey);
    return redacted.length > 300 ? `${redacted.slice(0, 300)}...` : redacted;
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return value;
  }
  if (Array.isArray(value)) {
    return value.slice(0, 20).map((item) => sanitizeForAudit(item, apiKey, depth + 1));
  }
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>).slice(0, 30)) {
      out[k] = SENSITIVE_KEY_PATTERN.test(k) ? "[REDACTED]" : sanitizeForAudit(v, apiKey, depth + 1);
    }
    return out;
  }
  return String(value);
}

function mapToolkitRow(row: Record<string, unknown>): ComposioToolkitRecord {
  return {
    slug: String(row.slug),
    name: String(row.name),
    description: String(row.description ?? ""),
    logo_url: typeof row.logo_url === "string" ? row.logo_url : null,
    categories: safeJsonParse<string[]>(row.categories_json as string, []),
    auth_schemes: safeJsonParse<string[]>(row.auth_schemes_json as string, []),
    version: typeof row.version === "string" ? row.version : null,
    is_deprecated: Number(row.is_deprecated ?? 0) === 1,
    no_auth: Number(row.no_auth ?? 0) === 1,
    tools_count: Number(row.tools_count ?? 0),
    synced_at: String(row.synced_at ?? ""),
    updated_at: String(row.updated_at ?? ""),
  };
}

function mapToolRow(row: Record<string, unknown>): ComposioToolRecord {
  const riskRaw = String(row.risk_level ?? "write");
  const riskLevel: ComposioRiskLevel =
    riskRaw === "read_only" ||
    riskRaw === "write" ||
    riskRaw === "destructive" ||
    riskRaw === "financial_or_external_send"
      ? riskRaw
      : "write";
  return {
    slug: String(row.slug),
    toolkit_slug: String(row.toolkit_slug),
    name: String(row.name),
    description: String(row.description ?? ""),
    input_schema: safeJsonParse<Record<string, unknown>>(row.input_schema_json as string, {}),
    output_schema: row.output_schema_json
      ? safeJsonParse<Record<string, unknown> | null>(row.output_schema_json as string, null)
      : null,
    required_params: safeJsonParse<string[]>(row.required_params_json as string, []),
    optional_params: safeJsonParse<string[]>(row.optional_params_json as string, []),
    auth_required: Number(row.auth_required ?? 1) === 1,
    is_deprecated: Number(row.is_deprecated ?? 0) === 1,
    version: typeof row.version === "string" ? row.version : null,
    tags: safeJsonParse<string[]>(row.tags_json as string, []),
    risk_level: riskLevel,
    synced_at: String(row.synced_at ?? ""),
    updated_at: String(row.updated_at ?? ""),
  };
}

function mapSyncRunRow(row: Record<string, unknown>): ComposioSyncRunRecord {
  return {
    id: String(row.id),
    owner_id: String(row.owner_id),
    scope: String(row.scope),
    status: String(row.status) as ComposioSyncStatus,
    next_cursor: typeof row.next_cursor === "string" ? row.next_cursor : null,
    toolkits_discovered: Number(row.toolkits_discovered ?? 0),
    toolkits_stored: Number(row.toolkits_stored ?? 0),
    toolkits_updated: Number(row.toolkits_updated ?? 0),
    actions_discovered: Number(row.actions_discovered ?? 0),
    actions_stored: Number(row.actions_stored ?? 0),
    actions_updated: Number(row.actions_updated ?? 0),
    actions_skipped: Number(row.actions_skipped ?? 0),
    pages_processed: Number(row.pages_processed ?? 0),
    error_count: Number(row.error_count ?? 0),
    errors: safeJsonParse<string[]>(row.errors_json as string, []),
    started_at: String(row.started_at),
    finished_at: typeof row.finished_at === "string" ? row.finished_at : null,
  };
}

function mapConnectedAccountRow(row: Record<string, unknown>): ComposioConnectedAccountRecord {
  return {
    id: String(row.id),
    owner_id: String(row.owner_id),
    toolkit_slug: String(row.toolkit_slug),
    composio_account_id: typeof row.composio_account_id === "string" ? row.composio_account_id : null,
    auth_config_id: typeof row.auth_config_id === "string" ? row.auth_config_id : null,
    display_label: String(row.display_label ?? ""),
    auth_scheme: typeof row.auth_scheme === "string" ? row.auth_scheme : null,
    status: String(row.status) as ComposioAccountStatus,
    scopes: safeJsonParse<string[]>(row.scopes_json as string, []),
    metadata: safeJsonParse<Record<string, unknown>>(row.metadata_json as string, {}),
    last_verified_at: typeof row.last_verified_at === "string" ? row.last_verified_at : null,
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
  };
}

function mapAuditRow(row: Record<string, unknown>): ComposioExecutionAuditRecord {
  return {
    id: String(row.id),
    owner_id: String(row.owner_id),
    tool_slug: String(row.tool_slug),
    toolkit_slug: String(row.toolkit_slug),
    connected_account_id:
      typeof row.connected_account_id === "string" ? row.connected_account_id : null,
    risk_level: String(row.risk_level) as ComposioRiskLevel,
    approval_required: Number(row.approval_required ?? 0) === 1,
    approval_granted: Number(row.approval_granted ?? 0) === 1,
    status: String(row.status) as ComposioAuditStatus,
    request_summary: safeJsonParse<Record<string, unknown>>(row.request_summary_json as string, {}),
    response_summary: row.response_summary_json
      ? safeJsonParse<Record<string, unknown> | null>(row.response_summary_json as string, null)
      : null,
    error_code: typeof row.error_code === "string" ? row.error_code : null,
    error_message: typeof row.error_message === "string" ? row.error_message : null,
    duration_ms: Number(row.duration_ms ?? 0),
    created_at: String(row.created_at),
  };
}

export async function ensureToolkitStub(db: D1Database, toolkitSlug: string): Promise<void> {
  const cleanSlug = toolkitSlug.trim().toLowerCase();
  const now = new Date().toISOString();
  const hash = await sha256Hex(`stub:${cleanSlug}`);
  await db
    .prepare(
      `INSERT OR IGNORE INTO composio_toolkits (
        slug, name, description, logo_url, categories_json, auth_schemes_json,
        version, is_deprecated, no_auth, tools_count, raw_metadata_json,
        content_hash, synced_at, updated_at
      ) VALUES (?, ?, '', NULL, '[]', '[]', NULL, 0, 0, 0, '{}', ?, ?, ?)`
    )
    .bind(cleanSlug, cleanSlug, hash, now, now)
    .run();
}

export async function upsertToolkit(
  db: D1Database,
  item: ComposioToolkitItem
): Promise<UpsertOutcome> {
  const now = new Date().toISOString();
  const categoriesJson = JSON.stringify(item.categories);
  const authSchemesJson = JSON.stringify(item.authSchemes);
  const rawMetadataJson = JSON.stringify(item.rawMetadata);
  const contentHash = await sha256Hex(
    JSON.stringify({
      slug: item.slug,
      name: item.name,
      description: item.description,
      logoUrl: item.logoUrl,
      categories: item.categories,
      authSchemes: item.authSchemes,
      version: item.version,
      isDeprecated: item.isDeprecated,
      noAuth: item.noAuth,
      toolsCount: item.toolsCount,
    })
  );

  const existing = await db
    .prepare(`SELECT content_hash, tools_count FROM composio_toolkits WHERE slug = ? LIMIT 1`)
    .bind(item.slug)
    .first<{ content_hash: string; tools_count: number }>();

  if (!existing) {
    await db
      .prepare(
        `INSERT INTO composio_toolkits (
          slug, name, description, logo_url, categories_json, auth_schemes_json,
          version, is_deprecated, no_auth, tools_count, raw_metadata_json,
          content_hash, synced_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        item.slug,
        item.name,
        item.description,
        item.logoUrl,
        categoriesJson,
        authSchemesJson,
        item.version,
        item.isDeprecated ? 1 : 0,
        item.noAuth ? 1 : 0,
        item.toolsCount ?? 0,
        rawMetadataJson,
        contentHash,
        now,
        now
      )
      .run();
    return "inserted";
  }

  if (existing.content_hash === contentHash) {
    await db
      .prepare(`UPDATE composio_toolkits SET synced_at = ? WHERE slug = ?`)
      .bind(now, item.slug)
      .run();
    return "skipped";
  }

  const nextToolsCount = item.toolsCount !== null ? Math.max(item.toolsCount, Number(existing.tools_count ?? 0)) : Number(existing.tools_count ?? 0);

  await db
    .prepare(
      `UPDATE composio_toolkits
       SET name = ?, description = ?, logo_url = ?, categories_json = ?,
           auth_schemes_json = ?, version = ?, is_deprecated = ?, no_auth = ?,
           tools_count = ?, raw_metadata_json = ?, content_hash = ?,
           synced_at = ?, updated_at = ?
       WHERE slug = ?`
    )
    .bind(
      item.name,
      item.description,
      item.logoUrl,
      categoriesJson,
      authSchemesJson,
      item.version,
      item.isDeprecated ? 1 : 0,
      item.noAuth ? 1 : 0,
      nextToolsCount,
      rawMetadataJson,
      contentHash,
      now,
      now,
      item.slug
    )
    .run();
  return "updated";
}

export async function upsertTool(db: D1Database, item: ComposioToolItem): Promise<UpsertOutcome> {
  await ensureToolkitStub(db, item.toolkitSlug);
  const now = new Date().toISOString();
  const { requiredParams, optionalParams } = extractSchemaParams(item.inputSchema);
  const riskLevel = classifyComposioToolRisk(item.slug, item.name, item.description, item.tags);
  const inputSchemaJson = JSON.stringify(item.inputSchema);
  const outputSchemaJson = item.outputSchema ? JSON.stringify(item.outputSchema) : null;
  const requiredParamsJson = JSON.stringify(requiredParams);
  const optionalParamsJson = JSON.stringify(optionalParams);
  const tagsJson = JSON.stringify(item.tags);
  const rawMetadataJson = JSON.stringify(item.rawMetadata);

  const contentHash = await sha256Hex(
    JSON.stringify({
      slug: item.slug,
      toolkitSlug: item.toolkitSlug,
      name: item.name,
      description: item.description,
      inputSchemaJson,
      outputSchemaJson,
      authRequired: item.authRequired,
      isDeprecated: item.isDeprecated,
      version: item.version,
      tags: item.tags,
      riskLevel,
    })
  );

  const existing = await db
    .prepare(`SELECT content_hash FROM composio_tools WHERE slug = ? LIMIT 1`)
    .bind(item.slug)
    .first<{ content_hash: string }>();

  if (!existing) {
    await db
      .prepare(
        `INSERT INTO composio_tools (
          slug, toolkit_slug, name, description, input_schema_json, output_schema_json,
          required_params_json, optional_params_json, auth_required, is_deprecated,
          version, tags_json, risk_level, raw_metadata_json, content_hash, synced_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        item.slug,
        item.toolkitSlug,
        item.name,
        item.description,
        inputSchemaJson,
        outputSchemaJson,
        requiredParamsJson,
        optionalParamsJson,
        item.authRequired ? 1 : 0,
        item.isDeprecated ? 1 : 0,
        item.version,
        tagsJson,
        riskLevel,
        rawMetadataJson,
        contentHash,
        now,
        now
      )
      .run();
    return "inserted";
  }

  if (existing.content_hash === contentHash) {
    await db
      .prepare(`UPDATE composio_tools SET synced_at = ? WHERE slug = ?`)
      .bind(now, item.slug)
      .run();
    return "skipped";
  }

  await db
    .prepare(
      `UPDATE composio_tools
       SET toolkit_slug = ?, name = ?, description = ?, input_schema_json = ?,
           output_schema_json = ?, required_params_json = ?, optional_params_json = ?,
           auth_required = ?, is_deprecated = ?, version = ?, tags_json = ?,
           risk_level = ?, raw_metadata_json = ?, content_hash = ?, synced_at = ?, updated_at = ?
       WHERE slug = ?`
    )
    .bind(
      item.toolkitSlug,
      item.name,
      item.description,
      inputSchemaJson,
      outputSchemaJson,
      requiredParamsJson,
      optionalParamsJson,
      item.authRequired ? 1 : 0,
      item.isDeprecated ? 1 : 0,
      item.version,
      tagsJson,
      riskLevel,
      rawMetadataJson,
      contentHash,
      now,
      now,
      item.slug
    )
    .run();
  return "updated";
}

export async function recalculateToolkitToolsCount(db: D1Database, toolkitSlug: string): Promise<void> {
  await db
    .prepare(
      `UPDATE composio_toolkits
       SET tools_count = (
         SELECT COUNT(*) FROM composio_tools
         WHERE toolkit_slug = ? AND is_deprecated = 0
       )
       WHERE slug = ?`
    )
    .bind(toolkitSlug.toLowerCase(), toolkitSlug.toLowerCase())
    .run();
}

export async function createSyncRun(
  db: D1Database,
  ownerId: string,
  scope: string
): Promise<ComposioSyncRunRecord> {
  const id = `csync_${crypto.randomUUID()}`;
  const now = new Date().toISOString();
  await db
    .prepare(
      `INSERT INTO composio_sync_runs (
        id, owner_id, scope, status, next_cursor,
        toolkits_discovered, toolkits_stored, toolkits_updated,
        actions_discovered, actions_stored, actions_updated, actions_skipped,
        pages_processed, error_count, errors_json, started_at, finished_at
      ) VALUES (?, ?, ?, 'running', NULL, 0, 0, 0, 0, 0, 0, 0, 0, 0, '[]', ?, NULL)`
    )
    .bind(id, ownerId, scope, now)
    .run();
  return {
    id,
    owner_id: ownerId,
    scope,
    status: "running",
    next_cursor: null,
    toolkits_discovered: 0,
    toolkits_stored: 0,
    toolkits_updated: 0,
    actions_discovered: 0,
    actions_stored: 0,
    actions_updated: 0,
    actions_skipped: 0,
    pages_processed: 0,
    error_count: 0,
    errors: [],
    started_at: now,
    finished_at: null,
  };
}

export async function updateSyncRun(
  db: D1Database,
  runId: string,
  patch: {
    status: ComposioSyncStatus;
    nextCursor: string | null;
    toolkitsDiscovered: number;
    toolkitsStored: number;
    toolkitsUpdated: number;
    actionsDiscovered: number;
    actionsStored: number;
    actionsUpdated: number;
    actionsSkipped: number;
    pagesProcessed: number;
    errors: string[];
    finishedAt?: string | null;
  }
): Promise<void> {
  const safeErrors = patch.errors.slice(0, 25);
  await db
    .prepare(
      `UPDATE composio_sync_runs
       SET status = ?, next_cursor = ?,
           toolkits_discovered = ?, toolkits_stored = ?, toolkits_updated = ?,
           actions_discovered = ?, actions_stored = ?, actions_updated = ?, actions_skipped = ?,
           pages_processed = ?, error_count = ?, errors_json = ?, finished_at = ?
       WHERE id = ?`
    )
    .bind(
      patch.status,
      patch.nextCursor,
      patch.toolkitsDiscovered,
      patch.toolkitsStored,
      patch.toolkitsUpdated,
      patch.actionsDiscovered,
      patch.actionsStored,
      patch.actionsUpdated,
      patch.actionsSkipped,
      patch.pagesProcessed,
      patch.errors.length,
      JSON.stringify(safeErrors),
      patch.finishedAt ?? null,
      runId
    )
    .run();
}

export async function getLatestSyncRun(
  db: D1Database,
  ownerId: string
): Promise<ComposioSyncRunRecord | null> {
  const row = await db
    .prepare(
      `SELECT * FROM composio_sync_runs
       WHERE owner_id = ?
       ORDER BY started_at DESC
       LIMIT 1`
    )
    .bind(ownerId)
    .first<Record<string, unknown>>();
  return row ? mapSyncRunRow(row) : null;
}

export async function listSyncRuns(
  db: D1Database,
  ownerId: string,
  limit = 10
): Promise<ComposioSyncRunRecord[]> {
  const safeLimit = Math.min(50, Math.max(1, limit));
  const result = await db
    .prepare(
      `SELECT * FROM composio_sync_runs
       WHERE owner_id = ?
       ORDER BY started_at DESC
       LIMIT ?`
    )
    .bind(ownerId, safeLimit)
    .all<Record<string, unknown>>();
  return (result.results ?? []).map(mapSyncRunRow);
}

export async function getCatalogCounts(db: D1Database, ownerId: string): Promise<{
  toolkits_total: number;
  tools_total: number;
  connected_accounts_total: number;
  active_accounts_total: number;
}> {
  const toolkits = await db
    .prepare(`SELECT COUNT(*) AS cnt FROM composio_toolkits WHERE is_deprecated = 0`)
    .first<{ cnt: number }>();
  const tools = await db
    .prepare(`SELECT COUNT(*) AS cnt FROM composio_tools WHERE is_deprecated = 0`)
    .first<{ cnt: number }>();
  const accounts = await db
    .prepare(`SELECT COUNT(*) AS cnt FROM composio_connected_accounts WHERE owner_id = ?`)
    .bind(ownerId)
    .first<{ cnt: number }>();
  const activeAccounts = await db
    .prepare(
      `SELECT COUNT(*) AS cnt FROM composio_connected_accounts WHERE owner_id = ? AND status = 'connected'`
    )
    .bind(ownerId)
    .first<{ cnt: number }>();
  return {
    toolkits_total: Number(toolkits?.cnt ?? 0),
    tools_total: Number(tools?.cnt ?? 0),
    connected_accounts_total: Number(accounts?.cnt ?? 0),
    active_accounts_total: Number(activeAccounts?.cnt ?? 0),
  };
}

export async function searchToolkits(
  db: D1Database,
  options: {
    search?: string;
    category?: string;
    includeDeprecated?: boolean;
    limit?: number;
    offset?: number;
  }
): Promise<{ items: ComposioToolkitRecord[]; total: number; limit: number; offset: number }> {
  const limit = Math.min(100, Math.max(1, options.limit ?? 30));
  const offset = Math.max(0, options.offset ?? 0);
  const where: string[] = [];
  const binds: unknown[] = [];

  if (!options.includeDeprecated) {
    where.push("is_deprecated = 0");
  }
  const search = options.search?.trim();
  if (search) {
    const like = `%${search.toLowerCase()}%`;
    where.push("(LOWER(slug) LIKE ? OR LOWER(name) LIKE ? OR LOWER(description) LIKE ?)");
    binds.push(like, like, like);
  }
  const category = options.category?.trim();
  if (category) {
    where.push("LOWER(categories_json) LIKE ?");
    binds.push(`%${category.toLowerCase()}%`);
  }

  const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const countRow = await db
    .prepare(`SELECT COUNT(*) AS cnt FROM composio_toolkits ${whereSql}`)
    .bind(...binds)
    .first<{ cnt: number }>();
  const rows = await db
    .prepare(
      `SELECT * FROM composio_toolkits ${whereSql}
       ORDER BY tools_count DESC, name COLLATE NOCASE ASC
       LIMIT ? OFFSET ?`
    )
    .bind(...binds, limit, offset)
    .all<Record<string, unknown>>();

  return {
    items: (rows.results ?? []).map(mapToolkitRow),
    total: Number(countRow?.cnt ?? 0),
    limit,
    offset,
  };
}

export async function getToolkitWithTools(
  db: D1Database,
  toolkitSlug: string,
  options?: { search?: string; limit?: number; offset?: number }
): Promise<{
  toolkit: ComposioToolkitRecord;
  tools: ComposioToolRecord[];
  tools_total: number;
  limit: number;
  offset: number;
} | null> {
  const cleanSlug = toolkitSlug.trim().toLowerCase();
  const toolkitRow = await db
    .prepare(`SELECT * FROM composio_toolkits WHERE slug = ? LIMIT 1`)
    .bind(cleanSlug)
    .first<Record<string, unknown>>();
  if (!toolkitRow) return null;

  const limit = Math.min(100, Math.max(1, options?.limit ?? 40));
  const offset = Math.max(0, options?.offset ?? 0);
  const where: string[] = ["toolkit_slug = ?", "is_deprecated = 0"];
  const binds: unknown[] = [cleanSlug];

  const search = options?.search?.trim();
  if (search) {
    const like = `%${search.toLowerCase()}%`;
    where.push("(LOWER(slug) LIKE ? OR LOWER(name) LIKE ? OR LOWER(description) LIKE ?)");
    binds.push(like, like, like);
  }

  const whereSql = where.join(" AND ");
  const countRow = await db
    .prepare(`SELECT COUNT(*) AS cnt FROM composio_tools WHERE ${whereSql}`)
    .bind(...binds)
    .first<{ cnt: number }>();
  const toolRows = await db
    .prepare(
      `SELECT * FROM composio_tools WHERE ${whereSql}
       ORDER BY slug ASC
       LIMIT ? OFFSET ?`
    )
    .bind(...binds, limit, offset)
    .all<Record<string, unknown>>();

  return {
    toolkit: mapToolkitRow(toolkitRow),
    tools: (toolRows.results ?? []).map(mapToolRow),
    tools_total: Number(countRow?.cnt ?? 0),
    limit,
    offset,
  };
}

export async function getToolDetail(
  db: D1Database,
  toolSlug: string
): Promise<ComposioToolRecord | null> {
  const row = await db
    .prepare(`SELECT * FROM composio_tools WHERE slug = ? LIMIT 1`)
    .bind(toolSlug.trim().toUpperCase())
    .first<Record<string, unknown>>();
  return row ? mapToolRow(row) : null;
}

export async function searchToolsByKeywords(
  db: D1Database,
  tokens: string[],
  limit = 20
): Promise<ComposioToolRecord[]> {
  const cleanTokens = tokens
    .map((t) => t.trim().toLowerCase())
    .filter((t) => t.length >= 2)
    .slice(0, 8);
  if (cleanTokens.length === 0) return [];

  const clauses: string[] = [];
  const binds: unknown[] = [];
  for (const token of cleanTokens) {
    const like = `%${token}%`;
    clauses.push(
      "(LOWER(slug) LIKE ? OR LOWER(toolkit_slug) LIKE ? OR LOWER(name) LIKE ? OR LOWER(description) LIKE ? OR LOWER(tags_json) LIKE ?)"
    );
    binds.push(like, like, like, like, like);
  }

  const safeLimit = Math.min(50, Math.max(1, limit));
  const result = await db
    .prepare(
      `SELECT * FROM composio_tools
       WHERE is_deprecated = 0 AND (${clauses.join(" OR ")})
       ORDER BY slug ASC
       LIMIT ?`
    )
    .bind(...binds, safeLimit)
    .all<Record<string, unknown>>();

  return (result.results ?? []).map(mapToolRow);
}

export async function listConnectedAccountsForOwner(
  db: D1Database,
  ownerId: string,
  toolkitSlug?: string
): Promise<ComposioConnectedAccountRecord[]> {
  const where = toolkitSlug ? "WHERE owner_id = ? AND toolkit_slug = ?" : "WHERE owner_id = ?";
  const binds = toolkitSlug ? [ownerId, toolkitSlug.trim().toLowerCase()] : [ownerId];
  const result = await db
    .prepare(`SELECT * FROM composio_connected_accounts ${where} ORDER BY updated_at DESC`)
    .bind(...binds)
    .all<Record<string, unknown>>();
  return (result.results ?? []).map(mapConnectedAccountRow);
}

export async function getConnectedAccountForOwner(
  db: D1Database,
  ownerId: string,
  idOrComposioId: string
): Promise<ComposioConnectedAccountRecord | null> {
  const row = await db
    .prepare(
      `SELECT * FROM composio_connected_accounts
       WHERE owner_id = ? AND (id = ? OR composio_account_id = ?)
       LIMIT 1`
    )
    .bind(ownerId, idOrComposioId, idOrComposioId)
    .first<Record<string, unknown>>();
  return row ? mapConnectedAccountRow(row) : null;
}

export async function getActiveAccountForToolkit(
  db: D1Database,
  ownerId: string,
  toolkitSlug: string
): Promise<ComposioConnectedAccountRecord | null> {
  const row = await db
    .prepare(
      `SELECT * FROM composio_connected_accounts
       WHERE owner_id = ? AND toolkit_slug = ? AND status = 'connected'
       ORDER BY updated_at DESC
       LIMIT 1`
    )
    .bind(ownerId, toolkitSlug.trim().toLowerCase())
    .first<Record<string, unknown>>();
  return row ? mapConnectedAccountRow(row) : null;
}

export async function getComposioSessionIdForOwner(
  db: D1Database,
  ownerId: string
): Promise<string | null> {
  const row = await db
    .prepare("SELECT session_id FROM composio_sessions WHERE owner_id = ? LIMIT 1")
    .bind(ownerId)
    .first<{ session_id: string }>();
  return row?.session_id ?? null;
}

export async function upsertComposioSessionForOwner(
  db: D1Database,
  ownerId: string,
  sessionId: string
): Promise<void> {
  const now = new Date().toISOString();
  await db
    .prepare(
      `INSERT INTO composio_sessions (owner_id, session_id, created_at, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(owner_id) DO UPDATE SET
         session_id = excluded.session_id,
         updated_at = excluded.updated_at`
    )
    .bind(ownerId, sessionId, now, now)
    .run();
}

export async function upsertConnectedAccountRecord(
  db: D1Database,
  input: {
    ownerId: string;
    toolkitSlug: string;
    composioAccountId: string;
    authConfigId?: string | null;
    displayLabel?: string;
    authScheme?: string | null;
    status: ComposioAccountStatus;
    scopes?: string[];
    metadata?: Record<string, unknown>;
    lastVerifiedAt?: string | null;
  }
): Promise<ComposioConnectedAccountRecord> {
  const now = new Date().toISOString();
  const toolkitSlug = input.toolkitSlug.trim().toLowerCase();
  const existing = await db
    .prepare(
      `SELECT id FROM composio_connected_accounts
       WHERE owner_id = ? AND composio_account_id = ?
       LIMIT 1`
    )
    .bind(input.ownerId, input.composioAccountId)
    .first<{ id: string }>();

  const id = existing?.id ?? `cacc_${crypto.randomUUID()}`;
  const scopesJson = JSON.stringify(input.scopes ?? []);
  const metadataJson = JSON.stringify(input.metadata ?? {});
  const displayLabel = input.displayLabel?.trim() || toolkitSlug;

  if (existing) {
    await db
      .prepare(
        `UPDATE composio_connected_accounts
         SET toolkit_slug = ?, auth_config_id = ?, display_label = ?, auth_scheme = ?,
             status = ?, scopes_json = ?, metadata_json = ?, last_verified_at = ?, updated_at = ?
         WHERE id = ? AND owner_id = ?`
      )
      .bind(
        toolkitSlug,
        input.authConfigId ?? null,
        displayLabel,
        input.authScheme ?? null,
        input.status,
        scopesJson,
        metadataJson,
        input.lastVerifiedAt ?? now,
        now,
        id,
        input.ownerId
      )
      .run();
  } else {
    await db
      .prepare(
        `INSERT INTO composio_connected_accounts (
          id, owner_id, toolkit_slug, composio_account_id, auth_config_id,
          display_label, auth_scheme, status, scopes_json, metadata_json,
          last_verified_at, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        id,
        input.ownerId,
        toolkitSlug,
        input.composioAccountId,
        input.authConfigId ?? null,
        displayLabel,
        input.authScheme ?? null,
        input.status,
        scopesJson,
        metadataJson,
        input.lastVerifiedAt ?? now,
        now,
        now
      )
      .run();
  }

  const saved = await getConnectedAccountForOwner(db, input.ownerId, id);
  if (!saved) {
    throw new Error("Failed to read back connected account record.");
  }
  return saved;
}

export async function disconnectConnectedAccountForOwner(
  db: D1Database,
  ownerId: string,
  idOrComposioId: string
): Promise<ComposioConnectedAccountRecord | null> {
  const existing = await getConnectedAccountForOwner(db, ownerId, idOrComposioId);
  if (!existing) return null;
  const now = new Date().toISOString();
  await db
    .prepare(
      `UPDATE composio_connected_accounts
       SET status = 'revoked', updated_at = ?
       WHERE id = ? AND owner_id = ?`
    )
    .bind(now, existing.id, ownerId)
    .run();
  return getConnectedAccountForOwner(db, ownerId, existing.id);
}

export async function recordExecutionAudit(
  db: D1Database,
  input: {
    ownerId: string;
    toolSlug: string;
    toolkitSlug: string;
    connectedAccountId?: string | null;
    riskLevel: ComposioRiskLevel;
    approvalRequired: boolean;
    approvalGranted: boolean;
    status: ComposioAuditStatus;
    requestSummary: Record<string, unknown>;
    responseSummary?: Record<string, unknown> | null;
    errorCode?: string | null;
    errorMessage?: string | null;
    durationMs: number;
    apiKeyForRedaction?: string;
  }
): Promise<string> {
  const id = `caud_${crypto.randomUUID()}`;
  const now = new Date().toISOString();
  const safeReq = JSON.stringify(sanitizeForAudit(input.requestSummary, input.apiKeyForRedaction));
  const safeRes =
    input.responseSummary !== undefined && input.responseSummary !== null
      ? JSON.stringify(sanitizeForAudit(input.responseSummary, input.apiKeyForRedaction))
      : null;
  const safeError = input.errorMessage
    ? redactComposioSecret(input.errorMessage, input.apiKeyForRedaction).slice(0, 400)
    : null;

  await db
    .prepare(
      `INSERT INTO composio_execution_audit (
        id, owner_id, tool_slug, toolkit_slug, connected_account_id,
        risk_level, approval_required, approval_granted, status,
        request_summary_json, response_summary_json, error_code, error_message,
        duration_ms, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      id,
      input.ownerId,
      input.toolSlug,
      input.toolkitSlug,
      input.connectedAccountId ?? null,
      input.riskLevel,
      input.approvalRequired ? 1 : 0,
      input.approvalGranted ? 1 : 0,
      input.status,
      safeReq,
      safeRes,
      input.errorCode ?? null,
      safeError,
      Math.max(0, Math.round(input.durationMs)),
      now
    )
    .run();
  return id;
}

export async function listExecutionAudits(
  db: D1Database,
  ownerId: string,
  limit = 30,
  offset = 0
): Promise<ComposioExecutionAuditRecord[]> {
  const normalizedLimit = Number.isFinite(limit) ? Math.trunc(limit) : 30;
  const normalizedOffset = Number.isFinite(offset) ? Math.trunc(offset) : 0;
  const safeLimit = Math.min(100, Math.max(1, normalizedLimit));
  const safeOffset = Math.min(100_000, Math.max(0, normalizedOffset));
  const result = await db
    .prepare(
      `SELECT * FROM composio_execution_audit
       WHERE owner_id = ?
       ORDER BY created_at DESC, id DESC
       LIMIT ? OFFSET ?`
    )
    .bind(ownerId, safeLimit, safeOffset)
    .all<Record<string, unknown>>();
  return (result.results ?? []).map(mapAuditRow);
}

export async function countExecutionAudits(
  db: D1Database,
  ownerId: string
): Promise<number> {
  const result = await db
    .prepare("SELECT COUNT(*) AS total FROM composio_execution_audit WHERE owner_id = ?")
    .bind(ownerId)
    .first<{ total: number }>();
  return Number(result?.total ?? 0);
}
