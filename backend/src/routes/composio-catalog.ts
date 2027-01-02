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
  getActiveAccountForToolkit,
  getConnectedAccountForOwner,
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
import { stageComposioFile } from "../integrations/composio-files.js";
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
  const maxPages =
    body.ok && typeof body.data.max_pages === "number" && Number.isFinite(body.data.max_pages)
      ? Math.min(200, Math.max(1, Math.floor(body.data.max_pages)))
      : undefined;
  const pageLimit =
    body.ok && typeof body.data.page_limit === "number" && Number.isFinite(body.data.page_limit)
      ? Math.min(100, Math.max(1, Math.floor(body.data.page_limit)))
      : undefined;
  const startCursor =
    body.ok && typeof body.data.start_cursor === "string" && body.data.start_cursor.trim()
      ? body.data.start_cursor.trim()
      : undefined;

  const result = await syncComposioCatalog(ctx.env, auth.owner.ownerId, {
    scope,
    toolkitSlug,
    includeTools,
    maxPages,
    pageLimit,
    startCursor,
  });

  if (result.status === "failed" && !inspectComposioConfig(ctx.env).configured) {
    return jsonResponse(
      {
        error: "COMPOSIO_NOT_CONFIGURED",
        code: "COMPOSIO_NOT_CONFIGURED",
        message: result.note,
        sync: result,
      },
      503
    );
  }
  return jsonOk(result, result.status === "failed" ? 502 : 200);
}

export async function handleListComposioToolkits(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const url = new URL(ctx.request.url);
  const search = url.searchParams.get("search") ?? undefined;
  const category = url.searchParams.get("category") ?? undefined;
  const includeDeprecated = url.searchParams.get("include_deprecated") === "true";
  const limit = parsePositiveInt(url.searchParams.get("limit"), 30, 1, 100);
  const offset = parsePositiveInt(url.searchParams.get("offset"), 0, 0, 100_000);

  const [page, accounts] = await Promise.all([
    searchToolkits(ctx.env.DB, { search, category, includeDeprecated, limit, offset }),
    listConnectedAccountsForOwner(ctx.env.DB, auth.owner.ownerId),
  ]);

  const statusByToolkit = new Map<string, { status: string; connected_account_id: string | null }>();
  for (const acc of accounts) {
    const prev = statusByToolkit.get(acc.toolkit_slug);
    if (!prev || acc.status === "connected") {
      statusByToolkit.set(acc.toolkit_slug, {
        status: acc.status,
        connected_account_id: acc.status === "connected" ? acc.id : prev?.connected_account_id ?? null,
      });
    }
  }

  return jsonOk({
    items: page.items.map((item) => {
      const conn = statusByToolkit.get(item.slug);
      return {
        ...item,
        account_status: conn?.status ?? "not_connected",
        connected_account_id: conn?.connected_account_id ?? null,
      };
    }),
    total: page.total,
    limit: page.limit,
    offset: page.offset,
    has_more: page.offset + page.items.length < page.total,
  });
}

export async function handleGetComposioToolkit(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const slug = (ctx.params.slug ?? "").trim().toLowerCase();
  if (!slug) {
    return jsonError(400, "INVALID_TOOLKIT_SLUG", "Toolkit slug is required.");
  }

  const url = new URL(ctx.request.url);
  const search = url.searchParams.get("search") ?? undefined;
  const limit = parsePositiveInt(url.searchParams.get("limit"), 40, 1, 100);
  const offset = parsePositiveInt(url.searchParams.get("offset"), 0, 0, 100_000);

  const [detail, accounts] = await Promise.all([
    getToolkitWithTools(ctx.env.DB, slug, { search, limit, offset }),
    listConnectedAccountsForOwner(ctx.env.DB, auth.owner.ownerId, slug),
  ]);

  if (!detail) {
    return jsonError(404, "TOOLKIT_NOT_FOUND", `Toolkit '${slug}' is not indexed.`);
  }

  const activeAccount = accounts.find((a) => a.status === "connected") ?? null;
  const latestAccount = activeAccount ?? accounts[0] ?? null;

  return jsonOk({
    toolkit: {
      ...detail.toolkit,
      account_status: latestAccount?.status ?? "not_connected",
      connected_account_id: activeAccount?.id ?? null,
    },
    accounts,
    tools: detail.tools,
    tools_total: detail.tools_total,
    limit: detail.limit,
    offset: detail.offset,
    has_more: detail.offset + detail.tools.length < detail.tools_total,
  });
}

