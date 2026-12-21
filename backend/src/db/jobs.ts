export type JobStatus =
  | "queued"
  | "running"
  | "retry_scheduled"
  | "completed"
  | "failed_exhausted"
  | "cancelled";

export interface BackgroundJobRecord {
  id: string;
  ownerId: string;
  jobType: string;
  idempotencyKey: string;
  status: JobStatus;
  payloadJson: string;
  checkpointJson: string | null;
  resultSummary: string | null;
  attemptCount: number;
  maxAttempts: number;
  nextRetryAt: number | null;
  lockedUntil: number | null;
  lastError: string | null;
  createdAt: number;
  updatedAt: number;
  completedAt: number | null;
}

export interface JobExecutionRecord {
  id: string;
  jobId: string;
  attemptNumber: number;
  status: "running" | "succeeded" | "failed";
  startedAt: number;
  finishedAt: number | null;
  checkpointJson: string | null;
  errorMessage: string | null;
}

interface RawJobRow {
  id: string;
  owner_id: string;
  job_type: string;
  idempotency_key: string;
  status: JobStatus;
  payload_json: string;
  checkpoint_json: string | null;
  result_summary: string | null;
  attempt_count: number;
  max_attempts: number;
  next_retry_at: number | null;
  locked_until: number | null;
  last_error: string | null;
  created_at: number;
  updated_at: number;
  completed_at: number | null;
}

function mapJob(row: RawJobRow): BackgroundJobRecord {
  return {
    id: row.id,
    ownerId: row.owner_id,
    jobType: row.job_type,
    idempotencyKey: row.idempotency_key,
    status: row.status,
    payloadJson: row.payload_json,
    checkpointJson: row.checkpoint_json,
    resultSummary: row.result_summary,
    attemptCount: row.attempt_count,
    maxAttempts: row.max_attempts,
    nextRetryAt: row.next_retry_at,
    lockedUntil: row.locked_until,
    lastError: row.last_error,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    completedAt: row.completed_at,
  };
}

export async function enqueueJobIdempotent(
  db: D1Database,
  params: {
    ownerId: string;
    jobType: string;
    idempotencyKey: string;
    payload: Record<string, unknown>;
    maxAttempts?: number;
    now?: number;
  }
): Promise<{ job: BackgroundJobRecord; created: boolean }> {
  const existing = await db
    .prepare(
      `SELECT * FROM background_jobs
       WHERE owner_id = ? AND idempotency_key = ?
       LIMIT 1`
    )
    .bind(params.ownerId, params.idempotencyKey)
    .first<RawJobRow>();

  if (existing) {
    return { job: mapJob(existing), created: false };
  }

  const now = params.now ?? Date.now();
  const id = crypto.randomUUID();
  const maxAttempts = Math.min(20, Math.max(1, params.maxAttempts ?? 3));
  const payloadJson = JSON.stringify(params.payload);

  await db
    .prepare(
      `INSERT INTO background_jobs (
         id, owner_id, job_type, idempotency_key, status, payload_json,
         checkpoint_json, result_summary, attempt_count, max_attempts,
         next_retry_at, locked_until, last_error, created_at, updated_at, completed_at
       ) VALUES (?, ?, ?, ?, 'queued', ?, NULL, NULL, 0, ?, ?, NULL, NULL, ?, ?, NULL)`
    )
    .bind(id, params.ownerId, params.jobType, params.idempotencyKey, payloadJson, maxAttempts, now, now, now)
    .run();

  const inserted = await getJobById(db, params.ownerId, id);
  if (!inserted) {
    throw new Error("Failed to read back created background job.");
  }
  return { job: inserted, created: true };
}

export async function getJobById(
  db: D1Database,
  ownerId: string,
  jobId: string
): Promise<BackgroundJobRecord | null> {
  const row = await db
    .prepare("SELECT * FROM background_jobs WHERE id = ? AND owner_id = ? LIMIT 1")
    .bind(jobId, ownerId)
    .first<RawJobRow>();
  return row ? mapJob(row) : null;
}

export async function listJobsForOwner(
  db: D1Database,
  ownerId: string,
  limit = 50
): Promise<BackgroundJobRecord[]> {
  const res = await db
    .prepare(
      `SELECT * FROM background_jobs
       WHERE owner_id = ?
       ORDER BY created_at DESC
       LIMIT ?`
    )
    .bind(ownerId, Math.min(100, Math.max(1, limit)))
    .all<RawJobRow>();
  return res.results.map(mapJob);
}

export async function listExecutionsForJob(
  db: D1Database,
  jobId: string
): Promise<JobExecutionRecord[]> {
  const res = await db
    .prepare(
      `SELECT id, job_id, attempt_number, status, started_at, finished_at, checkpoint_json, error_message
       FROM job_executions
       WHERE job_id = ?
       ORDER BY attempt_number ASC`
    )
    .bind(jobId)
    .all<{
      id: string;
      job_id: string;
      attempt_number: number;
      status: "running" | "succeeded" | "failed";
      started_at: number;
      finished_at: number | null;
      checkpoint_json: string | null;
      error_message: string | null;
    }>();

  return res.results.map((r) => ({
    id: r.id,
    jobId: r.job_id,
    attemptNumber: r.attempt_number,
    status: r.status,
    startedAt: r.started_at,
    finishedAt: r.finished_at,
    checkpointJson: r.checkpoint_json,
    errorMessage: r.error_message,
  }));
}

