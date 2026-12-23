import { executeTaskById, runDueTasksBatch } from "../ai/task-executor.js";
import {
  approveTask,
  cancelTask,
  createTask,
  getTaskById,
  listTaskEvents,
  listTasksForOwner,
  retryTask,
  updateTask,
  type TaskStatus,
  type TaskType,
} from "../db/tasks.js";
import { jsonError, jsonOk } from "../http/response.js";
import type { RouteContext } from "../http/router.js";
import { readJsonBody } from "../http/validation.js";
import { requireOwnerSession } from "../security/auth.js";

const VALID_TASK_TYPES = new Set<TaskType>([
  "general",
  "research",
  "creation",
  "drive_ingestion",
  "improvement",
  "integration",
  "income_research",
]);

const VALID_TASK_STATUSES = new Set<TaskStatus>([
  "pending",
  "awaiting_approval",
  "running",
  "paused",
  "completed",
  "failed",
  "cancelled",
]);

export async function handleListTasks(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const rawStatus = ctx.url.searchParams.get("status")?.trim();
  const status = rawStatus && VALID_TASK_STATUSES.has(rawStatus as TaskStatus)
    ? (rawStatus as TaskStatus)
    : undefined;
  if (rawStatus && !status) {
    return jsonError(400, "INVALID_STATUS", "Invalid task status filter.");
  }

  const limit = Number(ctx.url.searchParams.get("limit") ?? 50);
  const tasks = await listTasksForOwner(ctx.env.DB, auth.owner.ownerId, {
    status,
    limit: Number.isFinite(limit) ? limit : 50,
  });
  return jsonOk({ tasks });
}

export async function handleCreateTask(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const parsed = await readJsonBody<{
    title?: string;
    description?: string;
    task_type?: string;
    priority?: number;
    requires_approval?: boolean;
    approval_reason?: string | null;
    schedule_cron?: string | null;
    next_run_at?: number | null;
    max_retries?: number;
    linked_creation_id?: string | null;
    metadata?: Record<string, unknown>;
  }>(ctx.request);
  if (!parsed.ok) return jsonError(400, "INVALID_REQUEST", parsed.error);

  const title = parsed.data.title?.trim() ?? "";
  if (!title || title.length > 200) {
    return jsonError(400, "INVALID_TITLE", "title must be 1–200 characters.");
  }

  const rawType = parsed.data.task_type?.trim() ?? "general";
  if (!VALID_TASK_TYPES.has(rawType as TaskType)) {
    return jsonError(400, "INVALID_TASK_TYPE", "Unsupported task_type.");
  }

  const task = await createTask(ctx.env.DB, {
    ownerId: auth.owner.ownerId,
    title,
    description: parsed.data.description,
    taskType: rawType as TaskType,
    priority: parsed.data.priority,
    requiresApproval: parsed.data.requires_approval,
    approvalReason: parsed.data.approval_reason,
    scheduleCron: parsed.data.schedule_cron,
    nextRunAt: parsed.data.next_run_at,
    maxRetries: parsed.data.max_retries,
    linkedCreationId: parsed.data.linked_creation_id,
    metadata: parsed.data.metadata,
  });
  return jsonOk({ task }, 201);
}

export async function handleUpdateTask(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const taskId = ctx.params.taskId?.trim();
  if (!taskId) return jsonError(400, "INVALID_TASK_ID", "Missing taskId.");

  const parsed = await readJsonBody<{
    title?: string;
    description?: string;
    priority?: number;
    status?: string;
    result_summary?: string | null;
    verification_evidence?: string | null;
    last_error?: string | null;
    schedule_cron?: string | null;
    next_run_at?: number | null;
  }>(ctx.request);
  if (!parsed.ok) return jsonError(400, "INVALID_REQUEST", parsed.error);

  let status: TaskStatus | undefined;
  if (parsed.data.status !== undefined) {
    const raw = parsed.data.status.trim();
    if (!VALID_TASK_STATUSES.has(raw as TaskStatus)) {
      return jsonError(400, "INVALID_STATUS", "Invalid task status.");
    }
    status = raw as TaskStatus;
  }

  try {
    const updated = await updateTask(ctx.env.DB, auth.owner.ownerId, taskId, {
      title: parsed.data.title,
      description: parsed.data.description,
      priority: parsed.data.priority,
      status,
      resultSummary: parsed.data.result_summary,
      verificationEvidence: parsed.data.verification_evidence,
      lastError: parsed.data.last_error,
      scheduleCron: parsed.data.schedule_cron,
      nextRunAt: parsed.data.next_run_at,
    });
    if (!updated) return jsonError(404, "TASK_NOT_FOUND", "Task not found.");
    return jsonOk({ task: updated });
  } catch (err) {
    if (err instanceof Error && err.message === "OWNER_APPROVAL_REQUIRED") {
      return jsonError(
        403,
        "OWNER_APPROVAL_REQUIRED",
        "This task requires explicit owner approval via /v1/tasks/:taskId/approve before running or completing."
      );
    }
    throw err;
  }
}