export async function handleGetComposioTool(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const slug = (ctx.params.slug ?? "").trim().toUpperCase();
  if (!slug) {
    return jsonError(400, "INVALID_TOOL_SLUG", "Tool slug is required.");
  }

  const tool = await getToolDetail(ctx.env.DB, slug);
  if (!tool) {
    return jsonError(404, "TOOL_NOT_FOUND", `Action '${slug}' is not indexed.`);
  }

  const accounts = await listConnectedAccountsForOwner(ctx.env.DB, auth.owner.ownerId, tool.toolkit_slug);
  const activeAccount = accounts.find((a) => a.status === "connected") ?? null;
  const latestAccount = activeAccount ?? accounts[0] ?? null;

  return jsonOk({
    tool,
    account_status: latestAccount?.status ?? "not_connected",
    connected_account_id: activeAccount?.id ?? null,
    authorization_required: tool.auth_required && activeAccount === null,
    approval_required: tool.risk_level !== "read_only",
  });
}

export async function handleDiscoverComposio(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const body = await readJsonBody<{ query?: string; limit?: number }>(ctx.request);
  if (!body.ok || typeof body.data.query !== "string" || !body.data.query.trim()) {
    return jsonError(400, "INVALID_QUERY", "A non-empty 'query' string is required.");
  }

  const limit =
    typeof body.data.limit === "number" && Number.isFinite(body.data.limit)
      ? Math.min(25, Math.max(1, Math.floor(body.data.limit)))
      : 10;

  const result = await discoverComposioCapabilities(ctx.env.DB, auth.owner.ownerId, body.data.query, {
    limit,
  });
  return jsonOk(result);
}

export async function handleListComposioAccounts(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const url = new URL(ctx.request.url);
  const toolkitSlug = url.searchParams.get("toolkit_slug") ?? undefined;
  const accounts = await listConnectedAccountsForOwner(ctx.env.DB, auth.owner.ownerId, toolkitSlug);
  return jsonOk({ items: accounts, total: accounts.length });
}

export async function handleRefreshComposioAccounts(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  if (!inspectComposioConfig(ctx.env).configured) {
    return jsonError(503, "COMPOSIO_NOT_CONFIGURED", "COMPOSIO_API_KEY is not configured.");
  }

  try {
    const client = ComposioClient.fromEnv(ctx.env);
    const page = await client.listConnectedAccounts({ userIds: [auth.owner.ownerId], limit: 100 });
    const synced = [];
    for (const remote of page.items) {
      // Strictly ignore any record that explicitly belongs to a different user_id.
      if (remote.userId && remote.userId !== auth.owner.ownerId) continue;
      const saved = await upsertConnectedAccountRecord(ctx.env.DB, {
        ownerId: auth.owner.ownerId,
        toolkitSlug: remote.toolkitSlug,
        composioAccountId: remote.id,
        authConfigId: remote.authConfigId,
        displayLabel: remote.toolkitSlug,
        authScheme: remote.authScheme,
        status: normalizeComposioAccountStatus(remote.status),
        scopes: remote.scopes,
        lastVerifiedAt: new Date().toISOString(),
      });
      synced.push(saved);
    }
    return jsonOk({
      refreshed: synced.length,
      items: synced,
      note: "Refreshed existing owner-scoped Composio connections without initiating new authorizations.",
    });
  } catch (err) {
    const status = err instanceof ComposioClientError ? err.status : 502;
    const code = err instanceof ComposioClientError ? err.code : "COMPOSIO_REFRESH_FAILED";
    const msg = redactComposioSecret(
      err instanceof Error ? err.message : String(err),
      ctx.env.COMPOSIO_API_KEY
    );
    return jsonError(status >= 400 && status <= 599 ? status : 502, code, msg);
  }
}

