export type TaskType =
  | "general"
  | "research"
  | "creation"
  | "drive_ingestion"
  | "improvement"
  | "integration"
  | "income_research";

export type TaskStatus =
  | "pending"
  | "awaiting_approval"
  | "running"
  | "paused"
  | "completed"
  | "failed"
  | "cancelled";

export type TaskEventType =
  | "created"
  | "updated"
  | "approved"
  | "rejected"
  | "started"
  | "completed"
  | "failed"
  | "retried"
  | "paused"
  | "resumed"
  | "cancelled";

export interface AciTaskRecord {
  id: string;
  owner_id: string;
  title: string;
  description: string;
  task_type: TaskType;
  priority: number;
  status: TaskStatus;
  requires_approval: boolean;
  approval_reason: string | null;
  approved_at: number | null;
  approved_by: string | null;
  schedule_cron: string | null;
  next_run_at: number | null;
  last_run_at: number | null;
  retry_count: number;
  max_retries: number;
  last_error: string | null;
  result_summary: string | null;
  verification_evidence: string | null;
  linked_creation_id: string | null;
  metadata_json: string;
  created_at: number;
  updated_at: number;
  completed_at: number | null;
}

export interface AciTaskEventRecord {
  id: string;
  task_id: string;
  event_type: TaskEventType;
  actor: string;
  from_status: string | null;
  to_status: string | null;
  detail: string | null;
  created_at: number;
}

interface RawTaskRow {
  id: string;
  owner_id: string;
  title: string;
  description: string;
  task_type: TaskType;
  priority: number;
  status: TaskStatus;
  requires_approval: number;
  approval_reason: string | null;
  approved_at: number | null;
  approved_by: string | null;
  schedule_cron: string | null;
  next_run_at: number | null;
  last_run_at: number | null;
  retry_count: number;
  max_retries: number;
  last_error: string | null;
  result_summary: string | null;
  verification_evidence: string | null;
  linked_creation_id: string | null;
  metadata_json: string;
  created_at: number;
  updated_at: number;
  completed_at: number | null;
}

function mapTask(row: RawTaskRow): AciTaskRecord {
  return {
    ...row,
    requires_approval: row.requires_approval === 1,
  };
}

export async function recordTaskEvent(
  db: D1Database,
  params: {
    ownerId: string;
    taskId: string;
    eventType: TaskEventType;
    actor?: string;
    fromStatus?: string | null;
    toStatus?: string | null;
    detail?: string | null;
    now?: number;
  }
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO aci_task_events (
         id, owner_id, task_id, event_type, actor, from_status, to_status, detail, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      crypto.randomUUID(),
      params.ownerId,
      params.taskId,
      params.eventType,
      params.actor ?? "owner",
      params.fromStatus ?? null,
      params.toStatus ?? null,
      params.detail ? params.detail.slice(0, 1000) : null,
      params.now ?? Date.now()
    )
    .run();
}

export async function createTask(
  db: D1Database,
  params: {
    ownerId: string;
    title: string;
    description?: string;
    taskType?: TaskType;
    priority?: number;
    requiresApproval?: boolean;
    approvalReason?: string | null;
    scheduleCron?: string | null;
    nextRunAt?: number | null;
    maxRetries?: number;
    linkedCreationId?: string | null;
    metadata?: Record<string, unknown>;
    now?: number;
  }
): Promise<AciTaskRecord> {
  const now = params.now ?? Date.now();
  const id = crypto.randomUUID();
  const priority = Math.min(100, Math.max(0, Math.round(params.priority ?? 50)));
  const maxRetries = Math.min(10, Math.max(0, Math.round(params.maxRetries ?? 3)));
  const requiresApproval = Boolean(params.requiresApproval);
  const initialStatus: TaskStatus = requiresApproval ? "awaiting_approval" : "pending";

  await db
    .prepare(
      `INSERT INTO aci_tasks (
         id, owner_id, title, description, task_type, priority, status,
         requires_approval, approval_reason, approved_at, approved_by,
         schedule_cron, next_run_at, last_run_at, retry_count, max_retries,
         last_error, result_summary, verification_evidence, linked_creation_id,
         metadata_json, created_at, updated_at, completed_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?, NULL, 0, ?, NULL, NULL, NULL, ?, ?, ?, ?, NULL)`
    )
    .bind(
      id,
      params.ownerId,
      params.title.trim().slice(0, 200),
      (params.description ?? "").trim().slice(0, 4000),
      params.taskType ?? "general",
      priority,
      initialStatus,
      requiresApproval ? 1 : 0,
      params.approvalReason ? params.approvalReason.trim().slice(0, 500) : null,
      params.scheduleCron ? params.scheduleCron.trim().slice(0, 64) : null,
      params.nextRunAt ?? null,
      maxRetries,
      params.linkedCreationId ?? null,
      JSON.stringify(params.metadata ?? {}),
      now,
      now
    )
    .run();

  await recordTaskEvent(db, {
    ownerId: params.ownerId,
    taskId: id,
    eventType: "created",
    fromStatus: null,
    toStatus: initialStatus,
    detail: requiresApproval
      ? `Created awaiting owner approval: ${params.approvalReason ?? "Approval checkpoint"}`
      : "Task created",
    now,
  });

  const created = await getTaskById(db, params.ownerId, id);
  if (!created) throw new Error("Failed to read created task.");
  return created;
}

