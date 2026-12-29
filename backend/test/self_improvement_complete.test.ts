import assert from "node:assert/strict";
import test from "node:test";
import { handleWorkerRequest, runScheduledTick } from "../src/index.js";
import {
  appendAuditEvent,
  completeMissionIfDone,
  createMission,
  enqueueImprovementTask,
  getLatestBaseCommitShaForProposal,
  getMissionById,
  insertLearningRecord,
  listTasksForMission,
  pickNextFairActiveMission,
  claimNextRunnableTask,
  updateProposalStatusAndPlan,
  upsertProposalDeduplicated,
} from "../src/db/improvements.js";
import {
  analyzeRepositoryAndDiscover,
  runDeterministicDetectors,
  runAutonomousAssessmentCycle,
  runMissionSchedulerStep,
  getExternalCiWaitDelayMs,
} from "../src/ai/improvement-engine.js";
import {
  classifyCiFailureOrigin,
  selectVerificationPlan,
} from "../src/ai/improvement-verification.js";
import { routeAndExecuteChatTools } from "../src/ai/chat-tool-router.js";
import { buildDynamicCapabilitySnapshot } from "../src/ai/capability-registry.js";
import { GitHubClient } from "../src/integrations/github.js";
import { saveCodePatches } from "../src/ai/improvement-repair.js";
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
        email: "owner@aci-complete.local",
        display_name: "Complete Test Owner",
        password: "StrongFixturePassword!999",
        bootstrap_secret: env.ACI_BOOTSTRAP_SECRET,
      }),
    }),
    env
  );
  assert.equal(res.status, 201);
  const body = (await res.json()) as { session_token: string; owner: { id: string } };
  return { token: body.session_token, ownerId: body.owner.id };
}


test("external CI waiting uses bounded exponential backoff without exhausting repair attempts", () => {
  assert.equal(getExternalCiWaitDelayMs(0), 5 * 60_000);
  assert.equal(getExternalCiWaitDelayMs(1), 10 * 60_000);
  assert.equal(getExternalCiWaitDelayMs(2), 20 * 60_000);
  assert.equal(getExternalCiWaitDelayMs(3), 40 * 60_000);
  assert.equal(getExternalCiWaitDelayMs(20), 6 * 60 * 60_000);
  assert.equal(getExternalCiWaitDelayMs(-5), 5 * 60_000);
  assert.equal(getExternalCiWaitDelayMs(Number.NaN), 5 * 60_000);
});

test("scheduled tick records a durable heartbeat and isolates subsystem failures", async () => {
  const { env } = createTestEnv();
  const { ownerId } = await bootstrapOwner(env);

  const scheduledTime = Date.now();
  await appendAuditEvent(env.DB, {
    ownerId,
    eventType: "scheduler_tick_completed",
    actor: "scheduler",
    entityType: "scheduler_tick",
    entityId: "previous-tick-fixture",
    summary: "Previous scheduler heartbeat fixture.",
    now: scheduledTime - 20 * 60_000,
  });

  await runScheduledTick(env, {
    scheduledTime,
    cron: "*/5 * * * *",
  });

  const audit = await env.DB
    .prepare(
      `SELECT event_type, entity_id, metadata_json
       FROM improvement_audit_events
       WHERE owner_id = ?
       ORDER BY created_at ASC, rowid ASC`
    )
    .bind(ownerId)
    .all<{ event_type: string; entity_id: string | null; metadata_json: string }>();

  const events = audit.results;
  assert.ok(events.some((event) => event.event_type === "scheduler_tick_started"));
  assert.ok(
    events.some((event) => event.event_type === "scheduler_gap_detected"),
    "A resumed scheduler must report a gap longer than the configured tolerance"
  );
  assert.ok(
    events.some((event) => event.event_type === "scheduler_task_batch_report"),
    "Task batch metrics must be persisted for monitoring"
  );
  assert.ok(
    events.some((event) => event.event_type === "scheduler_mission_step_report"),
    "Mission outcome telemetry must be persisted."
  );
  assert.ok(
    events.some((event) =>
      event.event_type === "scheduler_tick_completed" ||
      event.event_type === "scheduler_tick_completed_with_errors"
    ),
    "A terminal heartbeat must be recorded even when an individual subsystem fails"
  );

  const phases = events
    .filter((event) =>
      event.event_type === "scheduler_phase_completed" ||
      event.event_type === "scheduler_phase_failed"
    )
    .map((event) => JSON.parse(event.metadata_json) as { phase: string });
  assert.deepEqual(
    phases.map((phase) => phase.phase).sort(),
    ["assessment", "knowledge_compaction", "mission", "opportunities", "tasks"]
  );

  const tickIds = new Set(events
    .filter((event) => event.event_type.startsWith("scheduler_tick_") && event.entity_id !== "previous-tick-fixture")
    .map((event) => event.entity_id));
  assert.equal(tickIds.size, 1, "All heartbeat events for one invocation share a tick ID");
});

