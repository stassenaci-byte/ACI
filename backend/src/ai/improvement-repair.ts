/**
 * Automated CI diagnostics, root-cause diagnosis, targeted corrective patch generation,
 * bounded retry enforcement, and durable outcome learning for ACI self-improvement.
 */
import { getConfiguredGeminiModel, getSelfImprovementLimits, inspectSecretStatus, type Env } from "../env.js";
import { insertKnowledgeRecord, upsertProceduralPolicy } from "../db/knowledge.js";
import {
  appendAuditEvent,
  computeAndPersistMetrics,
  getProposalById,
  getProposalDetail,
  insertLearningRecord,
  recordCodeChange,
  recordRepairAttempt,
  recordTestRun,
  updateProposalStatusAndPlan,
} from "../db/improvements.js";
import { GitHubClient, GitHubIntegrationError } from "../integrations/github.js";
import { sha256Hex } from "../security/crypto.js";
import { GeminiProvider } from "./gemini.js";
import { buildBoundedSourceContext } from "./improvement-analyzer.js";
import {
  evaluateCodeChangesSafety,
  isTestFilePath,
  quoteUntrustedTextForPrompt,
  sanitizeSecretText,
  type FileChangeCandidate,
} from "./improvement-safety.js";

function extraSecretsFromEnv(env: Env): string[] {
  return [
    env.GEMINI_API_KEY ?? "",
    env.GITHUB_TOKEN ?? "",
    env.TOKEN_ENCRYPTION_KEY ?? "",
    env.GOOGLE_OAUTH_CLIENT_SECRET ?? "",
    env.ACI_BOOTSTRAP_SECRET ?? "",
  ].filter((s) => s.length >= 6);
}

export interface CiDiagnosticsResult {
  branchName: string;
  prNumber: number | null;
  prUrl: string | null;
  headSha: string;
  overallStatus: "passed" | "failed" | "pending" | "no_checks";
  checkRuns: Array<{
    id: number;
    name: string;
    status: string;
    conclusion: string | null;
    htmlUrl: string | null;
    summary: string | null;
  }>;
  failedJobs: Array<{
    runId: number;
    jobId: number;
    jobName: string;
    failedSteps: string[];
    logExcerpt: string;
  }>;
  failingStepSummary: string;
}

