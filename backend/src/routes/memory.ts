import { retrieveRelevantMemoryContext } from "../ai/memory-retrieval.js";
import {
  FREE_LIVE_SOURCES,
  getTrustedSystemTime,
  retrieveLiveKnowledge,
} from "../ai/knowledge-freshness.js";
import { getGitHubToken } from "../env.js";
import { getMemorySummaryForOwner } from "../db/knowledge.js";
import {
  getFreshnessStatusCounts,
  getLastSuccessfulRetrieval,
  listKnowledgeVersions,
  listOutdatedMemoryItems,
  listRecentRetrievalLogs,
  logKnowledgeRetrievalAttempts,
  recordKnowledgeRefreshError,
  upsertFreshKnowledgeRecord,
} from "../db/knowledge-freshness.js";
import {
  archiveMemoryItem,
  createMemoryItem,
  getMemoryItemById,
  getMemoryItemCounts,
  listMemoryItems,
  updateMemoryItem,
  VALID_MEMORY_SOURCE_TYPES,
  VALID_MEMORY_TYPES,
  VALID_MEMORY_VERIFICATION_STATUSES,
  type MemorySourceType,
  type MemoryType,
  type MemoryVerificationStatus,
} from "../db/memory.js";
import { jsonError, jsonOk } from "../http/response.js";
import type { RouteContext } from "../http/router.js";
import { readJsonBody } from "../http/validation.js";
import { requireOwnerSession } from "../security/auth.js";

function extraSecrets(env: RouteContext["env"]): string[] {
  return [
    env.GEMINI_API_KEY,
    getGitHubToken(env),
    env.TOKEN_ENCRYPTION_KEY,
    env.GOOGLE_OAUTH_CLIENT_SECRET,
    env.ACI_BOOTSTRAP_SECRET,
  ].filter((v): v is string => typeof v === "string" && v.trim().length > 0);
}

export async function handleMemorySummary(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const [summary, itemCounts, convRow, evalRow] = await Promise.all([
    getMemorySummaryForOwner(ctx.env.DB, auth.owner.ownerId),
    getMemoryItemCounts(ctx.env.DB, auth.owner.ownerId),
    ctx.env.DB.prepare(
      `SELECT COUNT(*) AS cnt FROM chat_conversations WHERE owner_id = ? AND archived_at IS NULL`
    )
      .bind(auth.owner.ownerId)
      .first<{ cnt: number }>(),
    ctx.env.DB.prepare(
      `SELECT COUNT(*) AS total,
              SUM(CASE WHEN verdict IN ('weak', 'needs_review') THEN 1 ELSE 0 END) AS flagged
       FROM chat_response_evaluations
       WHERE owner_id = ?`
    )
      .bind(auth.owner.ownerId)
      .first<{ total: number; flagged: number | null }>(),
  ]);

  return jsonOk({
    episodic: summary.episodic,
    semantic: summary.semantic,
    procedural: summary.procedural,
    personal_memory: itemCounts.personal_memory,
    project_knowledge: itemCounts.project_knowledge,
    learned_procedure: itemCounts.learned_procedure,
    verified_improvement: itemCounts.verified_improvement,
    total_memories: itemCounts.total_active,
    conversation_count: Number(convRow?.cnt ?? 0),
    evaluations_count: Number(evalRow?.total ?? 0),
    weak_evaluations_count: Number(evalRow?.flagged ?? 0),
  });
}

export async function handleListMemoryItems(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const url = new URL(ctx.request.url);
  const rawType = url.searchParams.get("type")?.trim() ?? "";
  const rawStatus = url.searchParams.get("status")?.trim() ?? "";
  const q = url.searchParams.get("q")?.trim() || undefined;
  const includeArchived = url.searchParams.get("include_archived") === "true";
  const limit = Number(url.searchParams.get("limit") ?? 60);

  if (rawType && !VALID_MEMORY_TYPES.has(rawType as MemoryType)) {
    return jsonError(400, "INVALID_MEMORY_TYPE", "Invalid memory type filter.");
  }
  if (rawStatus && !VALID_MEMORY_VERIFICATION_STATUSES.has(rawStatus as MemoryVerificationStatus)) {
    return jsonError(400, "INVALID_VERIFICATION_STATUS", "Invalid verification status filter.");
  }

  const items = await listMemoryItems(ctx.env.DB, auth.owner.ownerId, {
    memoryType: rawType ? (rawType as MemoryType) : undefined,
    verificationStatus: rawStatus ? (rawStatus as MemoryVerificationStatus) : undefined,
    query: q,
    includeArchived,
    limit: Number.isFinite(limit) ? limit : 60,
  });

  return jsonOk({ items });
}

