import {
  analyzeMicroworkerTaskList,
  buildWorkerAssistanceDraft,
  summarizeMicroworkerMetrics,
} from "../ai/microworker-intelligence.js";
import { jsonError, jsonOk } from "../http/response.js";
import type { RouteContext } from "../http/router.js";
import { readJsonBody } from "../http/validation.js";
import {
  fetchMicroworkerGet,
  MICROWORKER_PLATFORM_CAPABILITIES,
  MicroworkerConnectorError,
  validateSubmissionsQuery,
  validateTasksQuery,
} from "../integrations/microworker.js";
import { requireOwnerSession } from "../security/auth.js";

function mapConnectorError(err: unknown): Response {
  if (err instanceof MicroworkerConnectorError) {
    const extraHeaders = err.retryAfterSeconds
      ? { "Retry-After": String(err.retryAfterSeconds) }
      : undefined;
    return jsonError(err.statusCode, err.code, err.message, extraHeaders);
  }
  return jsonError(502, "MICROWORKER_UPSTREAM_ERROR", "Unable to reach Microworker API safely.");
}

/**
 * GET /v1/microworker/me
 * Strictly read-only owner-authenticated account/key check.
 */
export async function handleMicroworkerMe(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  try {
    const result = await fetchMicroworkerGet(ctx.env, "me", { fetchImpl: ctx.fetchImpl });
    return jsonOk({
      provider: "microworker",
      connected: true,
      read_only: true,
      synced_at: result.syncedAt,
      account: result.data,
      capabilities: MICROWORKER_PLATFORM_CAPABILITIES,
    });
  } catch (err) {
    return mapConnectorError(err);
  }
}

/**
 * GET /v1/microworker/wallet
 * Strictly read-only balance and ledger snapshot from Microworker.
 * Financial operations (deposits, transfers, funding) remain permanently disabled.
 */
export async function handleMicroworkerWallet(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  try {
    const result = await fetchMicroworkerGet(ctx.env, "wallet", { fetchImpl: ctx.fetchImpl });
    return jsonOk({
      provider: "microworker",
      read_only: true,
      financial_operations_disabled: true,
      synced_at: result.syncedAt,
      data: result.data,
      note: "Reflects actual Microworker account wallet returned by the API. Deposits, funding, and transfers are disabled in ACI.",
    });
  } catch (err) {
    return mapConnectorError(err);
  }
}

/**
 * GET /v1/microworker/tasks
 * Strictly read-only list of tasks returned for this account, enriched with deterministic
 * effort, reward/hr, duplicate, and risk analysis. Never invents tasks or rewards.
 */
export async function handleMicroworkerTasks(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  let safeParams: URLSearchParams;
  try {
    safeParams = validateTasksQuery(ctx.url.searchParams);
  } catch (err) {
    return mapConnectorError(err);
  }

  try {
    const result = await fetchMicroworkerGet(ctx.env, "tasks", {
      searchParams: safeParams,
      fetchImpl: ctx.fetchImpl,
    });
    const payload = result.data as { rows?: unknown[]; tasks?: unknown[]; total?: number } | null;
    const rawRows = Array.isArray(payload?.rows)
      ? payload.rows
      : Array.isArray(payload?.tasks)
        ? payload.tasks
        : [];
    const analyzed = analyzeMicroworkerTaskList(rawRows);
    const summary = summarizeMicroworkerMetrics({
      tasks: rawRows,
      analyzedTasks: analyzed,
      submissions: [],
    });

    return jsonOk({
      provider: "microworker",
      read_only: true,
      api_orientation: "employer_posted_tasks",
      worker_marketplace_api_supported: false,
      synced_at: result.syncedAt,
      total: typeof payload?.total === "number" ? payload.total : rawRows.length,
      data: result.data,
      intelligence: analyzed,
      summary,
    });
  } catch (err) {
    return mapConnectorError(err);
  }
}

/**
 * GET /v1/microworker/submissions
 * Strictly read-only submissions feed for posted tasks on this account.
 */
export async function handleMicroworkerSubmissions(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  let safeParams: URLSearchParams;
  try {
    safeParams = validateSubmissionsQuery(ctx.url.searchParams);
  } catch (err) {
    return mapConnectorError(err);
  }

  try {
    const result = await fetchMicroworkerGet(ctx.env, "submissions", {
      searchParams: safeParams,
      fetchImpl: ctx.fetchImpl,
    });
    const payload = result.data as { rows?: unknown[]; submissions?: unknown[] } | null;
    const rawRows = Array.isArray(payload?.rows)
      ? payload.rows
      : Array.isArray(payload?.submissions)
        ? payload.submissions
        : [];
    const summary = summarizeMicroworkerMetrics({
      tasks: [],
      analyzedTasks: [],
      submissions: rawRows,
    });

    return jsonOk({
      provider: "microworker",
      read_only: true,
      synced_at: result.syncedAt,
      data: result.data,
      summary,
    });
  } catch (err) {
    return mapConnectorError(err);
  }
}

/**
 * GET /v1/microworker/usage
 * Strictly read-only API key usage stats.
 */
export async function handleMicroworkerUsage(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  try {
    const result = await fetchMicroworkerGet(ctx.env, "usage", { fetchImpl: ctx.fetchImpl });
    return jsonOk({
      provider: "microworker",
      read_only: true,
      synced_at: result.syncedAt,
      data: result.data,
    });
  } catch (err) {
    return mapConnectorError(err);
  }
}

/**
 * POST /v1/microworker/analyze-task
 * Pure read-only local analysis helper for worker-pasted task listings from the
 * Microworker website. Performs zero upstream calls, zero DB writes, zero claims,
 * and zero financial actions.
 */
export async function handleMicroworkerAnalyzeTask(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const parsed = await readJsonBody<{
    title?: string;
    instructions?: string;
    reward_usd?: number | null;
    proof_type?: string | null;
    existing_titles?: string[];
  }>(ctx.request);
  if (!parsed.ok) return jsonError(400, "INVALID_REQUEST", parsed.error);

  const title = typeof parsed.data.title === "string" ? parsed.data.title.trim() : "";
  const instructions = typeof parsed.data.instructions === "string" ? parsed.data.instructions.trim() : "";
  if (!title && !instructions) {
    return jsonError(400, "INVALID_TASK_INPUT", "Provide a task title or instructions copied from microworker.app.");
  }

  const rewardUsd =
    typeof parsed.data.reward_usd === "number" && Number.isFinite(parsed.data.reward_usd) && parsed.data.reward_usd >= 0
      ? parsed.data.reward_usd
      : null;

  const draft = buildWorkerAssistanceDraft({
    title: title || "Pasted Microworker task",
    instructions,
    rewardUsd,
    proofType: typeof parsed.data.proof_type === "string" ? parsed.data.proof_type : "text",
    existingTitles: Array.isArray(parsed.data.existing_titles)
      ? parsed.data.existing_titles.filter((x): x is string => typeof x === "string").slice(0, 50)
      : [],
  });

  return jsonOk({
    provider: "microworker",
    read_only: true,
    analysis: draft,
  });
}