export async function startJobAttempt(
  db: D1Database,
  ownerId: string,
  jobId: string,
  leaseDurationMs = 60_000,
  now = Date.now()
): Promise<{ executionId: string; attemptNumber: number }> {
  const job = await getJobById(db, ownerId, jobId);
  if (!job) {
    throw new Error("Job not found.");
  }
  if (job.status !== "queued" && job.status !== "retry_scheduled") {
    throw new Error(`Cannot start attempt for job in status '${job.status}'.`);
  }
  if (job.attemptCount >= job.maxAttempts) {
    throw new Error("Job has reached max_attempts limit.");
  }

  const nextAttempt = job.attemptCount + 1;
  const executionId = crypto.randomUUID();
  const lockedUntil = now + leaseDurationMs;

  if (!Number.isFinite(leaseDurationMs) || leaseDurationMs < 1_000) {
    throw new Error("leaseDurationMs must be at least 1,000 milliseconds.");
  }
  if (job.nextRetryAt !== null && job.nextRetryAt > now) {
    throw new Error("Job retry is not due yet.");
  }

  const claim = await db
    .prepare(
      `UPDATE background_jobs
       SET status = 'running',
           attempt_count = ?,
           locked_until = ?,
           updated_at = ?
       WHERE id = ? AND owner_id = ? AND status = ? AND attempt_count = ?
         AND (next_retry_at IS NULL OR next_retry_at <= ?)`
    )
    .bind(nextAttempt, lockedUntil, now, jobId, ownerId, job.status, job.attemptCount, now)
    .run();

  if (claim.meta.changes !== 1) {
    throw new Error("Job claim lost to another worker or job state changed.");
  }

  await db
    .prepare(
      `INSERT INTO job_executions (id, job_id, attempt_number, status, started_at, finished_at, checkpoint_json, error_message)
       VALUES (?, ?, ?, 'running', ?, NULL, ?, NULL)`
    )
    .bind(executionId, jobId, nextAttempt, now, job.checkpointJson)
    .run();

  return { executionId, attemptNumber: nextAttempt };
}

export async function saveJobCheckpoint(
  db: D1Database,
  ownerId: string,
  jobId: string,
  executionId: string,
  checkpoint: Record<string, unknown>,
  now = Date.now()
): Promise<void> {
  const checkpointJson = JSON.stringify(checkpoint);
  await db
    .prepare(
      `UPDATE background_jobs
       SET checkpoint_json = ?, updated_at = ?
       WHERE id = ? AND owner_id = ?`
    )
    .bind(checkpointJson, now, jobId, ownerId)
    .run();

  await db
    .prepare(
      `UPDATE job_executions
       SET checkpoint_json = ?
       WHERE id = ? AND job_id = ?`
    )
    .bind(checkpointJson, executionId, jobId)
    .run();
}

export async function completeJobAttempt(
  db: D1Database,
  ownerId: string,
  jobId: string,
  executionId: string,
  resultSummary: string,
  now = Date.now()
): Promise<void> {
  const completion = await db
    .prepare(
      `UPDATE background_jobs
       SET status = 'completed',
           result_summary = ?,
           locked_until = NULL,
           next_retry_at = NULL,
           last_error = NULL,
           completed_at = ?,
           updated_at = ?
       WHERE id = ? AND owner_id = ? AND status = 'running' AND locked_until > ?`
    )
    .bind(resultSummary, now, now, jobId, ownerId, now)
    .run();

  if (completion.meta.changes !== 1) {
    throw new Error("Cannot complete job: execution lease expired or job state changed.");
  }

  await db
    .prepare(
      `UPDATE job_executions
       SET status = 'succeeded', finished_at = ?
       WHERE id = ? AND job_id = ?`
    )
    .bind(now, executionId, jobId)
    .run();
}

export async function failJobAttempt(
  db: D1Database,
  ownerId: string,
  jobId: string,
  executionId: string,
  errorMessage: string,
  retryDelayMs = 30_000,
  now = Date.now()
): Promise<JobStatus> {
  const job = await getJobById(db, ownerId, jobId);
  if (!job) {
    throw new Error("Job not found.");
  }

  const exhausted = job.attemptCount >= job.maxAttempts;
  const nextStatus: JobStatus = exhausted ? "failed_exhausted" : "retry_scheduled";
  const nextRetryAt = exhausted ? null : now + Math.max(1_000, retryDelayMs);

  const failure = await db
    .prepare(
      `UPDATE background_jobs
       SET status = ?,
           last_error = ?,
           next_retry_at = ?,
           locked_until = NULL,
           updated_at = ?
       WHERE id = ? AND owner_id = ? AND status = 'running' AND locked_until > ?`
    )
    .bind(nextStatus, errorMessage, nextRetryAt, now, jobId, ownerId, now)
    .run();

  if (failure.meta.changes !== 1) {
    throw new Error("Cannot fail job: execution lease expired or job state changed.");
  }

  await db
    .prepare(
      `UPDATE job_executions
       SET status = 'failed', finished_at = ?, error_message = ?
       WHERE id = ? AND job_id = ?`
    )
    .bind(now, errorMessage, executionId, jobId)
    .run();

  return nextStatus;
}
