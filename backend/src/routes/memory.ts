import { retrieveRelevantMemoryContext } from "../ai/memory-retrieval.js";
import { getGitHubToken } from "../env.js";
import { getMemorySummaryForOwner } from "../db/knowledge.js";
import {
  archiveMemoryItem,
  createMemoryItem,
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
