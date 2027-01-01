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
import { jsonError, jsonOk, jsonResponse } from "../http/response.js";
import { parsePositiveInt, readJsonBody } from "../http/validation.js";
import type { RouteContext } from "../http/router.js";
import {
  ComposioClient,
  ComposioClientError,
  redactComposioSecret,
} from "../integrations/composio-client.js";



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
  const maxPages =
    body.ok && typeof body.data.max_pages === "number" && Number.isFinite(body.data.max_pages)
      ? Math.min(200, Math.max(1, Math.floor(body.data.max_pages)))
      : undefined;

  const pageLimit = body.ok ? parsePositiveInt(body.data.page_limit) : undefined;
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

    return jsonOk({
      sync_run: run,
    });
  } catch (err: any) {
    if (err instanceof ComposioClientError) {
      return jsonError(err.message, err.status);
    }
    return jsonError(err?.message || "Failed to sync Composio catalog", 500);
  }
}

export async function handleListToolkits(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const url = new URL(ctx.request.url);
  const query = url.searchParams.get("q") || undefined;
  const page = parsePositiveInt(url.searchParams.get("page")) ?? 1;
  const limit = parsePositiveInt(url.searchParams.get("limit")) ?? 25;

  const result = await searchToolkits(ctx.env.DB, auth.owner.ownerId, {
    query,
    page,
    limit,
  });

  return jsonOk(result);
}

export async function handleGetToolkit(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const toolkitSlug = ctx.params.slug;
  if (!toolkitSlug) {
    return jsonError("Toolkit slug is required", 400);
  }

  const includeTools = new URL(ctx.request.url).searchParams.get("include_tools") !== "false";
  const toolkit = await getToolkitWithTools(ctx.env.DB, auth.owner.ownerId, toolkitSlug, includeTools);

  if (!toolkit) {
    return jsonError("Toolkit not found", 404);
  }

  return jsonOk({ toolkit });
}

export async function handleGetToolDetail(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const toolSlug = ctx.params.slug;
  if (!toolSlug) {
    return jsonError("Tool slug is required", 400);
  }

  const tool = await getToolDetail(ctx.env.DB, auth.owner.ownerId, toolSlug);
  if (!tool) {
    return jsonError("Tool not found", 404);
  }

  return jsonOk({ tool });
}

export async function handleListConnectedAccounts(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const accounts = await listConnectedAccountsForOwner(ctx.env.DB, auth.owner.ownerId);
  return jsonOk({
    connected_accounts: accounts.map((acc) => ({
      ...acc,
      status: normalizeComposioAccountStatus(acc.status),
    })),
  });
}

export async function handleDisconnectAccount(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const accountId = ctx.params.id;
  if (!accountId) {
    return jsonError("Account ID is required", 400);
  }

  const disconnected = await disconnectConnectedAccountForOwner(ctx.env.DB, auth.owner.ownerId, accountId);
  if (!disconnected) {
    return jsonError("Connected account not found", 404);
  }

  return jsonOk({ success: true });
}

export async function handleListSyncRuns(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const url = new URL(ctx.request.url);
  const limit = parsePositiveInt(url.searchParams.get("limit")) ?? 10;
  const runs = await listSyncRuns(ctx.env.DB, auth.owner.ownerId, limit);

  return jsonOk({ sync_runs: runs });
}

export async function handleListExecutionAudits(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const url = new URL(ctx.request.url);
  const limit = parsePositiveInt(url.searchParams.get("limit")) ?? 20;
  const offset = parsePositiveInt(url.searchParams.get("offset")) ?? 0;
  const toolkitSlug = url.searchParams.get("toolkit_slug") || undefined;
  const actionName = url.searchParams.get("action_name") || undefined;
  const status = url.searchParams.get("status") || undefined;

  const [audits, total] = await Promise.all([
    listExecutionAudits(ctx.env.DB, auth.owner.ownerId, {
      limit,
      offset,
      toolkitSlug,
      actionName,
      status,
    }),
    countExecutionAudits(ctx.env.DB, auth.owner.ownerId, {
      toolkitSlug,
      actionName,
      status,
    }),
  ]);

  return jsonOk({
    audits,
    total,
    limit,
    offset,
  });
}
