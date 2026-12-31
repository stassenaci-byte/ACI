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

  const includeTools = body.ok && typeof body.data.include_tools === "boolean" ? body.data.include_tools : true;
  const maxPages = body.ok && typeof body.data.max_pages === "number" ? body.data.max_pages : undefined;
  const pageLimit = body.ok && typeof body.data.page_limit === "number" ? body.data.page_limit : undefined;
  const startCursor = body.ok && typeof body.data.start_cursor === "string" ? body.data.start_cursor : undefined;

  const result = await syncComposioCatalog(ctx.env.DB, auth.owner.ownerId, ctx.env, {
    scope,
    toolkitSlug,
    includeTools,
    maxPages,
    pageLimit,
    startCursor,
  });

  return jsonOk(result);
}

export async function handleComposioToolkits(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const url = new URL(ctx.request.url);
  const query = url.searchParams.get("q") || undefined;
  const page = parsePositiveInt(url.searchParams.get("page"), 1, 1, 10000);
  const limit = parsePositiveInt(url.searchParams.get("limit"), 20, 1, 100);

  const toolkits = await searchToolkits(ctx.env.DB, auth.owner.ownerId, {
    query,
    page,
    limit,
  });

  return jsonOk(toolkits);
}

export async function handleComposioToolkitDetail(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const toolkitSlug = ctx.params.slug;
  if (!toolkitSlug) {
    return jsonError("Toolkit slug is required", 400);
  }

  const toolkit = await getToolkitWithTools(ctx.env.DB, auth.owner.ownerId, toolkitSlug);
  if (!toolkit) {
    return jsonError("Toolkit not found", 404);
  }

  return jsonOk(toolkit);
}

export async function handleComposioToolDetail(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const actionSlug = ctx.params.actionSlug;
  if (!actionSlug) {
    return jsonError("Action slug is required", 400);
  }

  const tool = await getToolDetail(ctx.env.DB, auth.owner.ownerId, actionSlug);
  if (!tool) {
    return jsonError("Tool not found", 404);
  }

  return jsonOk(tool);
}

export async function handleComposioConnectedAccounts(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const accounts = await listConnectedAccountsForOwner(ctx.env.DB, auth.owner.ownerId);
  return jsonOk({
    accounts: accounts.map((acc) => ({
      ...acc,
      status: normalizeComposioAccountStatus(acc.status),
    })),
  });
}

export async function handleComposioDisconnectAccount(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const connectionId = ctx.params.connectionId;
  if (!connectionId) {
    return jsonError("Connection ID is required", 400);
  }

  const success = await disconnectConnectedAccountForOwner(ctx.env.DB, auth.owner.ownerId, connectionId);
  if (!success) {
    return jsonError("Connected account not found or already disconnected", 404);
  }

  return jsonOk({ success: true });
}

export async function handleComposioExecuteAction(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const body = await readJsonBody<{
    action_slug?: string;
    arguments?: Record<string, unknown>;
    connected_account_id?: string;
  }>(ctx.request);

  if (!body.ok) {
    return jsonError(body.error, 400);
  }

  const actionSlug = typeof body.data.action_slug === "string" ? body.data.action_slug.trim() : "";
  if (!actionSlug) {
    return jsonError("action_slug is required", 400);
  }

  const args = body.data.arguments && typeof body.data.arguments === "object" ? body.data.arguments : {};
  const connectedAccountId = typeof body.data.connected_account_id === "string" ? body.data.connected_account_id.trim() : undefined;

  try {
    const executionResult = await executeComposioAction(ctx.env.DB, auth.owner.ownerId, ctx.env, {
      actionSlug,
      arguments: args,
      connectedAccountId,
    });
    return jsonOk(executionResult);
  } catch (err: any) {
    return jsonError(err?.message || "Failed to execute Composio action", 500);
  }
}

export async function handleComposioExecutionAudits(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const url = new URL(ctx.request.url);
  const limit = parsePositiveInt(url.searchParams.get("limit"), 20, 1, 100);
  const audits = await listExecutionAudits(ctx.env.DB, auth.owner.ownerId, limit);

  return jsonOk({ audits });
}

export async function handleComposioCapabilities(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const url = new URL(ctx.request.url);
  const query = url.searchParams.get("q") || undefined;
  const capabilities = await discoverComposioCapabilities(ctx.env.DB, auth.owner.ownerId, query);

  return jsonOk({ capabilities });
}
