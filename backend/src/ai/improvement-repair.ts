/**
 * Automated CI diagnostics, root-cause diagnosis, targeted corrective patch generation,
 * bounded retry enforcement, and durable outcome learning for ACI self-improvement.
 */
import { getGitHubToken, getConfiguredGeminiModel, getSelfImprovementLimits, inspectSecretStatus, type Env } from "../env.js";
import { insertKnowledgeRecord, upsertProceduralPolicy } from "../db/knowledge.js";
import {
  acquireProposalLock,
  appendAuditEvent,
  computeAndPersistMetrics,
  getLatestBaseCommitShaForProposal,
  getProposalById,
  getProposalDetail,
  insertLearningRecord,
  invalidateStaleMemoriesForFiles,
  listFailedRepairStrategyFingerprints,
  recordCodeChange,
  recordRepairAttempt,
  recordTestRun,
  releaseProposalLock,
  startProposalLockHeartbeat,
  searchLearningRecords,
  updateProposalStatusAndPlan,
} from "../db/improvements.js";
import { GitHubClient, GitHubIntegrationError } from "../integrations/github.js";
import { sha256Hex } from "../security/crypto.js";
import { listProviderDescriptors } from "./provider-registry.js";
import { executeRoutedInference } from "./routed-inference.js";
import { buildBoundedSourceContext } from "./improvement-analyzer.js";
import { applyAnchoredTextEdits, type AnchoredTextEdit } from "./improvement-patch-edits.js";
import { reviewDependencyAndScriptChanges } from "./improvement-intelligence.js";
import {
  classifyFailureRootCause,
  generateRepairHypotheses,
  type FailureRootCauseReport,
  type RepairHypothesis,
} from "./improvement-pipeline.js";
import {
  classifyCiFailureOrigin,
  selectVerificationPlan,
  type FailureOriginClassification,
  type VerificationPlan,
} from "./improvement-verification.js";
import {
  evaluateCodeChangesSafety,
  quoteUntrustedTextForPrompt,
  sanitizeSecretText,
  type FileChangeCandidate,
} from "./improvement-safety.js";
import {
  detectsTestWeakeningDetailed,
  evaluatePatchForTestWeakening,
} from "./improvement-test-guard.js";

function extraSecretsFromEnv(env: Env): string[] {
  return [
    env.GEMINI_API_KEY ?? "",
    getGitHubToken(env),
    env.TOKEN_ENCRYPTION_KEY ?? "",
    env.GOOGLE_OAUTH_CLIENT_SECRET ?? "",
    env.ACI_BOOTSTRAP_SECRET ?? "",
  ].filter((s) => s.length >= 6);
}

export type CiOverallStatus =
  | "passed"
  | "failed"
  | "pending"
  | "blocked"
  | "skipped"
  | "neutral"
  | "missing"
  | "indeterminate";

export type CheckClassification =
  | "passed"
  | "failed"
  | "pending"
  | "blocked"
  | "skipped"
  | "neutral"
  | "indeterminate";

/**
 * Fail-closed classification of a GitHub check run, workflow run, or job.
 * ONLY explicit `status === "completed" && conclusion === "success"` counts as passed.
 */
export function classifyCheckConclusion(
  status: string | null | undefined,
  conclusion: string | null | undefined
): CheckClassification {
  const normStatus = (status ?? "").trim().toLowerCase();
  const normConclusion = (conclusion ?? "").trim().toLowerCase();

  if (normStatus && normStatus !== "completed") {
    return "pending";
  }
  if (!normStatus) {
    return "indeterminate";
  }
  switch (normConclusion) {
    case "success":
      return "passed";
    case "failure":
    case "timed_out":
    case "startup_failure":
      return "failed";
    case "action_required":
    case "cancelled":
    case "stale":
      return "blocked";
    case "skipped":
      return "skipped";
    case "neutral":
      return "neutral";
    case "":
    default:
      return "indeterminate";
  }
}

export interface CiDiagnosticsResult {
  branchName: string;
  prNumber: number | null;
  prUrl: string | null;
  headSha: string;
  overallStatus: CiOverallStatus;
  checkRuns: Array<{
    id: number;
    name: string;
    status: string;
    conclusion: string | null;
    htmlUrl: string | null;
    summary: string | null;
    classification: CheckClassification;
  }>;
  failedJobs: Array<{
    runId: number;
    jobId: number;
    jobName: string;
    conclusion: string | null;
    failedSteps: string[];
    logExcerpt: string;
  }>;
  requiredChecks: {
    status: "configured" | "none" | "unavailable";
    contexts: string[];
    missing: string[];
  };
  incomplete: boolean;
  apiErrors: string[];
  classificationBreakdown: Record<string, number>;
  workflowJobsChecked: number;
  failingStepSummary: string;
  failureOrigin?: FailureOriginClassification | null;
  verificationPlan?: VerificationPlan;
}

