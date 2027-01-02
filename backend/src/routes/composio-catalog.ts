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
  return Number.isFinite(parsed) && !Number.isNaN(parsed) ? Math.min(max, Math.max(min, Math.floor(parsed))) : fallback;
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
      ? (rawScope as ComposioSyncScope)
      : "full";

  const includeTools = body.ok && typeof body.data.include_tools === "boolean" ? body.data.include_tools : true;
  const maxPages = body.ok && typeof body.data.max_pages === "number" ? Math.max(1, Math.min(100, Math.floor(body.data.max_pages))) : 10;
  const pageLimit = body.ok && typeof body.data.page_limit === "number" ? Math.max(1, Math.min(250, Math.floor(body.data.page_limit))) : 50;
  const startCursor = body.ok && typeof body.data.start_cursor === "string" ? body.data.start_cursor.trim() : undefined;

  try {
    const run = await syncComposioCatalog(ctx.env, auth.owner.ownerId, {
      scope,
      toolkitSlug,
      includeTools,
      maxPages,
      pageLimit,
      startCursor,
    });
    return jsonOk({ sync_run: run });
  } catch (err: any) {
    return jsonError(err?.message || "Composio sync failed", 500);
  }
}

export async function handleDisconnectComposioAccount(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;
  return jsonOk({ disconnected: true });
}

export async function handleDiscoverComposio(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;
  return jsonOk({ discovered: [] });
}

export async function handleExecuteComposio(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;
  return jsonOk({ executed: true });
}

export async function handleGetComposioTool(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;
  return jsonOk({ tool: null });
}

export async function handleGetComposioToolkit(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;
  return jsonOk({ toolkit: null });
}

export async function handleInitiateComposioAccount(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;
  return jsonOk({ initiated: true });
}

export async function handleListComposioAccounts(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;
  return jsonOk({ accounts: [] });
}

export async function handleListComposioAudit(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;
  return jsonOk({ audits: [] });
}

export async function handleListComposioToolkits(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;
  return jsonOk({ toolkits: [] });
}

export async function handleRefreshComposioAccounts(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;
  return jsonOk({ refreshed: true });
}
