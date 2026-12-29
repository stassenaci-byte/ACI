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
