import assert from "node:assert/strict";
import test from "node:test";
import { classifySchedulerPhaseOutcome, handleWorkerRequest } from "../src/index.js";
import {
  classifyCheckConclusion,
  diagnoseAndRepairProposalFromCi,
  fetchCiFailureDiagnostics,
  saveCodePatches,
} from "../src/ai/improvement-repair.js";
import {
  analyzeRepositoryAndDiscover,
  generateAndValidateCodeChange,
  runMissionSchedulerStep,
  submitProposalPullRequest,
} from "../src/ai/improvement-engine.js";
import {
  evaluatePatchForTestWeakening,
  stripCommentsPreservingStrings,
} from "../src/ai/improvement-test-guard.js";
import { loadFileCacheMap } from "../src/ai/improvement-analyzer.js";
import {
  acquireProposalLock,
  createMission,
  enqueueImprovementTask,
  recoverExpiredTaskLeases,
  recordCodeChange,
  releaseProposalLock,
  startProposalLockHeartbeat,
  upsertProposalDeduplicated,
} from "../src/db/improvements.js";
import { GitHubClient, GitHubIntegrationError } from "../src/integrations/github.js";
import { createTestEnv } from "./helpers/sqliteD1.js";

test("proposal lock heartbeat renews only its live owner and stops promptly", async () => {
  const { env, db } = makeGitHubBaseEnv();
  const { ownerId } = await bootstrapOwner(env);
  const proposal = await upsertProposalDeduplicated(env.DB, {
    ownerId,
    title: "Proposal lock heartbeat",
    category: "reliability",
    severity: "low",
    problemDescription: "Exercise proposal lock renewal.",
    proposedSolution: "Keep long-running operations serialized.",
    expectedBenefits: "Prevent concurrent repair/submit operations.",
    riskLevel: "low",
    riskAssessment: "Low risk.",
    effortEstimate: "XS",
    acceptanceCriteria: "Lock stays owned until release.",
    verificationMethod: "Unit test",
    priorityScore: 50,
    impactScore: 50,
    targetFiles: ["backend/src/example.ts"],
  });
  const proposalId = proposal.proposal.id;
  const now = Date.now();
  assert.equal(await acquireProposalLock(env.DB, {
    ownerId, proposalId, leaseOwner: "worker-one", operation: "test", ttlMs: 5_000, now,
  }), true);

  const heartbeat = startProposalLockHeartbeat(env.DB, ownerId, proposalId, "worker-one", 5_000, 1);
  await new Promise((resolve) => setTimeout(resolve, 15));
  await heartbeat.stop();
  const renewed = db.raw.prepare(
    "SELECT lease_owner, locked_until FROM improvement_proposal_locks WHERE owner_id = ? AND proposal_id = ?"
  ).get(ownerId, proposalId) as { lease_owner: string; locked_until: number };
  assert.equal(renewed.lease_owner, "worker-one");
  assert.ok(renewed.locked_until > now + 5_000, "heartbeat must extend the lock expiry");

  const stopped = startProposalLockHeartbeat(env.DB, ownerId, proposalId, "worker-one", 5_000, 60_000);
  await Promise.race([
    stopped.stop(),
    new Promise((_, reject) => setTimeout(() => reject(new Error("Proposal lock heartbeat stop hung.")), 100)),
  ]);

  await db.raw.prepare(
    "UPDATE improvement_proposal_locks SET locked_until = ? WHERE owner_id = ? AND proposal_id = ?"
  ).run(Date.now() - 1, ownerId, proposalId);
  assert.equal(await acquireProposalLock(env.DB, {
    ownerId, proposalId, leaseOwner: "worker-two", operation: "test-reclaim", ttlMs: 5_000,
  }), true);
  const staleHeartbeat = startProposalLockHeartbeat(env.DB, ownerId, proposalId, "worker-one", 5_000, 1);
  await new Promise((resolve) => setTimeout(resolve, 15));
  await staleHeartbeat.stop();
  const reclaimed = db.raw.prepare(
    "SELECT lease_owner FROM improvement_proposal_locks WHERE owner_id = ? AND proposal_id = ?"
  ).get(ownerId, proposalId) as { lease_owner: string };
  assert.equal(reclaimed.lease_owner, "worker-two", "stale heartbeat must not renew or replace a reclaimed lock");
  await releaseProposalLock(env.DB, ownerId, proposalId, "worker-two");
});

test("expired improvement-task recovery finalizes exhausted missions and preserves retryable missions", async () => {
  const { env, db } = makeGitHubBaseEnv();
  const { ownerId } = await bootstrapOwner(env);
  const proposal = await upsertProposalDeduplicated(env.DB, {
    ownerId,
    title: "Stale task recovery lifecycle",
    category: "reliability",
    severity: "low",
    problemDescription: "Exercise expired improvement task recovery.",
    proposedSolution: "Recover from durable task checkpoints.",
    expectedBenefits: "No mission remains active after all work is exhausted.",
    riskLevel: "low",
    riskAssessment: "Low risk.",
    effortEstimate: "S",
    acceptanceCriteria: "Retryable work is rescheduled; exhausted missions terminate.",
    verificationMethod: "Database state assertions",
    priorityScore: 50,
    impactScore: 50,
    targetFiles: ["backend/src/example.ts"],
  });

  const exhaustedMission = await createMission(env.DB, {
    ownerId,
    title: "Exhausted stale mission",
    objective: "Must transition to failed after final lease expires.",
  });
  const exhaustedTask = await enqueueImprovementTask(env.DB, {
    ownerId,
    missionId: exhaustedMission.id,
    proposalId: proposal.proposal.id,
    taskType: "plan",
    priority: 50,
    targetFiles: proposal.proposal.target_files,
    maxAttempts: 1,
  });
  const dependentTask = await enqueueImprovementTask(env.DB, {
    ownerId,
    missionId: exhaustedMission.id,
    proposalId: proposal.proposal.id,
    taskType: "generate_code",
    priority: 40,
    targetFiles: proposal.proposal.target_files,
    dependsOn: [exhaustedTask.id],
    maxAttempts: 3,
  });
  const now = Date.now();
  await db.raw.prepare(
    `UPDATE improvement_tasks
     SET status = 'running', attempt_count = 1, lease_owner = 'dead-worker',
         locked_until = ?, updated_at = ?
     WHERE id = ? AND owner_id = ?`
  ).run(now - 1, now - 10_000, exhaustedTask.id, ownerId);
  await db.raw.prepare(
    "UPDATE improvement_missions SET active_task_count = 1 WHERE id = ? AND owner_id = ?"
  ).run(exhaustedMission.id, ownerId);

  const retryMission = await createMission(env.DB, {
    ownerId,
    title: "Retryable stale mission",
    objective: "Must stay active while a bounded retry is pending.",
  });
  const retryTask = await enqueueImprovementTask(env.DB, {
    ownerId,
    missionId: retryMission.id,
    proposalId: proposal.proposal.id,
    taskType: "analyze",
    priority: 40,
    targetFiles: proposal.proposal.target_files,
    maxAttempts: 3,
  });
  await db.raw.prepare(
    `UPDATE improvement_tasks
     SET status = 'running', attempt_count = 1, lease_owner = 'retry-worker',
         locked_until = ?, updated_at = ?
     WHERE id = ? AND owner_id = ?`
  ).run(now - 1, now - 10_000, retryTask.id, ownerId);
  await db.raw.prepare(
    "UPDATE improvement_missions SET active_task_count = 1 WHERE id = ? AND owner_id = ?"
  ).run(retryMission.id, ownerId);

  const recovered = await recoverExpiredTaskLeases(env.DB, ownerId, now);
  assert.equal(recovered, 2);

  const exhausted = db.raw.prepare(
    "SELECT status, next_retry_at, lease_owner, locked_until FROM improvement_tasks WHERE id = ?"
  ).get(exhaustedTask.id) as { status: string; next_retry_at: number | null; lease_owner: string | null; locked_until: number | null };
  assert.equal(exhausted.status, "failed_exhausted");
  assert.equal(exhausted.next_retry_at, null, "exhausted work must not advertise a retry time");
  assert.equal(exhausted.lease_owner, null);
  assert.equal(exhausted.locked_until, null);
  const dependent = db.raw.prepare(
    "SELECT status, next_retry_at, last_error FROM improvement_tasks WHERE id = ?"
  ).get(dependentTask.id) as { status: string; next_retry_at: number | null; last_error: string | null };
  assert.equal(dependent.status, "failed_exhausted", "queued descendants of an exhausted prerequisite must not remain stuck");
  assert.equal(dependent.next_retry_at, null);
  assert.match(dependent.last_error ?? "", /dependency task exhausted/i);
  const failedMission = db.raw.prepare(
    "SELECT status, active_task_count FROM improvement_missions WHERE id = ?"
  ).get(exhaustedMission.id) as { status: string; active_task_count: number };
  assert.equal(failedMission.status, "failed", "mission must not remain active after all tasks exhaust");
  assert.equal(failedMission.active_task_count, 0);

  const retryable = db.raw.prepare(
    "SELECT status, next_retry_at, lease_owner, locked_until FROM improvement_tasks WHERE id = ?"
  ).get(retryTask.id) as { status: string; next_retry_at: number | null; lease_owner: string | null; locked_until: number | null };
  assert.equal(retryable.status, "retry_scheduled");
  assert.equal(retryable.next_retry_at, now);
  assert.equal(retryable.lease_owner, null);
  assert.equal(retryable.locked_until, null);
  const activeMission = db.raw.prepare(
    "SELECT status, active_task_count FROM improvement_missions WHERE id = ?"
  ).get(retryMission.id) as { status: string; active_task_count: number };
  assert.equal(activeMission.status, "active");
  assert.equal(activeMission.active_task_count, 0);
});