export async function getTaskById(
  db: D1Database,
  ownerId: string,
  taskId: string
): Promise<AciTaskRecord | null> {
  const row = await db
    .prepare("SELECT * FROM aci_tasks WHERE id = ? AND owner_id = ? LIMIT 1")
    .bind(taskId, ownerId)
    .first<RawTaskRow>();
  return row ? mapTask(row) : null;
}

export async function listTasksForOwner(
  db: D1Database,
  ownerId: string,
  options?: { status?: TaskStatus; limit?: number }
): Promise<AciTaskRecord[]> {
  const limit = Math.min(200, Math.max(1, options?.limit ?? 50));
  if (options?.status) {
    const res = await db
      .prepare(
        `SELECT * FROM aci_tasks
         WHERE owner_id = ? AND status = ?
         ORDER BY priority DESC, updated_at DESC
         LIMIT ?`
      )
      .bind(ownerId, options.status, limit)
      .all<RawTaskRow>();
    return res.results.map(mapTask);
  }
  const res = await db
    .prepare(
      `SELECT * FROM aci_tasks
       WHERE owner_id = ?
       ORDER BY priority DESC, updated_at DESC
       LIMIT ?`
    )
    .bind(ownerId, limit)
    .all<RawTaskRow>();
  return res.results.map(mapTask);
}

export async function listTaskEvents(
  db: D1Database,
  ownerId: string,
  taskId: string
): Promise<AciTaskEventRecord[]> {
  const res = await db
    .prepare(
      `SELECT id, task_id, event_type, actor, from_status, to_status, detail, created_at
       FROM aci_task_events
       WHERE owner_id = ? AND task_id = ?
       ORDER BY created_at DESC
       LIMIT 100`
    )
    .bind(ownerId, taskId)
    .all<AciTaskEventRecord>();
  return res.results;
}

export async function updateTask(
  db: D1Database,
  ownerId: string,
  taskId: string,
  patch: {
    title?: string;
    description?: string;
    priority?: number;
    status?: TaskStatus;
    resultSummary?: string | null;
    verificationEvidence?: string | null;
    lastError?: string | null;
    scheduleCron?: string | null;
    nextRunAt?: number | null;
  },
  now = Date.now()
): Promise<AciTaskRecord | null> {
  const existing = await getTaskById(db, ownerId, taskId);
  if (!existing) return null;

  // Enforce approval gate: awaiting_approval tasks cannot jump to running/completed without explicit approve endpoint
  if (
    existing.status === "awaiting_approval" &&
    (patch.status === "running" || patch.status === "completed")
  ) {
    throw new Error("OWNER_APPROVAL_REQUIRED");
  }

  const nextStatus = patch.status ?? existing.status;
  const completedAt = nextStatus === "completed" ? existing.completed_at ?? now : existing.completed_at;
  const nextPriority =
    patch.priority !== undefined ? Math.min(100, Math.max(0, Math.round(patch.priority))) : existing.priority;

  await db
    .prepare(
      `UPDATE aci_tasks
       SET title = ?,
           description = ?,
           priority = ?,
           status = ?,
           result_summary = ?,
           verification_evidence = ?,
           last_error = ?,
           schedule_cron = ?,
           next_run_at = ?,
           completed_at = ?,
           updated_at = ?
       WHERE id = ? AND owner_id = ?`
    )
    .bind(
      patch.title !== undefined ? patch.title.trim().slice(0, 200) : existing.title,
      patch.description !== undefined ? patch.description.trim().slice(0, 4000) : existing.description,
      nextPriority,
      nextStatus,
      patch.resultSummary !== undefined ? patch.resultSummary : existing.result_summary,
      patch.verificationEvidence !== undefined ? patch.verificationEvidence : existing.verification_evidence,
      patch.lastError !== undefined ? patch.lastError : existing.last_error,
      patch.scheduleCron !== undefined ? patch.scheduleCron : existing.schedule_cron,
      patch.nextRunAt !== undefined ? patch.nextRunAt : existing.next_run_at,
      completedAt,
      now,
      taskId,
      ownerId
    )
    .run();

  const eventType: TaskEventType =
    nextStatus === "completed" && existing.status !== "completed"
      ? "completed"
      : nextStatus === "failed" && existing.status !== "failed"
        ? "failed"
        : nextStatus === "paused" && existing.status !== "paused"
          ? "paused"
          : nextStatus === "cancelled" && existing.status !== "cancelled"
            ? "cancelled"
            : nextStatus === "running" && existing.status !== "running"
              ? "started"
              : "updated";

  await recordTaskEvent(db, {
    ownerId,
    taskId,
    eventType,
    fromStatus: existing.status,
    toStatus: nextStatus,
    detail: patch.resultSummary ?? patch.lastError ?? "Task updated",
    now,
  });

  return getTaskById(db, ownerId, taskId);
}

