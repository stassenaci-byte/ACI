import { jsonError, jsonOk } from "../http/response.js";
import type { RouteContext } from "../http/router.js";
import { requireOwnerSession } from "../security/auth.js";
import { sha256Hex } from "../security/crypto.js";
import {
  appendAuditEvent,
  cancelMission,
  computeAndPersistMetrics,
  computeOperationalBenchmarks,
  createMission,
  enqueueImprovementTask,
  getMissionById,
  getProposalById,
  getProposalDetail,
  insertLearningRecord,
  listAuditEvents,
  listCapabilities,
  listMissions,
  listProposals,
  listTasksForMission,
  recordOwnerApproval,
  releaseApprovedProposalTasks,
  searchLearningRecords,
  setMissionStatus,
  updateProposalStatusAndPlan,
  upsertProposalDeduplicated,
  verifyAuditChainIntegrity,
  type ProposalCategory,
  type ProposalSeverity,
  type TaskDto,
  type TaskType,
} from "../db/improvements.js";
import { runSafetyGuardBenchmark } from "../ai/improvement-benchmarks.js";
import {
  analyzeRepositoryAndDiscover,
  generateAndValidateCodeChange,
  getEngineReadinessSummary,
  planProposalWithReasoning,
  recordVerificationAndMaybeRepair,
  runMissionSchedulerStep,
  submitProposalPullRequest,
  type RepoManifestFile,
} from "../ai/improvement-engine.js";
import {
  diagnoseAndRepairProposalFromCi,
  fetchCiFailureDiagnostics,
} from "../ai/improvement-repair.js";
import {
  requiresOwnerApproval,
  sanitizeSecretText,
  type FileChangeCandidate,
} from "../ai/improvement-safety.js";
import { GitHubClient, GitHubIntegrationError } from "../integrations/github.js";

const VALID_TASK_TYPES = new Set<TaskType>([
  "analyze",
  "plan",
  "generate_code",
  "submit_pr",
  "verify",
  "repair",
  "learn",
]);

const VALID_CATEGORIES = new Set<ProposalCategory>([
  "bug",
  "security",
  "performance",
  "reliability",
  "ux",
  "architecture",
  "integration",
  "dependency",
  "missing_capability",
  "simplification",
  "testing",
  "documentation",
]);

const VALID_SEVERITIES = new Set<ProposalSeverity>(["critical", "high", "medium", "low"]);

function parseChangeCandidates(raw: unknown): FileChangeCandidate[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter(
      (c): c is Record<string, unknown> =>
        Boolean(c && typeof c === "object" && typeof (c as Record<string, unknown>).path === "string")
    )
    .map((c) => {
      const action: FileChangeCandidate["action"] =
        c.action === "delete"
          ? "delete"
          : c.action === "rename"
          ? "rename"
          : c.action === "update"
          ? "update"
          : "create";
      return {
        path: String(c.path),
        fromPath: typeof c.from_path === "string" ? c.from_path : typeof c.fromPath === "string" ? c.fromPath : undefined,
        action,
        content: typeof c.content === "string" ? c.content : undefined,
      };
    });
}

async function readJsonBody(request: Request): Promise<Record<string, unknown>> {
  const text = await request.text();
  if (!text.trim()) return {};
  const parsed = JSON.parse(text) as unknown;
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Request body must be a JSON object.");
  }
  return parsed as Record<string, unknown>;
}

function handleError(err: unknown): Response {
  if (err instanceof GitHubIntegrationError) {
    return jsonError(err.statusCode, err.code, err.message);
  }
  const msg = sanitizeSecretText(err instanceof Error ? err.message : "Operation failed.");
  if (msg.toLowerCase().includes("not found")) {
    return jsonError(404, "NOT_FOUND", msg);
  }
  return jsonError(400, "IMPROVEMENT_ERROR", msg);
}

export async function handleImprovementsStatus(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  try {
    const [summary, auditIntegrity, missions] = await Promise.all([
      getEngineReadinessSummary(ctx.env, auth.owner.ownerId),
      verifyAuditChainIntegrity(ctx.env.DB, auth.owner.ownerId),
      listMissions(ctx.env.DB, auth.owner.ownerId),
    ]);
    return jsonOk({
      ...summary,
      audit_chain_valid: auditIntegrity.valid,
      audit_event_count: auditIntegrity.eventCount,
      active_missions: missions.filter((m) => m.status === "active").length,
      total_missions: missions.length,
    });
  } catch (err) {
    return handleError(err);
  }
}

export async function handleImprovementsAnalyze(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  try {
    const body = await readJsonBody(ctx.request);
    const filesRaw = Array.isArray(body.files) ? body.files : undefined;
    const files: RepoManifestFile[] | undefined = filesRaw
      ?.filter((f): f is Record<string, unknown> => Boolean(f && typeof f === "object" && typeof (f as Record<string, unknown>).path === "string"))
      .slice(0, 500)
      .map((f) => ({
        path: String(f.path),
        sizeBytes: typeof f.sizeBytes === "number" ? f.sizeBytes : undefined,
        content: typeof f.content === "string" ? f.content.slice(0, 80_000) : undefined,
      }));

    const result = await analyzeRepositoryAndDiscover(ctx.env, auth.owner.ownerId, {
      files,
      sourceMode: files ? "snapshot" : undefined,
      repoName: typeof body.repo_name === "string" ? body.repo_name : undefined,
      branchName: typeof body.branch_name === "string" ? body.branch_name : undefined,
      commitSha: typeof body.commit_sha === "string" ? body.commit_sha : null,
      useAi: body.use_ai === true,
      fetchImpl: ctx.fetchImpl,
    });
    return jsonOk(result, 200);
  } catch (err) {
    return handleError(err);
  }
}

