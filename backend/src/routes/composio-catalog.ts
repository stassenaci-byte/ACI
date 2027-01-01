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

  const result = await syncComposioCatalog(ctx.env, auth.owner.ownerId, scope, {
    toolkitSlug,
    includeTools,
    maxPages,
  });

  return jsonOk(result);
}

export async function handleListComposioToolkits(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;
  const url = new URL(ctx.request.url);
  const query = url.searchParams.get("q") || undefined;
  const limit = parseInt(url.searchParams.get("limit") || "50", 10);
  const offset = parseInt(url.searchParams.get("offset") || "0", 10);
  const toolkits = await searchToolkits(ctx.env.DB, auth.owner.ownerId, query, limit, offset);
  return jsonOk({ toolkits });
}

export async function handleGetComposioToolkit(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;
  const slug = ctx.params.slug;
  if (!slug) return jsonError("Toolkit slug required", 400);
  const toolkit = await getToolkitWithTools(ctx.env.DB, auth.owner.ownerId, slug);
  if (!toolkit) return jsonError("Toolkit not found", 404);
  return jsonOk(toolkit);
}

export async function handleGetComposioTool(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;
  const actionName = ctx.params.actionName;
  if (!actionName) return jsonError("Action name required", 400);
  const tool = await getToolDetail(ctx.env.DB, auth.owner.ownerId, actionName);
  if (!tool) return jsonError("Tool not found", 404);
  return jsonOk(tool);
}

export async function handleListComposioAccounts(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;
  const accounts = await listConnectedAccountsForOwner(ctx.env.DB, auth.owner.ownerId);
  return jsonOk({ accounts });
}

export async function handleInitiateComposioAccount(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;
  const body = await readJsonBody<{ toolkit_slug?: string }>(ctx.request);
  const toolkitSlug = body.ok ? body.data.toolkit_slug : undefined;
  if (!toolkitSlug) return jsonError("toolkit_slug required", 400);

  const client = new ComposioClient(ctx.env);
  const connection = await client.initiateConnection(auth.owner.ownerId, toolkitSlug);
  return jsonOk(connection);
}

export async function handleDisconnectComposioAccount(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;
  const connectionId = ctx.params.connectionId;
  if (!connectionId) return jsonError("connectionId required", 400);
  await disconnectConnectedAccountForOwner(ctx.env.DB, auth.owner.ownerId, connectionId);
  return jsonOk({ success: true });
}

export async function handleRefreshComposioAccounts(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;
  const client = new ComposioClient(ctx.env);
  const accounts = await client.listConnectedAccounts(auth.owner.ownerId);
  for (const acc of accounts) {
    await upsertConnectedAccountRecord(ctx.env.DB, auth.owner.ownerId, {
      connectionId: acc.id,
      toolkitSlug: acc.toolkitSlug,
      status: normalizeComposioAccountStatus(acc.status),
      rawPayload: acc,
    });
  }
  return jsonOk({ refreshed: accounts.length });
}

export async function handleDiscoverComposio(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;
  const body = await readJsonBody<{ prompt?: string }>(ctx.request);
  const prompt = body.ok ? body.data.prompt : undefined;
  if (!prompt) return jsonError("prompt required", 400);
  const capabilities = await discoverComposioCapabilities(ctx.env, auth.owner.ownerId, prompt);
  return jsonOk(capabilities);
}

export async function handleExecuteComposio(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;
  const body = await readJsonBody<{ action_name?: string; arguments?: Record<string, any> }>(ctx.request);
  if (!body.ok) return jsonError("Invalid JSON body", 400);
  const { action_name, arguments: args } = body.data;
  if (!action_name) return jsonError("action_name required", 400);
  const result = await executeComposioAction(ctx.env, auth.owner.ownerId, action_name, args || {});
  return jsonOk(result);
}

export async function handleListComposioAudit(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;
  const audits = await listExecutionAudits(ctx.env.DB, auth.owner.ownerId, 50);
  return jsonOk({ audits });
}