export async function approveTask(
  db: D1Database,
  ownerId: string,
  taskId: string,
  actor: string,
  note?: string | null,
  now = Date.now()
): Promise<AciTaskRecord | null> {
  const existing = await getTaskById(db, ownerId, taskId);
  if (!existing) return null;
  if (existing.status !== "awaiting_approval") return existing;

  await db
    .prepare(
      `UPDATE aci_tasks
       SET status = 'pending',
           approved_at = ?,
           approved_by = ?,
           updated_at = ?
       WHERE id = ? AND owner_id = ?`
    )
    .bind(now, actor.slice(0, 120), now, taskId, ownerId)
    .run();

  await recordTaskEvent(db, {
    ownerId,
    taskId,
    eventType: "approved",
    actor,
    fromStatus: "awaiting_approval",
    toStatus: "pending",
    detail: note?.trim() || "Owner approved execution",
    now,
  });

  return getTaskById(db, ownerId, taskId);
}

export async function cancelTask(
  db: D1Database,
  ownerId: string,
  taskId: string,
  reason?: string | null,
  now = Date.now()
): Promise<AciTaskRecord | null> {
  const existing = await getTaskById(db, ownerId, taskId);
  if (!existing) return null;
  if (existing.status === "cancelled" || existing.status === "completed") return existing;

  await db
    .prepare(
      `UPDATE aci_tasks
       SET status = 'cancelled',
           updated_at = ?
       WHERE id = ? AND owner_id = ?`
    )
    .bind(now, taskId, ownerId)
    .run();

  await recordTaskEvent(db, {
    ownerId,
    taskId,
    eventType: "cancelled",
    fromStatus: existing.status,
    toStatus: "cancelled",
    detail: reason?.trim() || "Cancelled by owner",
    now,
  });

  return getTaskById(db, ownerId, taskId);
}

export async function retryTask(
  db: D1Database,
  ownerId: string,
  taskId: string,
  now = Date.now()
): Promise<{ task: AciTaskRecord | null; error?: string }> {
  const existing = await getTaskById(db, ownerId, taskId);
  if (!existing) return { task: null };
  if (existing.status !== "failed" && existing.status !== "paused") {
    return { task: existing, error: "INVALID_STATE" };
  }
  if (existing.retry_count >= existing.max_retries) {
    return { task: existing, error: "MAX_RETRIES_EXCEEDED" };
  }

  const nextRetries = existing.retry_count + 1;
  await db
    .prepare(
      `UPDATE aci_tasks
       SET status = 'pending',
           retry_count = ?,
           last_error = NULL,
           updated_at = ?
       WHERE id = ? AND owner_id = ?`
    )
    .bind(nextRetries, now, taskId, ownerId)
    .run();

  await recordTaskEvent(db, {
    ownerId,
    taskId,
    eventType: "retried",
    fromStatus: existing.status,
    toStatus: "pending",
    detail: `Retry scheduled (${nextRetries}/${existing.max_retries})`,
    now,
  });

  return { task: await getTaskById(db, ownerId, taskId) };
}