interface CreateMemoryBody extends Record<string, unknown> {
  memory_type?: string;
  title?: string;
  content?: string;
  source_type?: string;
  source_ref?: string | null;
  confidence?: number;
  verification_status?: string;
  tags?: string[];
}

export async function handleCreateMemoryItem(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const parsed = await readJsonBody<CreateMemoryBody>(ctx.request);
  if (!parsed.ok) return jsonError(400, "INVALID_REQUEST", parsed.error);

  const body = parsed.data;
  const memoryType = String(body.memory_type ?? "").trim() as MemoryType;
  if (!VALID_MEMORY_TYPES.has(memoryType)) {
    return jsonError(
      400,
      "INVALID_MEMORY_TYPE",
      "memory_type must be one of personal_memory, project_knowledge, learned_procedure, verified_improvement."
    );
  }
  const title = String(body.title ?? "").trim();
  const content = String(body.content ?? "").trim();
  if (!title || !content) {
    return jsonError(400, "INVALID_REQUEST", "Both title and content are required.");
  }

  const sourceType = body.source_type
    ? (String(body.source_type).trim() as MemorySourceType)
    : "owner_input";
  if (!VALID_MEMORY_SOURCE_TYPES.has(sourceType)) {
    return jsonError(400, "INVALID_SOURCE_TYPE", "Invalid source_type.");
  }

  const verificationStatus = body.verification_status
    ? (String(body.verification_status).trim() as MemoryVerificationStatus)
    : "unverified";
  if (!VALID_MEMORY_VERIFICATION_STATUSES.has(verificationStatus)) {
    return jsonError(400, "INVALID_VERIFICATION_STATUS", "Invalid verification_status.");
  }

  const item = await createMemoryItem(ctx.env.DB, {
    ownerId: auth.owner.ownerId,
    memoryType,
    title,
    content,
    sourceType,
    sourceRef: typeof body.source_ref === "string" ? body.source_ref : null,
    confidence: typeof body.confidence === "number" ? body.confidence : 70,
    verificationStatus,
    tags: Array.isArray(body.tags) ? body.tags.map(String) : [],
    extraSecrets: extraSecrets(ctx.env),
  });

  return jsonOk({ item }, 201);
}

interface UpdateMemoryBody extends Record<string, unknown> {
  memory_type?: string;
  title?: string;
  content?: string;
  source_ref?: string | null;
  confidence?: number;
  verification_status?: string;
  tags?: string[];
  archived?: boolean;
}

export async function handleUpdateMemoryItem(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const itemId = ctx.params.itemId?.trim();
  if (!itemId) return jsonError(400, "INVALID_ITEM_ID", "itemId is required.");

  const parsed = await readJsonBody<UpdateMemoryBody>(ctx.request);
  if (!parsed.ok) return jsonError(400, "INVALID_REQUEST", parsed.error);

  const body = parsed.data;
  if (body.memory_type !== undefined && !VALID_MEMORY_TYPES.has(body.memory_type as MemoryType)) {
    return jsonError(400, "INVALID_MEMORY_TYPE", "Invalid memory_type.");
  }
  if (
    body.verification_status !== undefined &&
    !VALID_MEMORY_VERIFICATION_STATUSES.has(body.verification_status as MemoryVerificationStatus)
  ) {
    return jsonError(400, "INVALID_VERIFICATION_STATUS", "Invalid verification_status.");
  }

  const updated = await updateMemoryItem(ctx.env.DB, auth.owner.ownerId, itemId, {
    memoryType: body.memory_type as MemoryType | undefined,
    title: typeof body.title === "string" ? body.title : undefined,
    content: typeof body.content === "string" ? body.content : undefined,
    sourceRef: body.source_ref === undefined ? undefined : (body.source_ref ? String(body.source_ref) : null),
    confidence: typeof body.confidence === "number" ? body.confidence : undefined,
    verificationStatus: body.verification_status as MemoryVerificationStatus | undefined,
    tags: Array.isArray(body.tags) ? body.tags.map(String) : undefined,
    archived: typeof body.archived === "boolean" ? body.archived : undefined,
    extraSecrets: extraSecrets(ctx.env),
  });

  if (!updated) return jsonError(404, "MEMORY_NOT_FOUND", "Memory item not found.");
  return jsonOk({ item: updated });
}

