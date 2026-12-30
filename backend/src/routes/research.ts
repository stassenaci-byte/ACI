import {
  conductDeepResearch,
  listRegisteredResearchSources,
} from "../ai/research-engine.js";
import { jsonError, jsonOk } from "../http/response.js";
import type { RouteContext } from "../http/router.js";
import { readJsonBody } from "../http/validation.js";
import { requireOwnerSession } from "../security/auth.js";

export async function handleListResearchSources(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const sources = listRegisteredResearchSources();
  return jsonOk({
    zero_cost_only: true,
    total_sources: sources.length,
    sources,
  });
}

export async function handleConductResearch(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const parsed = await readJsonBody<{
    query?: string;
    sources?: string[];
    max_items?: number;
    bypass_cache?: boolean;
  }>(ctx.request);
  if (!parsed.ok) return jsonError(400, "INVALID_REQUEST", parsed.error);

  const query = String(parsed.data.query ?? "").trim();
  if (query.length < 2 || query.length > 400) {
    return jsonError(400, "INVALID_QUERY", "query must be between 2 and 400 characters.");
  }

  const report = await conductDeepResearch(query, {
    requestedSources: Array.isArray(parsed.data.sources)
      ? parsed.data.sources.filter((s): s is string => typeof s === "string")
      : undefined,
    maxItems: typeof parsed.data.max_items === "number" ? parsed.data.max_items : 10,
    bypassCache: parsed.data.bypass_cache === true,
    fetchImpl: ctx.fetchImpl,
  });

  return jsonOk(report);
}

export async function handleSynthesizeKnowledge(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const parsed = await readJsonBody<{
    documents?: Array<{
      id?: string;
      title?: string;
      summary?: string;
      source_id?: string;
      evidence_class?: string;
      reliability_score?: number;
    }>;
    concept_pairs?: Array<{ from: string; to: string }>;
  }>(ctx.request);
  if (!parsed.ok) return jsonError(400, "INVALID_REQUEST", parsed.error);

  const docs = Array.isArray(parsed.data.documents) ? parsed.data.documents : [];
  if (docs.length === 0) {
    return jsonError(400, "INVALID_DOCUMENTS", "documents must be a non-empty array.");
  }

  const { synthesizeKnowledgeGraph } = await import("../ai/knowledge-synthesis-engine.js");
  const normalized = docs.slice(0, 60).map((d, i) => ({
    id: String(d.id ?? `doc_${i + 1}`),
    title: String(d.title ?? "").slice(0, 300),
    summary: String(d.summary ?? "").slice(0, 2000),
    source_id: String(d.source_id ?? `source_${i + 1}`).slice(0, 80),
    evidence_class: typeof d.evidence_class === "string" ? d.evidence_class : undefined,
    reliability_score: typeof d.reliability_score === "number" ? d.reliability_score : undefined,
  }));
  const pairs = Array.isArray(parsed.data.concept_pairs)
    ? parsed.data.concept_pairs
        .filter((p) => typeof p?.from === "string" && typeof p?.to === "string")
        .slice(0, 8)
    : undefined;

  return jsonOk(synthesizeKnowledgeGraph(normalized, { conceptPairs: pairs }));
}
