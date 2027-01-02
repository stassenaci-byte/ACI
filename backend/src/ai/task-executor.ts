import type { Env } from "../env.js";
import {
  generateRealCreationArtifact,
  SUPPORTED_ARTIFACT_FORMATS,
  type ArtifactFormat,
} from "../creations/generators.js";
import { saveCreationArtifactD1 } from "../db/creation-artifacts.js";
import { createCreationWithVersion } from "../db/creations.js";
import { assessIncomeOpportunityRisk } from "../db/income.js";
import { createMemoryItem } from "../db/memory.js";
import { scaffoldSoftwareProject, type ProjectTemplateKind } from "./project-scaffolder.js";
import { buildProjectSourceArchive } from "../creations/project-source-archive.js";
import { dispatchGeneratedAndroidBuild, getGeneratedAndroidBuildStatus } from "../creations/github-android-build.js";
import {
  getTaskById,
  recordTaskEvent,
  type AciTaskRecord,
} from "../db/tasks.js";
import { ingestDriveFileForProcessing } from "../drive/ingestion.js";
import { listProviderDescriptors } from "./provider-registry.js";
import { ProviderError } from "./provider.js";
import { executeRoutedInference } from "./routed-inference.js";
import { runAutonomousAssessmentCycle } from "./improvement-engine.js";

const DEFAULT_LEASE_MS = 120_000;
const BASE_RETRY_BACKOFF_MS = 30_000;
const MAX_RETRY_BACKOFF_MS = 30 * 60_000;
const MAX_PROVIDER_COOLDOWN_MS = 6 * 60 * 60_000;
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
  budget_deferred_count: number;
}