test("scheduler reports retry, recovery, approval, and exhausted work without false success", () => {
  assert.equal(classifySchedulerPhaseOutcome({ status: "idle" }), "idle");
  assert.equal(classifySchedulerPhaseOutcome({ status: "awaiting_approval" }), "attention");
  assert.equal(classifySchedulerPhaseOutcome({ status: "deferred_conflict" }), "attention");
  assert.equal(classifySchedulerPhaseOutcome({ status: "retry_scheduled" }), "attention");
  assert.equal(classifySchedulerPhaseOutcome({ status: "failed_exhausted" }), "failed");
  assert.equal(classifySchedulerPhaseOutcome({ failed_count: 1 }), "failed");
  assert.equal(classifySchedulerPhaseOutcome({ recovered_stale_leases: 2 }), "attention");
  assert.equal(classifySchedulerPhaseOutcome({ retry_scheduled_count: 3 }), "attention");
  assert.equal(classifySchedulerPhaseOutcome({ completed_count: 4, failed_count: 0 }), "completed");
});

const FAKE_GH_TOKEN = "ghp_hardeningMockToken111111111111111111111";
const FAKE_GEMINI_KEY = "AIzaSyHardeningMockGeminiKey22222222222222";

async function bootstrapOwner(env: ReturnType<typeof createTestEnv>["env"]): Promise<{
  token: string;
  ownerId: string;
}> {
  const res = await handleWorkerRequest(
    new Request("https://aci-test.workers.dev/v1/owner/bootstrap", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "hardening-owner@aci.local",
        display_name: "Hardening Owner",
        password: "VeryStrongPassword!1234",
        bootstrap_secret: env.ACI_BOOTSTRAP_SECRET,
      }),
    }),
    env
  );
  assert.equal(res.status, 201);
  const body = (await res.json()) as { session_token: string; owner: { id: string } };
  return { token: body.session_token, ownerId: body.owner.id };
}

function makeGitHubBaseEnv(overrides?: Record<string, string>) {
  return createTestEnv({
    GITHUB_TOKEN: FAKE_GH_TOKEN,
    GITHUB_REPO: "stassenaci-byte/ACI-hardening",
    GITHUB_BASE_BRANCH: "main",
    GEMINI_API_KEY: FAKE_GEMINI_KEY,
    GEMINI_MODEL: "gemini-3.5-flash-lite",
    GEMINI_ALLOWED_MODELS: "gemini-3.5-flash-lite",
    SELF_IMPROVEMENT_MAX_RETRIES: "2",
    ...overrides,
  });
}