export async function handleArchiveMemoryItem(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const itemId = ctx.params.itemId?.trim();
  if (!itemId) return jsonError(400, "INVALID_ITEM_ID", "itemId is required.");

  const archived = await archiveMemoryItem(ctx.env.DB, auth.owner.ownerId, itemId);
  if (!archived) return jsonError(404, "MEMORY_NOT_FOUND", "Memory item not found.");
  return jsonOk({ archived: true, id: itemId });
}

export async function handleRetrieveMemoryContext(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const parsed = await readJsonBody<{ query?: string; max_items?: number; max_chars?: number }>(
    ctx.request
  );
  if (!parsed.ok) return jsonError(400, "INVALID_REQUEST", parsed.error);

  const query = String(parsed.data.query ?? "").trim();
  if (!query) return jsonError(400, "INVALID_QUERY", "query is required.");

  const result = await retrieveRelevantMemoryContext(ctx.env.DB, auth.owner.ownerId, query, {
    maxItems: parsed.data.max_items,
    maxChars: parsed.data.max_chars,
    extraSecrets: extraSecrets(ctx.env),
  });

  return jsonOk({
    items: result.items,
    quarantined_count: result.quarantinedCount,
    char_count: result.charCount,
    context_block: result.contextBlock,
  });
}

export async function handleListResponseEvaluations(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const url = new URL(ctx.request.url);
  const verdict = url.searchParams.get("verdict")?.trim();
  const limit = Math.min(100, Math.max(1, Number(url.searchParams.get("limit") ?? 40)));
  const clauses = ["owner_id = ?"];
  const params: unknown[] = [auth.owner.ownerId];
  if (verdict && ["strong", "acceptable", "needs_review", "weak"].includes(verdict)) {
    clauses.push("verdict = ?");
    params.push(verdict);
  }
  params.push(limit);

  const res = await ctx.env.DB.prepare(
    `SELECT id, conversation_id, turn_id, overall_score, completeness_score,
            evidence_score, risk_score, verdict, flags_json, issues_json,
            linked_proposal_id, created_at
     FROM chat_response_evaluations
     WHERE ${clauses.join(" AND ")}
     ORDER BY created_at DESC, rowid DESC
     LIMIT ?`
  )
    .bind(...params)
    .all<{
      id: string;
      conversation_id: string;
      turn_id: string;
      overall_score: number;
      completeness_score: number;
      evidence_score: number;
      risk_score: number;
      verdict: string;
      flags_json: string;
      issues_json: string;
      linked_proposal_id: string | null;
      created_at: number;
    }>();

  return jsonOk({
    evaluations: res.results.map((r) => {
      let flags: string[] = [];
      let issues: string[] = [];
      try { flags = JSON.parse(r.flags_json); } catch { flags = []; }
      try { issues = JSON.parse(r.issues_json); } catch { issues = []; }
      return {
        id: r.id,
        conversation_id: r.conversation_id,
        turn_id: r.turn_id,
        overall_score: Number(r.overall_score),
        completeness_score: Number(r.completeness_score),
        evidence_score: Number(r.evidence_score),
        risk_score: Number(r.risk_score),
        verdict: r.verdict,
        flags,
        issues,
        linked_proposal_id: r.linked_proposal_id,
        created_at: Number(r.created_at),
      };
    }),
  });
}