export async function handleListCapabilities(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;
  const capabilities = await listCapabilities(ctx.env.DB, auth.owner.ownerId);
  return jsonOk({ capabilities });
}

export async function handleListProposals(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;
  const proposals = await listProposals(ctx.env.DB, auth.owner.ownerId, {
    status: ctx.url.searchParams.get("status") ?? undefined,
    category: ctx.url.searchParams.get("category") ?? undefined,
    risk: ctx.url.searchParams.get("risk") ?? undefined,
    limit: Number(ctx.url.searchParams.get("limit") ?? 50),
  });
  return jsonOk({ proposals });
}

export async function handleCreateProposal(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  try {
    const body = await readJsonBody(ctx.request);
    const title = typeof body.title === "string" ? body.title.trim() : "";
    if (!title) return jsonError(400, "INVALID_INPUT", "title is required.");

    const rawCategory = typeof body.category === "string" ? body.category : "reliability";
    const rawSeverity = typeof body.severity === "string" ? body.severity : "medium";
    const rawRisk = typeof body.risk_level === "string" ? body.risk_level : rawSeverity;
    if (!VALID_CATEGORIES.has(rawCategory as ProposalCategory)) {
      return jsonError(400, "INVALID_INPUT", `Invalid category "${rawCategory}".`);
    }
    if (!VALID_SEVERITIES.has(rawSeverity as ProposalSeverity) || !VALID_SEVERITIES.has(rawRisk as ProposalSeverity)) {
      return jsonError(400, "INVALID_INPUT", "severity and risk_level must be critical, high, medium, or low.");
    }
    const category = rawCategory as ProposalCategory;
    const severity = rawSeverity as ProposalSeverity;
    const riskLevel = rawRisk as ProposalSeverity;

    const result = await upsertProposalDeduplicated(ctx.env.DB, {
      ownerId: auth.owner.ownerId,
      missionId: typeof body.mission_id === "string" ? body.mission_id : null,
      title,
      category,
      severity,
      problemDescription: String(body.problem_description ?? title),
      evidence: Array.isArray(body.evidence) ? body.evidence : [],
      proposedSolution: String(body.proposed_solution ?? "Review and implement targeted fix."),
      expectedBenefits: String(body.expected_benefits ?? "Improves reliability or maintainability."),
      riskLevel,
      riskAssessment: String(body.risk_assessment ?? "Requires standard review."),
      dependencies: Array.isArray(body.dependencies) ? body.dependencies.map(String) : [],
      effortEstimate: String(body.effort_estimate ?? "S (1-2 hours)"),
      acceptanceCriteria: String(body.acceptance_criteria ?? "All tests pass."),
      verificationMethod: String(body.verification_method ?? "Automated unit test run."),
      priorityScore: Number(body.priority_score ?? 60),
      impactScore: Number(body.impact_score ?? 60),
      targetFiles: Array.isArray(body.target_files) ? body.target_files.map(String) : [],
      requiresOwnerApproval: requiresOwnerApproval("code_proposal", riskLevel),
      sourceRef: typeof body.source_ref === "string" ? body.source_ref : "owner_submitted",
    });

    await appendAuditEvent(ctx.env.DB, {
      ownerId: auth.owner.ownerId,
      eventType: result.deduplicated ? "proposal_deduplicated" : "proposal_created",
      actor: "owner",
      entityType: "proposal",
      entityId: result.proposal.id,
      summary: `${result.deduplicated ? "Updated existing" : "Created"} proposal "${result.proposal.title}".`,
    });

    return jsonOk(result, result.deduplicated ? 200 : 201);
  } catch (err) {
    return handleError(err);
  }
}

export async function handleGetProposalDetail(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const detail = await getProposalDetail(ctx.env.DB, auth.owner.ownerId, ctx.params.proposalId ?? "");
  if (!detail) return jsonError(404, "NOT_FOUND", "Proposal not found.");
  return jsonOk(detail);
}

export async function handlePlanProposal(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  try {
    const res = await planProposalWithReasoning(
      ctx.env,
      auth.owner.ownerId,
      ctx.params.proposalId ?? "",
      ctx.fetchImpl
    );
    return jsonOk(res);
  } catch (err) {
    return handleError(err);
  }
}

export async function handleGenerateCodeChange(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  try {
    const body = await readJsonBody(ctx.request);
    const changes = Array.isArray(body.changes) ? parseChangeCandidates(body.changes) : undefined;

    const result = await generateAndValidateCodeChange(
      ctx.env,
      auth.owner.ownerId,
      ctx.params.proposalId ?? "",
      {
        changes,
        diffSummary: typeof body.diff_summary === "string" ? body.diff_summary : undefined,
        branchName: typeof body.branch_name === "string" ? body.branch_name : undefined,
        fetchImpl: ctx.fetchImpl,
      }
    );
    return jsonOk(result, result.safetyStatus === "blocked" ? 422 : 200);
  } catch (err) {
    return handleError(err);
  }
}