export async function handleInitiateComposioAccount(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const body = await readJsonBody<{
    toolkit_slug?: string;
    display_label?: string;
    owner_confirmed?: boolean;
  }>(ctx.request);

  if (!body.ok) {
    return jsonError(400, "INVALID_JSON", "Valid JSON request body is required.");
  }

  // Connecting an external account always requires an explicit action from the owner.
  if (body.data.owner_confirmed !== true) {
    return jsonError(
      403,
      "OWNER_CONFIRMATION_REQUIRED",
      "Connecting an external account requires explicit owner confirmation (owner_confirmed: true)."
    );
  }

  const toolkitSlug =
    typeof body.data.toolkit_slug === "string" ? body.data.toolkit_slug.trim().toLowerCase() : "";
  if (!/^[a-z0-9_]{2,80}$/.test(toolkitSlug)) {
    return jsonError(400, "INVALID_TOOLKIT_SLUG", "A valid Composio toolkit slug is required.");
  }

  if (!inspectComposioConfig(ctx.env).configured) {
    return jsonError(503, "COMPOSIO_NOT_CONFIGURED", "COMPOSIO_API_KEY is not configured.");
  }

  try {
    // The authenticated ACI owner ID is the Composio user ID. Composio creates and
    // hosts the provider authorization flow; ACI never handles Google OAuth tokens.
    const initiated = await authorizeOwnerComposioToolkit(
      ctx.env,
      auth.owner.ownerId,
      toolkitSlug
    );

    const record = await upsertConnectedAccountRecord(ctx.env.DB, {
      ownerId: auth.owner.ownerId,
      toolkitSlug,
      composioAccountId: initiated.connectedAccountId,
      displayLabel:
        typeof body.data.display_label === "string" && body.data.display_label.trim()
          ? body.data.display_label.trim().slice(0, 80)
          : toolkitSlug,
      status: "pending_auth",
      scopes: [],
      lastVerifiedAt: null,
      metadata: {
        connection_flow: "composio_session",
      },
    });

    return jsonOk({
      account: record,
      redirect_url: initiated.redirectUrl,
      note: "Open redirect_url to complete authorization on Composio's hosted connection page. ACI will verify the account on refresh.",
    });
  } catch (err) {
    const msg = redactComposioSecret(
      err instanceof Error ? err.message : String(err),
      ctx.env.COMPOSIO_API_KEY
    );
    const missingKey = msg.includes("COMPOSIO_NOT_CONFIGURED");
    return jsonError(
      missingKey ? 503 : 502,
      missingKey ? "COMPOSIO_NOT_CONFIGURED" : "COMPOSIO_CONNECT_FAILED",
      msg
    );
  }
}

export async function handleDisconnectComposioAccount(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const accountId = (ctx.params.id ?? "").trim();
  if (!accountId) {
    return jsonError(400, "INVALID_ACCOUNT_ID", "Connected account id is required.");
  }

  const updated = await disconnectConnectedAccountForOwner(ctx.env.DB, auth.owner.ownerId, accountId);
  if (!updated) {
    return jsonError(404, "ACCOUNT_NOT_FOUND", "Connected account was not found for this owner.");
  }

  return jsonOk({
    account: updated,
    note: "Disconnected locally inside ACI. You can also revoke provider access inside your Composio dashboard.",
  });
}


function findFileUploadableField(schema: Record<string, unknown>, prefix = ""): string | null {
  const properties = schema.properties;
  if (typeof properties === "object" && properties !== null && !Array.isArray(properties)) {
    for (const [name, raw] of Object.entries(properties as Record<string, unknown>)) {
      if (typeof raw !== "object" || raw === null || Array.isArray(raw)) continue;
      const property = raw as Record<string, unknown>;
      const path = prefix ? `${prefix}.${name}` : name;
      if (property.file_uploadable === true) return path;
      const nested = findFileUploadableField(property, path);
      if (nested) return nested;
    }
  }
  for (const key of ["anyOf", "oneOf", "allOf"]) {
    const variants = schema[key];
    if (Array.isArray(variants)) {
      for (const variant of variants) {
        if (typeof variant === "object" && variant !== null && !Array.isArray(variant)) {
          const nested = findFileUploadableField(variant as Record<string, unknown>, prefix);
          if (nested) return nested;
        }
      }
    }
  }
  if (typeof schema.items === "object" && schema.items !== null && !Array.isArray(schema.items)) {
    return findFileUploadableField(schema.items as Record<string, unknown>, prefix);
  }
  return null;
}