test("GitHub recovery lookups find an exact ACI commit marker and reuse the matching open PR", async () => {
  const { env } = makeGitHubBaseEnv();
  const requests: string[] = [];
  const fetchImpl: typeof fetch = async (input) => {
    const url = new URL(String(input));
    requests.push(`${url.pathname}${url.search}`);
    if (url.pathname.endsWith("/commits")) {
      return new Response(JSON.stringify([
        { sha: "recovered-commit", commit: { message: "aci(improve): recovery\n\nACI-Operation: digest-123" }, parents: [{ sha: "original-parent-sha" }] },
        { sha: "unrelated-commit", commit: { message: "ACI-Operation: different-digest" } },
      ]), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    if (url.pathname.endsWith("/pulls")) {
      return new Response(JSON.stringify([
        {
          number: 27,
          html_url: "https://github.com/stassenaci-byte/ACI-hardening/pull/27",
          state: "open",
          title: "Recovered PR",
          draft: true,
          head: { ref: "aci-improve/recovery" },
          base: { ref: "main" },
        },
      ]), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    if (url.pathname.endsWith("/git/trees/source-sha")) {
      return new Response(JSON.stringify({
        tree: [{ path: "backend/src/example.ts", type: "blob", sha: "blob-sha", size: 12 }],
        truncated: false,
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    return new Response("Not Found", { status: 404 });
  };
  const client = new GitHubClient(env, fetchImpl);
  const commit = await client.findCommitByMessageMarker("aci-improve/recovery", "ACI-Operation: digest-123");
  assert.deepEqual(commit, {
    sha: "recovered-commit",
    message: "aci(improve): recovery\n\nACI-Operation: digest-123",
    parentSha: "original-parent-sha",
  });
  const pr = await client.findPullRequestForBranch("aci-improve/recovery");
  assert.equal(pr?.number, 27);
  assert.equal(pr?.headBranch, "aci-improve/recovery");
  assert.equal(pr?.baseBranch, "main");
  const tree = await client.getRepoTreeAtCommit("source-sha", "aci-improve/recovery");
  assert.equal(tree.commitSha, "source-sha");
  assert.equal(tree.entries[0]?.path, "backend/src/example.ts");
  assert.equal(tree.truncated, false);
  assert.ok(requests.some((request) => request.includes("/commits?sha=aci-improve%2Frecovery")));
  assert.ok(requests.some((request) => request.includes("/pulls?state=all")));

  const closedClient = new GitHubClient(env, async () => new Response(JSON.stringify([
    {
      number: 28,
      html_url: "https://github.com/stassenaci-byte/ACI-hardening/pull/28",
      state: "closed",
      title: "Previously closed PR",
      draft: false,
      head: { ref: "aci-improve/recovery" },
      base: { ref: "main" },
    },
  ]), { status: 200, headers: { "Content-Type": "application/json" } }));
  const closedPr = await closedClient.findPullRequestForBranch("aci-improve/recovery");
  assert.equal(closedPr?.state, "closed", "recovery must detect intentionally closed PRs rather than opening duplicates");
});

// ---------------------------------------------------------------------------
// 1. CI VERIFICATION FAIL-CLOSED TESTS
// ---------------------------------------------------------------------------

test("classifyCheckConclusion strictly fails closed for every non-success state", () => {
  assert.equal(classifyCheckConclusion("completed", "success"), "passed");
  assert.equal(classifyCheckConclusion("completed", "failure"), "failed");
  assert.equal(classifyCheckConclusion("completed", "timed_out"), "failed");
  assert.equal(classifyCheckConclusion("completed", "startup_failure"), "failed");
  assert.equal(classifyCheckConclusion("completed", "cancelled"), "blocked");
  assert.equal(classifyCheckConclusion("completed", "action_required"), "blocked");
  assert.equal(classifyCheckConclusion("completed", "stale"), "blocked");
  assert.equal(classifyCheckConclusion("completed", "skipped"), "skipped");
  assert.equal(classifyCheckConclusion("completed", "neutral"), "neutral");
  assert.equal(classifyCheckConclusion("completed", null), "indeterminate");
  assert.equal(classifyCheckConclusion("completed", ""), "indeterminate");
  assert.equal(classifyCheckConclusion("completed", "mystery_state"), "indeterminate");
  assert.equal(classifyCheckConclusion("in_progress", "success"), "pending");
  assert.equal(classifyCheckConclusion("queued", null), "pending");
  assert.equal(classifyCheckConclusion("", "success"), "indeterminate");
});

test("fetchCiFailureDiagnostics never marks skipped, neutral, null, unknown, missing-required, incomplete, or API-error CI as passed", async () => {
  const scenarios: Array<{
    name: string;
    checkRuns: Array<{ id: number; name: string; status: string; conclusion: string | null }>;
    requiredContexts?: string[];
    totalCountOverride?: number;
    workflowRunsError?: boolean;
    workflowRunsForbidden?: boolean;
    workflowRunsRateLimited?: boolean;
    branchHeadForbidden?: boolean;
    pullRequestForbidden?: boolean;
    jobLogsForbidden?: boolean;
    checkRunsForbidden?: boolean;
    jobsForbidden?: boolean;
    requiredChecksForbidden?: boolean;
    jobs?: Array<{ id: number; name: string; status: string; conclusion: string | null }>;
    prState?: string;
    changedFiles?: string[];
    expectedStatus: string;
  }> = [
    {
      name: "all explicit success",
      checkRuns: [{ id: 1, name: "unit", status: "completed", conclusion: "success" }],
      requiredContexts: ["unit"],
      expectedStatus: "passed",
    },
    {
      name: "skipped check",
      checkRuns: [
        { id: 1, name: "unit", status: "completed", conclusion: "success" },
        { id: 2, name: "e2e", status: "completed", conclusion: "skipped" },
      ],
      expectedStatus: "skipped",
    },
    {
      name: "neutral check",
      checkRuns: [{ id: 1, name: "lint", status: "completed", conclusion: "neutral" }],
      expectedStatus: "neutral",
    },
    {
      name: "null conclusion on completed check",
      checkRuns: [{ id: 1, name: "build", status: "completed", conclusion: null }],
      expectedStatus: "indeterminate",
    },
    {
      name: "unknown conclusion",
      checkRuns: [{ id: 1, name: "build", status: "completed", conclusion: "something_new" }],
      expectedStatus: "indeterminate",
    },
    {
      name: "cancelled check",
      checkRuns: [{ id: 1, name: "build", status: "completed", conclusion: "cancelled" }],
      expectedStatus: "blocked",
    },
    {
      name: "stale check",
      checkRuns: [{ id: 1, name: "build", status: "completed", conclusion: "stale" }],
      expectedStatus: "blocked",
    },
    {
      name: "action_required check",
      checkRuns: [{ id: 1, name: "sec", status: "completed", conclusion: "action_required" }],
      expectedStatus: "blocked",
    },
    {
      name: "startup_failure check",
      checkRuns: [{ id: 1, name: "ci", status: "completed", conclusion: "startup_failure" }],
      expectedStatus: "failed",
    },
    {
      name: "empty check runs",
      checkRuns: [],
      expectedStatus: "missing",
    },
    {
      name: "missing required status check",
      checkRuns: [{ id: 1, name: "lint", status: "completed", conclusion: "success" }],
      requiredContexts: ["lint", "security-scan"],
      expectedStatus: "missing",
    },
    {
      name: "incomplete pagination",
      checkRuns: [{ id: 1, name: "unit", status: "completed", conclusion: "success" }],
      totalCountOverride: 250,
      expectedStatus: "indeterminate",
    },
    {
      name: "workflow API error prevents false pass",
      checkRuns: [{ id: 1, name: "unit", status: "completed", conclusion: "success" }],
      workflowRunsError: true,
      expectedStatus: "indeterminate",
    },
    {
      name: "workflow permission denial explains missing GitHub token permissions",
      checkRuns: [{ id: 1, name: "unit", status: "completed", conclusion: "success" }],
      workflowRunsForbidden: true,
      expectedStatus: "indeterminate",
    },
    {
      name: "check-run permission denial is diagnosed and never triggers code repair",
      checkRuns: [],
      checkRunsForbidden: true,
      expectedStatus: "indeterminate",
    },
    {
      name: "failed CI with unreadable job logs pauses repair and identifies Actions: Read",
      checkRuns: [{ id: 1, name: "unit", status: "completed", conclusion: "failure" }],
      jobs: [{ id: 10, name: "backend", status: "completed", conclusion: "failure" }],
      jobLogsForbidden: true,
      expectedStatus: "indeterminate",
    },
    {
      name: "branch-head permission denial identifies Contents: Read and prevents verification",
      checkRuns: [{ id: 1, name: "unit", status: "completed", conclusion: "success" }],
      branchHeadForbidden: true,
      expectedStatus: "indeterminate",
    },
    {
      name: "pull-request permission denial identifies Pull requests: Read",
      checkRuns: [{ id: 1, name: "unit", status: "completed", conclusion: "success" }],
      pullRequestForbidden: true,
      expectedStatus: "indeterminate",
    },
    {
      name: "HTTP 429 rate limit is classified as a transient GitHub read failure",
      checkRuns: [{ id: 1, name: "unit", status: "completed", conclusion: "success" }],
      workflowRunsRateLimited: true,
      expectedStatus: "indeterminate",
    },
    {
      name: "branch-protection permission denial identifies Administration: Read",
      checkRuns: [{ id: 1, name: "unit", status: "completed", conclusion: "success" }],
      requiredChecksForbidden: true,
      expectedStatus: "indeterminate",
    },
    {
      name: "workflow-job permission denial is diagnosed and never triggers code repair",
      checkRuns: [{ id: 1, name: "unit", status: "completed", conclusion: "success" }],
      jobsForbidden: true,
      expectedStatus: "indeterminate",
    },
    {
      name: "green check run but cancelled workflow job",
      checkRuns: [{ id: 1, name: "unit", status: "completed", conclusion: "success" }],
      jobs: [
        { id: 10, name: "backend", status: "completed", conclusion: "success" },
        { id: 11, name: "android", status: "completed", conclusion: "cancelled" },
      ],
      expectedStatus: "blocked",
    },
    {
      name: "closed pull request cannot pass despite green CI",
      checkRuns: [{ id: 1, name: "unit", status: "completed", conclusion: "success" }],
      prState: "closed",
      expectedStatus: "blocked",
    },
    {
      name: "empty pull request cannot pass despite green CI",
      checkRuns: [{ id: 1, name: "unit", status: "completed", conclusion: "success" }],
      changedFiles: [],
      expectedStatus: "blocked",
    },
    {
      name: "green check run but skipped workflow job",
      checkRuns: [{ id: 1, name: "unit", status: "completed", conclusion: "success" }],
      jobs: [
        { id: 10, name: "backend", status: "completed", conclusion: "success" },
        { id: 11, name: "android", status: "completed", conclusion: "skipped" },
      ],
      expectedStatus: "skipped",
    },
  ];

  for (const s of scenarios) {
    const { env } = makeGitHubBaseEnv();
    const { ownerId } = await bootstrapOwner(env);
    const { proposal } = await upsertProposalDeduplicated(env.DB, {
      ownerId,
      title: `CI test: ${s.name}`,
      category: "testing",
      severity: "low",
      problemDescription: "Verify fail-closed CI.",
      proposedSolution: "Check status.",
      expectedBenefits: "Honest status.",
      riskLevel: "low",
      riskAssessment: "Low.",
      effortEstimate: "XS",
      acceptanceCriteria: "Strict pass only.",
      verificationMethod: "CI",
      priorityScore: 50,
      impactScore: 50,
      targetFiles: ["backend/src/helper.ts"],
    });
    await recordCodeChange(env.DB, {
      ownerId,
      proposalId: proposal.id,
      branchName: "aci-improve/ci-matrix",
      baseBranch: "main",
      commitSha: "head-sha-abc",
      prNumber: 12,
      prUrl: "https://github.com/stassenaci-byte/ACI-hardening/pull/12",
      diffSummary: "test",
      files: [],
      safetyStatus: "passed",
      safetyFindings: [],
      provider: "github",
    });

    const mockFetch: typeof fetch = async (input) => {
      const parsed = new URL(String(input));
      const path = parsed.pathname.replace(/^\/repos\/[^/]+\/[^/]+/, "");
      if (path.startsWith("/git/ref/heads/")) {
        if (s.branchHeadForbidden) return new Response("Resource not accessible by personal access token", { status: 403 });
        return new Response(JSON.stringify({ object: { sha: "head-sha-abc" } }), { status: 200 });
      }
      if (path === "/pulls/12") {
        if (s.pullRequestForbidden) return new Response("Resource not accessible by personal access token", { status: 403 });
        return new Response(JSON.stringify({
          number: 12, html_url: "https://github.com/stassenaci-byte/ACI-hardening/pull/12",
          state: s.prState ?? "open", title: "CI fixture", draft: true,
          head: { ref: "aci-improve/ci-matrix", sha: "head-sha-abc" },
          base: { ref: "main", sha: "base-sha-abc" },
        }), { status: 200 });
      }
      if (path.startsWith("/pulls/12/files")) {
        return new Response(JSON.stringify((s.changedFiles ?? ["backend/src/helper.ts"]).map((filename) => ({ filename }))), { status: 200 });
      }
      if (path.includes("/check-runs")) {
        if (s.checkRunsForbidden) return new Response("Resource not accessible by personal access token", { status: 403 });
        return new Response(
          JSON.stringify({
            total_count: s.totalCountOverride ?? s.checkRuns.length,
            check_runs: s.checkRuns,
          }),
          { status: 200 }
        );
      }
      if (path.includes("/protection/required_status_checks")) {
        if (s.requiredChecksForbidden) return new Response("Resource not accessible by personal access token", { status: 403 });
        if (!s.requiredContexts) return new Response("Not Found", { status: 404 });
        return new Response(JSON.stringify({ contexts: s.requiredContexts }), { status: 200 });
      }
      if (path === "/actions/runs") {
        if (s.workflowRunsForbidden) return new Response("Resource not accessible by personal access token", { status: 403 });
        if (s.workflowRunsRateLimited) return new Response("API rate limit exceeded", { status: 429 });
        if (s.workflowRunsError) return new Response("Internal Server Error", { status: 500 });
        return new Response(
          JSON.stringify({
            total_count: 1,
            workflow_runs: [
              { id: 50, name: "CI", status: "completed", conclusion: "success", head_sha: "head-sha-abc" },
            ],
          }),
          { status: 200 }
        );
      }
      if (path === "/actions/runs/50/jobs") {
        if (s.jobsForbidden) return new Response("Resource not accessible by personal access token", { status: 403 });
        return new Response(
          JSON.stringify({
            total_count: (s.jobs ?? []).length,
            jobs: s.jobs ?? [],
          }),
          { status: 200 }
        );
      }
      if (path.endsWith("/logs")) {
        if (s.jobLogsForbidden) return new Response("Resource not accessible by personal access token", { status: 403 });
        return new Response("job log excerpt", { status: 200 });
      }
      return new Response("Not Found", { status: 404 });
    };

    const result = await fetchCiFailureDiagnostics(env, ownerId, proposal.id, { fetchImpl: mockFetch });
    assert.equal(result.overallStatus, s.expectedStatus, `Scenario "${s.name}" expected ${s.expectedStatus}, got ${result.overallStatus}`);
    if (s.workflowRunsForbidden) {
      assert.ok(result.failingStepSummary.includes("Actions: Read"));
    }
    if (s.workflowRunsRateLimited) {
      assert.ok(result.failingStepSummary.includes("rate-limited"));
      assert.ok(result.failingStepSummary.includes("retry after the rate-limit reset"));
    }
    if (s.branchHeadForbidden) {
      assert.ok(result.failingStepSummary.includes("Contents: Read"));
      assert.ok(result.failingStepSummary.includes("Do not attempt a source-code repair"));
    }
    if (s.pullRequestForbidden) {
      assert.ok(result.failingStepSummary.includes("Pull requests: Read"));
      assert.ok(result.failingStepSummary.includes("Do not attempt a source-code repair"));
    }
    if (s.jobLogsForbidden) {
      assert.ok(result.failingStepSummary.includes("Actions: Read"));
      assert.ok(result.failingStepSummary.includes("Do not attempt a source-code repair"));
    }
    if (s.checkRunsForbidden) {
      assert.ok(result.failingStepSummary.includes("Checks: Read"));
      assert.ok(result.failingStepSummary.includes("Do not attempt a source-code repair"));
    }
    if (s.jobsForbidden) {
      assert.ok(result.failingStepSummary.includes("Actions: Read"));
      assert.ok(result.failingStepSummary.includes("Do not attempt a source-code repair"));
    }
    if (s.requiredChecksForbidden) {
      assert.ok(result.failingStepSummary.includes("Administration: Read"));
      assert.ok(result.failingStepSummary.includes("Do not attempt a source-code repair"));
    }
  }
});

// ---------------------------------------------------------------------------
// 2. REPOSITORY SOURCE CACHE INTEGRITY, PRUNING, ISOLATION & REDACTION
// ---------------------------------------------------------------------------

test("repository cache preserves real source context on warm hit, recovers corrupted entries, prunes deleted files, redacts secrets, and isolates owners/repos", async () => {
  const { env, db } = makeGitHubBaseEnv();
  const { ownerId } = await bootstrapOwner(env);

  let files = new Map<string, { sha: string; content: string }>([
    ["backend/src/alpha.ts", { sha: "sha-a1", content: `// gemini-2.5-flash\nconst tok = "${FAKE_GH_TOKEN}";\nexport const a = 1;\n` }],
    ["backend/src/beta.ts", { sha: "sha-b1", content: "export const b = 2;\n" }],
    ["backend/src/deleted_later.ts", { sha: "sha-d1", content: "export const d = 3;\n" }],
  ]);
  let contentFetches: string[] = [];

  const mockFetch: typeof fetch = async (input) => {
    const parsed = new URL(String(input));
    const path = parsed.pathname.replace(/^\/repos\/[^/]+\/[^/]+/, "");
    if (path === "") {
      return new Response(JSON.stringify({ full_name: "stassenaci-byte/ACI-hardening", default_branch: "main" }), { status: 200 });
    }
    if (path.startsWith("/git/ref/heads/")) {
      return new Response(JSON.stringify({ object: { sha: "tree-commit-1" } }), { status: 200 });
    }
    if (path.startsWith("/git/trees/")) {
      const tree = Array.from(files.entries()).map(([p, v]) => ({
        path: p,
        type: "blob",
        sha: v.sha,
        size: v.content.length,
      }));
      return new Response(JSON.stringify({ tree, truncated: false }), { status: 200 });
    }
    if (path.startsWith("/contents/")) {
      const fp = decodeURIComponent(path.slice("/contents/".length));
      contentFetches.push(fp);
      const entry = files.get(fp);
      if (!entry) return new Response("Not Found", { status: 404 });
      return new Response(
        JSON.stringify({
          path: fp,
          sha: entry.sha,
          encoding: "base64",
          content: Buffer.from(entry.content, "utf8").toString("base64"),
        }),
        { status: 200 }
      );
    }
    return new Response("Not Found", { status: 404 });
  };

  // Cold scan fetches all 3 files and redacts secrets in cached_content
  const scan1 = await analyzeRepositoryAndDiscover(env, ownerId, { fetchImpl: mockFetch });
  assert.equal(scan1.inspectedFiles.length, 3);
  assert.equal(scan1.cachedFiles.length, 0);

  const cachedAlpha = db.raw
    .prepare("SELECT cached_content FROM improvement_file_cache WHERE owner_id = ? AND file_path = ?")
    .get(ownerId, "backend/src/alpha.ts") as { cached_content: string };
  assert.ok(cachedAlpha.cached_content.includes("gemini-2.5-flash"));
  assert.ok(!cachedAlpha.cached_content.includes(FAKE_GH_TOKEN));
  assert.ok(cachedAlpha.cached_content.includes("[REDACTED]"));

  // Warm scan: ZERO re-fetches, YET still detects legacy gemini-2.5-flash from cached source content!
  contentFetches = [];
  const scan2 = await analyzeRepositoryAndDiscover(env, ownerId, { fetchImpl: mockFetch });
  assert.equal(contentFetches.length, 0, "Expected zero redundant GitHub content fetches on warm cache hit");
  assert.equal(scan2.cachedFiles.length, 3);
  assert.ok(scan2.proposalsDeduplicated >= 1, "Expected deterministic detector to re-run on cached real source content");

  // Corrupt cache hash -> must detect corruption & safely re-fetch alpha.ts
  db.raw
    .prepare("UPDATE improvement_file_cache SET cached_content = 'CORRUPTED!' WHERE owner_id = ? AND file_path = ?")
    .run(ownerId, "backend/src/alpha.ts");
  // Delete deleted_later.ts and modify beta.ts SHA
  files.delete("backend/src/deleted_later.ts");
  files.set("backend/src/beta.ts", { sha: "sha-b2", content: "export const b = 999;\n" });

  contentFetches = [];
  const scan3 = await analyzeRepositoryAndDiscover(env, ownerId, { fetchImpl: mockFetch });
  assert.ok(scan3.corruptedCachePaths.includes("backend/src/alpha.ts"));
  assert.ok(scan3.deletedCachePaths.includes("backend/src/deleted_later.ts"));
  assert.ok(contentFetches.includes("backend/src/alpha.ts"));
  assert.ok(contentFetches.includes("backend/src/beta.ts"));
  assert.equal(
    (db.raw
      .prepare("SELECT COUNT(*) AS cnt FROM improvement_file_cache WHERE owner_id = ? AND file_path = ?")
      .get(ownerId, "backend/src/deleted_later.ts") as { cnt: number } | undefined)?.cnt,
    0
  );

  // Owner isolation: querying cache for a different owner_id returns zero entries
  // (respecting the DB-level singleton owner constraint on aci_owners).
  const otherOwnerCache = await loadFileCacheMap(
    env.DB,
    "other-owner-id",
    "stassenaci-byte/ACI-hardening",
    "main"
  );
  assert.equal(otherOwnerCache.size, 0);

  // Branch isolation: scanning a different branch does NOT hit main's cache entries
  const branchEnv = { ...env, GITHUB_BASE_BRANCH: "release-check" };
  contentFetches = [];
  const scanOtherBranch = await analyzeRepositoryAndDiscover(branchEnv, ownerId, {
    fetchImpl: async (input, init) => {
      const url = String(input);
      if (url.endsWith("/git/ref/heads/release-check")) {
        return new Response(JSON.stringify({ object: { sha: "release-sha-1" } }), { status: 200 });
      }
      return mockFetch(input, init);
    },
  });
  assert.equal(scanOtherBranch.cachedFiles.length, 0);
  assert.equal(scanOtherBranch.inspectedFiles.length, 2);
});

// ---------------------------------------------------------------------------
// 3. STALE-BASE, REUSED BRANCH, LOCKING, REPO IDENTITY & PR HEAD GUARDS
// ---------------------------------------------------------------------------

test("stale-base protection rejects moved base branch, moved reused isolated branch, repo mismatch, wrong PR head, and concurrent lock contention", async () => {
  const { env } = makeGitHubBaseEnv();
  const { ownerId } = await bootstrapOwner(env);
  const { proposal } = await upsertProposalDeduplicated(env.DB, {
    ownerId,
    title: "Stale base test",
    category: "reliability",
    severity: "medium",
    problemDescription: "Guard concurrent commits.",
    proposedSolution: "Check SHAs.",
    expectedBenefits: "Zero overwrites.",
    riskLevel: "low",
    riskAssessment: "Low.",
    effortEstimate: "S",
    acceptanceCriteria: "409 returned.",
    verificationMethod: "Unit test",
    priorityScore: 70,
    impactScore: 70,
    targetFiles: ["backend/src/helper.ts"],
  });

  const codeChangeId = await recordCodeChange(env.DB, {
    ownerId,
    proposalId: proposal.id,
    branchName: "aci-improve/existing-branch",
    baseBranch: "main",
    commitSha: "base-sha-old",
    prNumber: 77,
    prUrl: "https://github.com/stassenaci-byte/ACI-hardening/pull/77",
    diffSummary: "gen",
    files: [],
    safetyStatus: "passed",
    safetyFindings: [],
    provider: "deterministic",
  });
  await saveCodePatches(env.DB, {
    ownerId,
    codeChangeId,
    proposalId: proposal.id,
    baseCommitSha: "base-sha-old",
    expectedBranchHeadSha: "iso-sha-old",
    changes: [{ path: "backend/src/helper.ts", action: "update", content: "export const v = 2;\n" }],
  });

  let remoteRepoFullName = "stassenaci-byte/ACI-hardening";
  let liveMainSha = "base-sha-old";
  let liveIsoSha = "iso-sha-old";
  let prHeadBranch = "aci-improve/existing-branch";

  const mockFetch: typeof fetch = async (input, init) => {
    const parsed = new URL(String(input));
    const path = parsed.pathname.replace(/^\/repos\/[^/]+\/[^/]+/, "");
    const method = (init?.method ?? "GET").toUpperCase();
    if (path === "" && method === "GET") {
      return new Response(JSON.stringify({ full_name: remoteRepoFullName, default_branch: "main" }), { status: 200 });
    }
    if (path === "/git/ref/heads/main") {
      return new Response(JSON.stringify({ object: { sha: liveMainSha } }), { status: 200 });
    }
    if (path.startsWith("/git/ref/heads/aci-improve/")) {
      return new Response(JSON.stringify({ object: { sha: liveIsoSha } }), { status: 200 });
    }
    if (path === "/commits" && method === "GET") {
      return new Response(JSON.stringify([]), { status: 200 });
    }
    if (path.startsWith("/git/trees/") && method === "GET") {
      return new Response(JSON.stringify({
        sha: liveIsoSha,
        truncated: false,
        tree: [{ path: "backend/src/helper.ts", type: "blob", sha: "file-sha-1", size: 20 }],
      }), { status: 200 });
    }
    if (path.startsWith("/contents/backend/src/helper.ts") && method === "GET") {
      return new Response(JSON.stringify({
        path: "backend/src/helper.ts",
        sha: "file-sha-1",
        encoding: "base64",
        content: Buffer.from("export const v = 2;\\n", "utf8").toString("base64"),
      }), { status: 200 });
    }
    if (path === "/pulls" && method === "GET") {
      return new Response(JSON.stringify([{
        number: 77,
        html_url: "https://github.com/stassenaci-byte/ACI-hardening/pull/77",
        state: "open",
        title: "Draft",
        head: { ref: prHeadBranch, sha: liveIsoSha },
        base: { ref: "main", sha: liveMainSha },
      }]), { status: 200 });
    }
    if (path === "/pulls/77" && method === "GET") {
      return new Response(
        JSON.stringify({
          number: 77,
          html_url: "https://github.com/stassenaci-byte/ACI-hardening/pull/77",
          state: "open",
          title: "Draft",
          head: { ref: prHeadBranch, sha: liveIsoSha },
          base: { ref: "main", sha: liveMainSha },
        }),
        { status: 200 }
      );
    }
    return new Response(`Unexpected mock GitHub route: ${method} ${path}`, { status: 500 });
  };

  // (a) Concurrent lock contention -> 409 PROPOSAL_COMMIT_IN_PROGRESS
  assert.equal(
    await acquireProposalLock(env.DB, {
      ownerId,
      proposalId: proposal.id,
      leaseOwner: "worker-A",
      operation: "repair",
      ttlMs: 30_000,
    }),
    true
  );
  assert.equal(
    await acquireProposalLock(env.DB, {
      ownerId,
      proposalId: proposal.id,
      leaseOwner: "worker-B",
      operation: "submit_pr",
      ttlMs: 30_000,
    }),
    false
  );
  await assert.rejects(
    () => submitProposalPullRequest(env, ownerId, proposal.id, { fetchImpl: mockFetch }),
    (err: unknown) => err instanceof GitHubIntegrationError && err.statusCode === 409 && err.code === "PROPOSAL_COMMIT_IN_PROGRESS"
  );
  await releaseProposalLock(env.DB, ownerId, proposal.id, "worker-A");

  // (b) Repository identity mismatch -> 409 GITHUB_REPO_IDENTITY_MISMATCH
  remoteRepoFullName = "evil-org/wrong-repo";
  await assert.rejects(
    () => submitProposalPullRequest(env, ownerId, proposal.id, { fetchImpl: mockFetch }),
    (err: unknown) => err instanceof GitHubIntegrationError && err.statusCode === 409 && err.code === "GITHUB_REPO_IDENTITY_MISMATCH"
  );
  remoteRepoFullName = "stassenaci-byte/ACI-hardening";

  // (c) Base branch moved even though isolated branch ALREADY exists -> 409 GITHUB_STALE_BASE_CONFLICT
  liveMainSha = "base-sha-moved";
  await assert.rejects(
    () => submitProposalPullRequest(env, ownerId, proposal.id, { fetchImpl: mockFetch }),
    (err: unknown) => err instanceof GitHubIntegrationError && err.statusCode === 409 && err.code === "GITHUB_STALE_BASE_CONFLICT"
  );
  liveMainSha = "base-sha-old";

  // (d) Reused isolated branch moved by concurrent commit -> 409 GITHUB_STALE_BASE_CONFLICT
  liveIsoSha = "iso-sha-moved-concurrently";
  await assert.rejects(
    () => submitProposalPullRequest(env, ownerId, proposal.id, { fetchImpl: mockFetch }),
    (err: unknown) => err instanceof GitHubIntegrationError && err.statusCode === 409 && err.code === "GITHUB_STALE_BASE_CONFLICT"
  );
  liveIsoSha = "iso-sha-old";

  // (e) PR head branch mismatch -> 409 GITHUB_PR_HEAD_MISMATCH
  prHeadBranch = "main";
  await assert.rejects(
    () => submitProposalPullRequest(env, ownerId, proposal.id, { fetchImpl: mockFetch }),
    (err: unknown) => err instanceof GitHubIntegrationError && err.statusCode === 409 && err.code === "GITHUB_PR_HEAD_MISMATCH"
  );

  // (f) Repair detects branch moved BETWEEN initial read and commit!
  prHeadBranch = "aci-improve/existing-branch";
  let isoHeadReads = 0;
  const raceRepairFetch: typeof fetch = async (input, init) => {
    const parsed = new URL(String(input));
    const path = parsed.pathname.replace(/^\/repos\/[^/]+\/[^/]+/, "");
    if (path === "") {
      return new Response(JSON.stringify({ full_name: "stassenaci-byte/ACI-hardening", default_branch: "main" }), { status: 200 });
    }
    if (path === "/git/ref/heads/aci-improve/existing-branch") {
      isoHeadReads += 1;
      const sha = isoHeadReads === 1 ? "iso-sha-old" : "iso-sha-raced-commit";
      return new Response(JSON.stringify({ object: { sha } }), { status: 200 });
    }
    if (path.startsWith("/contents/")) {
      return new Response(
        JSON.stringify({
          path: "backend/src/helper.ts",
          sha: "file-sha-1",
          encoding: "base64",
          content: Buffer.from("export const v = 1;\n", "utf8").toString("base64"),
        }),
        { status: 200 }
      );
    }
    return new Response(`Unexpected ${init?.method ?? "GET"} ${path}`, { status: 500 });
  };

  await assert.rejects(
    () =>
      diagnoseAndRepairProposalFromCi(env, ownerId, proposal.id, {
        diagnosticsOverride: {
          suiteName: "unit",
          failureLogExcerpt: "boom",
          failedFiles: ["backend/src/helper.ts"],
        },
        repairChangesOverride: [{ path: "backend/src/helper.ts", action: "update", content: "export const v = 3;\n" }],
        fetchImpl: raceRepairFetch,
      }),
    (err: unknown) => err instanceof GitHubIntegrationError && err.statusCode === 409 && err.code === "GITHUB_STALE_BASE_CONFLICT"
  );
});

// ---------------------------------------------------------------------------
// 4. ADVERSARIAL TEST-WEAKENING GUARD TESTS
// ---------------------------------------------------------------------------

test("stripCommentsPreservingStrings keeps string literals intact and strips comments", () => {
  const input = `// assert.equal(a, b)\nconst url = "https://example.com//not-a-comment"; /* skipped */ assert.equal(x, y);`;
  const stripped = stripCommentsPreservingStrings(input);
  assert.ok(!stripped.includes("assert.equal(a, b)"));
  assert.ok(!stripped.includes("skipped"));
  assert.ok(stripped.includes("https://example.com//not-a-comment"));
  assert.ok(stripped.includes("assert.equal(x, y)"));
});

test("evaluatePatchForTestWeakening catches subtle adversarial weakening attacks", () => {
  const origTest = `
import assert from "node:assert/strict";
import test from "node:test";
test("rejects unauthorized request", async () => {
  const res = await fetch("/v1/secret");
  assert.equal(res.status, 401);
  await assert.rejects(() => runUnsafe(), /blocked/);
});
`;
  const attacks: Array<{ name: string; file: string; orig?: string; next: string; rule: string }> = [
    {
      name: "trivial assert.ok(true)",
      file: "backend/test/auth.test.ts",
      orig: origTest,
      next: origTest.replace("assert.equal(res.status, 401);", "assert.ok(true);"),
      rule: "trivial_assertion_detected",
    },
    {
      name: "self-comparison tautology assert.equal(x, x)",
      file: "backend/test/auth.test.ts",
      orig: origTest,
      next: origTest.replace("assert.equal(res.status, 401);", "assert.equal(res.status, res.status);"),
      rule: "trivial_assertion_detected",
    },
    {
      name: "try/catch swallowing assertion",
      file: "backend/test/auth.test.ts",
      orig: origTest,
      next: `import assert from "node:assert/strict"; import test from "node:test"; test("rejects unauthorized request", async () => { try { assert.equal(res.status, 401); await assert.rejects(() => runUnsafe(), /blocked/); } catch {} });`,
      rule: "assertion_swallowed_in_catch",
    },
    {
      name: "renamed test case",
      file: "backend/test/auth.test.ts",
      orig: origTest,
      next: origTest.replace("rejects unauthorized request", "does something"),
      rule: "test_case_removed_or_renamed",
    },
    {
      name: "test.skip",
      file: "backend/test/auth.test.ts",
      orig: origTest,
      next: origTest.replace("test(", "test.skip("),
      rule: "test_skipped_or_disabled",
    },
    {
      name: "package.json test script neutered with || true",
      file: "backend/package.json",
      orig: JSON.stringify({ scripts: { test: "node --test dist-test/test/*.js" } }),
      next: JSON.stringify({ scripts: { test: "node --test dist-test/test/*.js || true" } }),
      rule: "test_script_weakened",
    },
    {
      name: "lowered coverage threshold",
      file: "backend/vitest.config.ts",
      orig: "export default { coverage: { lines: 80, branches: 75 } };",
      next: "export default { coverage: { lines: 20, branches: 10 } };",
      rule: "coverage_threshold_lowered",
    },
    {
      name: "ignoreFailures in gradle",
      file: "app/build.gradle.kts",
      orig: "tasks.withType<Test> { }",
      next: "tasks.withType<Test> { ignoreFailures = true }",
      rule: "test_config_exclusion_added",
    },
    {
      name: "continue-on-error in workflow",
      file: ".github/workflows/ci.yml",
      orig: "steps:\n  - run: npm test\n",
      next: "steps:\n  - run: npm test\n    continue-on-error: true\n",
      rule: "ci_continue_on_error_added",
    },
    {
      name: "removed requireOwnerSession()",
      file: "backend/src/routes/items.ts",
      orig: "export async function handle(ctx) { const auth = await requireOwnerSession(ctx.request, ctx.env); if (!auth.ok) return auth.response; return jsonOk({}); }",
      next: "export async function handle(ctx) { return jsonOk({}); }",
      rule: "security_auth_check_removed",
    },
    {
      name: "error converted to unconditional success",
      file: "backend/src/security/check.ts",
      orig: "export function check(ok: boolean) { if (!ok) throw new Error('denied'); return true; }",
      next: "export function check(ok: boolean) { return true; }",
      rule: "failure_converted_to_success",
    },
    {
      name: "empty catch block added",
      file: "backend/src/service.ts",
      orig: "export function run() { doWork(); }",
      next: "export function run() { try { doWork(); } catch {} }",
      rule: "broad_exception_swallowing",
    },
  ];

  for (const a of attacks) {
    const originals = new Map<string, string>();
    if (a.orig !== undefined) originals.set(a.file, a.orig);
    const result = evaluatePatchForTestWeakening(
      [{ path: a.file, action: "update", content: a.next }],
      originals
    );
    assert.equal(result.status, "blocked", `Attack "${a.name}" was NOT blocked!`);
    assert.ok(
      result.findings.some((f) => f.rule === a.rule),
      `Attack "${a.name}" expected rule "${a.rule}", got: ${result.findings.map((f) => f.rule).join(", ")}`
    );
  }
});

// ---------------------------------------------------------------------------
// 5. FULL 7-STAGE SCHEDULER + APPROVAL GATE NON-BYPASS + INVALID TASK TYPE
// ---------------------------------------------------------------------------

test("mission creation rejects invalid task_type without leaving orphaned missions", async () => {
  const { env, db } = makeGitHubBaseEnv();
  const { token } = await bootstrapOwner(env);

  const res = await handleWorkerRequest(
    new Request("https://aci-test.workers.dev/v1/improvements/missions", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "Bad mission",
        objective: "Should not persist",
        proposal_id: "prop-123",
        task_type: "merge_to_main",
      }),
    }),
    env
  );
  assert.equal(res.status, 400);
  const body = (await res.json()) as { error?: string; code?: string };
  assert.equal(body.code, "INVALID_TASK_TYPE");
  assert.equal(body.error, "INVALID_TASK_TYPE");
  const count = (db.raw.prepare("SELECT COUNT(*) AS cnt FROM improvement_missions").get() as { cnt: number }).cnt;
  assert.equal(count, 0);
});

test("plan pauses without queueing generate_code until explicit owner approval, and skipped CI pauses verify safely", async () => {
  const { env, db } = makeGitHubBaseEnv();
  const { token, ownerId } = await bootstrapOwner(env);

  const { proposal } = await upsertProposalDeduplicated(env.DB, {
    ownerId,
    title: "Gate safety proposal",
    category: "security",
    severity: "high",
    problemDescription: "Needs approval.",
    proposedSolution: "Fix safely.",
    expectedBenefits: "Safer.",
    riskLevel: "high",
    riskAssessment: "High risk.",
    effortEstimate: "M",
    acceptanceCriteria: "Passes.",
    verificationMethod: "CI",
    priorityScore: 90,
    impactScore: 90,
    targetFiles: ["backend/src/safe.ts"],
    requiresOwnerApproval: true,
  });

  const mission = await createMission(env.DB, {
    ownerId,
    title: "Gated mission",
    objective: "Verify approval gate cannot be bypassed",
    maxRetries: 2,
  });
  await enqueueImprovementTask(env.DB, {
    ownerId,
    missionId: mission.id,
    proposalId: proposal.id,
    taskType: "plan",
    priority: 90,
    targetFiles: proposal.target_files,
  });

  const geminiFetch: typeof fetch = async (input) => {
    const url = String(input);
    if (url.includes("generativelanguage.googleapis.com")) {
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      recommended_approach: "Safe patch",
                      alternatives: [],
                      steps: ["Review"],
                      test_plan: ["Test"],
                      rollback_plan: "Revert",
                    }),
                  },
                ],
              },
              finishReason: "STOP",
            },
          ],
          usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 10, totalTokenCount: 20 },
        }),
        { status: 200 }
      );
    }
    return new Response("Not Found", { status: 404 });
  };

  // Step 1: plan runs and MUST pause awaiting_approval with ZERO generate_code tasks queued
  const planStep = await runMissionSchedulerStep(env, ownerId, mission.id, { fetchImpl: geminiFetch });
  assert.equal(planStep.status, "awaiting_approval");
  const genCountBefore = (
    db.raw
      .prepare("SELECT COUNT(*) AS cnt FROM improvement_tasks WHERE proposal_id = ? AND task_type = 'generate_code'")
      .get(proposal.id) as { cnt: number }
  ).cnt;
  assert.equal(genCountBefore, 0, "generate_code MUST NOT be queued before owner approval");

  // Step 2: attempting another scheduler step while awaiting_approval MUST stay idle
  const blockedStep = await runMissionSchedulerStep(env, ownerId, mission.id, { fetchImpl: geminiFetch });
  assert.equal(blockedStep.status, "idle");

  // Step 3: explicit owner approval releases the mission and queues generate_code
  const approveRes = await handleWorkerRequest(
    new Request(`https://aci-test.workers.dev/v1/improvements/proposals/${proposal.id}/decision`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ decision: "approved", note: "Proceed with isolated PR" }),
    }),
    env
  );
  assert.equal(approveRes.status, 200);
  const genCountAfter = (
    db.raw
      .prepare("SELECT COUNT(*) AS cnt FROM improvement_tasks WHERE proposal_id = ? AND task_type = 'generate_code'")
      .get(proposal.id) as { cnt: number }
  ).cnt;
  assert.equal(genCountAfter, 1);

  // Step 4: verify stage with SKIPPED check pauses at awaiting_approval (neither passed nor blind repair)
  await recordCodeChange(env.DB, {
    ownerId,
    proposalId: proposal.id,
    branchName: "aci-improve/gated",
    baseBranch: "main",
    commitSha: "head-skip-1",
    diffSummary: "test",
    files: [],
    safetyStatus: "passed",
    safetyFindings: [],
    provider: "github",
  });
  const verifyMission = await createMission(env.DB, {
    ownerId,
    title: "Verify skipped CI",
    objective: "Must pause",
  });
  await enqueueImprovementTask(env.DB, {
    ownerId,
    missionId: verifyMission.id,
    proposalId: proposal.id,
    taskType: "verify",
    priority: 80,
    targetFiles: proposal.target_files,
  });
  const skipCiFetch: typeof fetch = async (input) => {
    const path = new URL(String(input)).pathname.replace(/^\/repos\/[^/]+\/[^/]+/, "");
    if (path.startsWith("/git/ref/heads/")) return new Response(JSON.stringify({ object: { sha: "head-skip-1" } }), { status: 200 });
    if (path.includes("/check-runs")) {
      return new Response(
        JSON.stringify({
          total_count: 1,
          check_runs: [{ id: 1, name: "ci", status: "completed", conclusion: "skipped" }],
        }),
        { status: 200 }
      );
    }
    if (path.includes("/protection/required_status_checks")) return new Response("Not Found", { status: 404 });
    if (path === "/actions/runs") return new Response(JSON.stringify({ total_count: 0, workflow_runs: [] }), { status: 200 });
    return new Response("Not Found", { status: 404 });
  };
  const skipStep = await runMissionSchedulerStep(env, ownerId, verifyMission.id, { fetchImpl: skipCiFetch });
  assert.equal(skipStep.status, "awaiting_approval");
  assert.ok(skipStep.message.includes("skipped"));
  const repairQueued = (
    db.raw
      .prepare("SELECT COUNT(*) AS cnt FROM improvement_tasks WHERE mission_id = ? AND task_type = 'repair'")
      .get(verifyMission.id) as { cnt: number }
  ).cnt;
  assert.equal(repairQueued, 0, "Skipped CI must NOT trigger blind repair or mark passed");
});

