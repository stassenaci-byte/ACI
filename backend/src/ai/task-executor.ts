import type { Env } from "../env.js";
import {
  generateRealCreationArtifact,
  SUPPORTED_ARTIFACT_FORMATS,
  type ArtifactFormat,
} from "../creations/generators.js";
import { saveCreationArtifactD1 } from "../db/creation-artifacts.js";
import { createCreationWithVersion } from "../db/creations.js";
import { assessIncomeOpportunityRisk } from "../db/income.js";
import {
  getTaskById,
  recordTaskEvent,
  type AciTaskRecord,
} from "../db/tasks.js";
import { ingestDriveFileForProcessing } from "../drive/ingestion.js";
import { listProviderDescriptors } from "./provider-registry.js";
import { executeRoutedInference } from "./routed-inference.js";

const DEFAULT_LEASE_MS = 120_000;
const BASE_RETRY_BACKOFF_MS = 30_000;
const MAX_RETRY_BACKOFF_MS = 30 * 60_000;
const VALID_FORMATS = new Set<string>(SUPPORTED_ARTIFACT_FORMATS);

export interface TaskExecutionResult {
  task_id: string;
  status: "completed" | "failed" | "skipped" | "retry_scheduled";
  reason: string;
  linked_creation_id: string | null;
  provider: string | null;
  model: string | null;
  verification_evidence: string | null;
  next_run_at: number | null;
}

export interface DueTasksBatchReport {
  recovered_stale_leases: number;
  selected_count: number;
  completed_count: number;
  failed_count: number;
  retry_scheduled_count: number;
  skipped_count: number;
  results: TaskExecutionResult[];
}

