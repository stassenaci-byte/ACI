import assert from "node:assert/strict";
import test from "node:test";
import { handleWorkerRequest } from "../src/index.js";
import {
  computeSmartPriorityScore,
  runSafetyGuardBenchmark,
} from "../src/ai/improvement-benchmarks.js";
import {
  buildCapabilityInventoryFromPaths,
  generateAndValidateCodeChange,
  recordVerificationAndMaybeRepair,
  runMissionSchedulerStep,
  submitProposalPullRequest,
} from "../src/ai/improvement-engine.js";
import {
  claimNextRunnableTask,
  createMission,
  enqueueImprovementTask,
  getMissionById,
  recoverExpiredTaskLeases,
  upsertProposalDeduplicated,
} from "../src/db/improvements.js";
import { GitHubIntegrationError } from "../src/integrations/github.js";
import { createTestEnv } from "./helpers/sqliteD1.js";

async function bootstrapOwner(env: ReturnType<typeof createTestEnv>["env"]): Promise<{
  token: string;
  ownerId: string;
}> {
  const res = await handleWorkerRequest(
    new Request("https://aci-test.workers.dev/v1/owner/bootstrap", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "bench-owner@aci.local",
        display_name: "Bench Owner",
        password: "VeryStrongPassword!9876",
        bootstrap_secret: env.ACI_BOOTSTRAP_SECRET,
      }),
    }),
    env
  );
  assert.equal(res.status, 201);
  const body = (await res.json()) as { session_token: string; owner: { id: string } };
  return { token: body.session_token, ownerId: body.owner.id };
}

test("safety-guard benchmark measures precision, recall, FPR, and FNR accurately across 22 adversarial and safe cases", () => {
  const bench = runSafetyGuardBenchmark();
  assert.equal(bench.totalCases, 22);
  assert.equal(bench.unsafeCases, 16);
  assert.equal(bench.safeCases, 6);
  assert.deepEqual(
    bench.misclassified,
    [],
    `Unexpected misclassifications: ${JSON.stringify(bench.misclassified)}`
  );
  assert.equal(bench.truePositives, 16);
  assert.equal(bench.trueNegatives, 6);
  assert.equal(bench.falsePositives, 0);
  assert.equal(bench.falseNegatives, 0);
  assert.equal(bench.precisionPct, 100);
  assert.equal(bench.recallPct, 100);
  assert.equal(bench.f1Pct, 100);
  assert.equal(bench.falsePositiveRatePct, 0);
  assert.equal(bench.falseNegativeRatePct, 0);
  assert.ok(bench.durationMs >= 0);
});

test("computeSmartPriorityScore favors high-impact low-risk work and penalizes repeated failures and rejections", () => {
  const quickWin = computeSmartPriorityScore({
    impactScore: 80,
    severity: "high",
    riskLevel: "low",
    effortEstimate: "S (1h)",
  });
  const riskyExpensive = computeSmartPriorityScore({
    impactScore: 80,
    severity: "high",
    riskLevel: "critical",
    effortEstimate: "XL (2w)",
  });
  const repeatedFailure = computeSmartPriorityScore({
    impactScore: 80,
    severity: "high",
    riskLevel: "low",
    effortEstimate: "S (1h)",
    priorFailureCount: 3,
  });
  const rejectedBefore = computeSmartPriorityScore({
    impactScore: 80,
    severity: "high",
    riskLevel: "low",
    effortEstimate: "S (1h)",
    priorRejectionCount: 2,
  });

  assert.ok(quickWin.score > riskyExpensive.score);
  assert.ok(quickWin.score > repeatedFailure.score);
  assert.ok(quickWin.score > rejectedBefore.score);
});