function knowledgeFreshnessSchemaUnavailable(): Response {
  return jsonError(
    503,
    "KNOWLEDGE_FRESHNESS_SCHEMA_NOT_READY",
    "Knowledge freshness storage is not ready on this Worker. Apply the additive D1 migration 0011_knowledge_freshness_and_retrieval.sql before using freshness status, refresh, or revision history."
  );
}

export async function handleKnowledgeFreshnessStatus(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const clock = getTrustedSystemTime();
  let counts;
  let lastSuccess;
  let recentLogs;
  let outdatedItems;
  try {
    [counts, lastSuccess, recentLogs, outdatedItems] = await Promise.all([
      getFreshnessStatusCounts(ctx.env.DB, auth.owner.ownerId, clock.epochMs),
      getLastSuccessfulRetrieval(ctx.env.DB, auth.owner.ownerId),
      listRecentRetrievalLogs(ctx.env.DB, auth.owner.ownerId, 15),
      listOutdatedMemoryItems(ctx.env.DB, auth.owner.ownerId, 10, clock.epochMs),
    ]);
  } catch {
    return knowledgeFreshnessSchemaUnavailable();
  }

  let freshnessStorageReady = false;
  try {
    const [tables, columns] = await Promise.all([
      ctx.env.DB.prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('knowledge_versions', 'knowledge_retrieval_logs')"
      ).all<{ name: string }>(),
      ctx.env.DB.prepare("PRAGMA table_info(memory_items)").all<{ name: string }>(),
    ]);
    const tableNames = new Set(tables.results.map((row) => row.name));
    const columnNames = new Set(columns.results.map((row) => row.name));
    const requiredColumns = [
      "source_url",
      "freshness_status",
      "published_at",
      "retrieved_at",
      "last_verified_at",
      "expires_at",
      "superseded_by_id",
      "revision_number",
      "last_refresh_error",
    ];
    freshnessStorageReady =
      tableNames.has("knowledge_versions") &&
      tableNames.has("knowledge_retrieval_logs") &&
      requiredColumns.every((column) => columnNames.has(column));
  } catch {
    freshnessStorageReady = false;
  }

  return jsonOk({
    storage_ready: freshnessStorageReady,
    storage_warning: freshnessStorageReady
      ? null
      : "Persistent freshness metadata, retrieval logs, and revision history require D1 migration 0011_knowledge_freshness_and_retrieval.sql.",
    current_utc_time: clock.isoUtc,
    current_date_utc: clock.dateUtc,
    current_epoch_ms: clock.epochMs,
    fixed_cutoff_date: null,
    march_2026_hardcoded: false,
    live_retrieval_available: true,
    zero_cost_only: true,
    sources: FREE_LIVE_SOURCES.map((s) => ({
      id: s.id,
      name: s.name,
      categories: s.categories,
      host: s.host,
      reliability_score: s.reliabilityScore,
      requires_key: s.requiresKey,
    })),
    counts,
    last_successful_retrieval: lastSuccess,
    recent_logs: recentLogs,
    needs_review_items: outdatedItems.map((item) => ({
      id: item.id,
      title: item.title,
      freshness_status: item.freshness_status,
      verification_status: item.verification_status,
      source_url: item.source_url,
      source_ref: item.source_ref,
      last_verified_at: item.last_verified_at,
      expires_at: item.expires_at,
      revision_number: item.revision_number,
      last_refresh_error: item.last_refresh_error,
    })),
  });
}