function parseMetadata(raw: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function computeRetryBackoffMs(retryCount: number): number {
  const exp = Math.min(6, Math.max(0, retryCount));
  return Math.min(MAX_RETRY_BACKOFF_MS, BASE_RETRY_BACKOFF_MS * Math.pow(2, exp));
}

export async function recoverExpiredTaskLeases(
  db: D1Database,
  ownerId: string,
  now = Date.now()
): Promise<number> {
  const expired = await db
    .prepare(
      `SELECT task_id FROM aci_task_leases
       WHERE owner_id = ? AND leased_until <= ?`
    )
    .bind(ownerId, now)
    .all<{ task_id: string }>();

  let recovered = 0;
  for (const row of expired.results) {
    const task = await getTaskById(db, ownerId, row.task_id);
    if (task && task.status === "running") {
      const nextRetry = task.retry_count + 1;
      const canRetry = task.retry_count < task.max_retries;
      const nextStatus = canRetry ? "pending" : "failed";
      const nextRunAt = canRetry ? now + computeRetryBackoffMs(task.retry_count) : null;
      const update = await db
        .prepare(
          `UPDATE aci_tasks
           SET status = ?,
               retry_count = ?,
               next_run_at = ?,
               last_error = ?,
               updated_at = ?
           WHERE id = ? AND owner_id = ? AND status = 'running'
             AND EXISTS (
               SELECT 1 FROM aci_task_leases
               WHERE task_id = ? AND owner_id = ? AND leased_until <= ?
             )`
        )
        .bind(
          nextStatus,
          nextRetry,
          nextRunAt,
          canRetry
            ? "Recovered after execution lease expired; bounded retry scheduled."
            : "Execution lease expired and retry limit was exhausted.",
          now,
          task.id,
          ownerId,
          task.id,
          ownerId,
          now
        )
        .run();

      if ((update.meta?.changes ?? 0) > 0) {
        await recordTaskEvent(db, {
          ownerId,
          taskId: task.id,
          eventType: canRetry ? "retried" : "failed",
          actor: "task-executor",
          fromStatus: "running",
          toStatus: nextStatus,
          detail: canRetry
            ? `Expired execution lease recovered; retry ${nextRetry}/${task.max_retries} scheduled with backoff.`
            : `Expired execution lease recovered; retry limit ${task.max_retries} exhausted. Task stopped.`,
          now,
        });
        recovered++;
      }
    }

    // Delete only the expired lease. If another worker already reclaimed it,
    // its renewed leased_until value protects it from this cleanup.
    await db
      .prepare(
        "DELETE FROM aci_task_leases WHERE task_id = ? AND owner_id = ? AND leased_until <= ?"
      )
      .bind(row.task_id, ownerId, now)
      .run();
  }
  return recovered;
}

async function claimTaskLease(
  db: D1Database,
  ownerId: string,
  taskId: string,
  leaseOwner: string,
  now: number,
  leaseDurationMs = DEFAULT_LEASE_MS
): Promise<boolean> {
  const leasedUntil = now + leaseDurationMs;
  const inserted = await db
    .prepare(
      `INSERT OR IGNORE INTO aci_task_leases (task_id, owner_id, lease_owner, leased_until, attempt, updated_at)
       VALUES (?, ?, ?, ?, 1, ?)`
    )
    .bind(taskId, ownerId, leaseOwner, leasedUntil, now)
    .run();
  if ((inserted.meta?.changes ?? 0) > 0) {
    return true;
  }

  const updated = await db
    .prepare(
      `UPDATE aci_task_leases
       SET lease_owner = ?, leased_until = ?, attempt = attempt + 1, updated_at = ?
       WHERE task_id = ? AND owner_id = ? AND (leased_until <= ? OR lease_owner = ?)`
    )
    .bind(leaseOwner, leasedUntil, now, taskId, ownerId, now, leaseOwner)
    .run();
  return (updated.meta?.changes ?? 0) > 0;
}

export async function releaseTaskLease(
  db: D1Database,
  ownerId: string,
  taskId: string,
  leaseOwner: string
): Promise<void> {
  await db
    .prepare("DELETE FROM aci_task_leases WHERE task_id = ? AND owner_id = ? AND lease_owner = ?")
    .bind(taskId, ownerId, leaseOwner)
    .run();
}

export async function ownsLiveTaskLease(
  db: D1Database,
  ownerId: string,
  taskId: string,
  leaseOwner: string,
  now: number
): Promise<boolean> {
  const row = await db
    .prepare(
      `SELECT 1 AS owned FROM aci_task_leases
       WHERE task_id = ? AND owner_id = ? AND lease_owner = ? AND leased_until > ?
       LIMIT 1`
    )
    .bind(taskId, ownerId, leaseOwner, now)
    .first<{ owned: number }>();
  return Boolean(row?.owned);
}

export function startTaskLeaseHeartbeat(
  db: D1Database,
  ownerId: string,
  taskId: string,
  leaseOwner: string,
  intervalMs = Math.floor(DEFAULT_LEASE_MS / 3)
): { stop: () => Promise<void> } {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let wakeTimer: (() => void) | undefined;
  const heartbeat = (async () => {
    while (!stopped) {
      await new Promise<void>((resolve) => {
        wakeTimer = () => {
          if (timer !== undefined) clearTimeout(timer);
          timer = undefined;
          wakeTimer = undefined;
          resolve();
        };
        timer = setTimeout(() => {
          timer = undefined;
          wakeTimer = undefined;
          resolve();
        }, intervalMs);
      });
      if (stopped) break;
      const now = Date.now();
      try {
        const renewed = await db
          .prepare(
            `UPDATE aci_task_leases
             SET leased_until = ?, updated_at = ?
             WHERE task_id = ? AND owner_id = ? AND lease_owner = ? AND leased_until > ?`
          )
          .bind(now + DEFAULT_LEASE_MS, now, taskId, ownerId, leaseOwner, now)
          .run();
        if ((renewed.meta?.changes ?? 0) === 0) stopped = true;
      } catch {
        // A transient D1 error is retried on the next heartbeat. The final
        // task write still requires a live lease, so failures remain fail-closed.
      }
    }
  })();
  return {
    stop: async () => {
      stopped = true;
      wakeTimer?.();
      await heartbeat;
    },
  };
}

export async function executeTaskById(
  env: Env,
  ownerId: string,
  taskId: string,
  options?: {
    leaseOwner?: string;
    fetchImpl?: typeof fetch;
    now?: number;
  }
): Promise<TaskExecutionResult> {
  const now = options?.now ?? Date.now();
  // Every invocation gets a unique fencing identity. A stable label such as
  // "aci-scheduler" is useful for audit context but must never let two
  // concurrent executions renew or release each other's lease.
  const leaseOwner = `${options?.leaseOwner ?? "aci-worker"}:${crypto.randomUUID()}`;
  const task = await getTaskById(env.DB, ownerId, taskId);

  if (!task) {
    return {
      task_id: taskId,
      status: "skipped",
      reason: "Task not found.",
      linked_creation_id: null,
      provider: null,
      model: null,
      verification_evidence: null,
      next_run_at: null,
    };
  }

  // Strictly enforce owner approval gate — never auto-run awaiting_approval tasks
  if (task.status === "awaiting_approval") {
    return {
      task_id: task.id,
      status: "skipped",
      reason: "Task is awaiting explicit owner approval and cannot execute automatically.",
      linked_creation_id: task.linked_creation_id,
      provider: null,
      model: null,
      verification_evidence: null,
      next_run_at: task.next_run_at,
    };
  }

  if (task.status === "completed" || task.status === "cancelled" || task.status === "paused") {
    return {
      task_id: task.id,
      status: "skipped",
      reason: `Task is in terminal or paused state "${task.status}".`,
      linked_creation_id: task.linked_creation_id,
      provider: null,
      model: null,
      verification_evidence: task.verification_evidence,
      next_run_at: task.next_run_at,
    };
  }

  const leased = await claimTaskLease(env.DB, ownerId, task.id, leaseOwner, now);
  if (!leased) {
    return {
      task_id: task.id,
      status: "skipped",
      reason: "Task is currently leased by another worker execution.",
      linked_creation_id: task.linked_creation_id,
      provider: null,
      model: null,
      verification_evidence: null,
      next_run_at: task.next_run_at,
    };
  }

  const startUpdate = await env.DB
    .prepare(
      `UPDATE aci_tasks
       SET status = 'running', last_run_at = ?, updated_at = ?
       WHERE id = ? AND owner_id = ? AND status = ?
         AND EXISTS (
           SELECT 1 FROM aci_task_leases
           WHERE task_id = ? AND owner_id = ? AND lease_owner = ? AND leased_until > ?
         )`
    )
    .bind(now, now, task.id, ownerId, task.status, task.id, ownerId, leaseOwner, now)
    .run();
  if ((startUpdate.meta?.changes ?? 0) === 0) {
    await releaseTaskLease(env.DB, ownerId, task.id, leaseOwner);
    return {
      task_id: task.id,
      status: "skipped",
      reason: "Task state or execution lease changed before this worker could start.",
      linked_creation_id: task.linked_creation_id,
      provider: null,
      model: null,
      verification_evidence: task.verification_evidence,
      next_run_at: task.next_run_at,
    };
  }

  await recordTaskEvent(env.DB, {
    ownerId,
    taskId: task.id,
    eventType: "started",
    actor: leaseOwner,
    fromStatus: task.status,
    toStatus: "running",
    detail: `Execution started (${task.task_type})`,
    now,
  });

  const leaseHeartbeat = startTaskLeaseHeartbeat(env.DB, ownerId, task.id, leaseOwner);
  const metadata = parseMetadata(task.metadata_json);

  try {
    let summary = "";
    let evidence = "";
    let linkedCreationId: string | null = task.linked_creation_id;
    let usedProvider: string | null = null;
    let usedModel: string | null = null;

    if (task.task_type === "income_research") {
      const assessment = assessIncomeOpportunityRisk({
        title: task.title,
        description: task.description,
        platform: typeof metadata.platform === "string" ? metadata.platform : undefined,
        upfrontCostUsd: typeof metadata.upfront_cost_usd === "number" ? metadata.upfront_cost_usd : 0,
        namibiaEligibility:
          metadata.namibia_eligibility === "verified" || metadata.namibia_eligibility === "ineligible"
            ? metadata.namibia_eligibility
            : "unverified",
        paymentMethods: Array.isArray(metadata.payment_methods)
          ? metadata.payment_methods.map(String)
          : [],
        feesNotes: typeof metadata.fees_notes === "string" ? metadata.fees_notes : undefined,
      });
      summary = `Deterministic Namibia/scam assessment completed: risk=${assessment.scam_risk_level}, action=${assessment.recommended_action}, flags=${assessment.scam_risk_flags.length}.`;
      evidence = JSON.stringify({
        kind: "income_risk_assessment",
        scam_risk_level: assessment.scam_risk_level,
        zero_cost_compliant: assessment.zero_cost_compliant,
        recommended_action: assessment.recommended_action,
        scam_risk_flags: assessment.scam_risk_flags,
      }).slice(0, 1000);
    } else if (task.task_type === "drive_ingestion") {
      const slotIndex = Number(metadata.slot_index);
      const fileId = typeof metadata.file_id === "string" ? metadata.file_id.trim() : "";
      if (!Number.isInteger(slotIndex) || slotIndex < 1 || slotIndex > 5 || !fileId) {
        throw new Error("drive_ingestion task requires metadata.slot_index (1-5) and metadata.file_id.");
      }
      const ingested = await ingestDriveFileForProcessing(env, ownerId, slotIndex, fileId, {
        fetchImpl: options?.fetchImpl,
        persistKnowledge: true,
      });
      summary = `Ingested Drive file "${ingested.fileName}" (${ingested.extractionStatus}).`;
      evidence = JSON.stringify({
        kind: "drive_ingestion",
        slot_index: slotIndex,
        file_id: fileId,
        extraction_status: ingested.extractionStatus,
      });
    } else if (task.task_type === "integration" || task.task_type === "improvement") {
      const providers = listProviderDescriptors(env);
      const configuredCount = providers.filter((p) => p.configured).length;
      summary = `Readiness check complete: ${configuredCount}/${providers.length} AI provider adapters configured. External approvals remain gated.`;
      evidence = JSON.stringify({
        kind: `${task.task_type}_check`,
        providers: providers.map((p) => ({ id: p.id, configured: p.configured })),
      });
    } else {
      // general / research / creation -> real routed AI inference + persisted creation artifact
      const prompt = task.description.trim()
        ? `${task.title}\n\n${task.description}`
        : task.title;
      const routed = await executeRoutedInference(
        env,
        {
          model: "",
          systemInstruction:
            "You are ACI's autonomous background task engine. Produce accurate, structured, honest output without fabricating unverified facts.",
          messages: [{ role: "user", parts: [{ type: "text", text: prompt }] }],
        },
        {
          ownerId,
          promptText: prompt,
          taskType: task.task_type === "research" ? "reasoning" : "fast_qa",
          queueOnOutage: false,
          fetchImpl: options?.fetchImpl,
          nowMs: now,
        }
      );

      usedProvider = routed.response.provider;
      usedModel = routed.response.model;
      summary = routed.response.text.slice(0, 1200);

      // Save result as a real downloadable creation artifact
      const rawFmt =
        typeof metadata.artifact_format === "string"
          ? metadata.artifact_format.trim().toLowerCase()
          : "md";
      const format: ArtifactFormat = VALID_FORMATS.has(rawFmt) ? (rawFmt as ArtifactFormat) : "md";
      const creationId = crypto.randomUUID();
      const artifact = await generateRealCreationArtifact({
        title: task.title,
        body: routed.response.text,
        format,
      });

      await createCreationWithVersion(env.DB, {
        id: creationId,
        ownerId,
        title: task.title,
        category: format === "svg" || format === "obj" || format === "stl" || format === "wav"
          ? "media"
          : format === "html" || format === "code" || format === "json"
            ? "code"
            : "document",
        summary: artifact.previewText,
        now,
      });
      await saveCreationArtifactD1(env.DB, {
        ownerId,
        creationId,
        versionNumber: 1,
        artifact,
        now,
      });
      linkedCreationId = creationId;
      evidence = JSON.stringify({
        kind: "ai_task_artifact",
        provider: usedProvider,
        model: usedModel,
        fallback_used: routed.routing.fallback_used,
        creation_id: creationId,
        artifact_format: artifact.format,
        size_bytes: artifact.sizeBytes,
        sha256_hex: artifact.sha256Hex,
      }).slice(0, 1000);
    }

    const doneAt = Math.max(Date.now(), now + 1);
    const completeUpdate = await env.DB
      .prepare(
        `UPDATE aci_tasks
         SET status = 'completed',
             result_summary = ?,
             verification_evidence = ?,
             linked_creation_id = ?,
             last_error = NULL,
             next_run_at = NULL,
             completed_at = ?,
             updated_at = ?
         WHERE id = ? AND owner_id = ? AND status = 'running'
           AND EXISTS (
             SELECT 1 FROM aci_task_leases
             WHERE task_id = ? AND owner_id = ? AND lease_owner = ? AND leased_until > ?
           )`
      )
      .bind(summary.slice(0, 1500), evidence, linkedCreationId, doneAt, doneAt, task.id, ownerId, task.id, ownerId, leaseOwner, Date.now())
      .run();

    if ((completeUpdate.meta?.changes ?? 0) === 0) {
      throw new Error("Task execution lease expired or changed before completion; stale worker result was discarded.");
    }

    await recordTaskEvent(env.DB, {
      ownerId,
      taskId: task.id,
      eventType: "completed",
      actor: leaseOwner,
      fromStatus: "running",
      toStatus: "completed",
      detail: summary.slice(0, 400),
      now: doneAt,
    });

    await releaseTaskLease(env.DB, ownerId, task.id, leaseOwner);
    return {
      task_id: task.id,
      status: "completed",
      reason: "Executed and verified.",
      linked_creation_id: linkedCreationId,
      provider: usedProvider,
      model: usedModel,
      verification_evidence: evidence,
      next_run_at: null,
    };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : "Task execution failed.";
    const failAt = Math.max(Date.now(), now + 1);
    const canRetry = task.retry_count < task.max_retries;
    if (!(await ownsLiveTaskLease(env.DB, ownerId, task.id, leaseOwner, failAt))) {
      return {
        task_id: task.id,
        status: "skipped",
        reason: "This worker no longer owns a live execution lease; stale failure was discarded.",
        linked_creation_id: task.linked_creation_id,
        provider: null,
        model: null,
        verification_evidence: task.verification_evidence,
        next_run_at: task.next_run_at,
      };
    }

    if (canRetry) {
      const nextRetry = task.retry_count + 1;
      const nextRunAt = failAt + computeRetryBackoffMs(nextRetry - 1);
      const retryUpdate = await env.DB
        .prepare(
          `UPDATE aci_tasks
           SET status = 'pending',
               retry_count = ?,
               next_run_at = ?,
               last_error = ?,
               updated_at = ?
           WHERE id = ? AND owner_id = ? AND status = 'running'
             AND EXISTS (
               SELECT 1 FROM aci_task_leases
               WHERE task_id = ? AND owner_id = ? AND lease_owner = ? AND leased_until > ?
             )`
        )
        .bind(nextRetry, nextRunAt, errMsg.slice(0, 1000), failAt, task.id, ownerId, task.id, ownerId, leaseOwner, failAt)
        .run();

      if ((retryUpdate.meta?.changes ?? 0) === 0) {
        await releaseTaskLease(env.DB, ownerId, task.id, leaseOwner);
        return {
          task_id: task.id,
          status: "skipped",
          reason: "Execution lease changed before retry scheduling; stale worker update was discarded.",
          linked_creation_id: task.linked_creation_id,
          provider: null,
          model: null,
          verification_evidence: task.verification_evidence,
          next_run_at: task.next_run_at,
        };
      }
      await releaseTaskLease(env.DB, ownerId, task.id, leaseOwner);

      await recordTaskEvent(env.DB, {
        ownerId,
        taskId: task.id,
        eventType: "retried",
        actor: leaseOwner,
        fromStatus: "running",
        toStatus: "pending",
        detail: `Retry ${nextRetry}/${task.max_retries} scheduled after failure: ${errMsg.slice(0, 240)}`,
        now: failAt,
      });

      return {
        task_id: task.id,
        status: "retry_scheduled",
        reason: errMsg,
        linked_creation_id: task.linked_creation_id,
        provider: null,
        model: null,
        verification_evidence: null,
        next_run_at: nextRunAt,
      };
    }

    const failUpdate = await env.DB
      .prepare(
        `UPDATE aci_tasks
         SET status = 'failed',
             last_error = ?,
             updated_at = ?
         WHERE id = ? AND owner_id = ? AND status = 'running'
           AND EXISTS (
             SELECT 1 FROM aci_task_leases
             WHERE task_id = ? AND owner_id = ? AND lease_owner = ? AND leased_until > ?
           )`
      )
      .bind(errMsg.slice(0, 1000), failAt, task.id, ownerId, task.id, ownerId, leaseOwner, failAt)
      .run();

    if ((failUpdate.meta?.changes ?? 0) === 0) {
      await releaseTaskLease(env.DB, ownerId, task.id, leaseOwner);
      return {
        task_id: task.id,
        status: "skipped",
        reason: "Execution lease changed before failure recording; stale worker update was discarded.",
        linked_creation_id: task.linked_creation_id,
        provider: null,
        model: null,
        verification_evidence: task.verification_evidence,
        next_run_at: task.next_run_at,
      };
    }
    await releaseTaskLease(env.DB, ownerId, task.id, leaseOwner);

    await recordTaskEvent(env.DB, {
      ownerId,
      taskId: task.id,
      eventType: "failed",
      actor: leaseOwner,
      fromStatus: "running",
      toStatus: "failed",
      detail: errMsg.slice(0, 400),
      now: failAt,
    });

    return {
      task_id: task.id,
      status: "failed",
      reason: errMsg,
      linked_creation_id: task.linked_creation_id,
      provider: null,
      model: null,
      verification_evidence: null,
      next_run_at: null,
    };
  } finally {
    await leaseHeartbeat.stop();
  }
}

export async function runDueTasksBatch(
  env: Env,
  ownerId: string,
  options?: {
    maxConcurrency?: number;
    maxTasks?: number;
    leaseOwner?: string;
    fetchImpl?: typeof fetch;
    now?: number;
  }
): Promise<DueTasksBatchReport> {
  const now = options?.now ?? Date.now();
  const maxTasks = Math.min(20, Math.max(1, options?.maxTasks ?? 6));
  const maxConcurrency = Math.min(5, Math.max(1, options?.maxConcurrency ?? 3));

  const recovered = await recoverExpiredTaskLeases(env.DB, ownerId, now);

  const dueRows = await env.DB
    .prepare(
      `SELECT id FROM aci_tasks
       WHERE owner_id = ?
         AND status = 'pending'
         AND (next_run_at IS NULL OR next_run_at <= ?)
       ORDER BY priority DESC, created_at ASC
       LIMIT ?`
    )
    .bind(ownerId, now, maxTasks)
    .all<{ id: string }>();

  const taskIds = dueRows.results.map((r) => r.id);
  const results: TaskExecutionResult[] = [];

  for (let i = 0; i < taskIds.length; i += maxConcurrency) {
    const chunk = taskIds.slice(i, i + maxConcurrency);
    const settled = await Promise.allSettled(
      chunk.map((id) =>
        executeTaskById(env, ownerId, id, {
          leaseOwner: options?.leaseOwner ?? "aci-scheduler",
          fetchImpl: options?.fetchImpl,
          now,
        })
      )
    );
    for (let j = 0; j < settled.length; j++) {
      const outcome = settled[j]!;
      if (outcome.status === "fulfilled") {
        results.push(outcome.value);
      } else {
        results.push({
          task_id: chunk[j]!,
          status: "failed",
          reason: outcome.reason instanceof Error ? outcome.reason.message : String(outcome.reason),
          linked_creation_id: null,
          provider: null,
          model: null,
          verification_evidence: null,
          next_run_at: null,
        });
      }
    }
  }

  return {
    recovered_stale_leases: recovered,
    selected_count: taskIds.length,
    completed_count: results.filter((r) => r.status === "completed").length,
    failed_count: results.filter((r) => r.status === "failed").length,
    retry_scheduled_count: results.filter((r) => r.status === "retry_scheduled").length,
    skipped_count: results.filter((r) => r.status === "skipped").length,
    results,
  };
}