test("direct generateAndValidateCodeChange and submitProposalPullRequest enforce owner approval gate", async () => {
  const { env } = createTestEnv({
    GITHUB_TOKEN: "ghp_mockTokenForApprovalGate111111111111111",
    GITHUB_REPO: "stassenaci-byte/ACI",
    GITHUB_BASE_BRANCH: "main",
  });
  const { ownerId } = await bootstrapOwner(env);

  const { proposal } = await upsertProposalDeduplicated(env.DB, {
    ownerId,
    title: "High-risk auth adjustment",
    category: "security",
    severity: "high",
    problemDescription: "Needs review.",
    proposedSolution: "Adjust cleanly.",
    expectedBenefits: "Safer.",
    riskLevel: "high",
    riskAssessment: "High.",
    effortEstimate: "M",
    acceptanceCriteria: "Tests pass.",
    verificationMethod: "CI",
    priorityScore: 80,
    impactScore: 85,
    targetFiles: ["backend/src/util/example.ts"],
    requiresOwnerApproval: true,
  });

  await env.DB
    .prepare("UPDATE improvement_proposals SET status = 'awaiting_approval' WHERE id = ?")
    .bind(proposal.id)
    .run();

  await assert.rejects(
    () =>
      generateAndValidateCodeChange(env, ownerId, proposal.id, {
        changes: [{ path: "backend/src/util/example.ts", action: "create", content: "export const a = 1;\n" }],
      }),
    (err: unknown) => err instanceof GitHubIntegrationError && err.statusCode === 403 && err.code === "OWNER_APPROVAL_REQUIRED"
  );

  await assert.rejects(
    () =>
      submitProposalPullRequest(env, ownerId, proposal.id, {
        changes: [{ path: "backend/src/util/example.ts", action: "create", content: "export const a = 1;\n" }],
      }),
    (err: unknown) => err instanceof GitHubIntegrationError && err.statusCode === 403 && err.code === "OWNER_APPROVAL_REQUIRED"
  );

  // Rejected proposals are also permanently blocked from generation/PR submission
  await env.DB
    .prepare("UPDATE improvement_proposals SET status = 'rejected' WHERE id = ?")
    .bind(proposal.id)
    .run();

  await assert.rejects(
    () =>
      generateAndValidateCodeChange(env, ownerId, proposal.id, {
        changes: [{ path: "backend/src/util/example.ts", action: "create", content: "export const a = 1;\n" }],
      }),
    (err: unknown) => err instanceof GitHubIntegrationError && err.statusCode === 403 && err.code === "OWNER_APPROVAL_REQUIRED"
  );
});

test("scheduler decrements active_task_count on retry, pause, error, and lease recovery, and repair never completes on pending CI", async () => {
  const { env, db } = createTestEnv({
    GITHUB_TOKEN: "ghp_mockTokenForScheduler1111111111111111",
    GITHUB_REPO: "stassenaci-byte/ACI",
    GITHUB_BASE_BRANCH: "main",
  });
  const { ownerId } = await bootstrapOwner(env);

  const { proposal } = await upsertProposalDeduplicated(env.DB, {
    ownerId,
    title: "Scheduler recovery regression",
    category: "reliability",
    severity: "medium",
    problemDescription: "Verify active_task_count never leaks.",
    proposedSolution: "Decrement on every exit path.",
    expectedBenefits: "No starved missions.",
    riskLevel: "low",
    riskAssessment: "Low.",
    effortEstimate: "S",
    acceptanceCriteria: "Tests pass.",
    verificationMethod: "CI",
    priorityScore: 70,
    impactScore: 75,
    targetFiles: ["backend/src/util/ok.ts"],
    requiresOwnerApproval: false,
  });

  const mission = await createMission(env.DB, {
    ownerId,
    title: "Recovery mission",
    objective: "Never starve active_task_count",
    concurrencyLimit: 1,
    maxRetries: 2,
  });

  // 1. Repair task encountering pending CI must schedule retry (NOT mark completed) and decrement active_task_count
  await enqueueImprovementTask(env.DB, {
    ownerId,
    missionId: mission.id,
    proposalId: proposal.id,
    taskType: "repair",
    priority: 90,
    targetFiles: ["backend/src/util/ok.ts"],
    maxAttempts: 3,
  });

  const pendingCiFetch: typeof fetch = async (input) => {
    const url = String(input);
    if (url === "https://api.github.com/repos/stassenaci-byte/ACI") {
      return new Response(JSON.stringify({ full_name: "stassenaci-byte/ACI", default_branch: "main" }), { status: 200 });
    }
    if (url.includes("/check-runs")) {
      return new Response(
        JSON.stringify({ total_count: 1, check_runs: [{ id: 1, name: "ci", status: "in_progress", conclusion: null }] }),
        { status: 200 }
      );
    }
    if (url.includes("/required_status_checks")) {
      return new Response(JSON.stringify({ message: "Not Found" }), { status: 404 });
    }
    if (url.includes("/actions/runs")) {
      return new Response(JSON.stringify({ total_count: 0, workflow_runs: [] }), { status: 200 });
    }
    return new Response(JSON.stringify({ object: { sha: "base-sha-1" } }), { status: 200 });
  };

  await env.DB
    .prepare(
      `INSERT INTO improvement_code_changes (
         id, owner_id, proposal_id, branch_name, base_branch, commit_sha,
         pr_number, diff_summary, files_json, safety_check_status,
         safety_findings_json, generated_by_provider, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, '[]', 'passed', '[]', 'github', ?)`
    )
    .bind("cc-repair-1", ownerId, proposal.id, "aci-improve/sched-fix", "main", "head-sha-1", 7, "init", Date.now())
    .run();

  const step1 = await runMissionSchedulerStep(env, ownerId, mission.id, { fetchImpl: pendingCiFetch });
  assert.equal(step1.status, "retry_scheduled");
  const afterStep1 = await getMissionById(env.DB, ownerId, mission.id);
  assert.equal(afterStep1?.active_task_count, 0);

  // 2. Expired lease recovery recalculates active_task_count back to 0
  await env.DB
    .prepare("UPDATE improvement_tasks SET status = 'queued', next_retry_at = NULL WHERE id = ?")
    .bind(step1.taskId!)
    .run();
  const claimed = await claimNextRunnableTask(env.DB, {
    ownerId,
    missionId: mission.id,
    leaseOwner: "dead-worker",
    leaseDurationMs: 1_000,
    now: 1_000,
  });
  assert.ok(claimed.task);
  const runningMission = await getMissionById(env.DB, ownerId, mission.id);
  assert.equal(runningMission?.active_task_count, 1);

  const recovered = await recoverExpiredTaskLeases(env.DB, ownerId, 10_000);
  assert.equal(recovered, 1);
  const recoveredMission = await getMissionById(env.DB, ownerId, mission.id);
  assert.equal(recoveredMission?.active_task_count, 0);

  // 3. Thrown error during scheduler execution also decrements active_task_count
  db.raw
    .prepare("UPDATE improvement_tasks SET status = 'queued', next_retry_at = NULL, task_type = 'generate_code' WHERE id = ?")
    .run(step1.taskId!);
  db.raw
    .prepare("UPDATE improvement_proposals SET status = 'approved' WHERE id = ?")
    .run(proposal.id);

  const stepErr = await runMissionSchedulerStep(env, ownerId, mission.id);
  assert.equal(stepErr.status, "failed_exhausted"); // attempt 3/3 + GEMINI_API_KEY missing -> fails honestly
  const afterErr = await getMissionById(env.DB, ownerId, mission.id);
  assert.equal(afterErr?.active_task_count, 0);
});