export async function handleLiveRetrieveKnowledge(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const parsed = await readJsonBody<{
    query?: string;
    sources?: string[];
    persist?: boolean;
    max_items?: number;
  }>(ctx.request);
  if (!parsed.ok) return jsonError(400, "INVALID_REQUEST", parsed.error);

  const query = String(parsed.data.query ?? "").trim();
  if (!query || query.length > 500) {
    return jsonError(400, "INVALID_QUERY", "query must be between 1 and 500 characters.");
  }

  const secrets = extraSecrets(ctx.env);
  const result = await retrieveLiveKnowledge(query, {
    fetchImpl: ctx.fetchImpl,
    requestedSources: Array.isArray(parsed.data.sources) ? parsed.data.sources.map(String) : undefined,
    maxItems: typeof parsed.data.max_items === "number" ? parsed.data.max_items : 5,
    extraSecrets: secrets,
  });

  let auditLogPersisted = false;
  try {
    auditLogPersisted = await logKnowledgeRetrievalAttempts(
      ctx.env.DB,
      auth.owner.ownerId,
      query,
      result.attempts,
      secrets
    );
  } catch {
    auditLogPersisted = false;
  }

  let persistenceErrorCount = 0;
  const persistenceResults: Array<{
    title: string;
    action: string;
    memory_item_id: string;
    revision_number: number;
    reason: string;
  }> = [];

  if (parsed.data.persist !== false && result.items.length > 0) {
    for (const item of result.items) {
      try {
        const saved = await upsertFreshKnowledgeRecord(ctx.env.DB, auth.owner.ownerId, item, {
          extraSecrets: secrets,
          nowMs: result.currentEpochMs,
        });
        persistenceResults.push({
          title: item.title,
          action: saved.action,
          memory_item_id: saved.memoryItemId,
          revision_number: saved.revisionNumber,
          reason: saved.reason,
        });
      } catch {
        persistenceErrorCount += 1;
      }
    }
  }

  return jsonOk({
    query: result.query,
    current_utc_time: result.currentUtcTime,
    is_time_sensitive: result.isTimeSensitive,
    disclosure: result.disclosure,
    quarantined_count: result.quarantinedCount,
    succeeded_count: result.succeededCount,
    failed_count: result.failedCount,
    items: result.items.map((item) => ({
      source_id: item.sourceId,
      source_name: item.sourceName,
      source_tier: item.sourceTier,
      reliability_score: item.reliabilityScore,
      title: item.title,
      summary: item.summary,
      source_url: item.sourceUrl,
      published_at: item.publishedAt,
      retrieved_at: item.retrievedAt,
      last_verified_at: item.lastVerifiedAt,
      expires_at: item.expiresAt,
      confidence: item.confidence,
      freshness_status: item.freshnessStatus,
    })),
    attempts: result.attempts,
    persisted: persistenceResults,
    audit_log_persisted: auditLogPersisted,
    persistence_available: auditLogPersisted && persistenceErrorCount === 0,
    persistence_warning: auditLogPersisted && persistenceErrorCount === 0
      ? null
      : "Live retrieval completed, but saving its audit/history requires D1 migration 0011.",
  });
}

export async function handleRefreshOutdatedKnowledge(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const parsed = await readJsonBody<{ limit?: number }>(ctx.request);
  const limit = parsed.ok && typeof parsed.data.limit === "number"
    ? Math.min(8, Math.max(1, Math.round(parsed.data.limit)))
    : 5;

  const clock = getTrustedSystemTime();
  const secrets = extraSecrets(ctx.env);
  let candidates;
  try {
    candidates = await listOutdatedMemoryItems(ctx.env.DB, auth.owner.ownerId, limit, clock.epochMs);
  } catch {
    return knowledgeFreshnessSchemaUnavailable();
  }

  const outcomes: Array<{
    memory_item_id: string;
    title: string;
    outcome: "updated" | "kept_existing" | "flagged_conflict" | "refresh_failed";
    reason: string;
  }> = [];

  for (const item of candidates) {
    const result = await retrieveLiveKnowledge(item.title, {
      fetchImpl: ctx.fetchImpl,
      nowMs: clock.epochMs,
      maxItems: 2,
      extraSecrets: secrets,
    });
    try {
      const auditSaved = await logKnowledgeRetrievalAttempts(
        ctx.env.DB,
        auth.owner.ownerId,
        item.title,
        result.attempts,
        secrets
      );
      if (!auditSaved) return knowledgeFreshnessSchemaUnavailable();
    } catch {
      return knowledgeFreshnessSchemaUnavailable();
    }

    const best = result.items[0];
    if (!best) {
      const reason = result.disclosure || "No authoritative live source returned matching data.";
      try {
        await recordKnowledgeRefreshError(ctx.env.DB, auth.owner.ownerId, item.id, reason, clock.epochMs);
      } catch {
        return knowledgeFreshnessSchemaUnavailable();
      }
      outcomes.push({
        memory_item_id: item.id,
        title: item.title,
        outcome: "refresh_failed",
        reason,
      });
      continue;
    }

    let updated;
    try {
      updated = await upsertFreshKnowledgeRecord(ctx.env.DB, auth.owner.ownerId, best, {
        extraSecrets: secrets,
        nowMs: clock.epochMs,
      });
    } catch {
      return knowledgeFreshnessSchemaUnavailable();
    }
    outcomes.push({
      memory_item_id: item.id,
      title: item.title,
      outcome: updated.action === "created" ? "updated" : updated.action,
      reason: updated.reason,
    });
  }

  return jsonOk({
    checked_at: clock.isoUtc,
    checked_count: candidates.length,
    updated_count: outcomes.filter((o) => o.outcome === "updated").length,
    kept_count: outcomes.filter((o) => o.outcome === "kept_existing").length,
    conflict_count: outcomes.filter((o) => o.outcome === "flagged_conflict").length,
    failed_count: outcomes.filter((o) => o.outcome === "refresh_failed").length,
    outcomes,
  });
}