export async function handleSubmitProposalPr(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  try {
    const body = await readJsonBody(ctx.request);
    const changes = parseChangeCandidates(body.changes);

    const result = await submitProposalPullRequest(ctx.env, auth.owner.ownerId, ctx.params.proposalId ?? "", {
      changes: changes.length > 0 ? changes : undefined,
      branchName: typeof body.branch_name === "string" ? body.branch_name : undefined,
      commitMessage: typeof body.commit_message === "string" ? body.commit_message : undefined,
      prTitle: typeof body.pr_title === "string" ? body.pr_title : undefined,
      prBody: typeof body.pr_body === "string" ? body.pr_body : undefined,
      expectedBaseSha: typeof body.expected_base_sha === "string" ? body.expected_base_sha : undefined,
      fetchImpl: ctx.fetchImpl,
    });
    return jsonOk(result, 201);
  } catch (err) {
    return handleError(err);
  }
}

export async function handleCheckProposalCi(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  try {
    const body = await readJsonBody(ctx.request);
    const diagnostics = await fetchCiFailureDiagnostics(
      ctx.env,
      auth.owner.ownerId,
      ctx.params.proposalId ?? "",
      {
        branchName: typeof body.branch_name === "string" ? body.branch_name : undefined,
        prNumber: typeof body.pr_number === "number" ? body.pr_number : undefined,
        fetchImpl: ctx.fetchImpl,
      }
    );
    return jsonOk(diagnostics);
  } catch (err) {
    return handleError(err);
  }
}

export async function handleRepairProposal(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  try {
    const body = await readJsonBody(ctx.request);
    const repairChanges = Array.isArray(body.changes) ? parseChangeCandidates(body.changes) : undefined;
    const diagObj =
      body.diagnostics && typeof body.diagnostics === "object" && !Array.isArray(body.diagnostics)
        ? (body.diagnostics as Record<string, unknown>)
        : null;
    const result = await diagnoseAndRepairProposalFromCi(
      ctx.env,
      auth.owner.ownerId,
      ctx.params.proposalId ?? "",
      {
        maxRetries: typeof body.max_retries === "number" ? body.max_retries : undefined,
        diagnosticsOverride: diagObj
          ? {
              suiteName: String(diagObj.suite_name ?? "ci_verification"),
              rootCauseSummary:
                typeof diagObj.root_cause_summary === "string" ? diagObj.root_cause_summary : undefined,
              failureLogExcerpt: String(diagObj.failure_log_excerpt ?? ""),
              failedFiles: Array.isArray(diagObj.failed_files)
                ? diagObj.failed_files.map(String)
                : undefined,
            }
          : undefined,
        repairChangesOverride: repairChanges && repairChanges.length > 0 ? repairChanges : undefined,
        fetchImpl: ctx.fetchImpl,
      }
    );
    return jsonOk(result, result.outcome === "blocked_policy" ? 422 : 200);
  } catch (err) {
    return handleError(err);
  }
}

export async function handleVerifyProposal(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  try {
    const body = await readJsonBody(ctx.request);
    const proposalId = ctx.params.proposalId ?? "";
    const status = body.status;
    if (status !== "passed" && status !== "failed" && status !== "blocked" && status !== "error") {
      return jsonError(400, "INVALID_INPUT", "status must be passed, failed, blocked, or error.");
    }

    const res = await recordVerificationAndMaybeRepair(ctx.env, auth.owner.ownerId, proposalId, {
      suiteName: typeof body.suite_name === "string" ? body.suite_name : "ci_verification",
      status,
      passedCount: Number(body.passed_count ?? 0),
      failedCount: Number(body.failed_count ?? 0),
      skippedCount: Number(body.skipped_count ?? 0),
      durationMs: Number(body.duration_ms ?? 0),
      rootCauseSummary: typeof body.root_cause_summary === "string" ? body.root_cause_summary : null,
      failureOutputExcerpt:
        typeof body.failure_output_excerpt === "string" ? body.failure_output_excerpt : null,
      codeChangeId: typeof body.code_change_id === "string" ? body.code_change_id : null,
      maxRetries: typeof body.max_retries === "number" ? body.max_retries : undefined,
      currentAttempt: typeof body.current_attempt === "number" ? body.current_attempt : undefined,
      triggeredBy: "owner_or_ci",
    });
    return jsonOk(res);
  } catch (err) {
    return handleError(err);
  }
}

export async function handleProposalDecision(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  try {
    const proposalId = ctx.params.proposalId ?? "";
    const proposal = await getProposalById(ctx.env.DB, auth.owner.ownerId, proposalId);
    if (!proposal) return jsonError(404, "NOT_FOUND", "Proposal not found.");

    const body = await readJsonBody(ctx.request);
    const decision = body.decision;
    if (decision !== "approved" && decision !== "rejected" && decision !== "request_changes") {
      return jsonError(400, "INVALID_INPUT", "decision must be approved, rejected, or request_changes.");
    }
    const note = typeof body.note === "string" ? body.note.trim() : null;
    const actionType = typeof body.action_type === "string" ? body.action_type : "code_proposal";
    const evidenceHash = await sha256Hex(`${proposal.id}|${proposal.fingerprint}|${decision}|${note ?? ""}`);

    const approvalId = await recordOwnerApproval(ctx.env.DB, {
      ownerId: auth.owner.ownerId,
      proposalId,
      actionType,
      decision,
      ownerNote: note,
      decidedByOwnerId: auth.owner.ownerId,
      evidenceHash,
    });

    const nextStatus =
      decision === "approved"
        ? "approved"
        : decision === "rejected"
        ? "rejected"
        : "planned";

    const updated = await updateProposalStatusAndPlan(ctx.env.DB, {
      ownerId: auth.owner.ownerId,
      proposalId,
      status: nextStatus,
    });

    let releasedTasksInfo: { releasedMissions: number; queuedTasks: number; reQueuedTasks: number } | null = null;
    if (decision === "approved") {
      releasedTasksInfo = await releaseApprovedProposalTasks(ctx.env.DB, auth.owner.ownerId, proposalId);
    }

    if (decision === "rejected") {
      await insertLearningRecord(ctx.env.DB, {
        ownerId: auth.owner.ownerId,
        proposalId,
        recordType: "rejection",
        title: `Owner rejected: ${proposal.title}`,
        summary: note || "Rejected by owner during review.",
        tags: [proposal.category, "rejected"],
        confidence: 0.9,
      });
    }

    await appendAuditEvent(ctx.env.DB, {
      ownerId: auth.owner.ownerId,
      eventType: `owner_${decision}`,
      actor: "owner",
      entityType: "proposal",
      entityId: proposalId,
      summary: `Owner recorded "${decision}" for "${proposal.title}".`,
      metadata: { approval_id: approvalId, evidence_hash: evidenceHash, released_tasks: releasedTasksInfo },
    });

    return jsonOk({ approval_id: approvalId, proposal: updated, released_tasks: releasedTasksInfo });
  } catch (err) {
    return handleError(err);
  }
}

