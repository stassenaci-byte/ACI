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
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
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
    rawScope === "toolkits" || rawScope === "tools" || rawScope === "toolkit" || rawScope === "full"
      ? rawScope
      : toolkitSlug
        ? "toolkit"
        : "full";

  const maxPages = body.ok && typeof body.data.max_pages === "number" && Number.isFinite(body.data.max_pages)
    ? Math.min(100, Math.max(1, Math.floor(body.data.max_pages)))
    : undefined;

  const pageLimit = body.ok && typeof body.data.page_limit === "number" && Number.isFinite(body.data.page_limit)
    ? Math.min(250, Math.max(1, Math.floor(body.data.page_limit)))
    : undefined;

  const result = await syncComposioCatalog(ctx.env, auth.owner.ownerId, {
    scope,
    toolkitSlug,
    includeTools: body.ok ? Boolean(body.data.include_tools) : true,
    maxPages,
    pageLimit,
    startCursor: body.ok && typeof body.data.start_cursor === "string" ? body.data.start_cursor : undefined,
  });

  return jsonOk(result);
}

export async function handleComposioSearchToolkits(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const url = new URL(ctx.request.url);
  const q = url.searchParams.get("q") || "";
  const limit = parsePositiveInt(url.searchParams.get("limit"), 20, 1, 100);
  const offset = parsePositiveInt(url.searchParams.get("offset"), 0, 0, 10000);

  const toolkits = await searchToolkits(ctx.env.DB, auth.owner.ownerId, q, limit, offset);
  return jsonOk({ toolkits, limit, offset, query: q });
}

export async function handleComposioGetToolkit(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const slug = ctx.params.slug;
  if (!slug) {
    return jsonError("Toolkit slug is required", 400);
  }

  const toolkit = await getToolkitWithTools(ctx.env.DB, auth.owner.ownerId, slug);
  if (!toolkit) {
    return jsonError("Toolkit not found", 404);
  }

  return jsonOk(toolkit);
}

export async function handleComposioGetTool(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const toolName = ctx.params.toolName;
  if (!toolName) {
    return jsonError("Tool name is required", 400);
  }

  const tool = await getToolDetail(ctx.env.DB, auth.owner.ownerId, toolName);
  if (!tool) {
    return jsonError("Tool not found", 404);
  }

  return jsonOk(tool);
}

export async function handleComposioListConnectedAccounts(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const accounts = await listConnectedAccountsForOwner(ctx.env.DB, auth.owner.ownerId);
  return jsonOk({ accounts });
}

export async function handleComposioAuthorizeToolkit(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const body = await readJsonBody<{ toolkit_slug?: string; redirect_uri?: string }>(ctx.request);
  if (!body.ok || !body.data.toolkit_slug) {
    return jsonError("toolkit_slug is required", 400);
  }

  try {
    const authResult = await authorizeOwnerComposioToolkit(ctx.env, auth.owner.ownerId, body.data.toolkit_slug, body.data.redirect_uri);
    return jsonOk(authResult);
  } catch (err: any) {
    return jsonError(err?.message || "Failed to authorize toolkit", 500);
  }
}

export async function handleComposioDisconnectAccount(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const body = await readJsonBody<{ toolkit_slug?: string }>(ctx.request);
  if (!body.ok || !body.data.toolkit_slug) {
    return jsonError("toolkit_slug is required", 400);
  }

  await disconnectConnectedAccountForOwner(ctx.env.DB, auth.owner.ownerId, body.data.toolkit_slug);
  return jsonOk({ disconnected: true, toolkit_slug: body.data.toolkit_slug });
}

export async function handleComposioListSyncRuns(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const url = new URL(ctx.request.url);
  const limit = parsePositiveInt(url.searchParams.get("limit"), 20, 1, 100);

  const runs = await listSyncRuns(ctx.env.DB, auth.owner.ownerId, limit);
  return jsonOk({ runs, limit });
}

export async function handleComposioListExecutionAudits(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const url = new URL(ctx.request.url);
  const limit = parsePositiveInt(url.searchParams.get("limit"), 20, 1, 100);
  const offset = parsePositiveInt(url.searchParams.get("offset"), 0, 0, 10000);

  const [audits, total] = await Promise.all([
    listExecutionAudits(ctx.env.DB, auth.owner.ownerId, limit, offset),
    countExecutionAudits(ctx.env.DB, auth.owner.ownerId),
  ]);

  return jsonOk({ audits, total, limit, offset });
}