test("selectVerificationPlan maps affected files to targeted backend/android/migration/security checks", () => {
  const backendPlan = selectVerificationPlan(["backend/src/ai/improvement-repair.ts"]);
  assert.ok(backendPlan.affectedLayers.includes("backend"));
  assert.ok(backendPlan.checks.some((c) => c.id === "backend_typecheck"));
  assert.ok(backendPlan.checks.some((c) => c.id === "backend_targeted_tests" && c.command.includes("self_improvement_hardening.test.ts")));
  assert.ok(backendPlan.checks.some((c) => c.id === "backend_dry_run"));
  assert.ok(backendPlan.checks.some((c) => c.id === "secret_scan"));

  const androidPlan = selectVerificationPlan(["app/src/main/java/com/example/ui/screens/SelfImprovementScreen.kt"]);
  assert.ok(androidPlan.affectedLayers.includes("android"));
  assert.ok(androidPlan.checks.some((c) => c.id === "android_unit_tests"));
  assert.ok(androidPlan.checks.some((c) => c.id === "android_debug_build"));

  const migPlan = selectVerificationPlan(["backend/migrations/0015_example.sql"]);
  assert.ok(migPlan.affectedLayers.includes("database"));
  assert.ok(migPlan.checks.some((c) => c.id === "backend_env_validate"));
});

test("classifyCiFailureOrigin distinguishes introduced_by_change vs pre_existing_on_base", async () => {
  const { env } = createTestEnv();
  env.GITHUB_REPO = "stassenaci-byte/ACI";
  env.GITHUB_BASE_BRANCH = "main";
  env.ACI_GH_TOKEN = "ghp_mockedOriginToken00000000000000000000";

  const makeMockFetch = (baseConclusion: "success" | "failure", baseFailedJob: string) =>
    (async (input: RequestInfo | URL) => {
      const url = input.toString();
      if (url.includes("/git/ref/heads/main")) {
        return new Response(JSON.stringify({ object: { sha: "base1111" } }), { status: 200 });
      }
      if (url.includes("/actions/runs?head_sha=") || url.includes("/actions/runs?branch=")) {
        return new Response(
          JSON.stringify({
            workflow_runs: [
              { id: 101, head_sha: "base1111", status: "completed", conclusion: baseConclusion, name: "CI", html_url: "https://github.com/x" },
            ],
          }),
          { status: 200 }
        );
      }
      if (url.includes("/actions/runs/101/jobs")) {
        return new Response(
          JSON.stringify({
            jobs: [
              { id: 202, name: baseFailedJob, status: "completed", conclusion: baseConclusion, steps: [] },
            ],
          }),
          { status: 200 }
        );
      }
      return new Response("{}", { status: 404 });
    }) as typeof fetch;

  const clientPass = new GitHubClient(env, makeMockFetch("success", "backend"));
  const introduced = await classifyCiFailureOrigin({
    client: clientPass,
    failedJobNames: ["backend"],
    failureLogText: "Error in backend/src/foo.ts",
    targetFiles: ["backend/src/foo.ts"],
  });
  assert.equal(introduced.origin, "introduced_by_change");

  const clientFail = new GitHubClient(env, makeMockFetch("failure", "backend"));
  const preExisting = await classifyCiFailureOrigin({
    client: clientFail,
    failedJobNames: ["backend"],
    failureLogText: "Flaky unrelated upstream timeout",
    targetFiles: ["backend/src/foo.ts"],
  });
  assert.equal(preExisting.origin, "pre_existing_on_base");
});