export function summarizeMissionTaskProgress(tasks: TaskDto[]) {
  const total = tasks.length;
  const completed = tasks.filter((task) => task.status === "completed").length;
  const running = tasks.filter((task) => task.status === "running").length;
  const paused = tasks.filter((task) => task.status === "paused").length;
  const awaitingApproval = tasks.filter((task) => task.status === "awaiting_approval").length;
  const failed = tasks.filter((task) => task.status === "failed_exhausted").length;
  const cancelled = tasks.filter((task) => task.status === "cancelled").length;
  const retryScheduled = tasks.filter((task) => task.status === "retry_scheduled").length;
  const queued = tasks.filter((task) => task.status === "queued").length;
  const current = tasks.find((task) => task.status === "running")
    ?? tasks.find((task) => task.status === "retry_scheduled")
    ?? tasks.find((task) => task.status === "queued")
    ?? tasks.find((task) => task.status === "awaiting_approval")
    ?? tasks.find((task) => task.status === "paused");
  return {
    total,
    completed,
    running,
    paused,
    queued,
    retry_scheduled: retryScheduled,
    awaiting_approval: awaitingApproval,
    failed,
    cancelled,
    completion_percent: total === 0 ? 0 : Math.round((completed / total) * 100),
    current_stage: current?.task_type ?? null,
    latest_update_at: tasks.reduce((latest, task) => Math.max(latest, task.updated_at), 0) || null,
  };
}