async function persistTaskOutcomeMemory(
  env: Env,
  task: AciTaskRecord,
  outcome: "completed" | "failed",
  summary: string,
  evidence: string | null,
  now: number
): Promise<void> {
  // Outcome memories are owner-scoped, deduplicated by the memory store, and
  // deliberately unverified: task completion is not proof that its content is true.
  // A later retrieval/evaluation pass can use these records as experience signals.
  const cleanSummary = summary.trim().slice(0, 1400);
  if (!cleanSummary) return;
  try {
    await createMemoryItem(env.DB, {
      ownerId: task.owner_id,
      memoryType: "project_knowledge",
      title: `Task outcome: ${task.title} [${outcome}]`,
      content: [
        `Outcome: ${outcome}`,
        `Task type: ${task.task_type}`,
        `Objective: ${task.title}`,
        task.description ? `Context: ${task.description.slice(0, 1200)}` : "",
        `Observed result: ${cleanSummary}`,
        evidence ? `Verification evidence: ${evidence.slice(0, 700)}` : "",
        "Learning status: unverified experience; do not treat this record as authoritative fact or guaranteed procedure.",
      ].filter(Boolean).join("\n"),
      sourceType: "task_outcome",
      sourceRef: task.id,
      confidence: outcome === "completed" ? 65 : 45,
      verificationStatus: "unverified",
      tags: ["task-outcome", outcome, task.task_type, "experience-learning"],
      now,
    });
  } catch {
    // Learning persistence must never turn a successfully executed task into failure.
  }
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
  // Cast the persisted timestamp explicitly: older databases may contain
  // numeric lease values stored as TEXT, and SQLite's comparison affinity can
  // otherwise leave expired leases untouched.
  const leases = await db
    .prepare(
      `SELECT task_id, CAST(leased_until AS INTEGER) AS leased_until_ms
       FROM aci_task_leases
       WHERE owner_id = ?
         AND CAST(leased_until AS INTEGER) <= CAST(? AS INTEGER)`
    )
    .bind(ownerId, now)
    .all<{ task_id: string; leased_until_ms: number | string }>();

  const expiredTaskIds = leases.results
    .filter((row) => Number.isFinite(Number(row.leased_until_ms)) && Number(row.leased_until_ms) <= now)
    .map((row) => row.task_id);

  let recovered = 0;
  for (const taskId of expiredTaskIds) {
    await db
      .prepare("DELETE FROM aci_task_leases WHERE task_id = ? AND owner_id = ?")
      .bind(taskId, ownerId)
      .run();

    const task = await getTaskById(db, ownerId, taskId);
    if (task && task.status === "running") {
      await db
        .prepare(
          `UPDATE aci_tasks
           SET status = 'pending',
               last_error = 'Recovered from expired execution lease.',
               updated_at = ?
           WHERE id = ? AND owner_id = ?`
        )
        .bind(now, task.id, ownerId)
        .run();

      await recordTaskEvent(db, {
        ownerId,
        taskId: task.id,
        eventType: "retried",
        actor: "task-executor",
        fromStatus: "running",
        toStatus: "pending",
        detail: "Stuck running lease expired; automatically returned to pending queue.",
        now,
      });
      recovered++;
    }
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

async function releaseTaskLease(db: D1Database, ownerId: string, taskId: string): Promise<void> {
  await db
    .prepare("DELETE FROM aci_task_leases WHERE task_id = ? AND owner_id = ?")
    .bind(taskId, ownerId)
    .run();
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
  const leaseOwner = options?.leaseOwner ?? "aci-worker";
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

  await env.DB
    .prepare("UPDATE aci_tasks SET status = 'running', last_run_at = ?, updated_at = ? WHERE id = ? AND owner_id = ?")
    .bind(now, now, task.id, ownerId)
    .run();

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

  const metadata = parseMetadata(task.metadata_json);

  try {
    let summary = "";
    let evidence = "";
    let linkedCreationId: string | null = task.linked_creation_id;
    let usedProvider: string | null = null;
    let usedModel: string | null = null;
    let completionReason = "Executed and verified.";
    let awaitingAndroidBuild = false;
    let androidBuildNextRunAt: number | null = null;

    // A queued GitHub build is not task completion. Resume this task later and
    // reconcile the exact creation ID against the workflow's terminal result.
    const pendingAndroidCreationId = typeof metadata.android_build_creation_id === "string"
      ? metadata.android_build_creation_id
      : null;
    if (task.task_type === "creation" && pendingAndroidCreationId) {
      const pollAttempts = typeof metadata.android_build_poll_attempts === "number" && Number.isInteger(metadata.android_build_poll_attempts)
        ? metadata.android_build_poll_attempts
        : 0;
      if (pollAttempts >= 60) {
        throw new Error("Android build status did not reach a terminal result after 60 checks; inspect the linked GitHub Actions run.");
      }
      const buildStatus = await getGeneratedAndroidBuildStatus(
        env,
        pendingAndroidCreationId,
        options?.fetchImpl
      );
      if (buildStatus.found && buildStatus.status === "completed") {
        evidence = JSON.stringify({
          kind: "android_build_verification",
          creation_id: pendingAndroidCreationId,
          run_id: buildStatus.runId,
          conclusion: buildStatus.conclusion,
          artifact_available: buildStatus.artifactAvailable,
          artifact_expired: buildStatus.artifactExpired,
          run_url: buildStatus.runUrl,
        });
        if (buildStatus.conclusion !== "success") {
          throw new Error(buildStatus.message);
        }
        if (!buildStatus.artifactAvailable || buildStatus.artifactExpired) {
          throw new Error(
            buildStatus.artifactExpired
              ? "Android build passed, but its APK artifact has expired; the task cannot be completed without a downloadable APK."
              : "Android build passed, but no downloadable APK artifact is available; the task cannot be completed."
          );
        }
        summary = buildStatus.message;
        completionReason = "Android source creation and GitHub Actions build verification completed successfully.";
        linkedCreationId = pendingAndroidCreationId;
      } else {
        const nextPollAt = Math.max(Date.now(), now) + 60_000;
        const nextMetadata = {
          ...metadata,
          android_build_poll_attempts: pollAttempts + 1,
        };
        const pendingEvidence = JSON.stringify({
          kind: "android_build_verification",
          creation_id: pendingAndroidCreationId,
          status: buildStatus.status,
          found: buildStatus.found,
          poll_attempt: pollAttempts + 1,
          run_id: buildStatus.runId,
          run_url: buildStatus.runUrl,
        });
        await env.DB.prepare(
          `UPDATE aci_tasks
           SET status = 'pending', metadata_json = ?, next_run_at = ?,
               result_summary = ?, verification_evidence = ?, updated_at = ?
           WHERE id = ? AND owner_id = ?`
        ).bind(
          JSON.stringify(nextMetadata),
          nextPollAt,
          buildStatus.message.slice(0, 1500),
          pendingEvidence,
          nextPollAt,
          task.id,
          ownerId
        ).run();
        await recordTaskEvent(env.DB, {
          ownerId,
          taskId: task.id,
          eventType: "updated",
          actor: leaseOwner,
          fromStatus: "running",
          toStatus: "pending",
          detail: `Android build remains ${buildStatus.status}; next check scheduled.`,
          now: nextPollAt,
        });
        await releaseTaskLease(env.DB, ownerId, task.id);
        return {
          task_id: task.id,
          status: "retry_scheduled",
          reason: "Android build is not verified yet; ACI will check its GitHub Actions result again.",
          linked_creation_id: pendingAndroidCreationId,
          provider: null,
          model: null,
          verification_evidence: pendingEvidence,
          next_run_at: nextPollAt,
        };
      }
    }

    if (task.task_type === "creation" && pendingAndroidCreationId) {
      // A previously queued build reached a successful terminal state above.
    } else if (task.task_type === "income_research") {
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
    } else if (task.task_type === "improvement") {
      // Improvement tasks must invoke the actual autonomous assessment engine,
      // not report provider readiness as if self-improvement had run.
      const sourceFiles = Array.isArray(metadata.source_files)
        ? metadata.source_files
            .slice(0, 80)
            .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object" && !Array.isArray(item))
            .filter((item) => typeof item.path === "string" && typeof item.content === "string")
            .map((item) => ({
              path: String(item.path).replace(/\\/g, "/").slice(0, 240),
              content: String(item.content).slice(0, 50_000),
              sizeBytes: new TextEncoder().encode(String(item.content).slice(0, 50_000)).byteLength,
            }))
        : undefined;
      const cycle = await runAutonomousAssessmentCycle(env, ownerId, {
        force: metadata.force !== false,
        useAi: metadata.use_ai === true,
        files: sourceFiles,
        fetchImpl: options?.fetchImpl,
        nowMs: now,
      });
      summary = cycle.ranAnalysis
        ? `Autonomous self-assessment completed: ${cycle.proposalsCreated} new proposal(s), ${cycle.proposalsDeduplicated} deduplicated, ${cycle.activeMissionCount} active mission(s).`
        : `Autonomous self-assessment scheduler step completed without a repository scan: ${cycle.skippedReason ?? "No eligible work was available."}`;
      evidence = JSON.stringify({
        kind: "autonomous_self_improvement_cycle",
        ran_analysis: cycle.ranAnalysis,
        skipped_reason: cycle.skippedReason,
        proposals_created: cycle.proposalsCreated,
        proposals_deduplicated: cycle.proposalsDeduplicated,
        mission_created_id: cycle.missionCreatedId,
        mission_proposal_id: cycle.missionProposalId,
        cooldown_remaining_ms: cycle.cooldownRemainingMs,
        active_mission_count: cycle.activeMissionCount,
        ai_analysis_enabled: metadata.use_ai === true,
      }).slice(0, 1800);
    } else if (task.task_type === "integration") {
      const providers = listProviderDescriptors(env);
      const configuredCount = providers.filter((p) => p.configured).length;
      summary = `Integration readiness check: ${configuredCount}/${providers.length} AI provider adapters configured. No external integration was changed.`;
      evidence = JSON.stringify({
        kind: "integration_readiness_check",
        providers: providers.map((p) => ({ id: p.id, configured: p.configured })),
      });
    } else if (task.task_type === "creation") {
      const rawTemplate = typeof metadata.template === "string" ? metadata.template.trim() : "android_compose";
      const allowedTemplates = new Set<ProjectTemplateKind>([
        "android_compose",
        "web_ts",
        "cloudflare_worker_api",
        "cli_library",
      ]);
      if (!allowedTemplates.has(rawTemplate as ProjectTemplateKind)) {
        throw new Error("Unsupported creation template. Choose android_compose, web_ts, cloudflare_worker_api, or cli_library.");
      }
      const project = scaffoldSoftwareProject({
        name: typeof metadata.project_name === "string" ? metadata.project_name : task.title,
        goal: task.description || task.title,
        template: rawTemplate as ProjectTemplateKind,
        version: typeof metadata.version === "string" ? metadata.version : undefined,
      });
      const artifact = await buildProjectSourceArchive(project);
      const creationId = crypto.randomUUID();
      await createCreationWithVersion(env.DB, {
        id: creationId,
        ownerId,
        title: project.projectName,
        category: "code",
        summary: artifact.previewText,
        checksumSha256: artifact.sha256Hex,
        changeNote: "Generated source archive; target build has not yet run.",
        now,
      });
      await saveCreationArtifactD1(env.DB, {
        ownerId,
        creationId,
        versionNumber: 1,
        artifact,
        now,
      });
      const androidBuild = project.template === "android_compose"
        ? await dispatchGeneratedAndroidBuild(
            env,
            {
              projectName: project.projectName,
              projectSlug: project.files.find((file) => file.path.endsWith("/MainActivity.kt"))?.path.split("/").slice(-2, -1)[0] ?? project.slug,
              creationId,
              archiveBytes: artifact.bytes,
            },
            options?.fetchImpl
          )
        : null;
      if (project.template === "android_compose" && androidBuild?.queued) {
        awaitingAndroidBuild = true;
        androidBuildNextRunAt = Math.max(Date.now(), now) + 60_000;
        await env.DB.prepare(
          "UPDATE aci_tasks SET metadata_json = ? WHERE id = ? AND owner_id = ?"
        ).bind(
          JSON.stringify({
            ...metadata,
            android_build_creation_id: creationId,
            android_build_poll_attempts: 0,
            android_build_dispatched_at: now,
          }),
          task.id,
          ownerId
        ).run();
      }
      completionReason = androidBuild?.queued
        ? "Source project saved; Android build queued for CI verification."
        : "Source project saved; target build has not run or could not be queued.";
      linkedCreationId = creationId;
      summary = project.template === "android_compose"
        ? `Generated Android project source: ${project.files.length} files, ${artifact.sizeBytes} bytes. Build status: ${androidBuild?.queued ? "queued" : "not queued"}.`
        : `Generated ${project.template} project source: ${project.files.length} files, ${artifact.sizeBytes} bytes. Build status: not built.`;
      evidence = JSON.stringify({
        kind: "project_source_archive",
        template: project.template,
        creation_id: creationId,
        artifact_format: "zip",
        filename: artifact.filename,
        size_bytes: artifact.sizeBytes,
        sha256_hex: artifact.sha256Hex,
        source_file_count: project.files.length,
        build_status: androidBuild?.queued ? "queued" : "not_built",
        build_workflow_url: androidBuild?.workflowUrl ?? null,
        build_dispatch_reason: androidBuild?.reason ?? null,
        verification_steps: project.verificationSteps,
      }).slice(0, 1800);
    } else {
      // General/research tasks use routed inference and persist a document artifact.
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
    if (awaitingAndroidBuild && androidBuildNextRunAt !== null) {
      await env.DB.prepare(
        `UPDATE aci_tasks
         SET status = 'pending', result_summary = ?, verification_evidence = ?,
             linked_creation_id = ?, last_error = NULL, completed_at = NULL,
             next_run_at = ?, updated_at = ?
         WHERE id = ? AND owner_id = ?`
      ).bind(
        summary.slice(0, 1500),
        evidence,
        linkedCreationId,
        androidBuildNextRunAt,
        doneAt,
        task.id,
        ownerId
      ).run();
      await recordTaskEvent(env.DB, {
        ownerId,
        taskId: task.id,
        eventType: "updated",
        actor: leaseOwner,
        fromStatus: "running",
        toStatus: "pending",
        detail: "Android source is saved; GitHub Actions build is pending verification.",
        now: doneAt,
      });
      await releaseTaskLease(env.DB, ownerId, task.id);
      return {
        task_id: task.id,
        status: "retry_scheduled",
        reason: completionReason,
        linked_creation_id: linkedCreationId,
        provider: usedProvider,
        model: usedModel,
        verification_evidence: evidence,
        next_run_at: androidBuildNextRunAt,
      };
    }

    await env.DB
      .prepare(
        `UPDATE aci_tasks
         SET status = 'completed',
             result_summary = ?,
             verification_evidence = ?,
             linked_creation_id = ?,
             last_error = NULL,
             completed_at = ?,
             updated_at = ?
         WHERE id = ? AND owner_id = ?`
      )
      .bind(summary.slice(0, 1500), evidence, linkedCreationId, doneAt, doneAt, task.id, ownerId)
      .run();

    await persistTaskOutcomeMemory(env, task, "completed", summary, evidence, doneAt);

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

    await releaseTaskLease(env.DB, ownerId, task.id);
    return {
      task_id: task.id,
      status: "completed",
      reason: completionReason,
      linked_creation_id: linkedCreationId,
      provider: usedProvider,
      model: usedModel,
      verification_evidence: evidence,
      next_run_at: null,
    };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : "Task execution failed.";
    const failAt = Math.max(Date.now(), now + 1);
    const transientProviderFailure = err instanceof ProviderError && ["AI_RATE_LIMITED", "AI_QUOTA_EXHAUSTED", "AI_TIMEOUT"].includes(err.code);
    const canRetry = transientProviderFailure || task.retry_count < task.max_retries;
    await releaseTaskLease(env.DB, ownerId, task.id);

    if (canRetry) {
      // Transient provider outages do not consume the ordinary task retry budget.
      const nextRetry = transientProviderFailure ? task.retry_count : task.retry_count + 1;
      const retryAfterMs = transientProviderFailure && err instanceof ProviderError && err.options?.retryAfterSeconds
        ? Math.min(MAX_PROVIDER_COOLDOWN_MS, Math.max(BASE_RETRY_BACKOFF_MS, err.options.retryAfterSeconds * 1000))
        : computeRetryBackoffMs(nextRetry);
      const nextRunAt = failAt + (transientProviderFailure ? retryAfterMs : computeRetryBackoffMs(nextRetry - 1));
      await env.DB
        .prepare(
          `UPDATE aci_tasks
           SET status = 'pending',
               retry_count = ?,
               next_run_at = ?,
               last_error = ?,
               updated_at = ?
           WHERE id = ? AND owner_id = ?`
        )
        .bind(nextRetry, nextRunAt, errMsg.slice(0, 1000), failAt, task.id, ownerId)
        .run();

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

    await env.DB
      .prepare(
        `UPDATE aci_tasks
         SET status = 'failed',
             last_error = ?,
             updated_at = ?
         WHERE id = ? AND owner_id = ?`
      )
      .bind(errMsg.slice(0, 1000), failAt, task.id, ownerId)
      .run();

    await persistTaskOutcomeMemory(env, task, "failed", errMsg, null, failAt);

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
    shouldContinue?: () => boolean;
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
  let budgetStopped = false;

  for (let i = 0; i < taskIds.length; i += maxConcurrency) {
    if (options?.shouldContinue && !options.shouldContinue()) {
      budgetStopped = true;
      break;
    }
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
    budget_deferred_count: budgetStopped ? taskIds.length - results.length : 0,
    results,
  };
}