test("verification fails closed when passedCount is 0 or skippedCount > 0", async () => {
  const { env } = createTestEnv();
  const { ownerId } = await bootstrapOwner(env);

  const { proposal } = await upsertProposalDeduplicated(env.DB, {
    ownerId,
    title: "Fail-closed zero-pass verification",
    category: "testing",
    severity: "high",
    problemDescription: "Must not verify empty or skipped runs.",
    proposedSolution: "Require passedCount > 0 and skippedCount === 0.",
    expectedBenefits: "Honest verification.",
    riskLevel: "low",
    riskAssessment: "Low.",
    effortEstimate: "S",
    acceptanceCriteria: "Non-empty pass.",
    verificationMethod: "CI",
    priorityScore: 70,
    impactScore: 70,
    targetFiles: ["backend/src/util/a.ts"],
  });

  const zeroPass = await recordVerificationAndMaybeRepair(env, ownerId, proposal.id, {
    suiteName: "empty_suite",
    status: "passed",
    passedCount: 0,
    failedCount: 0,
    durationMs: 25,
    currentAttempt: 1,
  });
  assert.equal(zeroPass.proposalStatus, "repairing");
  assert.equal(zeroPass.repairAction, "repair_proposed");

  const withSkipped = await recordVerificationAndMaybeRepair(env, ownerId, proposal.id, {
    suiteName: "skipped_suite",
    status: "passed",
    passedCount: 10,
    failedCount: 0,
    skippedCount: 2,
    durationMs: 40,
    currentAttempt: 1,
  });
  assert.equal(withSkipped.proposalStatus, "repairing");

  const cleanPass = await recordVerificationAndMaybeRepair(env, ownerId, proposal.id, {
    suiteName: "full_suite",
    status: "passed",
    passedCount: 10,
    failedCount: 0,
    skippedCount: 0,
    durationMs: 55,
    currentAttempt: 1,
  });
  assert.equal(cleanPass.proposalStatus, "verified");
  assert.equal(cleanPass.repairAction, "none");
});