export async function handleGetMemoryItemVersions(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const itemId = ctx.params.itemId?.trim();
  if (!itemId) return jsonError(400, "INVALID_ITEM_ID", "itemId is required.");

  const existing = await getMemoryItemById(ctx.env.DB, auth.owner.ownerId, itemId);
  if (!existing) return jsonError(404, "MEMORY_NOT_FOUND", "Memory item not found.");

  let versions;
  try {
    versions = await listKnowledgeVersions(ctx.env.DB, auth.owner.ownerId, itemId, 30);
  } catch {
    return knowledgeFreshnessSchemaUnavailable();
  }
  return jsonOk({
    item_id: itemId,
    title: existing.title,
    versions,
  });
}


/**
 * Deterministic, provenance-preserving memory compaction.
 * Derived summaries remain unverified; compaction never promotes evidence status.
 */
export async function handleCompactMemory(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const candidates = await listMemoryItems(ctx.env.DB, auth.owner.ownerId, {
    includeArchived: false,
    limit: 120,
  });
  const eligible = candidates.filter((item) =>
    !item.tags.includes("aci-compacted") &&
    ["personal_memory", "project_knowledge", "learned_procedure", "verified_improvement"].includes(item.memory_type)
  );
  if (eligible.length < 2) {
    return jsonOk({ status: "insufficient_sources", source_count: eligible.length, compacted: false });
  }

  const { compactMemoryEvidence } = await import("../ai/memory-compaction.js");
  const compacted = compactMemoryEvidence(eligible, {
    maxSources: 24,
    maxChars: 6800,
    extraSecrets: extraSecrets(ctx.env),
  });
  if (!compacted.content || compacted.sourceIds.length < 2) {
    return jsonOk({
      status: "no_compactable_evidence",
      source_count: eligible.length,
      quarantined_count: compacted.quarantinedCount,
      compacted: false,
    });
  }

  const sourceRef = `memory-compaction:v1:${compacted.fingerprint}`;
  const existing = eligible.find((item) => item.source_ref === sourceRef);
  if (existing) {
    return jsonOk({
      status: "already_current",
      compacted: false,
      memory_item_id: existing.id,
      source_count: compacted.sourceIds.length,
      duplicate_count: compacted.duplicateCount,
      quarantined_count: compacted.quarantinedCount,
    });
  }

  const item = await createMemoryItem(ctx.env.DB, {
    ownerId: auth.owner.ownerId,
    memoryType: "project_knowledge",
    title: "Compacted owner knowledge",
    content: compacted.content,
    sourceType: "conversation",
    sourceRef,
    confidence: 60,
    verificationStatus: "unverified",
    tags: ["aci-compacted", "provenance-preserved", "unverified"],
    extraSecrets: extraSecrets(ctx.env),
  });

  return jsonOk({
    status: "created",
    compacted: true,
    memory_item_id: item.id,
    source_count: compacted.sourceIds.length,
    source_ids: compacted.sourceIds,
    duplicate_count: compacted.duplicateCount,
    quarantined_count: compacted.quarantinedCount,
    content_chars: item.content.length,
    verification_status: item.verification_status,
    fingerprint: compacted.fingerprint,
  }, 201);
}