export async function handleListMissions(ctx: RouteContext): Promise<Response> {
export async function handleListMissions(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const missions = await listMissions(ctx.env.DB, auth.owner.ownerId);
  const withTasks = await Promise.all(
    missions.map(async (m) => {
      const tasks = await listTasksForMission(ctx.env.DB, auth.owner.ownerId, m.id);
      return {
        ...m,
        tasks,
        progress: summarizeMissionTaskProgress(tasks),
      };
    })
  );
  return jsonOk({ missions: withTasks });
}

export async function handleCreateMission(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  try {
    const body = await readJsonBody(ctx.request);
    const title = typeof body.title === "string" ? body.title.trim() : "";
    const objective = typeof body.objective === "string" ? body.objective.trim() : "";
    if (!title || !objective) {
      return jsonError(400, "INVALID_INPUT", "title and objective are required.");
    }

    const hasProposalId = typeof body.proposal_id === "string" && body.proposal_id.trim().length > 0;
    const requestedTaskType = typeof body.task_type === "string" ? body.task_type : "plan";
    if (hasProposalId && !VALID_TASK_TYPES.has(requestedTaskType as TaskType)) {
      return jsonError(
        400,
        "INVALID_TASK_TYPE",
        `task_type must be one of: ${Array.from(VALID_TASK_TYPES).join(", ")}.`
      );
    }

    let targetProposal = null;
    if (hasProposalId) {
      targetProposal = await getProposalById(ctx.env.DB, auth.owner.ownerId, String(body.proposal_id).trim());
      if (!targetProposal) {
        return jsonError(404, "NOT_FOUND", "Referenced proposal_id does not exist.");
      }
    }

    const mission = await createMission(ctx.env.DB, {
      ownerId: auth.owner.ownerId,
      title,
      objective,
      priority: Number(body.priority ?? 60),
      concurrencyLimit: Number(body.concurrency_limit ?? 1),
      maxRetries: Number(body.max_retries ?? 2),
      maxRuntimeMs: Number(body.max_runtime_ms ?? 120_000),
      scheduleCron: typeof body.schedule_cron === "string" ? body.schedule_cron : null,
    });

    if (targetProposal) {
      await enqueueImprovementTask(ctx.env.DB, {
        ownerId: auth.owner.ownerId,
        missionId: mission.id,
        proposalId: targetProposal.id,
        taskType: requestedTaskType as TaskType,
        priority: targetProposal.priority_score,
        targetFiles: targetProposal.target_files,
        maxAttempts: Math.max(1, mission.max_retries + 1),
      });
    }

    await appendAuditEvent(ctx.env.DB, {
      ownerId: auth.owner.ownerId,
      eventType: "mission_created",
      actor: "owner",
      entityType: "mission",
      entityId: mission.id,
      summary: `Created improvement mission "${mission.title}".`,
    });

    return jsonOk({ mission }, 201);
  } catch (err) {
    return handleError(err);
  }
}

export async function handleStartAutonomousMission(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  try {
    const body = await readJsonBody(ctx.request);
    const title = typeof body.title === "string" ? body.title.trim().slice(0, 160) : "ACI autonomous improvement";
    const objective = typeof body.objective === "string"
      ? body.objective.trim().slice(0, 1200)
      : "Analyze the connected ACI repository, select a grounded improvement, prepare a safe implementation plan, and verify it.";
    if (!objective) return jsonError(400, "INVALID_INPUT", "objective must not be empty.");

    const analysis = await analyzeRepositoryAndDiscover(ctx.env, auth.owner.ownerId, {
      useAi: body.use_ai === true,
      fetchImpl: ctx.fetchImpl,
    });

    const proposals = await listProposals(ctx.env.DB, auth.owner.ownerId, { limit: 50 });
    const requestedId = typeof body.proposal_id === "string" ? body.proposal_id.trim() : "";
    const proposal = requestedId
      ? proposals.find((item) => item.id === requestedId) ?? null
      : proposals.find((item) =>
          item.mission_id === null &&
          item.status !== "verified" &&
          item.status !== "rejected" &&
          item.target_files.length > 0
        ) ?? null;

    if (!proposal) {
      return jsonError(
        409,
        "NO_RUNNABLE_PROPOSAL",
        requestedId
          ? "The requested proposal was not found in the owner's proposal list."
          : "Repository analysis completed, but no unassigned proposal with target files is ready. Review the analysis and proposals before starting a mission.",
      );
    }

    const mission = await createMission(ctx.env.DB, {
      ownerId: auth.owner.ownerId,
      title,
      objective,
      priority: Number(body.priority ?? proposal.priority_score),
      concurrencyLimit: Number(body.concurrency_limit ?? 1),
      maxRetries: Number(body.max_retries ?? 2),
      maxRuntimeMs: Number(body.max_runtime_ms ?? 120_000),
    });

    try {
      await enqueueImprovementTask(ctx.env.DB, {
        ownerId: auth.owner.ownerId,
        missionId: mission.id,
        proposalId: proposal.id,
        taskType: "plan",
        priority: proposal.priority_score,
        targetFiles: proposal.target_files,
        maxAttempts: Math.max(1, mission.max_retries + 1),
      });
    } catch (enqueueError) {
      // Avoid leaving an active mission with no first task when queue creation fails.
      await cancelMission(
        ctx.env.DB,
        auth.owner.ownerId,
        mission.id,
        "Mission bootstrap rolled back because its initial task could not be queued.",
      );
      throw enqueueError;
    }

    let firstStep: Awaited<ReturnType<typeof runMissionSchedulerStep>> | null = null;
    let firstStepWarning: string | null = null;
    try {
      firstStep = await runMissionSchedulerStep(ctx.env, auth.owner.ownerId, mission.id, {
        fetchImpl: ctx.fetchImpl,
        leaseOwner: "chat-mission-bootstrap",
      });
    } catch (stepError) {
      firstStepWarning = sanitizeSecretText(
        stepError instanceof Error ? stepError.message : "Initial mission step failed; the queued task remains recoverable.",
      );
    }

    await appendAuditEvent(ctx.env.DB, {
      ownerId: auth.owner.ownerId,
      eventType: "autonomous_mission_started",
      actor: "owner",
      entityType: "mission",
      entityId: mission.id,
      summary: `Started autonomous mission "${mission.title}" from proposal "${proposal.title}".`,
      metadata: {
        proposal_id: proposal.id,
        analysis_snapshot_id: analysis.snapshotId,
        source_mode: analysis.sourceMode,
        commit_sha: analysis.commitSha,
        initial_stage: "plan",
        code_generation_requires_owner_approval: proposal.requires_owner_approval,
      },
    });

    return jsonOk({
      mission,
      proposal: {
        id: proposal.id,
        title: proposal.title,
        risk_level: proposal.risk_level,
        requires_owner_approval: proposal.requires_owner_approval,
        target_files: proposal.target_files,
      },
      analysis: {
        snapshot_id: analysis.snapshotId,
        source_mode: analysis.sourceMode,
        commit_sha: analysis.commitSha,
        inspected_file_count: analysis.inspectedFiles.length,
        uninspected_file_count: analysis.uninspectedFiles.length,
        proposals_created: analysis.proposalsCreated,
        proposals_deduplicated: analysis.proposalsDeduplicated,
        ai_analysis_used: analysis.aiAnalysisUsed,
        ai_warning: analysis.aiWarning,
      },
      execution: {
        queued_stage: "plan",
        first_step: firstStep,
        first_step_warning: firstStepWarning,
        background_execution_queued: true,
        scheduler_note:
          "Subsequent steps require an enabled Worker cron. The test config has a 30-minute cron; the production config currently has no cron.",
        code_generation_requires_owner_approval: proposal.requires_owner_approval,
      },
    }, 202);
  } catch (err) {
    return handleError(err);
  }
}

export async function handlePauseMission(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;
  const missionId = ctx.params.missionId ?? "";
  const updated = await setMissionStatus(ctx.env.DB, auth.owner.ownerId, missionId, "paused", "Paused by owner.");
  if (!updated) return jsonError(404, "NOT_FOUND", "Mission not found.");

  await appendAuditEvent(ctx.env.DB, {
    ownerId: auth.owner.ownerId,
    eventType: "mission_paused",
    actor: "owner",
    entityType: "mission",
    entityId: missionId,
    summary: `Paused mission "${updated.title}".`,
  });
  return jsonOk({ mission: updated });
}

export async function handleResumeMission(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;
  const missionId = ctx.params.missionId ?? "";
  const updated = await setMissionStatus(ctx.env.DB, auth.owner.ownerId, missionId, "active", "Resumed by owner.");
  if (!updated) return jsonError(404, "NOT_FOUND", "Mission not found.");

  await appendAuditEvent(ctx.env.DB, {
    ownerId: auth.owner.ownerId,
    eventType: "mission_resumed",
    actor: "owner",
    entityType: "mission",
    entityId: missionId,
    summary: `Resumed mission "${updated.title}".`,
  });
  return jsonOk({ mission: updated });
}

export async function handleStepMission(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;
  const missionId = ctx.params.missionId ?? "";
  const mission = await getMissionById(ctx.env.DB, auth.owner.ownerId, missionId);
  if (!mission) return jsonError(404, "NOT_FOUND", "Mission not found.");

  const result = await runMissionSchedulerStep(ctx.env, auth.owner.ownerId, missionId, {
    fetchImpl: ctx.fetchImpl,
  });
  return jsonOk(result);
}

export async function handleCancelMission(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;
  const missionId = ctx.params.missionId ?? "";
  let reason = "Cancelled by owner.";
  try {
    const body = await readJsonBody(ctx.request);
    if (typeof body.reason === "string" && body.reason.trim()) {
      reason = body.reason.trim();
    }
  } catch {
    // Allow empty body on cancel
  }
  const result = await cancelMission(ctx.env.DB, auth.owner.ownerId, missionId, reason);
  if (!result.mission) return jsonError(404, "NOT_FOUND", "Mission not found.");

  await appendAuditEvent(ctx.env.DB, {
    ownerId: auth.owner.ownerId,
    eventType: "mission_cancelled",
    actor: "owner",
    entityType: "mission",
    entityId: missionId,
    summary: `Cancelled mission "${result.mission.title}" (${result.cancelledTasks} task(s) cancelled).`,
    metadata: { cancelled_tasks: result.cancelledTasks },
  });
  return jsonOk({ mission: result.mission, cancelled_tasks: result.cancelledTasks });
}

export async function handleGetMetrics(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const current = await computeAndPersistMetrics(ctx.env.DB, auth.owner.ownerId, { persist: false });
  const historyRes = await ctx.env.DB
    .prepare(
      `SELECT * FROM improvement_metrics_snapshots
       WHERE owner_id = ?
       ORDER BY computed_at DESC
       LIMIT 20`
    )
    .bind(auth.owner.ownerId)
    .all<Record<string, unknown>>();

  return jsonOk({ current, history: historyRes.results });
}

export async function handleGetBenchmarks(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const operational = await computeOperationalBenchmarks(ctx.env.DB, auth.owner.ownerId);
  const safetyGuard = runSafetyGuardBenchmark();
  return jsonOk({ operational, safety_guard: safetyGuard });
}

export async function handleSearchLearning(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const q = ctx.url.searchParams.get("q") ?? "";
  const records = await searchLearningRecords(ctx.env.DB, auth.owner.ownerId, q, 50);
  return jsonOk({ query: q, records });
}

export async function handleGetAuditTrail(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const [events, integrity] = await Promise.all([
    listAuditEvents(ctx.env.DB, auth.owner.ownerId, Number(ctx.url.searchParams.get("limit") ?? 60)),
    verifyAuditChainIntegrity(ctx.env.DB, auth.owner.ownerId),
  ]);
  return jsonOk({
    chain_valid: integrity.valid,
    event_count: integrity.eventCount,
    broken_at_event_id: integrity.brokenAtEventId,
    events,
  });
}

export async function handleGitHubCheck(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  try {
    const client = new GitHubClient(ctx.env, ctx.fetchImpl);
    const result = await client.checkConnection();
    await appendAuditEvent(ctx.env.DB, {
      ownerId: auth.owner.ownerId,
      eventType: "github_check_passed",
      actor: "github",
      entityType: "github_connection",
      summary: `Verified GitHub read access for ${result.repo}.`,
      metadata: { permissions: result.permissions, default_branch: result.defaultBranch },
    });
    return jsonOk(result);
  } catch (err) {
    return handleError(err);
  }
}

  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const missions = await listMissions(ctx.env.DB, auth.owner.ownerId);
  const withTasks = await Promise.all(
    missions.map(async (m) => ({
      ...m,
      tasks: await listTasksForMission(ctx.env.DB, auth.owner.ownerId, m.id),
    }))
  );
  return jsonOk({ missions: withTasks });
}