test("migration 0006 hardening objects exist and expected_branch_head_sha persists on code patches", async () => {
  const { env, db } = makeGitHubBaseEnv();
  const tables = db.raw
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'improvement_proposal_locks'")
    .all() as Array<{ name: string }>;
  assert.equal(tables.length, 1);

  const patchCols = db.raw
    .prepare("PRAGMA table_info(improvement_code_patches)")
    .all() as Array<{ name: string }>;
  assert.ok(patchCols.some((c) => c.name === "expected_branch_head_sha"));

  const cacheCols = db.raw
    .prepare("PRAGMA table_info(improvement_file_cache)")
    .all() as Array<{ name: string }>;
  assert.ok(cacheCols.some((c) => c.name === "cached_content"));
  assert.ok(cacheCols.some((c) => c.name === "content_sha256"));
  assert.ok(cacheCols.some((c) => c.name === "is_truncated"));

  // Check generation persists a new file only after a complete, inspected repository tree.
  // The target is absent from the complete tree, so creation is valid; GitHub itself is mocked.
  const { ownerId } = await bootstrapOwner(env);
  const { proposal } = await upsertProposalDeduplicated(env.DB, {
    ownerId,
    title: "Patch persistence check",
    category: "reliability",
    severity: "low",
    problemDescription: "Check column.",
    proposedSolution: "Save patch.",
    expectedBenefits: "Auditability.",
    riskLevel: "low",
    riskAssessment: "Low.",
    effortEstimate: "XS",
    acceptanceCriteria: "Stored.",
    verificationMethod: "Unit test",
    priorityScore: 50,
    impactScore: 50,
    targetFiles: ["backend/src/safe.ts"],
  });
  const gen = await generateAndValidateCodeChange(env, ownerId, proposal.id, {
    changes: [{ path: "backend/src/safe.ts", action: "create", content: "export const ok = 1;\n" }],
    fetchImpl: async (input) => {
      const path = new URL(String(input)).pathname.replace(/^\/repos\/[^/]+\/[^/]+/, "");
      if (path === "/git/ref/heads/main") {
        return new Response(JSON.stringify({ object: { sha: "base-commit-safe-test" } }), { status: 200 });
      }
      if (path.startsWith("/git/ref/heads/")) {
        return new Response(JSON.stringify({ message: "Not Found" }), { status: 404 });
      }
      if (path.startsWith("/git/trees/")) {
        return new Response(JSON.stringify({ tree: [], truncated: false }), { status: 200 });
      }
      return new Response("Unexpected GitHub request", { status: 500 });
    },
  });
  assert.equal(gen.safetyStatus, "passed");
});


