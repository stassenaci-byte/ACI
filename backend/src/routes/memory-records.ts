import { jsonError, jsonOk } from "../http/response.js";
import type { RouteContext } from "../http/router.js";
import { readJsonBody } from "../http/validation.js";
import { requireOwnerSession } from "../security/auth.js";

const LAYERS = new Set(["working", "episodic", "semantic", "procedural"]);

type MemoryBody = Record<string, unknown> & {
  layer?: string;
  title?: string;
  content_summary?: string;
};

export async function handleListMemoryRecords(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const query = ctx.url.searchParams.get("q")?.trim() ?? "";
  const layer = ctx.url.searchParams.get("layer")?.trim() ?? "";
  const limitRaw = ctx.url.searchParams.get("limit") ?? "30";
  const limit = Number(limitRaw);
  if (query.length > 200) {
    return jsonError(400, "INVALID_SEARCH_QUERY", "q must not exceed 200 characters.");
  }
  if (layer && !LAYERS.has(layer)) {
    return jsonError(400, "INVALID_MEMORY_LAYER", "layer must be working, episodic, semantic, or procedural.");
  }
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    return jsonError(400, "INVALID_LIMIT", "limit must be an integer between 1 and 100.");
  }

  const clauses = ["owner_id = ?"];
  const bindings: (string | number)[] = [auth.owner.ownerId];
  if (layer) {
    clauses.push("layer = ?");
    bindings.push(layer);
  }
  if (query) {
    clauses.push("(instr(lower(title), lower(?)) > 0 OR instr(lower(content_summary), lower(?)) > 0)");
    bindings.push(query, query);
  }
  bindings.push(limit);

  const result = await ctx.env.DB.prepare(
    `SELECT id, layer, title, content_summary, created_at, updated_at
     FROM knowledge_records WHERE ${clauses.join(" AND ")}
     ORDER BY updated_at DESC, created_at DESC, id ASC LIMIT ?`
  ).bind(...bindings).all();

  return jsonOk({
    records: result.results,
    result_count: result.results.length,
    search_mode: query ? "case_insensitive_substring" : "list",
  });
}

export async function handleCreateMemoryRecord(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const parsed = await readJsonBody<MemoryBody>(ctx.request);
  if (!parsed.ok) return jsonError(400, "INVALID_REQUEST", parsed.error);

  const layer = typeof parsed.data.layer === "string" ? parsed.data.layer.trim() : "";
  const title = typeof parsed.data.title === "string" ? parsed.data.title.trim() : "";
  const summary = typeof parsed.data.content_summary === "string" ? parsed.data.content_summary.trim() : "";
  if (!LAYERS.has(layer)) {
    return jsonError(400, "INVALID_MEMORY_LAYER", "layer must be working, episodic, semantic, or procedural.");
  }
  if (!title || title.length > 200 || /[\u0000-\u001f\u007f]/.test(title)) {
    return jsonError(400, "INVALID_TITLE", "title must be 1–200 characters without control characters.");
  }
  if (!summary || summary.length > 2000) {
    return jsonError(400, "INVALID_CONTENT", "content_summary must be 1–2,000 characters.");
  }

  const id = crypto.randomUUID();
  const now = Date.now();
  await ctx.env.DB.prepare(
    `INSERT INTO knowledge_records
      (id, owner_id, layer, title, content_summary, r2_bucket, r2_key, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, NULL, NULL, ?, ?)`
  ).bind(id, auth.owner.ownerId, layer, title, summary, now, now).run();

  return jsonOk({
    record: {
      id, layer, title, content_summary: summary,
      created_at: now, updated_at: now,
      storage: "d1_text_only",
    },
  }, 201);
}

export async function handleGetMemoryRecord(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const id = ctx.params.recordId?.trim();
  if (!id || id.length > 128) {
    return jsonError(400, "INVALID_MEMORY_ID", "A valid memory record ID is required.");
  }
  const record = await ctx.env.DB.prepare(
    `SELECT id, layer, title, content_summary, created_at, updated_at
     FROM knowledge_records WHERE id = ? AND owner_id = ? LIMIT 1`
  ).bind(id, auth.owner.ownerId).first();
  if (!record) return jsonError(404, "MEMORY_NOT_FOUND", "Memory record not found.");

  const sources = await ctx.env.DB.prepare(
    `SELECT p.id, p.source_type, p.drive_slot_index, p.drive_file_id,
            p.source_uri, p.excerpt_note, p.created_at
     FROM knowledge_provenance p
     INNER JOIN knowledge_records k ON k.id = p.knowledge_id
     WHERE p.knowledge_id = ? AND k.owner_id = ?
     ORDER BY p.created_at ASC`
  ).bind(id, auth.owner.ownerId).all();

  return jsonOk({ record, sources: sources.results });
}

export async function handleDeleteMemoryRecord(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const id = ctx.params.recordId?.trim();
  if (!id || id.length > 128) {
    return jsonError(400, "INVALID_MEMORY_ID", "A valid memory record ID is required.");
  }
  const deleted = await ctx.env.DB.prepare(
    "DELETE FROM knowledge_records WHERE id = ? AND owner_id = ?"
  ).bind(id, auth.owner.ownerId).run();

  if ((deleted.meta?.changes ?? 0) === 0) {
    return jsonError(404, "MEMORY_NOT_FOUND", "Memory record not found.");
  }
  return jsonOk({ deleted: true, id });
}

export async function handleUpdateMemoryRecord(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const id = ctx.params.recordId?.trim();
  if (!id || id.length > 128) {
    return jsonError(400, "INVALID_MEMORY_ID", "A valid memory record ID is required.");
  }
  const parsed = await readJsonBody<MemoryBody>(ctx.request);
  if (!parsed.ok) return jsonError(400, "INVALID_REQUEST", parsed.error);

  const layer = typeof parsed.data.layer === "string" ? parsed.data.layer.trim() : "";
  const title = typeof parsed.data.title === "string" ? parsed.data.title.trim() : "";
  const summary = typeof parsed.data.content_summary === "string" ? parsed.data.content_summary.trim() : "";
  if (!LAYERS.has(layer)) {
    return jsonError(400, "INVALID_MEMORY_LAYER", "layer must be working, episodic, semantic, or procedural.");
  }
  if (!title || title.length > 200 || /[\u0000-\u001f\u007f]/.test(title)) {
    return jsonError(400, "INVALID_TITLE", "title must be 1–200 characters without control characters.");
  }
  if (!summary || summary.length > 2000) {
    return jsonError(400, "INVALID_CONTENT", "content_summary must be 1–2,000 characters.");
  }

  const now = Date.now();
  const result = await ctx.env.DB.prepare(
    `UPDATE knowledge_records
     SET layer = ?, title = ?, content_summary = ?, updated_at = ?
     WHERE id = ? AND owner_id = ?`
  ).bind(layer, title, summary, now, id, auth.owner.ownerId).run();
  if ((result.meta?.changes ?? 0) === 0) {
    return jsonError(404, "MEMORY_NOT_FOUND", "Memory record not found.");
  }
  const updatedRecord = await ctx.env.DB.prepare(
    "SELECT created_at FROM knowledge_records WHERE id = ? AND owner_id = ? LIMIT 1"
  ).bind(id, auth.owner.ownerId).first<{ created_at: number }>();
  if (!updatedRecord) {
    return jsonError(404, "MEMORY_NOT_FOUND", "Memory record not found.");
  }
  return jsonOk({
    record: {
      id,
      layer,
      title,
      content_summary: summary,
      created_at: updatedRecord.created_at,
      updated_at: now,
    },
  });
}
