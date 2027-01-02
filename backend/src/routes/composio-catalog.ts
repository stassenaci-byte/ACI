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
  if (!/^(?:0|[1-9]\d*)$/.test(trimmed)) return fallback;
  const parsed = Number.parseInt(trimmed, 10);
  if (!Number.isInteger(parsed) || !Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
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

  const scope: ComposioSyncScope = rawScope === "toolkit" ? "toolkit" : "global";

  const result = await syncComposioCatalog(ctx.env, auth.owner.ownerId, {
    scope,
    toolkitSlug,
    includeTools: body.ok ? body.data.include_tools : undefined,
    maxPages: body.ok ? body.data.max_pages : undefined,
  });

  return jsonOk(result);
}

export async function handleListComposioToolkits(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;
  const url = new URL(ctx.request.url);
  const query = url.searchParams.get("q") || undefined;
  const limit = parsePositiveInt(url.searchParams.get("limit"), 20, 1, 100);
  const toolkits = await searchToolkits(ctx.env.DB, auth.owner.ownerId, query, limit);
  return jsonOk({ toolkits });
}

export async function handleGetComposioToolkit(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;
  const toolkitSlug = ctx.params.slug;
  if (!toolkitSlug) return jsonError("Toolkit slug required", 400);
  const toolkit = await getToolkitWithTools(ctx.env.DB, auth.owner.ownerId, toolkitSlug);
  if (!toolkit) return jsonError("Toolkit not found", 404);
  return jsonOk({ toolkit });
}

export async function handleGetComposioTool(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;
  const toolSlug = ctx.params.slug;
  if (!toolSlug) return jsonError("Tool slug required", 400);
  const tool = await getToolDetail(ctx.env.DB, auth.owner.ownerId, toolSlug);
  if (!tool) return jsonError("Tool not found", 404);
  return jsonOk({ tool });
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
  const body = await readJsonBody<{ toolkit_slug?: string; redirect_uri?: string }>(ctx.request);
  if (!body.ok || !body.data.toolkit_slug) {
    return jsonError("toolkit_slug is required", 400);
  }
  const authResult = await authorizeOwnerComposioToolkit(ctx.env, auth.owner, body.data.toolkit_slug, body.data.redirect_uri);
  return jsonOk(authResult);
}

export async function handleDisconnectComposioAccount(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;
  const accountId = ctx.params.id;
  if (!accountId) return jsonError("Account ID required", 400);
  await disconnectConnectedAccountForOwner(ctx.env.DB, auth.owner.ownerId, accountId);
  return jsonOk({ disconnected: true });
}

export async function handleRefreshComposioAccounts(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;
  const client = new ComposioClient(ctx.env);
  const remoteAccounts = await client.listConnectedAccounts();
  for (const acc of remoteAccounts) {
    await upsertConnectedAccountRecord(ctx.env.DB, auth.owner.ownerId, {
      connectionId: acc.id,
      toolkitSlug: acc.toolkitSlug,
      status: normalizeComposioAccountStatus(acc.status),
    });
  }
  const accounts = await listConnectedAccountsForOwner(ctx.env.DB, auth.owner.ownerId);
  return jsonOk({ accounts });
}

export async function handleDiscoverComposio(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;
  const body = await readJsonBody<{ prompt?: string }>(ctx.request);
  if (!body.ok || !body.data.prompt) {
    return jsonError("prompt is required", 400);
  }
  const discovery = await discoverComposioCapabilities(ctx.env, auth.owner.ownerId, body.data.prompt);
  return jsonOk(discovery);
}

export async function handleExecuteComposio(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;
  const body = await readJsonBody<{ action_slug?: string; arguments?: Record<string, unknown> }>(ctx.request);
  if (!body.ok || !body.data.action_slug) {
    return jsonError("action_slug is required", 400);
  }
  const execution = await executeComposioAction(ctx.env, auth.owner.ownerId, body.data.action_slug, body.data.arguments || {});
  return jsonOk(execution);
}

export async function handleListComposioAudit(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;
  const url = new URL(ctx.request.url);
  const limit = parsePositiveInt(url.searchParams.get("limit"), 20, 1, 100);
  const offset = parsePositiveInt(url.searchParams.get("offset"), 0, 0, 10000);
  const audits = await listExecutionAudits(ctx.env.DB, auth.owner.ownerId, limit, offset);
  const total = await countExecutionAudits(ctx.env.DB, auth.owner.ownerId);
  return jsonOk({ audits, total, limit, offset });
}