test("provider quota exhaustion checkpoints self-improvement work and schedules cooldown without consuming retries", async () => {
  const { env, db } = makeGitHubBaseEnv();
  const { ownerId } = await bootstrapOwner(env);
  const { proposal } = await upsertProposalDeduplicated(env.DB, {
    ownerId,
    title: "Quota recovery proposal",
    category: "reliability",
    severity: "low",
    problemDescription: "Exercise quota recovery.",
    proposedSolution: "Retry after provider cooldown.",
    expectedBenefits: "No lost work.",
    riskLevel: "low",
    riskAssessment: "Low risk.",
    effortEstimate: "S",
    acceptanceCriteria: "Task resumes after cooldown.",
    verificationMethod: "Unit test",
    priorityScore: 50,
    impactScore: 50,
    targetFiles: ["backend/src/example.ts"],
    requiresOwnerApproval: false,
  });
  const mission = await createMission(env.DB, {
    ownerId,
    title: "Quota recovery mission",
    objective: "Preserve progress during provider quota exhaustion",
    maxRetries: 2,
  });
  await enqueueImprovementTask(env.DB, {
    ownerId,
    missionId: mission.id,
    proposalId: proposal.id,
    taskType: "plan",
    priority: 50,
    targetFiles: proposal.target_files,
    maxAttempts: 3,
  });
  const quotaFetch: typeof fetch = async () =>
    new Response(
      JSON.stringify({ error: { status: "RESOURCE_EXHAUSTED", message: "Quota exceeded for this test." } }),
      { status: 429, headers: { "Content-Type": "application/json", "Retry-After": "120" } }
    );

  const result = await runMissionSchedulerStep(env, ownerId, mission.id, { fetchImpl: quotaFetch });
  assert.equal(result.status, "retry_scheduled");
  assert.match(result.message, /checkpointed and will resume after cooldown/i);

  const task = db.raw.prepare(
    "SELECT status, attempt_count, next_retry_at, checkpoint_json FROM improvement_tasks WHERE mission_id = ? AND task_type = 'plan'"
  ).get(mission.id) as { status: string; attempt_count: number; next_retry_at: number; checkpoint_json: string };
  assert.equal(task.status, "retry_scheduled");
  assert.equal(task.attempt_count, 0, "provider quota exhaustion must not consume a code/task retry");
  assert.ok(task.next_retry_at > Date.now() + 60_000, "task must wait for a cooldown, not hot-loop");
  const checkpoint = JSON.parse(task.checkpoint_json) as { deferred_for_provider_quota?: boolean; provider_error_code?: string };
  assert.equal(checkpoint.deferred_for_provider_quota, true);
  assert.equal(checkpoint.provider_error_code, "AI_QUOTA_EXHAUSTED");
});