export async function handleUploadComposioFile(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  let form: FormData;
  try {
    form = await ctx.request.formData();
  } catch {
    return jsonError("INVALID_MULTIPART_BODY", "Expected a multipart file upload request.", 400);
  }

  const toolkitSlug = String(form.get("toolkit_slug") ?? "").trim().toLowerCase();
  const toolSlug = String(form.get("tool_slug") ?? "").trim().toUpperCase();
  const connectedAccountId = String(form.get("connected_account_id") ?? "").trim();
  const md5 = String(form.get("md5") ?? "").trim().toLowerCase();
  const rawFile = form.get("file");
  if (!/^[a-z0-9_-]{1,80}$/.test(toolkitSlug) || !/^[A-Z0-9_]{1,120}$/.test(toolSlug)) {
    return jsonError("INVALID_COMPOSIO_TOOL", "A valid Composio toolkit and tool slug are required.", 400);
  }
  if (!(rawFile instanceof File)) {
    return jsonError("COMPOSIO_FILE_REQUIRED", "Select a file to stage for the Composio tool.", 400);
  }
  if (rawFile.size <= 0 || rawFile.size > 20 * 1024 * 1024) {
    return jsonError("COMPOSIO_FILE_SIZE_INVALID", "Composio uploads must be between 1 byte and 20 MiB.", 413);
  }
  if (!/^[a-f0-9]{32}$/.test(md5)) {
    return jsonError("COMPOSIO_FILE_MD5_INVALID", "A valid MD5 checksum is required for file integrity.", 400);
  }

  const tool = await getToolDetail(ctx.env.DB, toolSlug);
  if (!tool || tool.toolkit_slug !== toolkitSlug || tool.is_deprecated) {
    return jsonError("COMPOSIO_TOOL_NOT_FOUND", "The selected Composio tool is not in the synced catalogue.", 404);
  }
  const fileField = findFileUploadableField(tool.input_schema);
  if (!fileField) {
    return jsonError("COMPOSIO_TOOL_FILE_INPUT_UNSUPPORTED", "The selected tool schema has no file_uploadable input.", 400);
  }

  const account = connectedAccountId
    ? await getConnectedAccountForOwner(ctx.env.DB, auth.owner.ownerId, connectedAccountId)
    : await getActiveAccountForToolkit(ctx.env.DB, auth.owner.ownerId, toolkitSlug);
  if (!account || account.owner_id !== auth.owner.ownerId || account.toolkit_slug !== toolkitSlug || account.status !== "connected") {
    return jsonError("COMPOSIO_ACCOUNT_NOT_CONNECTED", "Connect the selected toolkit account before staging a file.", 409);
  }

  const filename = rawFile.name.split(/[\\/]/).pop()?.trim().slice(0, 255) || "upload.bin";
  const mimetype = rawFile.type.trim().slice(0, 160) || "application/octet-stream";
  const bytes = new Uint8Array(await rawFile.arrayBuffer());
  try {
    const staged = await stageComposioFile({
      env: ctx.env,
      toolkitSlug,
      toolSlug,
      filename,
      mimetype,
      md5,
      bytes,
      fetchImpl: ctx.fetchImpl,
    });
    return jsonOk({
      ok: true,
      file_field: fileField,
      file_ref: { name: staged.name, mimetype: staged.mimetype, s3key: staged.s3key },
      file_id: staged.id,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Composio file staging failed.";
    const safeMessage = redactComposioSecret(message, ctx.env.COMPOSIO_API_KEY);
    return jsonError("COMPOSIO_FILE_STAGING_FAILED", safeMessage, 502);
  }
}

export async function handleExecuteComposio(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const body = await readJsonBody<{
    tool_slug?: string;
    arguments?: Record<string, unknown>;
    connected_account_id?: string;
    owner_approved?: boolean;
    session_mode?: boolean;
  }>(ctx.request);

  if (!body.ok || typeof body.data.tool_slug !== "string" || !body.data.tool_slug.trim()) {
    return jsonError(400, "INVALID_TOOL_SLUG", "A non-empty 'tool_slug' string is required.");
  }

  const rawArgs = body.data.arguments;
  if (rawArgs !== undefined && (typeof rawArgs !== "object" || rawArgs === null || Array.isArray(rawArgs))) {
    return jsonError(400, "INVALID_ARGUMENTS", "'arguments' must be a JSON object.");
  }

  const outcome = await executeComposioAction(ctx.env, auth.owner.ownerId, {
    toolSlug: body.data.tool_slug,
    arguments: (rawArgs as Record<string, unknown> | undefined) ?? {},
    connectedAccountId:
      typeof body.data.connected_account_id === "string" && body.data.connected_account_id.trim()
        ? body.data.connected_account_id.trim()
        : null,
    ownerApproved: body.data.owner_approved === true,
    sessionMode: body.data.session_mode === true,
  });

  if (!outcome.ok) {
    return jsonResponse(
      {
        error: outcome.code,
        code: outcome.code,
        message: outcome.message,
        audit_id: outcome.auditId,
        risk_level: outcome.riskLevel,
        approval_required: outcome.approvalRequired,
        account_status: outcome.accountStatus,
        validation_errors: outcome.validationErrors,
        preview: outcome.preview,
        log_id: outcome.logId,
      },
      outcome.httpStatus
    );
  }

  return jsonOk({
    ok: true,
    code: outcome.code,
    message: outcome.message,
    audit_id: outcome.auditId,
    risk_level: outcome.riskLevel,
    approval_required: outcome.approvalRequired,
    log_id: outcome.logId,
    data: outcome.data,
  });
}

export async function handleListComposioAudit(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const url = new URL(ctx.request.url);
  const limit = parsePositiveInt(url.searchParams.get("limit"), 30, 1, 100);
  const offset = parsePositiveInt(url.searchParams.get("offset"), 0, 0, 100_000);
  const [items, total] = await Promise.all([
    listExecutionAudits(ctx.env.DB, auth.owner.ownerId, limit, offset),
    countExecutionAudits(ctx.env.DB, auth.owner.ownerId),
  ]);
  return jsonOk({ items, total, limit, offset, has_more: offset + items.length < total });
}