test("mission cancel endpoint, orphan proposal validation, invalid category validation, and benchmarks endpoint", async () => {
  const { env, db } = createTestEnv();
  const { token, ownerId } = await bootstrapOwner(env);

  // Unauthenticated benchmarks & cancel rejected with 401
  const unauthBench = await handleWorkerRequest(
    new Request("https://aci-test.workers.dev/v1/improvements/benchmarks"),
    env
  );
  assert.equal(unauthBench.status, 401);

  // Invalid category rejected cleanly with 400
  const badCat = await handleWorkerRequest(
    new Request("https://aci-test.workers.dev/v1/improvements/proposals", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ title: "Bad cat", category: "nonexistent_cat" }),
    }),
    env
  );
  assert.equal(badCat.status, 400);

  // Mission referencing missing proposal returns 404 without leaving orphaned mission
  const missingPropMission = await handleWorkerRequest(
    new Request("https://aci-test.workers.dev/v1/improvements/missions", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "Orphan test",
        objective: "Should fail cleanly",
        proposal_id: "does-not-exist",
      }),
    }),
    env
  );
  assert.equal(missingPropMission.status, 404);
  const missionCount = (db.raw.prepare("SELECT COUNT(*) AS cnt FROM improvement_missions").get() as { cnt: number }).cnt;
  assert.equal(missionCount, 0);

  // Create valid proposal + mission, then cancel mission via API
  const { proposal } = await upsertProposalDeduplicated(env.DB, {
    ownerId,
    title: "Cancellable proposal",
    category: "reliability",
    severity: "low",
    problemDescription: "Test cancellation.",
    proposedSolution: "Cancel cleanly.",
    expectedBenefits: "Control.",
    riskLevel: "low",
    riskAssessment: "Low.",
    effortEstimate: "S",
    acceptanceCriteria: "Cancelled.",
    verificationMethod: "API",
    priorityScore: 50,
    impactScore: 50,
    targetFiles: ["backend/src/util/c.ts"],
  });

  const createdRes = await handleWorkerRequest(
    new Request("https://aci-test.workers.dev/v1/improvements/missions", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "Cancel me",
        objective: "Verify cancel API",
        proposal_id: proposal.id,
        task_type: "plan",
      }),
    }),
    env
  );
  assert.equal(createdRes.status, 201);
  const missionId = ((await createdRes.json()) as { mission: { id: string } }).mission.id;

  const cancelRes = await handleWorkerRequest(
    new Request(`https://aci-test.workers.dev/v1/improvements/missions/${missionId}/cancel`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ reason: "Superseded by owner." }),
    }),
    env
  );
  assert.equal(cancelRes.status, 200);
  const cancelJson = (await cancelRes.json()) as {
    mission: { status: string; active_task_count: number };
    cancelled_tasks: number;
  };
  assert.equal(cancelJson.mission.status, "cancelled");
  assert.equal(cancelJson.mission.active_task_count, 0);
  assert.equal(cancelJson.cancelled_tasks, 1);

  // Cancelled mission never claims tasks
  const stepAfterCancel = await runMissionSchedulerStep(env, ownerId, missionId);
  assert.equal(stepAfterCancel.status, "idle");

  // Benchmarks endpoint returns real D1 measurements + 100% safety guard precision/recall
  const benchRes = await handleWorkerRequest(
    new Request("https://aci-test.workers.dev/v1/improvements/benchmarks", {
      headers: { Authorization: `Bearer ${token}` },
    }),
    env
  );
  assert.equal(benchRes.status, 200);
  const benchJson = (await benchRes.json()) as {
    operational: {
      cycle_completion_ms: { sample_count: number };
      resource_usage: { total_proposals: number };
    };
    safety_guard: { totalCases: number; precisionPct: number; recallPct: number; falseNegativeRatePct: number };
  };
  assert.equal(benchJson.operational.resource_usage.total_proposals, 1);
  assert.equal(benchJson.safety_guard.totalCases, 22);
  assert.equal(benchJson.safety_guard.precisionPct, 100);
  assert.equal(benchJson.safety_guard.recallPct, 100);
  assert.equal(benchJson.safety_guard.falseNegativeRatePct, 0);
});


test("repository inventory never calls source-plus-tests operational without an explicit live runtime probe", () => {
  const paths = new Set([
    "backend/src/ai/chat-tool-router.ts",
    "backend/src/ai/capability-registry.ts",
    "backend/test/capability_and_routing.test.ts",
  ]);
  const withoutProbe = buildCapabilityInventoryFromPaths(paths, {
    githubConfigured: true,
    geminiConfigured: true,
    hasLiveRuntimeProbe: false,
  });
  const chatRouter = withoutProbe.find((item) => item.key === "chat_tool_router");
  assert.equal(chatRouter?.status, "tested");
  assert.match(chatRouter?.notes ?? "", /does not prove the deployed runtime is operational/i);

  const withProbe = buildCapabilityInventoryFromPaths(paths, {
    githubConfigured: true,
    geminiConfigured: true,
    hasLiveRuntimeProbe: true,
  });
  assert.equal(withProbe.find((item) => item.key === "chat_tool_router")?.status, "verified_operational");
});