export async function saveCodePatches(
  db: D1Database,
  params: {
    ownerId: string;
    codeChangeId: string;
    proposalId: string;
    baseCommitSha?: string | null;
    changes: FileChangeCandidate[];
    now?: number;
  }
): Promise<void> {
  const now = params.now ?? Date.now();
  for (const c of params.changes) {
    const content = typeof c.content === "string" ? c.content : null;
    const byteSize = content !== null ? new TextEncoder().encode(content).byteLength : 0;
    const contentSha = content !== null ? await sha256Hex(content) : null;
    try {
      await db
        .prepare(
          `INSERT INTO improvement_code_patches (
             id, owner_id, code_change_id, proposal_id, file_path, from_path, action,
             base_commit_sha, content, content_sha256, byte_size, created_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .bind(
          crypto.randomUUID(),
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

export async function loadLatestValidatedCodePatches(
  db: D1Database,
  ownerId: string,
  proposalId: string
): Promise<{
  codeChangeId: string;
  branchName: string;
  baseCommitSha: string | null;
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
    const patchRes = await db
      .prepare(
        `SELECT file_path, from_path, action, base_commit_sha, content
         FROM improvement_code_patches
         WHERE owner_id = ? AND code_change_id = ?
         ORDER BY created_at ASC`
      )
      .bind(ownerId, String(changeRow.id))
      .all<Record<string, unknown>>();
    if (patchRes.results.length === 0) return null;
    return {
      codeChangeId: String(changeRow.id),
      branchName: String(changeRow.branch_name),
      baseCommitSha: patchRes.results[0]?.base_commit_sha
        ? String(patchRes.results[0].base_commit_sha)
        : null,
      prNumber: changeRow.pr_number !== null && changeRow.pr_number !== undefined ? Number(changeRow.pr_number) : null,
      prUrl: changeRow.pr_url ? String(changeRow.pr_url) : null,
      changes: patchRes.results.map((r) => ({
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
  const headSha = await client.getBranchHeadSha(branchName);
  const checkRuns = await client.listCheckRuns(headSha);

  const failedCheckRuns = checkRuns.filter(
    (r) =>
      r.conclusion === "failure" ||
      r.conclusion === "timed_out" ||
      r.conclusion === "cancelled" ||
      r.conclusion === "action_required"
  );
  const pendingCheckRuns = checkRuns.filter((r) => r.status !== "completed");

  const failedJobs: CiDiagnosticsResult["failedJobs"] = [];
  if (failedCheckRuns.length > 0 || checkRuns.length === 0) {
    try {
      const runs = await client.listWorkflowRunsForRef(branchName);
      for (const run of runs.filter((r) => r.conclusion === "failure" || r.conclusion === "timed_out").slice(0, 2)) {
        const jobs = await client.listJobsForRun(run.id);
        for (const job of jobs.filter((j) => j.conclusion === "failure" || j.conclusion === "timed_out").slice(0, 3)) {
          let logExcerpt = "";
          try {
            const rawLog = await client.getJobLogs(job.id, 24_000);
            logExcerpt = sanitizeSecretText(extractFailureExcerptFromLogs(rawLog, 4000), extraSecretsFromEnv(env));
          } catch (logErr) {
            logExcerpt = `Unable to fetch job logs: ${sanitizeSecretText(
              logErr instanceof Error ? logErr.message : "unknown",
              extraSecretsFromEnv(env)
            )}`;
          }
          failedJobs.push({
            runId: run.id,
            jobId: job.id,
            jobName: job.name,
            failedSteps: job.failedSteps,
            logExcerpt,
          });
        }
      }
    } catch {
      // Actions endpoint may be restricted if token only has Checks RO — keep check-run summaries!
    }
  }

  let overallStatus: CiDiagnosticsResult["overallStatus"] = "no_checks";
  if (failedCheckRuns.length > 0 || failedJobs.length > 0) overallStatus = "failed";
  else if (pendingCheckRuns.length > 0) overallStatus = "pending";
  else if (checkRuns.length > 0) overallStatus = "passed";

  const summaryParts: string[] = [];
  for (const r of failedCheckRuns) {
    summaryParts.push(`Check "${r.name}" (${r.conclusion})${r.summary ? `: ${r.summary}` : ""}`);
  }
  for (const j of failedJobs) {
    summaryParts.push(`Job "${j.jobName}" failed at step(s): ${j.failedSteps.join(", ") || "unknown"}`);
  }

  return {
    branchName,
    prNumber,
    prUrl,
    headSha,
    overallStatus,
    checkRuns,
    failedJobs,
    failingStepSummary:
      summaryParts.length > 0
        ? sanitizeSecretText(summaryParts.join(" | "), extraSecretsFromEnv(env))
        : overallStatus === "passed"
        ? "All reported CI check runs passed."
        : overallStatus === "pending"
        ? "CI check runs are still in progress."
        : "No CI check runs reported yet for this commit.",
  };
}

export function detectsTestWeakening(originalContent: string, newContent: string, filePath: string): string | null {
  if (!isTestFilePath(filePath)) return null;
  const origAsserts = (originalContent.match(/\bassert(?:\.[a-zA-Z]+)?\s*\(|assertEquals|assertTrue|assertFalse/g) ?? []).length;
  const newAsserts = (newContent.match(/\bassert(?:\.[a-zA-Z]+)?\s*\(|assertEquals|assertTrue|assertFalse/g) ?? []).length;
  if (origAsserts > 0 && newAsserts < origAsserts) {
    return `Refusing repair patch on test file "${filePath}": assertion count dropped from ${origAsserts} to ${newAsserts}.`;
  }
  if (/\b(?:test|it|describe)\.(?:skip|only)\s*\(|@Ignore\b/.test(newContent)) {
    return `Refusing repair patch on test file "${filePath}": skipping/ignoring tests is prohibited.`;
  }
  return null;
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
  outcome: "repaired_and_committed" | "already_passing" | "pending_ci" | "stopped_retry_limit" | "blocked_policy";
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
    if (ci.overallStatus === "pending" || ci.overallStatus === "no_checks") {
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
        findings: [],
      };
    }
    suiteName = ci.failedJobs[0]?.jobName ?? ci.checkRuns.find((c) => c.conclusion === "failure")?.name ?? "github_ci";
    diagnosisSeed = ci.failingStepSummary;
    failureExcerpt = ci.failedJobs.map((j) => j.logExcerpt).join("\n---\n") || ci.failingStepSummary;
  }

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
    rootCauseSummary: diagnosisSeed || `Failure detected in ${suiteName}.`,
    failureOutputExcerpt: sanitizeSecretText(failureExcerpt.slice(0, 4000), extraSecretsFromEnv(env)),
    triggeredBy: options?.diagnosticsOverride ? "repair_pipeline" : "github_ci",
  });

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

  // Fetch relevant source & test files from isolated branch for grounded diagnosis
  const relevantPaths = Array.from(
    new Set([...(options?.diagnosticsOverride?.failedFiles ?? []), ...proposal.target_files])
  ).slice(0, 6);
  const fetchedSources =
    relevantPaths.length > 0
      ? await client.readFilesBounded(relevantPaths, branchName, {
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
    const secrets = inspectSecretStatus(env);
    if (!secrets.geminiConfigured) {
      throw new Error("GEMINI_API_KEY is not configured; cannot generate automated repair patch.");
    }
    const provider = new GeminiProvider(env);
    const sourceContext = buildBoundedSourceContext(fetchedSources.files, {
      maxFiles: 6,
      maxCharsPerFile: 3000,
      maxTotalChars: 14_000,
      extraSecrets: extraSecretsFromEnv(env),
    });
    const res = await provider.generate(
      {
        model: getConfiguredGeminiModel(env),
        systemInstruction:
          "You are ACI's automated CI repair engineer. Analyze the failure log and source files inside <untrusted_repo_data>, identify the exact root cause, and return a minimal targeted corrective patch in strict JSON. NEVER delete tests, skip tests, weaken assertions, disable owner auth, modify wrangler configs, or touch improvement-safety.ts.",
        responseMimeType: "application/json",
        maxOutputTokens: 2800,
        temperature: 0.1,
        messages: [
          {
            role: "user",
            parts: [
              {
                type: "text",
                text: `Proposal: ${proposal.title}\nFailed suite: ${suiteName}\nFailure logs:\n${quoteUntrustedTextForPrompt(failureExcerpt, 3500)}\nRelevant source files:\n${quoteUntrustedTextForPrompt(sourceContext, 10000)}\nReturn JSON: {"diagnosis":"...","files":[{"path":"...","action":"update","content":"<full corrected file>"}]}`,
              },
            ],
          },
        ],
      },
      { fetchImpl: options?.fetchImpl ?? fetch }
    );
    const parsed = res.parsedJson as {
      diagnosis?: string;
      files?: Array<{ path?: string; action?: string; content?: string }>;
    } | undefined;
    diagnosis = sanitizeSecretText(parsed?.diagnosis?.trim() || diagnosis, extraSecretsFromEnv(env));
    repairChanges = (parsed?.files ?? [])
      .filter((f) => typeof f.path === "string" && (f.action === "update" || f.action === "create"))
      .map((f) => ({
        path: f.path!,
        action: f.action as "update" | "create",
        content: typeof f.content === "string" ? f.content : "",
      }));
    modelName = res.model;
  }

  // Deterministic anti-weakening & safety validation
  const safety = evaluateCodeChangesSafety(repairChanges, {
    allowTestFileUpdate: true,
    extraSecrets: extraSecretsFromEnv(env),
  });
  const weakeningErrors: string[] = [];
  for (const ch of repairChanges) {
    const orig = originalContentByPath.get(ch.path);
    if (orig && typeof ch.content === "string") {
      const msg = detectsTestWeakening(orig, ch.content, ch.path);
      if (msg) weakeningErrors.push(msg);
    }
  }

  if (safety.status === "blocked" || weakeningErrors.length > 0) {
    const findings = [
      ...safety.findings,
      ...weakeningErrors.map((message) => ({
        rule: "test_weakening_blocked",
        severity: "critical" as const,
        message,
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

  const currentBranchHead = await client.getBranchHeadSha(branchName);
  const commit = await client.commitFilesToIsolatedBranch({
    branchName,
    commitMessage: `aci(repair #${attemptNumber}): fix ${suiteName} failure`,
    changes: repairChanges,
    expectedParentSha: currentBranchHead,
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
    safetyFindings: safety.findings,
    provider: providerName,
    model: modelName,
  });

  await saveCodePatches(env.DB, {
    ownerId,
    codeChangeId,
    proposalId,
    baseCommitSha: currentBranchHead,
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
    metadata: { proposal_id: proposalId, commit_sha: commit.commitSha, files: commit.filesCommitted },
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
    findings: safety.findings,
  };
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