export async function handleApproveTask(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const taskId = ctx.params.taskId?.trim();
  if (!taskId) return jsonError(400, "INVALID_TASK_ID", "Missing taskId.");

  const parsed = await readJsonBody<{ note?: string | null }>(ctx.request);
  const note = parsed.ok ? parsed.data.note : null;

  const updated = await approveTask(ctx.env.DB, auth.owner.ownerId, taskId, auth.owner.email, note);
  if (!updated) return jsonError(404, "TASK_NOT_FOUND", "Task not found.");
  return jsonOk({ task: updated });
}

export async function handleCancelTask(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const taskId = ctx.params.taskId?.trim();
  if (!taskId) return jsonError(400, "INVALID_TASK_ID", "Missing taskId.");

  const parsed = await readJsonBody<{ reason?: string | null }>(ctx.request);
  const reason = parsed.ok ? parsed.data.reason : null;

  const updated = await cancelTask(ctx.env.DB, auth.owner.ownerId, taskId, reason);
  if (!updated) return jsonError(404, "TASK_NOT_FOUND", "Task not found.");
  return jsonOk({ task: updated });
}

export async function handleRetryTask(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const taskId = ctx.params.taskId?.trim();
  if (!taskId) return jsonError(400, "INVALID_TASK_ID", "Missing taskId.");

  const result = await retryTask(ctx.env.DB, auth.owner.ownerId, taskId);
  if (!result.task) return jsonError(404, "TASK_NOT_FOUND", "Task not found.");
  if (result.error === "MAX_RETRIES_EXCEEDED") {
    return jsonError(409, "MAX_RETRIES_EXCEEDED", "Task has exhausted its retry budget.");
  }
  if (result.error === "INVALID_STATE") {
    return jsonError(409, "INVALID_TASK_STATE", "Only failed or paused tasks can be retried.");
  }
  return jsonOk({ task: result.task });
}

export async function handleGetTaskHistory(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const taskId = ctx.params.taskId?.trim();
  if (!taskId) return jsonError(400, "INVALID_TASK_ID", "Missing taskId.");

  const task = await getTaskById(ctx.env.DB, auth.owner.ownerId, taskId);
  if (!task) return jsonError(404, "TASK_NOT_FOUND", "Task not found.");

  const events = await listTaskEvents(ctx.env.DB, auth.owner.ownerId, taskId);
  return jsonOk({ task, events });
}

export async function handleRunTask(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const taskId = ctx.params.taskId?.trim();
  if (!taskId) return jsonError(400, "INVALID_TASK_ID", "Missing taskId.");

  const result = await executeTaskById(ctx.env, auth.owner.ownerId, taskId, {
    leaseOwner: "owner-manual-run",
    fetchImpl: ctx.fetchImpl,
  });
  const updatedTask = await getTaskById(ctx.env.DB, auth.owner.ownerId, taskId);
  if (!updatedTask) return jsonError(404, "TASK_NOT_FOUND", "Task not found.");

  return jsonOk({
    execution: result,
    task: updatedTask,
  });
}

export async function handleRunDueTasks(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const parsed = await readJsonBody<{ max_concurrency?: number; max_tasks?: number }>(ctx.request);
  const maxConcurrency = parsed.ok ? parsed.data.max_concurrency : undefined;
  const maxTasks = parsed.ok ? parsed.data.max_tasks : undefined;

  const report = await runDueTasksBatch(ctx.env, auth.owner.ownerId, {
    maxConcurrency,
    maxTasks,
    leaseOwner: "owner-batch-run",
    fetchImpl: ctx.fetchImpl,
  });

  return jsonOk({ report });
}