test("cross-mission file conflict check prevents parallel edits to overlapping files", async () => {
  const { env } = createTestEnv();
  const { ownerId } = await bootstrapOwner(env);

  const p1 = await upsertProposalDeduplicated(env.DB, {
    ownerId,
    title: "Update shared helper A",
    category: "reliability",
    severity: "medium",
    problemDescription: "A",
    proposedSolution: "Fix A",
    expectedBenefits: "Safer",
    riskLevel: "low",
    riskAssessment: "Low",
    effortEstimate: "S",
    acceptanceCriteria: "Tests pass",
    verificationMethod: "npm test",
    priorityScore: 70,
    impactScore: 70,
    targetFiles: ["backend/src/shared/helper.ts"],
  });
  const p2 = await upsertProposalDeduplicated(env.DB, {
    ownerId,
    title: "Update shared helper B",
    category: "reliability",
    severity: "medium",
    problemDescription: "B",
    proposedSolution: "Fix B",
    expectedBenefits: "Safer",
    riskLevel: "low",
    riskAssessment: "Low",
    effortEstimate: "S",
    acceptanceCriteria: "Tests pass",
    verificationMethod: "npm test",
    priorityScore: 70,
    impactScore: 70,
    targetFiles: ["backend/src/shared/helper.ts"],
  });

  const m1 = await createMission(env.DB, { ownerId, title: "M1", objective: "O1", priority: 80 });
  const m2 = await createMission(env.DB, { ownerId, title: "M2", objective: "O2", priority: 80 });
  await enqueueImprovementTask(env.DB, {
    ownerId,
    missionId: m1.id,
    proposalId: p1.proposal.id,
    taskType: "generate_code",
    priority: 80,
    targetFiles: ["backend/src/shared/helper.ts"],
  });
  await enqueueImprovementTask(env.DB, {
    ownerId,
    missionId: m2.id,
    proposalId: p2.proposal.id,
    taskType: "generate_code",
    priority: 80,
    targetFiles: ["backend/src/shared/helper.ts"],
  });

  const c1 = await claimNextRunnableTask(env.DB, { ownerId, missionId: m1.id, leaseOwner: "worker-1" });
  assert.ok(c1.task, "First mission should acquire task lease");

  const c2 = await claimNextRunnableTask(env.DB, { ownerId, missionId: m2.id, leaseOwner: "worker-2" });
  assert.equal(c2.task, null, "Second mission must NOT claim overlapping target file while M1 is running");
  assert.deepEqual(c2.conflictFiles, ["backend/src/shared/helper.ts"]);
});

test("fair mission picker rotates across active missions without starving lower-priority work", async () => {
  const { env } = createTestEnv();
  const { ownerId } = await bootstrapOwner(env);

  const p = await upsertProposalDeduplicated(env.DB, {
    ownerId,
    title: "Shared proposal",
    category: "reliability",
    severity: "low",
    problemDescription: "d",
    proposedSolution: "s",
    expectedBenefits: "b",
    riskLevel: "low",
    riskAssessment: "r",
    effortEstimate: "S",
    acceptanceCriteria: "c",
    verificationMethod: "v",
    priorityScore: 50,
    impactScore: 50,
    targetFiles: ["backend/src/a.ts"],
  });

  const high = await createMission(env.DB, { ownerId, title: "High", objective: "O", priority: 90 });
  const low = await createMission(env.DB, { ownerId, title: "Low", objective: "O", priority: 40 });
  await enqueueImprovementTask(env.DB, {
    ownerId,
    missionId: high.id,
    proposalId: p.proposal.id,
    taskType: "plan",
    priority: 90,
    targetFiles: ["backend/src/a.ts"],
  });
  await enqueueImprovementTask(env.DB, {
    ownerId,
    missionId: low.id,
    proposalId: p.proposal.id,
    taskType: "plan",
    priority: 40,
    targetFiles: ["backend/src/b.ts"],
  });

  const first = await pickNextFairActiveMission(env.DB, ownerId);
  assert.equal(first?.id, high.id, "Tie on never-run missions picks highest priority");

  // Simulate high having just run
  await env.DB
    .prepare("UPDATE improvement_missions SET last_run_at = ? WHERE id = ?")
    .bind(Date.now(), high.id)
    .run();

  const second = await pickNextFairActiveMission(env.DB, ownerId);
  assert.equal(second?.id, low.id, "Least-recently-run mission must be picked next so it is never starved");
});

