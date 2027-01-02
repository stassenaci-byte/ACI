import assert from "node:assert/strict";
import test from "node:test";
import { handleWorkerRequest, runScheduledTick } from "../src/index.js";
import {
  completeMissionIfDone,
  createMission,
  enqueueImprovementTask,
  getLatestBaseCommitShaForProposal,
  getMissionById,
  insertLearningRecord,
  listTasksForMission,
  pickNextFairActiveMission,
  pickFairActiveMissions,
  claimNextRunnableTask,
  upsertProposalDeduplicated,
} from "../src/db/improvements.js";
import {
  analyzeRepositoryAndDiscover,
  runAutonomousAssessmentCycle,
  runMissionSchedulerStep,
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


test("scheduled tick records a durable heartbeat and isolates subsystem failures", async () => {
  const { env } = createTestEnv();
  const { ownerId } = await bootstrapOwner(env);

  await runScheduledTick(env, {
    scheduledTime: 1_798_467_600_000,
    cron: "*/30 * * * *",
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
    [
      "assessment",
      "drive_sync_resume",
      "drive_token_health",
      "knowledge_compaction",
      "mission",
      "opportunities",
      "tasks",
    ]
  );

  const tickIds = new Set(events
    .filter((event) => event.event_type.startsWith("scheduler_tick_"))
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

test("semantically duplicate proposals with overlapping source scope are consolidated", async () => {
  const { env } = createTestEnv();
  const { ownerId } = await bootstrapOwner(env);

  const first = await upsertProposalDeduplicated(env.DB, {
    ownerId,
    title: "Improve cognitive route rate limit window handling",
    category: "reliability",
    severity: "medium",
    problemDescription: "Cognitive requests exceeding the rate limit should be rejected consistently with a retry-after response.",
    proposedSolution: "Make the cognitive endpoint rate-limit window atomic and return a stable retry-after header.",
    expectedBenefits: "Consistent rate-limit enforcement.",
    riskLevel: "low",
    riskAssessment: "Low risk.",
    effortEstimate: "S",
    acceptanceCriteria: "Rate-limited requests receive a stable retry-after response.",
    verificationMethod: "Run cognitive route tests.",
    priorityScore: 70,
    impactScore: 72,
    targetFiles: ["backend/src/routes/cognitive.ts", "backend/test/cognitive.test.ts"],
    now: 1_800_000_000_000,
  });
  const second = await upsertProposalDeduplicated(env.DB, {
    ownerId,
    title: "Enhance Cognitive Rate Limit SQL Atomicity",
    category: "performance",
    severity: "medium",
    problemDescription: "Concurrent cognitive route requests can race while updating rate-limit windows.",
    proposedSolution: "Use an atomic SQL update for the cognitive request rate-limit window and preserve retry-after semantics.",
    expectedBenefits: "Prevents concurrent rate-limit window inconsistencies.",
    riskLevel: "low",
    riskAssessment: "Low risk.",
    effortEstimate: "S",
    acceptanceCriteria: "Concurrent requests preserve rate-limit state.",
    verificationMethod: "Run cognitive route concurrency tests.",
    priorityScore: 74,
    impactScore: 75,
    targetFiles: ["backend/src/routes/cognitive.ts"],
    now: 1_800_000_060_000,
  });

  assert.equal(second.deduplicated, true);
  assert.equal(second.proposal.id, first.proposal.id);
  assert.equal(second.proposal.occurrence_count, 2);

  const unrelated = await upsertProposalDeduplicated(env.DB, {
    ownerId,
    title: "Validate cognitive request payload schema",
    category: "security",
    severity: "medium",
    problemDescription: "Malformed request payloads should be rejected before model execution.",
    proposedSolution: "Validate the incoming body schema and return structured validation errors.",
    expectedBenefits: "Reject malformed payloads early.",
    riskLevel: "low",
    riskAssessment: "Low risk.",
    effortEstimate: "S",
    acceptanceCriteria: "Invalid payloads return validation errors.",
    verificationMethod: "Run request validation tests.",
    priorityScore: 65,
    impactScore: 68,
    targetFiles: ["backend/src/routes/cognitive.ts"],
    now: 1_800_000_120_000,
  });
  assert.equal(unrelated.deduplicated, false, "same file alone must not collapse a distinct problem");
  assert.notEqual(unrelated.proposal.id, first.proposal.id);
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

test("fair mission batch selector returns several due missions in least-recently-run order", async () => {
  const { env } = createTestEnv();
  const { ownerId } = await bootstrapOwner(env);
  const p = await upsertProposalDeduplicated(env.DB, {
    ownerId,
    title: "Parallel mission proposal",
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
  const first = await createMission(env.DB, { ownerId, title: "First", objective: "O", priority: 90 });
  const second = await createMission(env.DB, { ownerId, title: "Second", objective: "O", priority: 60 });
  const third = await createMission(env.DB, { ownerId, title: "Third", objective: "O", priority: 30 });
  for (const [mission, file] of [[first, "backend/src/a.ts"], [second, "backend/src/b.ts"], [third, "backend/src/c.ts"]] as const) {
    await enqueueImprovementTask(env.DB, {
      ownerId,
      missionId: mission.id,
      proposalId: p.proposal.id,
      taskType: "plan",
      priority: mission.priority,
      targetFiles: [file],
    });
  }
  const selected = await pickFairActiveMissions(env.DB, ownerId, 2);
  assert.deepEqual(selected.map((mission) => mission.id), [first.id, second.id]);
  await env.DB.prepare("UPDATE improvement_missions SET last_run_at = ? WHERE id = ?").bind(Date.now(), first.id).run();
  const next = await pickFairActiveMissions(env.DB, ownerId, 2);
  assert.deepEqual(next.map((mission) => mission.id), [second.id, third.id]);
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