export async function handleCreateMission(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  try {
    const body = await readJsonBody(ctx.request);
    const title = typeof body.title === "string" ? body.title.trim() : "";
    const objective = typeof body.objective === "string" ? body.objective.trim() : "";
    if (!title || !objective) {
      return jsonError(400, "INVALID_INPUT", "title and objective are required.");
    }

    const hasProposalId = typeof body.proposal_id === "string" && body.proposal_id.trim().length > 0;
    const requestedTaskType = typeof body.task_type === "string" ? body.task_type : "plan";
    if (hasProposalId && !VALID_TASK_TYPES.has(requestedTaskType as TaskType)) {
      return jsonError(
        400,
        "INVALID_TASK_TYPE",
        `task_type must be one of: ${Array.from(VALID_TASK_TYPES).join(", ")}.`
      );
    }

    let targetProposal = null;
    if (hasProposalId) {
      targetProposal = await getProposalById(ctx.env.DB, auth.owner.ownerId, String(body.proposal_id).trim());
      if (!targetProposal) {
        return jsonError(404, "NOT_FOUND", "Referenced proposal_id does not exist.");
      }
    }

    const mission = await createMission(ctx.env.DB, {
      ownerId: auth.owner.ownerId,
      title,
      objective,
      priority: Number(body.priority ?? 60),
      concurrencyLimit: Number(body.concurrency_limit ?? 1),
      maxRetries: Number(body.max_retries ?? 2),
      maxRuntimeMs: Number(body.max_runtime_ms ?? 120_000),
      scheduleCron: typeof body.schedule_cron === "string" ? body.schedule_cron : null,
    });

    if (targetProposal) {
      await enqueueImprovementTask(ctx.env.DB, {
        ownerId: auth.owner.ownerId,
        missionId: mission.id,
        proposalId: targetProposal.id,
        taskType: requestedTaskType as TaskType,
        priority: targetProposal.priority_score,
        targetFiles: targetProposal.target_files,
        maxAttempts: Math.max(1, mission.max_retries + 1),
      });
    }

    await appendAuditEvent(ctx.env.DB, {
      ownerId: auth.owner.ownerId,
      eventType: "mission_created",
      actor: "owner",
      entityType: "mission",
      entityId: mission.id,
      summary: `Created improvement mission "${mission.title}".`,
    });

    return jsonOk({ mission }, 201);
  } catch (err) {
    return handleError(err);
  }
}