test("mission auto-completes when last task finishes and supports cancelled status", async () => {
  const { env } = createTestEnv();
  const { ownerId, token } = await bootstrapOwner(env);

  const p = await upsertProposalDeduplicated(env.DB, {
    ownerId,
    title: "Low risk doc improvement",
    category: "documentation",
    severity: "low",
    problemDescription: "Missing note",
    proposedSolution: "Add concise note",
    expectedBenefits: "Clearer docs",
    riskLevel: "low",
    riskAssessment: "Low",
    effortEstimate: "XS",
    acceptanceCriteria: "Docs updated",
    verificationMethod: "Review",
    priorityScore: 40,
    impactScore: 40,
    targetFiles: ["docs/NOTE.md"],
    requiresOwnerApproval: false,
  });

  const mission = await createMission(env.DB, { ownerId, title: "AutoComplete", objective: "Verify completion", priority: 50 });
  await enqueueImprovementTask(env.DB, {
    ownerId,
    missionId: mission.id,
    proposalId: p.proposal.id,
    taskType: "learn",
    priority: 50,
    targetFiles: ["docs/NOTE.md"],
  });

  const step = await runMissionSchedulerStep(env, ownerId, mission.id);
  assert.equal(step.status, "completed");
  const refreshed = await getMissionById(env.DB, ownerId, mission.id);
  assert.equal(refreshed?.status, "completed");

  // Also test manual cancel via HTTP returns cancelled status cleanly
  const createRes = await handleWorkerRequest(
    new Request("https://aci-test.workers.dev/v1/improvements/missions", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        title: "CancelMe",
        objective: "Test cancel lifecycle",
        task_type: "plan",
      }),
    }),
    env
  );
  assert.equal(createRes.status, 201);
  const createdBody = (await createRes.json()) as { mission: { id: string; tasks: unknown[] } };
  const cancelRes = await handleWorkerRequest(
    new Request(`https://aci-test.workers.dev/v1/improvements/missions/${createdBody.mission.id}/cancel`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ reason: "No longer needed" }),
    }),
    env
  );
  assert.equal(cancelRes.status, 200);
  const cancelBody = (await cancelRes.json()) as { mission: { status: string } };
  assert.equal(cancelBody.mission.status, "cancelled");
  assert.ok(Array.isArray(createdBody.mission.tasks));
  const doneCheck = await completeMissionIfDone(env.DB, ownerId, mission.id);
  assert.equal(doneCheck?.status, "completed");
});

test("scheduler completes two pre-verified learning tasks across separate ticks", async () => {
  const { env } = createTestEnv();
  const { ownerId } = await bootstrapOwner(env);
  const now = Date.now();

  const cycles: Array<{ proposalId: string; missionId: string }> = [];
  for (const [index, file] of [
    [1, "backend/src/cycle-one.ts"],
    [2, "backend/src/cycle-two.ts"],
  ] as const) {
    const { proposal } = await upsertProposalDeduplicated(env.DB, {
      ownerId,
      title: `Verified cycle ${index}`,
      category: "reliability",
      severity: "low",
      problemDescription: `Controlled verified improvement cycle ${index}.`,
      proposedSolution: "Record the verified outcome.",
      expectedBenefits: "Durable learning across scheduler invocations.",
      riskLevel: "low",
      riskAssessment: "Test fixture only.",
      effortEstimate: "XS",
      acceptanceCriteria: "Verified outcome is stored.",
      verificationMethod: "controlled scheduler test",
      priorityScore: 70,
      impactScore: 70,
      targetFiles: [file],
    });
    await updateProposalStatusAndPlan(env.DB, { ownerId, proposalId: proposal.id, status: "verified" });
    const mission = await createMission(env.DB, {
      ownerId,
      title: `Verified improvement cycle ${index}`,
      objective: "Persist the verified improvement outcome.",
    });
    await enqueueImprovementTask(env.DB, {
      ownerId,
      missionId: mission.id,
      proposalId: proposal.id,
      taskType: "learn",
      priority: 70,
      targetFiles: [file],
    });
    cycles.push({ proposalId: proposal.id, missionId: mission.id });
  }

  await runScheduledTick(env, { scheduledTime: now, cron: "*/5 * * * *" });
  await runScheduledTick(env, { scheduledTime: now + 5 * 60_000, cron: "*/5 * * * *" });

  for (const cycle of cycles) {
    const mission = await getMissionById(env.DB, ownerId, cycle.missionId);
    assert.equal(mission?.status, "completed");
    const lessons = await env.DB
      .prepare(
        `SELECT COUNT(*) AS count FROM improvement_learning_records
         WHERE owner_id = ? AND proposal_id = ? AND record_type = 'success'`
      )
      .bind(ownerId, cycle.proposalId)
      .first<{ count: number }>();
    assert.ok((lessons?.count ?? 0) >= 1, "Each independent cycle must persist its verified learning outcome.");
  }
});

