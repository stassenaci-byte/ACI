import { requireOwnerSession } from "../security/auth.js";
import {
  type ComposioSyncScope,
  syncComposioCatalog,
} from "../ai/composio-catalog-sync.js";
import {
  discoverComposioCapabilities,
  executeComposioAction,
} from "../ai/composio-intelligence.js";
import {
  countExecutionAudits,
  disconnectConnectedAccountForOwner,
  getCatalogCounts,
  getLatestSyncRun,
  getToolDetail,
  getToolkitWithTools,
  listConnectedAccountsForOwner,
  listExecutionAudits,
  listSyncRuns,
  normalizeComposioAccountStatus,
  searchToolkits,
  upsertConnectedAccountRecord,
} from "../db/composio.js";
import { inspectComposioConfig } from "../env.js";
import { authorizeOwnerComposioToolkit } from "../integrations/composio-sdk.js";
import { jsonError, jsonOk, jsonResponse } from "../http/response.js";
import { readJsonBody } from "../http/validation.js";
import type { RouteContext } from "../http/router.js";
import {
  ComposioClient,
  ComposioClientError,
  redactComposioSecret,
} from "../integrations/composio-client.js";

function parsePositiveInt(raw: string | null, fallback: number, min: number, max: number): number {
  if (!raw || typeof raw !== "string") return fallback;
  const trimmed = raw.trim();
  if (!trimmed) return fallback;
  const parsed = Number.parseInt(trimmed, 10);
  return Number.isFinite(parsed) ? Math.min(max, Math.max(min, parsed)) : fallback;
}

export async function handleComposioStatus(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const config = inspectComposioConfig(ctx.env);
  const [counts, latestSyncRun, recentSyncRuns] = await Promise.all([
    getCatalogCounts(ctx.env.DB, auth.owner.ownerId),
    getLatestSyncRun(ctx.env.DB, auth.owner.ownerId),
    listSyncRuns(ctx.env.DB, auth.owner.ownerId, 5),
  ]);

  return jsonOk({
    configured: config.configured,
    api_version: config.apiVersion,
    base_url: config.baseUrl,
    default_sync_max_pages: config.defaultSyncMaxPages,
    note: config.note,
    auto_connect_enabled: false,
    google_drive_affected: false,
    counts,
    latest_sync_run: latestSyncRun,
    recent_sync_runs: recentSyncRuns,
  });
}

export async function handleComposioSync(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const body = await readJsonBody<{
    scope?: string;
    toolkit_slug?: string;
    include_tools?: boolean;
    max_pages?: number;
    page_limit?: number;
    start_cursor?: string;
  }>(ctx.request);

  const rawScope = body.ok && typeof body.data.scope === "string" ? body.data.scope.trim().toLowerCase() : "";
  const toolkitSlug =
    body.ok && typeof body.data.toolkit_slug === "string" && body.data.toolkit_slug.trim()
      ? body.data.toolkit_slug.trim().toLowerCase()
      : undefined;

  const scope: ComposioSyncScope =
    rawScope === "toolkits" || rawScope === "tools" || rawScope === "all"
      ? (rawScope as ComposioSyncScope)
      : "all";

  const maxPages = body.ok && typeof body.data.max_pages === "number" 
    ? Math.min(100, Math.max(1, Math.floor(body.data.max_pages))) 
    : 10;

  const pageLimit = body.ok && typeof body.data.page_limit === "number" 
    ? Math.min(100, Math.max(1, Math.floor(body.data.page_limit))) 
    : 50;

  const includeTools = body.ok ? Boolean(body.data.include_tools) : true;
  const startCursor = body.ok && typeof body.data.start_cursor === "string" ? body.data.start_cursor.trim() : undefined;

  try {
    const run = await syncComposioCatalog(ctx.env.DB, ctx.env, auth.owner.ownerId, {
      scope,
      toolkitSlug,
      includeTools,
      maxPages,
      pageLimit,
      startCursor,
    });
    return jsonOk(run);
  } catch (err: any) {
    return jsonError(err instanceof Error ? err.message : String(err), 500);
  }
}

export async function handleComposioToolkitsSearch(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const url = new URL(ctx.request.url);
  const query = url.searchParams.get("q") || "";
  const category = url.searchParams.get("category") || undefined;
  const limit = parsePositiveInt(url.searchParams.get("limit"), 20, 1, 100);
  const offset = parsePositiveInt(url.searchParams.get("offset"), 0, 0, 10000);

  const results = await searchToolkits(ctx.env.DB, auth.owner.ownerId, {
    query,
    category,
    limit,
    offset,
  });

  return jsonOk(results);
}

export async function handleComposioToolkitDetail(ctx: RouteContext, toolkitSlug: string): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const detail = await getToolkitWithTools(ctx.env.DB, auth.owner.ownerId, toolkitSlug);
  if (!detail) {
    return jsonError("Toolkit not found", 404);
  }

  return jsonOk(detail);
}

export async function handleComposioToolDetail(ctx: RouteContext, toolSlug: string): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const detail = await getToolDetail(ctx.env.DB, auth.owner.ownerId, toolSlug);
  if (!detail) {
    return jsonError("Tool not found", 404);
  }

  return jsonOk(detail);
}

export async function handleComposioConnectedAccounts(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const accounts = await listConnectedAccountsForOwner(ctx.env.DB, auth.owner.ownerId);
  return jsonOk({ accounts });
}

export async function handleComposioDisconnectAccount(ctx: RouteContext, connectionId: string): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const success = await disconnectConnectedAccountForOwner(ctx.env.DB, auth.owner.ownerId, connectionId);
  if (!success) {
    return jsonError("Connected account not found", 404);
  }

  return jsonOk({ disconnected: true });
}

export async function handleComposioAuthorizeToolkit(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const body = await readJsonBody<{
    toolkit_slug?: string;
    redirect_uri?: string;
  }>(ctx.request);

  if (!body.ok || !body.data.toolkit_slug) {
    return jsonError("toolkit_slug is required", 400);
  }

  try {
    const authResult = await authorizeOwnerComposioToolkit(ctx.env, auth.owner.ownerId, body.data.toolkit_slug, body.data.redirect_uri);
    return jsonOk(authResult);
  } catch (err: any) {
    return jsonError(err instanceof Error ? err.message : String(err), 500);
  }
}

export async function handleComposioExecutionAudits(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const url = new URL(ctx.request.url);
  const limit = parsePositiveInt(url.searchParams.get("limit"), 20, 1, 100);
  const offset = parsePositiveInt(url.searchParams.get("offset"), 0, 0, 10000);
  const toolkitSlug = url.searchParams.get("toolkit_slug") || undefined;

  const [audits, total] = await Promise.all([
    listExecutionAudits(ctx.env.DB, auth.owner.ownerId, { limit, offset, toolkitSlug }),
    countExecutionAudits(ctx.env.DB, auth.owner.ownerId, { toolkitSlug }),
  ]);

  return jsonOk({ audits, total, limit, offset });
}

export async function handleComposioSyncRuns(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const url = new URL(ctx.request.url);
  const limit = parsePositiveInt(url.searchParams.get("limit"), 20, 1, 100);

  const runs = await listSyncRuns(ctx.env.DB, auth.owner.ownerId, limit);
  return jsonOk({ runs });
}