export async function handleStartAutonomousMission(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  try {
    const body = await readJsonBody(ctx.request);
    const title = typeof body.title === "string" ? body.title.trim().slice(0, 160) : "ACI autonomous improvement";
    const objective = typeof body.objective === "string"
      ? body.objective.trim().slice(0, 1200)
      : "Analyze the connected ACI repository, select a grounded improvement, prepare a safe implementation plan, and verify it.";
    if (!objective) return jsonError(400, "INVALID_INPUT", "objective must not be empty.");

    const analysis = await analyzeRepositoryAndDiscover(ctx.env, auth.owner.ownerId, {
      useAi: body.use_ai === true,
      fetchImpl: ctx.fetchImpl,
    });

    const proposals = await listProposals(ctx.env.DB, auth.owner.ownerId, { limit: 50 });
    const requestedId = typeof body.proposal_id === "string" ? body.proposal_id.trim() : "";
    const proposal = requestedId
      ? proposals.find((item) => item.id === requestedId) ?? null
      : proposals.find((item) =>
          item.mission_id === null &&
          item.status !== "verified" &&
          item.status !== "rejected" &&
          item.target_files.length > 0
        ) ?? null;

    if (!proposal) {
      return jsonError(
        409,
        "NO_RUNNABLE_PROPOSAL",
        requestedId
          ? "The requested proposal was not found in the owner's proposal list."
          : "Repository analysis completed, but no unassigned proposal with target files is ready. Review the analysis and proposals before starting a mission.",
      );
    }

    const mission = await createMission(ctx.env.DB, {
      ownerId: auth.owner.ownerId,
      title,
      objective,
      priority: Number(body.priority ?? proposal.priority_score),
      concurrencyLimit: Number(body.concurrency_limit ?? 1),
      maxRetries: Number(body.max_retries ?? 2),
      maxRuntimeMs: Number(body.max_runtime_ms ?? 120_000),
    });

    try {
      await enqueueImprovementTask(ctx.env.DB, {
        ownerId: auth.owner.ownerId,
        missionId: mission.id,
        proposalId: proposal.id,
        taskType: "plan",
        priority: proposal.priority_score,
        targetFiles: proposal.target_files,
        maxAttempts: Math.max(1, mission.max_retries + 1),
      });
    } catch (enqueueError) {
      // Avoid leaving an active mission with no first task when queue creation fails.
      await cancelMission(
        ctx.env.DB,
        auth.owner.ownerId,
        mission.id,
        "Mission bootstrap rolled back because its initial task could not be queued.",
      );
      throw enqueueError;
    }

    let firstStep: Awaited<ReturnType<typeof runMissionSchedulerStep>> | null = null;
    let firstStepWarning: string | null = null;
    try {
      firstStep = await runMissionSchedulerStep(ctx.env, auth.owner.ownerId, mission.id, {
        fetchImpl: ctx.fetchImpl,
        leaseOwner: "chat-mission-bootstrap",
      });
    } catch (stepError) {
      firstStepWarning = sanitizeSecretText(
        stepError instanceof Error ? stepError.message : "Initial mission step failed; the queued task remains recoverable.",
      );
    }

    await appendAuditEvent(ctx.env.DB, {
      ownerId: auth.owner.ownerId,
      eventType: "autonomous_mission_started",
      actor: "owner",
      entityType: "mission",
      entityId: mission.id,
      summary: `Started autonomous mission "${mission.title}" from proposal "${proposal.title}".`,
      metadata: {
        proposal_id: proposal.id,
        analysis_snapshot_id: analysis.snapshotId,
        source_mode: analysis.sourceMode,
        commit_sha: analysis.commitSha,
        initial_stage: "plan",
        code_generation_requires_owner_approval: proposal.requires_owner_approval,
      },
    });

    return jsonOk({
      mission,
      proposal: {
        id: proposal.id,
        title: proposal.title,
        risk_level: proposal.risk_level,
        requires_owner_approval: proposal.requires_owner_approval,
        target_files: proposal.target_files,
      },
      analysis: {
        snapshot_id: analysis.snapshotId,
        source_mode: analysis.sourceMode,
        commit_sha: analysis.commitSha,
        inspected_file_count: analysis.inspectedFiles.length,
        uninspected_file_count: analysis.uninspectedFiles.length,
        proposals_created: analysis.proposalsCreated,
        proposals_deduplicated: analysis.proposalsDeduplicated,
        ai_analysis_used: analysis.aiAnalysisUsed,
        ai_warning: analysis.aiWarning,
      },
      execution: {
        queued_stage: "plan",
        first_step: firstStep,
        first_step_warning: firstStepWarning,
        background_execution_queued: true,
        scheduler_note:
          "Subsequent steps require an enabled Worker cron. The test config has a 30-minute cron; the production config currently has no cron.",
        code_generation_requires_owner_approval: proposal.requires_owner_approval,
      },
    }, 202);
  } catch (err) {
    return handleError(err);
  }
}