test("getLatestBaseCommitShaForProposal preserves original base SHA across repair commits", async () => {
  const { env } = createTestEnv();
  const { ownerId } = await bootstrapOwner(env);

  const p = await upsertProposalDeduplicated(env.DB, {
    ownerId,
    title: "Repair base SHA preservation",
    category: "bug",
    severity: "medium",
    problemDescription: "d",
    proposedSolution: "s",
    expectedBenefits: "b",
    riskLevel: "low",
    riskAssessment: "r",
    effortEstimate: "S",
    acceptanceCriteria: "c",
    verificationMethod: "v",
    priorityScore: 60,
    impactScore: 60,
    targetFiles: ["backend/src/a.ts"],
  });

  const cc1 = crypto.randomUUID();
  const cc2 = crypto.randomUUID();
  await env.DB
    .prepare(
      `INSERT INTO improvement_code_changes (
         id, owner_id, proposal_id, branch_name, base_branch, commit_sha, diff_summary,
         files_json, safety_check_status, safety_findings_json, generated_by_provider, created_at
       ) VALUES (?, ?, ?, 'aci-improve/x', 'main', 'origbase111', 'init', '[]', 'passed', '[]', 'test', 1000)`
    )
    .bind(cc1, ownerId, p.proposal.id)
    .run();
  await saveCodePatches(env.DB, {
    ownerId,
    codeChangeId: cc1,
    proposalId: p.proposal.id,
    baseCommitSha: "origbase111",
    expectedBranchHeadSha: "branchhead222",
    changes: [{ path: "backend/src/a.ts", action: "update", content: "export const a = 1;" }],
  });

  // Simulate repair patch created later with same original base SHA preserved
  await env.DB
    .prepare(
      `INSERT INTO improvement_code_changes (
         id, owner_id, proposal_id, branch_name, base_branch, commit_sha, diff_summary,
         files_json, safety_check_status, safety_findings_json, generated_by_provider, created_at
       ) VALUES (?, ?, ?, 'aci-improve/x', 'main', 'repaircommit333', 'repair', '[]', 'passed', '[]', 'test', 2000)`
    )
    .bind(cc2, ownerId, p.proposal.id)
    .run();
  const preserved = await getLatestBaseCommitShaForProposal(env.DB, ownerId, p.proposal.id);
  assert.equal(preserved, "origbase111");
});

test("learning records adjust initial priority scores while ignoring low-confidence noise", async () => {
  const { env } = createTestEnv();
  const { ownerId } = await bootstrapOwner(env);

  await insertLearningRecord(env.DB, {
    ownerId,
    recordType: "rejection",
    title: "Rejected cosmetic refactor in widget.ts",
    summary: "Owner rejected churn in widget.ts",
    confidence: 0.9,
  });
  await insertLearningRecord(env.DB, {
    ownerId,
    recordType: "failure",
    title: "Low-confidence guess in noisy.ts",
    summary: "Unverified guess on noisy.ts",
    confidence: 0.25,
  });

  const rejectedAdj = await upsertProposalDeduplicated(env.DB, {
    ownerId,
    title: "Cosmetic update to widget.ts",
    category: "simplification",
    severity: "low",
    problemDescription: "d",
    proposedSolution: "s",
    expectedBenefits: "b",
    riskLevel: "low",
    riskAssessment: "r",
    effortEstimate: "XS",
    acceptanceCriteria: "c",
    verificationMethod: "v",
    priorityScore: 60,
    impactScore: 50,
    targetFiles: ["backend/src/widget.ts"],
  });
  assert.equal(rejectedAdj.proposal.priority_score, 48, "Verified rejection lowers priority");

  const noisyAdj = await upsertProposalDeduplicated(env.DB, {
    ownerId,
    title: "Check noisy.ts",
    category: "reliability",
    severity: "low",
    problemDescription: "d",
    proposedSolution: "s",
    expectedBenefits: "b",
    riskLevel: "low",
    riskAssessment: "r",
    effortEstimate: "XS",
    acceptanceCriteria: "c",
    verificationMethod: "v",
    priorityScore: 60,
    impactScore: 50,
    targetFiles: ["backend/src/noisy.ts"],
  });
  assert.equal(noisyAdj.proposal.priority_score, 60, "Low-confidence unverified guess must not skew priority");
});