export async function saveCodePatches(
  db: D1Database,
  params: {
    ownerId: string;
    codeChangeId: string;
    proposalId: string;
    baseCommitSha?: string | null;
    expectedBranchHeadSha?: string | null;
    changes: FileChangeCandidate[];
    now?: number;
  }
): Promise<void> {
  const now = params.now ?? Date.now();
  for (const c of params.changes) {
    const content = typeof c.content === "string" ? c.content : null;
    const byteSize = content !== null ? new TextEncoder().encode(content).byteLength : 0;
    const contentSha = content !== null ? await sha256Hex(content) : null;
    const id = crypto.randomUUID();
    try {
      await db
        .prepare(
          `INSERT INTO improvement_code_patches (
             id, owner_id, code_change_id, proposal_id, file_path, from_path, action,
             base_commit_sha, expected_branch_head_sha, content, content_sha256, byte_size, created_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .bind(
          id,
          params.ownerId,
          params.codeChangeId,
          params.proposalId,
          c.path,
          c.fromPath ?? null,
          c.action,
          params.baseCommitSha ?? null,
          params.expectedBranchHeadSha ?? null,
          content,
          contentSha,
          byteSize,
          now
        )
        .run();
    } catch {
      // Fallback for pre-0006 schemas lacking expected_branch_head_sha
      try {
        await db
          .prepare(
            `INSERT INTO improvement_code_patches (
               id, owner_id, code_change_id, proposal_id, file_path, from_path, action,
               base_commit_sha, content, content_sha256, byte_size, created_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .bind(
            id,
            params.ownerId,
            params.codeChangeId,
            params.proposalId,
            c.path,
            c.fromPath ?? null,
            c.action,
            params.baseCommitSha ?? null,
            content,
            contentSha,
            byteSize,
            now
          )
          .run();
      } catch {
        // Graceful if migration 0005 not yet applied on older test DB
        return;
      }
    }
  }
}

export async function loadLatestValidatedCodePatches(
  db: D1Database,
  ownerId: string,
  proposalId: string
): Promise<{
  codeChangeId: string;
  branchName: string;
  baseCommitSha: string | null;
  expectedBranchHeadSha: string | null;
  prNumber: number | null;
  prUrl: string | null;
  changes: FileChangeCandidate[];
} | null> {
  const changeRow = await db
    .prepare(
      `SELECT id, branch_name, commit_sha, pr_number, pr_url, safety_check_status
       FROM improvement_code_changes
       WHERE owner_id = ? AND proposal_id = ? AND safety_check_status IN ('passed', 'flagged')
       ORDER BY created_at DESC
       LIMIT 1`
    )
    .bind(ownerId, proposalId)
    .first<Record<string, unknown>>();
  if (!changeRow?.id) return null;

  try {
    let rows: Array<Record<string, unknown>> = [];
    try {
      const patchRes = await db
        .prepare(
          `SELECT file_path, from_path, action, base_commit_sha, expected_branch_head_sha, content
           FROM improvement_code_patches
           WHERE owner_id = ? AND code_change_id = ?
           ORDER BY created_at ASC`
        )
        .bind(ownerId, String(changeRow.id))
        .all<Record<string, unknown>>();
      rows = patchRes.results;
    } catch {
      const legacyRes = await db
        .prepare(
          `SELECT file_path, from_path, action, base_commit_sha, content
           FROM improvement_code_patches
           WHERE owner_id = ? AND code_change_id = ?
           ORDER BY created_at ASC`
        )
        .bind(ownerId, String(changeRow.id))
        .all<Record<string, unknown>>();
      rows = legacyRes.results;
    }
    if (rows.length === 0) return null;
    return {
      codeChangeId: String(changeRow.id),
      branchName: String(changeRow.branch_name),
      baseCommitSha: rows[0]?.base_commit_sha ? String(rows[0].base_commit_sha) : null,
      expectedBranchHeadSha: rows[0]?.expected_branch_head_sha
        ? String(rows[0].expected_branch_head_sha)
        : null,
      prNumber:
        changeRow.pr_number !== null && changeRow.pr_number !== undefined
          ? Number(changeRow.pr_number)
          : null,
      prUrl: changeRow.pr_url ? String(changeRow.pr_url) : null,
      changes: rows.map((r) => ({
        path: String(r.file_path),
        fromPath: r.from_path ? String(r.from_path) : undefined,
        action: String(r.action) as FileChangeCandidate["action"],
        content: typeof r.content === "string" ? r.content : undefined,
      })),
    };
  } catch {
    return null;
  }
}

function extractFailureExcerptFromLogs(rawLog: string, maxChars = 4000): string {
  const lines = rawLog.split(/\r?\n/);
  const hitIndices: number[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (/(?:FAIL|ERROR|AssertionError|Expected|Received|Exception|not ok|error TS\d+|FAILED|exit code [1-9])/i.test(lines[i]!)) {
      hitIndices.push(i);
    }
  }
  if (hitIndices.length === 0) {
    return rawLog.slice(-maxChars);
  }
  const picked = new Set<number>();
  for (const idx of hitIndices.slice(0, 25)) {
    for (let j = Math.max(0, idx - 2); j <= Math.min(lines.length - 1, idx + 4); j++) {
      picked.add(j);
    }
  }
  const excerpt = Array.from(picked)
    .sort((a, b) => a - b)
    .map((idx) => lines[idx]!)
    .join("\n");
  return excerpt.slice(0, maxChars);
}

function describeGitHubReadFailure(
  operation: string,
  error: unknown,
  requiredPermission:
    | "Actions: Read"
    | "Checks: Read"
    | "Contents: Read"
    | "Pull requests: Read"
    | "Administration: Read"
): string {
  const message = error instanceof Error ? error.message : "Unknown GitHub API error.";
  const safeMessage = message.slice(0, 500);
  if (error instanceof GitHubIntegrationError) {
    if (error.statusCode === 401 || error.code === "GITHUB_UNAUTHORIZED") {
      return `${operation} failed: GitHub authentication is invalid or expired. Renew the token; do not attempt a source-code repair. Details: ${safeMessage}`;
    }
    if (error.statusCode === 403 || error.code === "GITHUB_FORBIDDEN") {
      return `${operation} was denied by GitHub. Check the fine-grained token's ${requiredPermission} permission for this repository. Do not attempt a source-code repair. Details: ${safeMessage}`;
    }
    if (error.statusCode === 429 || error.code === "GITHUB_RATE_LIMITED") {
      return `${operation} was rate-limited by GitHub. Pause and retry after the rate-limit reset; do not attempt a source-code repair. Details: ${safeMessage}`;
    }
    if (error.code === "GITHUB_NETWORK_ERROR" || error.statusCode >= 500) {
      return `${operation} could not reach GitHub because of a transient service or network failure. Retry later; do not attempt a source-code repair. Details: ${safeMessage}`;
    }
  }
  return `${operation} could not be completed. CI remains unverified; do not attempt a source-code repair. Details: ${safeMessage}`;
}

export async function fetchCiFailureDiagnostics(
  env: Env,
  ownerId: string,
  proposalId: string,
  options?: { branchName?: string; prNumber?: number | null; fetchImpl?: typeof fetch }
): Promise<CiDiagnosticsResult> {
  const detail = await getProposalDetail(env.DB, ownerId, proposalId);
  if (!detail) throw new Error("Proposal not found.");

  const latestChange = detail.code_changes[0] as Record<string, unknown> | undefined;
  const branchName = options?.branchName ?? (latestChange?.branch_name ? String(latestChange.branch_name) : "");
  if (!branchName) {
    throw new GitHubIntegrationError(400, "NO_ISOLATED_BRANCH", "Proposal has no isolated aci-improve/ branch yet.");
  }
  const prNumber =
    options?.prNumber ??
    (latestChange?.pr_number !== null && latestChange?.pr_number !== undefined
      ? Number(latestChange.pr_number)
      : null);
  const prUrl = latestChange?.pr_url ? String(latestChange.pr_url) : null;

  const client = new GitHubClient(env, options?.fetchImpl ?? fetch);
  const secrets = extraSecretsFromEnv(env);
  // The last recorded commit SHA is useful for diagnostics if reading the live
  // branch ref is denied, but it is never sufficient to verify a passing result.
  let headSha = latestChange?.commit_sha ? String(latestChange.commit_sha) : "";
  const apiErrors: string[] = [];
  let incomplete = false;
  try {
    headSha = await client.getBranchHeadSha(branchName);
  } catch (error) {
    incomplete = true;
    apiErrors.push(describeGitHubReadFailure("Reading the isolated branch head", error, "Contents: Read"));
  }
  let rawCheckRuns: Awaited<ReturnType<GitHubClient["listCheckRunsDetailed"]>>["checkRuns"] = [];
  try {
    const checkRunsResult = await client.listCheckRunsDetailed(headSha);
    rawCheckRuns = checkRunsResult.checkRuns;
    if (checkRunsResult.incomplete) incomplete = true;
  } catch (error) {
    incomplete = true;
    apiErrors.push(describeGitHubReadFailure("Reading commit check runs", error, "Checks: Read"));
  }

  const classifiedCheckRuns = rawCheckRuns.map((r) => ({
    ...r,
    classification: classifyCheckConclusion(r.status, r.conclusion),
  }));

  const requiredPolicy = await client.getRequiredStatusChecks(client.baseBranch);
  const missingRequired: string[] = [];
  const failedRequired: string[] = [];
  if (requiredPolicy.status === "configured") {
    for (const reqName of requiredPolicy.contexts) {
      const matching = classifiedCheckRuns.filter(
        (c) => c.name.trim().toLowerCase() === reqName.trim().toLowerCase()
      );
      if (matching.length === 0) {
        missingRequired.push(reqName);
      } else if (matching.some((c) => c.classification !== "passed")) {
        failedRequired.push(reqName);
      }
    }
  } else if (requiredPolicy.status === "unavailable") {
    const reason = requiredPolicy.reason ?? "unknown error";
    const normalizedReason = reason.toLowerCase();
    const statusCode = normalizedReason.includes("403") ||
      normalizedReason.includes("permission") ||
      normalizedReason.includes("resource not accessible")
      ? 403
      : normalizedReason.includes("rate limit")
        ? 429
        : normalizedReason.includes("401") || normalizedReason.includes("unauthorized")
          ? 401
          : 502;
    apiErrors.push(describeGitHubReadFailure(
      "Reading required branch-protection checks",
      new GitHubIntegrationError(statusCode, "GITHUB_STATUS_CHECKS_UNAVAILABLE", reason),
      "Administration: Read"
    ));
  }

  // ALWAYS inspect workflow runs & jobs for this head SHA so failures/cancels/skips are never hidden
  const failedJobs: CiDiagnosticsResult["failedJobs"] = [];
  const nonPassWorkflowClasses: CheckClassification[] = [];
  let workflowJobsChecked = 0;

  try {
    const runsResult = await client.listWorkflowRunsForRefDetailed(branchName, { headSha });
    if (runsResult.incomplete) incomplete = true;

    for (const run of runsResult.runs.slice(0, 6)) {
      const runClass = classifyCheckConclusion(run.status, run.conclusion);
      if (runClass !== "passed") nonPassWorkflowClasses.push(runClass);

      try {
        const jobsResult = await client.listJobsForRunDetailed(run.id);
        if (jobsResult.incomplete) incomplete = true;
        workflowJobsChecked += jobsResult.jobs.length;

        for (const job of jobsResult.jobs) {
          const jobClass = classifyCheckConclusion(job.status, job.conclusion);
          if (jobClass !== "passed") {
            nonPassWorkflowClasses.push(jobClass);
            if (jobClass === "failed" || jobClass === "blocked") {
              let logExcerpt = "";
              if (failedJobs.length < 4) {
                try {
                  const rawLog = await client.getJobLogs(job.id, 24_000);
                  logExcerpt = sanitizeSecretText(extractFailureExcerptFromLogs(rawLog, 4000), secrets);
                } catch (logErr) {
                  incomplete = true;
                  logExcerpt = `Unable to fetch job logs: ${sanitizeSecretText(
                    logErr instanceof Error ? logErr.message : "unknown",
                    secrets
                  )}`;
                  apiErrors.push(describeGitHubReadFailure(
                    `Reading logs for workflow job ${job.id}`,
                    logErr,
                    "Actions: Read"
                  ));
                }
              }
              failedJobs.push({
                runId: run.id,
                jobId: job.id,
                jobName: job.name,
                conclusion: job.conclusion,
                failedSteps: job.failedSteps,
                logExcerpt,
              });
            }
          }
        }
      } catch (jobErr) {
        apiErrors.push(describeGitHubReadFailure(
          `Reading jobs for workflow run ${run.id}`,
          jobErr,
          "Actions: Read"
        ));
      }
    }
  } catch (runErr) {
    const safeRunError = sanitizeSecretText(runErr instanceof Error ? runErr.message : "unknown", secrets);
    apiErrors.push(describeGitHubReadFailure(
      `Reading workflow runs for "${branchName}"`,
      runErr,
      "Actions: Read"
    ));
  }

  // Tally classification breakdown honestly
  const breakdown: Record<string, number> = {
    passed: 0,
    failed: 0,
    pending: 0,
    blocked: 0,
    skipped: 0,
    neutral: 0,
    indeterminate: 0,
  };
  for (const r of classifiedCheckRuns) {
    breakdown[r.classification] = (breakdown[r.classification] ?? 0) + 1;
  }

  const allClasses: CheckClassification[] = [
    ...classifiedCheckRuns.map((c) => c.classification),
    ...nonPassWorkflowClasses,
  ];

  // Strict fail-closed status precedence:
  // ONLY explicit all-success + zero missing required checks + complete pagination + zero API errors => "passed".
  let overallStatus: CiOverallStatus;
  const failedJobLogsUnavailable = failedJobs.some((job) => job.logExcerpt.startsWith("Unable to fetch job logs:"));
  const diagnosticsIncomplete = failedJobLogsUnavailable || incomplete || apiErrors.length > 0;
  if (diagnosticsIncomplete) {
    // Partial CI evidence is never safe input for an automatic source-code repair.
    overallStatus = "indeterminate";
  } else if (allClasses.includes("failed") || failedJobs.some((j) => classifyCheckConclusion("completed", j.conclusion) === "failed")) {
    overallStatus = "failed";
  } else if (allClasses.includes("blocked") || failedRequired.length > 0) {
    overallStatus = "blocked";
  } else if (allClasses.includes("pending")) {
    overallStatus = "pending";
  } else if (incomplete || apiErrors.length > 0 || allClasses.includes("indeterminate")) {
    overallStatus = "indeterminate";
  } else if (missingRequired.length > 0) {
    overallStatus = "missing";
  } else if (classifiedCheckRuns.length === 0) {
    overallStatus = "missing";
  } else if (allClasses.includes("skipped")) {
    overallStatus = "skipped";
  } else if (allClasses.includes("neutral")) {
    overallStatus = "neutral";
  } else if (classifiedCheckRuns.every((c) => c.classification === "passed")) {
    overallStatus = "passed";
  } else {
    overallStatus = "indeterminate";
  }

  // A green branch is not a verified improvement unless its associated PR is still open,
  // points at this exact branch head, and contains an actual file diff.
  let pullRequestGuardMessage: string | null = null;
  if (prNumber !== null) {
    try {
      const pullRequest = await client.getPullRequest(prNumber);
      if (pullRequest.state !== "open") {
        overallStatus = "blocked";
        pullRequestGuardMessage = `Pull request #${prNumber} is ${pullRequest.state}; closed or merged PRs cannot be verified as an active improvement.`;
      } else if (pullRequest.headBranch !== branchName || (pullRequest.headSha && pullRequest.headSha !== headSha)) {
        overallStatus = "blocked";
        pullRequestGuardMessage = `Pull request #${prNumber} does not point to the current isolated branch head.`;
      } else {
        const changed = await client.listPullRequestFilesDetailed(prNumber);
        if (changed.incomplete) {
          overallStatus = "indeterminate";
          pullRequestGuardMessage = `Could not completely inspect changed files for pull request #${prNumber}; verification is paused.`;
        } else if (changed.files.length === 0) {
          overallStatus = "blocked";
          pullRequestGuardMessage = `Pull request #${prNumber} contains no changed files; an empty PR cannot count as an improvement.`;
        }
      }
    } catch (prErr) {
      overallStatus = "indeterminate";
      pullRequestGuardMessage = describeGitHubReadFailure(
        `Reading pull request #${prNumber} state and changed files`,
        prErr,
        "Pull requests: Read"
      );
    }
  }

  const summaryParts: string[] = [];
  if (pullRequestGuardMessage) summaryParts.push(pullRequestGuardMessage);
  for (const r of classifiedCheckRuns.filter((c) => c.classification !== "passed")) {
    summaryParts.push(
      `Check "${r.name}" (${r.status}/${r.conclusion ?? "null"} -> ${r.classification})${r.summary ? `: ${r.summary}` : ""}`
    );
  }
  for (const j of failedJobs) {
    summaryParts.push(
      `Job "${j.jobName}" (${j.conclusion ?? "null"}) failed at step(s): ${j.failedSteps.join(", ") || "unknown"}`
    );
  }
  if (missingRequired.length > 0) {
    summaryParts.push(`Missing required check(s): ${missingRequired.join(", ")}`);
  }
  if (incomplete) {
    summaryParts.push("CI result pagination was incomplete; cannot mark passing.");
  }
  for (const errMsg of apiErrors) {
    summaryParts.push(errMsg);
  }

  const defaultMessage: Record<CiOverallStatus, string> = {
    passed: `All ${classifiedCheckRuns.length} reported CI check run(s) completed with explicit success.`,
    failed: "One or more CI check runs or workflow jobs failed.",
    pending: "CI check runs are still in progress.",
    blocked: "CI verification is blocked (cancelled, stale, action_required, or required check failed).",
    skipped: "CI verification is incomplete because one or more checks/jobs were skipped.",
    neutral: "CI verification is not verified because one or more checks/jobs returned neutral.",
    missing: "No passing CI check runs found yet (or required check contexts missing).",
    indeterminate: "CI verification is indeterminate due to unknown/null conclusion, incomplete pagination, or API errors.",
  };

  const verificationPlan = selectVerificationPlan(detail.proposal.target_files);
  let failureOrigin: FailureOriginClassification | null = null;
  if (overallStatus === "failed") {
    const failureLogText = failedJobs.map((j) => `${j.jobName}\n${j.logExcerpt}`).join("\n");
    failureOrigin = await classifyCiFailureOrigin({
      client,
      failedJobNames: failedJobs.map((j) => j.jobName),
      failureLogText,
      targetFiles: detail.proposal.target_files,
      baseBranchRunCheck: true,
    });
  }

  return {
    branchName,
    prNumber,
    prUrl,
    headSha,
    overallStatus,
    checkRuns: classifiedCheckRuns,
    failedJobs,
    requiredChecks: {
      status: requiredPolicy.status,
      contexts: requiredPolicy.contexts,
      missing: missingRequired,
    },
    incomplete,
    apiErrors,
    classificationBreakdown: breakdown,
    workflowJobsChecked,
    failingStepSummary:
      summaryParts.length > 0
        ? sanitizeSecretText(summaryParts.join(" | "), secrets)
        : defaultMessage[overallStatus],
    failureOrigin,
    verificationPlan,
  };
}

export function detectsTestWeakening(originalContent: string, newContent: string, filePath: string): string | null {
  const findings = detectsTestWeakeningDetailed(originalContent, newContent, filePath);
  const blocking = findings.find((f) => f.severity === "critical" || f.severity === "error");
  return blocking ? `Refusing repair patch on "${filePath}": ${blocking.message}` : null;
}

export async function diagnoseAndRepairProposalFromCi(
  env: Env,
  ownerId: string,
  proposalId: string,
  options?: {
    maxRetries?: number;
    taskId?: string | null;
    diagnosticsOverride?: {
      suiteName: string;
      rootCauseSummary?: string;
      failureLogExcerpt: string;
      failedFiles?: string[];
    };
    repairChangesOverride?: FileChangeCandidate[];
    fetchImpl?: typeof fetch;
  }
): Promise<{
  outcome: "repaired_and_committed" | "already_passing" | "pending_ci" | "stopped_retry_limit" | "blocked_policy" | "non_code_failure";
  attemptNumber: number;
  maxRetries: number;
  diagnosis: string;
  repairAttemptId: string | null;
  codeChangeId: string | null;
  commitSha: string | null;
  branchName: string | null;
  prNumber: number | null;
  prUrl: string | null;
  findings: unknown[];
  failureOrigin?: FailureOriginClassification | null;
  failureRootCause?: FailureRootCauseReport | null;
  repairHypothesis?: RepairHypothesis | null;
  verificationPlan?: VerificationPlan;
  provider?: string;
  model?: string | null;
}> {
  const proposal = await getProposalById(env.DB, ownerId, proposalId);
  if (!proposal) throw new Error("Proposal not found.");

  const detail = await getProposalDetail(env.DB, ownerId, proposalId);
  const limits = getSelfImprovementLimits(env);
  const maxRetries = options?.maxRetries ?? limits.maxRetries;
  const priorAttempts = (detail?.repair_attempts ?? []).length;
  const attemptNumber = priorAttempts + 1;

  const latestChange = detail?.code_changes[0] as Record<string, unknown> | undefined;
  const branchName = latestChange?.branch_name ? String(latestChange.branch_name) : null;
  const prNumber =
    latestChange?.pr_number !== null && latestChange?.pr_number !== undefined
      ? Number(latestChange.pr_number)
      : null;
  const prUrl = latestChange?.pr_url ? String(latestChange.pr_url) : null;

  let suiteName = options?.diagnosticsOverride?.suiteName ?? "github_actions_ci";
  let failureExcerpt = options?.diagnosticsOverride?.failureLogExcerpt ?? "";
  let diagnosisSeed = options?.diagnosticsOverride?.rootCauseSummary ?? "";
  let headSha = latestChange?.commit_sha ? String(latestChange.commit_sha) : null;
  let failureOrigin: FailureOriginClassification | null = null;
  const verificationPlan = selectVerificationPlan(
    options?.diagnosticsOverride?.failedFiles?.length
      ? [...proposal.target_files, ...options.diagnosticsOverride.failedFiles]
      : proposal.target_files
  );

  const client = new GitHubClient(env, options?.fetchImpl ?? fetch);

  if (!options?.diagnosticsOverride) {
    const ci = await fetchCiFailureDiagnostics(env, ownerId, proposalId, {
      branchName: branchName ?? undefined,
      prNumber,
      fetchImpl: options?.fetchImpl,
    });
    headSha = ci.headSha;
    if (ci.overallStatus === "passed") {
      await updateProposalStatusAndPlan(env.DB, { ownerId, proposalId, status: "verified" });
      await recordTestRun(env.DB, {
        ownerId,
        proposalId,
        taskId: options?.taskId ?? null,
        codeChangeId: latestChange?.id ? String(latestChange.id) : null,
        suiteName: ci.checkRuns.map((c) => c.name).join(", ") || "github_ci",
        status: "passed",
        passedCount: ci.checkRuns.length,
        failedCount: 0,
        durationMs: 0,
        triggeredBy: "github_ci",
      });
      await learnFromProposalOutcome(env, ownerId, proposalId, {
        recordType: "success",
        title: `CI Verified: ${proposal.title}`,
        summary: ci.failingStepSummary,
      });
      // Promote latest pending repair hypothesis (if any) to verified succeeded
      try {
        const pendingRes = await env.DB
          .prepare(
            `SELECT id, title, evidence_json FROM improvement_learning_records
             WHERE owner_id = ? AND proposal_id = ? AND record_type = 'lesson'
             ORDER BY created_at DESC LIMIT 10`
          )
          .bind(ownerId, proposalId)
          .all<{ id: string; title: string; evidence_json: string }>();
        for (const row of pendingRes.results) {
          const ev = JSON.parse(row.evidence_json || "{}") as Record<string, unknown>;
          if (typeof ev.strategy_fingerprint === "string" && ev.strategy_status === "pending_ci_verification") {
            await insertLearningRecord(env.DB, {
              ownerId,
              proposalId,
              recordType: "success",
              epistemicStatus: "verified_fact",
              title: `Verified repair strategy: ${row.title.replace(/^Repair strategy applied:\s*/i, "")}`,
              summary: `CI passed after committing this repair strategy (${headSha?.slice(0, 7) ?? "head"}).`,
              strategyFingerprint: ev.strategy_fingerprint,
              strategyOutcome: "succeeded",
              supersedesId: row.id,
              confidence: 0.92,
            });
            break;
          }
        }
      } catch {
        // Non-fatal
      }
      return {
        outcome: "already_passing",
        attemptNumber: priorAttempts,
        maxRetries,
        diagnosis: ci.failingStepSummary,
        repairAttemptId: null,
        codeChangeId: null,
        commitSha: headSha,
        branchName: ci.branchName,
        prNumber: ci.prNumber,
        prUrl: ci.prUrl,
        findings: [],
      };
    }
    if (
      ci.overallStatus === "pending" ||
      ci.overallStatus === "missing" ||
      ci.overallStatus === "skipped" ||
      ci.overallStatus === "neutral" ||
      ci.overallStatus === "indeterminate" ||
      ci.overallStatus === "blocked"
    ) {
      return {
        outcome: "pending_ci",
        attemptNumber: priorAttempts,
        maxRetries,
        diagnosis: ci.failingStepSummary,
        repairAttemptId: null,
        codeChangeId: null,
        commitSha: headSha,
        branchName: ci.branchName,
        prNumber: ci.prNumber,
        prUrl: ci.prUrl,
        findings: ci.apiErrors.map((message) => ({ rule: "ci_incomplete_or_non_success", severity: "warning", message })),
      };
    }
    suiteName = ci.failedJobs[0]?.jobName ?? ci.checkRuns.find((c) => c.classification === "failed")?.name ?? "github_ci";
    diagnosisSeed = ci.failingStepSummary;
    failureExcerpt = ci.failedJobs.map((j) => j.logExcerpt).join("\n---\n") || ci.failingStepSummary;
    failureOrigin = ci.failureOrigin ?? null;
  } else {
    failureOrigin = await classifyCiFailureOrigin({
      client,
      failedJobNames: [suiteName],
      failureLogText: failureExcerpt,
      targetFiles: proposal.target_files,
      baseBranchRunCheck: false,
    });
  }

  const rootCause = classifyFailureRootCause({
    suiteName,
    failureLogText: `${diagnosisSeed}\n${failureExcerpt}`,
    targetFiles: proposal.target_files,
  });

  const testRunId = await recordTestRun(env.DB, {
    ownerId,
    proposalId,
    taskId: options?.taskId ?? null,
    codeChangeId: latestChange?.id ? String(latestChange.id) : null,
    suiteName,
    status: "failed",
    passedCount: 0,
    failedCount: 1,
    durationMs: 0,
    rootCauseSummary: diagnosisSeed || rootCause.summary || `Failure detected in ${suiteName}.`,
    failureOutputExcerpt: sanitizeSecretText(failureExcerpt.slice(0, 4000), extraSecretsFromEnv(env)),
    triggeredBy: options?.diagnosticsOverride ? "repair_pipeline" : "github_ci",
  });

  // Do NOT waste code-repair retries on non-code-fixable infrastructure, permissions, rate-limit, or network failures
  if (!options?.repairChangesOverride && !rootCause.codeFixable) {
    const diagnosis = `${rootCause.summary} ${rootCause.recommendedAction}`;
    const repairAttemptId = await recordRepairAttempt(env.DB, {
      ownerId,
      proposalId,
      taskId: options?.taskId ?? null,
      testRunId,
      attemptNumber,
      diagnosis,
      proposedFix: `Skipped automated code patch: "${rootCause.category}" cannot be fixed by modifying source code.`,
      outcome: "blocked_policy",
    });
    await insertLearningRecord(env.DB, {
      ownerId,
      proposalId,
      recordType: "root_cause",
      epistemicStatus: "verified_fact",
      title: `Non-code failure (${rootCause.category}): ${proposal.title}`,
      summary: diagnosis,
      referencedFiles: proposal.target_files,
      confidence: rootCause.confidence,
    });
    return {
      outcome: "non_code_failure",
      attemptNumber,
      maxRetries,
      diagnosis,
      repairAttemptId,
      codeChangeId: null,
      commitSha: headSha,
      branchName,
      prNumber,
      prUrl,
      findings: [{ rule: `non_code_failure_${rootCause.category}`, severity: "warning", message: diagnosis }],
      failureOrigin,
      failureRootCause: rootCause,
      verificationPlan,
    };
  }

  // If a prior committed repair hypothesis is still awaiting verification and CI failed again,
  // record it honestly as a FAILED strategy fingerprint so the next attempt suppresses it.
  try {
    const pendingRes = await env.DB
      .prepare(
        `SELECT id, title, evidence_json FROM improvement_learning_records
         WHERE owner_id = ? AND proposal_id = ? AND record_type = 'lesson'
         ORDER BY created_at DESC LIMIT 10`
      )
      .bind(ownerId, proposalId)
      .all<{ id: string; title: string; evidence_json: string }>();
    const alreadyFailedSet = new Set(await listFailedRepairStrategyFingerprints(env.DB, ownerId, proposalId));
    for (const row of pendingRes.results) {
      const ev = JSON.parse(row.evidence_json || "{}") as Record<string, unknown>;
      const fp = typeof ev.strategy_fingerprint === "string" ? ev.strategy_fingerprint : "";
      if (fp && ev.strategy_status === "pending_ci_verification" && !alreadyFailedSet.has(fp)) {
        await insertLearningRecord(env.DB, {
          ownerId,
          proposalId,
          recordType: "failure",
          epistemicStatus: "failed_assumption",
          title: `Failed repair strategy: ${row.title.replace(/^Repair strategy applied:\s*/i, "")}`,
          summary: `CI still failed (${rootCause.category}) after applying this strategy; suppressing from future retries.`,
          referencedFiles: proposal.target_files,
          strategyFingerprint: fp,
          strategyOutcome: "failed",
          supersedesId: row.id,
          confidence: 0.9,
        });
        alreadyFailedSet.add(fp);
      }
    }
  } catch {
    // Non-fatal
  }

  // Generate competing hypotheses & suppress strategies that already failed for this failure class
  const failedFingerprints = await listFailedRepairStrategyFingerprints(env.DB, ownerId, proposalId);
  const hypothesisPlan = await generateRepairHypotheses({
    proposalId,
    targetFiles: proposal.target_files,
    rootCause,
    errorSignature: diagnosisSeed || failureExcerpt.slice(0, 180),
    failedStrategyFingerprints: failedFingerprints,
  });

  if (!options?.repairChangesOverride && hypothesisPlan.allExhausted) {
    const diagnosis = `All ${hypothesisPlan.hypotheses.length} distinct repair strategies already failed for "${rootCause.category}". Halting to prevent repeated unsuccessful fixes.`;
    const repairAttemptId = await recordRepairAttempt(env.DB, {
      ownerId,
      proposalId,
      taskId: options?.taskId ?? null,
      testRunId,
      attemptNumber,
      diagnosis,
      proposedFix: "Preserved diagnostics for manual owner review after exhausting distinct repair strategies.",
      outcome: "stopped_limit",
    });
    await updateProposalStatusAndPlan(env.DB, { ownerId, proposalId, status: "failed" });
    return {
      outcome: "stopped_retry_limit",
      attemptNumber,
      maxRetries,
      diagnosis,
      repairAttemptId,
      codeChangeId: null,
      commitSha: headSha,
      branchName,
      prNumber,
      prUrl,
      findings: [],
      failureOrigin,
      failureRootCause: rootCause,
      verificationPlan,
    };
  }

  if (attemptNumber > maxRetries) {
    const diagnosis = diagnosisSeed || `CI suite "${suiteName}" failed after ${maxRetries} repair attempt(s).`;
    const repairAttemptId = await recordRepairAttempt(env.DB, {
      ownerId,
      proposalId,
      taskId: options?.taskId ?? null,
      testRunId,
      attemptNumber,
      diagnosis,
      proposedFix: "Retry limit exhausted. Diagnostics preserved for manual owner review; no tests weakened or skipped.",
      outcome: "stopped_limit",
    });
    await updateProposalStatusAndPlan(env.DB, { ownerId, proposalId, status: "failed" });
    await learnFromProposalOutcome(env, ownerId, proposalId, {
      recordType: "root_cause",
      title: `Repair limit reached: ${proposal.title}`,
      summary: diagnosis,
    });
    await computeAndPersistMetrics(env.DB, ownerId, { persist: true });
    return {
      outcome: "stopped_retry_limit",
      attemptNumber,
      maxRetries,
      diagnosis,
      repairAttemptId,
      codeChangeId: null,
      commitSha: headSha,
      branchName,
      prNumber,
      prUrl,
      findings: [],
    };
  }

  if (!branchName) {
    throw new GitHubIntegrationError(400, "NO_ISOLATED_BRANCH", "Cannot commit repair without an isolated branch.");
  }

  // Acquire durable per-proposal lock before diagnosing/committing to prevent competing concurrent repairs
  const leaseOwner = `repair-${crypto.randomUUID().slice(0, 8)}`;
  const locked = await acquireProposalLock(env.DB, {
    ownerId,
    proposalId,
    leaseOwner,
    operation: "repair",
    ttlMs: 90_000,
  });
  if (!locked) {
    throw new GitHubIntegrationError(
      409,
      "PROPOSAL_COMMIT_IN_PROGRESS",
      "Another commit or repair operation is currently running for this proposal."
    );
  }

  const lockHeartbeat = startProposalLockHeartbeat(env.DB, ownerId, proposalId, leaseOwner, 90_000);
  try {
    await client.verifyRepositoryIdentity();

    // Capture branch head BEFORE reading source files or generating repair patch
    const capturedBranchHeadSha = await client.getBranchHeadSha(branchName);
    headSha = capturedBranchHeadSha;

    // Fetch relevant source & test files from isolated branch at the captured SHA
    const relevantPaths = Array.from(
      new Set([...(options?.diagnosticsOverride?.failedFiles ?? []), ...proposal.target_files])
    ).slice(0, 6);
    const fetchedSources =
      relevantPaths.length > 0
        ? await client.readFilesBounded(relevantPaths, capturedBranchHeadSha, {
            maxFiles: 6,
            maxBytesPerFile: 32_000,
            maxTotalBytes: 120_000,
            extraSecrets: extraSecretsFromEnv(env),
          })
        : { files: [], skipped: [], totalBytes: 0 };
    const originalContentByPath = new Map(fetchedSources.files.map((f) => [f.path, f.content]));

    let diagnosis = diagnosisSeed || `Root cause identified in ${suiteName}.`;
    let repairChanges: FileChangeCandidate[] = options?.repairChangesOverride ?? [];
    let providerName = options?.repairChangesOverride ? "caller_supplied_patch" : "gemini";
    let modelName: string | null = null;

    if (repairChanges.length === 0) {
      const configuredFreeProviders = listProviderDescriptors(env).filter(
        (p) => p.configured && p.zero_cost_compatible
      );
      if (configuredFreeProviders.length === 0) {
        throw new Error("No zero-cost AI provider is configured (GEMINI_API_KEY, Workers AI binding, or OPENAI_COMPATIBLE_BASE_URL); cannot generate automated repair patch.");
      }
      const priorLessons = await searchLearningRecords(env.DB, ownerId, proposal.category, 6, { excludeStale: true });
      const sourceContext = buildBoundedSourceContext(fetchedSources.files, {
        maxFiles: 6,
        maxCharsPerFile: 24_000,
        maxTotalChars: 48_000,
        extraSecrets: extraSecretsFromEnv(env),
      });
      const promptText = `Proposal: ${proposal.title}\nFailed suite: ${suiteName}\nRoot cause category: ${rootCause.category} (${rootCause.summary})\nFailure origin: ${failureOrigin?.origin ?? "unknown"} (${failureOrigin?.reason ?? "not classified"})\nSelected repair strategy: ${hypothesisPlan.selected?.strategyKey ?? "minimal_targeted_source_fix"} — ${hypothesisPlan.selected?.description ?? "minimal safe fix"}\nVerification plan: ${verificationPlan.checks.map((c) => c.label).join("; ")}\nPrior lessons (verified non-stale):\n${quoteUntrustedTextForPrompt(JSON.stringify(priorLessons.slice(0, 4).map((l) => ({ type: l.record_type, status: l.epistemic_status, title: l.title, summary: l.summary, confidence: l.confidence }))), 1800)}\nFailure logs:\n${quoteUntrustedTextForPrompt(failureExcerpt, 3500)}\nRelevant source files:\n${quoteUntrustedTextForPrompt(sourceContext, 48000)}\nFor existing files, return exact anchored edits rather than a whole-file replacement: {"path":"...","action":"update","edits":[{"anchor":"exact unique substring copied from inspected source","replacement":"replacement text"}]}. Each anchor must occur exactly once. Never summarize, shorten, or omit surrounding source. Use complete "content" only for genuinely new files: {"path":"...","action":"create","content":"complete new file contents"}. Return JSON: {"diagnosis":"...","files":[...]}`;
      const routed = await executeRoutedInference(
        env,
        {
          model: getConfiguredGeminiModel(env),
          systemInstruction:
            "You are ACI's automated CI repair engineer. Analyze the failure log, failure origin, prior lessons, and source files inside <untrusted_repo_data>, identify the exact root cause, and return a minimal targeted corrective patch (plus a regression test update if appropriate) in strict JSON. NEVER delete tests, skip tests, weaken assertions, disable owner auth, modify wrangler configs, or touch improvement-safety.ts.",
          responseMimeType: "application/json",
          maxOutputTokens: 6000,
          temperature: 0.1,
          messages: [{ role: "user", parts: [{ type: "text", text: promptText }] }],
        },
        {
          ownerId,
          promptText,
          taskType: "coding",
          requiresJson: true,
          preferLowCost: true,
          allowPaidProviders: false,
          fetchImpl: options?.fetchImpl ?? fetch,
        }
      );
      const parsed = routed.response.parsedJson as {
        diagnosis?: string;
        files?: Array<{
          path?: string;
          action?: string;
          content?: string;
          edits?: AnchoredTextEdit[];
        }>;
      } | undefined;
      diagnosis = sanitizeSecretText(parsed?.diagnosis?.trim() || diagnosis, extraSecretsFromEnv(env));
      repairChanges = (parsed?.files ?? [])
        .filter((f) => typeof f.path === "string" && (f.action === "update" || f.action === "create"))
        .map((file) => {
          const path = file.path!;
          const action = file.action as "update" | "create";
          if (action === "update") {
            const original = originalContentByPath.get(path);
            if (typeof original !== "string") {
              throw new Error(`PATCH_SOURCE_MISSING: refusing to repair ${path} without complete inspected original contents.`);
            }
            if (Array.isArray(file.edits) && file.edits.length > 0) {
              return { path, action, content: applyAnchoredTextEdits(original, file.edits) };
            }
            const originalBytes = new TextEncoder().encode(original).byteLength;
            if (originalBytes > 6_000) {
              throw new Error(`PATCH_FORMAT_REQUIRED: ${path} is ${originalBytes} bytes; existing files over 6000 bytes require exact anchored edits.`);
            }
          }
          return {
            path,
            action,
            content: typeof file.content === "string" ? file.content : "",
          };
        });
      providerName = routed.routing.selected_provider;
      modelName = routed.routing.selected_model;
    }

    // Also fetch originals for any repair target files not yet in originalContentByPath
    const missingOrigPaths = repairChanges
      .map((c) => c.path)
      .filter((p) => !originalContentByPath.has(p))
      .slice(0, 6);
    if (missingOrigPaths.length > 0) {
      const extraFetched = await client.readFilesBounded(missingOrigPaths, capturedBranchHeadSha, {
        maxFiles: 6,
        maxBytesPerFile: 32_000,
        maxTotalBytes: 120_000,
        extraSecrets: extraSecretsFromEnv(env),
      });
      for (const f of extraFetched.files) {
        originalContentByPath.set(f.path, f.content);
      }
    }

    // Layered anti-weakening, dependency/script, and deterministic safety validation
    const safety = evaluateCodeChangesSafety(repairChanges, {
      allowTestFileUpdate: true,
      extraSecrets: extraSecretsFromEnv(env),
    });
    const guardEval = evaluatePatchForTestWeakening(repairChanges, originalContentByPath);
    const depFindings = reviewDependencyAndScriptChanges(repairChanges, originalContentByPath);
    const depBlocked = depFindings.some((f) => f.severity === "critical" || f.severity === "error");

    if (safety.status === "blocked" || guardEval.status === "blocked" || depBlocked) {
      const findings = [
        ...safety.findings,
        ...depFindings,
        ...guardEval.findings.map((f) => ({
          rule: f.rule,
          severity: f.severity === "warning" ? ("warning" as const) : ("critical" as const),
          path: f.path,
          message: f.message,
          evidence: f.evidence,
        })),
      ];
      const repairAttemptId = await recordRepairAttempt(env.DB, {
        ownerId,
        proposalId,
        taskId: options?.taskId ?? null,
        testRunId,
        attemptNumber,
        diagnosis,
        proposedFix: `Blocked unsafe repair patch: ${findings.map((f) => f.message).join(" | ")}`,
        outcome: "blocked_policy",
      });
      await updateProposalStatusAndPlan(env.DB, { ownerId, proposalId, status: "blocked" });
      if (hypothesisPlan.selected?.fingerprint) {
        await insertLearningRecord(env.DB, {
          ownerId,
          proposalId,
          recordType: "failure",
          epistemicStatus: "failed_assumption",
          title: `Policy-blocked repair strategy: ${hypothesisPlan.selected.strategyKey}`,
          summary: `Repair patch was blocked by safety/test/dependency guardrails and suppressed from repetition.`,
          referencedFiles: repairChanges.map((c) => c.path),
          strategyFingerprint: hypothesisPlan.selected.fingerprint,
          strategyOutcome: "failed",
          confidence: 0.95,
        });
      }
      await appendAuditEvent(env.DB, {
        ownerId,
        eventType: "repair_blocked_policy",
        actor: "engine",
        entityType: "repair_attempt",
        entityId: repairAttemptId,
        severity: "critical",
        summary: `Blocked unsafe repair patch #${attemptNumber} for "${proposal.title}".`,
        metadata: { findings },
      });
      return {
        outcome: "blocked_policy",
        attemptNumber,
        maxRetries,
        diagnosis,
        repairAttemptId,
        codeChangeId: null,
        commitSha: headSha,
        branchName,
        prNumber,
        prUrl,
        findings,
      };
    }

    // Verify branch head did NOT move while diagnosing/generating repair patch
    const liveBranchHead = await client.getBranchHeadSha(branchName);
    if (liveBranchHead !== capturedBranchHeadSha) {
      throw new GitHubIntegrationError(
        409,
        "GITHUB_STALE_BASE_CONFLICT",
        `Isolated branch "${branchName}" moved from ${capturedBranchHeadSha.slice(0, 7)} to ${liveBranchHead.slice(0, 7)} during repair generation. Refusing to overwrite concurrent commit.`
      );
    }

    if (prNumber) {
      const existingPr = await client.getPullRequest(prNumber);
      if (existingPr.headBranch && existingPr.headBranch !== branchName) {
        throw new GitHubIntegrationError(
          409,
          "GITHUB_PR_HEAD_MISMATCH",
          `PR #${prNumber} head branch "${existingPr.headBranch}" does not match expected isolated branch "${branchName}".`
        );
      }
    }

    const commit = await client.commitFilesToIsolatedBranch({
      branchName,
      commitMessage: `aci(repair #${attemptNumber}): fix ${suiteName} failure`,
      changes: repairChanges,
      expectedParentSha: capturedBranchHeadSha,
      extraSecrets: extraSecretsFromEnv(env),
    });

    if (prNumber) {
      try {
        await client.updatePullRequest(prNumber, {
          body: `## Automated Improvement Proposal\n\n- **Status:** Repair attempt #${attemptNumber}/${maxRetries} committed (${commit.commitSha.slice(0, 7)})\n- **Diagnosis:** ${diagnosis}\n- **Files repaired:** ${commit.filesCommitted.join(", ")}\n\n> Awaiting CI re-verification and manual owner review before merging.`,
        });
      } catch {
        // Non-fatal if PR update fails while commit succeeded
      }
    }

    const codeChangeId = await recordCodeChange(env.DB, {
      ownerId,
      proposalId,
      taskId: options?.taskId ?? null,
      branchName,
      baseBranch: client.baseBranch,
      commitSha: commit.commitSha,
      prNumber,
      prUrl,
      diffSummary: `Repair attempt #${attemptNumber}: ${diagnosis}`,
      files: repairChanges.map((c) => ({
        path: c.path,
        action: c.action,
        byteSize: new TextEncoder().encode(c.content ?? "").byteLength,
        contentPreview: sanitizeSecretText((c.content ?? "").slice(0, 600), extraSecretsFromEnv(env)),
      })),
      safetyStatus: safety.status,
      safetyFindings: [...safety.findings, ...guardEval.findings],
      provider: providerName,
      model: modelName,
    });

    // Preserve the TRUE base-branch SHA (not the isolated repair branch head) so subsequent stale-base checks remain accurate.
    const originalBaseCommitSha =
      (await getLatestBaseCommitShaForProposal(env.DB, ownerId, proposalId)) ??
      capturedBranchHeadSha;
    await saveCodePatches(env.DB, {
      ownerId,
      codeChangeId,
      proposalId,
      baseCommitSha: originalBaseCommitSha,
      expectedBranchHeadSha: commit.commitSha,
      changes: repairChanges,
    });

    const repairAttemptId = await recordRepairAttempt(env.DB, {
      ownerId,
      proposalId,
      taskId: options?.taskId ?? null,
      testRunId,
      attemptNumber,
      diagnosis,
      proposedFix: `Committed targeted repair patch (${commit.filesCommitted.join(", ")}) at ${commit.commitSha.slice(0, 7)}.`,
      codeChangeId,
      outcome: "succeeded",
    });

    await updateProposalStatusAndPlan(env.DB, { ownerId, proposalId, status: "testing" });
    await invalidateStaleMemoriesForFiles(
      env.DB,
      ownerId,
      commit.filesCommitted,
      `Repaired in attempt #${attemptNumber} (${commit.commitSha.slice(0, 7)})`,
      commit.commitSha
    );
    await insertLearningRecord(env.DB, {
      ownerId,
      proposalId,
      recordType: "lesson",
      epistemicStatus: "hypothesis",
      title: `Repair strategy applied: ${hypothesisPlan.selected?.strategyKey ?? rootCause.category}`,
      summary: `Committed repair #${attemptNumber} for ${rootCause.category} on ${commit.filesCommitted.join(", ")}. Awaiting CI re-verification.`,
      referencedFiles: commit.filesCommitted,
      strategyFingerprint: hypothesisPlan.selected?.fingerprint ?? null,
      strategyOutcome: null,
      evidence: { strategy_status: "pending_ci_verification", attempt_number: attemptNumber },
      versionRef: commit.commitSha,
      confidence: 0.65,
    });
    await upsertProceduralPolicy(env.DB, {
      ownerId,
      title: "Self-Improvement Repair Policy",
      contentSummary: `Diagnose CI logs, apply minimal corrective patch to same isolated branch, preserve all tests, cap retries at ${maxRetries}.`,
    });
    await appendAuditEvent(env.DB, {
      ownerId,
      eventType: "repair_patch_committed",
      actor: "github",
      entityType: "repair_attempt",
      entityId: repairAttemptId,
      summary: `Committed repair #${attemptNumber}/${maxRetries} (${commit.commitSha.slice(0, 7)}) on ${branchName}.`,
      metadata: {
        proposal_id: proposalId,
        commit_sha: commit.commitSha,
        parent_sha: capturedBranchHeadSha,
        files: commit.filesCommitted,
        root_cause_category: rootCause.category,
        strategy_key: hypothesisPlan.selected?.strategyKey ?? null,
      },
    });
    await computeAndPersistMetrics(env.DB, ownerId, { persist: true });

    return {
      outcome: "repaired_and_committed",
      attemptNumber,
      maxRetries,
      diagnosis,
      repairAttemptId,
      codeChangeId,
      commitSha: commit.commitSha,
      branchName,
      prNumber,
      prUrl,
      findings: [...safety.findings, ...depFindings, ...guardEval.findings],
      failureOrigin,
      failureRootCause: rootCause,
      repairHypothesis: hypothesisPlan.selected,
      verificationPlan,
      provider: providerName,
      model: modelName,
    };
  } finally {
    await lockHeartbeat.stop();
    await releaseProposalLock(env.DB, ownerId, proposalId, leaseOwner);
  }
}

export async function learnFromProposalOutcome(
  env: Env,
  ownerId: string,
  proposalId: string,
  params: {
    recordType: "success" | "failure" | "lesson" | "root_cause";
    title: string;
    summary: string;
    tags?: string[];
  }
): Promise<string> {
  const proposal = await getProposalById(env.DB, ownerId, proposalId);
  const id = await insertLearningRecord(env.DB, {
    ownerId,
    proposalId,
    recordType: params.recordType,
    title: params.title,
    summary: sanitizeSecretText(params.summary, extraSecretsFromEnv(env)),
    tags: params.tags ?? [proposal?.category ?? "general", params.recordType],
    confidence: params.recordType === "success" ? 0.9 : 0.75,
  });
  await insertKnowledgeRecord(env.DB, {
    ownerId,
    layer: params.recordType === "success" ? "episodic" : "procedural",
    title: params.title.slice(0, 180),
    contentSummary: sanitizeSecretText(params.summary.slice(0, 600), extraSecretsFromEnv(env)),
  });
  await appendAuditEvent(env.DB, {
    ownerId,
    eventType: "learning_recorded",
    actor: "engine",
    entityType: "learning_record",
    entityId: id,
    summary: `Recorded ${params.recordType} lesson: ${params.title}.`,
  });
  return id;
}