export async function handlePauseMission(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;
  const missionId = ctx.params.missionId ?? "";
  const updated = await setMissionStatus(ctx.env.DB, auth.owner.ownerId, missionId, "paused", "Paused by owner.");
  if (!updated) return jsonError(404, "NOT_FOUND", "Mission not found.");

  await appendAuditEvent(ctx.env.DB, {
    ownerId: auth.owner.ownerId,
    eventType: "mission_paused",
    actor: "owner",
    entityType: "mission",
    entityId: missionId,
    summary: `Paused mission "${updated.title}".`,
  });
  return jsonOk({ mission: updated });
}

export async function handleResumeMission(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;
  const missionId = ctx.params.missionId ?? "";
  const updated = await setMissionStatus(ctx.env.DB, auth.owner.ownerId, missionId, "active", "Resumed by owner.");
  if (!updated) return jsonError(404, "NOT_FOUND", "Mission not found.");

  await appendAuditEvent(ctx.env.DB, {
    ownerId: auth.owner.ownerId,
    eventType: "mission_resumed",
    actor: "owner",
    entityType: "mission",
    entityId: missionId,
    summary: `Resumed mission "${updated.title}".`,
  });
  return jsonOk({ mission: updated });
}

export async function handleStepMission(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;
  const missionId = ctx.params.missionId ?? "";
  const mission = await getMissionById(ctx.env.DB, auth.owner.ownerId, missionId);
  if (!mission) return jsonError(404, "NOT_FOUND", "Mission not found.");

  const result = await runMissionSchedulerStep(ctx.env, auth.owner.ownerId, missionId, {
    fetchImpl: ctx.fetchImpl,
  });
  return jsonOk(result);
}

export async function handleCancelMission(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;
  const missionId = ctx.params.missionId ?? "";
  let reason = "Cancelled by owner.";
  try {
    const body = await readJsonBody(ctx.request);
    if (typeof body.reason === "string" && body.reason.trim()) {
      reason = body.reason.trim();
    }
  } catch {
    // Allow empty body on cancel
  }
  const result = await cancelMission(ctx.env.DB, auth.owner.ownerId, missionId, reason);
  if (!result.mission) return jsonError(404, "NOT_FOUND", "Mission not found.");

  await appendAuditEvent(ctx.env.DB, {
    ownerId: auth.owner.ownerId,
    eventType: "mission_cancelled",
    actor: "owner",
    entityType: "mission",
    entityId: missionId,
    summary: `Cancelled mission "${result.mission.title}" (${result.cancelledTasks} task(s) cancelled).`,
    metadata: { cancelled_tasks: result.cancelledTasks },
  });
  return jsonOk({ mission: result.mission, cancelled_tasks: result.cancelledTasks });
}

export async function handleGetMetrics(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const current = await computeAndPersistMetrics(ctx.env.DB, auth.owner.ownerId, { persist: false });
  const historyRes = await ctx.env.DB
    .prepare(
      `SELECT * FROM improvement_metrics_snapshots
       WHERE owner_id = ?
       ORDER BY computed_at DESC
       LIMIT 20`
    )
    .bind(auth.owner.ownerId)
    .all<Record<string, unknown>>();

  return jsonOk({ current, history: historyRes.results });
}

export async function handleGetBenchmarks(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const operational = await computeOperationalBenchmarks(ctx.env.DB, auth.owner.ownerId);
  const safetyGuard = runSafetyGuardBenchmark();
  return jsonOk({ operational, safety_guard: safetyGuard });
}

export async function handleSearchLearning(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const q = ctx.url.searchParams.get("q") ?? "";
  const records = await searchLearningRecords(ctx.env.DB, auth.owner.ownerId, q, 50);
  return jsonOk({ query: q, records });
}

export async function handleGetAuditTrail(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  const [events, integrity] = await Promise.all([
    listAuditEvents(ctx.env.DB, auth.owner.ownerId, Number(ctx.url.searchParams.get("limit") ?? 60)),
    verifyAuditChainIntegrity(ctx.env.DB, auth.owner.ownerId),
  ]);
  return jsonOk({
    chain_valid: integrity.valid,
    event_count: integrity.eventCount,
    broken_at_event_id: integrity.brokenAtEventId,
    events,
  });
}

export async function handleGitHubCheck(ctx: RouteContext): Promise<Response> {
  const auth = await requireOwnerSession(ctx.request, ctx.env);
  if (!auth.ok) return auth.response;

  try {
    const client = new GitHubClient(ctx.env, ctx.fetchImpl);
    const result = await client.checkConnection();
    await appendAuditEvent(ctx.env.DB, {
      ownerId: auth.owner.ownerId,
      eventType: "github_check_passed",
      actor: "github",
      entityType: "github_connection",
      summary: `Verified GitHub read access for ${result.repo}.`,
      metadata: { permissions: result.permissions, default_branch: result.defaultBranch },
    });
    return jsonOk(result);
  } catch (err) {
    return handleError(err);
  }
}