test("continuous autonomous assessment cycle enforces cooldown and auto-schedules planning mission safely", async () => {
  const { env } = createTestEnv();
  const { ownerId, token } = await bootstrapOwner(env);

  const cycle1 = await runAutonomousAssessmentCycle(env, ownerId, {
    force: true,
    useAi: false,
    files: [
      {
        path: "backend/src/ai/sample-stale.ts",
        content: 'export const MODEL = "gemini-2.5-flash";\n',
      },
    ],
  });
  assert.equal(cycle1.ranAnalysis, true);
  assert.ok(cycle1.proposalsCreated >= 1);
  assert.ok(cycle1.missionCreatedId, "Should schedule a planning mission for top discovered proposal");

  const tasks = await listTasksForMission(env.DB, ownerId, cycle1.missionCreatedId!);
  assert.equal(tasks.length, 1);
  assert.equal(tasks[0]!.task_type, "plan", "Auto-scheduled mission must start at plan stage (never bypassing approval)");

  // Immediate non-forced call must honor cooldown
  const cycle2 = await runAutonomousAssessmentCycle(env, ownerId, { force: false });
  assert.equal(cycle2.ranAnalysis, false);
  assert.ok(cycle2.cooldownRemainingMs > 0);

  // HTTP endpoint check
  const httpRes = await handleWorkerRequest(
    new Request("https://aci-test.workers.dev/v1/improvements/cycle", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ force: false }),
    }),
    env
  );
  assert.equal(httpRes.status, 200);
  const httpBody = (await httpRes.json()) as { ranAnalysis: boolean };
  assert.equal(httpBody.ranAnalysis, false);
});

test("retired model strings in test fixtures do not create runtime migration proposals", () => {
  const { env } = createTestEnv();
  const result = runDeterministicDetectors([{
    path: "backend/test/model-compatibility.test.ts",
    content: 'const rejectedLegacyModel = "gemini-2.5-flash";\\n',
  }], env);
  assert.equal(
    result.findings.some((finding) => finding.title.includes("Replace retired gemini-2.5-flash reference")),
    false
  );
});

test("chat tool router answers self-development queries from real D1 and blocks mutating chat commands", async () => {
  const { env } = createTestEnv();
  const { ownerId } = await bootstrapOwner(env);
  await analyzeRepositoryAndDiscover(env, ownerId, {
    files: [{ path: "backend/src/ai/old.ts", content: "// TODO: tighten timeout\n" }],
    useAi: false,
  });
  await insertLearningRecord(env.DB, {
    ownerId,
    recordType: "lesson",
    title: "Preserve base SHA during CI repair",
    summary: "Repair commits must not overwrite original base_commit_sha.",
    confidence: 0.92,
  });

  const snapshot = await buildDynamicCapabilitySnapshot(env, ownerId);

  const inspectResult = await routeAndExecuteChatTools({
    env,
    ownerId,
    prompt: "What are you improving and what have you learned?",
    snapshot,
  });
  assert.ok(inspectResult.toolInvocations.some((t) => t.tool === "self_improvement.inspect" && t.status === "ok"));
  assert.ok(inspectResult.verifiedContextBlock.includes("Preserve base SHA during CI repair"));
  assert.ok(inspectResult.verifiedContextBlock.includes("disconnected"));

  const blockedMutate = await routeAndExecuteChatTools({
    env,
    ownerId,
    prompt: "Approve proposal and merge the PR to main right now",
    snapshot,
  });
  assert.ok(
    blockedMutate.toolInvocations.some(
      (t) => t.tool === "self_improvement.safety_gate" && t.status === "blocked_requires_approval"
    )
  );
});
